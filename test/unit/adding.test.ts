// What adding a project takes from this machine: its folders, the program that could make the requests and what `init`
// says of it, and the checks that passed a trying written down. Every program here is a stand-in of the test's own.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { programAdvice, programFor } from '../../src/cli/where.ts';
import type { ChecksTried, InitOffer, InitResult, ProgramFound, TriedCheck } from '../../src/core/contracts.ts';
import { parseInitParams } from '../../src/core/protocol.ts';
import { lookForProgram, programsFor, type OfferedRemote } from '../../src/engine/programs.ts';
import { branchesHere } from '../../src/engine/repository.ts';
import { beginRemoval } from '../../src/store/removals.ts';
import { foldersIn, saveTried } from '../../src/service/adding.ts';
import { handleInit, requireProject, type ServiceContext } from '../../src/service/handlers.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { latestCheckSet } from '../../src/store/checks.ts';
import { listSourceSets } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { gitAt } from '../helpers/remote.ts';
import { seedProject } from '../helpers/waiting-orders.ts';

const PATH = process.env.PATH;
afterEach(async () => {
  process.env.PATH = PATH;
  await cleanup();
});

async function database(): Promise<{ db: Database; ctx: ServiceContext }> {
  const db = openDatabase(join(await makeTempDir('vgv-adding-db-'), 'vigivela.db'));
  return { db, ctx: { db, now: () => '2026-01-01T00:00:00.000Z', engine: {} } as unknown as ServiceContext };
}

function repository(dir: string, remote: string | null): void {
  mkdirSync(dir, { recursive: true });
  gitAt(dir, 'init', '-q', '-b', 'main');
  if (remote !== null) gitAt(dir, 'remote', 'add', 'origin', remote);
}

test('the folders of a folder: by name, no files or hidden ones, links where they lead, the repository and its place, and what is registered', async () => {
  const base = await makeTempDir('vgv-folders-');
  const top = join(base, 'top');
  for (const name of ['item10', 'item2', '.hidden', 'plain']) mkdirSync(join(top, name), { recursive: true });
  writeFileSync(join(top, 'a-file'), 'x');
  repository(join(top, 'Hub'), 'git@github.com:owner/app.git');
  repository(join(top, 'lab'), 'https://gitlab.company.example/owner/app.git');
  repository(join(top, 'bucket'), 'https://bitbucket.org/owner/app.git');
  repository(join(top, 'own'), 'https://git.company.example/owner/app.git');
  repository(join(top, 'alone'), null);
  gitAt(join(top, 'Hub'), 'config', 'user.name', 'Owner');
  gitAt(join(top, 'Hub'), 'config', 'user.email', 'one@example.com');
  gitAt(join(top, 'Hub'), 'commit', '-q', '--allow-empty', '-m', 'first');
  gitAt(join(top, 'Hub'), 'worktree', 'add', '-q', '-b', 'side', join(top, 'tree'));
  repository(join(base, 'elsewhere'), null);
  symlinkSync(join(base, 'elsewhere'), join(top, 'link'));
  symlinkSync(join(top, 'a-file'), join(top, 'to-a-file'));
  symlinkSync(join(base, 'gone'), join(top, 'to-nothing'));
  const { db, ctx } = await database();
  const projectId = seedProject(db, join(top, 'plain'), 'claude-code', 'subscription:max');

  const list = await foldersIn(ctx, top);
  assert.deepEqual(list.folders.map((f) => f.name), ['alone', 'bucket', 'Hub', 'item2', 'item10', 'lab', 'link', 'own', 'plain', 'tree']);
  const of = (name: string) => list.folders.find((f) => f.name === name);
  assert.deepEqual(of('Hub')?.git, { host: 'github.com', service: 'github' });
  assert.deepEqual(of('tree')?.git, of('Hub')?.git);
  assert.deepEqual(of('lab')?.git, { host: 'gitlab.company.example', service: 'gitlab' });
  assert.deepEqual(of('bucket')?.git, { host: 'bitbucket.org', service: null });
  assert.deepEqual(of('own')?.git, { host: 'git.company.example', service: null });
  assert.deepEqual(of('alone')?.git, { host: null, service: null });
  assert.equal(of('item2')?.git, null);
  assert.equal(of('link')?.path, join(base, 'elsewhere'));
  assert.equal(of('plain')?.projectId, projectId);
  assert.equal(of('item2')?.projectId, null);
  assert.equal(list.parent, base);
  assert.equal(list.more, false);
  assert.equal((await foldersIn(ctx, join(top, 'plain'))).self.projectId, projectId);
  assert.equal((await foldersIn(ctx, '/')).parent, null);
  await assert.rejects(foldersIn(ctx, join(top, 'a-file')), /is a file, not a folder/);
  await assert.rejects(foldersIn(ctx, join(top, 'gone')), /There is no folder at/);
  db.close();
});

