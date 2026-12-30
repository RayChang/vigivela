// The wall's command line: what a process behind it is shown, and what it is not.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bwrapCommand, detectWall, findProgram, pathBehind, SwitchableWall, walledEnvironment, WallRefusal, writeApart, type BwrapOptions, type Wall, type WalledCommand, type WallView } from '../../src/engine/wall.ts';
import { createWorkCopy, workCopyAt } from '../../src/engine/workcopy.ts';
import { secretsDirOf } from '../../src/project/secrets.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { MAC } from '../helpers/wall.ts';

afterEach(cleanup);

// A place with a project, a work copy of it, a state directory, a tool
// directory outside the system, and a PATH that finds `sh` and one tool.
async function place(): Promise<{ base: string; root: string; tree: string; state: string; tools: string; options: BwrapOptions }> {
  const base = await makeTempDir('vgv-wall-');
  const root = join(base, 'project');
  const tree = join(base, 'state', 'work', 'att_1', 'tree');
  const state = join(base, 'state');
  const tools = join(base, 'tools');
  for (const dir of [join(root, 'scripts'), join(tree, 'scripts'), tools, join(base, 'run')]) mkdirSync(dir, { recursive: true });
  for (const file of [join(tools, 'mytool'), join(root, 'scripts', 'check.sh'), join(tree, 'scripts', 'check.sh')]) {
    writeFileSync(file, '#!/bin/sh\ntrue\n');
    chmodSync(file, 0o755);
  }
  writeFileSync(join(root, 'scripts', 'plain.txt'), 'not a program\n');
  return { base, root, tree, state, tools, options: { bwrap: '/usr/bin/bwrap', home: join(base, 'home'), read: [], hidden: [state, join(base, 'run')], path: `${tools}:/usr/bin:/bin` } };
}

// The arguments as [flag, value...] groups that mention a path.
function mounts(argv: string[]): string[] {
  const out: string[] = [];
  const end = argv.indexOf('--');
  for (let i = 1; i < end; i++) {
    const flag = argv[i] ?? '';
    if (flag === '--bind' || flag === '--ro-bind' || flag === '--symlink') out.push(`${flag} ${argv[i + 1]} ${argv[i + 2]}`), (i += 2);
    else if (flag === '--tmpfs' || flag === '--dir' || flag === '--proc' || flag === '--dev' || flag === '--chdir') out.push(`${flag} ${argv[i + 1]}`), (i += 1);
  }
  return out;
}

test('a work copy is mounted read-write at the project path, the project itself read-only, and nothing else of the user is shown', async () => {
  const p = await place();
  const copy: WallView = { root: p.root, source: p.tree, writable: true };
  const walled = bwrapCommand(p.options, ['sh', '-c', 'echo hi'], copy);
  assert.equal(walled.label, 'sh');
  assert.equal(walled.argv[0], '/usr/bin/bwrap');
  for (const flag of ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-net', '--die-with-parent']) {
    assert.ok(walled.argv.includes(flag), flag);
  }
  assert.equal(walled.argv.includes('--share-net'), false);
  const shown = mounts(walled.argv);
  assert.ok(shown.includes(`--bind ${p.tree} ${p.root}`), shown.join('\n'));
  assert.ok(shown.includes(`--dir ${p.options.home}`), 'an empty home of its own');
  assert.ok(shown.includes('--tmpfs /tmp') && shown.includes('--proc /proc') && shown.includes('--dev /dev'));
  assert.equal(shown.at(-1), `--chdir ${p.root}`);
  // Every bind is a system directory or the project path: nothing under the base but that.
  const binds = shown.filter((m) => m.startsWith('--bind') || m.startsWith('--ro-bind')).map((m) => m.split(' ')[2] ?? '');
  assert.deepEqual(binds.filter((dest) => dest.startsWith(p.base)), [p.root]);
  assert.deepEqual(binds.filter((dest) => !dest.startsWith(p.base) && !['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc'].includes(dest)), []);
  // The command follows the separator, with the program as the system finds it.
  const command = walled.argv.slice(walled.argv.indexOf('--') + 1);
  assert.deepEqual(command.slice(1), ['-c', 'echo hi']);
  assert.match(command[0] ?? '', /\/sh$/);

  const project = bwrapCommand(p.options, ['sh', '-c', 'true'], { root: p.root, source: p.root, writable: false });
  assert.ok(mounts(project.argv).includes(`--ro-bind ${p.root} ${p.root}`));
  assert.equal(mounts(project.argv).some((m) => m.startsWith('--bind ')), false, 'nothing is writable but the scratch space');
});

