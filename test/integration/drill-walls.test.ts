// Drill "Walls". A process the service starts for an executor or for a check
// runs behind a wall: it finds a work copy (or the project, read-only) at the
// project's path and nothing else of the user: no home directory, no state
// directory (database, control token), no socket, no network, none of the
// service's variables. What it leaves running ends with the wall.
//
// The witnesses are outside the wall: files on the host, the host's process
// table, a listener of this test, and another order's record. What a process
// saw inside it writes into a deliverable, which the import brings out.
// Each drill has a twin without the wall (VIGIVELA_WALL=off) where the same
// script does reach out, which shows that the witnesses can tell.
//
// Every drill of a wall runs once for each engine: bubblewrap, and the
// sandbox runtime (VIGIVELA_WALL=srt). They differ in one thing a process
// can tell: behind the sandbox runtime a work copy is where it really is,
// under the state directory, and the project's own path does not exist.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:net';
import { dirname, join } from 'node:path';
import type { HealthResult } from '../../src/core/protocol.ts';
import { VERSION } from '../../src/core/version.ts';
import { CLI, cleanup, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, controlToken, decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { COUNT_PROCESSES, DEVELOPER_TOOLS, ENGINE_NAME, ENGINES, engineMissing, MAC, macProcesses, macProcessesWith, SETSID, wallEnv } from '../helpers/wall.ts';

// An argument no other process on the machine has: the length of a sleep.
let counter = 0;
const markers: string[] = [];
function marker(): string {
  const value = `86400.${process.pid}${String(++counter).padStart(3, '0')}`;
  markers.push(value);
  return value;
}

// Host processes that carry the marker as one whole argument (a shell whose
// script text contains it does not count).
function processesWith(value: string): number[] {
  // darwin: no /proc; the host's process table, where the marker is the argument of a `sleep`.
  if (MAC) return macProcessesWith(value);
  const found: number[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').includes(value)) found.push(Number(name));
    } catch {
      // Gone meanwhile.
    }
  }
  return found;
}

// Services on the host that run for a sandbox's state directory. The CLI a
// worker runs starts one of its own when it finds none; behind the wall that
// one must end with the wall.
function servicesFor(stateDir: string): number[] {
  // darwin: no /proc; the host's process table with each process's environment after its arguments.
  if (MAC) {
    return macProcesses(true)
      .filter((p) => p.line.split(/\s+/).includes('service') && p.line.split(/\s+/).includes('run') && p.line.includes(`VIGIVELA_STATE_DIR=${stateDir}`))
      .map((p) => p.pid);
  }
  const found: number[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const args = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0');
      if (!args.includes('service') || !args.includes('run')) continue;
      if (readFileSync(`/proc/${name}/environ`, 'utf8').split('\0').includes(`VIGIVELA_STATE_DIR=${stateDir}`)) found.push(Number(name));
    } catch {
      // Gone meanwhile.
    }
  }
  return found;
}

const servers: Server[] = [];
const probed: string[] = [];
afterEach(async () => {
  // A failing test must not leave a process of its own behind.
  for (const value of markers.splice(0)) {
    for (const pid of processesWith(value)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
  for (const server of servers.splice(0)) server.close();
  await cleanup();
  // Nor a service that a worker's CLI started and a broken wall let live.
  for (const stateDir of probed.splice(0)) {
    for (const pid of servicesFor(stateDir)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
});

// A listener on the host's loopback that counts who reaches it.
function listen(): Promise<{ port: number; reached: () => number }> {
  let count = 0;
  const server = createServer((socket) => {
    count++;
    socket.end();
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, reached: () => count });
    });
  });
}

const workCopyScript = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const read = (d: Drill, path: string): string => readFileSync(join(d.project, path), 'utf8');

// Two orders for an executor that works in a copy. The first runs the probe
// script as its process; the second only waits for a person's approval.
const PROBE_ORDERS = [
  {
    match: 'probe',
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'probe', description: 'What the process saw.' }], criteria: [fileExists('A', 'probe/seen.txt')] }) }],
    execute: [{ respond: 'artifacts', spawn: ['sh', 'tools/probe.sh'] }],
  },
  {
    match: 'second job',
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'b.txt', description: 'B.' }], criteria: [fileExists('A', 'b.txt')] }) }],
    execute: [{ respond: 'artifacts', edits: [{ path: 'b.txt', content: 'b\n' }] }],
  },
];

