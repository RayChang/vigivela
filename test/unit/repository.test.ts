// What Vigivela does in the owner's git repository, on real repositories: the
// directory and branch of an order, its commit, and taking it into the main line.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addOrderTree, changeIn, clashBetween, commitLeft, commitPaths, copyIgnored, dropEmptyBranch, fileIn, filesChanged, joinInto, lookAtRepository, mainLineCommit, notInOrder, ownCommit, projectIn, putOnto, removeOrderTree, rolledUp, setTree, takeIn, type OrderTree } from '../../src/engine/repository.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// The owner at their own terminal: hooks and settings of the repository apply.
function owner(cwd: string, ...args: string[]): string {
  const run = spawnSync('git', args, { cwd, encoding: 'utf8' });
  assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stderr}`);
  return run.stdout.trim();
}

const put = (root: string, files: Record<string, string>): void => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
};

interface Place {
  // The commit the order starts from.
  base: string;
  // The repository, and the project in it.
  top: string;
  root: string;
  prefix: string;
  at: OrderTree;
  // Written to by a hook of the repository, should one run.
  hooked: string;
  // The project in the order's tree.
  files: string;
}

// A repository with one commit on main, a hook for everything a commit, a merge or a checkout would call, and the
// directory of an order made from main.
async function place(prefix = '', files: Record<string, string> = { 'a.txt': 'one\ntwo\nthree\n', 'b.txt': 'b\n', '.gitignore': 'node_modules/\n.env\nmemory/\n' }): Promise<Place> {
  const base = await makeTempDir('vgv-repository-');
  const top = join(base, 'repository');
  const root = projectIn(top, prefix);
  mkdirSync(root, { recursive: true });
  owner(top, 'init', '-q', '-b', 'main');
  owner(top, 'config', 'user.name', 'Owner');
  owner(top, 'config', 'user.email', 'owner@example.invalid');
  owner(top, 'config', 'commit.gpgSign', 'false');
  put(root, files);
  owner(top, 'add', '-A');
  owner(top, 'commit', '-q', '-m', 'first');
  const hooked = join(base, 'hooked');
  for (const hook of ['pre-commit', 'commit-msg', 'post-commit', 'post-checkout', 'pre-merge-commit', 'post-merge', 'reference-transaction']) {
    writeFileSync(join(top, '.git/hooks', hook), `#!/bin/sh\necho ${hook} >> '${hooked}'\n`);
    chmodSync(join(top, '.git/hooks', hook), 0o755);
  }
  const at = { tree: join(base, 'state/orders/ord_1/tree'), branch: 'vigivela/ord_1' };
  const from = await mainLineCommit(root, 'main');
  await addOrderTree(root, at, from);
  return { base: from, top, root, prefix, at, hooked, files: projectIn(at.tree, prefix) };
}

const commit = async (p: Place, files: Record<string, string>, message = 'The order'): Promise<string> => {
  put(p.files, files);
  return (await commitPaths(p.files, Object.keys(files), message)).commit;
};
const read = (root: string, path: string): string => readFileSync(join(root, path), 'utf8');