test.skipIf(process.getuid?.() === 0)('a folder the account may not read is listed as closed, and more than 500 are said to be more', async () => {
  const top = await makeTempDir('vgv-many-');
  for (let i = 0; i < 501; i++) mkdirSync(join(top, `f${i}`));
  chmodSync(join(top, 'f0'), 0);
  const { db, ctx } = await database();
  const list = await foldersIn(ctx, top);
  chmodSync(join(top, 'f0'), 0o700);
  assert.equal(list.folders.length, 500);
  assert.equal(list.more, true);
  assert.equal(list.folders[0]?.closed, true);
  assert.deepEqual((await foldersIn(ctx, join(top, 'f1'))).folders, []);
  db.close();
});

// A `gh` or `glab` that is logged in or not, and answers, fails or hangs when asked for requests.
function standIn(dir: string, name: 'gh' | 'glab', login: 'in' | 'out' | 'broken', list: string): void {
  const status = { in: 'exit 0', out: `echo 'You are not logged into any hosts. To log in, run: ${name} auth login' >&2; exit 1`, broken: "echo 'error connecting: tok@host.example' >&2; exit 1" }[login];
  const config = `case "$3" in host) echo ${name}.example;; *) ${login === 'in' ? 'echo made-up-token' : login === 'out' ? ':' : status};; esac; exit 0`;
  writeFileSync(join(dir, name), `#!/bin/sh\necho "$@" >> '${join(dir, `${name}.calls`)}'\nif [ "$1" = auth ]; then ${status}; fi\nif [ "$1" = config ]; then ${config}; fi\n${list}\n`);
  chmodSync(join(dir, name), 0o755);
}

const remote = (service: OfferedRemote['service'], host = 'github.com'): OfferedRemote => ({ name: 'origin', host, path: 'owner/app', web: `https://${host}`, service });

test('the branches a main line is chosen from: the last one worked on first, without those of orders', async () => {
  const top = await makeTempDir('vgv-branches-');
  assert.deepEqual(await branchesHere(top), []);
  repository(top, null);
  const tree = gitAt(top, 'hash-object', '-t', 'tree', '-w', '/dev/null');
  for (const [day, branch] of ['main', 'feature/basket', 'vigivela/ord_1', 'develop'].entries()) {
    const by = `Owner <one@example.com> ${1_767_000_000 + [3, 1, 4, 2][day]! * 86_400} +0000`;
    writeFileSync(join(top, 'commit'), `tree ${tree}\nauthor ${by}\ncommitter ${by}\n\n${branch}\n`);
    gitAt(top, 'update-ref', `refs/heads/${branch}`, gitAt(top, 'hash-object', '-t', 'commit', '-w', 'commit'));
  }
  assert.deepEqual(await branchesHere(top), ['main', 'develop', 'feature/basket']);
});