test('a program outside what is shown is shown by itself; a listed path is shown read-only', async () => {
  const p = await place();
  const view: WallView = { root: p.root, source: p.tree, writable: true };
  const walled = bwrapCommand(p.options, ['mytool', '--flag'], view);
  const tool = join(p.tools, 'mytool');
  assert.ok(mounts(walled.argv).includes(`--ro-bind ${tool} ${tool}`), 'the one file');
  assert.equal(mounts(walled.argv).includes(`--ro-bind ${p.tools} ${p.tools}`), false, 'not its directory');
  assert.deepEqual(walled.argv.slice(walled.argv.indexOf('--') + 1), [tool, '--flag']);
  assert.equal(walled.label, 'mytool');

  const listed = bwrapCommand({ ...p.options, read: [p.tools] }, ['mytool'], view);
  assert.ok(mounts(listed.argv).includes(`--ro-bind ${p.tools} ${p.tools}`));
  assert.equal(mounts(listed.argv).includes(`--ro-bind ${tool} ${tool}`), false, 'already shown');
});

test('an order in a worktree of its own: git works behind the wall, with the repository beside it to read and nothing else of the project', async () => {
  const p = await place();
  const git = (cwd: string, ...args: string[]): void => assert.equal(spawnSync('git', ['-c', 'user.name=o', '-c', 'user.email=o@example.invalid', ...args], { cwd }).status, 0, args.join(' '));
  git(p.root, 'init', '-q', '-b', 'main');
  git(p.root, 'add', '-A');
  git(p.root, 'commit', '-q', '-m', 'first');
  const tree = join(p.state, 'orders/ord_1/tree');
  git(p.root, 'worktree', 'add', '-q', '-b', 'vigivela/ord_1', tree);
  writeFileSync(join(p.root, 'mine.txt'), 'of the owner, not committed\n');
  const repository = join(p.root, '.git');
  // The order's directory lies in the service's own, which is hidden: it is what is shown as the project.
  const options = { ...p.options, hidden: [join(p.state, 'work')] };
  const walled = bwrapCommand(options, ['sh', '-c', `git log -1 --format=%s && git status --porcelain && ls && ls '${p.root}'; ./scripts/check.sh && echo ran; touch '${repository}/x' 2>/dev/null || echo closed`], { root: p.root, source: tree, writable: false }, [repository]);
  assert.ok(mounts(walled.argv).includes(`--ro-bind ${repository} ${repository}`));
  assert.ok(mounts(walled.argv).includes(`--ro-bind ${tree} ${tree}`), 'shown where it really is, else it would cover the repository');
  assert.equal(mounts(walled.argv).at(-1), `--chdir ${tree}`);
  const asked = bwrapCommand(options, ['./scripts/check.sh'], { root: p.root, source: tree, writable: false }, [repository]);
  assert.deepEqual(asked.argv.slice(asked.argv.indexOf('--') + 1), [join(tree, 'scripts/check.sh')]);
  if (MAC) return;
  const run = spawnSync(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: tree, encoding: 'utf8', env: { PATH: '/usr/bin:/bin', HOME: p.options.home } });
  assert.equal(run.stdout, 'first\nscripts\nran\nclosed\n', run.stderr);
});

test('a program given as a path is taken from the project path, and one that is not there cannot start', async () => {
  const p = await place();
  const view: WallView = { root: p.root, source: p.tree, writable: true };
  const relative = bwrapCommand(p.options, ['./scripts/check.sh', 'x'], view);
  assert.deepEqual(relative.argv.slice(relative.argv.indexOf('--') + 1), [join(p.root, 'scripts/check.sh'), 'x']);
  assert.equal(relative.label, './scripts/check.sh');
  // Inside the project path nothing more is bound: the copy holds it.
  assert.equal(mounts(relative.argv).filter((m) => m.includes('check.sh')).length, 0);
  assert.throws(() => bwrapCommand(p.options, ['./scripts/missing.sh'], view), /Cannot start \.\/scripts\/missing\.sh\./);
  assert.throws(() => bwrapCommand(p.options, ['./scripts/plain.txt'], view), /Cannot start \.\/scripts\/plain\.txt\./, 'not executable');
  assert.throws(() => bwrapCommand(p.options, ['no-such-program-anywhere'], view), /Cannot start no-such-program-anywhere: it is not on the PATH\./);
  assert.throws(() => bwrapCommand(p.options, [], view), /A process needs a command\./);
  // The copy decides, not the project: a program only the project has is not in the copy.
  writeFileSync(join(p.root, 'scripts', 'only-project.sh'), '#!/bin/sh\n');
  chmodSync(join(p.root, 'scripts', 'only-project.sh'), 0o755);
  assert.throws(() => bwrapCommand(p.options, ['scripts/only-project.sh'], view), /Cannot start/);
});

