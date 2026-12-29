// A git repository made at `vigivela init` for a project that has none (src/engine/new-repository.ts), the command that
// starts a page (src/project/page.ts), and what init proposes for where results go (src/cli/where.ts).
import { afterAll, afterEach, beforeEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { whereOptions } from '../../src/cli/where.ts';
import { guessedService } from '../../src/core/hosting.ts';
import type { InitOffer } from '../../src/core/contracts.ts';
import { leaveOut, makeRepository, NotMade, repositoryAt } from '../../src/engine/new-repository.ts';
import { pageCommandsOf } from '../../src/project/page.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

// git of this process knows one owner, whatever machine it runs on.
const before = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
let home = '';
beforeEach(async () => {
  home = await makeTempDir('vgv-home-');
  writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Owner\n\temail = owner@example.com\n[init]\n\tdefaultBranch = trunk\n');
  process.env.HOME = home;
  delete process.env.XDG_CONFIG_HOME;
});
afterAll(() => {
  for (const [name, value] of Object.entries(before)) if (value !== undefined) process.env[name] = value;
});

async function project(files: Record<string, string>): Promise<string> {
  const root = await makeTempDir('vgv-new-');
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}
const SECRET = 'q8Zt4mWb1Xr7Kd2Lp9';

test('a repository is made with everything in its first commit but what can be fetched again and what holds keys', async () => {
  const root = await project({
    'index.html': '<p>hello</p>\n', '.gitignore': 'build/', 'build/out.js': 'x\n', 'node_modules/a/index.js': 'x\n', 'app/node_modules/b.js': 'x\n',
    '.env': `API_TOKEN=${SECRET}\n`, 'app/.env.local': 'A=b\n', '.env.example': 'API_TOKEN=\n', '.vigivela/secrets/keys.env': `K=${SECRET}\n`, 'a name\twith -x': 'x\n',
  });
  assert.deepEqual(await repositoryAt(root), { status: 'none' });
  const made = await makeRepository(root);
  assert.deepEqual(made, { made: 'repository', mainLine: 'main', files: 4, leftOut: ['node_modules/', '.env', '.env.*'] });
  assert.deepEqual(git(root, 'ls-tree', '-r', '-z', '--name-only', 'main').split('\0').filter(Boolean).sort(), ['.env.example', '.gitignore', 'a name\twith -x', 'index.html']);
  assert.equal(git(root, 'status', '--porcelain'), '', 'nothing is left over for the owner to commit');
  assert.equal(git(root, 'log', '--format=%an %s'), 'Owner first commit');
  assert.match(readFileSync(join(root, '.gitignore'), 'utf8'), /^build\/\n# Not in the repository: .*\nnode_modules\/\n\.env\n\.env\.\*\n!\.env\.example\n# The keys Vigivela uses .*\n\/\.vigivela\/secrets\/\n$/);
  assert.deepEqual(await repositoryAt(root), { status: 'ok', mainLine: 'main' });
  assert.equal(await makeRepository(root), null, 'a second time there is nothing to make');
});

test('an empty directory gets one too, and a repository without a commit its first, on the branch it is on', async () => {
  const empty = await project({});
  assert.equal((await makeRepository(empty))?.files, 1);
  const root = await project({ 'a.txt': 'x\n' });
  git(root, 'init', '--quiet', '--initial-branch=master');
  assert.deepEqual(await repositoryAt(root), { status: 'empty' });
  assert.deepEqual(await makeRepository(root), { made: 'first_commit', mainLine: 'master', files: 2, leftOut: [] });
});

test('where a file holds a key, or cannot go into a repository, nothing is made and nothing is changed', async () => {
  const refused = async (files: Record<string, string>, why: RegExp, prepare?: (root: string) => void, ignores = '.gitignore' in files): Promise<string> => {
    const root = await project(files);
    prepare?.(root);
    await assert.rejects(makeRepository(root), (e) => e instanceof NotMade && why.test(e.message) && !e.message.includes(SECRET), String(why));
    assert.equal(existsSync(join(root, '.gitignore')), ignores);
    return root;
  };
  const root = await refused({ '.env': `API_TOKEN=${SECRET}\n`, 'src/a.js': `\nconst t = '${SECRET}';\n` }, /src\/a\.js line 2 holds the value of API_TOKEN in \.env\. Take them out/);
  assert.equal(existsSync(join(root, '.git')), false);
  await refused({ 'inner/a.txt': 'x\n' }, /inner\/: a git repository of its own lies there/, (at) => {
    git(join(at, 'inner'), 'init', '--quiet');
    git(join(at, 'inner'), 'add', '.');
    git(join(at, 'inner'), 'commit', '--quiet', '-m', 'x');
  });
  // A .gitignore that is a link belongs to something else, which is not written to.
  const linked = await refused({ 'node_modules/a.js': 'x\n', 'a.txt': 'x\n' }, /\.gitignore is not a plain file, and what is to be left out is written there/, (at) => {
    writeFileSync(join(home, 'shared-ignore'), 'build/\n');
    symlinkSync(join(home, 'shared-ignore'), join(at, '.gitignore'));
  }, true);
  assert.equal(readFileSync(join(home, 'shared-ignore'), 'utf8'), 'build/\n');
  assert.equal(existsSync(join(linked, '.git')), false);
  // What was there before stays: a repository of the owner's, and what they had staged in it.
  const own = await refused({ 'key.pem': '-----BEGIN PRIVATE KEY-----\n' }, /key\.pem line 1 holds what looks like a private key/, (at) => {
    git(at, 'init', '--quiet');
    git(at, 'add', 'key.pem');
  });
  assert.equal(git(own, 'diff', '--cached', '--name-only'), 'key.pem');
  assert.deepEqual(await repositoryAt(home), { status: 'unusable', reason: `${home} is not in a git repository, and one that holds all of it is not made.` });
});

test('what is left out is told by the names of its parts', () => {
  assert.deepEqual(leaveOut(['a/.DS_Store', 'venv/x', 'src/venv.ts', '.environment', '.env.sample']), { lines: ['.DS_Store', 'venv/'], stay: ['src/venv.ts', '.environment', '.env.sample'], keys: [] });
  assert.deepEqual(leaveOut(['.vigivela/secrets/keys.env', '.vigivela/policy.json']), { lines: [], stay: ['.vigivela/policy.json'], keys: ['.vigivela/secrets/keys.env'] });
});

test('the command that starts a page is read from package.json and the file of the package manager', async () => {
  const at = async (scripts: unknown, lock?: string): Promise<string | null> => pageCommandsOf(await project({ 'package.json': JSON.stringify({ scripts }), ...(lock ? { [lock]: '' } : {}) })).proposed;
  assert.equal(await at({ start: 'x', dev: 'y' }, 'bun.lock'), 'bun run dev');
  assert.equal(await at({ start: 'x' }, 'pnpm-lock.yaml'), 'pnpm run start');
  assert.equal(await at({ preview: 'x' }), 'npm run preview');
  assert.equal(await at({ test: 'x', dev: 1 }), null);
  assert.deepEqual(pageCommandsOf(await project({ 'package.json': '{' })), { proposed: null, found: [] });
});

test('the page of a project with several packages is found in them: the one that serves a page is proposed, and all are named', async () => {
  const of = (scripts: object, more: object = {}): string => JSON.stringify({ scripts, ...more });
  const apps = { 'apps/api/package.json': of({ dev: 'x' }), 'apps/web/package.json': of({ build: 'x', dev: 'vite --port 3000' }), 'packages/kit/package.json': of({ dev: 'next build --watch' }), 'packages/ui/package.json': of({ start: 'tsc -w' }, { devDependencies: { 'react-dom': '1', vite: '1' } }), 'tools/own/package.json': of({ dev: 'vite build --watch' }) };
  const found = async (files: Record<string, string>) => pageCommandsOf(await project(files));

  assert.deepEqual(await found({ ...apps, 'package.json': of({ test: 'x' }, { workspaces: ['apps/*', './packages/*/'] }), 'bun.lock': '' }), {
    proposed: 'cd apps/web && bun run dev',
    found: ['cd apps/web && bun run dev', 'cd apps/api && bun run dev', 'cd packages/kit && bun run dev', 'cd packages/ui && bun run start'],
  });
  assert.deepEqual((await found({ ...apps, 'package.json': of({}, { workspaces: { packages: ['/apps/**', '!**/web/**'] } }) })), { proposed: null, found: ['cd apps/api && npm run dev'] });
  assert.deepEqual((await found({ ...apps, 'package.json': of({}), 'pnpm-workspace.yaml': 'packages:\n  - "tools/**"\n', 'pnpm-lock.yaml': '' })).found, ['cd tools/own && pnpm run dev']);
  // The project's own command goes first, as it may start them all.
  assert.deepEqual(await found({ ...apps, 'package.json': of({ dev: 'x' }, { workspaces: ['apps/*'] }) }), { proposed: 'npm run dev', found: ['npm run dev', 'cd apps/web && npm run dev', 'cd apps/api && npm run dev'] });
  // It names no packages: those near its root. Two that serve a page, and nothing that tells them apart: none is proposed.
  const near = { '-P/package.json': of({ dev: 'next dev' }), 'my apps/web/package.json': of({ dev: 'bunx astro dev' }), 'my apps/web/yarn.lock': '' };
  const passed = Object.fromEntries(['node_modules/a', '.hidden', 'dist', 'one/two/three', 'a\u001b[2Jb'].map((dir) => [`${dir}/package.json`, of({ dev: 'vite' })]));
  assert.deepEqual(await found({ ...near, ...passed }), { proposed: null, found: ['cd ./-P && npm run dev', "cd 'my apps/web' && yarn run dev"] });
});

test('init proposes what was chosen before, else the first remote, else this machine', () => {
  const offer = (over: Partial<InitOffer>): InitOffer => ({ repository: { status: 'ok', mainLine: 'main' }, remotes: [], delivery: null, page: null, pageFound: null, ...over });
  const hub = { name: 'origin', host: 'github.com', path: 'owner/app', service: 'github' as const };
  const own = { name: 'work', host: 'git.example.com', path: 'team/app', service: null };
  const proposed = (o: InitOffer): unknown => {
    const { options, proposed: at } = whereOptions(o, 'main');
    return options[at]?.answers;
  };
  assert.deepEqual(proposed(offer({})), { deliver: 'branch', remote: null, service: null });
  assert.deepEqual(proposed(offer({ remotes: [hub, own] })), { deliver: 'request', remote: 'origin', service: 'github' });
  assert.match(whereOptions(offer({ remotes: [hub] }), 'main').options[0]?.text ?? '', /^GitHub, owner\/app: each order becomes a pull request into main/);
  assert.equal(whereOptions(offer({ remotes: [own] }), 'main').options[0]?.unknown, 'git.example.com');
  assert.deepEqual(proposed(offer({ remotes: [hub], delivery: { way: 'directory' } })), { deliver: 'directory', remote: null, service: null });
  const chosen = { way: 'request' as const, mainLine: 'main', remote: { ...own, web: null, service: 'gitlab' as const }, with: 'git' as const, credential: null };
  assert.deepEqual(proposed(offer({ remotes: [hub, own], delivery: chosen })), { deliver: 'request', remote: 'work', service: 'gitlab' }, 'the service is not asked for again');
  assert.deepEqual(['gitlab.example.com', 'github.example.com', 'ghe.example.com', 'git.example.com'].map(guessedService), ['gitlab', 'github', 'github', 'other']);
});
