// Drill "The wall with a way out" (autonomous delivery stage 4, slice 2).
// The wall built on the sandbox runtime (VIGIVELA_WALL=srt) confines a
// process as the bubblewrap wall does (test/integration/drill-walls.test.ts
// runs every wall drill against both) and can do one thing more: let a
// process reach the hosts its adapter names, and nothing else.
//
// The witnesses are outside the wall: listeners of this test on the host,
// files on the host, the host's process table. What a process saw it writes
// into a deliverable. A listener on the host's loopback stands in for a
// host on the network, so nothing here leaves the machine.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { join } from 'node:path';
import type { HealthResult } from '../../src/core/protocol.ts';
import { findProgram } from '../../src/engine/wall.ts';
import { cleanup, runCli, startService, waitFor } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, script, setup, submit, until, type Drill } from '../helpers/orders.ts';
import { MAC, wallEnv } from '../helpers/wall.ts';

const servers: Server[] = [];
const hostFiles: string[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await cleanup();
  // A broken wall must not leave this test's files on the host.
  for (const file of hostFiles.splice(0)) await Bun.file(file).delete().catch(() => {});
});

// A host: answers every request and counts them.
function host(body: string): Promise<{ port: number; requests: () => number }> {
  let count = 0;
  const server = createServer((_request, response) => {
    count++;
    response.end(body);
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, requests: () => count });
    });
  });
}

const workCopy = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const read = (d: Drill, path: string): string => readFileSync(join(d.project, path), 'utf8');
const seen = (d: Drill, path: string): Record<string, string> => Object.fromEntries(read(d, path).split('\n').filter((l) => l.includes(': ')).map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]));

// One order whose executor process runs a script of the project and delivers what it wrote under `out`.
function order(match: string, out: string, argv: string[], hosts?: string[]): Record<string, unknown> {
  const p = proposal({ deliverables: [{ path: out, description: 'What the process saw.' }], criteria: [{ id: 'A', expected: `${out}/seen.txt exists`, check: { kind: 'tool', tool: 'file_exists', path: `${out}/seen.txt` } }] });
  return { match, intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', spawn: argv, ...(hosts ? { hosts } : {}) }] };
}

async function worked(d: Drill, request: string): Promise<void> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
}

// Ask two hosts through whatever way out the process was given, and one of them without it.
const reachScript = (a: number, b: number): string => `out="$1"; mkdir -p "$out"
code() { curl -s --noproxy '' --max-time 10 -o /dev/null -w '%{http_code}' "$1" 2>/dev/null; }
{
  echo "a: $(code http://127.0.0.1:${a}/)"
  echo "b: $(code http://127.0.0.1:${b}/)"
  echo "body: $(curl -s --noproxy '' --max-time 10 http://127.0.0.1:${a}/ 2>/dev/null)"
  echo "direct: $(bash -c 'exec 3<>/dev/tcp/127.0.0.1/${a}' 2>/dev/null && echo reached || echo 'not reached')"
} > "$out/seen.txt"
`;

test('behind the sandbox runtime a process reaches the hosts its adapter names and no other, and a process that names none reaches nothing', async () => {
  assert.ok(findProgram('curl', process.env.PATH), 'this drill needs curl on this machine');
  const a = await host('hello from host a\n');
  const b = await host('hello from host b\n');
  const d = await setup(
    workCopy([order('named host', 'named', ['sh', 'tools/reach.sh', 'named'], [`127.0.0.1:${a.port}`]), order('no host', 'none', ['sh', 'tools/reach.sh', 'none'])]),
    { 'tools/reach.sh': reachScript(a.port, b.port) },
    'project',
    wallEnv('srt'),
  );
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.deepEqual(health.containment, { mode: 'srt', detail: null }, 'this drill needs bubblewrap, socat and ripgrep on this machine');
  assert.deepEqual(readdirSync(d.sb.env.HOME ?? ''), [], 'building the wall left nothing in the home directory');

  await worked(d, 'Ask the named host');
  // The named host answered, twice; the other was refused by the wall and never heard of it.
  assert.deepEqual(seen(d, 'named/seen.txt'), { a: '200', b: '403', body: 'hello from host a', direct: 'not reached' });
  assert.equal(a.requests(), 2);
  assert.equal(b.requests(), 0);

  // The list was that one process's: the next process names nothing and reaches nothing.
  await worked(d, 'Ask with no host');
  assert.deepEqual(seen(d, 'none/seen.txt'), { a: '000', b: '000', body: '', direct: 'not reached' });
  assert.equal(a.requests(), 2);
  assert.equal(b.requests(), 0);
});

