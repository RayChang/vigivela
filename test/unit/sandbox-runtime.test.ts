// The wall on the sandbox runtime, piece by piece: how the runtime's command
// is read back and what this wall adds to it, the bridges a killed service
// leaves, and one wall built for real from the sources (the drills build it
// from the compiled program).
import { afterEach, test } from 'bun:test';
import { SandboxManager } from '@anthropic-ai/sandbox-runtime';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { additions, hardened, linkNeeded, linuxOffline, macAdditions, MAC_REAPER, macOffline, macCommandParts, macEnvironment, runProcesses, sandboxRuntimeWall, shellQuote, shellWords, srtFilesystem, type SandboxQuery } from '../../src/engine/sandbox-runtime.ts';
import { endLeftoverBridges } from '../../src/engine/wall-bridges.ts';
import { detectWall, findProgram, WallRefusal } from '../../src/engine/wall.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';
import { startChild, stopGroup } from '../../src/executor/process.ts';
import { secretsDirOf } from '../../src/project/secrets.ts';
import { bridgePrefix, ENGINE_NAME, engineMissing, ENGINES, MAC } from '../helpers/wall.ts';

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
  // The runtime's session of its own is taken out, where it is a flag and nowhere else.
  assert.deepEqual(hardened(['/usr/bin/bwrap', '--new-session', '--die-with-parent', '--setenv', 'A', '--new-session', '--', 'echo', '--new-session'], '/usr/bin/bwrap', []), ['/usr/bin/bwrap', '--die-with-parent', '--setenv', 'A', '--new-session', '--', 'echo', '--new-session']);
  // Not the program this wall told the runtime to use, or no command at all: nothing is started.
  assert.throws(() => hardened(['/elsewhere/bwrap', '--', 'true'], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
  assert.throws(() => hardened(['/usr/bin/bwrap', '--ro-bind', '/', '/'], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
  assert.throws(() => hardened([], '/usr/bin/bwrap', []), (error: unknown) => error instanceof WallRefusal);
});

test('the offline Linux command keeps the namespace and seccomp helper without the runtime relay', () => {
  const socket = '/tmp/proxy.sock';
  const helper = '/state/apply-seccomp';
  const args = ['/usr/bin/bwrap', '--unshare-net', '--bind', socket, socket, '--ro-bind', '/usr', '/usr', '--setenv', 'HTTP_PROXY', 'fixture', '--setenv', 'KEEP', '--setenv', '--unsetenv', 'SRT_ALLOW_NESTED_USERNS', '--', '/bin/sh', '-c', 'runtime relay'];
  assert.deepEqual(linuxOffline(args, helper, [socket], 'exec /bin/true'), [
    '/usr/bin/bwrap', '--unshare-net', '--ro-bind', '/usr', '/usr', '--setenv', 'KEEP', '--setenv', '--unsetenv', 'SRT_ALLOW_NESTED_USERNS',
    '--ro-bind', '/dev/null', socket, '--setenv', 'SRT_ALLOW_NESTED_USERNS', '0', '--', helper, '/bin/sh', '-c', 'exec /bin/true',
  ]);
  for (const bad of [
    args.filter(word => word !== '--unshare-net'),
    [args[0]!, '--unknown-flag', ...args.slice(1)],
    args.slice(0, -1),
  ]) {
    assert.throws(() => linuxOffline(bad, helper, [socket], 'exec /bin/true'), WallRefusal);
  }
});

test('the offline Mac profile explicitly denies each proxy endpoint', () => {
  assert.equal(macOffline([3128, 1080, 3128]), [
    '(deny network-outbound network-bind network-inbound)',
    '(deny network-outbound (remote ip "localhost:3128"))',
    '(deny network-bind (local ip "localhost:3128"))',
    '(deny network-inbound (local ip "localhost:3128"))',
    '(deny network-outbound (remote ip "localhost:1080"))',
    '(deny network-bind (local ip "localhost:1080"))',
    '(deny network-inbound (local ip "localhost:1080"))',
    '',
  ].join('\n'));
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

test('an offline SRT wall cannot connect to the local proxy of a named-host wall', async () => {
  const base = await makeTempDir('vgv-srt-proxy-');
  const project = join(base, 'project');
  const state = join(base, 'state');
  mkdirSync(project);
  const wall = await detectWall({ mode: 'srt', read: bridgePrefix().join(':') || undefined, hidden: [state], path: process.env.PATH, helperDir: join(state, 'wall'), log: () => {} });
  try {
    assert.equal(wall.containment.mode, 'srt');
    const view = { root: project, source: project, writable: false };
    const env = { PATH: process.env.PATH };
    const ports = MAC
      ? [...new Set([SandboxManager.getProxyPort(), SandboxManager.getSocksProxyPort()])].filter((port): port is number => port !== undefined).map(String)
      : ['3128', '1080'];
    assert.ok(ports.length > 0);
    // Test raw loopback connections without forwarding a request to any host.
    const script = 'for port in "$@"; do for host in 127.0.0.1 ::1; do if (exec 3<>"/dev/tcp/$host/$port") 2>/dev/null; then echo reached; else echo refused; fi; done; done';
    const proxyNames = [
      'HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'http_proxy', 'https_proxy', 'all_proxy', 'NO_PROXY', 'no_proxy',
      'GRPC_PROXY', 'grpc_proxy', 'FTP_PROXY', 'ftp_proxy', 'RSYNC_PROXY', 'DOCKER_HTTP_PROXY', 'DOCKER_HTTPS_PROXY',
      'CLOUDSDK_PROXY_USERNAME', 'CLOUDSDK_PROXY_PASSWORD', 'GIT_SSH_COMMAND', 'GIT_CONFIG_PARAMETERS', 'SRT_SSH_PROXY_COMMAND', 'JAVA_TOOL_OPTIONS',
    ];
    const noProxyEnv = 'for key in ' + proxyNames.join(' ') + '; do if test -n "${!key}"; then echo "$key present"; fi; done';
    const open = await wall.wrap(['/bin/bash', '-c', script, '_', ...ports], view, env, { hosts: ['127.0.0.1'] });
    try {
      const result = spawnSync(open.argv[0]!, open.argv.slice(1), { cwd: open.cwd, env: open.env, encoding: 'utf8', timeout: 5000 });
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /reached/, 'the named-host wall has a working proxy listener');
      const offline = await wall.wrap(['/bin/bash', '-c', script + '\n' + noProxyEnv, '_', ...ports], view, env);
      try {
        const denied = spawnSync(offline.argv[0]!, offline.argv.slice(1), { cwd: offline.cwd, env: offline.env, encoding: 'utf8', timeout: 5000 });
        assert.equal(denied.status, 0, denied.stderr);
        assert.equal(denied.stdout, 'refused\n'.repeat(ports.length * 2));
      } finally { offline.release(); }
    } finally { open.release(); }
  } finally { await wall.close(); }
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
  // A version manager puts a link of the terminal's own on the PATH, to a directory the wall shows.
  const version = join(base, 'versions', '24', 'bin');
  mkdirSync(version, { recursive: true });
  writeFileSync(join(version, 'versioned'), '#!/bin/sh\necho 24\n');
  chmodSync(join(version, 'versioned'), 0o755);
  const session = join(base, 'session');
  symlinkSync(join(base, 'versions', '24'), session);
  const path = `${join(session, 'bin')}:${process.env.PATH}`;
  const wall = await detectWall({ mode: 'srt', read: [join(base, 'versions'), ...bridgePrefix()].join(':'), hidden: [state], path, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  try {
    // The terminal is closed: what the link led to is still found.
    rmSync(session);
    const nested = await wall.wrap(['sh', '-c', 'versioned'], { root: project, source: project, writable: false }, { PATH: path });
    const said = spawnSync(nested.argv[0] ?? '', nested.argv.slice(1), { cwd: nested.cwd, env: nested.env, encoding: 'utf8', timeout: 20_000 });
    nested.release();
    assert.equal(said.stdout, '24\n', said.stderr);
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
    assert.equal(wall.refuses('a program', { hosts: ['api.anthropic.com'] }), null, 'this wall can give a process hosts');
    const walled = await wall.wrap(['sh', 'show.sh', ...AWKWARD], { root: project, source: project, writable: false }, { PATH: process.env.PATH, SECRET: 'not passed on', JAVA_TOOL_OPTIONS: '-Dservice=1' }, { hosts: ['api.anthropic.com'] });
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

// The reaper ends with `kill -KILL -1`, which only the sandbox's rule for signals keeps from every process of the user
// (on 2026-12-23 an experiment that had opened that rule ended all of a user's programs). So this test never runs the
// command: it is taken out of the script first, and nothing runs while a trace of it is left.
test('the reaper of a Mac starts nothing where a signal reaches a process outside the sandbox', async () => {
  const dir = await makeTempDir('vgv-reaper-');
  const harmless = MAC_REAPER.replaceAll('kill -KILL -1', 'true');
  assert.notEqual(harmless, MAC_REAPER);
  assert.doesNotMatch(harmless, /KILL|-9|-1\b/);
  const reap = (outside: string, mark: string) => {
    const ran = spawnSync('/bin/sh', ['-c', `exec 3>&1 1>/dev/null\n${harmless}`, 'reaper', '/dev/null', outside, '/bin/sh', '-c', `echo ran > ${shellQuote(join(dir, mark))}; exit 7`], { encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { told: ran.stdout.trim(), said: ran.stderr, started: existsSync(join(dir, mark)) };
  };
  // A process this one may signal: the sandbox does not hold, and a process that is gone proves nothing.
  const gone = spawnSync('/bin/sh', ['-c', 'echo $$'], { encoding: 'utf8' }).stdout.trim();
  for (const [outside, mark] of [[String(process.pid), 'open'], [gone, 'gone'], ['', 'none']] as const) {
    const { told, said, started } = reap(outside, mark);
    assert.deepEqual({ told, started }, { told: '126', started: false }, mark);
    assert.match(said, /Nothing was started: a signal from this sandbox could reach processes outside it/);
  }
  // The system refuses a signal to a process of another user as the sandbox refuses one to a process outside it.
  if (process.getuid?.() !== 0) assert.deepEqual(reap('1', 'held'), { told: '7', said: '', started: true });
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
  assert.equal(macEnvironment({}, { command: true }, '/Users/u', '/run').TURBO_CACHE_DIR, '/run/tmp/turbo-cache');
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

// --- What the renewal of a login needs from the walls (write, closeServices, refuseKeychainWrites) ---

// A run of a script behind a wall, from outside: the process's status and what it printed.
function runBehind(walled: { argv: string[]; cwd: string; env: NodeJS.ProcessEnv; release(): void }): { status: number | null; stdout: string; stderr: string } {
  const ran = spawnSync(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, encoding: 'utf8', timeout: 30_000 });
  walled.release();
  return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
}

test('the runtime is told to show each path a process writes, and to let it write there; a process that writes none is told what it was', () => {
  const read = ['/usr', '/work/tree'];
  const before = { denyRead: ['/'], allowRead: [{ path: '/usr', literal: true }, { path: '/work/tree', literal: true }], allowWrite: [{ path: '/work/tree', literal: true }], denyWrite: [] };
  assert.deepEqual(srtFilesystem(read, ['/work/tree']), before);
  assert.deepEqual(srtFilesystem(read, []), { ...before, allowWrite: [] });
  // A path of the user's that is written: shown and writable at its real path, and nothing else is.
  const login = '/home/u/.vigivela/claude';
  const config = srtFilesystem([...read, login], [login]);
  assert.deepEqual(config.allowRead, [...before.allowRead, { path: login, literal: true }]);
  assert.deepEqual(config.allowWrite, [{ path: login, literal: true }]);
  assert.deepEqual(config.denyRead, ['/']);
});

test('a path a process needs is shown where it lies inside a hidden directory, and the rest of that directory stays covered', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const helper = join(state, 'wall', 'apply-seccomp-x64');
  const agent = join(state, 'wall', 'srt-proxy-agent.jar');
  const project = join(base, 'project');
  const secret = join(base, 'secret');
  for (const dir of [join(state, 'wall'), project, join(secret, 'login'), join(secret, 'other')]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(secret, 'login', 'credentials'), 'x\n');
  writeFileSync(join(secret, 'sibling.txt'), 'x\n');
  const options = { home: join(base, 'home'), hidden: [state, secret], helper, javaAgent: agent };
  const view = { root: project, source: project, writable: false };
  const fixed = additions(options, ['/usr', project], view);
  // The directory around everything is shown by the machine's wall list: the directory is covered, as it always was.
  const covered = ['--tmpfs', state, '--tmpfs', secret, '--ro-bind', helper, helper, '--ro-bind', agent, agent];
  assert.deepEqual(additions(options, ['/usr', base], view).slice(fixed.length), covered);
  // A file it reads, inside the covered directory, is put back read-only after the cover; nothing else of that directory is.
  const file = join(secret, 'login', 'credentials');
  assert.deepEqual(additions(options, ['/usr', base, file], view, { read: [file], write: [] }).slice(fixed.length), [...covered, '--ro-bind', file, file]);
  // A directory it writes, inside it, comes back writable.
  const dir = join(secret, 'login');
  // A directory it writes is mounted again before the covers (what the machine's wall shows around it would otherwise be put over it) and after them.
  assert.deepEqual(additions(options, ['/usr', base, dir], view, { read: [], write: [dir] }).slice(fixed.length), ['--bind', dir, dir, ...covered, '--bind', dir, dir]);
  // Both, the directory first: what lies in a mount comes after the mount.
  assert.deepEqual(additions(options, ['/usr', base, file, dir], view, { read: [file], write: [dir] }).slice(fixed.length), ['--bind', dir, dir, ...covered, '--bind', dir, dir, '--ro-bind', file, file]);
  // The hidden directory itself is the path it writes: it is shown, and is not covered.
  assert.deepEqual(additions(options, ['/usr', base, secret], view, { read: [], write: [secret] }).slice(fixed.length), ['--bind', secret, secret, '--tmpfs', state, '--ro-bind', helper, helper, '--ro-bind', agent, agent]);
  // A path it needs that lies in no covered directory adds nothing.
  assert.deepEqual(additions(options, ['/usr', project, file], view, { read: [file], write: [] }), fixed);
});

test('a directory the machine\'s wall shows that holds a hidden directory does not show it', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const wide = join(base, 'wide');
  const keep = join(wide, 'keep');
  for (const dir of [state, keep]) mkdirSync(dir, { recursive: true });
  const options = { home: join(base, 'home'), hidden: [keep], helper: join(state, 'h'), javaAgent: join(state, 'a.jar') };
  const view = { root: wide, source: wide, writable: false };
  assert.deepEqual(additions(options, ['/usr', wide], view).slice(-2), ['--tmpfs', keep]);
  // Neither a process that writes its own path beside it, nor one that reads another file in the directory, shows it.
  const mine = join(wide, 'mine');
  mkdirSync(mine);
  assert.deepEqual(additions(options, ['/usr', wide, mine], view, { read: [], write: [mine] }).slice(-2), ['--tmpfs', keep]);
  assert.deepEqual(additions(options, ['/usr', wide, mine], view, { read: [], write: [mine] }).slice(-5, -2), ['--bind', mine, mine]);
  // On a Mac, in the profile.
  const profile = macAdditions(['/usr', wide], [keep], [wide]);
  assert.ok(profile.includes(`(deny file-read* file-read-data file-read-metadata file-write* file-write-create file-write-unlink file-write-data (subpath "${keep}") (with errno 2))`), profile);
});

// A real wall, where this machine has one: a process writes the path it asked for.
test.skipIf(MAC)('behind a real wall a process writes the directory it asked for, where it really is, and no other path of the user\'s', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const project = join(base, 'project');
  const enclosing = join(base, 'enclosing');
  const home = join(base, 'home');
  const outside = join(base, 'outside');
  for (const dir of [project, join(enclosing, 'login'), home, outside]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(enclosing, 'login', 'credentials'), 'old\n');
  writeFileSync(join(enclosing, 'login', 'credentials.tmp'), 'new\n');
  writeFileSync(join(project, 'run.sh'), 'touch "$1/login.lock" || echo lock-failed\nmkdir "$1/login/sub" && echo y > "$1/login/sub/x" || echo create-failed\nmv "$1/login/credentials.tmp" "$1/login/credentials" || echo rename-failed\ntouch "$2/x" "$3/x" "$1/../x" 2>/dev/null; echo ran\n');
  const lines: string[] = [];
  const wall = await sandboxRuntimeWall({ home, read: bridgePrefix(), hidden: [state], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  try {
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
    assert.equal(wall.refuses('Claude Code', { hosts: ['platform.claude.com'], write: [enclosing] }), null);
    const walled = await wall.wrap(['sh', 'run.sh', enclosing, home, outside], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [], write: [enclosing] });
    const ran = runBehind(walled);
    assert.equal(ran.stdout, 'ran\n', `${ran.stdout}${ran.stderr}`);
    // Seen from outside the wall: the entry beside the directory, a new entry in it, and the rename over the real file.
    assert.equal(existsSync(join(enclosing, 'login.lock')), true);
    assert.equal(readFileSync(join(enclosing, 'login', 'sub', 'x'), 'utf8'), 'y\n');
    assert.equal(readFileSync(join(enclosing, 'login', 'credentials'), 'utf8'), 'new\n');
    assert.equal(existsSync(join(enclosing, 'login', 'credentials.tmp')), false);
    // Nothing else of the user's was written: not the home directory, not a directory beside it, not the one around it.
    for (const path of [join(home, 'x'), join(outside, 'x'), join(base, 'x')]) assert.equal(existsSync(path), false, path);
    // The same process without the need is shown none of it.
    const without = runBehind(await wall.wrap(['sh', 'run.sh', enclosing, home, outside], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [] }));
    assert.match(without.stdout, /lock-failed/);
  } finally {
    await wall.close();
  }
});

test.skipIf(MAC)('behind a real wall a path a process needs inside a hidden directory is shown, and nothing else in that directory', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const project = join(base, 'project');
  const wide = join(base, 'wide');
  const secret = join(wide, 'secret');
  const home = join(base, 'home');
  for (const dir of [project, join(secret, 'login'), join(secret, 'other'), home]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(secret, 'login', 'credentials'), 'the login\n');
  writeFileSync(join(secret, 'sibling.txt'), 'sibling\n');
  writeFileSync(join(secret, 'other', 'file.txt'), 'other\n');
  writeFileSync(join(wide, 'plain.txt'), 'plain\n');
  writeFileSync(join(project, 'look.sh'), 'cat "$1/plain.txt"\ncat "$1/secret/login/credentials" 2>/dev/null || echo no-login\ncat "$1/secret/sibling.txt" 2>/dev/null || echo no-sibling\ncat "$1/secret/other/file.txt" 2>/dev/null || echo no-other\necho hacked >> "$1/secret/login/credentials" 2>/dev/null\ntouch "$1/secret/login/new" 2>/dev/null\ntrue\n');
  const lines: string[] = [];
  const wall = await sandboxRuntimeWall({ home, read: [...bridgePrefix(), wide], hidden: [state, secret], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  const view = { root: project, source: project, writable: false };
  const look = async (needs?: { hosts: string[]; read?: string[]; write?: string[] }): Promise<string> => {
    const ran = runBehind(await wall.wrap(['sh', 'look.sh', wide], view, { PATH: process.env.PATH }, needs));
    assert.equal(ran.status, 0, ran.stderr);
    return ran.stdout;
  };
  try {
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
    // The directory the machine's wall shows holds the hidden one, which stays hidden.
    assert.equal(await look(), 'plain\nno-login\nno-sibling\nno-other\n');
    assert.equal(existsSync(join(secret, 'login', 'new')), false);
    // A file it reads there is shown, read-only, and no other.
    assert.equal(await look({ hosts: [], read: [join(secret, 'login', 'credentials')] }), 'plain\nthe login\nno-sibling\nno-other\n');
    assert.equal(existsSync(join(secret, 'login', 'new')), false, 'what it was shown read-only it did not write');
    assert.equal(readFileSync(join(secret, 'login', 'credentials'), 'utf8'), 'the login\n', 'a file it was shown read-only it did not change');
    // A directory it writes there is shown and writable, and no other.
    assert.equal(await look({ hosts: [], write: [join(secret, 'login')] }), 'plain\nthe login\nno-sibling\nno-other\n');
    assert.equal(existsSync(join(secret, 'login', 'new')), true);
    assert.equal(readFileSync(join(secret, 'login', 'credentials'), 'utf8'), 'the login\nhacked\n');
    // The hidden directory is itself what it writes: it is shown whole.
    rmSync(join(secret, 'login', 'new'));
    writeFileSync(join(secret, 'login', 'credentials'), 'the login\n');
    assert.equal(await look({ hosts: [], write: [secret] }), 'plain\nthe login\nsibling\nother\n');
    assert.equal(existsSync(join(secret, 'login', 'new')), true);
  } finally {
    await wall.close();
  }
});

// --- A Mac's profile for the renewal (the functions are pure: they run on every system) ---

test('on a Mac a service is closed to a process as a global name and as an XPC service name, and a name ending in a star by its prefix', () => {
  const shown = ['/usr', '/bin', '/private/var/vgv-test/project'];
  const own = ['/private/var/vgv-test/project'];
  const plain = macAdditions(shown, [], own);
  const closed = ['com.apple.authd', 'com.apple.securityd.*', 'com.apple.windowserver*'];
  const profile = macAdditions(shown, [], own, { closed });
  const rules = profile.split('\n').filter((line) => line.startsWith('(deny mach-lookup'));
  assert.equal(rules.length, 2, 'what every process is denied stays in its own rule, as it was');
  assert.equal(rules[0], plain.split('\n').find((line) => line.startsWith('(deny mach-lookup')));
  assert.equal(rules[1], '(deny mach-lookup (global-name "com.apple.authd") (xpc-service-name "com.apple.authd") (global-name-prefix "com.apple.securityd.") (xpc-service-name-prefix "com.apple.securityd.") (global-name-prefix "com.apple.windowserver") (xpc-service-name-prefix "com.apple.windowserver"))');
  // Nothing else changed.
  assert.equal(profile.replace(`${rules[1]}\n`, ''), plain);
});

test('on a Mac a process told to refuse the keychain has every write under the real home\'s keychains refused, as the last rule of its profile', () => {
  const shown = ['/usr', '/bin', '/private/var/vgv-test/project', '/Users/u/.vigivela/claude'];
  const own = ['/private/var/vgv-test/project'];
  const hidden = ['/Users/u/.vigivela'];
  const rule = '(deny file-write* file-write-create file-write-unlink file-write-data (subpath "/Users/u/Library/Keychains"))';
  const profile = macAdditions(shown, hidden, own, { needed: ['/Users/u/.vigivela/claude'], closed: ['com.apple.authd'], keychains: '/Users/u' });
  assert.equal(profile.trimEnd().split('\n').at(-1), rule);
  assert.equal(profile.split('\n').filter((line) => line.includes('Keychains')).length, 1);
  // Only when asked.
  assert.equal(macAdditions(shown, hidden, own, { needed: ['/Users/u/.vigivela/claude'], closed: ['com.apple.authd'] }).includes('Keychains'), false);
});

test('on a Mac a process that asks for none of it gets the profile it got before', () => {
  const shown = ['/usr', '/bin', '/private/var/vgv-test/project'];
  const hidden = ['/private/var/vgv-test/state', '/private/var/vgv-test/project/test/holdout'];
  const own = ['/private/var/vgv-test/project'];
  const before = macAdditions(shown, hidden, own);
  for (const empty of [{}, { needed: [], closed: [] }, { keychains: undefined }]) assert.equal(macAdditions(shown, hidden, own, empty), before);
  assert.equal(before.includes('xpc-service-name'), false);
  assert.equal(before.includes('Keychains'), false);
});

test('on a Mac a path a process needs inside a hidden directory is put back, and a hidden directory it is given whole is not closed', () => {
  const project = '/private/var/vgv-test/project';
  const secret = '/private/var/vgv-test/wide/secret';
  const shown = ['/usr', '/private/var/vgv-test/wide', project];
  const own = [project];
  const closes = (profile: string, path: string): boolean => profile.includes(`file-write-data (subpath "${path}") (with errno 2))`);
  // Closed whole, as before.
  assert.equal(closes(macAdditions(shown, [secret], own), secret), true);
  // A file it reads, a directory it writes: the rest of the directory is closed, the path is not.
  const file = `${secret}/login/credentials`;
  const dir = `${secret}/login`;
  const kept = macAdditions(shown, [secret], own, { needed: [file, dir] });
  assert.ok(kept.includes(`(require-all (subpath "${secret}") (require-not (subpath "${file}")) (require-not (subpath "${dir}"))`), kept);
  assert.ok(kept.includes(`(allow file-read-metadata (literal "${secret}/login")`), kept);
  // The hidden directory is itself what it writes: nothing is closed.
  const whole = macAdditions(shown, [secret], own, { needed: [secret] });
  assert.equal(whole.includes(secret), false, whole);
});

test('on a Mac a variable that names a path the process writes is left as it is, and a file inside that path is not linked', async () => {
  const env = { PATH: '/usr/bin', CFG: '/Users/u/.vigivela/claude', INSIDE: '/Users/u/.vigivela/claude/sub', ELSE: '/Users/u/other', BESIDE: '/Users/u/.vigivela/claude-2' };
  const needs = { inherit: ['CFG', 'INSIDE', 'ELSE', 'BESIDE'], write: ['/Users/u/.vigivela/claude'] };
  const out = macEnvironment(env, needs, '/Users/u', '/state/wall/scratch/run');
  assert.equal(out.CFG, '/Users/u/.vigivela/claude');
  assert.equal(out.INSIDE, '/Users/u/.vigivela/claude/sub');
  // What is not within it is moved into the process's own home, as before.
  assert.equal(out.ELSE, '/state/wall/scratch/run/home/other');
  assert.equal(out.BESIDE, '/state/wall/scratch/run/home/.vigivela/claude-2');
  // Without the field, it is moved too.
  assert.equal(macEnvironment(env, { inherit: ['CFG'] }, '/Users/u', '/state/wall/scratch/run').CFG, '/state/wall/scratch/run/home/.vigivela/claude');

  const base = await makeTempDir('vgv-link-');
  const home = join(base, 'home');
  const own = join(base, 'own');
  const written = join(home, '.vigivela', 'claude');
  mkdirSync(written, { recursive: true });
  mkdirSync(own);
  writeFileSync(join(written, 'credentials'), 'x\n');
  writeFileSync(join(home, 'elsewhere.json'), 'x\n');
  linkNeeded(home, own, [join(written, 'credentials'), join(home, 'elsewhere.json')], [written]);
  assert.equal(existsSync(join(own, '.vigivela')), false, 'a file within a written path is used where it is');
  assert.equal(realpathSync(join(own, 'elsewhere.json')), realpathSync(join(home, 'elsewhere.json')));
  // Without the field it is linked, as before.
  linkNeeded(home, own, [join(written, 'credentials')]);
  assert.equal(realpathSync(join(own, '.vigivela', 'claude', 'credentials')), realpathSync(join(written, 'credentials')));
});

// --- Hidden directories inside what a process asked for, at any depth ---

// What a process sees at a path after the mounts `additions` adds, when everything that is shown was mounted before them.
// A mount at a path hides every mount made before it at or below that path; what the last such mount is decides.
function seen(extra: readonly string[], from: number, path: string): 'base' | 'covered' | 'writable' | 'read-only' {
  let state: 'base' | 'covered' | 'writable' | 'read-only' = 'base';
  for (let i = from; i < extra.length; i++) {
    const flag = extra[i];
    if (flag === '--tmpfs' || (flag === '--ro-bind' && extra[i + 1] === '/dev/null')) {
      const target = extra[i + (flag === '--tmpfs' ? 1 : 2)] ?? '';
      if (path === target || path.startsWith(`${target}/`)) state = 'covered';
    } else if (flag === '--bind' || flag === '--ro-bind') {
      const target = extra[i + 2] ?? '';
      if (path === target || path.startsWith(`${target}/`)) state = flag === '--bind' ? 'writable' : 'read-only';
    }
  }
  return state;
}

// All the orders of a list.
function orders<T>(list: readonly T[]): T[][] {
  if (list.length <= 1) return [[...list]];
  return list.flatMap((one, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map((rest) => [one, ...rest]));
}

async function nesting(): Promise<{ base: string; options: (hidden: string[]) => Parameters<typeof additions>[0]; view: { root: string; source: string; writable: false } }> {
  const base = realpathSync(await makeTempDir('vgv-srt-'));
  const state = join(base, 'state');
  const project = join(base, 'project');
  for (const dir of ['a/w/b/c', 'a/w/other', 'a/d', 'h/in', project, join(state, 'wall')]) mkdirSync(dir.startsWith('/') ? dir : join(base, dir), { recursive: true });
  for (const file of ['a/f', 'a/w/b/f', 'a/w/b/c/g']) writeFileSync(join(base, file), 'x\n');
  return { base, options: (hidden) => ({ home: join(base, 'home'), hidden, helper: join(state, 'wall', 'h'), javaAgent: join(state, 'wall', 'a.jar') }), view: { root: project, source: project, writable: false } };
}

test('a hidden directory inside a directory a process writes stays covered when that directory lies inside another hidden directory, in any order of the list', async () => {
  const { base, options, view } = await nesting();
  const [a, w, b] = [join(base, 'a'), join(base, 'a/w'), join(base, 'a/w/b')];
  const fixed = additions(options([]), ['/usr', base], view);
  for (const hidden of orders([a, b])) {
    const extra = additions(options(hidden), ['/usr', base, w], view, { read: [], write: [w] });
    assert.deepEqual(extra.slice(fixed.length, fixed.length + 3), ['--bind', w, w]);
    // The last thing mounted at or above b is a cover, never the directory that holds it.
    assert.equal(seen(extra, fixed.length, join(b, 'f')), 'covered', extra.join(' '));
    assert.equal(seen(extra, fixed.length, join(w, 'other')), 'writable');
    assert.equal(seen(extra, fixed.length, join(a, 'f')), 'covered');
  }
  // The case that was found: the order, written out.
  assert.deepEqual(additions(options([a, b]), ['/usr', base, w], view, { read: [], write: [w] }).slice(fixed.length), ['--bind', w, w, '--tmpfs', a, '--tmpfs', b, '--bind', w, w, '--tmpfs', b]);
});

test('the same holds for a directory a process reads', async () => {
  const { base, options, view } = await nesting();
  const [a, w, b] = [join(base, 'a'), join(base, 'a/w'), join(base, 'a/w/b')];
  const fixed = additions(options([]), ['/usr', base], view);
  for (const hidden of orders([a, b])) {
    const extra = additions(options(hidden), ['/usr', base, w], view, { read: [w], write: [] });
    assert.equal(seen(extra, fixed.length, join(b, 'f')), 'covered', extra.join(' '));
    assert.equal(seen(extra, fixed.length, join(w, 'other')), 'read-only');
  }
  assert.deepEqual(additions(options([a, b]), ['/usr', base, w], view, { read: [w], write: [] }).slice(fixed.length), ['--tmpfs', a, '--tmpfs', b, '--ro-bind', w, w, '--tmpfs', b]);
});

test('two levels of nesting: a file read inside a hidden directory inside a directory written inside a hidden directory is shown read-only, and the rest of that directory stays covered', async () => {
  const { base, options, view } = await nesting();
  const [a, w, b, f] = [join(base, 'a'), join(base, 'a/w'), join(base, 'a/w/b'), join(base, 'a/w/b/f')];
  const fixed = additions(options([]), ['/usr', base], view);
  for (const hidden of orders([a, b])) {
    const extra = additions(options(hidden), ['/usr', base, w, f], view, { read: [f], write: [w] });
    assert.equal(seen(extra, fixed.length, f), 'read-only', extra.join(' '));
    assert.equal(seen(extra, fixed.length, join(b, 'c', 'g')), 'covered');
    assert.equal(seen(extra, fixed.length, join(b, 'new')), 'covered');
    assert.equal(seen(extra, fixed.length, join(w, 'other')), 'writable');
    assert.equal(seen(extra, fixed.length, join(a, 'f')), 'covered');
  }
  assert.deepEqual(additions(options([a, b]), ['/usr', base, w, f], view, { read: [f], write: [w] }).slice(fixed.length), ['--bind', w, w, '--tmpfs', a, '--tmpfs', b, '--bind', w, w, '--tmpfs', b, '--ro-bind', f, f]);
});

test('whatever is hidden in a path a process asked for stays hidden, and what it asked for is shown, wherever it lies and in any order of the list', async () => {
  const { base, options, view } = await nesting();
  const p = (path: string): string => join(base, path);
  const fixed = additions(options([]), ['/usr'], view);
  // Each case: the hidden paths, the paths it reads, the paths it writes.
  const cases: [string[], string[], string[]][] = [
    [['a', 'a/w/b', 'a/w/b/c'], [], ['a/w']],
    [['a', 'a/w/b', 'a/w/b/c'], ['a/w/b/c/g'], ['a/w']],
    [['a', 'a/w/b', 'a/w/b/c'], ['a/w'], []],
    [['a', 'a/w/b'], ['a/f', 'a/w/b/f'], ['a/d', 'a/w']],
    [['h', 'h/in'], [], ['h']],
    [['h', 'h/in'], ['h'], []],
    [['a', 'a/w', 'a/w/b'], ['a/w/b/f'], ['a/w/b/c']],
  ];
  for (const [hidden, read, write] of cases) {
    for (const order of orders(hidden)) {
      const extra = additions(options(order.map(p)), ['/usr', base, ...read.map(p), ...write.map(p)], view, { read: read.map(p), write: write.map(p) });
      const needed = [...read.map((path) => ({ path, mode: 'read-only' as const })), ...write.map((path) => ({ path, mode: 'writable' as const }))];
      const hiddenNow = hidden.filter((path) => !needed.some((one) => one.path === path));
      const probes = new Set([...hidden, ...read, ...write].flatMap((path) => [path, `${path}/zz`]));
      for (const probe of probes) {
        const deepest = (list: { path: string }[]): string | null => list.filter((one) => probe === one.path || probe.startsWith(`${one.path}/`)).map((one) => one.path).sort((x, y) => y.length - x.length)[0] ?? null;
        const cover = deepest(hiddenNow.map((path) => ({ path })));
        const asked = deepest(needed);
        const expected = cover === null && asked === null ? null : asked !== null && (cover === null || asked.length > cover.length) ? needed.find((one) => one.path === asked)?.mode : 'covered';
        // A path it reads inside a directory it writes is shown at least as that directory is.
        const got = seen(extra, fixed.length, p(probe));
        if (expected === null) continue;
        if (expected === 'read-only' && got === 'writable') continue;
        // Where no cover is in the way, what it reads is as the runtime mounted it before, read-only.
        if (expected === 'read-only' && got === 'base' && hidden.every((path) => !(probe === path || probe.startsWith(`${path}/`)) || needed.some((one) => one.path === path))) continue;
        assert.equal(got, expected, `${probe} with hidden ${order.join(',')}, read ${read.join(',')}, write ${write.join(',')}: ${extra.join(' ')}`);
      }
    }
  }
});

test('with nothing asked for, the covers are mounted in the order the hidden list names them, whatever lies inside which', async () => {
  const { base, options, view } = await nesting();
  const [a, b, h] = [join(base, 'a'), join(base, 'a/w/b'), join(base, 'h')];
  const fixed = additions(options([]), ['/usr', base], view);
  const project = view.source;
  for (const hidden of orders([a, b, h])) {
    assert.deepEqual(additions(options(hidden), ['/usr', base], view), [...fixed, ...hidden.flatMap((path) => ['--tmpfs', path])]);
    assert.equal(additions(options(hidden), ['/usr', project], view).length, fixed.length, 'nothing is covered where nothing is shown');
  }
});

test.skipIf(MAC)('behind a real wall a directory a process writes inside a hidden directory keeps a hidden directory of its own covered', async () => {
  const base = realpathSync(await makeTempDir('vgv-srt-'));
  const state = join(base, 'state');
  const project = join(base, 'project');
  const wide = join(base, 'wide');
  const [a, w, b] = [join(wide, 'a'), join(wide, 'a', 'w'), join(wide, 'a', 'w', 'b')];
  const home = join(base, 'home');
  for (const dir of [project, b, home]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(b, 'secret.txt'), 'secret\n');
  writeFileSync(join(a, 'sibling.txt'), 'sibling\n');
  writeFileSync(join(project, 'go.sh'), 'ls "$1/b" 2>&1\ncat "$1/b/secret.txt" 2>/dev/null || echo no-secret\ncat "$2/sibling.txt" 2>/dev/null || echo no-sibling\ntouch "$1/b/new" 2>/dev/null\ntouch "$1/x" "$1/login.lock" || echo write-failed\ntrue\n');
  const lines: string[] = [];
  for (const hidden of [[state, a, b], [state, b, a]]) {
    const wall = await sandboxRuntimeWall({ home, read: [...bridgePrefix(), wide], hidden, path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
    try {
      assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
      const ran = runBehind(await wall.wrap(['sh', 'go.sh', w, a], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [], write: [w] }));
      // It lists nothing of the covered directory, reads nothing in it, and writes only where it was given.
      assert.equal(ran.stdout, 'no-secret\nno-sibling\n', `${ran.stdout}${ran.stderr}`);
      assert.equal(existsSync(join(b, 'new')), false);
      assert.equal(readFileSync(join(b, 'secret.txt'), 'utf8'), 'secret\n');
      assert.equal(existsSync(join(w, 'x')), true);
      assert.equal(existsSync(join(w, 'login.lock')), true);
      rmSync(join(w, 'x'));
      rmSync(join(w, 'login.lock'));
    } finally {
      await wall.close();
    }
  }
});

// A real wall, where this machine has one: a path a process writes that holds the work copy or the wall's own
// files, or lies within the work copy, is refused before anything starts.
test.skipIf(MAC)('behind a real wall a process may not write a path that holds the work copy or the wall\'s files, nor one within the work copy', async () => {
  const base = await makeTempDir('vgv-srt-');
  const state = join(base, 'state');
  const around = join(base, 'around');
  const project = join(around, 'project');
  const inside = join(project, 'w');
  const home = join(base, 'home');
  for (const dir of [inside, home, state]) mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  const wall = await sandboxRuntimeWall({ home, read: bridgePrefix(), hidden: [state], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
  try {
    assert.deepEqual(wall.containment, { mode: 'srt', detail: null }, `this test needs bubblewrap, socat and ripgrep on this machine: ${lines.join('; ')}`);
    for (const writable of [false, true]) {
      for (const path of [around, project, inside, state, base]) {
        await assert.rejects(
          wall.wrap(['sh', '-c', 'true'], { root: project, source: project, writable }, { PATH: process.env.PATH }, { hosts: [], write: [path] }),
          (error: unknown) => error instanceof WallRefusal && /was not started/.test((error as Error).message),
          `${path} (writable view: ${writable})`,
        );
      }
    }
    // Named by its full path, the program is still named without its directory: the message is kept on the order.
    await assert.rejects(
      wall.wrap(['/bin/sh', '-c', 'true'], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [], write: [project] }),
      (error: unknown) => error instanceof WallRefusal && /^sh was not started/.test((error as Error).message) && !(error as Error).message.includes('/'),
    );
    // A path apart from all of them is fine.
    await wall.wrap(['sh', '-c', 'true'], { root: project, source: project, writable: false }, { PATH: process.env.PATH }, { hosts: [], write: [home] }).then((walled) => walled.release());
  } finally {
    await wall.close();
  }
});

// --- A process stopped just after its start ------------------------------------------------------------

// The processes of the machine whose arguments hold `mark`, with the group each is in.
function marked(mark: string): { pid: number; pgid: number }[] {
  const ps = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,pgid=,stat=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  assert.equal(ps.status, 0, ps.stderr);
  return ps.stdout.split('\n').flatMap((line) => {
    const [, pid, pgid, stat, command] = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line) ?? [];
    return command?.includes(mark) && !stat?.startsWith('Z') ? [{ pid: Number(pid), pgid: Number(pgid) }] : [];
  });
}

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a process stopped at any moment after its start is gone when the service takes it for gone`, async () => {
    const base = await makeTempDir('vgv-stop-');
    const state = join(base, 'state');
    const project = join(base, 'project');
    mkdirSync(project);
    const lines: string[] = [];
    const wall = await detectWall({ mode: engine, read: engine === 'srt' ? bridgePrefix().join(':') || undefined : undefined, hidden: [state], path: process.env.PATH, helperDir: join(state, 'wall'), log: (m) => void lines.push(m) });
    assert.equal(wall.containment.mode, engine, lines.join('; '));
    // A length of sleep no other process has, so that its arguments name it.
    const start = async (n: number): Promise<{ mark: string; child: ReturnType<typeof startChild> }> => {
      const mark = `sleep 61.${process.pid}${String(n).padStart(3, '0')}`;
      const walled = await wall.wrap(mark.split(' '), { root: project, source: project, writable: false }, { PATH: process.env.PATH });
      const child = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label }, new Date().toISOString());
      children.push(child.record.pid);
      void child.exited.then(walled.release, walled.release);
      return { mark, child };
    };
    try {
      if (!MAC) {
        // Linux: a stop finds a process by its group, so what runs behind the wall has to be in it.
        const { mark, child } = await start(0);
        const inside = await waitFor('the program to run behind the wall', async () => {
          const all = marked(mark);
          return all.some((one) => one.pid !== child.record.pid) ? all : undefined;
        });
        assert.deepEqual(inside.filter((one) => one.pgid !== child.record.pgid), [], 'a process behind the wall is outside the recorded group');
        assert.equal(await stopGroup(child.record), true);
        assert.deepEqual(marked(mark), []);
      }
      // The moments at which the wall is being set up around the process.
      for (const [n, ms] of [0, 2, 5, 10, 15, 20, 30, 60].entries()) {
        const { mark, child } = await start(n + 1);
        if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
        assert.equal(await stopGroup(child.record), true, `the process stopped after ${ms} ms did not end`);
        // On a Mac what outlives the group is ended by the wall's release, which follows the exit.
        if (MAC) await waitFor(`the process stopped after ${ms} ms to be gone`, async () => (marked(mark).length === 0 ? true : undefined), 5_000);
        const left = marked(mark);
        for (const one of left) children.push(one.pid);
        assert.deepEqual(left, [], `stopped after ${ms} ms, it still runs`);
      }
    } finally {
      await wall.close();
    }
  }, 60_000);
}