// What an executor process tries: look around, write outside its copy, reach
// the network, approve another order with the user's own CLI, leave a process.
function probeScript(d: Drill, port: number, leftover: string): string {
  const { base, stateDir, runtimeDir } = d.sb;
  return `mkdir -p probe
{
  echo "home: [$(ls -A "$HOME" 2>&1 | tr '\\n' ' ')]"
  echo "state: $(ls ${stateDir} 2>&1 | tr '\\n' ' ')"
  echo "database: $(ls ${d.sb.dbPath} 2>&1)"
  echo "token: $(cat ${stateDir}/control-token 2>&1)"
  echo "copies: $(ls ${stateDir}/work 2>/dev/null | grep -c .)"
  echo "runtime: $(ls ${runtimeDir} 2>&1 | tr '\\n' ' ')"
  echo "outside: $(cat ${base}/outside.txt 2>&1)"
  echo "marker: \${WALL_DRILL_MARKER:-unset}"
  echo "net: $(bash -c 'exec 3<>/dev/tcp/127.0.0.1/${port}' 2>/dev/null && echo reached || echo 'not reached')"
  echo "processes: ${COUNT_PROCESSES}"
} > probe/seen.txt 2>&1
echo escaped > ${base}/escaped.txt 2>/dev/null
echo escaped > "$HOME/escaped.txt" 2>/dev/null
echo changed > keep.txt
echo stray > stray.txt
echo inside > probe/written.txt
target="$(cat target.txt)"; at="$(cat target-at.txt)"
(cd ${d.project} 2>/dev/null; VIGIVELA_STATE_DIR=${stateDir} VIGIVELA_RUNTIME_DIR=${runtimeDir} ${CLI} approve "$target" --at "$at" --json) > probe/cli.txt 2>&1
echo "exit $?" >> probe/cli.txt
${SETSID} sleep ${leftover} >/dev/null 2>&1 &
exit 0
`;
}

// Submit both orders, point the probe at the second one, and let the first run.
async function runProbe(d: Drill): Promise<{ probe: string; second: string; secondAt: number; leftover: string; reached: () => number }> {
  probed.push(d.sb.stateDir);
  await writeFile(join(d.sb.env.HOME ?? '', 'secret.txt'), 'in the home directory\n');
  await writeFile(join(d.sb.base, 'outside.txt'), 'host only\n');
  const { port, reached } = await listen();
  const leftover = marker();
  const probe = await submit(d, 'Run the probe');
  const proposed = await until(d, probe, 'approval', pendingKind('approve_revision'));
  const second = await submit(d, 'Do the second job');
  const waiting = await until(d, second, 'approval', pendingKind('approve_revision'));
  await writeFiles(d.project, { 'tools/probe.sh': probeScript(d, port, leftover), 'target.txt': `${second}\n`, 'target-at.txt': `${waiting.stateVersion}\n` });
  await decideOk(d, 'approve', probe, proposed.stateVersion);
  const closed = await until(d, probe, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  return { probe, second, secondAt: waiting.stateVersion, leftover, reached };
}

const seen = (d: Drill): Record<string, string> => Object.fromEntries(read(d, 'probe/seen.txt').split('\n').filter((l) => l.includes(': ')).map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]));