test('the main line is found, and every reason why a project cannot have orders on branches is told', async () => {
  const { top, root } = await place();
  const look = await lookAtRepository(root);
  assert.deepEqual(look.ok && [look.repository.prefix, look.mainLine], ['', 'main']);
  const reason = async (asked: string | null = null, at = root): Promise<string> => {
    const l = await lookAtRepository(at, asked);
    return l.ok ? 'ok' : l.reason;
  };
  assert.match(await reason('nowhere'), /no branch nowhere/);
  assert.match(await reason(null, await makeTempDir('vgv-no-repository-')), /not in a git repository/);
  owner(top, 'config', 'core.sparseCheckout', 'true');
  assert.match(await reason(), /sparse/);
  owner(top, 'config', 'core.sparseCheckout', 'false');
  owner(top, 'branch', 'other');
  assert.equal(await reason('other'), 'ok');
  put(root, { '.gitattributes': '*.psd filter=lfs diff=lfs\n' });
  owner(top, 'add', '-A');
  owner(top, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'lfs');
  assert.match(await reason(), /LFS/);
  owner(top, 'update-index', '--add', '--cacheinfo', `160000,${owner(top, 'rev-parse', 'HEAD')},sub`);
  owner(top, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-m', 'submodule');
  assert.match(await reason(), /submodules/);
});

test('an order starts from the main line and not from what the owner has open, which is named', async () => {
  const p = await place();
  put(p.root, { 'a.txt': 'mine\n', 'new.txt': 'mine too\n', '.vigivela/policy.json': '{}' });
  owner(p.top, 'checkout', '-q', '-b', 'mine');
  assert.deepEqual(await notInOrder(p.root, 'main', p.base), { files: ['a.txt', 'new.txt'], fileCount: 2, otherBranch: 'mine', commits: 0 });
  assert.equal(read(p.files, 'a.txt'), 'one\ntwo\nthree\n');
  assert.equal(existsSync(join(p.files, 'new.txt')), false);
  assert.equal(statSync(join(p.files, '.git')).isFile(), true);
});

test('what git ignores is copied, but no secrets and no repository of its own', async () => {
  const p = await place();
  put(p.root, { 'node_modules/x/bin.js': '#!/usr/bin/env node\n', '.env': 'KEY=1\n', 'memory/note.md': 'n\n', 'memory/.git/HEAD': 'ref: x\n', 'node_modules/y/secrets/keys.env': 'K=1\n', 'open.txt': 'not ignored\n' });
  chmodSync(join(p.root, 'node_modules/x/bin.js'), 0o755);
  symlinkSync('../x/bin.js', join(p.root, 'node_modules/y/run'));
  assert.equal(await copyIgnored(p.root, p.files, [join(p.root, 'node_modules/y/secrets')]), 3);
  assert.equal(statSync(join(p.files, 'node_modules/x/bin.js')).mode & 0o777, 0o755);
  assert.equal(readlinkSync(join(p.files, 'node_modules/y/run')), '../x/bin.js');
  assert.equal(read(p.files, '.env'), 'KEY=1\n');
  for (const absent of ['memory', 'node_modules/y/secrets', 'open.txt']) assert.equal(existsSync(join(p.files, absent)), false, absent);
  // The service is stopping: the copy ends, and the order's directory is made anew at the next start.
  await assert.rejects(copyIgnored(p.root, p.files, [], () => { throw new Error('stopping'); }), /stopping/);
});

test('only the files of the order are committed, once, with no hook of the repository', async () => {
  const p = await place();
  put(p.files, { 'a.txt': 'changed\n', 'made/new [1].txt': 'n\n', '.env': 'KEY=1\n', 'stray.txt': 'not of the order\n' });
  rmSync(join(p.files, 'b.txt'));
  const paths = ['a.txt', 'made/new [1].txt', 'b.txt', '.env', 'never-there.txt'];
  const first = await commitPaths(p.files, paths, 'Put the menu right\n\nVigivela-Order: ord_1\n');
  assert.deepEqual([first.made, first.ignored], [true, ['.env']]);
  assert.deepEqual(owner(p.top, 'show', '--name-status', '--format=%an%n%B', p.at.branch).split('\n').filter((l) => l !== ''), ['Owner', 'Put the menu right', 'Vigivela-Order: ord_1', 'M\ta.txt', 'D\tb.txt', 'A\tmade/new [1].txt']);
  assert.deepEqual(await commitPaths(p.files, paths, 'again'), { ...first, made: false });
  assert.equal(existsSync(p.hooked), false);
});

test('taking in moves the main line forward and keeps what the owner has open', async () => {
  const p = await place();
  const head = await commit(p, { 'a.txt': 'one\ntwo\nTHREE\n', 'c.txt': 'c\n' });
  put(p.root, { 'b.txt': 'mine\n', 'mine.txt': 'mine\n' });
  assert.deepEqual(await takeIn(p.root, p.at, 'main', p.base), { kind: 'taken', commit: head, already: false, merged: false, left: [] });
  assert.deepEqual([read(p.root, 'a.txt'), read(p.root, 'c.txt'), read(p.root, 'b.txt'), read(p.root, 'mine.txt')], ['one\ntwo\nTHREE\n', 'c\n', 'mine\n', 'mine\n']);
  // Told twice, for instance because the service stopped after the first: it is in already.
  assert.deepEqual(await takeIn(p.root, p.at, 'main', p.base), { kind: 'taken', commit: head, already: true, merged: false, left: [] });
  assert.equal(existsSync(p.hooked), false);
});

test('taking in is refused where the owner has the same file open, and their text stays, whatever their settings', async () => {
  const p = await place();
  owner(p.top, 'config', 'merge.autoStash', 'true');
  await commit(p, { 'a.txt': 'the order\n', 'mine.txt': 'the order\n' });
  const main = owner(p.top, 'rev-parse', 'main');
  put(p.root, { 'a.txt': 'mine\n' });
  const changed = await takeIn(p.root, p.at, 'main', p.base);
  assert.equal(changed.kind, 'refused');
  assert.match(changed.kind === 'refused' ? changed.detail : '', /a\.txt/);
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'checkout', '-q', 'a.txt');
  put(p.root, { 'mine.txt': 'mine\n' });
  assert.equal((await takeIn(p.root, p.at, 'main', p.base)).kind, 'refused');
  assert.deepEqual([read(p.root, 'mine.txt'), owner(p.top, 'rev-parse', 'main')], ['mine\n', main]);
});