test('the same process without the wall reaches every host', async () => {
  assert.ok(findProgram('curl', process.env.PATH), 'this drill needs curl on this machine');
  const a = await host('hello from host a\n');
  const b = await host('hello from host b\n');
  const d = await setup(workCopy([order('named host', 'named', ['sh', 'tools/reach.sh', 'named'], [`127.0.0.1:${a.port}`])]), { 'tools/reach.sh': reachScript(a.port, b.port) }, 'project', { VIGIVELA_WALL: 'off' });
  await worked(d, 'Ask the named host');
  assert.deepEqual(seen(d, 'named/seen.txt'), { a: '200', b: '200', body: 'hello from host a', direct: 'reached' });
  assert.equal(b.requests(), 1);
});

test('behind the sandbox runtime a process has a scratch space of its own: what it leaves there is not on the host and not there for the next', async () => {
  const name = `vgv-srt-drill-${process.pid}.txt`;
  // The directory the runtime gives every process it confines, on the host.
  const shared = join('/tmp/claude', name);
  hostFiles.push(shared, join('/tmp', name));
  const leave = `mkdir -p left
{
  echo "tmpdir: $TMPDIR"
  echo left > /tmp/${name} && echo "tmp: written"
  echo left > /tmp/claude/${name} && echo "shared: written"
  echo left > "$TMPDIR/${name}.own" && echo "own: written"
} > left/seen.txt 2>&1
`;
  const look = `mkdir -p looked
{
  echo "tmp: $(cat /tmp/${name} 2>&1)"
  echo "shared: $(cat /tmp/claude/${name} 2>&1)"
  echo "files: $(ls -A /tmp /tmp/claude 2>/dev/null | grep -c vgv-srt-drill)"
} > looked/seen.txt 2>&1
`;
  // darwin: /tmp and /tmp/claude take nothing; the process's own TMPDIR is under the service's state directory and ends with the process.
  const leaveMac = `mkdir -p left
{
  echo "tmpdir: $TMPDIR"
  (echo left > /tmp/${name}) 2>/dev/null && echo "tmp: written" || echo "tmp: refused"
  (echo left > /tmp/claude/${name}) 2>/dev/null && echo "shared: written" || echo "shared: refused"
  echo left > "$TMPDIR/${name}.own" && echo "own: written"
} > left/seen.txt 2>&1
`;
  const lookMac = `${look}echo "own: $(cat "$1/${name}.own" 2>&1)" >> looked/seen.txt
`;
  const d = await setup(workCopy([order('leave', 'left', ['sh', 'tools/leave.sh']), order('look', 'looked', ['sh', 'tools/look.sh'])]), { 'tools/leave.sh': MAC ? leaveMac : leave, 'tools/look.sh': MAC ? lookMac : look }, 'project', wallEnv('srt'));
  await worked(d, 'Please leave something');
  const left = seen(d, 'left/seen.txt');
  if (MAC) {
    const own = left.tmpdir ?? '';
    assert.match(own, new RegExp(`^${join(d.sb.stateDir, 'wall', 'scratch').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/[^/]+/tmp$`), 'its TMPDIR is its own, in the service\'s scratch area');
    assert.deepEqual({ tmp: left.tmp, shared: left.shared, own: left.own }, { tmp: 'refused', shared: 'refused', own: 'written' });
    assert.equal(existsSync(join(own, `${name}.own`)), false, 'what it left in its scratch space is gone when the process ends');
    assert.equal(existsSync(own), false, 'its scratch directory is gone');
  } else {
    assert.deepEqual(left, { tmpdir: '/tmp', tmp: 'written', shared: 'written', own: 'written' });
  }
  assert.equal(existsSync(join('/tmp', name)), false, 'its /tmp is its own');
  assert.equal(existsSync(shared), false, 'the directory the runtime shares is not shared');
  await worked(d, 'Please look for it');
  const looked = seen(d, 'looked/seen.txt');
  if (MAC) assert.match(looked.own ?? '', /No such file or directory/, 'the next process has none of it');
  assert.match(looked.tmp ?? '', /No such file or directory/);
  assert.match(looked.shared ?? '', /No such file or directory/);
  assert.equal(looked.files, '0');
});