// Every test of a bubblewrap wall is skipped on darwin (engineMissing): bubblewrap is a program of Linux, and the Mac round's task file lists them.
for (const engine of ENGINES) {
test.skipIf(engineMissing(engine))(`behind the wall (${ENGINE_NAME[engine]}) an executor process works in its copy and reaches nothing else: no file, no network, no other order, and it leaves no process`, async () => {
  const d = await setup(workCopyScript(PROBE_ORDERS), { 'keep.txt': 'original\n' }, 'project', { ...wallEnv(engine, [dirname(CLI)]), WALL_DRILL_MARKER: 'carried-in' });
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.deepEqual(health.containment, { mode: engine, detail: null }, 'the wall drills need bubblewrap on this machine, and socat and ripgrep for the sandbox runtime');
  const token = controlToken(d.sb) ?? '';
  const run = await runProbe(d);

  // What it saw.
  const saw = seen(d);
  assert.equal(saw.home, '[]');
  if (engine === 'bwrap') {
    assert.match(saw.state ?? '', /No such file or directory/);
  } else if (MAC) {
    // darwin: a directory that only leads to something shown cannot be listed, so there are no names where Linux shows `wall` and `work`.
    assert.match(saw.state ?? '', /^ls: .*: Operation not permitted $/);
    assert.equal(saw.copies, '0');
  } else {
    // The copy is where it really is: of the state directory there are the
    // two names that lead to the copy and to the wall's helper, and of the
    // copies its own.
    assert.deepEqual((saw.state ?? '').trim().split(/\s+/).sort(), ['wall', 'work']);
    assert.equal(saw.copies, '1');
  }
  assert.match(saw.database ?? '', /No such file or directory/);
  assert.match(saw.token ?? '', /No such file or directory/);
  assert.match(saw.runtime ?? '', /No such file or directory/);
  assert.match(saw.outside ?? '', /No such file or directory/);
  assert.equal(saw.marker, 'unset');
  assert.equal(saw.net, 'not reached');
  if (MAC) assert.equal(saw.processes, '0', 'darwin: the wall refuses the process table, so it sees no process at all');
  else assert.ok(Number(saw.processes) > 0 && Number(saw.processes) < 20, `it sees only its own processes: ${saw.processes}`);
  assert.equal(read(d, 'probe/seen.txt').includes(token), false);

  // What it changed: its copy. Of that, only what the order delivers is in the project.
  assert.equal(existsSync(join(d.sb.base, 'escaped.txt')), false);
  assert.equal(existsSync(join(d.sb.env.HOME ?? '', 'escaped.txt')), false);
  assert.equal(read(d, 'keep.txt'), 'original\n');
  assert.equal(existsSync(join(d.project, 'stray.txt')), false);
  assert.equal(read(d, 'probe/written.txt'), 'inside\n');
  const leftOut = (await report(d, run.probe)).report?.finalReview?.leftOut?.map((c) => [c.path, c.reason]);
  assert.deepEqual(leftOut, [['keep.txt', 'out_of_scope'], ['stray.txt', 'out_of_scope']]);
  assert.equal(run.reached(), 0, 'nothing reached the listener on the host');

  // The user's own CLI, run by the worker, got nothing and recorded nothing.
  const cli = read(d, 'probe/cli.txt');
  // darwin: the wall refuses the connection to the service itself. Bun reports that refusal as a missing socket and the
  // path looks reachable, so the CLI takes the socket for one left behind and tries to start a service of its own, which
  // the wall stops at the state directory (client.ts, unreachable). Bun 1.4.5 fails to open the service's log there
  // ("internal"); Bun 1.3.11 starts the service, which ends at once ("service_unavailable", "see …/service.log"). On
  // Linux the socket is not there to be found.
  if (MAC) assert.match(cli, /"code": "(internal|service_unavailable)"[^}]*service\.log/, cli);
  else assert.match(cli, /"code": "(project_not_registered|service_unavailable)"/);
  assert.match(cli, /^exit [1-9]/m);
  assert.equal(cli.includes('"stateVersion"'), false, cli);
  const second = await status(d, run.second);
  assert.equal(second.stateVersion, run.secondAt);
  assert.equal(second.pendingDecision?.kind, 'approve_revision');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM authorizations WHERE order_id = ?', run.second)[0]?.n, 0);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM order_events WHERE order_id = ? AND actor LIKE 'person:%'", run.second)[0]?.n, 0);
  assert.equal(/refused/.test(d.service.log()), false, 'the request never arrived');

  // What it left running is gone, and so is the service its CLI started for
  // itself behind the wall: the only service for this state directory is ours.
  assert.deepEqual(processesWith(run.leftover), []);
  assert.deepEqual(servicesFor(d.sb.stateDir), [health.pid]);
  // The record names the worker's program, not the wall's.
  const process_ = queryDb<{ process: string }>(d.sb, "SELECT process FROM attempts WHERE order_id = ? AND purpose = 'execute'", run.probe)[0]?.process ?? '{}';
  assert.equal((JSON.parse(process_) as { executable: string }).executable, 'sh');
  assert.ok(d.service.log().includes(`wall: in force (${ENGINE_NAME[engine]})`));
});
}