test('taking in is refused where a file of the owner that git ignores lies in the way, and it stays', async () => {
  const p = await place();
  await commit(p, { 'settings.local': 'of the order\n' });
  put(p.root, { 'settings.local': 'mine\n', '.git/info/exclude': 'settings.local\n' });
  const taken = await takeIn(p.root, p.at, 'main', p.base);
  assert.equal(taken.kind, 'refused');
  assert.match(taken.kind === 'refused' ? taken.detail : '', /settings\.local/);
  assert.deepEqual([read(p.root, 'settings.local'), owner(p.top, 'rev-parse', 'main')], ['mine\n', p.base]);
});

test('the owner on another branch: the main line moves, and their branch and files stay as they are', async () => {
  const p = await place();
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '-b', 'mine');
  put(p.root, { 'a.txt': 'mine\n' });
  const head = await commit(p, { 'a.txt': 'the order\n' });
  const mine = owner(p.top, 'rev-parse', 'mine');
  assert.deepEqual(await takeIn(p.root, p.at, 'main', p.base), { kind: 'taken', commit: head, already: false, merged: false, left: [] });
  assert.deepEqual([owner(p.top, 'rev-parse', 'main'), owner(p.top, 'rev-parse', 'mine'), read(p.root, 'a.txt')], [head, mine, 'mine\n']);
});

test('the main line checked out in another worktree of the owner: its files follow', async () => {
  const p = await place();
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'checkout', '-q', '-b', 'mine');
  const second = join(dirname(p.top), 'second');
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'worktree', 'add', '-q', second, 'main');
  await commit(p, { 'a.txt': 'the order\n' });
  assert.equal((await takeIn(p.root, p.at, 'main', p.base)).kind, 'taken');
  assert.deepEqual([read(second, 'a.txt'), owner(second, 'status', '--porcelain'), read(p.root, 'a.txt')], ['the order\n', '', 'one\ntwo\nthree\n']);
});

test('a main line that moved on is brought into the order first; a conflict changes nothing', async () => {
  const p = await place();
  await commit(p, { 'a.txt': 'ONE\ntwo\nthree\n' });
  put(p.root, { 'b.txt': 'moved on\n' });
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-am', 'moved on');
  const taken = await takeIn(p.root, p.at, 'main', p.base);
  assert.deepEqual([taken.kind, taken.kind === 'taken' && taken.merged], ['taken', true]);
  assert.deepEqual([read(p.root, 'a.txt'), read(p.root, 'b.txt')], ['ONE\ntwo\nthree\n', 'moved on\n']);

  // Joined at a first try that git then refused: the second one still says that the two were joined.
  const other = await place();
  await commit(other, { 'c.txt': 'c\n' });
  put(other.root, { 'b.txt': 'moved on\n' });
  owner(other.top, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-am', 'moved on');
  put(other.root, { 'c.txt': 'in the way\n' });
  assert.equal((await takeIn(other.root, other.at, 'main', other.base)).kind, 'refused');
  rmSync(join(other.root, 'c.txt'));
  const second = await takeIn(other.root, other.at, 'main', other.base);
  assert.deepEqual([second.kind, second.kind === 'taken' && second.merged], ['taken', true]);

  await commit(p, { 'a.txt': 'ONE\ntwo\norder\n' });
  put(p.root, { 'a.txt': 'ONE\ntwo\nowner\n' });
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'commit', '-q', '-am', 'owner');
  const before = [owner(p.top, 'rev-parse', 'main'), owner(p.top, 'rev-parse', p.at.branch)];
  assert.deepEqual(await takeIn(p.root, p.at, 'main', p.base), { kind: 'conflict', files: ['a.txt'] });
  assert.deepEqual([owner(p.top, 'rev-parse', 'main'), owner(p.top, 'rev-parse', p.at.branch)], before);
  assert.deepEqual([owner(p.at.tree, 'status', '--porcelain'), read(p.files, 'a.txt'), read(p.root, 'a.txt')], ['', 'ONE\ntwo\norder\n', 'ONE\ntwo\nowner\n']);
  assert.equal(existsSync(p.hooked), false);
});

