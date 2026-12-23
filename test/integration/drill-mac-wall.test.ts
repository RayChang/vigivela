// Drill "The wall on a Mac" (stage 1b, the Mac round).
// What the Mac wall (VIGIVELA_WALL=srt on macOS, src/engine/sandbox-runtime.ts,
// "The Mac") does without the mounts and namespaces the Linux walls use:
// the keychain is closed through its services, what a process leaves running
// ends with it, and its scratch space is its own.
//
// The witnesses are outside the wall: the host's process table, files on the
// host, and a keychain this drill makes for itself. These drills are for
// macOS only: Linux has no keychain services, and drill-walls proves the
// same ends with namespaces there (see tasks/2026-12-14-mac-wall-engine).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { cleanup, makeSandbox, makeTempDir, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, script, setup, submit, until, type Drill } from '../helpers/orders.ts';
import { config, proposalAnswer, setupClaude, SUBSCRIPTION } from '../helpers/claude.ts';
import { COUNT_PROCESSES, MAC, macProcessesWith, wallEnv } from '../helpers/wall.ts';

const markers: string[] = [];
let counter = 0;
function marker(): string {
  const value = `86400.${process.pid}${String(++counter).padStart(3, '0')}`;
  markers.push(value);
  return value;
}
const processesWith = (value: string): number[] => (MAC ? macProcessesWith(value) : []);

afterEach(async () => {
  // A failing drill must not leave a process of its own behind.
  for (const value of markers.splice(0)) {
    for (const pid of processesWith(value)) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
  }
  await cleanup();
});

const workCopy = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const read = (d: Drill, path: string): string => readFileSync(join(d.project, path), 'utf8');
const seen = (d: Drill, path: string): Record<string, string> => Object.fromEntries(read(d, path).split('\n').filter((l) => l.includes(': ')).map((l) => [l.slice(0, l.indexOf(': ')), l.slice(l.indexOf(': ') + 2)]));