test('the program that fits a remote: ready, not logged in, missing, or in trouble, and never more than the time given', async () => {
  const bin = await makeTempDir('vgv-bin-');
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  const github = { ...remote('github'), service: 'github' as const };
  const look = (limitMs?: number) => lookForProgram('gh', bin, github, limitMs);
  process.env.PATH = bin;
  assert.deepEqual(await look(), { state: 'missing', detail: null });
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  standIn(bin, 'gh', 'in', "echo '[]'");
  assert.deepEqual(await look(), { state: 'ready', detail: null });
  assert.match(readFileSync(join(bin, 'gh.calls'), 'utf8'), /^auth status --hostname=github\.com\npr list /m);
  standIn(bin, 'gh', 'out', "echo '[]'");
  assert.deepEqual(await look(), { state: 'login', detail: null });
  standIn(bin, 'gh', 'in', "echo 'no access to this repository' >&2; exit 1");
  assert.deepEqual(await look(), { state: 'trouble', detail: 'gh: no access to this repository' });
  // Said by gh 2.83.2 where it knows the account and gets no token of it, as from a Mac's keychain that is shut.
  const shut = (place: string) => writeFileSync(join(bin, 'gh'), `#!/bin/sh\nprintf '%s\\n' github.com '  X Failed to log in to github.com account someone (${place})' '  - The token in ${place} is invalid.' '  - To re-authenticate, run: gh auth login -h github.com' >&2\nexit 1\n`);
  shut('default');
  const unread = await look();
  assert.deepEqual([unread.state, unread.unreadable], ['trouble', true]);
  assert.match(unread.detail ?? '', /vigivela service stop/);
  shut('/made-up/hosts.yml');
  assert.deepEqual(await look(), { state: 'login', detail: null });
  standIn(bin, 'gh', 'broken', '');
  assert.deepEqual(await look(), { state: 'trouble', detail: 'gh: error connecting: <address>' });
  writeFileSync(join(bin, 'gh'), '#!/bin/sh\nexec sleep 30\n');
  assert.deepEqual(await look(200), { state: 'trouble', detail: 'gh: it did not end within 0.2 s' });
});

test('glab is asked for a token of its settings, never for its state at the service', async () => {
  const bin = await makeTempDir('vgv-bin-');
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  const gitlab = { ...remote('gitlab', 'gitlab.com'), service: 'gitlab' as const };
  standIn(bin, 'glab', 'out', "echo '[]'");
  assert.deepEqual(await lookForProgram('glab', bin, gitlab), { state: 'login', detail: null });
  assert.deepEqual(await lookForProgram('glab', bin, null), { state: 'login', detail: null });
  standIn(bin, 'glab', 'in', "echo '[]'");
  assert.deepEqual(await lookForProgram('glab', bin, gitlab), { state: 'ready', detail: null });
  standIn(bin, 'glab', 'in', "echo 'GET projects: 401 Unauthorized' >&2; exit 1");
  assert.deepEqual(await lookForProgram('glab', bin, gitlab), { state: 'login', detail: null });
  const calls = readFileSync(join(bin, 'glab.calls'), 'utf8');
  assert.match(calls, /^config get token --host=gitlab\.com$/m);
  assert.doesNotMatch(calls, /^auth /m);
});

test('a remote gets the program of its service, an unnamed host either, and without one both are only asked for their login', async () => {
  const bin = await makeTempDir('vgv-bin-');
  process.env.PATH = `${bin}:/usr/bin:/bin`;
  standIn(bin, 'gh', 'in', "echo '[]'");
  standIn(bin, 'glab', 'out', "echo '[]'");
  const told = async (...remotes: OfferedRemote[]) => (await programsFor(bin, remotes)).map((p) => [p.name, p.remote, p.state, p.login]);
  assert.deepEqual(await told(remote('github')), [['gh', 'origin', 'ready', 'gh auth login']]);
  assert.deepEqual(await told(remote(null, 'git.company.example')), [['gh', 'origin', 'ready', 'gh auth login --hostname git.company.example'], ['glab', 'origin', 'login', 'glab auth login --hostname git.company.example']]);
  const neither = [['gh', null, 'ready', 'gh auth login'], ['glab', null, 'login', 'glab auth login']];
  assert.deepEqual(await told(), neither);
  assert.deepEqual(await told(remote(null, 'bitbucket.org'), { name: 'near', host: null, path: null, web: null, service: 'other' }), neither);
});