test("what somebody changed in the order's directory and did not commit is named at the take, and goes to the branch before the directory", async () => {
  const p = await place();
  await commit(p, { 'a.txt': 'ONE\ntwo\nthree\n' });
  put(p.files, { 'b.txt': 'tried here\n', 'new/try.txt': 't\n', '.env': 'KEY=1\n' });
  const taken = await takeIn(p.root, p.at, 'main', p.base);
  assert.deepEqual([taken.kind, taken.kind === 'taken' && taken.left], ['taken', ['b.txt', 'new/try.txt']]);
  assert.equal(read(p.root, 'b.txt'), 'b\n');
  await commitLeft(p.at.tree, 'Left');
  await commitLeft(p.at.tree, 'Left');
  assert.equal(owner(p.top, 'diff', '--name-only', `main..${p.at.branch}`), 'b.txt\nnew/try.txt');
  assert.equal(await dropEmptyBranch(p.root, p.at.branch, p.base, ['refs/heads/main']), false);
});

test('a main line under a rebase is left alone', async () => {
  const p = await place();
  await commit(p, { 'c.txt': 'c\n' });
  owner(p.top, 'config', 'core.hooksPath', '/dev/null');
  owner(p.top, 'checkout', '-q', '-b', 'onto');
  put(p.root, { 'a.txt': 'onto\n' });
  owner(p.top, 'commit', '-q', '-am', 'onto');
  owner(p.top, 'checkout', '-q', 'main');
  put(p.root, { 'a.txt': 'main\n' });
  owner(p.top, 'commit', '-q', '-am', 'main');
  const main = owner(p.top, 'rev-parse', 'main');
  assert.notEqual(spawnSync('git', ['rebase', 'onto'], { cwd: p.top }).status, 0);
  const taken = await takeIn(p.root, p.at, 'main', p.base);
  assert.match(taken.kind === 'refused' ? taken.detail : '', /being rebased/);
  assert.equal(owner(p.top, 'rev-parse', 'main'), main);
});

test('a project that is a part of its repository: only that part is seen, committed and taken in', async () => {
  const p = await place('apps/web app');
  put(p.top, { 'elsewhere.txt': 'mine\n' });
  put(p.root, { 'a.txt': 'mine\n', '.env': 'KEY=1\n' });
  const look = await lookAtRepository(p.root);
  assert.equal(look.ok && look.repository.prefix, 'apps/web app');
  assert.deepEqual((await notInOrder(p.root, 'main', p.base)).files, ['a.txt']);
  assert.equal(await copyIgnored(p.root, p.files, []), 1);
  await commit(p, { 'c.txt': 'c\n' });
  assert.equal(owner(p.top, 'show', '--name-only', '--format=', p.at.branch), 'apps/web app/c.txt');
  assert.equal((await takeIn(p.root, p.at, 'main', p.base)).kind, 'taken');
  assert.deepEqual([read(p.root, 'c.txt'), read(p.root, 'a.txt')], ['c\n', 'mine\n']);
});

