// Drill "An order on a branch of its own". The owner chose to have results
// delivered on branches: an order works in a git worktree made from their main
// line, its accepted result is committed there, and nothing of theirs changes
// until they take it in. Whatever ends the order, and wherever the service is
// stopped on the way, their own files stay as they left them and no work is lost.
// What git does step by step is in test/unit/repository.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ErrorRecord, InitResult, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { DRAFTS_DIR, OWNER_PLACES, SKILL_FILE } from '../../src/project/skill.ts';
import { canTalk, cleanup, makeTempDir, openTerminal, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { DEVELOPER_TOOLS } from '../helpers/wall.ts';

afterEach(cleanup);

const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const read = (dir: string, path: string): string => readFileSync(join(dir, path), 'utf8');
const branches = (d: Drill): string[] => git(d.project, 'for-each-ref', '--format=%(refname:short)', 'refs/heads/vigivela').split('\n').filter((b) => b !== '');
const treeOf = (d: Drill, orderId: string): string => join(d.sb.stateDir, 'orders', orderId, 'tree');

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const drafted = (path: string, criteria: unknown[], goal = `Change ${path}`, more: string[] = []): Record<string, unknown> => ({
  respond: 'proposal',
  proposal: proposal({ goal, deliverables: [path, ...more].map((p) => ({ path: p, description: p })), criteria }),
});
const LONG_GOAL = 'The second line of app.txt stands there in capital letters, and every other line of it reads as it did before';
const titled = (title: string, draft: Record<string, unknown>): Record<string, unknown> => ({ ...draft, proposal: { ...(draft.proposal as Record<string, unknown>), title } });
const edits = (...list: unknown[]): Record<string, unknown> => ({ respond: 'artifacts', edits: list });
const agent = (scenarios: unknown[], record?: string): Record<string, unknown> => ({ ...(record ? { record } : {}), name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });

// What the worker was given at each call.
const asked = (record: string, purpose: string): ExecutorRequest[] =>
  readFileSync(record, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { purpose: string; request: ExecutorRequest }).filter((r) => r.purpose === purpose).map((r) => r.request);

const FILES = { 'app.txt': 'one\ntwo\nthree\n', 'old.txt': 'old\n', 'notes.txt': 'notes\n', '.gitignore': 'node_modules/\nlocal.cfg\n.vigivela/secrets/\n' };

// A project under git, its files committed, whose results go to branches.
async function onBranches(scenarios: unknown[], more: Record<string, string> = {}, prefix = '', record?: string): Promise<Drill> {
  const d = await setup(agent(scenarios, record), {}, prefix === '' ? 'project' : `repo/${prefix}`, DEVELOPER_TOOLS);
  const top = prefix === '' ? d.project : join(d.sb.base, 'repo');
  git(top, 'init', '--quiet', '--initial-branch=main');
  git(top, 'config', 'user.name', 'Owner');
  git(top, 'config', 'user.email', 'owner@example.com');
  await writeFiles(d.project, { ...FILES, ...more });
  git(top, 'add', '--all');
  git(top, 'commit', '--quiet', '-m', 'first');
  const init = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'branch', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  assert.deepEqual(init.json<InitResult>().delivery, { way: 'branch', mainLine: 'main' });
  return d;
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const gone = (d: Drill, orderId: string): Promise<unknown> => until(d, orderId, 'the directory of the order to be removed', (s) => s.place?.directory === null && !existsSync(treeOf(d, orderId)));

// The owner looks at the result that waits: what is not confirmed first, then its page, which ends with all it started.
async function opened(d: Drill, orderId: string): Promise<void> {
  const open = (): ReturnType<typeof runCli> => runCli(d.sb, d.project, ['open', orderId]);
  const unknown = await open();
  assert.equal(unknown.code, EXIT.failure);
  assert.match(unknown.stdout, /^Order \S+: Shout the second line\n\nWhat this does\n[\s\S]*\n\nNot confirmed\n[\s\S]*\nNobody said which command starts the page of this project\. Say it once, and open the order again: vigivela init --page "<command>"\nIts files are in \S+\n$/);
  // The page is what the order made, not what the owner has.
  const page = `echo $$ > ${join(d.sb.base, 'page.pid')}; sed -n 2p app.txt; echo "Local: http://localhost:4173/"; sleep 60 & sleep 60`;
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--page', page, '--json'])).code, 0);
  const outside = await open();
  assert.equal(outside.code, EXIT.failure);
  assert.ok(outside.stdout.endsWith(`Nothing was started: that needs a terminal, where Ctrl+C ends it.\nTo start its page: cd ${treeOf(d, orderId)} && ${page}\n`), outside.stdout);
  if (!canTalk) return;
  const t = openTerminal(d.sb, d.project, ['open', orderId]);
  await t.waitFor(/What the order made now runs as your own programs do, outside the wall\. Ctrl\+C ends it\.\s+TWO\s/);
  await t.waitFor(`The page of order ${orderId}: http://localhost:4173/`);
  const pid = Number(read(d.sb.base, 'page.pid'));
  t.send('\x03');
  await t.waitFor(/The page was stopped\.\s+Next: Look at the result if you like/);
  assert.equal((await t.end()).code, 0);
  await waitFor('all of the page to be gone', () => {
    try {
      process.kill(-pid, 0);
      return Promise.resolve(undefined);
    } catch {
      return Promise.resolve(true);
    }
  });
}

test('the owner goes on in their own files; the accepted result waits on a branch and comes in when they take it', async () => {
  // The check runs what git ignores (an installed package) and asks git about the tree: both are there as in the project itself.
  const check = { name: 'works', expected: 'the app runs', run: ['sh', '-c', 'cat node_modules/dep/index.js && git ls-files && git log -1 --format=%s && test ! -e draft.txt'], timeoutSeconds: 20 };
  const slow = { name: 'slow', expected: 'it ends', run: ['sleep', '60'], timeoutSeconds: 70 };
  // One that writes runs in a copy of its own, where git answers too.
  const makes = { name: 'makes', expected: 'it generates', run: ['sh', '-c', 'echo made > made.txt && git status --short'], writes: true };
  const requests = join(await makeTempDir('vigivela-asked-'), 'requests.jsonl');
  const d = await onBranches(
    [
      {
        match: 'two',
        // Its goal is longer than a line of a commit takes; the draft has a title for that.
        intake: [titled('Shout the second line', drafted('app.txt', [contains('A', 'app.txt', 'TWO'), { id: 'B', expected: 'it works', check: { kind: 'command', name: 'works' } }, { id: 'C', expected: 'it is loud', check: { kind: 'human', instructions: 'Read it.' } }], LONG_GOAL, ['src', 'old.txt', 'local.cfg']))],
        execute: [{ ...edits({ path: 'app.txt', content: 'one\nTWO\nthree\n' }, { path: 'src/new.txt', content: 'new\n' }, { path: 'old.txt', remove: true }, { path: 'local.cfg', content: 'x\n' }), checks: ['works', 'makes', 'other'], checksDetached: ['slow'] }],
      },
    ],
    { 'node_modules/dep/index.js': 'installed\n', '.vigivela/checks.json': checksFile([check, slow, makes]) },
    '',
    requests,
  );
  await acceptChecks(d);
  // What the owner has in the works.
  await writeFiles(d.project, { 'notes.txt': 'notes, changed and not committed\n', 'draft.txt': 'draft\n' });
  const before = git(d.project, 'rev-parse', 'main');

  const placed = await runCli(d.sb, d.project, ['submit', 'Make the second line two louder']);
  assert.equal(placed.code, 0, placed.stderr);
  assert.match(placed.stdout, /works on the branch vigivela\/ord_\S+, from main/);
  assert.match(placed.stdout, /not in it, because you have not committed them: .*draft\.txt/);
  assert.match(placed.stdout, /notes\.txt/);
  const orderId = /Order (\S+) saved/.exec(placed.stdout)?.[1] ?? '';
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  // What the owner has to judge can be opened first.
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.match(judging.nextAction.description, new RegExp(`To try the result first: vigivela open ${orderId}\\.$`));
  assert.match((await runCli(d.sb, d.project, ['open', orderId])).stdout, new RegExp(`\nIts files are in ${treeOf(d, orderId)}\n$`));
  await decideOk(d, 'approve', orderId, judging.stateVersion);
  const waiting = await until(d, orderId, 'the result to be taken in', pendingKind('take_in'));

  // Nothing of the owner's changed, and the result is on the branch: what the order wrote, and nothing that git ignores.
  assert.equal(read(d.project, 'app.txt'), FILES['app.txt']);
  assert.equal(git(d.project, 'rev-parse', 'main'), before);
  const branch = `vigivela/${orderId}`;
  assert.deepEqual(waiting.place, { branch, mainLine: 'main', directory: treeOf(d, orderId), commit: git(d.project, 'rev-parse', branch), ignored: ['local.cfg'], ignoredIn: null, branchKept: null, request: null });
  assert.equal(git(d.project, 'diff', '--name-status', 'main', branch), 'M\tapp.txt\nD\told.txt\nA\tsrc/new.txt');
  assert.equal(git(d.project, 'log', '-1', '--format=%s|%an|%(trailers:key=Vigivela-Order,valueonly,separator=)', branch), `Shout the second line|Owner|${orderId}`);
  assert.equal(git(d.project, 'log', '-1', '--format=%b', branch), `${LONG_GOAL}\n\nVigivela-Order: ${orderId}`);
  assert.match(waiting.waiting?.detail ?? '', /because git ignores them: local\.cfg/);
  assert.match(waiting.nextAction.description, new RegExp(`vigivela take ${orderId} --at ${waiting.stateVersion}`));
  assert.equal(read(treeOf(d, orderId), 'node_modules/dep/index.js'), 'installed\n', 'the owner can start the app in the directory of the order');
  assert.equal(existsSync(join(d.project, '.vigivela/secrets/keys.env')), true);
  assert.equal(existsSync(join(treeOf(d, orderId), '.vigivela/secrets')), false, 'the key file is not copied there');
  const ran = waiting.latestReview?.criteria.find((c) => c.criterionId === 'B')?.evidence?.runs?.[0]?.outputTail ?? '';
  assert.match(ran, /^installed\n/);
  assert.match(ran, /app\.txt\n[\s\S]*first\n$/, 'git answers behind the wall');

  // The worker had the same check run on its work before it answered, with git in reach as at the review. What it had begun
  // and did not wait for ended with its call, and the pointer to the repository was not taken for a change of its own.
  assert.deepEqual(asked(requests, 'execute')[0]?.runnable, { checks: [{ name: 'works', expected: 'the app runs', ofOrder: true }, { name: 'slow', expected: 'it ends', ofOrder: false }, { name: 'makes', expected: 'it generates', ofOrder: false }], withoutGit: false, withoutHidden: false });
  const said = queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.response ?? '';
  const summary = (JSON.parse(said) as { summary: string }).summary;
  assert.match(summary, /check works: exit 0: installed\n[\s\S]*app\.txt\n[\s\S]*first\n/);
  assert.match(summary, /check makes: exit 0: [^|]*\?\? made\.txt/);
  assert.match(summary, /check other: There is no check "other" to run here\. The checks are: works, slow, makes\./);
  const runs = queryDb<{ criterion_id: string; check_name: string; asked_by: string | null; outcome: string | null }>(d.sb, 'SELECT criterion_id, check_name, asked_by, outcome FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId);
  assert.deepEqual(runs.filter((r) => r.check_name === 'works'), [
    { criterion_id: 'B', check_name: 'works', asked_by: 'worker', outcome: 'completed' },
    { criterion_id: 'B', check_name: 'works', asked_by: null, outcome: 'completed' },
  ]);
  // Stopped where it had begun at all.
  assert.deepEqual(runs.filter((r) => r.check_name === 'slow' && (r.asked_by !== 'worker' || r.outcome !== 'stopped')), []);
  assert.deepEqual(waiting.latestReview?.leftOut ?? [], []);

  await opened(d, orderId);

  const taken = await runCli(d.sb, d.project, ['take', orderId, '--at', String(waiting.stateVersion)]);
  assert.equal(taken.code, 0, taken.stderr);
  assert.match(taken.stdout, /is now closed .*\n {2}Every criterion passes, and the owner took the result into main \(commit [0-9a-f]{12}\)\.\n$/);
  assert.equal(read(d.project, 'app.txt'), 'one\nTWO\nthree\n');
  assert.equal(existsSync(join(d.project, 'old.txt')), false);
  assert.equal(git(d.project, 'status', '--porcelain'), 'M notes.txt\n?? draft.txt', "the owner's own work is as they left it");
  await gone(d, orderId);
  assert.deepEqual(branches(d), [], 'the main line holds it, so its branch is not needed');
  const after = (await status(d, orderId)).place;
  assert.deepEqual([after?.branchKept, after?.ignored], [false, ['local.cfg']]);
  assert.equal(read(after?.ignoredIn ?? '', 'local.cfg'), 'x\n', 'what git ignores of the result is kept beside it');
  assert.equal(git(d.project, 'worktree', 'list').split('\n').length, 1);

  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'succeeded');
  assert.equal(r?.closure?.code, 'taken_in');
  assert.deepEqual(r?.delivery, { branch, mainLine: 'main', commit: waiting.place?.commit, takenIn: git(d.project, 'rev-parse', 'main'), merged: false, ignored: ['local.cfg'] });
  assert.deepEqual(r?.interventions.events.map((i) => i.kind), ['approval', 'approval'], 'the order and the judgment; taking a result in is no intervention');
  const late = await runCli(d.sb, d.project, ['open', orderId]);
  assert.deepEqual([late.code, late.stderr], [EXIT.usage, `vigivela: Nothing was opened: order ${orderId} was taken into main. Start the project as you always do.\n`]);
  // Taken in once: said again it is told that the order is closed.
  assert.equal((await decide(d, 'take', orderId, waiting.stateVersion)).code, EXIT.conflict);
});

test('packages that are not the ones of the lock file: said when the order is placed and beside the check that fails; once they are installed the order has them', async () => {
  const lock = JSON.stringify({ lockfileVersion: 1, workspaces: { '': { name: 'app', dependencies: { dep: '^2.0.0' } } }, packages: { dep: ['dep@2.0.0', '', {}, 'sha512-x'] } });
  const installed = (version: string): Record<string, string> => ({ 'node_modules/dep/package.json': JSON.stringify({ name: 'dep', version }) });
  const works = { ...edits({ path: 'app.txt', content: 'one\nTWO\nthree\n' }), checks: ['new'] };
  const drafts = drafted('app.txt', [contains('A', 'app.txt', 'TWO'), { id: 'B', expected: 'it runs', check: { kind: 'command', name: 'new' } }]);
  (drafts.proposal as { budget: unknown }).budget = { maxTokens: null, maxAttempts: 1 };
  const d = await onBranches([{ match: 'line', intake: [drafts], execute: [works, works] }], {
    'bun.lock': lock,
    ...installed('1.0.0'),
    '.vigivela/checks.json': checksFile([{ name: 'new', expected: 'it runs', run: ['grep', '-q', '2.0.0', 'node_modules/dep/package.json'], timeoutSeconds: 20 }]),
  });
  await acceptChecks(d);
  const differs = 'he packages installed in the project are not the ones in bun.lock: dep is 1.0.0 and not 2.0.0';
  assert.ok((await runCli(d.sb, d.project, ['doctor'])).stdout.includes(`T${differs}`));
  const placed = await runCli(d.sb, d.project, ['submit', 'Change the line']);
  assert.ok(placed.stdout.includes(`t${differs}. A check can fail for that alone; install them in the project: bun install`), placed.stdout);
  const orderId = /Order (\S+) saved/.exec(placed.stdout)?.[1] ?? '';
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the proposal', pendingKind('approve_revision'))).stateVersion);
  const stopped = await until(d, orderId, 'the limit', inState('blocked'));
  const note = `It may have failed for this alone: t${differs}. Once they are installed in the project (bun install), the order has them at its next try.`;
  assert.equal(stopped.latestReview?.criteria.find((c) => c.criterionId === 'B')?.evidence?.observed, `new: exit 1. ${note}`);
  const said = (): string[] => queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid", orderId).map((a) => (JSON.parse(a.response) as { summary: string }).summary);
  assert.deepEqual(said(), [`| check new: exit 1: ${note}`]);

  await writeFiles(d.project, installed('2.0.0'));
  await decideOk(d, 'retry', orderId, stopped.stateVersion);
  await until(d, orderId, 'the result', pendingKind('take_in'));
  assert.equal(said()[1]?.trim(), '| check new: exit 0:');
  assert.equal(queryDb(d.sb, "SELECT 1 FROM order_events WHERE order_id = ? AND kind = 'packages_renewed'", orderId).length, 1);
  assert.equal(git(treeOf(d, orderId), 'status', '--porcelain'), '', 'nothing of it is part of the result');
});

test('a result sent back is worked on again on its branch; where it and the main line clash nothing is changed; a cancelled order leaves its branch', async () => {
  const requests = join(await makeTempDir('vigivela-asked-'), 'requests.jsonl');
  const d = await onBranches([
    {
      match: 'line',
      intake: [drafted('app.txt', [contains('A', 'app.txt', 'T')])],
      execute: [{ ...edits({ path: 'app.txt', content: 'one\nTwo\nthree\n' }), checks: ['listed', 'secret'] }, edits({ path: 'app.txt', content: 'one\nTWO\nthree\n' })],
    },
  ], {
    'held/answer.txt': 'the hidden answer\n',
    '.vigivela/checks.json': checksFile([
      { name: 'listed', expected: 'git knows the file', run: ['sh', '-c', 'cat held/answer.txt; git show HEAD:held/answer.txt'], timeoutSeconds: 20 },
      { name: 'secret', expected: 'the answer is right', run: ['cat', 'held/answer.txt'], timeoutSeconds: 20, hidden: ['held'] },
    ]),
  }, '', requests);
  await acceptChecks(d);
  const orderId = await approved(d, 'Change the line');
  const first = await until(d, orderId, 'the result', pendingKind('take_in'));
  await decideOk(d, 'return', orderId, first.stateVersion, 'Louder, please.');
  const again = await until(d, orderId, 'the second result', (s) => s.pendingDecision?.kind === 'take_in' && s.stateVersion > first.stateVersion);
  const branch = `vigivela/${orderId}`;
  assert.equal(git(d.project, 'rev-list', '--count', `main..${branch}`), '2', 'each accepted result is a commit');
  assert.deepEqual(queryDb(d.sb, "SELECT effort FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid", orderId), [{ effort: 'medium' }, { effort: 'high' }], 'sent back at the request for delivery, it is asked for more');
  // A check hides a file that is committed: the worker is not offered that check, and no run of another prints the file, from
  // the project or from its history.
  assert.deepEqual(asked(requests, 'execute')[0]?.runnable, { checks: [{ name: 'listed', expected: 'git knows the file', ofOrder: false }], withoutGit: false, withoutHidden: true });
  const said = queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid", orderId)[0]?.response ?? '';
  assert.match(said, /check listed: exit \d+: .*held\/answer\.txt.*not a git repository/);
  assert.match(said, /check secret: There is no check \\"secret\\" to run here\. The checks are: listed\./);
  assert.doesNotMatch(said, /the hidden answer/);
  assert.equal(git(d.project, 'show', `${branch}:app.txt`), 'one\nTWO\nthree');

  await writeFiles(d.project, { 'app.txt': 'one\nzwei\nthree\n' });
  git(d.project, 'commit', '--quiet', '--all', '-m', 'mine');
  const mine = git(d.project, 'rev-parse', 'main');
  const refused = await decide(d, 'take', orderId, again.stateVersion);
  assert.equal(refused.code, EXIT.conflict);
  const { error } = refused.json<ErrorRecord>();
  assert.equal(error.code, 'not_taken_in');
  assert.match(error.message, /changed the same place in app\.txt\. The simplest way: vigivela cancel ord_\w+ "it clashes with main" --at \d+, and then place the same order again/);
  assert.deepEqual([git(d.project, 'rev-parse', 'main'), read(d.project, 'app.txt'), git(treeOf(d, orderId), 'status', '--porcelain')], [mine, 'one\nzwei\nthree\n', '']);
  const still = await status(d, orderId);
  assert.deepEqual([still.state, still.stateVersion], ['waiting_for_person', again.stateVersion], 'the order goes on waiting');

  await decideOk(d, 'cancel', orderId, again.stateVersion, 'Mine is better.');
  await gone(d, orderId);
  assert.deepEqual(branches(d), [branch], 'what it made is kept');
  const { report: r } = await report(d, orderId);
  assert.equal(r?.delivery?.takenIn, null);
  assert.equal(git(d.project, 'rev-parse', 'main'), mine);
});

test('an order cancelled in the middle leaves what it had made on its branch, and a new order goes on from there; one that made nothing leaves no branch', async () => {
  const asked = join(await makeTempDir('vgv-asked-'), 'asked.jsonl');
  const made = [{ path: 'app.txt', content: 'half\n' }, { path: 'extra.txt', content: 'extra\n' }, { path: 'notes.txt', content: 'notes of the order\n' }, { path: 'old.txt', remove: true }, { path: 'local.cfg', content: 'half\n' }];
  const d = await onBranches(
    [
      { match: 'half', intake: [drafted('app.txt', [contains('A', 'app.txt', 'done')], undefined, ['extra.txt', 'notes.txt', 'old.txt', 'local.cfg'])], execute: [edits(...made), { respond: 'wait' }] },
      { match: 'nothing', intake: [drafted('app.txt', [contains('A', 'app.txt', 'done')])], execute: [] },
      { match: 'finish', intake: [drafted('app.txt', [contains('A', 'app.txt', 'done'), contains('B', 'extra.txt', 'extra')])], execute: [{ respond: 'wait' }, edits({ path: 'app.txt', content: 'done\n' })] },
    ],
    {},
    '',
    asked,
  );
  const orderId = await approved(d, 'Do it half');
  // The first try failed its review, and the second is under way.
  const working = await until(d, orderId, 'the second try', (s) => s.state === 'running' && s.latestReview !== null);
  const goOn = (from: string): ReturnType<typeof runCli> => runCli(d.sb, d.project, ['submit', 'Now finish it', '--from', from, '--json']);
  assert.match((await goOn(orderId)).stdout, new RegExp(`Nothing was placed: order ${orderId} is still open`));
  await decideOk(d, 'cancel', orderId, working.stateVersion, 'Enough.');
  // Meanwhile the main line changed one of its files at the same place. What the order made is on its branch at once.
  await writeFiles(d.project, { 'notes.txt': 'notes of the owner\n' });
  git(d.project, 'commit', '--quiet', '--all', '-m', 'meanwhile');
  const placed = await goOn(orderId);
  assert.equal(placed.code, 0, placed.stdout + placed.stderr);
  const { orderId: next, continues } = placed.json<SubmissionResult>();
  assert.equal(continues, orderId);
  assert.ok(branches(d).includes(`vigivela/${orderId}`), 'the new order may have its own by now');
  assert.equal(git(d.project, 'log', '-1', '--format=%s', `vigivela/${orderId}`), 'Unfinished: Change app.txt');
  assert.equal(git(d.project, 'show', `vigivela/${orderId}:app.txt`), 'half');
  const left = (await status(d, orderId)).place;
  assert.deepEqual([left?.branchKept, left?.ignored, read(left?.ignoredIn ?? '', 'local.cfg')], [true, ['local.cfg'], 'half\n']);

  // The new one begins with those files: they are agreed, though its draft names one of them, and go in with its own.
  const { stateVersion, workOrder, continues: from } = await until(d, next, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual([from, workOrder?.deliverables.map((o) => o.path)], [orderId, ['app.txt', 'extra.txt', 'old.txt']]);
  await decideOk(d, 'approve', next, stateVersion);
  await until(d, next, 'the work', inState('running'));
  await waitFor('its first call', async () => (readFileSync(asked, 'utf8').includes('"purpose":"execute"') && queryDb(d.sb, "SELECT 1 FROM order_events WHERE order_id = ? AND kind = 'took_over'", next).length === 1 ? true : undefined));
  // Stopped in the middle of the first call: what was put in place is no result, and is not put there twice.
  await d.service.stop();
  d.service = await startService(d.sb);
  const done = await until(d, next, 'the result', pendingKind('take_in'));
  assert.equal(git(d.project, 'diff', '--name-status', 'main', `vigivela/${next}`), 'M\tapp.txt\nA\textra.txt\nD\told.txt');
  assert.equal(git(d.project, 'show', `vigivela/${next}:app.txt`), 'done');
  assert.equal(git(d.project, 'log', '--format=%s', `main..vigivela/${next}`), 'Change app.txt');
  const told = readFileSync(asked, 'utf8').trim().split('\n').map((line) => (JSON.parse(line) as { request: ExecutorRequest }).request).filter((r) => r.orderId === next);
  assert.deepEqual(told.map((r) => [r.purpose, r.goesOn?.closed, r.goesOn?.files, r.goesOn?.removed, r.goesOn?.notTaken.map((n) => n.path)]), ['intake', 'execute', 'execute'].map((purpose) => [purpose, 'cancelled: Enough.', ['app.txt', 'extra.txt'], ['old.txt'], ['notes.txt']]));
  assert.match(told[0]?.goesOn?.found.join() ?? '', /^app\.txt says done \(fail: /);
  await decideOk(d, 'cancel', next, done.stateVersion, 'Seen.');
  await gone(d, next);
  git(d.project, 'branch', '--quiet', '-D', `vigivela/${next}`);

  const other = await submit(d, 'Do nothing');
  const proposed = await until(d, other, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'cancel', other, proposed.stateVersion, 'No.');
  await gone(d, other);
  assert.deepEqual(branches(d), [`vigivela/${orderId}`]);
  assert.match((await goOn(other)).stdout, new RegExp(`Nothing was placed: order ${other} left nothing on a branch`));
  assert.match((await goOn('ord_none')).stdout, /there is no order ord_none in this project/);
  assert.deepEqual(readdirSync(join(d.sb.stateDir, 'orders')), [orderId], 'only what git ignored is kept beside a closed order');
  assert.equal(git(d.project, 'status', '--porcelain'), '');
});

test('two orders at once, for a project in a subdirectory whose owner is on another branch: both come in, one after the other', async () => {
  const text = (first: string, last: string): string => `${first}\na\nb\nc\nd\n${last}\n`;
  const d = await onBranches(
    [
      { match: 'first', intake: [drafted('app.txt', [contains('A', 'app.txt', 'FIRST')])], execute: [edits({ path: 'app.txt', content: text('FIRST', 'last') })] },
      { match: 'last', intake: [{ ...drafted('app.txt', [contains('A', 'app.txt', 'LAST')], undefined, ['local.cfg']), read: ['app.txt'], list: ['.'], spawn: ['sh', '-c', 'test -e app.txt && ! test -e mine.txt'] }], execute: [edits({ path: 'app.txt', content: text('first', 'LAST') }, { path: 'local.cfg', content: 'of the order\n' })] },
    ],
    { 'app.txt': text('first', 'last') },
    'apps/web',
  );
  const top = join(d.sb.base, 'repo');
  git(top, 'switch', '--quiet', '--create', 'mine');
  // Only the owner's own files have it: the draft is written from the order's.
  await writeFiles(d.project, { 'mine.txt': 'mine\n' });
  // And their agent places the orders: git does not see what that takes, and no order is given it.
  const skill = await runCli(d.sb, d.project, ['skill']);
  assert.equal(skill.code, 0, skill.stderr);
  assert.match(skill.stdout, /^The skill is in this project now[^]*git leaves it out[^]*\nOrders saved and not placed yet: none\.\n$/);
  await writeFiles(d.project, { [`${DRAFTS_DIR}/later.md`]: '<!-- after: first -->\n# Goal\nLater.\n' });
  assert.match((await runCli(d.sb, d.project, ['skill'])).stdout, /^The skill is up to date\.\n[^]*\n {2}later, after first\n$/);
  const one = await approved(d, 'The first line');
  const oneWaits = await until(d, one, 'the first result', pendingKind('take_in'));
  const two = await approved(d, 'The last line');
  const twoWaits = await until(d, two, 'the second result', pendingKind('take_in'));
  assert.equal(twoWaits.place?.directory, join(treeOf(d, two), 'apps/web'));
  for (const place of OWNER_PLACES) assert.deepEqual([existsSync(join(d.project, place)), existsSync(join(treeOf(d, two), 'apps/web', place))], [true, false], place);

  // The owner tried something in the first one's directory.
  await writeFiles(join(treeOf(d, one), 'apps/web'), { 'notes.txt': 'tried here\n' });
  await decideOk(d, 'take', one, oneWaits.stateVersion);
  // The main line now has a file where the second one has one that git ignores.
  git(top, 'switch', '--quiet', 'main');
  await writeFiles(d.project, { 'local.cfg': 'of the main line\n' });
  git(top, 'add', '--force', 'apps/web/local.cfg');
  git(top, 'commit', '--quiet', '-m', 'a file git ignores');
  git(top, 'switch', '--quiet', 'mine');
  await decideOk(d, 'take', two, twoWaits.stateVersion);
  assert.equal(git(top, 'show', 'main:apps/web/app.txt'), text('FIRST', 'LAST').trim());
  assert.equal(read(d.project, 'app.txt'), text('first', 'last'), 'the owner is on another branch, whose files are as they were');
  assert.equal(git(top, 'status', '--porcelain'), '?? apps/web/mine.txt');
  const { report: r } = await report(d, two);
  assert.equal(r?.delivery?.merged, true);
  assert.match(r?.reason ?? '', /the checks were not run on the joined files/);
  // A text the owner changed stays when the skill goes, as the saved order does, and git sees neither.
  writeFileSync(join(d.project, SKILL_FILE), 'mine\n', { flag: 'a' });
  assert.match((await runCli(d.sb, d.project, ['skill', '--remove'])).stdout, /^The skill was removed from this project\.\nIt was changed by hand[^]*\n {2}later, after first\n$/);
  assert.equal(git(top, 'status', '--porcelain'), '?? apps/web/mine.txt');
  await gone(d, one);
  await gone(d, two);
  assert.match((await report(d, one)).report?.reason ?? '', /Not taken in, because it was changed in the order's directory after the result was delivered: apps\/web\/notes\.txt\. It is kept on the branch/);
  assert.deepEqual(branches(d), [`vigivela/${one}`]);
  assert.equal(read((await status(d, two)).place?.ignoredIn ?? '', 'local.cfg'), 'of the order\n');
  assert.equal(git(top, 'show', 'main:apps/web/local.cfg'), 'of the main line');
  assert.equal(git(top, 'show', `vigivela/${one}:apps/web/notes.txt`), 'tried here');
});

test('a commit that git refuses waits for the owner; what changed there meanwhile is checked again before it is committed', async () => {
  const d = await onBranches([
    { match: 'line', intake: [drafted('app.txt', [contains('A', 'app.txt', 'TWO')])], execute: [edits({ path: 'app.txt', content: 'one\nTWO\nthree\n' }), edits({ path: 'app.txt', content: 'one\nTWO again\nthree\n' })] },
  ]);
  const orderId = await submit(d, 'Change the line');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  git(d.project, 'config', 'user.useConfigOnly', 'true');
  git(d.project, 'config', '--unset', 'user.email');
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const blocked = await until(d, orderId, 'the block', pendingKind('resolve_block'));
  assert.match(blocked.waiting?.detail ?? '', /The result was accepted, but it could not be committed on vigivela\/ord_\S+: .*email/);
  assert.equal(git(d.project, 'rev-list', '--count', `main..vigivela/${orderId}`), '0');

  await writeFiles(treeOf(d, orderId), { 'app.txt': 'one\ntwo, by hand\nthree\n' });
  git(d.project, 'config', 'user.email', 'owner@example.com');
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  await until(d, orderId, 'the result', pendingKind('take_in'));
  assert.equal(git(d.project, 'show', `vigivela/${orderId}:app.txt`), 'one\nTWO again\nthree', 'the change failed the check, and the work was done again');
  assert.equal(git(d.project, 'rev-list', '--count', `main..vigivela/${orderId}`), '1');
});

test('stopped hard at each step, an order goes on from there and is neither lost nor doubled', async () => {
  const d = await onBranches([{ match: 'line', intake: [drafted('app.txt', [contains('A', 'app.txt', 'TWO')])], execute: [edits({ path: 'app.txt', content: 'one\nTWO\nthree\n' })] }]);
  // The service runs with this fault from now on, and is killed by it; it is started again without it, or with the next.
  const restart = async (fault: string | null): Promise<void> => {
    if (fault === null) delete d.sb.env.VIGIVELA_TEST_FAULT;
    else d.sb.env.VIGIVELA_TEST_FAULT = fault;
    d.service = await startService(d.sb);
  };
  await d.service.stop();
  await restart('crash_with_half_a_tree');
  const orderId = await submit(d, 'Change the line');
  assert.equal(await d.service.exited, null);
  assert.equal(existsSync(treeOf(d, orderId)), true, 'half of it is there');

  await restart('crash_after_order_commit');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal(await d.service.exited, null);
  const commit = git(d.project, 'rev-parse', `vigivela/${orderId}`);
  assert.notEqual(commit, git(d.project, 'rev-parse', 'main'));

  await restart('crash_after_take');
  const waiting = await until(d, orderId, 'the result', pendingKind('take_in'));
  assert.equal(waiting.place?.commit, commit, 'no second commit');
  assert.notEqual((await decide(d, 'take', orderId, waiting.stateVersion)).code, 0);
  assert.equal(await d.service.exited, null);
  assert.equal(git(d.project, 'rev-parse', 'main'), commit, 'the main line has it, and the record does not know');

  await restart(null);
  assert.equal((await status(d, orderId)).state, 'waiting_for_person');
  await decideOk(d, 'take', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  await gone(d, orderId);
  assert.equal(git(d.project, 'rev-parse', 'main'), commit);
  assert.deepEqual(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId), [{ n: 1 }]);
});

test('a project that cannot have it is told why, and nothing is saved; without the choice, results go where they went before', async () => {
  const d = await setup({ name: 'scripted', version: '1', capabilities: ['workspace.write'], scenarios: [] });
  const refused = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'branch', '--json']);
  assert.equal(refused.code, EXIT.usage);
  assert.match(refused.json<ErrorRecord>().error.message, /^Nothing was saved: .*is not in a git repository/);
  const again = await runCli(d.sb, d.project, ['init', '--accept-discovered', '--json']);
  assert.deepEqual(again.json<InitResult>().delivery, { way: 'directory' });
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM project_deliveries')[0]?.n, 0);
  const placed = await runCli(d.sb, d.project, ['submit', 'Anything', '--json']);
  assert.equal(placed.json<SubmissionResult>().startsFrom, undefined);
});