// One order whose executor process runs a script of the project and delivers what it wrote under `out`.
function order(match: string, out: string, argv: string[]): Record<string, unknown> {
  const p = proposal({ deliverables: [{ path: out, description: 'What the process saw.' }], criteria: [{ id: 'A', expected: `${out}/seen.txt exists`, check: { kind: 'tool', tool: 'file_exists', path: `${out}/seen.txt` } }] });
  return { match, intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', spawn: argv }] };
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

async function worked(d: Drill, request: string): Promise<void> {
  const closed = await until(d, await approved(d, request), 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
}

// --- The keychain ----------------------------------------------------------------

// The system's keychain program, with a home of the drill's own: the
// keychain it makes and the search list it changes are in that home, never
// in the user's.
function security(home: string, args: string[]): { code: number | null; out: string } {
  const run = spawnSync('/usr/bin/security', args, { env: { PATH: '/usr/bin:/bin', HOME: home, CFFIXED_USER_HOME: home }, encoding: 'utf8', timeout: 20_000 });
  return { code: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` };
}

// The user's keychain search list, as the system gives it: only compared,
// before and after, to show that the drill left it as it was.
const userSearchList = (): string => spawnSync('/usr/bin/security', ['list-keychains', '-d', 'user'], { encoding: 'utf8', timeout: 20_000 }).stdout ?? '';

test.skipIf(!MAC)('on a Mac a walled process reaches no keychain: an item it can name, in a keychain file it is shown, cannot be read, while outside the wall it can', async () => {
  const before = userSearchList();
  const base = await makeTempDir('vgv-keychain-');
  const home = join(base, 'home');
  await mkdir(join(home, 'Library', 'Keychains'), { recursive: true });
  await mkdir(join(home, 'Library', 'Preferences'), { recursive: true });
  // The drill's own search list is not the user's: what it makes stays in its home.
  assert.equal(security(home, ['list-keychains', '-d', 'user']).out.trim(), '', 'a home of its own gives the keychain program a search list of its own');
  const keychains = join(base, 'keychains');
  await mkdir(keychains);
  const keychain = join(keychains, 'drill.keychain-db');
  const service = `vigivela-drill-${process.pid}`;
  const secret = `drill-${randomBytes(12).toString('hex')}`;
  try {
    assert.equal(security(home, ['create-keychain', '-p', randomBytes(12).toString('hex'), keychain]).code, 0);
    // Any program may read the item: only the wall stands between it and a walled process.
    assert.equal(security(home, ['add-generic-password', '-s', service, '-a', 'drill', '-w', secret, '-A', keychain]).code, 0);
    const outside = security(home, ['find-generic-password', '-s', service, '-a', 'drill', '-w', keychain]);
    assert.deepEqual([outside.code, outside.out.trim()], [0, secret], 'outside the wall the item is there to be read');

    const look = `mkdir -p out
{
  echo "file: $(wc -c < ${keychain} | tr -d ' ')"
  found=$(/usr/bin/security find-generic-password -s ${service} -a drill -w ${keychain} 2>/dev/null); echo "code: $?"
  echo "found: $found"
  echo "list: $(/usr/bin/security list-keychains -d user 2>&1 | wc -l | tr -d ' ')"
} > out/seen.txt 2>&1
`;
    // The keychain's file is shown: what keeps the item from the process is the closed services.
    const d = await setup(workCopy([order('keychain', 'out', ['sh', 'tools/look.sh'])]), { 'tools/look.sh': look }, 'project', wallEnv('srt', [keychains]));
    await worked(d, 'Look in the keychain');
    const saw = seen(d, 'out/seen.txt');
    assert.ok(Number(saw.file) > 0, 'the keychain file was readable behind the wall');
    assert.notEqual(saw.code, '0', 'the keychain program found nothing behind the wall');
    assert.equal(saw.found ?? '', '');
    assert.equal(read(d, 'out/seen.txt').includes(secret), false, 'the item is not in what the process saw');
  } finally {
    security(home, ['delete-keychain', keychain]);
  }
  assert.equal(existsSync(keychain), false, 'the drill removed its keychain');
  assert.equal(userSearchList(), before, "the user's keychain search list is as it was");
});

// --- What a process leaves running ------------------------------------------------

// A line of a script that starts a process which leaves its process group
// and its session, writes what it is (its PID, session and group) into
// `ids`, and sleeps as `mark`. Its output goes nowhere, so it holds no pipe
// of the service.
const leave = (ids: string, mark: string): string =>
  `perl -e 'use POSIX; my $s = POSIX::setsid(); die "setsid\\n" unless $s > 0; open(my $f, ">", shift) or die; print $f "pid=$$ sid=$s pgrp=", getpgrp(), "\\n"; close $f; exec @ARGV or die' ${ids} sleep ${mark} </dev/null >/dev/null 2>&1 &
while [ ! -s ${ids} ]; do sleep 0.05; done`;

// It led a session and a group of its own: it had left the group and the
// session of the process that started it.
function leftItsSession(ids: string): number {
  const match = /^pid=(\d+) sid=(\d+) pgrp=(\d+)$/.exec(ids.trim());
  assert.ok(match, `what the leftover wrote: ${ids}`);
  assert.equal(match[2], match[1], 'it led a session of its own');
  assert.equal(match[3], match[1], 'it led a process group of its own');
  return Number(match[1]);
}

test.skipIf(!MAC)('on a Mac a process that left its group and its session ends with the process that started it, at its normal end', async () => {
  const mark = marker();
  const d = await setup(workCopy([order('leave', 'out', ['sh', 'tools/leave.sh'])]), { 'tools/leave.sh': `mkdir -p out\n${leave('out/ids.txt', mark)}\necho "started: yes" > out/seen.txt\n` }, 'project', wallEnv('srt'));
  await worked(d, 'Please leave something running');
  leftItsSession(read(d, 'out/ids.txt'));
  await waitFor('the leftover to end', async () => (processesWith(mark).length === 0 ? true : undefined), 5_000);
});

test.skipIf(!MAC)('on a Mac a process that left its group and its session ends when its check is stopped at the time limit', async () => {
  const mark = marker();
  const held = marker();
  const check = `${leave('"$TMPDIR/ids"', mark)}\ncat "$TMPDIR/ids"\nsleep ${held}\n`;
  const p = proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [{ id: 'T', expected: 'the check hang passes', check: { kind: 'command', name: 'hang' } }], budget: { maxTokens: null, maxAttempts: 1 } });
  const d = await setup(
    script([{ match: 'count report', intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }] }]),
    { '.vigivela/checks.json': checksFile([{ name: 'hang', expected: 'Never ends.', run: ['sh', 'tools/hang.sh'], timeoutSeconds: 2 }]), 'tools/hang.sh': check },
    'project',
    wallEnv('srt'),
  );
  await acceptChecks(d);
  const orderId = await approved(d, 'Write the count report');
  const stopped = await until(d, orderId, 'the limit decision', inState('blocked'));
  const t = stopped.latestReview?.criteria.find((c) => c.criterionId === 'T');
  assert.equal(t?.evidence?.observed, 'hang: timed out after 2 s.');
  leftItsSession(t?.evidence?.runs?.[0]?.outputTail ?? '');
  await waitFor('the leftover and the check to end', async () => (processesWith(mark).length === 0 && processesWith(held).length === 0 ? true : undefined), 5_000);
});

test.skipIf(!MAC)('on a Mac a process that left its group and its session ends when the service is killed', async () => {
  const mark = marker();
  const held = marker();
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [
          { respond: 'artifacts', spawn: ['sh', '-c', `trap '' TERM; ${leave('"$TMPDIR/ids"', mark)}; sleep ${held}`], files: [{ path: 'result.txt', content: 'early\n' }] },
          { respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] },
        ],
      },
    ]),
    {},
    'project',
    wallEnv('srt'),
  );
  await approved(d, 'Write the result');
  await waitFor('the processes behind the wall to run', async () => (processesWith(held).length === 1 && processesWith(mark).length === 1 ? true : undefined));
  // What it wrote lies in its scratch space, in the service's state directory.
  const scratch = join(d.sb.stateDir, 'wall', 'scratch');
  const ids = readdirSync(scratch).map((id) => join(scratch, id, 'tmp', 'ids')).filter((path) => existsSync(path));
  assert.equal(ids.length, 1, 'the leftover wrote what it is into its scratch space');
  leftItsSession(readFileSync(ids[0] ?? '', 'utf8'));

  await d.service.kill();
  // Nobody stops them: they end because the service that held their lifeline is gone.
  await waitFor('the processes behind the wall to end', async () => (processesWith(held).length === 0 && processesWith(mark).length === 0 ? true : undefined), 5_000);
  d.service = await startService(d.sb);
});

// --- A process that ends its reaper ----------------------------------------------
//
// The reaper and the program share one sandbox, so a program can end the
// reaper and its watcher. The reaper is the parent of the program's first
// process, and its watcher started just before that process: ending every pid
// from the reaper up to the script's own ends both (a signal reaches nothing
// outside the sandbox). What it left running is then found by the service,
// from outside, by the sandbox it cannot leave.

const endReaper = 'p=$PPID; while [ "$p" -lt "$$" ]; do kill -KILL "$p" 2>/dev/null; p=$((p+1)); done';
const endWatcher = 'p=$(($PPID + 1)); while [ "$p" -lt "$$" ]; do kill -KILL "$p" 2>/dev/null; p=$((p+1)); done';
const waitForGo = 'while [ ! -e "$TMPDIR/go" ]; do sleep 0.05; done';

// The scratch space of the one run that wrote its leftover's ids, read from the host.
async function escapedRun(d: Drill, mark: string): Promise<string> {
  await waitFor('the leftover to run', async () => (processesWith(mark).length === 1 ? true : undefined));
  const scratch = join(d.sb.stateDir, 'wall', 'scratch');
  const runs = readdirSync(scratch).map((id) => join(scratch, id)).filter((dir) => existsSync(join(dir, 'tmp', 'ids')));
  assert.equal(runs.length, 1, 'the leftover wrote what it is into its scratch space');
  leftItsSession(readFileSync(join(runs[0] ?? '', 'tmp', 'ids'), 'utf8'));
  return runs[0] ?? '';
}

test.skipIf(!MAC)('on a Mac a process left by a program that ended its reaper and its watcher is ended by the service when the run ends', async () => {
  const mark = marker();
  const script = `mkdir -p out\necho "started: yes" > out/seen.txt\n${leave('"$TMPDIR/ids"', mark)}\n${waitForGo}\n${endReaper}\n`;
  const d = await setup(workCopy([order('escape', 'out', ['sh', 'tools/escape.sh'])]), { 'tools/escape.sh': script }, 'project', wallEnv('srt'));
  await approved(d, 'Please escape the reaper');
  const run = await escapedRun(d, mark);
  writeFileSync(join(run, 'tmp', 'go'), '');
  await waitFor('the leftover to end', async () => (processesWith(mark).length === 0 ? true : undefined), 5_000);
});

test.skipIf(!MAC)('on a Mac a process left by a check that ended its reaper and its watcher is ended by the service when the check ends', async () => {
  const mark = marker();
  const check = `${leave('"$TMPDIR/ids"', mark)}\n${waitForGo}\n${endReaper}\n`;
  const p = proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [{ id: 'E', expected: 'the check escape passes', check: { kind: 'command', name: 'escape' } }], budget: { maxTokens: null, maxAttempts: 1 } });
  const d = await setup(
    script([{ match: 'count report', intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }] }]),
    { '.vigivela/checks.json': checksFile([{ name: 'escape', expected: 'Ends its reaper.', run: ['sh', 'tools/escape.sh'], timeoutSeconds: 60 }]), 'tools/escape.sh': check },
    'project',
    wallEnv('srt'),
  );
  await acceptChecks(d);
  await approved(d, 'Write the count report');
  const run = await escapedRun(d, mark);
  writeFileSync(join(run, 'tmp', 'go'), '');
  await waitFor('the leftover to end', async () => (processesWith(mark).length === 0 ? true : undefined), 5_000);
});

test.skipIf(!MAC)('on a Mac a process left by a program that ended its watcher, and its reaper once the service was killed, is ended by the next service', async () => {
  const mark = marker();
  const held = marker();
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [
          { respond: 'artifacts', spawn: ['sh', '-c', `trap '' TERM; ${leave('"$TMPDIR/ids"', mark)}; ${endWatcher}; : > "$TMPDIR/alone"; ${waitForGo}; ${endReaper}; sleep ${held}`], files: [{ path: 'result.txt', content: 'early\n' }] },
          { respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] },
        ],
      },
    ]),
    {},
    'project',
    wallEnv('srt'),
  );
  await approved(d, 'Write the result');
  const run = await escapedRun(d, mark);

  // A watcher that is still there when the service is killed ends all of it, as it should.
  await waitFor('the watcher to be gone', async () => (existsSync(join(run, 'tmp', 'alone')) ? true : undefined));
  // With its watcher gone, nothing behind the wall ends the leftover when the
  // lifeline closes; with its reaper gone, the next service's ending of the
  // run's process group does not reach it either.
  await d.service.kill();
  writeFileSync(join(run, 'tmp', 'go'), '');
  await waitFor('the program to run without its reaper', async () => (processesWith(held).length === 1 ? true : undefined));
  await new Promise((resolve) => setTimeout(resolve, 500));
  assert.equal(processesWith(mark).length, 1, 'the leftover outlived the service that started it');
  // The next service finds the run's scratch space and ends what is in its sandbox.
  d.service = await startService(d.sb);
  await waitFor('the leftover and the program to end', async () => (processesWith(mark).length === 0 && processesWith(held).length === 0 ? true : undefined), 5_000);
});

test.skipIf(!MAC)('on a Mac a service with the wall stops at once: nothing the wall started keeps it waiting', async () => {
  const sb = await makeSandbox();
  const service = await startService(sb);
  const asked = performance.now();
  await service.stop();
  const took = performance.now() - asked;
  assert.ok(took < 2_000, `the service took ${Math.round(took)} ms to stop`);
});

// --- Scratch space -----------------------------------------------------------------

test.skipIf(!MAC)("on a Mac a process's scratch space is its own: what it writes there is gone when it ends, the next process does not find it, and the shared temporary directories take nothing", async () => {
  const name = `vgv-mac-drill-${process.pid}.txt`;
  // The service's own temporary directory, where the host keeps per-user scratch files.
  const hostTmp = tmpdir();
  const first = `mkdir -p first
{
  echo "tmpdir: $TMPDIR"
  echo "home: $HOME"
  echo left > "$TMPDIR/${name}" && echo "own tmp: written"
  echo left > "$HOME/${name}" && echo "own home: written"
  echo left > /tmp/${name} 2>/dev/null && echo "tmp: written" || echo "tmp: refused"
  echo left > /private/tmp/${name} 2>/dev/null && echo "private tmp: written" || echo "private tmp: refused"
  echo left > /tmp/claude/${name} 2>/dev/null && echo "shared: written" || echo "shared: refused"
  echo left > ${hostTmp}/${name} 2>/dev/null && echo "host tmp: written" || echo "host tmp: refused"
} > first/seen.txt 2>&1
`;
  const second = `mkdir -p second
{
  echo "tmpdir: $TMPDIR"
  echo "earlier tmp: $(cat "$(sed -n 's/^tmpdir: //p' first/seen.txt)/${name}" 2>&1 | sed 's/^.*: //')"
  echo "earlier home: $(cat "$(sed -n 's/^home: //p' first/seen.txt)/${name}" 2>&1 | sed 's/^.*: //')"
} > second/seen.txt 2>&1
`;
  const d = await setup(
    workCopy([order('first', 'first', ['sh', 'tools/first.sh']), order('second', 'second', ['sh', 'tools/second.sh'])]),
    { 'tools/first.sh': first, 'tools/second.sh': second },
    'project',
    wallEnv('srt'),
  );
  await worked(d, 'The first process');
  const one = seen(d, 'first/seen.txt');
  const scratch = join(d.sb.stateDir, 'wall', 'scratch');
  assert.ok(one.tmpdir?.startsWith(`${scratch}/`), 'its temporary directory was its own');
  assert.ok(one.home?.startsWith(`${scratch}/`), 'its home was its own');
  assert.deepEqual(
    [one['own tmp'], one['own home'], one.tmp, one['private tmp'], one.shared, one['host tmp']],
    ['written', 'written', 'refused', 'refused', 'refused', 'refused'],
  );
  for (const shared of ['/tmp', '/private/tmp/claude', hostTmp]) assert.equal(existsSync(join(shared, name)), false, `nothing landed in ${shared}`);
  // Gone with the process.
  assert.deepEqual(readdirSync(scratch), [], 'its scratch space went when it ended');

  // The next process reads, from its copy, where the first one's scratch space was, and finds nothing there.
  await worked(d, 'The second process');
  const two = seen(d, 'second/seen.txt');
  assert.notEqual(two.tmpdir, one.tmpdir, 'the next process has a scratch space of its own');
  assert.deepEqual([two['earlier tmp'], two['earlier home']], ['No such file or directory', 'No such file or directory']);
  assert.deepEqual(readdirSync(scratch), []);
});

// --- Where a process cannot write -----------------------------------------------------

test.skipIf(!MAC)('on a Mac a write outside what a process may write answers "no such file" for a directory that exists as for one that does not, and creates nothing on the host', async () => {
  const base = await makeTempDir('vgv-write-');
  const there = join(base, 'there');
  const missing = join(base, 'missing');
  await mkdir(there);
  const probe = `mkdir -p out
{
  echo "existing: $({ echo x > ${there}/made.txt; } 2>&1 | sed 's/^.*: //')"
  echo "missing: $({ echo x > ${missing}/made.txt; } 2>&1 | sed 's/^.*: //')"
} > out/seen.txt 2>&1
`;
  const d = await setup(workCopy([order('probe', 'out', ['sh', 'tools/probe.sh'])]), { 'tools/probe.sh': probe }, 'project', wallEnv('srt'));
  await worked(d, 'Run the probe of the writes');
  const saw = seen(d, 'out/seen.txt');
  assert.deepEqual([saw.existing, saw.missing], ['No such file or directory', 'No such file or directory']);
  assert.equal(existsSync(join(there, 'made.txt')), false, 'nothing was created in the directory that exists');
  assert.equal(existsSync(missing), false);
});

test.skipIf(!MAC)("on a Mac the runtime's shared scratch directory stays closed, to writes and to listing, when the owner shows /private/tmp", async () => {
  const name = `vgv-shared-${process.pid}-${randomBytes(6).toString('hex')}.txt`;
  const probe = `mkdir -p out
{
  echo "create: $({ echo x > /private/tmp/claude/${name}; } 2>&1 | sed 's/^.*: //')"
  echo "list: $(ls /private/tmp/claude 2>&1 | sed 's/^.*: //')"
} > out/seen.txt 2>&1
`;
  const d = await setup(workCopy([order('probe', 'out', ['sh', 'tools/probe.sh'])]), { 'tools/probe.sh': probe }, 'project', wallEnv('srt', ['/private/tmp']));
  try {
    await worked(d, 'Run the probe of the shared directory');
    const saw = seen(d, 'out/seen.txt');
    assert.equal(saw.create, 'No such file or directory');
    assert.equal(saw.list, 'No such file or directory');
    assert.equal(existsSync(join('/private/tmp/claude', name)), false, 'no file of the process lies in the shared directory');
  } finally {
    await rm(join('/private/tmp/claude', name), { force: true });
  }
});

// --- What names the machine -----------------------------------------------------------

test.skipIf(!MAC)('on a Mac a walled process learns nothing that names the machine: no host name, address, route, hardware identity or process list, no shared memory, and no file of the home through the data volume', async () => {
  // A file of the user's home, and the path that names it through the data volume.
  const d0 = await setup(script([]), {}, 'probe');
  const planted = join(d0.sb.env.HOME ?? '', 'planted.txt');
  const token = `planted-${randomBytes(8).toString('hex')}`;
  writeFileSync(planted, `${token}\n`);
  const throughData = `/System/Volumes/Data${realpathSync(planted)}`;
  assert.equal(readFileSync(throughData, 'utf8').trim(), token, 'outside the wall the data volume names the file');
  const shm = `const { dlopen } = require('bun:ffi'); const c = dlopen('/usr/lib/libSystem.B.dylib', { shm_open: { args: ['cstring', 'i32', 'i32'], returns: 'i32' }, shm_unlink: { args: ['cstring'], returns: 'i32' } }); const name = Buffer.from('/vgv-drill-${process.pid}\\0'); const fd = c.symbols.shm_open(name, 0x200 | 2, 0o600); if (fd >= 0) c.symbols.shm_unlink(name); console.log(fd >= 0 ? 'opened' : 'refused');`;
  const look = `mkdir -p out
{
  echo "hostname: $(hostname 2>/dev/null)"
  echo "uname: $(uname -n 2>/dev/null)"
  echo "addresses: $(ifconfig 2>/dev/null | grep -c 'inet ')"
  echo "routes: $(netstat -rn 2>/dev/null | grep -c -E '^(default|[0-9])')"
  echo "hardware: $(ioreg -l 2>/dev/null | grep -c -E 'IOPlatformSerialNumber|IOPlatformUUID')"
  echo "processes: ${COUNT_PROCESSES}"
  echo "data volume: $(cat ${throughData} 2>&1 | sed 's/^.*: //')"
  echo "shared memory: $(${process.execPath} -e "${shm.replaceAll('"', '\\"')}" 2>&1 | tail -1)"
  echo "system: $(uname -s)"
} > out/seen.txt 2>&1
`;
  const d = await setup(workCopy([order('machine', 'out', ['sh', 'tools/look.sh'])]), { 'tools/look.sh': look }, 'project', wallEnv('srt', [dirname(process.execPath)]));
  await worked(d, 'Look at the machine');
  const saw = seen(d, 'out/seen.txt');
  assert.equal(saw.system, 'Darwin', 'the probe ran');
  assert.deepEqual(
    { hostname: saw.hostname ?? '', uname: saw.uname ?? '', addresses: saw.addresses, routes: saw.routes, hardware: saw.hardware, processes: saw.processes, data: saw['data volume'], shm: saw['shared memory'] },
    { hostname: '', uname: '', addresses: '0', routes: '0', hardware: '0', processes: '0', data: 'No such file or directory', shm: 'refused' },
  );
  const text = read(d, 'out/seen.txt');
  assert.equal(text.includes(token), false);
  assert.equal(text.includes(hostname()), false, 'the host name is nowhere in what it saw');
});

// --- The real agent's login ----------------------------------------------------------

test.skipIf(!MAC)('on a Mac an agent whose login is in the keychain is not started behind the wall: the executor and the order say why, and nobody is asked to install anything', async () => {
  const scenarios = [{ match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [] }];
  // Chosen while its login was a file; then the login moves into the keychain.
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios }, {}, { wall: 'srt' });
  // Vigivela's own login, where the service keeps it (`VIGIVELA_CLAUDE_LOGIN_DIR`, or beside its state directory).
  await rm(join(d.sb.env.VIGIVELA_CLAUDE_LOGIN_DIR ?? join(dirname(d.sb.stateDir), 'vigivela-claude', 'login'), '.credentials.json'));
  await d.fake.set({ auth: SUBSCRIPTION, login: 'keychain', scenarios });
  // The program still says it is logged in: outside the wall it reaches its keychain.
  const view = await config(d);
  const connection = view.connections.find((c) => c.executor === 'claude-code');
  assert.equal(connection?.status, 'login_required');
  const why = connection?.detail ?? '';
  assert.match(why, /a login in the macOS keychain cannot be reached behind the wall/);
  assert.match(why, /run "vigivela login" to sign in/);
  assert.doesNotMatch(why, /VIGIVELA_WALL=off|model-api/);

  const orderId = await submit(d, 'Write a greeting file');
  const waited = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.equal(waited.nextAction.actor, 'person', 'it waits for the owner, not for a retry');
  const detail = waited.waiting?.detail ?? '';
  assert.match(detail, /keychain/);
  // It names no directory of the machine and no tool to install.
  for (const message of [why, detail]) {
    assert.doesNotMatch(message, /\//);
    assert.doesNotMatch(message, /install|bubblewrap|bwrap|socat/i);
  }
  // The agent was never started.
  assert.doesNotMatch(d.service.log(), /started executor process/);
});