test('the directory of an order goes and its branch stays, unless it holds nothing of its own', async () => {
  const p = await place();
  const base = await mainLineCommit(p.root, 'main');
  // Made again from the start: what a service that stopped in between had left is no obstacle.
  writeFileSync(join(p.files, 'half.txt'), 'half made\n');
  await addOrderTree(p.root, p.at, base);
  assert.equal(existsSync(join(p.files, 'half.txt')), false);
  await commit(p, { 'c.txt': 'c\n' });
  assert.equal(await removeOrderTree(p.root, p.at.tree), true);
  assert.equal(existsSync(p.at.tree), false);
  assert.equal(await dropEmptyBranch(p.root, p.at.branch, base, ['refs/heads/main']), false);
  await assert.rejects(addOrderTree(p.root, p.at, base), /other commits/);
  owner(p.top, '-c', 'core.hooksPath=/dev/null', 'branch', '-f', p.at.branch, base);
  assert.equal(await dropEmptyBranch(p.root, p.at.branch, base, ['refs/heads/nowhere', 'refs/heads/main']), true);
  assert.equal(owner(p.top, 'branch', '--list', 'vigivela/*'), '');
  assert.equal(owner(p.top, 'worktree', 'list').split('\n').length, 1);
});

test('a change is shown before it is committed, and one that is stopped stays in the files; commits nobody else has become one', async () => {
  const p = await place();
  put(p.files, { 'a.txt': 'one\ntwo\nTHREE\n', 'b.txt': 'b\n' });
  let shown = '';
  const stopped = await commitPaths(p.files, ['a.txt', 'b.txt'], 'The order', (patch) => {
    shown = patch;
    return Promise.resolve([{ path: 'a.txt', line: 3, what: 'a key' }]);
  });
  assert.deepEqual([stopped.made, stopped.commit, stopped.found.length], [false, p.base, 1]);
  assert.match(shown, /^diff --git a\/a\.txt b\/a\.txt\n[\s\S]*\n@@ -3 \+3 @@.*\n-three\n\+THREE\n$/);
  assert.equal(owner(p.at.tree, 'status', '--porcelain'), 'M a.txt');
  assert.equal(read(p.files, 'a.txt'), 'one\ntwo\nTHREE\n');

  await commit(p, { 'a.txt': 'with a key\n' }, 'first');
  await commit(p, { 'a.txt': 'without\n' }, 'second');
  const again = () => rolledUp(p.at.tree, p.base, () => commitPaths(p.files, ['a.txt'], 'The order', () => Promise.resolve([])));
  const one = await again();
  assert.equal(read(p.files, 'a.txt'), 'without\n');
  assert.deepEqual(await again(), { ...one, made: false }, 'made again with nothing new, it is the same commit');
  // One commit that nobody has yet, and new content: what was put right takes its place.
  put(p.files, { 'a.txt': 'put right\n' });
  const right = await again();
  assert.deepEqual([right.made, owner(p.root, 'show', `${right.commit}:a.txt`)], [true, 'put right']);
  put(p.files, { 'a.txt': 'without\n' });
  await again();
  assert.equal(owner(p.root, 'log', '--format=%s', `${p.base}..${one.commit}`), 'The order');
  // A merge holds work of others: it stays as it is.
  owner(p.top, 'commit', '-q', '--allow-empty', '-m', 'moved on');
  assert.equal((await joinInto(p.at, owner(p.top, 'rev-parse', 'main'), 'main')).kind, 'joined');
  const merged = owner(p.at.tree, 'rev-parse', 'HEAD');
  await again();
  assert.equal(owner(p.at.tree, 'rev-parse', 'HEAD'), merged);
});

test('two lines that clash are told by the files, with nothing written; what somebody added to the branch comes in', async () => {
  const p = await place();
  const ours = await commit(p, { 'a.txt': 'ONE\ntwo\nthree\n' });
  put(p.root, { 'a.txt': 'eins\ntwo\nthree\n', 'b.txt': 'b, changed\n' });
  owner(p.top, 'commit', '-q', '-a', '-m', 'the same line');
  const main = owner(p.top, 'rev-parse', 'main');
  assert.deepEqual(await clashBetween(p.root, main, ours), ['a.txt']);
  assert.deepEqual(await clashBetween(p.root, main, p.base), []);
  assert.deepEqual(await joinInto(p.at, main, 'main'), { kind: 'conflict', files: ['a.txt'] });
  assert.equal(owner(p.at.tree, 'status', '--porcelain'), '');
  // Somebody's commit on top of the order's, though the owner's settings allow no merge that is none.
  owner(p.top, 'config', 'merge.ff', 'only');
  owner(p.top, 'switch', '-q', '--detach', ours);
  put(p.root, { 'c.txt': 'c\n' });
  owner(p.top, 'add', '-A');
  owner(p.top, 'commit', '-q', '-m', 'theirs');
  const theirs = owner(p.top, 'rev-parse', 'HEAD');
  assert.deepEqual(await joinInto(p.at, theirs, 'what was added there'), { kind: 'joined', commit: theirs });
  assert.equal(read(p.files, 'c.txt'), 'c\n');
});

