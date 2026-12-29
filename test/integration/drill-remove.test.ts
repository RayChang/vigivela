// Drill "A project is removed". Its owner agrees to it in a terminal: what runs for it is stopped, every order and record of
// it is gone from the machine, and nothing in the project's own folder has changed but that git knows no worktree of it any more.
// That every table is thought of is in test/unit/removals.test.ts.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { InitResult, ProjectList, RemovalView } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { canTalk, cleanup, makeProject, openTerminal, queryDb, runCli, startService, waitFor, type Sandbox } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, setup, submit, until, writeFiles } from '../helpers/orders.ts';
import { DEVELOPER_TOOLS } from '../helpers/wall.ts';

afterEach(cleanup);

const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();

// Every file of the state directory that holds one of the words, or is named with it. The service's log is not searched.
function holding(dir: string, words: readonly string[]): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    const named = words.filter((word) => name.includes(word)).map((word) => `${path} is named with ${word}`);
    const stat = lstatSync(path);
    if (stat.isDirectory()) return [...named, ...holding(path, words)];
    if (!stat.isFile() || name.startsWith('service.log')) return named;
    const bytes = readFileSync(path);
    return [...named, ...words.filter((word) => bytes.includes(word)).map((word) => `${path} holds ${word}`)];
  });
}

const roots = async (sb: Sandbox): Promise<string[]> => (await runCli(sb, sb.base, ['projects', '--json'])).json<ProjectList>().projects.map((p) => p.root);