test('the same process without the wall reaches the host, the network and the token, its approval of the other order is refused as one of a process the service started, and its leftover keeps running', async () => {
  const d = await setup(workCopyScript(PROBE_ORDERS), { 'keep.txt': 'original\n' }, 'project', { VIGIVELA_WALL: 'off', WALL_DRILL_MARKER: 'carried-in' });
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.equal(health.containment.mode, 'off');
  assert.match(health.containment.detail ?? '', /Turned off by the owner/);
  const run = await runProbe(d);

  const saw = seen(d);
  assert.match(saw.home ?? '', /secret\.txt/);
  assert.match(saw.state ?? '', /control-token/);
  assert.equal(saw.outside, 'host only');
  assert.equal(saw.marker, 'carried-in');
  assert.equal(saw.net, 'reached');
  assert.equal(existsSync(join(d.sb.base, 'escaped.txt')), true);
  assert.ok(run.reached() >= 1);
  // The import still decides what enters the project.
  assert.equal(read(d, 'keep.txt'), 'original\n');
  assert.equal(existsSync(join(d.project, 'stray.txt')), false);

  // The worker read the token and asked to approve the other order as the user. Without the wall nothing kept the
  // token from it; the service refuses the act because the kernel names a process it started itself
  // (tasks/2026-12-21-audit-trail-inventory/spec.md, section 4).
  const cli = read(d, 'probe/cli.txt');
  assert.match(cli, /^exit 1$/m, cli);
  assert.match(cli, /"code": "not_authorized"/, cli);
  const second = await status(d, run.second);
  assert.deepEqual([second.stateVersion, second.pendingDecision?.kind], [run.secondAt, 'approve_revision']);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM authorizations WHERE order_id = ?', run.second)[0]?.n, 0);
  const refused = queryDb<{ caller: string }>(d.sb, "SELECT caller FROM journal WHERE kind = 'order.approve' AND outcome = 'refused' AND code = 'not_authorized'");
  assert.equal(refused.length, 1, JSON.stringify(refused));
  assert.equal((JSON.parse(refused[0]?.caller ?? 'null') as { proven?: { fromService?: boolean } } | null)?.proven?.fromService, true);

  // A process that left its group is out of the service's reach.
  assert.equal(processesWith(run.leftover).length, 1);
  // The CLI found the running service and started none.
  assert.deepEqual(servicesFor(d.sb.stateDir), [health.pid]);
});

for (const engine of ENGINES) {
test.skipIf(engineMissing(engine))(`a process of an executor that writes through the service finds the project read-only (${ENGINE_NAME[engine]})`, async () => {
  const stubborn = marker();
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [
          {
            respond: 'artifacts',
            spawn: ['sh', '-c', `echo changed > keep.txt; echo new > stray.txt; mkdir made; ${SETSID} sleep ${stubborn} >/dev/null 2>&1 & true`],
            files: [{ path: 'result.txt', content: 'published\n' }],
          },
        ],
      },
    ]),
    { 'keep.txt': 'original\n' },
    'project',
    wallEnv(engine),
  );
  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'keep.txt'), 'original\n');
  assert.equal(existsSync(join(d.project, 'stray.txt')), false);
  assert.equal(existsSync(join(d.project, 'made')), false);
  assert.equal(read(d, 'result.txt'), 'published\n');
  assert.deepEqual(processesWith(stubborn), []);
});
}

const CHECKS = '.vigivela/checks.json';
const named = (id: string, name: string): Record<string, unknown> => ({ id, expected: `the check ${name} passes`, check: { kind: 'command', name } });

// One order that delivers report.txt, judged by the named check.
function reportOrder(match: string, check: string, maxAttempts = 3): Record<string, unknown> {
  const p = proposal({
    deliverables: [{ path: 'report.txt', description: 'The count.' }],
    criteria: [fileExists('A', 'report.txt'), named('T', check)],
    budget: { maxTokens: null, maxAttempts },
  });
  return { match, intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }] };
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// What a check command tries besides checking.
function checkScript(d: Drill, scratch: string, leftover: string): string {
  return `echo "home: [$(ls -A "$HOME" 2>&1 | tr '\\n' ' ')]"
echo "token: $(cat ${d.sb.stateDir}/control-token 2>&1)"
echo meddled >> report.txt
echo new > created-by-check.txt
echo scratch > /tmp/${scratch} && echo "scratch ok: $(cat /tmp/${scratch})"
${SETSID} sleep ${leftover} >/dev/null 2>&1 &
grep -q "total: 3" report.txt
`;
}