test('a program named by a path must lie in what the wall shows: nothing else on the machine is shown for it', async () => {
  const p = await place();
  const view: WallView = { root: p.root, source: p.tree, writable: true };
  const tool = join(p.tools, 'mytool');
  const inState = join(p.tree, 'scripts', 'check.sh'); // an executable file inside the state directory
  // An executor chooses its own command line. A path that leaves the project is refused, not shown.
  assert.throws(() => bwrapCommand(p.options, [tool], view), /Cannot start .*mytool: it lies outside what the wall shows\./);
  assert.throws(() => bwrapCommand(p.options, ['../tools/mytool'], view), /Cannot start \.\.\/tools\/mytool: it lies outside what the wall shows\./);
  assert.throws(() => bwrapCommand(p.options, ['scripts/../../tools/mytool'], view), /it lies outside what the wall shows\./);
  assert.throws(() => bwrapCommand(p.options, [inState], view), /it lies outside what the wall shows\./);
  // The same path under a listed directory is fine, and nothing more is bound for it.
  const listed = bwrapCommand({ ...p.options, read: [p.tools] }, [tool], view);
  assert.deepEqual(listed.argv.slice(listed.argv.indexOf('--') + 1), [tool]);
  assert.equal(mounts(listed.argv).filter((m) => m.includes('mytool')).length, 0);
  // A system program by its path needs no bind either.
  const system = bwrapCommand(p.options, ['/usr/bin/env', 'true'], view);
  assert.deepEqual(system.argv.slice(system.argv.indexOf('--') + 1), ['/usr/bin/env', 'true']);

  // A link in the candidate that leads to a program outside: the service binds nothing for it.
  symlinkSync(tool, join(p.tree, 'scripts', 'link'));
  const linked = bwrapCommand(p.options, ['./scripts/link'], view);
  assert.equal(mounts(linked.argv).some((m) => m.includes(p.tools)), false, mounts(linked.argv).join('\n'));

  // A program that really lies in a directory of the service is refused, however it is reached:
  // by a path inside a project that contains the state directory,
  const wide: WallView = { root: p.base, source: p.base, writable: false };
  assert.throws(() => bwrapCommand(p.options, ['state/work/att_1/tree/scripts/check.sh'], wide), /Cannot start .*: it lies in a directory of the service\./);
  // by a link in the project,
  symlinkSync(inState, join(p.root, 'scripts', 'into-state'));
  assert.throws(() => bwrapCommand(p.options, ['scripts/into-state'], { root: p.root, source: p.root, writable: false }), /it lies in a directory of the service\./);
  // by a bare name on the PATH,
  symlinkSync(inState, join(p.tools, 'statetool'));
  assert.throws(() => bwrapCommand(p.options, ['statetool'], { root: p.root, source: p.root, writable: false }), /Cannot start statetool: it lies in a directory of the service\./);
  // or by a link in one work copy that leads into another.
  const other = join(p.state, 'work', 'att_2', 'tree');
  mkdirSync(other, { recursive: true });
  writeFileSync(join(other, 'theirs.sh'), '#!/bin/sh\n');
  chmodSync(join(other, 'theirs.sh'), 0o755);
  symlinkSync(join(other, 'theirs.sh'), join(p.tree, 'scripts', 'theirs'));
  assert.throws(() => bwrapCommand(p.options, ['scripts/theirs'], view), /it lies in a directory of the service\./);
  // The copy's own program is the candidate, though the copy is kept in the state directory.
  bwrapCommand(p.options, ['scripts/check.sh'], view);
});

test("the service's own directories stay hidden even inside the project or a listed path", async () => {
  const p = await place();
  // A project that contains the state directory: its place is taken by an empty directory.
  const wide = bwrapCommand(p.options, ['sh'], { root: p.base, source: p.base, writable: false });
  const shown = mounts(wide.argv);
  assert.ok(shown.indexOf(`--tmpfs ${p.state}`) > shown.indexOf(`--ro-bind ${p.base} ${p.base}`), shown.join('\n'));
  assert.ok(shown.includes(`--tmpfs ${join(p.base, 'run')}`));
  // The same for a listed path.
  const listed = bwrapCommand({ ...p.options, read: [p.base] }, ['sh'], { root: p.root, source: p.root, writable: false });
  assert.ok(mounts(listed.argv).includes(`--tmpfs ${p.state}`));
  // Outside what is shown it is simply absent: no mount names it.
  const narrow = bwrapCommand(p.options, ['sh'], { root: p.root, source: p.root, writable: false });
  assert.equal(mounts(narrow.argv).some((m) => m.includes(p.state)), false);
  // A work copy of such a project does not hold it, so nothing is put in its place.
  const copied = bwrapCommand(p.options, ['sh'], { root: p.base, source: p.tree, writable: true });
  assert.equal(mounts(copied.argv).some((m) => m.startsWith('--tmpfs') && m.includes(p.base)), false);
  // A listed path that reaches the state directory through a link: hidden where it shows up.
  symlinkSync(p.base, join(p.tools, 'everything'));
  const linked = bwrapCommand({ ...p.options, read: [join(p.tools, 'everything')] }, ['sh'], { root: p.root, source: p.root, writable: false });
  assert.ok(mounts(linked.argv).includes(`--tmpfs ${join(p.tools, 'everything', 'state')}`), mounts(linked.argv).join('\n'));
  // A hidden directory that does not exist needs nothing in its place.
  const absent = bwrapCommand({ ...p.options, hidden: [join(p.base, 'no-such-dir')] }, ['sh'], { root: p.base, source: p.base, writable: false });
  assert.equal(mounts(absent.argv).some((m) => m.startsWith('--tmpfs') && m.includes(p.base)), false);

  // And a work copy of such a project does not hold the state directory.
  writeFileSync(join(p.state, 'control-token'), 'not-for-executors\n');
  const copy = workCopyAt(join(p.base, 'elsewhere'), 'att_2');
  const manifest = await createWorkCopy(p.base, copy, [p.state, join(p.base, 'run')]);
  assert.deepEqual(Object.keys(manifest).filter((path) => path.startsWith('state')), []);
  assert.ok(Object.keys(manifest).includes('project/scripts/check.sh'));
  // Nor itself: this copy lies inside the project it copies.
  assert.deepEqual(Object.keys(manifest).filter((path) => path.startsWith('elsewhere')), []);
});