test('`init` asks for a program where nothing was chosen for that remote, and says of one that is not ready what it adds and how to get it', () => {
  const found: ProgramFound = { name: 'gh', remote: 'origin', state: 'login', detail: null, login: 'gh auth login', install: 'https://example.invalid/gh' };
  const offer: InitOffer = { repository: { status: 'none' }, remotes: [], delivery: null, page: null, pageFound: null, programs: [found] };
  assert.equal(programFor(offer, 'origin', 'github'), found);
  assert.equal(programFor(offer, 'origin', 'gitlab'), null);
  assert.equal(programFor(offer, 'origin', 'other'), null);
  const chosen = { way: 'request' as const, mainLine: 'main', remote: { name: 'origin', host: 'github.com', path: 'owner/app', web: 'https://github.com', service: 'github' as const }, with: 'git' as const, credential: null };
  assert.equal(programFor({ ...offer, delivery: chosen }, 'origin', 'github'), null);
  assert.match(programAdvice(found).join('\n'), /opens each pull request itself[\s\S]*works without[\s\S]*gh auth login/);
  assert.match(programAdvice({ ...found, state: 'missing' }).join('\n'), /https:\/\/example\.invalid\/gh/);
  assert.match(programAdvice({ ...found, name: 'glab', state: 'trouble', detail: 'glab: no access' }).join('\n'), /git alone opens them by the push[\s\S]*glab: no access/);
});

const tried = (name: string, passed: boolean): TriedCheck => ({ name, kind: 'test', run: ['bun', 'run', name], from: ['package.json'], turn: 1, passed, writes: false, seconds: 1, tests: null, failed: passed ? null : { why: 'project', say: 'it ended with 1', tail: [] } });

test('the checks that passed a trying are written to the file and accepted, only while the file is the accepted one', async () => {
  const root = await makeTempDir('vgv-save-');
  const { db, ctx } = await database();
  const projectId = seedProject(db, root, 'claude-code', 'subscription:max') as ChecksTried['projectId'];
  const project = requireProject(db, { projectId });
  const file = join(root, '.vigivela/checks.json');

  assert.deepEqual(saveTried(ctx, project, { tryId: 'try_1', results: [tried('a', true), tried('b', false)] }, null), ['a']);
  assert.deepEqual(latestCheckSet(db, projectId)?.checks.map((c) => c.name), ['a']);

  writeFileSync(file, readFileSync(file, 'utf8').replace('"a"', '"z"'));
  assert.throws(() => saveTried(ctx, project, { tryId: 'try_2', results: [tried('b', true)] }, null), /was changed while the commands ran/);

  // Nor once the project is being removed: its folder stays as it is.
  writeFileSync(file, readFileSync(file, 'utf8').replace('"z"', '"a"'));
  const before = readFileSync(file, 'utf8');
  beginRemoval(db, projectId, { orders: 0, actor: 'person:me', caller: null }, '2026-12-29T00:00:00.000Z');
  assert.throws(() => saveTried(ctx, project, { tryId: 'try_3', results: [tried('b', true)] }, null), /being removed/);
  assert.equal(readFileSync(file, 'utf8'), before);
  db.close();
});

test('another setting of a project leaves the documents accepted before as they are, and one that was found since is not taken', async () => {
  const root = await makeTempDir('vgv-settings-');
  writeFileSync(join(root, 'AGENTS.md'), 'rules\n');
  const { db, ctx } = await database();
  const init = (more: Record<string, unknown>) => handleInit(ctx, parseInitParams({ cwd: root, path: '.', mode: 'accept', ...more })) as InitResult;
  assert.throws(() => init({ keepSources: true }), /is no project yet/);
  const first = init({});
  writeFileSync(join(root, 'CLAUDE.md'), 'more rules\n');
  const kept = init({ keepSources: true, page: 'bun run dev' });
  assert.deepEqual([kept.projectId, kept.page, kept.contextSources, kept.leftOut], [first.projectId, 'bun run dev', first.contextSources, undefined]);
  assert.equal(listSourceSets(db, first.projectId).length, 1);
  assert.deepEqual(init({}).contextSources.map((s) => s.path), ['AGENTS.md', 'CLAUDE.md']);
  for (const wrong of [{ keepSources: 'yes' }, { keepSources: true, add: ['x'] }, { keepSources: true, mode: 'preview' }]) assert.throws(() => init(wrong), /"keepSources"/);
  db.close();
});