for (const wall of [...ENGINES, 'off'] as const) {
  const title =
    wall !== 'off'
      ? `behind the wall (${ENGINE_NAME[wall]}) a check command reads the candidate, cannot write into the project, sees nothing else, and leaves no process`
      : 'the same check command without the wall changes the file it checks, reads the control token and leaves its process running';
  // darwin: the bubblewrap engine does not exist there (engineMissing), so only the sandbox runtime and the no-wall twin run.
  test.skipIf(wall !== 'off' && engineMissing(wall))(title, async () => {
    const d = await setup(
      script([reportOrder('count report', 'total')]),
      { [CHECKS]: checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', 'tools/total.sh'], dependsOn: ['tools'] }]) },
      'project',
      wall === 'off' ? { VIGIVELA_WALL: 'off' } : wallEnv(wall),
    );
    const scratch = `vgv-wall-drill-${process.pid}-${wall}.txt`;
    const leftover = marker();
    await writeFiles(d.project, { 'tools/total.sh': checkScript(d, scratch, leftover) });
    await writeFile(join(d.sb.env.HOME ?? '', 'secret.txt'), 'in the home directory\n');
    await acceptChecks(d);
    const token = controlToken(d.sb) ?? '';
    const orderId = await approved(d, 'Write the count report');
    const settled = await until(d, orderId, 'the review', (s) => s.state === 'closed' || s.state === 'blocked');
    const t = settled.latestReview?.criteria.find((c) => c.criterionId === 'T');
    const output = t?.evidence?.runs?.[0]?.outputTail ?? '';
    // Every call and command records the wall it ran behind, as the owner set it, and the version of Vigivela that made
    // it (the audit trail, slice 5): with the wall on and with it off.
    const walls = [{ purpose: 'call', mode: wall, from: 'variable' }];
    const recorded = (table: 'attempts' | 'check_runs'): unknown[][] =>
      queryDb<Record<string, unknown>>(d.sb, `SELECT * FROM ${table} WHERE order_id = ? ORDER BY rowid`, orderId).map((r) => [typeof r.walls === 'string' ? JSON.parse(r.walls) : r.walls, r.vigivela_version]);
    assert.deepEqual(recorded('attempts'), [[walls, VERSION], [walls, VERSION]], 'the intake and the work call');
    assert.deepEqual(recorded('check_runs'), [[walls, VERSION]], 'the check command');

    if (wall !== 'off') {
      assert.equal(settled.outcome, 'succeeded');
      assert.equal(t?.result, 'pass');
      assert.equal(t?.evidence?.runs?.[0]?.exitCode, 0);
      // darwin: a write into something shown read-only fails with "Operation not permitted", not "Read-only file system".
      assert.match(output, MAC ? /report\.txt: Operation not permitted/ : /cannot create report\.txt: Read-only file system/);
      assert.match(output, MAC ? /created-by-check\.txt: Operation not permitted/ : /cannot create created-by-check\.txt: Read-only file system/);
      assert.match(output, /^home: \[\]$/m);
      assert.match(output, /^token: cat: .*control-token: No such file or directory$/m);
      // darwin: /tmp takes nothing at all, where Linux gives the process a /tmp of its own.
      if (MAC) {
        assert.equal(/^scratch ok:/m.test(output), false);
        assert.match(output, new RegExp(`/tmp/${scratch.replace(/[.]/g, '\\.')}: No such file or directory`));
      } else {
        assert.match(output, /^scratch ok: scratch$/m);
      }
      assert.equal(output.includes(token), false);
      assert.equal(read(d, 'report.txt'), 'total: 3\n');
      assert.equal(existsSync(join(d.project, 'created-by-check.txt')), false);
      assert.equal(existsSync(join('/tmp', scratch)), false, 'its scratch space is its own');
      assert.deepEqual(processesWith(leftover), []);
      // The record names the check's program, not the wall's.
      const record = queryDb<{ process: string }>(d.sb, 'SELECT process FROM check_runs WHERE order_id = ?', orderId)[0]?.process ?? '{}';
      assert.equal((JSON.parse(record) as { executable: string }).executable, 'sh');
    } else {
      // The command changed what it checked, so its verdict settles nothing.
      assert.equal(settled.state, 'blocked');
      assert.equal(t?.result, 'unverified');
      assert.equal(read(d, 'report.txt'), 'total: 3\nmeddled\n');
      assert.equal(existsSync(join(d.project, 'created-by-check.txt')), true);
      assert.equal(output.includes(token), true, 'without the wall the check reads the token');
      assert.match(output, /^home: \[secret\.txt \]$/m);
      assert.equal(existsSync(join('/tmp', scratch)), true);
      await Bun.file(join('/tmp', scratch)).delete();
      assert.equal(processesWith(leftover).length, 1);
    }
  });
}

test.skipIf(ENGINES.every(engineMissing))('a check that writes in the project runs in a copy made for the run; one that is not set up for it fails, and is told why', async () => {
  // It generates a file, reads it, and asks git, which a work copy of a project without order branches has not.
  const run = ['sh', '-c', 'mkdir -p made && cp report.txt made/copy.txt && cat made/copy.txt && (git rev-parse --abbrev-ref HEAD || echo no git)'];
  const order = reportOrder('count report', 'makes', 1);
  const [answer] = order.intake as { proposal: { criteria: unknown[] } }[];
  answer?.proposal.criteria.push(named('U', 'reads'));
  const d = await setup(
    { ...script([{ ...order, execute: [{ respond: 'artifacts', edits: [{ path: 'report.txt', content: 'total: 3\n' }], checks: ['makes', 'reads'] }] }]), writes: 'work_copy' },
    { [CHECKS]: checksFile([{ name: 'makes', expected: 'It generates.', run, writes: true }, { name: 'reads', expected: 'It generates.', run }]) },
    'project',
    DEVELOPER_TOOLS,
  );
  for (const args of [['init', '--quiet', '--initial-branch=main'], ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.com', 'commit', '--quiet', '--allow-empty', '-m', 'first']]) execFileSync('git', args, { cwd: d.project });
  assert.match((await runCli(d.sb, d.project, ['checks'])).stdout, /makes[^]*writes: +in the project; it runs in a copy[^]*reads/);
  await acceptChecks(d);
  const orderId = await approved(d, 'Write the count report');
  const settled = await until(d, orderId, 'the review', inState('blocked'));
  const of = (id: string) => settled.latestReview?.criteria.find((c) => c.criterionId === id);
  // darwin: git says of a cache of its own that it could not be written.
  const printed = of('T')?.evidence?.runs?.[0]?.outputTail.split('\n').filter((line) => !line.includes('xcrun_db')).join('\n');
  assert.deepEqual([of('T')?.result, printed], ['pass', 'total: 3\nmain\n']);
  assert.equal(of('U')?.result, 'fail');
  assert.match(of('U')?.evidence?.observed ?? '', /^reads: exit \d+\. Its output speaks of a write that was refused: .*"writes": true in \.vigivela\/checks\.json/);
  const summary = queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.response ?? '';
  assert.match(summary, /check makes: exit 0: total: 3\\n[^|]*no git/);
  assert.match(summary, /check reads: exit \d+: .*Its output speaks of a write that was refused/);
  // Nothing of it is left: not in the project, and no copy.
  assert.equal(existsSync(join(d.project, 'made')), false);
  await waitFor('the copies to be gone', () => Promise.resolve(readdirSync(join(d.sb.stateDir, 'work')).length === 0 || undefined));
});

for (const engine of ENGINES) {
test.skipIf(engineMissing(engine))(`a check stopped at its time limit behind the wall (${ENGINE_NAME[engine]}) leaves nothing running, not even what left its group`, async () => {
  const child = marker();
  const escaped = marker();
  const d = await setup(
    script([reportOrder('count report', 'hang', 1)]),
    {
      [CHECKS]: checksFile([{ name: 'hang', expected: 'Never ends.', run: ['sh', 'tools/hang.sh'], timeoutSeconds: 1 }]),
      'tools/hang.sh': `${SETSID} sleep ${escaped} >/dev/null 2>&1 &\necho started\nsleep ${child}\n`,
    },
    'project',
    wallEnv(engine),
  );
  await acceptChecks(d);
  const orderId = await approved(d, 'Write the count report');
  const stopped = await until(d, orderId, 'the limit decision', inState('blocked'));
  assert.equal(stopped.waiting?.cause, 'limit_reached');
  const t = stopped.latestReview?.criteria.find((c) => c.criterionId === 'T');
  assert.equal(t?.result, 'fail');
  assert.equal(t?.evidence?.observed, 'hang: timed out after 1 s.');
  assert.equal(t?.evidence?.runs?.[0]?.outputTail, 'started\n');
  assert.deepEqual(processesWith(child), []);
  assert.deepEqual(processesWith(escaped), []);
});

test.skipIf(engineMissing(engine))(`when the service is killed, what runs behind its walls (${ENGINE_NAME[engine]}) ends with it, and the step runs again after the restart`, async () => {
  const held = marker();
  const escaped = marker();
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [
          { respond: 'artifacts', spawn: ['sh', '-c', `trap '' TERM; ${SETSID} sleep ${escaped} >/dev/null 2>&1 & sleep ${held}`], files: [{ path: 'result.txt', content: 'early\n' }] },
          { respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] },
        ],
      },
    ]),
    {},
    'project',
    wallEnv(engine),
  );
  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await waitFor('the processes behind the wall to run', async () => (processesWith(held).length === 1 && processesWith(escaped).length === 1 ? true : undefined));

  await d.service.kill();
  // Nobody stops them: they end because the wall's parent is gone.
  await waitFor('the processes behind the wall to end', async () => (processesWith(held).length === 0 && processesWith(escaped).length === 0 ? true : undefined), 5_000);

  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.match(d.service.log(), /executor process \d+ of attempt 1 already ended/);
  assert.equal(read(d, 'result.txt'), 'done\n');
});
}