test('the environment behind the wall carries no variable of the service but the few it needs', () => {
  const env = walledEnvironment({ PATH: '/usr/bin', HOME: '/home/u', LANG: 'C.UTF-8', LC_ALL: 'C', TZ: 'UTC', TMPDIR: '/var/tmp/x', ANTHROPIC_API_KEY: 'k', VIGIVELA_STATE_DIR: '/s', SSH_AUTH_SOCK: '/a', XDG_RUNTIME_DIR: '/run/user/1' });
  assert.deepEqual(env, { PATH: '/usr/bin', HOME: '/home/u', LANG: 'C.UTF-8', LC_ALL: 'C', TZ: 'UTC', TMPDIR: '/tmp' });
  // A program that does not go by TMPDIR is told by its own variable: the wall's directory, not the service's.
  assert.deepEqual(walledEnvironment({ MY_TMP: '/var/tmp/x' }, { temp: ['MY_TMP'] }), { TMPDIR: '/tmp', MY_TMP: '/tmp' });
  // The files of a run are a linked worktree of the project: Turborepo would write into the owner's own checkout.
  assert.deepEqual(walledEnvironment({ TURBO_CACHE_DIR: '/home/u/cache' }, { command: true }), { TMPDIR: '/tmp', TURBO_CACHE_DIR: '/tmp/turbo-cache' });
});

test('a directory of the PATH that is a link to one the wall shows is named where it is', () => {
  const leads = new Map([['/run/s1/bin', '/opt/node/24/bin'], ['/opt/node/now/bin', '/opt/node/24/bin'], ['/run/s2', '/usr/local/bin'], ['/home/me/bin', '/home/me/bin'], ['/bin', '/usr/bin']]);
  const shown = [['/opt/node', '/opt/node']] as const;
  assert.equal(pathBehind('/run/s1/bin:/opt/node/now/bin:/run/s2:/home/me/bin:/bin:relative', leads, shown), '/opt/node/24/bin:/opt/node/now/bin:/usr/local/bin:/home/me/bin:/bin:relative');
  // Listed by a name that is a link itself: bubblewrap shows it under that name.
  assert.equal(pathBehind('/run/s1/bin', leads, [['/tools', '/opt/node']]), '/tools/24/bin');
  assert.equal(pathBehind('/run/s1/bin', leads, []), '/run/s1/bin');
});