test('the commits of an order go on top of those of another as one, in a directory of their own; where both changed the same place, the other one\'s stays and the rest goes along', async () => {
  const p = await place('app', { 'a.txt': 'one\ntwo\nthree\nfour\nfive\n', 'b.txt': 'b\n', 'c.txt': 'c\n', '.gitignore': '.env\n' });
  const at = dirname(p.top);
  const scratch = join(at, 'state/orders/ord_1/onto');
  // Another order, from the same commit.
  const other = join(at, 'other');
  owner(p.top, 'worktree', 'add', '-q', '-b', 'other', other, p.at.branch);
  put(join(other, 'app'), { 'a.txt': 'ONE\ntwo\nthree\nfour\nfive\n', 'b.txt': 'their b\n', 'their.txt': 'their\n' });
  rmSync(join(other, 'app/c.txt'));
  owner(other, 'add', '-A');
  owner(other, 'commit', '-q', '-m', 'theirs');
  const onto = owner(other, 'rev-parse', 'HEAD');
  const main = owner(p.top, 'rev-parse', 'main');

  put(p.files, { 'a.txt': 'one\ntwo\nthree\nfour\nFIVE\n' });
  await commitPaths(p.files, ['a.txt'], 'Mine\n\nVigivela-Order: ord_1\n');
  put(p.files, { 'mine.txt': 'mine\n' });
  const { commit } = await commitPaths(p.files, ['mine.txt'], 'Mine\n\nVigivela-Order: ord_1\n');
  put(p.files, { '.env': 'KEY=1\n', 'left.txt': 'by a check\n', 'b.txt': 'by a check\n' });
  rmSync(p.hooked, { force: true });
  const put1 = await putOnto(p.root, scratch, { base: main, commit, onto, prefix: 'app' });
  assert.deepEqual([put1.clash, existsSync(p.hooked)], [[], false]);
  assert.equal(owner(p.top, 'log', '--reverse', '--format=%s %(trailers:key=Vigivela-Order,valueonly,separator=)', `main..${put1.commit}`), 'theirs \nMine ord_1');
  assert.equal(owner(p.top, 'show', `${put1.commit}:app/a.txt`), 'ONE\ntwo\nthree\nfour\nFIVE');
  assert.deepEqual([existsSync(scratch), owner(p.at.tree, 'rev-parse', 'HEAD')], [false, commit], 'the order itself is where it was');
  // Its directory follows: what a check left in the way goes, what is in nobody's way stays.
  await setTree(p.at.tree, put1.commit);
  assert.deepEqual(['b.txt', '.env', 'left.txt'].map((f) => readFileSync(join(p.files, f), 'utf8')), ['their b\n', 'KEY=1\n', 'by a check\n']);
  assert.equal(owner(p.top, 'rev-parse', p.at.branch), put1.commit);

  // A clash: in a file both changed, and in one the other removed.
  owner(p.at.tree, 'reset', '-q', '--hard', main);
  put(p.files, { 'b.txt': 'my b\n', 'c.txt': 'my c\n', 'mine.txt': 'mine\n' });
  const mine = (await commitPaths(p.files, ['b.txt', 'c.txt', 'mine.txt'], 'Mine\n')).commit;
  const put2 = await putOnto(p.root, scratch, { base: main, commit: mine, onto, prefix: 'app' });
  assert.deepEqual(put2.clash, ['b.txt', 'c.txt']);
  assert.equal(owner(p.top, 'diff', '--name-status', onto, put2.commit), 'A\tapp/mine.txt');
  assert.match(await changeIn(p.root, main, mine, put2.clash), /-b\n\+my b\n[\s\S]*-c\n\+my c\n/);
  // Nothing of it is left, or it was there already.
  owner(p.at.tree, 'reset', '-q', '--hard', main);
  put(p.files, { 'b.txt': 'their b\n' });
  const same = (await commitPaths(p.files, ['b.txt'], 'Mine\n')).commit;
  assert.deepEqual(await putOnto(p.root, scratch, { base: main, commit: same, onto, prefix: 'app' }), { commit: onto, clash: [] });
  assert.equal(owner(p.top, 'worktree', 'list', '--porcelain').includes('onto'), false);
});