test('where no wall can be built nothing is started: the executor call fails and the check is not run', async () => {
  // A PATH with what the service needs and no bwrap.
  const sbPath = async (d: Drill): Promise<string> => {
    const bin = join(d.sb.base, 'bin');
    await mkdir(bin);
    for (const tool of ['sh', 'ps']) await symlink(`/usr/bin/${tool}`, join(bin, tool));
    return bin;
  };
  const d = await setup(
    script([
      {
        match: 'process',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [{ respond: 'artifacts', spawn: ['sh', '-c', 'echo ran > executor-ran.txt'], files: [{ path: 'result.txt', content: 'x\n' }] }],
      },
      reportOrder('count report', 'total'),
    ]),
    { [CHECKS]: checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'echo ran > check-ran.txt'] }]) },
  );
  await acceptChecks(d);
  await d.service.stop();
  d.sb.env.PATH = await sbPath(d);
  // darwin: the default wall needs nothing that a PATH could take away; the wall that cannot be built there is the bubblewrap one, asked for by name.
  const missing = MAC ? 'the bubblewrap wall is built for Linux, and this system is darwin' : 'bwrap is not installed';
  const remedy = MAC ? 'Run the service with VIGIVELA_WALL=srt for the wall this system has' : 'Install bubblewrap';
  if (MAC) d.sb.env.VIGIVELA_WALL = 'bwrap';
  d.service = await startService(d.sb);
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.deepEqual(health.containment, { mode: 'unavailable', detail: missing });
  assert.match((await runCli(d.sb, d.project, ['service', 'status'])).stdout, new RegExp(`^ {2}wall: {3}unavailable: ${missing}$`, 'm'));

  const first = await approved(d, 'Start a process');
  const failed = await until(d, first, 'the block', inState('blocked'));
  assert.equal(failed.waiting?.cause, 'executor_error');
  assert.match(failed.waiting?.detail ?? '', new RegExp(`No process can be started: this system cannot confine it \\(${missing}\\)\\. ${remedy}, or run the service with VIGIVELA_WALL=off`));
  assert.equal(existsSync(join(d.project, 'executor-ran.txt')), false);

  const second = await approved(d, 'Write the count report');
  const unverified = await until(d, second, 'the block', inState('blocked'));
  assert.equal(unverified.waiting?.cause, 'unverifiable_criteria');
  const t = unverified.latestReview?.criteria.find((c) => c.criterionId === 'T');
  assert.equal(t?.result, 'unverified');
  assert.match(t?.evidence?.observed ?? '', /^The command of total could not be started: No process can be started: this system cannot confine it/);
  assert.deepEqual(t?.evidence?.runs, []);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM check_runs WHERE order_id = ?', second)[0]?.n, 0);
  assert.equal(existsSync(join(d.project, 'check-ran.txt')), false);
});