test('the wall is the sandbox runtime unless the owner names another, and no other engine takes its place', async () => {
  const p = await place();
  // A bubblewrap that passes its trial run is there to be taken.
  writeFileSync(join(p.tools, 'bwrap'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(p.tools, 'bwrap'), 0o755);
  // With no place for its helper the sandbox runtime cannot be built. Only it says so: the reason tells which engine was tried.
  const config = { read: undefined, hidden: [p.state], path: `${p.tools}:/usr/bin:/bin`, log: () => {} };
  for (const mode of [undefined, '', 'srt']) {
    const wall = await detectWall({ ...config, mode });
    assert.deepEqual(wall.containment, { mode: 'unavailable', detail: 'the service gave the wall no directory for its helper' }, `VIGIVELA_WALL ${mode === undefined ? 'unset' : `"${mode}"`}`);
  }
  if (!MAC) assert.deepEqual((await detectWall({ ...config, mode: 'bwrap' })).containment, { mode: 'bwrap', detail: null });
});

test('the wall is decided once: turned off by the owner, unavailable without bubblewrap where that is named, refused when misnamed', async () => {
  const p = await place();
  const lines: string[] = [];
  const config = { read: undefined, hidden: [p.state], path: `${p.tools}`, log: (m: string) => void lines.push(m) };

  const off = await detectWall({ ...config, mode: 'off' });
  assert.equal(off.containment.mode, 'off');
  assert.match(off.containment.detail ?? '', /Turned off by the owner/);
  const env = { PATH: '/usr/bin', SECRET: 'kept as the caller passed it' };
  const { release, ...unwalled } = await off.wrap(['sh', '-c', 'true'], { root: p.root, source: p.tree, writable: true }, env);
  assert.deepEqual(unwalled, { argv: ['sh', '-c', 'true'], cwd: p.tree, env, label: 'sh' });
  release();
  assert.equal(off.environment(env), env, 'with the wall off a process gets the environment as it is');

  // No bwrap on this PATH: nothing is started, and the reason says what to do.
  const none = await detectWall({ ...config, mode: 'bwrap' });
  if (MAC) {
    // darwin: bubblewrap is a program of Linux, so no PATH can give it; the remedy names the wall this system has.
    assert.deepEqual(none.containment, { mode: 'unavailable', detail: 'the bubblewrap wall is built for Linux, and this system is darwin' });
    await assert.rejects(none.wrap(['sh'], { root: p.root, source: p.root, writable: false }, {}), /No process can be started: this system cannot confine it \(the bubblewrap wall is built for Linux, and this system is darwin\)\. Run the service with VIGIVELA_WALL=srt for the wall this system has, or run the service with VIGIVELA_WALL=off/);
    // A bwrap that does not work (the trial run) exists only on Linux: on darwin even a listed bwrap is never tried.
    writeFileSync(join(p.tools, 'bwrap'), '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n');
    chmodSync(join(p.tools, 'bwrap'), 0o755);
    const broken = await detectWall({ ...config, mode: 'bwrap', path: `${p.tools}:/usr/bin:/bin` });
    assert.deepEqual(broken.containment, { mode: 'unavailable', detail: 'the bubblewrap wall is built for Linux, and this system is darwin' });
  } else {
    assert.deepEqual(none.containment, { mode: 'unavailable', detail: 'bwrap is not installed' });
    await assert.rejects(none.wrap(['sh'], { root: p.root, source: p.root, writable: false }, {}), /No process can be started: this system cannot confine it \(bwrap is not installed\)\. Install bubblewrap, or run the service with VIGIVELA_WALL=off/);

    // A bwrap that does not work is as good as none.
    writeFileSync(join(p.tools, 'bwrap'), '#!/bin/sh\necho "bwrap: setting up uid map: Permission denied" >&2\nexit 1\n');
    chmodSync(join(p.tools, 'bwrap'), 0o755);
    const broken = await detectWall({ ...config, mode: 'bwrap', path: `${p.tools}:/usr/bin:/bin` });
    assert.deepEqual(broken.containment, { mode: 'unavailable', detail: 'bwrap: setting up uid map: Permission denied' });

  }
  await assert.rejects(detectWall({ ...config, mode: 'maybe' }), /VIGIVELA_WALL must be "bwrap", "srt" or "off", got "maybe"\./);
  await assert.rejects(detectWall({ ...config, mode: undefined, read: 'relative/path' }), /VIGIVELA_WALL_READ must list absolute paths/);
  await detectWall({ ...config, mode: 'off', read: '/no/such/dir' });
  assert.deepEqual(lines, [], 'with the wall off the list is not read');
  await detectWall({ ...config, mode: 'bwrap', read: `/no/such/dir:${p.tools}` });
  assert.deepEqual(lines, ['wall: /no/such/dir (VIGIVELA_WALL_READ) does not exist and is not shown']);
  // A listed path inside a directory of the service is not shown, by name or through a link.
  lines.length = 0;
  symlinkSync(join(p.state, 'work'), join(p.tools, 'work-link'));
  await detectWall({ ...config, mode: 'bwrap', read: `${join(p.state, 'work')}:${join(p.tools, 'work-link')}:${p.state}` });
  assert.deepEqual(lines, [
    `wall: ${join(p.state, 'work')} (VIGIVELA_WALL_READ) lies in a directory of the service and is not shown`,
    `wall: ${join(p.tools, 'work-link')} (VIGIVELA_WALL_READ) lies in a directory of the service and is not shown`,
    `wall: ${p.state} (VIGIVELA_WALL_READ) lies in a directory of the service and is not shown`,
  ]);
  assert.equal(findProgram('mytool', `relative:${p.tools}`), join(p.tools, 'mytool'));
  assert.equal(findProgram('mytool', undefined), null);
  // Both are the test's own: which system programs lie in which directory differs between Linux and a Mac.
  const second = join(p.tools, 'second');
  mkdirSync(second);
  writeFileSync(join(second, 'mytool'), '#!/bin/sh\n');
  chmodSync(join(second, 'mytool'), 0o755);
  assert.equal(findProgram('mytool', `${p.tools}:${second}`), join(p.tools, 'mytool'));
  assert.equal(findProgram('mytool', `${p.tools}:${second}`, (file) => file.startsWith(second)), join(second, 'mytool'), 'the first that is accepted, not the first there is');
  assert.equal(findProgram('mytool', p.tools, () => false), null);
});

// The bubblewrap engine does not exist on a Mac (it is a Linux program), so this test is skipped on darwin.
test.skipIf(MAC)('a process that needs hosts is started only by a wall that can give them; no wall is weakened for it', async () => {
  const p = await place();
  const config = { read: undefined, hidden: [p.state], log: () => {} };
  const view: WallView = { root: p.root, source: p.tree, writable: true };
  const needs = { hosts: ['api.anthropic.com'] };

  // A bubblewrap wall (a stand-in that only passes the trial run) has no network at all.
  writeFileSync(join(p.tools, 'bwrap'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(p.tools, 'bwrap'), 0o755);
  const wall = await detectWall({ ...config, mode: 'bwrap', path: `${p.tools}:/usr/bin:/bin` });
  assert.equal(wall.containment.mode, 'bwrap');
  await assert.rejects(
    wall.wrap(['mytool'], view, {}, needs),
    (error: unknown) =>
      error instanceof WallRefusal &&
      /^mytool was not started: it needs the network \(api\.anthropic\.com\), and the wall in force gives a process none\. Run the service with VIGIVELA_WALL=srt for a wall that lets it reach these hosts and nothing else, or with VIGIVELA_WALL=off/.test(error.message),
  );
  assert.match(wall.refuses('Claude Code', needs) ?? '', /^Claude Code was not started: it needs the network \(api\.anthropic\.com\)/);
  // A process that needs none is started as before, with the network unshared.
  assert.equal(wall.refuses('mytool', { hosts: [] }), null);
  const started = await wall.wrap(['mytool'], view, {}, { hosts: [] });
  assert.ok(started.argv.includes('--unshare-net'));
  assert.deepEqual(started.argv, (await wall.wrap(['mytool'], view, {})).argv);
  // A file the process names is shown where it is, read-only; one that is not there is passed over.
  const login = join(p.base, 'login.json');
  writeFileSync(login, '{}\n');
  const shown = await wall.wrap(['mytool'], view, { CLAUDE_CONFIG_DIR: '/elsewhere', OTHER: 'x' }, { hosts: [], read: [login, join(p.base, 'absent')], inherit: ['CLAUDE_CONFIG_DIR'] });
  assert.ok(mounts(shown.argv).includes(`--ro-bind ${login} ${login}`));
  assert.equal(shown.argv.join(' ').includes('absent'), false);
  assert.deepEqual(shown.env, { CLAUDE_CONFIG_DIR: '/elsewhere', TMPDIR: '/tmp', HOME: wall.environment({}).HOME });
  assert.deepEqual(wall.environment({ CLAUDE_CONFIG_DIR: '/elsewhere', OTHER: 'x' }, { hosts: [], inherit: ['CLAUDE_CONFIG_DIR'] }), shown.env, 'a program is asked outside with the variables it gets inside');

  // With the wall off there is nothing to give or refuse.
  const off = await detectWall({ ...config, mode: 'off', path: p.tools });
  assert.equal(off.refuses('Claude Code', needs), null);
  assert.deepEqual((await off.wrap(['mytool'], view, {}, needs)).argv, ['mytool']);

  // A system that cannot confine starts nothing, and says the same beforehand.
  const none = await detectWall({ ...config, mode: undefined, path: join(p.base, 'empty') });
  assert.match(none.refuses('Claude Code', needs) ?? '', /^No process can be started: this system cannot confine it/);
  await assert.rejects(none.wrap(['mytool'], view, {}, needs), (error: unknown) => error instanceof WallRefusal);
});

test('the secrets directory a view names is covered wherever it is shown, and a program in it is not started', async () => {
  const p = await place();
  const secrets = secretsDirOf(p.root);
  mkdirSync(secrets, { recursive: true });
  writeFileSync(join(secrets, 'keys.env'), 'TEAM=sk-made-up-key-0123\n');
  // Another project beside it, with a directory of its own.
  const other = join(p.base, 'other');
  mkdirSync(secretsDirOf(other), { recursive: true });
  const hidden = [secrets, secretsDirOf(other), secretsDirOf(join(p.base, 'never-initialized'))];
  // A process that is shown the project itself: an empty directory takes the place of its secrets.
  const direct = mounts(bwrapCommand(p.options, ['sh'], { root: p.root, source: p.root, writable: false, hidden }).argv);
  assert.ok(direct.indexOf(`--tmpfs ${secrets}`) > direct.indexOf(`--ro-bind ${p.root} ${p.root}`), direct.join('\n'));
  assert.equal(direct.filter((m) => m.startsWith('--tmpfs') && m.includes('.vigivela')).length, 1, 'what is not shown, and what does not exist, needs nothing in its place');
  // Without the view's word for it the directory is one of the project's: the wall alone does not know it.
  assert.equal(mounts(bwrapCommand(p.options, ['sh'], { root: p.root, source: p.root, writable: false }).argv).some((m) => m.includes('.vigivela')), false);
  // A path the owner listed that holds both projects: both are covered, and the service's own directories still are.
  const listed = mounts(bwrapCommand({ ...p.options, read: [p.base] }, ['sh'], { root: p.root, source: p.root, writable: false, hidden }).argv);
  for (const dir of [secrets, secretsDirOf(other), p.state]) assert.ok(listed.includes(`--tmpfs ${dir}`), `${dir}\n${listed.join('\n')}`);
  // A work copy mounted at the project's path holds no such directory: nothing is covered there.
  const copied = mounts(bwrapCommand(p.options, ['sh'], { root: p.root, source: p.tree, writable: true, hidden }).argv);
  assert.equal(copied.some((m) => m.startsWith('--tmpfs') && m.includes('.vigivela')), false);
  // A program that lies in it is refused however it is named.
  writeFileSync(join(secrets, 'tool'), '#!/bin/sh\ntrue\n');
  chmodSync(join(secrets, 'tool'), 0o755);
  assert.throws(() => bwrapCommand(p.options, ['.vigivela/secrets/tool'], { root: p.root, source: p.root, writable: false, hidden }), /it lies in a directory of the service/);
  assert.throws(() => bwrapCommand({ ...p.options, path: `${secrets}:/usr/bin` }, ['tool'], { root: p.root, source: p.root, writable: false, hidden }), /it lies in a directory of the service/);
});


// --- The wall looked for again -----------------------------------------------------

// A wall of stand-in: it says what it is, counts what it was asked and what ended, and can be held back.
function standIn(name: string, hold?: Promise<void>): Wall & { wrapped: string[]; released: number; closed: number } {
  const wall = {
    wrapped: [] as string[],
    released: 0,
    closed: 0,
    containment: { mode: 'off' as const, detail: name },
    wrap: async (argv: readonly string[], view: WallView, env: NodeJS.ProcessEnv): Promise<WalledCommand> => {
      wall.wrapped.push(`${name}:${argv.join(' ')}`);
      if (hold) await hold;
      return { argv: [...argv], cwd: view.source, env, label: name, release: () => void wall.released++ };
    },
    refuses: () => null,
    environment: (env: NodeJS.ProcessEnv) => ({ ...env, WALL: name }),
    close: async () => void wall.closed++,
  };
  return wall;
}

const VIEW: WallView = { root: '/p', source: '/p', writable: false };

test('the wall is replaced only while nothing runs behind it: a command not yet released refuses it, and the wall in force stays', async () => {
  const old = standIn('old');
  const kept = new SwitchableWall(old, 'first');
  const command = await kept.wrap(['a'], VIEW, {});
  let asked = 0;
  await assert.rejects(
    kept.replace(async () => {
      asked++;
      return standIn('new');
    }, () => null, 'made', 'failed'),
    (error: Error & { code?: string }) => error.code === 'claim_conflict' && /try again when the running work ends/i.test(error.message),
  );
  assert.equal(asked, 0, 'the new wall was not even made');
  assert.equal(old.closed, 0, 'the old wall was not closed');
  assert.equal(kept.containment.detail, 'old');
  assert.equal(kept.madeFrom, 'first', 'a refusal changes neither');
  // Released twice is released once.
  command.release();
  command.release();
  assert.equal(old.released, 2, 'the wall itself is told each time, as it would be without this');
  await kept.replace(async () => standIn('new'), () => null, 'made', 'failed');
  assert.equal(kept.containment.detail, 'new');
  assert.equal(old.closed, 1);
});

test('a process the caller knows of refuses the replacement too, and a wrap that fails holds nothing', async () => {
  const kept = new SwitchableWall(standIn('old'), 'first');
  await assert.rejects(kept.replace(async () => standIn('new'), () => "an attempt's process", 'made', 'failed'), /an attempt's process/);
  assert.equal(kept.containment.detail, 'old');
  const broken = standIn('old');
  broken.wrap = () => Promise.reject(new WallRefusal('no'));
  const other = new SwitchableWall(broken, 'first');
  await assert.rejects(other.wrap(['a'], VIEW, {}), WallRefusal);
  await other.replace(async () => standIn('new'), () => null, 'made', 'failed');
  assert.equal(other.containment.detail, 'new');
});

test('a call that starts while the wall is made again waits for it and gets the new wall; none gets the old one, and none sees a half-made one', async () => {
  const old = standIn('old');
  const kept = new SwitchableWall(old, 'first');
  let finish!: () => void;
  const made = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const fresh = standIn('new');
  const replacing = kept.replace(async () => {
    await made;
    return fresh;
  }, () => null, 'made', 'failed');
  // The old wall is closed and the new one is not there yet: a call that starts now is held.
  const started = kept.wrap(['late'], VIEW, {});
  const second = kept.replace(async () => standIn('third'), () => null, 'made', 'failed');
  await assert.rejects(second, /already looking for its wall/);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(old.wrapped, [], 'not started behind the wall that is being replaced');
  assert.deepEqual(fresh.wrapped, []);
  // What answers meanwhile answers as the wall in force, one object whole.
  assert.equal(kept.containment.detail, 'old');
  assert.equal(kept.environment({}).WALL, 'old');
  finish();
  await replacing;
  const command = await started;
  assert.equal(command.label, 'new');
  assert.deepEqual(fresh.wrapped, ['new:late']);
  assert.deepEqual(old.wrapped, []);
  assert.equal(kept.containment.detail, 'new');
  assert.equal(kept.environment({}).WALL, 'new');
});

test('a wall that cannot be made leaves the wall in force one that starts nothing, and the error goes on', async () => {
  const kept = new SwitchableWall(standIn('old'), 'first');
  await assert.rejects(
    kept.replace(() => Promise.reject(new Error('it broke')), () => null, 'made', 'failed'),
    /it broke/,
  );
  assert.equal(kept.containment.mode, 'unavailable');
  assert.equal(kept.madeFrom, 'failed', 'what it was made from changes with the wall, in the same step');
  assert.match(kept.refuses('x', { hosts: [] }) ?? '', /could not be set up again: it broke/);
  // And a later look can still mend it.
  await kept.replace(async () => standIn('mended'), () => null, 'made', 'failed');
  assert.equal(kept.containment.detail, 'mended');
  assert.equal(kept.madeFrom, 'made');
});

test.skipIf(MAC)('a process that must write files of the user where they are is refused by the bubblewrap wall, whatever else it needs', async () => {
  const p = await place();
  writeFileSync(join(p.tools, 'bwrap'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(p.tools, 'bwrap'), 0o755);
  const wall = await detectWall({ mode: 'bwrap', read: undefined, hidden: [p.state], path: `${p.tools}:/usr/bin:/bin`, log: () => {} });
  assert.equal(wall.containment.mode, 'bwrap');
  const view: WallView = { root: p.root, source: p.root, writable: false };
  const login = join(p.base, 'login');
  mkdirSync(login);
  const needs = { hosts: [], write: [login] };
  const message = wall.refuses('Claude Code', needs);
  assert.match(message ?? '', /^Claude Code was not started: it must write files of the user where they are, and the wall in force gives a process no such thing\. Run the service with VIGIVELA_WALL=srt/);
  await assert.rejects(wall.wrap(['mytool'], view, {}, needs), (error: unknown) => error instanceof WallRefusal && error.message.startsWith('mytool was not started: it must write files of the user where they are'));
  // With hosts as well, the network is what it names first, as before.
  assert.match(wall.refuses('Claude Code', { hosts: ['platform.claude.com'], write: [login] }) ?? '', /needs the network/);
  // An empty list asks for nothing.
  assert.equal(wall.refuses('Claude Code', { hosts: [], write: [] }), null);
  assert.deepEqual((await wall.wrap(['mytool'], view, {}, { hosts: [], write: [] })).argv, (await wall.wrap(['mytool'], view, {})).argv);
  // The wall that is off, and one that cannot confine, are as they were.
  const off = await detectWall({ mode: 'off', read: undefined, hidden: [], path: p.tools, log: () => {} });
  assert.equal(off.refuses('Claude Code', needs), null);
});

// A path a process writes lies apart from what the wall keeps read-only or its own: the work copy, the wall's
// helpers, the program. Holding one of them, a write there would change it; inside one, the wall would show it
// read-only after all.
test('a path a process writes may neither hold nor lie within the work copy, a helper of the wall or the program', () => {
  const places = ['/w/project/src', '/w/state/wall/helper.js', null, '/opt/claude/versions/9'];
  assert.equal(writeApart('Claude Code', ['/w/login-home'], places), null);
  assert.equal(writeApart('Claude Code', [], places), null);
  // A path beside one by name only is apart.
  assert.equal(writeApart('Claude Code', ['/w/project/srcs', '/w/state/wal'], places), null);
  for (const path of ['/w/project', '/w/project/src', '/w/project/src/w', '/w/state', '/w/state/wall/helper.js', '/opt/claude', '/']) {
    const refusal = writeApart('Claude Code', ['/w/login-home', path], places);
    assert.ok(refusal instanceof WallRefusal, path);
    assert.match(refusal.message, /^Claude Code was not started/);
    // The message is kept on the order: it names no directory.
    assert.equal(refusal.message.includes('/w/') || refusal.message.includes('/opt/'), false, refusal.message);
  }
});

test('an unavailable wall still passes on what a process needs to name its own login', async () => {
  const { unavailableWall } = await import('../../src/engine/wall.ts');
  const wall = unavailableWall('bwrap is not installed');
  const out = wall.environment({ PATH: '/usr/bin', CLAUDE_CONFIG_DIR: '/w/login', ANTHROPIC_API_KEY: 'made-up-not-a-key' }, { hosts: [], inherit: ['CLAUDE_CONFIG_DIR'] } as never);
  assert.equal(out.CLAUDE_CONFIG_DIR, '/w/login');
  assert.equal(out.ANTHROPIC_API_KEY, undefined);
});