test('where a file of one order lies where the other has a directory, or one moved what the other changed, the other one\'s stays and is named', async () => {
  const p = await place('', { 'a.txt': 'one\ntwo\nthree\nfour\n', 'run.sh': 'x\n' });
  const main = owner(p.top, 'rev-parse', 'main');
  // One change each, as a commit of its own on the main line.
  const commitOf = (change: () => void): string => {
    owner(p.at.tree, 'checkout', '-q', '-f', '--detach', 'main');
    change();
    owner(p.at.tree, 'add', '-A');
    owner(p.at.tree, 'commit', '-q', '--no-verify', '-m', 'one~2');
    return owner(p.at.tree, 'rev-parse', 'HEAD');
  };
  const file = commitOf(() => put(p.files, { n: 'file\n' }));
  const directory = commitOf(() => put(p.files, { 'n/in.txt': 'in\n', 'mine.txt': 'mine\n' }));
  const change = commitOf(() => put(p.files, { 'a.txt': 'one\nTWO\nthree\nfour\n' }));
  const move = commitOf(() => {
    owner(p.files, 'mv', 'a.txt', 'b.txt');
    chmodSync(join(p.files, 'run.sh'), 0o755);
  });
  // What clashed where one of them goes on top of the other, and what it changes there.
  const together = async (onto: string, mine: string): Promise<[string[], string]> => {
    const { clash, commit } = await putOnto(p.root, join(dirname(p.top), 'scratch'), { base: main, commit: mine, onto, prefix: '' });
    return [clash, owner(p.top, 'diff', '--name-status', '--no-renames', onto, commit).replaceAll('\t', ' ').replaceAll('\n', ', ')];
  };
  assert.deepEqual(await together(file, directory), [['n'], 'A mine.txt']);
  assert.deepEqual(await together(directory, file), [['n'], '']);
  assert.deepEqual(await together(change, move), [['a.txt'], 'A b.txt, M run.sh']);
  assert.deepEqual(await together(move, change), [['a.txt'], '']);
});

test('what an order left on its branch is told file by file and read as git would write it, without what else lay there when it closed', async () => {
  const p = await place('app', { 'a.txt': 'one\n', 'gone.txt': 'gone\n', 'run.sh': 'x\n', '.gitattributes': 'crlf.txt text eol=crlf\n' });
  put(p.files, { 'a.txt': 'ONE\n', 'sub/new é.txt': 'new\n', 'crlf.txt': 'a\r\nb\r\n' });
  writeFileSync(join(p.files, 'bytes.bin'), Uint8Array.of(0, 255, 128, 10));
  chmodSync(join(p.files, 'run.sh'), 0o755);
  rmSync(join(p.files, 'gone.txt'));
  symlinkSync('a.txt', join(p.files, 'link'));
  put(p.at.tree, { 'outside.txt': 'of the owner\n' });
  owner(p.at.tree, 'add', '-A');
  owner(p.at.tree, 'commit', '-q', '-m', 'Mine');
  const mine = owner(p.at.tree, 'rev-parse', 'HEAD');
  put(p.files, { 'left.txt': 'by a check\n' });
  await commitLeft(p.at.tree, 'ord_1');
  assert.notEqual(owner(p.at.tree, 'rev-parse', 'HEAD'), mine);
  assert.deepEqual([await ownCommit(p.root, p.at.branch), await ownCommit(p.root, 'vigivela/ord_2')], [mine, null]);
  assert.deepEqual(await filesChanged(p.root, p.base, mine), {
    files: ['a.txt', 'bytes.bin', 'crlf.txt', 'run.sh', 'sub/new é.txt'].map((path) => ({ path, executable: path === 'run.sh' })),
    removed: ['gone.txt'],
    other: ['link'],
  });
  for (const path of ['a.txt', 'bytes.bin', 'crlf.txt', 'sub/new é.txt']) assert.deepEqual(await fileIn(p.root, 'app', mine, path), new Uint8Array(readFileSync(join(p.files, path))), path);
  await assert.rejects(fileIn(p.root, 'app', mine, 'gone.txt'), /git could not read gone\.txt/);
});