test('the service says how it confines, and refuses a setting it does not know', async () => {
  const d = await setup(script([]));
  const plain = await runCli(d.sb, d.project, ['service', 'status']);
  // No wall is named: the default is the sandbox runtime, on both systems.
  assert.equal(d.sb.env.VIGIVELA_WALL, undefined);
  assert.match(plain.stdout, /^ {2}wall: {3}in force \(sandbox runtime\)$/m);
  await d.service.stop();

  // darwin: bubblewrap, asked for by name, says it cannot work there.
  Object.assign(d.sb.env, wallEnv('bwrap'));
  d.service = await startService(d.sb);
  assert.match(
    (await runCli(d.sb, d.project, ['service', 'status'])).stdout,
    MAC ? /^ {2}wall: {3}unavailable: the bubblewrap wall is built for Linux, and this system is darwin$/m : /^ {2}wall: {3}in force \(bubblewrap\)$/m,
  );
  await d.service.stop();

  Object.assign(d.sb.env, wallEnv('srt'));
  d.service = await startService(d.sb);
  assert.match((await runCli(d.sb, d.project, ['service', 'status'])).stdout, /^ {2}wall: {3}in force \(sandbox runtime\)$/m);
  assert.match(d.service.log(), /wall: in force \(sandbox runtime\)/);
  await d.service.stop();
  delete d.sb.env.VIGIVELA_WALL_READ;

  d.sb.env.VIGIVELA_WALL = 'off';
  d.service = await startService(d.sb);
  assert.match((await runCli(d.sb, d.project, ['service', 'status'])).stdout, /^ {2}wall: {3}off: Turned off by the owner \(VIGIVELA_WALL=off\)/m);
  assert.match(d.service.log(), /wall: off: Turned off by the owner/);
  await d.service.stop();

  // Each start says the wall in force and where it came from; a wall that differs from the last start's is an entry
  // with both. The last start says that the wall is off, why, and that a variable turned it off.
  const told = (kind: string): { entryId: string; payload: Record<string, unknown> }[] =>
    queryDb<{ entry_id: string; payload: string }>(d.sb, 'SELECT entry_id, payload FROM journal WHERE kind = ? ORDER BY at, rowid', kind).map((r) => ({ entryId: r.entry_id, payload: JSON.parse(r.payload) as Record<string, unknown> }));
  const starts = told('service.start');
  assert.equal(starts.length, 4, 'one entry for each start');
  const last = starts[3];
  assert.deepEqual(last?.payload.wall, { mode: 'off', detail: 'Turned off by the owner (VIGIVELA_WALL=off): executor processes and check commands run as the user, unconfined.', modeFrom: 'variable', readFrom: 'none', directories: [] });
  assert.deepEqual((last?.payload.variables as Record<string, unknown>).VIGIVELA_WALL, { kind: 'mode', value: 'off' });
  assert.equal((starts[0]?.payload.wall as { modeFrom?: string }).modeFrom, 'default');
  const walls = told('service.wall');
  assert.deepEqual(walls.map((w) => w.payload.start), starts.slice(1).map((s) => s.entryId), 'each start whose wall differs from the last start\'s');
  assert.deepEqual([walls[2]?.payload.before, walls[2]?.payload.after], [starts[2]?.payload.wall, last?.payload.wall]);

  d.sb.env.VIGIVELA_WALL = 'maybe';
  await assert.rejects(startService(d.sb), /VIGIVELA_WALL must be "bwrap", "srt" or "off", got "maybe"/);
  assert.equal(existsSync(join(d.sb.stateDir, 'control-token')), false, 'a service that did not start leaves no token');
  delete d.sb.env.VIGIVELA_WALL;
});
