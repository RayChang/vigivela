// The wall on the sandbox runtime, piece by piece: how the runtime's command
// is read back and what this wall adds to it, the bridges a killed service
// leaves, and one wall built for real from the sources (the drills build it
// from the compiled program).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { additions, endLeftoverBridges, hardened, macAdditions, macCommandParts, macEnvironment, runProcesses, sandboxRuntimeWall, shellQuote, shellWords, type SandboxQuery } from '../../src/engine/sandbox-runtime.ts';
import { detectWall, findProgram, WallRefusal } from '../../src/engine/wall.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';
import { secretsDirOf } from '../../src/project/secrets.ts';
import { bridgePrefix, MAC } from '../helpers/wall.ts';

const children: number[] = [];
afterEach(async () => {
  for (const pid of children.splice(0)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

const AWKWARD = ['plain', '', 'two words', "it's", `"double"`, '$HOME', '`id`', 'a\\b', 'line\nbreak', 'tab\there', '--', '*', 'ünï', "''", "'"];

test('a word is quoted the way the runtime quotes, and the words of a command line are read back as they were', () => {
  assert.equal(shellQuote('plain-1.2/x:y@z+w,v'), 'plain-1.2/x:y@z+w,v');
  assert.equal(shellQuote(''), "''");
  assert.equal(shellQuote('two words'), "'two words'");
  assert.equal(shellQuote("it's"), `'it'"'"'s'`);
  // A word that starts with "=" is not bare: a shell would take it for something else.
  assert.equal(shellQuote('=x'), "'=x'");
  assert.equal(shellQuote('a=b'), 'a=b');
  assert.deepEqual(shellWords(AWKWARD.map(shellQuote).join(' ')), AWKWARD);
  assert.deepEqual(shellWords(`bwrap --setenv A 'b c' -- /bin/sh -c 'echo '"'"'x'"'"''`), ['bwrap', '--setenv', 'A', 'b c', '--', '/bin/sh', '-c', "echo 'x'"]);
  assert.deepEqual(shellWords('  a   b  '), ['a', 'b']);
  assert.deepEqual(shellWords(''), []);
});

test('a command line in a form the pinned runtime does not write is refused, not guessed at', () => {
  for (const line of [`a "b c"`, 'a\\ b', 'a $HOME', 'a `id`', "a 'unterminated", 'a;b', 'a|b', 'a>b', 'a\tb', 'a\nb', 'a "', `a "'x`, 'a ~', 'a (b)', 'a &', 'a #b', 'a *']) {
    assert.throws(() => shellWords(line), (error: unknown) => error instanceof WallRefusal && /in a form this wall does not know/.test(error.message), JSON.stringify(line));
  }
});

test('what this wall adds goes after everything the runtime mounts and before the command it runs', () => {
  const words = ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--setenv', 'TMPDIR', '/tmp/claude', '--', '/bin/sh', '-c', 'echo -- x'];
  assert.deepEqual(hardened(words, '/usr/bin/bwrap', ['--tmpfs', '/tmp/claude']), ['/usr/bin/bwrap', '--ro-bind', '/', '/', '--setenv', 'TMPDIR', '/tmp/claude', '--tmpfs', '/tmp/claude', '--', '/bin/sh', '-c', 'echo -- x']);
  // Not the program this wall told the runtime to use, or no command at all: nothing is started.
  assert.throws(() => hardened(['/elsewhere/bwrap', '--', 'true'], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
  assert.throws(() => hardened(['/usr/bin/bwrap', '--ro-bind', '/', '/'], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
  assert.throws(() => hardened([], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
});

test('the additions give a process a scratch space and a home of its own, no variable of the service, and cover a directory of the service inside what is shown', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const run = join(base, 'run');
  const copy = join(state, 'work', 'att_1', 'tree');
  const helper = join(state, 'wall', 'apply-seccomp-x64');
  const agent = join(state, 'wall', 'srt-proxy-agent.jar');
  for (const dir of [copy, join(state, 'wall'), run]) mkdirSync(dir, { recursive: true });
  const options = { home: join(base, 'home'), hidden: [state, run, join(base, 'not-there')], helper, javaAgent: agent };
  const always = ['--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--tmpfs', '/tmp/claude', '--setenv', 'TMPDIR', '/tmp', '--dir', join(base, 'home'), '--setenv', 'JAVA_TOOL_OPTIONS', `-javaagent:${agent}`];

  // Nothing of the service lies inside what is shown: nothing to cover.
  assert.deepEqual(additions(options, ['/usr', copy, helper], { root: join(base, 'project'), source: copy, writable: true }), always);

  // The owner listed the directory around everything: the state and runtime
  // directories are covered, and what must be seen inside them is put back
  // afterwards, the copy writable.
  assert.deepEqual(additions(options, ['/usr', base], { root: join(base, 'project'), source: copy, writable: true }), [
    ...always,
    '--tmpfs', state,
    '--tmpfs', run,
    '--ro-bind', helper, helper,
    '--ro-bind', agent, agent,
    '--bind', copy, copy,
  ]);
  // A check reads the project itself, which holds no directory of the service: only the helpers come back.
  const project = join(base, 'project');
  mkdirSync(project);
  assert.deepEqual(additions(options, ['/usr', base], { root: project, source: project, writable: false }).slice(always.length), ['--tmpfs', state, '--tmpfs', run, '--ro-bind', helper, helper, '--ro-bind', agent, agent]);
  // A copy that is only to be read is put back read-only.
  assert.deepEqual(additions(options, ['/usr', base], { root: project, source: copy, writable: false }).slice(-3), ['--ro-bind', copy, copy]);
  // A path with a space is quoted for the Java runtime, which splits the variable on spaces.
  assert.equal(additions({ ...options, javaAgent: '/a b/agent.jar' }, [], { root: project, source: project, writable: false }).at(always.length - 1), '"-javaagent:/a b/agent.jar"');
});

// A process that looks like a bridge: one argument starts with UNIX-LISTEN:<socket>,
function fakeBridge(socket: string): number {
  const child = spawn('sh', ['-c', 'sleep 300', `UNIX-LISTEN:${socket},fork`], { stdio: 'ignore', detached: true });
  children.push(child.pid ?? 0);
  return child.pid ?? 0;
}
// Processes on the host that listen on a socket for a wall.
function listeners(socket: string): number[] {
  const found: number[] = [];
  for (const name of readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0').some((arg) => arg.startsWith(`UNIX-LISTEN:${socket},`))) found.push(Number(name));
    } catch {
      // Gone meanwhile.
    }
  }
  return found;
}
const alive = (pid: number): boolean => existsSync(`/proc/${pid}`) && !/\) Z /.test(spawnSync('cat', [`/proc/${pid}/stat`], { encoding: 'utf8' }).stdout);

// Skipped on darwin: the Mac engine starts no bridge process of its own (decision 8 of the Mac round's task file), so there is none to leave or end.
test.skipIf(MAC)('the bridges a killed service wrote down are ended by the next one, and nothing else is touched', async () => {
  const dir = await makeTempDir('vgv-srt-');
  const mine = join(dir, 'claude-http-0123456789abcdef.sock');
  const other = join(dir, 'claude-http-fedcba9876543210.sock');
  const precious = join(dir, 'precious.txt');
  for (const file of [mine, other, precious]) writeFileSync(file, 'x');
  const left = fakeBridge(mine);
  const foreign = fakeBridge(other);
  // The shell's forked child carries the shell's arguments until it calls exec, so wait until only the shell carries them.
  await waitFor('one process to carry each stand-in\'s socket', async () => {
    const mineNow = listeners(mine);
    const otherNow = listeners(other);
    return alive(left) && alive(foreign) && mineNow.length === 1 && mineNow[0] === left && otherNow.length === 1 && otherNow[0] === foreign ? true : undefined;
  });
  // The record names the socket of this service, and two things a record must never make it delete or end.
  writeFileSync(join(dir, 'bridges.json'), JSON.stringify({ sockets: [mine, precious, '/etc/hostname', 42] }));
  const lines: string[] = [];
  endLeftoverBridges(dir, (m) => void lines.push(m));
  await waitFor('the bridge to end', async () => (alive(left) ? undefined : true));
  assert.deepEqual(lines, [`wall: ended a bridge process (${left}) that an earlier run of the service left behind`]);
  assert.equal(alive(foreign), true, 'a bridge of another program is not this service\'s to end');
  assert.deepEqual(readdirSync(dir).sort(), ['claude-http-fedcba9876543210.sock', 'precious.txt']);
  assert.equal(existsSync('/etc/hostname'), true);

  // No record, or one that is not a record: nothing happens.
  endLeftoverBridges(dir, (m) => void lines.push(m));
  writeFileSync(join(dir, 'bridges.json'), 'not json');
  endLeftoverBridges(dir, (m) => void lines.push(m));
  assert.equal(lines.length, 1);
  assert.equal(alive(foreign), true);
});

// Skipped on darwin: the Mac engine has no bridge and needs no socat.
test.skipIf(MAC)('of two bridge programs on the PATH the wall takes the one it shows, whichever comes first', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const first = join(base, 'first');
  mkdirSync(first);
  writeFileSync(join(first, 'socat'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(first, 'socat'), 0o755);
  const lines: string[] = [];
  const config = { home: join(base, 'home'), hidden: [state], helperDir: join(state, 'wall'), log: (m: string) => void lines.push(m) };
  const wall = await sandboxRuntimeWall({ ...config, read: bridgePrefix(), path: `${first}:${process.env.PATH}` });
  await wall.close();
  assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
  // Where none of them is shown the reason is the same as before, and nothing is started.
  const only = join(base, 'only');
  mkdirSync(only);
  for (const tool of ['bwrap', 'rg']) symlinkSync(findProgram(tool, process.env.PATH) ?? `/usr/bin/${tool}`, join(only, tool));
  const none = await sandboxRuntimeWall({ ...config, read: [], path: `${first}:${only}` });
  await none.close();
  assert.deepEqual(none.containment, { mode: 'unavailable', detail: 'socat is installed outside what the wall shows' });
});

test('a wall built from the sources confines a process and hands it its arguments as they were', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const project = join(base, 'project');
  mkdirSync(project);
  writeFileSync(join(base, 'outside.txt'), 'host only\n');
  writeFileSync(join(project, 'show.sh'), 'for a in "$@"; do printf "[%s]" "$a"; done; echo; cat ../outside.txt 2>&1; echo "java=$JAVA_TOOL_OPTIONS"\n');
  // The runtime reads the service's own option from process.env when it builds its command.
  const javaBefore = process.env.JAVA_TOOL_OPTIONS;
  process.env.JAVA_TOOL_OPTIONS = '-Dservice=1';
  const lines: string[] = [];
  const wall = await detectWall({ mode: 'srt', read: bridgePrefix().join(':') || undefined, hidden: [state], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  try {
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
    assert.equal(wall.refuses('a program', { hosts: ['api.anthropic.com'] }), null, 'this wall can give a process hosts');
    const walled = await wall.wrap(['sh', 'show.sh', ...AWKWARD], { root: project, source: project, writable: false }, { PATH: process.env.PATH, SECRET: 'not passed on', JAVA_TOOL_OPTIONS: '-Dservice=1' });
    assert.equal(walled.label, 'sh');
    assert.equal(walled.env.SECRET, undefined);
    const ran = spawnSync(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, encoding: 'utf8', timeout: 20_000 });
    walled.release();
    assert.equal(ran.status, 0, ran.stderr);
    assert.ok(ran.stdout.startsWith(`${AWKWARD.map((a) => `[${a}]`).join('')}\n`), ran.stdout);
    assert.match(ran.stdout, /outside\.txt: No such file or directory/);
    if (MAC) {
      // darwin: the runtime's own agent, followed by the runtime's own option; the service's -Dservice=1 is still not passed on.
      assert.match(ran.stdout, new RegExp(`java=-javaagent:${join(state, 'wall', 'srt-proxy-agent.jar').replace(/[.]/g, '\\.')}( -Djava\\.net\\.preferIPv4Stack=true)?\n$`), 'the service\'s own option is not passed on');
    } else {
      assert.match(ran.stdout, new RegExp(`java=-javaagent:${join(state, 'wall', 'srt-proxy-agent.jar').replace(/[.]/g, '\\.')}\n$`), 'the service\'s own option is not passed on');
    }
    // A program that is not there, one named by a path the wall does not show, and one of the service's own.
    await assert.rejects(wall.wrap(['no-such-program-anywhere'], { root: project, source: project, writable: false }, {}), /it is not on the PATH/);
    mkdirSync(join(base, 'elsewhere'));
    writeFileSync(join(base, 'elsewhere', 'tool.sh'), '#!/bin/sh\ntrue\n');
    chmodSync(join(base, 'elsewhere', 'tool.sh'), 0o755);
    await assert.rejects(wall.wrap([join(base, 'elsewhere', 'tool.sh')], { root: project, source: project, writable: false }, {}), /^Error: Cannot start .*tool\.sh: it lies outside what the wall shows\.$/);
    await assert.rejects(wall.wrap([join(state, 'wall', `apply-seccomp-${process.arch}`)], { root: project, source: project, writable: false }, {}), /it lies outside what the wall shows/);
    await assert.rejects(wall.wrap([], { root: project, source: project, writable: false }, {}), /A process needs a command/);
  } finally {
    if (javaBefore === undefined) delete process.env.JAVA_TOOL_OPTIONS;
    else process.env.JAVA_TOOL_OPTIONS = javaBefore;
    if (MAC) {
      // darwin: the Mac engine starts no bridge (decision 8), so closing the wall has none to end.
      await wall.close();
    } else {
      // Closing the wall ends its bridges while the service still runs.
      const sockets = (JSON.parse(readFileSync(join(state, 'wall', 'bridges.json'), 'utf8')) as { sockets: string[] }).sockets;
      assert.ok(sockets.length > 0 && sockets.every((socket) => listeners(socket).length === 1), 'one bridge listens on each recorded socket');
      await wall.close();
      await waitFor('the bridges of the closed wall to end', async () => (sockets.some((socket) => listeners(socket).length > 0) ? undefined : true), 5_000);
    }
  }
  assert.equal(existsSync(join(state, 'wall', 'bridges.json')), false, 'a wall that is closed leaves no record of bridges');
  // The owner listed the directory around the state directory: a program in it is still not started.
  const around = await detectWall({ mode: 'srt', read: [base, ...bridgePrefix()].join(':'), hidden: [state], path: `${join(state, 'wall')}:${process.env.PATH}`, helperDir: join(state, 'wall'), log: () => {} });
  try {
    assert.equal(around.containment.mode, 'srt');
    // darwin has no seccomp helper in the service's directory, so the program in it is a stand-in of the test's own.
    const inService = MAC ? 'service-tool.sh' : `apply-seccomp-${process.arch}`;
    if (MAC) {
      mkdirSync(join(state, 'wall'), { recursive: true });
      writeFileSync(join(state, 'wall', inService), '#!/bin/sh\ntrue\n');
      chmodSync(join(state, 'wall', inService), 0o755);
    }
    await assert.rejects(around.wrap([join(state, 'wall', inService)], { root: project, source: project, writable: false }, {}), /it lies in a directory of the service/);
    // Nor when the service's PATH leads into it.
    await assert.rejects(around.wrap([inService], { root: project, source: project, writable: false }, {}), /it lies in a directory of the service/);
  } finally {
    await around.close();
  }
  // The same tools, called by name where the owner listed nothing: a wall that cannot work says so.
  const none = await sandboxRuntimeWall({ home: join(base, 'home'), read: [], hidden: [state], path: join(base, 'empty'), helperDir: join(state, 'wall'), log: () => {} });
  // darwin: the Mac engine needs none of these tools (it calls the system's sandbox-exec), so a PATH without them changes nothing.
  if (!MAC) {
    assert.deepEqual(none.containment, { mode: 'unavailable', detail: 'bwrap is not installed' });
    assert.match(none.refuses('x', { hosts: [] }) ?? '', /Install bubblewrap, or run the service with VIGIVELA_WALL=off/);
  } else {
    assert.equal(none.containment.mode, 'srt');
  }
  await none.close();
});

test('the additions cover the secrets directory a view names, where it lies inside what the process is shown', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const helper = join(state, 'wall', 'apply-seccomp-x64');
  const agent = join(state, 'wall', 'srt-proxy-agent.jar');
  const project = join(base, 'project');
  const other = join(base, 'other');
  const copy = join(state, 'work', 'att_1', 'tree');
  for (const dir of [join(state, 'wall'), copy, secretsDirOf(project), secretsDirOf(other)]) mkdirSync(dir, { recursive: true });
  const options = { home: join(base, 'home'), hidden: [state], helper, javaAgent: agent };
  const hidden = [secretsDirOf(project), secretsDirOf(other), secretsDirOf(join(base, 'never-initialized'))];
  const covered = (shown: string[], source: string): string[] => {
    const extra = additions(options, shown, { root: project, source, writable: source === copy, hidden });
    return extra.flatMap((flag, i) => (flag === '--tmpfs' && extra[i + 1] !== '/tmp/claude' ? [extra[i + 1] ?? ''] : []));
  };
  // A process that is shown the project itself.
  assert.deepEqual(covered(['/usr', project, helper, agent], project), [secretsDirOf(project)]);
  // One that works in a copy: the copy holds none, and the project is not shown.
  assert.deepEqual(covered(['/usr', copy, helper, agent], copy), []);
  // The owner listed the directory around everything: the service's own and both projects'.
  assert.deepEqual(covered(['/usr', base], project), [state, secretsDirOf(project), secretsDirOf(other)]);
  // Without the view's word for it nothing of the project is covered.
  assert.equal(additions(options, ['/usr', project], { root: project, source: project, writable: false }).includes(secretsDirOf(project)), false);
});

// --- The runtime's command on a Mac, taken apart ---------------------------------------

const COMMAND = 'echo reaper';
const GOOD = `env A=1 B='two words' /usr/bin/sandbox-exec -p '(version 1)' /bin/sh -c '${COMMAND}'`;
const form = (inner: string): string[] => ['/bin/sh', '-c', inner];

test('the runtime\'s command on a Mac is taken apart into its variables and its profile', () => {
  assert.deepEqual(macCommandParts(form(GOOD), COMMAND), { assignments: { A: '1', B: 'two words' }, profile: '(version 1)' });
});

test('a command of the runtime in any other form is refused', () => {
  const bad: Record<string, string[]> = {
    'wrong length': ['/bin/sh', '-c', GOOD, 'extra'],
    'another shell': ['/bin/bash', '-c', GOOD],
    'not -c': ['/bin/sh', '-x', GOOD],
    'no env': form(GOOD.replace(/^env /, 'echo ')),
    'no -p': form(GOOD.replace(' -p ', ' -q ')),
    'another program': form(GOOD.replace('/usr/bin/sandbox-exec', '/usr/bin/other-exec')),
    'another command word': form(GOOD.replace(COMMAND, 'echo other')),
    'trailing words': form(`${GOOD} extra`),
    'a word that is no assignment': form(GOOD.replace('A=1', 'A')),
  };
  for (const [what, argv] of Object.entries(bad)) {
    assert.throws(() => macCommandParts(argv, COMMAND), (error) => error instanceof WallRefusal && /in a form this wall does not know/.test(error.message), what);
  }
});

test('on a Mac a process is pointed at its own temporary directory and its own home by every variable that names one', () => {
  const env = { PATH: '/usr/bin', HOME: '/Users/u', TMPDIR: '/var/folders/x', OWN_DIR: '/Users/u/agent-login', FAR_DIR: '/opt/agent', WORD: 'plain', OTHER: '/Users/u/else' };
  const needs = { inherit: ['OWN_DIR', 'FAR_DIR', 'WORD', 'ABSENT'], temp: ['AGENT_TMP'] };
  assert.deepEqual(macEnvironment(env, needs, '/Users/u', '/state/wall/scratch/run'), {
    PATH: '/usr/bin',
    HOME: '/state/wall/scratch/run/home',
    TMPDIR: '/state/wall/scratch/run/tmp',
    AGENT_TMP: '/state/wall/scratch/run/tmp',
    // A directory of the user's home is found in the process's own home, where the files it needs are linked and it may write.
    OWN_DIR: '/state/wall/scratch/run/home/agent-login',
    FAR_DIR: '/opt/agent',
    WORD: 'plain',
  });
});

test('a directory named in a roundabout way ends in the process\'s own home or is left as it is, never beside that home', () => {
  const own = '/state/wall/scratch/run/home';
  const moved = (value: string): string | undefined => macEnvironment({ CFG: value }, { inherit: ['CFG'] }, '/Users/u', '/state/wall/scratch/run').CFG;
  assert.equal(moved('/Users/u/a/../b/'), `${own}/b`);
  assert.equal(moved('/Users/u/a/../../x'), '/Users/u/a/../../x', 'it is outside the home');
  assert.equal(moved('/Users/u/../../etc'), '/Users/u/../../etc');
  assert.equal(moved('/Users/u'), '/Users/u');
  assert.equal(moved('/Users/u/'), '/Users/u/');
  assert.equal(moved('/Users/under/a'), '/Users/under/a');
  assert.equal(moved('a/b'), 'a/b');
  // A Mac's file system takes both for the same directory; elsewhere they are two.
  assert.equal(moved('/users/U/a/b'), MAC ? `${own}/a/b` : '/users/U/a/b');
});

test.skipIf(!MAC)('on a Mac the wall starts and confines when the state directory is reached through a link', async () => {
  // A Mac's sandbox judges a path where it really is, so the wall's own files
  // must be shown there, not under the link the service was given.
  const base = await makeTempDir('vgv-srt-link-');
  mkdirSync(join(base, 'real'));
  symlinkSync(join(base, 'real'), join(base, 'link'));
  const state = join(base, 'link', 'state');
  const project = join(base, 'project');
  mkdirSync(project);
  writeFileSync(join(project, 'hello.sh'), 'echo hello from behind the wall\n');
  const lines: string[] = [];
  const wall = await detectWall({ mode: 'srt', read: undefined, hidden: [join(base, 'real', 'state')], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  try {
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, lines.join('; '));
    const walled = await wall.wrap(['sh', 'hello.sh'], { root: project, source: project, writable: false }, { PATH: process.env.PATH });
    try {
      const ran = spawnSync(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, encoding: 'utf8', timeout: 20_000 });
      assert.equal(ran.stdout, 'hello from behind the wall\n', `status ${ran.status}, signal ${ran.signal}, stderr ${ran.stderr}`);
    } finally {
      walled.release();
    }
  } finally {
    await wall.close();
  }
});

test("a run's processes are the sandboxed ones that may read its directory and not the directory beside it", () => {
  // 11: a process of the run. 12: a process of another run. 13: not in a
  // sandbox. 14: a sandboxed helper of the system that may read most files.
  const reads: Record<number, string[]> = { 11: ['/s/run'], 12: ['/s/other'], 13: ['/s/run', '/s/elsewhere'], 14: ['/s/run', '/s/other', '/s/elsewhere'] };
  const query: SandboxQuery = {
    pids: () => [11, 12, 13, 14],
    sandboxed: (pid) => pid !== 13,
    mayRead: (pid, path) => (reads[pid] ?? []).includes(path),
  };
  assert.deepEqual(runProcesses(query, '/s/run', '/s/elsewhere'), [11]);
  assert.deepEqual(runProcesses(query, '/s/other', '/s/elsewhere'), [12]);
});

test('the additions cover a hidden file with an empty file and a hidden directory with an empty directory, found by where they really lie; with no hidden path they are what they were', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const helper = join(state, 'wall', 'apply-seccomp-x64');
  const agent = join(state, 'wall', 'srt-proxy-agent.jar');
  const project = join(base, 'project');
  const outside = join(base, 'outside');
  for (const dir of [join(state, 'wall'), join(project, 'test/holdout'), outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(project, 'test/holdout/expect.txt'), 'SECRET\n');
  writeFileSync(join(project, 'holdout.key'), 'KEY\n');
  writeFileSync(join(outside, 'other.key'), 'KEY\n');
  symlinkSync('test/holdout', join(project, 'dirlink'));
  symlinkSync('holdout.key', join(project, 'keylink'));
  const real = realpathSync(project);
  const options = { home: join(base, 'home'), hidden: [state], helper, javaAgent: agent };
  const shown = ['/usr', project, helper, agent];
  const view = { root: project, source: project, writable: false };
  // What every process gets, whatever is hidden (what the configuration was before a hidden path of a holdout check was a thing).
  const fixed = ['--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--tmpfs', '/tmp/claude', '--setenv', 'TMPDIR', '/tmp', '--dir', join(base, 'home'), '--setenv', 'JAVA_TOOL_OPTIONS', `-javaagent:${agent}`];
  assert.deepEqual(additions(options, shown, view), fixed);
  assert.deepEqual(additions(options, shown, { ...view, hidden: [] }), fixed, 'an empty list hides nothing');
  // A hidden directory is covered by an empty one, a hidden file by an empty file (a tmpfs mounts on a directory only).
  assert.deepEqual(additions(options, shown, { ...view, hidden: [join(project, 'test/holdout')] }), [...fixed, '--tmpfs', join(real, 'test/holdout')]);
  assert.deepEqual(additions(options, shown, { ...view, hidden: [join(project, 'holdout.key')] }), [...fixed, '--ro-bind', '/dev/null', join(real, 'holdout.key')]);
  assert.deepEqual(additions(options, shown, { ...view, hidden: [join(project, 'test/holdout'), join(project, 'holdout.key')] }), [...fixed, '--tmpfs', join(real, 'test/holdout'), '--ro-bind', '/dev/null', join(real, 'holdout.key')]);
  // Found by where it really lies: a hidden path named through a link is the same path, and is covered once.
  assert.deepEqual(additions(options, shown, { ...view, hidden: [join(project, 'dirlink'), join(project, 'test/holdout'), join(project, 'keylink')] }), [...fixed, '--tmpfs', join(real, 'test/holdout'), '--ro-bind', '/dev/null', join(real, 'holdout.key')]);
  // A hidden path that is not there, or not inside what the process is shown, adds nothing.
  assert.deepEqual(additions(options, shown, { ...view, hidden: [join(project, 'later/secret'), join(outside, 'other.key')] }), fixed);
  // A copy that holds none of the project's hidden paths needs none of them covered.
  const copy = join(state, 'work', 'att_1', 'tree');
  mkdirSync(copy, { recursive: true });
  assert.deepEqual(additions(options, ['/usr', copy, helper, agent], { root: project, source: copy, writable: true, hidden: [join(project, 'test/holdout'), join(project, 'holdout.key')] }), fixed);
});

// On a Mac a hidden path of a check reaches the profile as `hidden`, where it
// really lies (at the call of `macAdditions` in src/engine/sandbox-runtime.ts).
// The lines held here are the ones the drills showed to keep a hidden file and
// a hidden directory from a process behind the Mac's wall, by their own names,
// through links and in another case (drill-holdout, drill-holdout-links,
// drill-holdout-case-names; the Mac round,
// tasks/2026-12-15-judging-roles-mac-round/todo.md). The function is pure, so
// this runs on every system.
test('on a Mac the profile closes a hidden file and a hidden directory of a check to reading and writing, as if they were not there; with no hidden path it is what it was', () => {
  const project = '/private/var/vgv-test/project';
  const state = '/private/var/vgv-test/state';
  const shown = ['/usr', '/bin', project];
  const own = [project, join(state, 'wall', 'scratch', 'run')];
  const closed = (path: string): string => `(deny file-read* file-read-data file-read-metadata file-write* file-write-create file-write-unlink file-write-data (subpath "${path}") (with errno 2))`;
  const dir = join(project, 'test/holdout');
  const file = join(project, 'holdout.key');
  // The service's own directory lies outside what is shown: nothing is added for it.
  const plain = macAdditions(shown, [state], own);
  assert.equal(plain.includes(project + '/'), false, plain);
  // A hidden directory and a hidden file: each is closed to every read and write, and answers "no such file".
  assert.equal(macAdditions(shown, [state, dir], own), `${plain}${closed(dir)}\n`);
  assert.equal(macAdditions(shown, [state, file], own), `${plain}${closed(file)}\n`);
  assert.equal(macAdditions(shown, [state, dir, file], own), `${plain}${closed(dir)}\n${closed(file)}\n`);
  // Named twice, closed once; a hidden path outside what is shown adds nothing.
  assert.equal(macAdditions(shown, [state, dir, file, dir, '/private/var/vgv-test/outside/other.key'], own), `${plain}${closed(dir)}\n${closed(file)}\n`);
});