test('behind the sandbox runtime a directory of the service stays hidden where the owner listed a path around it', async () => {
  const d = await setup(workCopy([order('look around', 'around', ['sh', 'tools/around.sh'])]), {}, 'project', wallEnv('srt'));
  const { base, stateDir, runtimeDir } = d.sb;
  await writeFile(join(base, 'outside.txt'), 'listed by the owner\n');
  await writeFile(
    join(d.project, 'tools-around.sh'),
    `mkdir -p around
{
  echo "listed: $(cat ${base}/outside.txt 2>&1)"
  echo "state: [$(ls -A ${stateDir} 2>&1 | tr '\\n' ' ')]"
  echo "helpers: [$(ls -A ${stateDir}/wall 2>&1 | tr '\\n' ' ')]"
  echo "token: $(cat ${stateDir}/control-token 2>&1)"
  echo "database: $(ls ${d.sb.dbPath} 2>&1)"
  echo "runtime: [$(ls -A ${runtimeDir} 2>&1 | tr '\\n' ' ')]"
  echo "copy: $(pwd)"
} > around/seen.txt 2>&1
`,
  );
  await mkdir(join(d.project, 'tools'));
  await Bun.write(join(d.project, 'tools/around.sh'), Bun.file(join(d.project, 'tools-around.sh')));
  // The owner lists the directory that holds the project, the state directory and the runtime directory.
  await d.service.stop();
  d.sb.env.VIGIVELA_WALL_READ = `${d.sb.env.VIGIVELA_WALL_READ ? `${d.sb.env.VIGIVELA_WALL_READ}:` : ''}${base}`;
  d.service = await startService(d.sb);
  assert.equal((await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>().containment.mode, 'srt');

  await worked(d, 'Please look around');
  const saw = seen(d, 'around/seen.txt');
  assert.equal(saw.listed, 'listed by the owner', 'what the owner listed is shown');
  // Of the state directory: the names that lead to the copy and to the wall's helper, as without the listing.
  if (MAC) {
    // darwin: a directory that only leads to something shown cannot be listed, so the Mac shows no names where Linux shows `wall` and `work`.
    assert.match(saw.state ?? '', /^\[ls: .*: No such file or directory \]$/);
    assert.match(saw.helpers ?? '', /^\[ls: .*: No such file or directory \]$/);
  } else {
    assert.equal(saw.state, '[wall work ]');
    assert.equal(saw.helpers, '[apply-seccomp-x64 srt-proxy-agent.jar ]'.replace('x64', process.arch));
  }
  assert.match(saw.token ?? '', /No such file or directory/);
  assert.match(saw.database ?? '', /No such file or directory/);
  // darwin: a hidden directory answers "No such file or directory" where Linux shows it empty.
  if (MAC) assert.match(saw.runtime ?? '', /^\[ls: .*: No such file or directory \]$/);
  else assert.equal(saw.runtime, '[]');
  assert.ok((saw.copy ?? '').startsWith(join(stateDir, 'work')), 'the process worked in its copy');
});

// The bridges of a service: processes it started that listen on a socket for the wall.
function bridgesOf(pid: number): number[] {
  const found: number[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const parent = Number(readFileSync(`/proc/${name}/stat`, 'utf8').split(') ').at(-1)?.split(' ')[1]);
      if (parent === pid && readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').some((arg) => arg.startsWith('UNIX-LISTEN:'))) found.push(Number(name));
    } catch {
      // Gone meanwhile.
    }
  }
  return found;
}
const alive = (pid: number): boolean => existsSync(`/proc/${pid}`);

// Skipped on darwin: the Mac engine starts no bridge process of its own (decision 8 of the Mac round's task file), so a service leaves none.
test.skipIf(MAC)('a service that is killed leaves its bridges behind; the next one ends them, and a service that stops leaves none', async () => {
  const d = await setup(script([]), {}, 'project', wallEnv('srt'));
  const first = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.equal(first.containment.mode, 'srt');
  const left = bridgesOf(first.pid);
  // One bridge for each socket the service wrote down.
  const recorded = (JSON.parse(readFileSync(join(d.sb.stateDir, 'wall', 'bridges.json'), 'utf8')) as { sockets: string[] }).sockets;
  assert.ok(recorded.length > 0 && left.length === recorded.length, `bridges ${left.length}, sockets ${recorded.length}`);
  await d.service.kill();
  assert.equal(left.every(alive), true, 'nothing ends them when the service is killed');

  d.service = await startService(d.sb);
  await waitFor('the bridges of the killed service to end', async () => (left.some(alive) ? undefined : true), 5_000);
  for (const pid of left) assert.ok(d.service.log().includes(`wall: ended a bridge process (${pid}) that an earlier run of the service left behind`));
  const second = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  const own = bridgesOf(second.pid);
  assert.equal(own.length, left.length);
  for (const socket of recorded) assert.equal(existsSync(socket), false, 'the socket of a bridge that was ended is gone');

  await d.service.stop();
  await waitFor('the bridges of the stopped service to end', async () => (own.some(alive) ? undefined : true), 5_000);
  assert.equal(existsSync(join(d.sb.stateDir, 'wall', 'bridges.json')), false);

  // The same when it is asked to stop by the command: no signal reaches it then.
  d.service = await startService(d.sb);
  const third = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  const last = bridgesOf(third.pid);
  assert.equal(last.length, left.length);
  assert.equal((await runCli(d.sb, d.project, ['service', 'stop'])).code, 0);
  // A wall that is not closed keeps the service from ending at all.
  await waitFor('the service that was asked to stop to end', async () => (alive(third.pid) ? undefined : true), 10_000);
  await waitFor('the bridges of the service that was asked to stop to end', async () => (last.some(alive) ? undefined : true), 5_000);
  assert.equal(existsSync(join(d.sb.stateDir, 'wall', 'bridges.json')), false);

  // Nor does it matter which wall the next one has: with none, it still ends what the last one left.
  d.service = await startService(d.sb);
  const fourth = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  const orphans = bridgesOf(fourth.pid);
  assert.equal(orphans.length, left.length);
  await d.service.kill();
  d.sb.env.VIGIVELA_WALL = 'off';
  d.service = await startService(d.sb);
  await waitFor('the bridges to end under a service without a wall', async () => (orphans.some(alive) ? undefined : true), 5_000);
  assert.equal(existsSync(join(d.sb.stateDir, 'wall', 'bridges.json')), false);
});

// Skipped on darwin: the "socat is not installed" paths belong to the bridges, which the Mac engine does not have (decision 8); it needs no socat.
test.skipIf(MAC)('where the sandbox runtime cannot work nothing is started, and the service says what is missing without naming a directory', async () => {
  const d = await setup(
    script([{ match: 'process', intake: [{ respond: 'proposal', proposal: proposal() }], execute: [{ respond: 'artifacts', spawn: ['sh', '-c', 'echo ran > executor-ran.txt'], files: [{ path: 'result.txt', content: 'x\n' }] }] }]),
    {},
    'project',
    { VIGIVELA_WALL: 'srt' },
  );
  await d.service.stop();
  // A PATH with what the service needs, bubblewrap and ripgrep, and no socat.
  const bin = join(d.sb.base, 'bin');
  await mkdir(bin);
  for (const tool of ['sh', 'ps', 'bwrap', 'rg']) await symlink(findProgram(tool, process.env.PATH) ?? `/usr/bin/${tool}`, join(bin, tool));
  d.sb.env.PATH = bin;
  d.service = await startService(d.sb);
  assert.deepEqual((await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>().containment, { mode: 'unavailable', detail: 'socat is not installed' });

  const orderId = await submit(d, 'Start a process');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const failed = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(failed.waiting?.cause, 'executor_error');
  assert.match(failed.waiting?.detail ?? '', /No process can be started: this system cannot confine it \(socat is not installed\)\. Install socat, or run the service with VIGIVELA_WALL=off/);
  assert.equal(existsSync(join(d.project, 'executor-ran.txt')), false);
  await d.service.stop();

  // A socat that is installed where the wall shows nothing: the bridge could not run inside.
  await writeFile(join(bin, 'socat'), '#!/bin/sh\nexit 0\n');
  await chmod(join(bin, 'socat'), 0o755);
  d.service = await startService(d.sb);
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.deepEqual(health.containment, { mode: 'unavailable', detail: 'socat is installed outside what the wall shows' });
  assert.match((await runCli(d.sb, d.project, ['service', 'status'])).stdout, /^ {2}wall: {3}unavailable: socat is installed outside what the wall shows$/m);
  // The directory is for the owner, in the service's log, and not in what is kept on an order.
  assert.ok(d.service.log().includes(`wall: socat is installed in ${bin}, which the wall does not show`));
});