test.skipIf(!canTalk)('a project goes with its finished order and the one at work, and leaves nothing behind but its own folder', async () => {
  const draft = (path: string, more: string[], criterion: Record<string, unknown>): Record<string, unknown> => ({ respond: 'proposal', proposal: proposal({ goal: `Write the quokka into ${path}`, deliverables: [path, ...more].map((p) => ({ path: p, description: p })), criteria: [criterion] }) });
  const d = await setup(
    {
      name: 'scripted',
      version: '1',
      capabilities: ['workspace.write'],
      writes: 'work_copy',
      scenarios: [
        { match: 'first', intake: [draft('app.txt', ['local.cfg'], { id: 'A', expected: 'it is there', check: { kind: 'tool', tool: 'file_exists', path: 'app.txt' } })], execute: [{ respond: 'artifacts', edits: [{ path: 'app.txt', content: 'quokka\n' }, { path: 'local.cfg', content: 'quokka\n' }] }] },
        { match: 'second', intake: [draft('more.txt', [], { id: 'A', expected: 'it ends', check: { kind: 'command', name: 'slow' } })], execute: [{ respond: 'artifacts', edits: [{ path: 'more.txt', content: 'quokka\n' }] }] },
      ],
    },
    {},
    'crimson-fox',
    DEVELOPER_TOOLS,
  );
  const { sb, project } = d;
  await writeFiles(project, { '.gitignore': 'local.cfg\n.vigivela/secrets/\n', 'app.txt': 'one\n', '.vigivela/checks.json': checksFile([{ name: 'slow', expected: 'it ends', run: ['sleep', '60'], timeoutSeconds: 70 }]) });
  git(project, 'init', '--quiet', '--initial-branch=main');
  git(project, 'config', 'user.name', 'Owner');
  git(project, 'config', 'user.email', 'owner@example.com');
  git(project, 'add', '--all');
  git(project, 'commit', '--quiet', '-m', 'first');
  assert.equal((await runCli(sb, project, ['init', '--accept-discovered', '--deliver', 'branch', '--json'])).code, 0);
  await acceptChecks(d);
  const other = await makeProject(sb, 'walnut');
  assert.equal((await runCli(sb, other, ['init', '--accept-discovered', '--json'])).code, 0);

  // One order is closed, with a file that git ignores kept beside its branch; the check of the other one runs.
  const first = await submit(d, 'first quokka');
  await decideOk(d, 'approve', first, (await until(d, first, 'the proposal', pendingKind('approve_revision'))).stateVersion);
  await decideOk(d, 'take', first, (await until(d, first, 'the result', pendingKind('take_in'))).stateVersion);
  await until(d, first, 'its end', inState('closed'));
  const second = await submit(d, 'second quokka');
  await decideOk(d, 'approve', second, (await until(d, second, 'the proposal', pendingKind('approve_revision'))).stateVersion);
  const running = await waitFor('the check to run', () => Promise.resolve(Number(/started slow as process (\d+)/.exec(d.service.log())?.[1]) || undefined));
  const main = git(project, 'rev-parse', 'main');

  const { projectId, orders, unfinished, onlyHere, keys } = (await runCli(sb, project, ['project', 'remove', '--json'])).json<RemovalView>();
  assert.deepEqual([orders, unfinished, onlyHere], [2, 1, { orders: 1, directory: join(sb.stateDir, 'orders') }]);
  assert.equal(keys, join(project, '.vigivela', 'secrets'));
  // The folder of keys is emptied, so that not even its path is kept; what becomes of one with keys comes below.
  rmSync(join(project, '.vigivela', 'secrets', 'keys.env'));

  assert.notDeepEqual(holding(sb.stateDir, ['quokka']), []);

  // Nothing happens without the owner, nor at another name.
  const unasked = await runCli(sb, project, ['project', 'remove']);
  assert.equal(unasked.code, EXIT.usage);
  assert.match(unasked.stdout, /Deleted for good, and nothing can bring it back: 2 orders, 1 of them not finished/);
  const wrong = openTerminal(sb, project, ['project', 'remove']);
  await wrong.waitFor('press Enter to leave it: ');
  wrong.send('walnut\n');
  await wrong.waitFor('Nothing was removed.');
  assert.equal((await wrong.end()).code, EXIT.failure);
  assert.equal((await roots(sb)).length, 2);

  const t = openTerminal(sb, sb.base, ['project', 'remove', project]);
  await t.waitFor("Type the project's name (crimson-fox)");
  t.send('crimson-fox\n');
  await t.waitFor('Removed: the project and 2 orders.');
  assert.equal((await t.end()).code, 0);

  assert.throws(() => process.kill(running, 0), 'the check that ran has ended');
  assert.deepEqual(await roots(sb), [other]);
  // The one line that stays says who and how many, and neither what nor where.
  assert.deepEqual(queryDb(sb, "SELECT project_id, order_id, outcome, payload FROM journal WHERE kind = 'project.remove' AND outcome = 'done'"), [{ project_id: null, order_id: null, outcome: 'done', payload: '{"orders":2}' }]);
  assert.deepEqual(holding(sb.stateDir, ['quokka', 'crimson-fox', projectId, first, second]), []);
  // Its own folder is as it was: the branches stay, and git knows of no other worktree.
  assert.equal(git(project, 'rev-parse', 'main'), main);
  assert.equal(git(project, 'worktree', 'list').split('\n').length, 1);
  assert.match(git(project, 'branch', '--list', 'vigivela/*'), new RegExp(second));

  // A service that ended with a removal under way carries it out at its next start. This one has keys, whose place stays known.
  await writeFiles(other, { '.vigivela/secrets/keys.env': 'KEY=1\n' });
  await d.service.stop();
  const db = new Database(sb.dbPath);
  db.run("INSERT INTO removals (project_id, begun_at, orders, actor) SELECT project_id, 'then', 0, 'person:ada' FROM projects");
  db.close();
  await startService(sb);
  assert.deepEqual(await roots(sb), []);
  await waitFor('the removal to be over', () => Promise.resolve(queryDb(sb, 'SELECT 1 FROM removals').length === 0 ? true : undefined));
  assert.deepEqual(queryDb(sb, 'SELECT root FROM hidden_keys'), [{ root: other }]);
  assert.deepEqual(queryDb(sb, "SELECT actor FROM journal WHERE kind = 'project.remove' AND outcome = 'done' ORDER BY rowid DESC LIMIT 1"), [{ actor: 'person:ada' }]);
  // Registered again, it is a new project, and its keys are hidden as every project's are.
  assert.equal((await runCli(sb, other, ['init', '--accept-discovered', '--json'])).json<InitResult>().created, true);
  assert.deepEqual(queryDb(sb, 'SELECT root FROM hidden_keys'), []);
});
