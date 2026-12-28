// Holdout checks: the pure parts. The hidden paths of a project, what refuses a
// write or a deliverable there, the worker's copy of a review, and what the
// readers and the wall do with a hidden path.
import { afterAll, afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, posix, relative, sep } from 'node:path';
import { SCHEMA_VERSION, type CheckEvidence, type CheckSet, type CommandCheck, type LeftOutChange, type Criterion, type CriterionReview, type RegisteredCheck, type Review, type WorkOrder } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { reviewCriteria, takeBaseline } from '../../src/engine/checks.ts';
import { hiddenAt, hiddenDeliverableProblems, hiddenFailure, hiddenPathsOf, hiddenPlaces, hiddenToolProblems, hiddenWriteRefusal, KEPT_BACK, type HiddenPath, workerCriterion, workerReview } from '../../src/engine/holdout.ts';
import { listProjectDir, readProjectFile, ViewRefusal } from '../../src/engine/projectview.ts';
import { draftProblems, notRunNow, resolveCriteria, writeRefusal } from '../../src/engine/registered.ts';
import { failedReview, withoutOutput } from '../../src/engine/sent-back.ts';
import { additions } from '../../src/engine/sandbox-runtime.ts';
import { bwrapCommand, type BwrapOptions } from '../../src/engine/wall.ts';
import { createWorkCopy, workCopyAt } from '../../src/engine/workcopy.ts';
import { checksView } from '../../src/cli/format.ts';
import { returnedSection } from '../../src/executor/brief.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { openDatabase } from '../../src/store/database.ts';
import { latestCheckSet } from '../../src/store/checks.ts';
import { getRevision } from '../../src/store/engine.ts';
import { insertOrder } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// A project with nothing in it: the paths here are compared as written, since no link leads anywhere.
const EMPTY = mkdtempSync(join(tmpdir(), 'vgv-empty-'));
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

const NOW = '2026-12-14T00:00:00.000Z';
const holdout: RegisteredCheck = { name: 'holdout', expected: 'The hidden expectation holds.', run: ['sh', 'tools/check.sh'], timeoutSeconds: 60, unstable: false, appliesTo: [], dependsOn: ['tools'], hidden: ['test/holdout', 'keys/holdout.key'] };
const plain: RegisteredCheck = { name: 'plain', expected: 'It builds.', run: ['sh', 'build.sh'], timeoutSeconds: 60, unstable: false, appliesTo: [], dependsOn: [], hidden: [] };
const set: CheckSet = { path: '.vigivela/checks.json', digest: 'sha256:a', checks: [plain, holdout], acceptedBy: 'person:test', acceptedAt: NOW };

const command = (check: RegisteredCheck, standing = false): CommandCheck => ({ kind: 'command', name: check.name, run: check.run, timeoutSeconds: 60, unstable: false, appliesTo: [], dependsOn: check.dependsOn, hidden: check.hidden, registration: 'sha256:a', standing });
const criterion = (id: string, check: RegisteredCheck, expected = check.expected): Criterion => ({ id, expected, check: command(check) });
const evidence = (observed: string, runs = true): CheckEvidence => ({
  tool: 'command',
  args: { check: 'holdout' },
  passed: false,
  observed,
  testedDigest: null,
  checkedAt: NOW,
  ...(runs ? { runs: [{ runId: 'run_1', exitCode: 1, signal: null, timedOut: false, durationMs: 5, outputBytes: 6, outputDigest: 'sha256:b', outputTail: 'needs SECRET-1\n' }] } : {}),
});
const reviewOf = (id: string, result: CriterionReview['result'], observed: string): CriterionReview => ({ criterionId: id, result, testedVersion: null, evidence: evidence(observed), reviewer: 'reviewer:vigivela' });

// --- The hidden paths of a project ------------------------------------------------------------------------

test('the hidden paths of a project are those of every check of the accepted set, each with its check', () => {
  assert.deepEqual(hiddenPathsOf(set), [
    { path: 'test/holdout', check: 'holdout' },
    { path: 'keys/holdout.key', check: 'holdout' },
  ]);
  assert.deepEqual(hiddenPathsOf(undefined), []);
  assert.deepEqual(hiddenPathsOf({ ...set, checks: [plain] }), []);
});

test('a write at or under a hidden path is refused with a sentence that names the check and the path', () => {
  const hidden = hiddenPathsOf(set);
  assert.equal(hiddenWriteRefusal('test/holdout', hidden, undefined), 'holdout keeps test/holdout hidden');
  assert.equal(hiddenWriteRefusal('test/holdout/a/b.txt', hidden, undefined), 'holdout keeps test/holdout hidden');
  assert.equal(hiddenWriteRefusal('keys/holdout.key', hidden, undefined), 'holdout keeps keys/holdout.key hidden');
  assert.equal(hiddenWriteRefusal('TEST/Holdout/a.txt', hidden, undefined), 'holdout keeps test/holdout hidden', 'case does not open it');
  assert.equal(hiddenWriteRefusal('test/holdout2/a.txt', hidden, undefined), null);
  assert.equal(hiddenWriteRefusal('test', hidden, undefined), null, 'the directory above is not hidden itself');
  assert.equal(hiddenWriteRefusal('src/a.ts', hidden, undefined), null);
});

test('writeRefusal refuses a hidden path even when the work order lists it as a deliverable, and a dependsOn path stays open to a listed deliverable', () => {
  const listed = { criteria: [], deliverables: [{ path: 'test/holdout', description: 'x' }, { path: 'tools', description: 'y' }] };
  assert.equal(writeRefusal(['test/holdout/a.txt'], set, listed, EMPTY), 'holdout keeps test/holdout hidden');
  assert.equal(writeRefusal(['tools/check.sh'], set, listed, EMPTY), null, 'a path a check only depends on is opened by listing it');
  assert.match(writeRefusal(['tools/check.sh'], set, { criteria: [], deliverables: [] }, EMPTY) ?? '', /is protected: the check holdout depends on tools/);
});

test('a draft whose deliverables reach a hidden path has a problem that names the path and the check; one that does not reach it has none', () => {
  const hidden = hiddenPathsOf(set);
  const sentence = (path: string, found: string): string => `the deliverable ${path} reaches ${found}, which the check holdout keeps hidden, and no work order may deliver there`;
  const d = (...paths: string[]) => paths.map((path) => ({ path, description: path }));
  assert.deepEqual(hiddenDeliverableProblems(d('test/holdout/a.txt'), hidden, undefined), [sentence('test/holdout/a.txt', 'test/holdout')]);
  assert.deepEqual(hiddenDeliverableProblems(d('test'), hidden, undefined), [sentence('test', 'test/holdout')], 'a directory that holds a hidden path reaches it');
  assert.deepEqual(hiddenDeliverableProblems(d('keys/holdout.key'), hidden, undefined), [sentence('keys/holdout.key', 'keys/holdout.key')]);
  assert.deepEqual(hiddenDeliverableProblems(d('src', 'test/other.txt', 'keys/other.key'), hidden, undefined), []);
  // The same sentence comes out of draftProblems, at approval and at admission.
  assert.deepEqual(draftProblems({ criteria: [], deliverables: d('test/holdout/a.txt') }, set, undefined, EMPTY), [sentence('test/holdout/a.txt', 'test/holdout')]);
  assert.deepEqual(draftProblems({ criteria: [], deliverables: d('src') }, set, undefined, EMPTY), []);
  assert.deepEqual(draftProblems({ criteria: [], deliverables: d('test/holdout/a.txt') }, { ...set, checks: [plain] }, undefined, EMPTY), []);
});

test('a draft criterion that is shown as the check hides is a stale one: its hidden list must be the accepted one', () => {
  const frozen = criterion('H', { ...holdout, hidden: [] });
  assert.deepEqual(draftProblems({ criteria: [frozen], deliverables: [] }, set, undefined, EMPTY), ['H (holdout) is registered with other settings than shown']);
  assert.deepEqual(draftProblems({ criteria: [criterion('H', holdout)], deliverables: [] }, set, undefined, EMPTY), []);
});

test('a tool criterion may not read a hidden path, since what it reports would tell what the file holds', () => {
  const tool = (id: string, path: string): Criterion => ({ id, expected: 'x', check: { kind: 'tool', tool: 'text_contains', path, text: 'x' } });
  const hidden = hiddenPathsOf(set);
  assert.deepEqual(hiddenToolProblems([tool('P', 'test/holdout/expect.txt'), tool('Q', 'src/a.ts'), tool('R', 'test')], hidden, undefined), [
    'criterion P reads test/holdout/expect.txt, which the check holdout keeps hidden',
    'criterion R reads test, which the check holdout keeps hidden',
  ]);
  const resolved = resolveCriteria([{ id: 'P', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'keys/holdout.key' } }], set, [], undefined, EMPTY);
  assert.deepEqual(resolved.problems, ['criterion P reads keys/holdout.key, which the check holdout keeps hidden']);
  assert.deepEqual(resolveCriteria([{ id: 'P', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'src/a.ts' } }], set, [], undefined, EMPTY).problems, []);
});

test('a criterion that names a hidden check carries the definition frozen with its hidden paths', () => {
  const resolved = resolveCriteria([{ id: 'H', expected: 'x', check: { kind: 'command', name: 'holdout' } }], set, [], undefined, EMPTY);
  const check = resolved.criteria[0]?.check;
  assert.deepEqual(check?.kind === 'command' ? check.hidden : null, ['test/holdout', 'keys/holdout.key']);
});

// --- What the worker is told ------------------------------------------------------------------------------

test('the sentence for a hidden check names it and says what passing shows, and nothing else', () => {
  assert.equal(hiddenFailure('holdout', 'The hidden expectation holds.'), 'holdout (hidden check) failed. Passing shows: The hidden expectation holds.');
});

test('the worker\'s copy of a criterion: a failed or unverified hidden check says the sentence and holds no run; any other criterion is as it was', () => {
  const sentence = hiddenFailure('holdout', 'The hidden expectation holds.');
  const h = criterion('H', holdout, 'The hidden expectation holds.');
  for (const result of ['fail', 'unverified'] as const) {
    const copy = workerCriterion(reviewOf('H', result, 'exit 1.'), h, true);
    assert.equal(copy.result, result);
    assert.equal(copy.evidence?.observed, sentence);
    assert.deepEqual(copy.evidence?.runs, []);
    assert.equal(JSON.stringify(copy).includes('SECRET-1'), false);
    assert.equal(copy.evidence?.args.check, 'holdout', 'the rest of the evidence stays');
  }
  // A pass keeps what it observed and not the output of its runs.
  const passed = workerCriterion(reviewOf('H', 'pass', 'exit 0.'), h, true);
  assert.equal(passed.evidence?.observed, 'exit 0.');
  assert.deepEqual(passed.evidence?.runs, []);
  // Where no accepted check hides a path, a check that hides nothing, a tool criterion, and a criterion the revision does not hold are untouched.
  const visible = reviewOf('P', 'fail', 'exit 1.');
  assert.deepEqual(workerCriterion(visible, criterion('P', plain), false), visible);
  assert.deepEqual(workerCriterion(visible, { id: 'P', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'a' } }, true), visible);
  assert.deepEqual(workerCriterion(visible, undefined, true), visible);
  const noEvidence: CriterionReview = { ...visible, evidence: null };
  assert.deepEqual(workerCriterion(noEvidence, h, true), noEvidence);
});

test('while any accepted check hides a path, no check gives its output to the worker: at a review it finds the hidden files', () => {
  const p = criterion('P', plain, 'The suite passes.');
  for (const result of ['fail', 'unverified'] as const) {
    const copy = workerCriterion(reviewOf('P', result, 'plain: exit 1.'), p, true);
    assert.equal(copy.result, result);
    assert.equal(copy.evidence?.observed, `plain: exit 1. ${KEPT_BACK} Passing shows: The suite passes.`);
    assert.deepEqual(copy.evidence?.runs, []);
  }
  const passed = workerCriterion(reviewOf('P', 'pass', 'plain: exit 0.'), p, true);
  assert.equal(passed.evidence?.observed, 'plain: exit 0.');
  assert.deepEqual(passed.evidence?.runs, []);
  // What an evaluator says of the point comes from its own runs, which find nothing hidden.
  const judged = reviewOf('P', 'fail', 'The page is empty.');
  const own: CriterionReview = { ...judged, evidence: judged.evidence && { ...judged.evidence, tool: 'evaluator' } };
  assert.deepEqual(workerCriterion(own, p, true), own);
});

test('the worker\'s copy of a review leaves the stored review as it is', () => {
  const review: Review = {
    reviewId: 'rev_1',
    revision: 1,
    attempt: 1,
    candidate: 1,
    artifacts: [],
    criteria: [reviewOf('H', 'fail', 'exit 1.'), reviewOf('P', 'fail', 'exit 2.')],
    passed: 0,
    total: 2,
    createdAt: NOW,
  };
  const before = JSON.stringify(review);
  const copy = workerReview(review, [criterion('H', holdout, 'The hidden expectation holds.'), criterion('P', plain)], false);
  assert.equal(JSON.stringify(review), before, 'the stored review is not changed');
  assert.equal(copy.criteria[0]?.evidence?.observed, hiddenFailure('holdout', 'The hidden expectation holds.'));
  assert.equal(copy.criteria[1]?.evidence?.observed, 'exit 2.');
  assert.equal(copy.criteria[1]?.evidence?.runs?.length, 1, 'a check that hides nothing keeps its runs');
  assert.deepEqual({ ...copy, criteria: [] }, { ...review, criteria: [] });
});

test('a kept reason is told without any output once a check hides a path, whatever text was kept, and with what was added after it', () => {
  const failed = reviewOf('P', 'fail', 'plain: exit 1.');
  const evidence = failed.evidence as CheckEvidence;
  const run = { ...(evidence.runs?.[0] as NonNullable<CheckEvidence['runs']>[number]), outputTail: 'wants beta-7731\n' };
  const review: Review = { reviewId: 'rev_1', revision: 1, attempt: 2, candidate: 2, artifacts: [], criteria: [{ ...failed, evidence: { ...evidence, runs: [run] } }], passed: 0, total: 1, createdAt: NOW };
  const criteria = [criterion('P', plain, 'The suite passes.')];
  const leftOut = [{ path: 'b.txt', change: 'write', reason: 'out_of_scope', detail: '', digest: null } as LeftOutChange];
  const then = failedReview(review, criteria, leftOut, false);
  assert.match(then, /^Review 2: 0\/1 criteria pass\. Failed: P \(plain: exit 1\. Its output ends: wants beta-7731\)\. Not brought into .*: b\.txt \(outside the deliverables\)$/);
  const now = failedReview(review, criteria, leftOut, true);
  assert.equal(now, then.replace('Its output ends: wants beta-7731', `${KEPT_BACK} Passing shows: The suite passes.`));
  assert.equal(withoutOutput(then, review, criteria, leftOut), now);
  assert.equal(withoutOutput(`${then}. Two reviews in a row failed the same.`, review, criteria, leftOut), `${now}. Two reviews in a row failed the same.`);
  assert.equal(withoutOutput(`${now}. Two reviews in a row failed the same.`, review, criteria, leftOut), `${now}. Two reviews in a row failed the same.`, 'kept without output already');
  assert.equal(withoutOutput('Words of an earlier version: wants beta-7731', review, criteria, leftOut), now, 'nothing is taken over from a text it does not know');
});

test('the brief says the sentence for a hidden check and the return reason as given, with no output', () => {
  const sentence = hiddenFailure('holdout', 'The hidden expectation holds.');
  const review: Review = { reviewId: 'rev_1', revision: 1, attempt: 1, candidate: 1, artifacts: [], criteria: [reviewOf('H', 'fail', 'exit 1.')], passed: 0, total: 1, createdAt: NOW };
  const copy = workerReview(review, [criterion('H', holdout, 'The hidden expectation holds.')], true);
  const request = { returnReason: `Review 1: 0/1 criteria pass. Failed: H (${sentence})`, priorReview: copy, priorResolution: null } as unknown as ExecutorRequest;
  const text = returnedSection(request).join('\n');
  assert.ok(text.includes(`Failed: H (${sentence})`), text);
  assert.ok(text.includes(`Criterion H was fail: ${sentence}`), text);
  assert.equal(text.includes('SECRET-1'), false);
});

test('`vigivela checks` shows the hidden paths of a check, and nothing for one that hides none', () => {
  const view = checksView({ schemaVersion: SCHEMA_VERSION, projectId: 'prj_1' as ProjectId, path: set.path, accepted: set, file: { status: 'missing' }, upToDate: false });
  assert.match(view, /holdout: The hidden expectation holds\.\n {4}runs: {7}sh tools\/check\.sh\n[^]* {4}hidden: {5}test\/holdout, keys\/holdout\.key \(kept from every model: the worker, the evaluator and the resolver; only this check's own command reads it; no order may list it as a deliverable\)/);
  assert.equal(view.split('hidden:').length, 2, 'one check hides, the other does not');
});

// --- What the readers and the wall do ---------------------------------------------------------------------

async function project(): Promise<{ root: string; base: string }> {
  const base = await makeTempDir('vgv-holdout-');
  const root = join(base, 'project');
  mkdirSync(join(root, 'test/holdout'), { recursive: true });
  mkdirSync(join(root, 'keys'), { recursive: true });
  writeFileSync(join(root, 'test/holdout/expect.txt'), 'SECRET\n');
  writeFileSync(join(root, 'test/visible.txt'), 'visible\n');
  writeFileSync(join(root, 'keys/holdout.key'), 'KEY\n');
  writeFileSync(join(root, 'keys/other.key'), 'other\n');
  symlinkSync('test/holdout/expect.txt', join(root, 'peek'));
  symlinkSync('../test/holdout', join(root, 'keys/dirlink'));
  return { root, base };
}

const refused = (run: () => unknown, message: RegExp): void => {
  assert.throws(run, (error: unknown) => error instanceof ViewRefusal && message.test(error.message), String(message));
};

test('a reader kept from hidden paths is refused the file, the directory, a link to either, and the entry is left out of the listing; a reader with none sees all', async () => {
  const { root } = await project();
  const kept = [join(root, 'test/holdout'), join(root, 'keys/holdout.key')];
  refused(() => readProjectFile(root, 'test/holdout/expect.txt', [], kept), /is kept from you: a check keeps it hidden/);
  refused(() => readProjectFile(root, 'keys/holdout.key', [], kept), /is kept from you/);
  refused(() => readProjectFile(root, 'peek', [], kept), /is kept from you/);
  refused(() => listProjectDir(root, 'test/holdout', [], kept), /is kept from you/);
  refused(() => listProjectDir(root, 'keys/dirlink', [], kept), /is kept from you/);
  assert.equal(readProjectFile(root, 'test/visible.txt', [], kept), 'visible\n');
  assert.equal(readProjectFile(root, 'keys/other.key', [], kept), 'other\n');
  assert.deepEqual(listProjectDir(root, 'test', [], kept).entries.map((e) => e.name), ['visible.txt']);
  assert.deepEqual(listProjectDir(root, 'keys', [], kept).entries.map((e) => e.name), ['dirlink', 'other.key']);
  assert.equal(listProjectDir(root, '.', [], kept).entries.some((e) => e.name === 'holdout.key'), false);
  // The judges and a check's own command are not kept from them.
  assert.equal(readProjectFile(root, 'test/holdout/expect.txt'), 'SECRET\n');
  assert.equal(readProjectFile(root, 'peek'), 'SECRET\n');
  assert.deepEqual(listProjectDir(root, 'test/holdout').entries.map((e) => e.name), ['expect.txt']);
  assert.deepEqual(listProjectDir(root, 'test').entries.map((e) => e.name), ['holdout', 'visible.txt']);
});

test('the work copy holds no hidden file or directory, and keeps every other', async () => {
  const { root, base } = await project();
  const copy = workCopyAt(join(base, 'work'), 'att_1');
  const manifest = await createWorkCopy(root, copy, [join(root, 'test/holdout'), join(root, 'keys/holdout.key')]);
  assert.equal(existsSync(join(copy.tree, 'test/holdout')), false);
  assert.equal(existsSync(join(copy.tree, 'keys/holdout.key')), false);
  assert.deepEqual(Object.keys(manifest).sort(), ['keys/dirlink', 'keys/other.key', 'peek', 'test/visible.txt']);
});

test('behind the wall a hidden directory is an empty one and a hidden file an empty file, where the view is the project itself; a copy holds neither', async () => {
  const { root, base } = await project();
  const options: BwrapOptions = { bwrap: '/usr/bin/bwrap', home: join(base, 'home'), read: [], hidden: [], path: '/usr/bin:/bin' };
  const asArgs = (argv: string[]): string => argv.join(' ');
  const project_ = bwrapCommand(options, ['sh', '-c', 'true'], { root, source: root, writable: false, hidden: [join(root, 'test/holdout'), join(root, 'keys/holdout.key')] });
  const text = asArgs(project_.argv);
  assert.ok(text.includes(`--tmpfs ${join(root, 'test/holdout')}`), 'a directory is covered by an empty one');
  assert.ok(text.includes(`--ro-bind /dev/null ${join(root, 'keys/holdout.key')}`), 'a file is covered by an empty file');
  assert.equal(text.includes(`--tmpfs ${join(root, 'keys/holdout.key')}`), false, 'a tmpfs cannot cover a file');
  // Where the process is shown a copy, the hidden paths of the project are not in it: nothing to cover.
  const copy = workCopyAt(join(base, 'work'), 'att_1');
  await createWorkCopy(root, copy, [join(root, 'test/holdout'), join(root, 'keys/holdout.key')]);
  const walled = bwrapCommand(options, ['sh', '-c', 'true'], { root, source: copy.tree, writable: true, hidden: [join(root, 'test/holdout'), join(root, 'keys/holdout.key')] });
  assert.equal(asArgs(walled.argv).includes('/dev/null'), false);
  assert.equal(asArgs(walled.argv).includes(`--tmpfs ${join(root, 'test/holdout')}`), false);
  // Without a hidden path nothing is covered.
  assert.equal(asArgs(bwrapCommand(options, ['sh', '-c', 'true'], { root, source: root, writable: false }).argv).includes('/dev/null'), false);
});

// --- What is stored ---------------------------------------------------------------------------------------

test('a check set and a frozen check stored before holdout checks read with an empty `hidden`', async () => {
  const base = await makeTempDir('vgv-holdout-db-');
  const db = openDatabase(join(base, 'v.db'));
  const project_ = 'prj_old' as ProjectId;
  const order = 'ord_old' as OrderId;
  insertProject(db, project_, base, NOW);
  insertOrder(db, { orderId: order, projectId: project_, revision: 1, stateVersion: 1, state: 'waiting_for_person', sourceKind: 'direct', sourceInterface: 'cli', requester: null, originalRequest: 'x', createdAt: NOW, updatedAt: NOW });
  const old = { name: 'unit', expected: 'x', run: ['true'], timeoutSeconds: 5, unstable: false, appliesTo: [], dependsOn: [] };
  db.query('INSERT INTO project_check_sets (set_id, project_id, path, digest, checks, accepted_by, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('set_1', project_, 'p', 'sha256:a', JSON.stringify([old]), 'person:x', NOW);
  assert.deepEqual(latestCheckSet(db, project_)?.checks[0]?.hidden, []);
  const frozen = { schemaVersion: SCHEMA_VERSION, criteria: [{ id: 'T', expected: 'x', check: { kind: 'command', ...old, registration: 'sha256:a', standing: false } }, { id: 'A', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'a' } }] };
  db.query("INSERT INTO order_revisions (order_id, revision, status, work_order, created_at) VALUES (?, 1, 'draft', ?, ?)").run(order, JSON.stringify(frozen), NOW);
  const read: WorkOrder | undefined = getRevision(db, order, 1)?.workOrder;
  const check = read?.criteria[0]?.check;
  assert.deepEqual(check?.kind === 'command' ? check.hidden : null, []);
  assert.deepEqual(read?.criteria[1]?.check, { kind: 'tool', tool: 'file_exists', path: 'a' });
});

// --- Where a path really lies ----------------------------------------------------------------------------

test('hiddenAt decides by where a project path really lies: a direct path, a file link, a directory link, a link that leads outside, a path that is not there, a hidden path that is not there', async () => {
  const { root, base } = await project();
  symlinkSync('test', join(root, 'alias'));
  mkdirSync(join(base, 'outside/holdout'), { recursive: true });
  writeFileSync(join(base, 'outside/holdout/expect.txt'), 'elsewhere\n');
  symlinkSync(join(base, 'outside'), join(root, 'away'));
  symlinkSync('test/holdout/not-yet.txt', join(root, 'dangling'));
  const hidden = hiddenPathsOf(set);
  const at = (path: string): string | null => hiddenAt(root, path, hidden)?.path ?? null;
  // Direct, and by spelling.
  assert.equal(at('test/holdout/expect.txt'), 'test/holdout');
  assert.equal(at('test/holdout'), 'test/holdout');
  assert.equal(at('keys/holdout.key'), 'keys/holdout.key');
  assert.equal(at('test/./holdout/expect.txt'), 'test/holdout', 'a spelling that is not normalized');
  assert.equal(at('TEST/Holdout/expect.txt'), 'test/holdout', 'case does not open it');
  // A link to a hidden file, a link to the hidden directory, a path through a link to the directory above.
  assert.equal(at('peek'), 'test/holdout');
  assert.equal(at('keys/dirlink'), 'test/holdout');
  assert.equal(at('keys/dirlink/expect.txt'), 'test/holdout');
  assert.equal(at('alias/holdout/expect.txt'), 'test/holdout');
  // Not there yet, through a link as well.
  assert.equal(at('test/holdout/new/deeper.txt'), 'test/holdout');
  assert.equal(at('alias/holdout/not-yet.txt'), 'test/holdout');
  // Not hidden: the directory above, a sibling, a file that is visible, a link to a visible file.
  assert.equal(at('test'), null, 'the directory above is not hidden itself');
  assert.equal(at('alias'), null);
  assert.equal(at('test/holdout2/a.txt'), null);
  assert.equal(at('test/visible.txt'), null);
  assert.equal(at('keys/other.key'), null);
  assert.equal(at('src/none.ts'), null, 'a path that is not there');
  // A link that leads outside the project is not a project path: what it leads at is not the hidden directory of the same name.
  assert.equal(at('away/holdout/expect.txt'), null);
  assert.equal(at('away'), null);
  // A link to a hidden file that is not there yet is followed all the same: a write through it would land there.
  assert.equal(at('dangling'), 'test/holdout');
  // A path that cannot be a project path is not under anything.
  assert.equal(at('../project/test/holdout/expect.txt'), null);
  // A hidden path that is not there: by its spelling, and where the links on the way to it lead.
  const later = [{ path: 'later/secret', check: 'c1' }, { path: 'alias/secret.txt', check: 'c2' }];
  assert.equal(hiddenAt(root, 'later/secret/a.txt', later)?.check, 'c1');
  assert.equal(hiddenAt(root, 'later/other.txt', later), null);
  assert.equal(hiddenAt(root, 'test/secret.txt', later)?.check, 'c2', 'the hidden path is written through a link');
  assert.equal(hiddenAt(root, 'alias/secret.txt', later)?.check, 'c2');
  assert.equal(hiddenAt(root, 'test/other.txt', later), null);
  // Without the project's root only the spelling is compared, as before.
  assert.equal(hiddenAt(undefined, 'peek', hidden), null);
  assert.equal(hiddenAt(undefined, 'test/holdout/a.txt', hidden)?.path, 'test/holdout');
  assert.equal(hiddenAt(root, 'peek', []), null);
  // The write refusal and the problems of a draft use it.
  assert.equal(hiddenWriteRefusal('peek', hidden, root), 'holdout keeps test/holdout hidden');
  assert.equal(hiddenWriteRefusal('peek', hidden, undefined), null);
});

test('a deliverable or a tool criterion spelled through a link to a hidden path is a problem of the draft, when the root is known', async () => {
  const { root } = await project();
  symlinkSync('test', join(root, 'alias'));
  const hidden = hiddenPathsOf(set);
  const sentence = (path: string, found: string): string => `the deliverable ${path} reaches ${found}, which the check holdout keeps hidden, and no work order may deliver there`;
  const d = (...paths: string[]) => paths.map((path) => ({ path, description: path }));
  assert.deepEqual(hiddenDeliverableProblems(d('peek'), hidden, root), [sentence('peek', 'test/holdout')]);
  assert.deepEqual(hiddenDeliverableProblems(d('alias/holdout/more.txt'), hidden, root), [sentence('alias/holdout/more.txt', 'test/holdout')]);
  assert.deepEqual(hiddenDeliverableProblems(d('alias'), hidden, root), [sentence('alias', 'test/holdout')], 'a link to a directory that holds a hidden path reaches it');
  assert.deepEqual(hiddenDeliverableProblems(d('alias/visible.txt', 'src'), hidden, root), []);
  assert.deepEqual(hiddenDeliverableProblems(d('peek'), hidden, undefined), [], 'without the root, the spelling only');
  const tool = (id: string, path: string): Criterion => ({ id, expected: 'x', check: { kind: 'tool', tool: 'sha256', path, digest: 'sha256:a' } });
  assert.deepEqual(hiddenToolProblems([tool('P', 'peek'), tool('Q', 'alias/holdout/expect.txt'), tool('R', 'alias/visible.txt')], hidden, root), [
    'criterion P reads peek, which the check holdout keeps hidden',
    'criterion Q reads alias/holdout/expect.txt, which the check holdout keeps hidden',
  ]);
  assert.deepEqual(draftProblems({ criteria: [tool('P', 'peek')], deliverables: d('alias/holdout/a.txt') }, set, undefined, root), [
    sentence('alias/holdout/a.txt', 'test/holdout'),
    'criterion P reads peek, which the check holdout keeps hidden',
  ]);
  assert.deepEqual(resolveCriteria([{ id: 'P', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'peek' } }], set, [], undefined, root).problems, ['criterion P reads peek, which the check holdout keeps hidden']);
});

test('a review does not read a tool criterion whose file really lies under a hidden path: unverified, with a sentence that holds nothing of the file', async () => {
  const { root } = await project();
  symlinkSync('test', join(root, 'alias'));
  const tool = (id: string, check: Record<string, string>): Criterion => ({ id, expected: 'x', check: { kind: 'tool', ...check } as Criterion['check'] });
  const criteria = [
    tool('P', { tool: 'sha256', path: 'peek', digest: 'sha256:00' }),
    tool('Q', { tool: 'text_contains', path: 'alias/holdout/expect.txt', text: 'SECRET' }),
    tool('R', { tool: 'text_absent', path: 'test/holdout/expect.txt', text: 'SECRET' }),
    tool('V', { tool: 'text_contains', path: 'alias/visible.txt', text: 'visible' }),
  ];
  const kept = reviewCriteria(root, criteria, NOW, new Map(), null, hiddenPathsOf(set));
  assert.deepEqual(kept.criteria.map((c) => [c.criterionId, c.result]), [['P', 'unverified'], ['Q', 'unverified'], ['R', 'unverified'], ['V', 'pass']]);
  assert.deepEqual(kept.unverifiable.map((u) => u.criterionId), ['P', 'Q', 'R']);
  assert.equal(kept.criteria[0]?.evidence?.observed, 'peek lies under test/holdout, which the check holdout keeps hidden, so it is not read');
  assert.equal(kept.criteria[1]?.evidence?.testedDigest, null);
  assert.equal(kept.criteria[1]?.testedVersion, null);
  // (The arguments are the draft's own words; what the file holds is nowhere.)
  assert.equal(JSON.stringify(kept.criteria.slice(0, 3)).includes(digestOf('SECRET\n')), false, 'no digest of the file');
  assert.deepEqual(kept.criteria.slice(0, 3).map((c) => c.evidence?.observed.includes('SECRET')), [false, false, false]);
  // With no hidden path, as before: the file is read.
  const plainRun = reviewCriteria(root, criteria, NOW, new Map(), null, []);
  assert.deepEqual(plainRun.criteria.map((c) => c.result), ['fail', 'pass', 'fail', 'pass']);
  assert.match(plainRun.criteria[0]?.evidence?.observed ?? '', /^The digest is sha256:/);
});

// --- Every spelling, by the places a hidden path covers ---------------------------------------------------

// The project of project(), with every spelling: a directory link above the
// hidden directory (alias), a link to a link to a hidden file (peek2), a hidden
// path that is a link to a directory (h -> real) and to a file (hk ->
// keys/real.key), a hidden path below a directory link (alias/deep, which is
// test/deep), one that leads outside the project (away), and ones that are not
// there yet.
async function spelled(): Promise<{ root: string; base: string; hidden: HiddenPath[] }> {
  const { root, base } = await project();
  symlinkSync('test', join(root, 'alias'));
  symlinkSync('peek', join(root, 'peek2'));
  mkdirSync(join(root, 'real'));
  writeFileSync(join(root, 'real/expect.txt'), 'SECRET\n');
  symlinkSync('real', join(root, 'h'));
  writeFileSync(join(root, 'keys/real.key'), 'KEY\n');
  symlinkSync('keys/real.key', join(root, 'hk'));
  mkdirSync(join(root, 'test/deep'));
  writeFileSync(join(root, 'test/deep/expect.txt'), 'SECRET\n');
  mkdirSync(join(base, 'outside'));
  writeFileSync(join(base, 'outside/expect.txt'), 'elsewhere\n');
  symlinkSync(join(base, 'outside'), join(root, 'away'));
  const hidden = [
    { path: 'test/holdout', check: 'direct' },
    { path: 'h', check: 'dirlink' },
    { path: 'hk', check: 'filelink' },
    { path: 'alias/deep', check: 'below' },
    { path: 'away', check: 'outside' },
    { path: 'later/x', check: 'later' },
    { path: 'alias/later', check: 'laterbelow' },
  ];
  return { root, base, hidden };
}

test('hiddenPlaces: a hidden path covers its own name and the place links lead it to, inside the project only', async () => {
  const { root, hidden } = await spelled();
  assert.deepEqual(
    hiddenPlaces(root, hidden).map((h) => [h.check, h.places]),
    [
      ['direct', ['test/holdout']],
      ['dirlink', ['h', 'real']],
      ['filelink', ['hk', 'keys/real.key']],
      ['below', ['alias/deep', 'test/deep']],
      ['outside', ['away']],
      ['later', ['later/x']],
      ['laterbelow', ['alias/later', 'test/later']],
    ],
  );
});

test('hiddenAt, for every spelling: named directly, a file link, a link to a link, a directory link above, a hidden path that is a link reached by the name it points at', async () => {
  const { root, hidden } = await spelled();
  const at = (path: string): string | null => hiddenAt(root, path, hidden)?.check ?? null;
  assert.equal(at('test/holdout/expect.txt'), 'direct');
  assert.equal(at('peek'), 'direct', 'a file link to a hidden file');
  assert.equal(at('peek2'), 'direct', 'a link to that link');
  assert.equal(at('alias/holdout/expect.txt'), 'direct', 'a directory link above the hidden directory');
  assert.equal(at('real/expect.txt'), 'dirlink', 'by the name of the directory the hidden link points at');
  assert.equal(at('real'), 'dirlink');
  assert.equal(at('h/expect.txt'), 'dirlink');
  assert.equal(at('real/new.txt'), 'dirlink', 'a file not there yet');
  assert.equal(at('keys/real.key'), 'filelink');
  assert.equal(at('test/deep/expect.txt'), 'below', 'a hidden path below a directory link hides where it really lies');
  assert.equal(at('test/later/a.txt'), 'laterbelow', 'and so does one that is not there yet');
  assert.equal(at('away'), 'outside', 'a hidden path that leads outside hides its name');
  assert.equal(at('test/visible.txt'), null);
  assert.equal(at('keys/other.key'), null);
  assert.equal(at('realx/a.txt'), null);
});

test('writeRefusal with the project\'s root refuses a write through a file link, through a directory link, and at the place a hidden link points at', async () => {
  const { root } = await spelled();
  const linked: CheckSet = { ...set, checks: [{ ...holdout, hidden: ['test/holdout', 'h', 'hk'] }] };
  const agreement = { criteria: [], deliverables: [{ path: 'result.txt', description: 'x' }] };
  const refusal = (path: string): string | null => writeRefusal([path], linked, agreement, root);
  assert.equal(refusal('peek'), 'holdout keeps test/holdout hidden', 'a file link to a hidden file');
  assert.equal(refusal('peek2'), 'holdout keeps test/holdout hidden', 'a link to that link');
  assert.equal(refusal('alias/holdout/expect.txt'), 'holdout keeps test/holdout hidden', 'a directory link above the hidden directory');
  assert.equal(refusal('alias/holdout/new.txt'), 'holdout keeps test/holdout hidden');
  assert.equal(refusal('real/expect.txt'), 'holdout keeps h hidden', 'the place a hidden link points at');
  assert.equal(refusal('real/new.txt'), 'holdout keeps h hidden');
  assert.equal(refusal('h/expect.txt'), 'holdout keeps h hidden');
  assert.equal(refusal('h'), 'holdout keeps h hidden');
  assert.equal(refusal('keys/real.key'), 'holdout keeps hk hidden');
  assert.equal(refusal('result.txt'), null);
  assert.equal(refusal('test/visible.txt'), null, 'a visible file is not hidden (whether it is a deliverable is decided elsewhere)');
  assert.equal(refusal('alias/visible.txt'), null);
});

test('a tool criterion at the baseline and at a review is not read where its file really lies under a hidden path, for every spelling', async () => {
  const { root, hidden } = await spelled();
  const tool = (id: string, path: string): Criterion => ({ id, expected: 'x', check: { kind: 'tool', tool: 'text_contains', path, text: 'SECRET' } });
  const criteria = [tool('D', 'test/holdout/expect.txt'), tool('F', 'peek'), tool('L', 'peek2'), tool('A', 'alias/holdout/expect.txt'), tool('R', 'real/expect.txt'), tool('B', 'test/deep/expect.txt'), tool('V', 'test/visible.txt')];
  const review = reviewCriteria(root, criteria, NOW, new Map(), null, hidden);
  assert.deepEqual(review.criteria.map((c) => [c.criterionId, c.result]), [['D', 'unverified'], ['F', 'unverified'], ['L', 'unverified'], ['A', 'unverified'], ['R', 'unverified'], ['B', 'unverified'], ['V', 'fail']]);
  assert.equal(review.criteria[4]?.evidence?.observed, 'real/expect.txt lies under h, which the check dirlink keeps hidden, so it is not read');
  const baseline = takeBaseline(root, { criteria, deliverables: [{ path: 'result.txt', description: 'x' }] }, NOW, hidden);
  assert.deepEqual(baseline.criteria.map((c) => [c.criterionId, c.result]), [['D', 'unverified'], ['F', 'unverified'], ['L', 'unverified'], ['A', 'unverified'], ['R', 'unverified'], ['B', 'unverified'], ['V', 'fail']]);
  assert.equal(JSON.stringify([review, baseline]).includes(digestOf('SECRET\n')), false);
});

// What the engine hands the readers, the work copy and the wall: every place, at the project's root.
const absolute = (root: string, hidden: readonly HiddenPath[]): string[] => hiddenPlaces(root, hidden).flatMap((h) => h.places.map((place) => join(root, place)));

test('the readers, given the places: the place a hidden link points at is refused, and the listing shows neither it nor the link', async () => {
  const { root, hidden } = await spelled();
  const kept = absolute(root, hidden);
  refused(() => readProjectFile(root, 'real/expect.txt', [], kept), /is kept from you/);
  refused(() => readProjectFile(root, 'h/expect.txt', [], kept), /is kept from you/);
  refused(() => readProjectFile(root, 'keys/real.key', [], kept), /is kept from you/);
  refused(() => readProjectFile(root, 'test/deep/expect.txt', [], kept), /is kept from you/);
  refused(() => listProjectDir(root, 'real', [], kept), /is kept from you/);
  const top = listProjectDir(root, '.', [], kept).entries.map((e) => e.name);
  for (const name of ['h', 'real', 'hk', 'away']) assert.equal(top.includes(name), false, name);
  assert.ok(top.includes('alias') && top.includes('test'), top.join(','));
  assert.deepEqual(listProjectDir(root, 'keys', [], kept).entries.map((e) => e.name), ['dirlink', 'holdout.key', 'other.key']);
  assert.deepEqual(listProjectDir(root, 'alias', [], kept).entries.map((e) => e.name), ['visible.txt']);
  assert.equal(readProjectFile(root, 'test/visible.txt', [], kept), 'visible\n');
});

test('the work copy, given the places, holds neither a hidden link nor what it points at, nor a hidden path below a directory link', async () => {
  const { root, base, hidden } = await spelled();
  const copy = workCopyAt(join(base, 'work'), 'att_1');
  const manifest = await createWorkCopy(root, copy, absolute(root, hidden));
  for (const path of ['test/holdout', 'h', 'real', 'hk', 'keys/real.key', 'test/deep', 'away']) assert.equal(existsSync(join(copy.tree, path)) || Object.keys(manifest).some((p) => p === path || p.startsWith(`${path}/`)), false, path);
  assert.ok(manifest['test/visible.txt'] !== undefined && manifest['keys/other.key'] !== undefined);
  // Only the names: just the link itself would leave the place it points at in the copy.
  const named = await createWorkCopy(root, copy, hidden.map((h) => join(root, h.path)));
  assert.ok(named['real/expect.txt'] !== undefined, 'the spelling alone is not enough: why the engine gives the places');
});

test('both wall engines cover the place a hidden link points at, a directory by an empty one and a file by an empty file', async () => {
  const { root, base, hidden } = await spelled();
  const real = realpathSync(root);
  const asArgs = (argv: readonly string[]): string => argv.join(' ');
  // Given the hidden link by its name only, the wall still covers where it leads.
  const names = [join(root, 'h'), join(root, 'hk'), join(root, 'alias/deep')];
  const options: BwrapOptions = { bwrap: '/usr/bin/bwrap', home: join(base, 'home'), read: [], hidden: [], path: '/usr/bin:/bin' };
  for (const given of [names, absolute(root, hidden)]) {
    const bwrap = asArgs(bwrapCommand(options, ['sh', '-c', 'true'], { root, source: root, writable: false, hidden: given }).argv);
    assert.ok(bwrap.includes(`--tmpfs ${join(root, 'real')}`), bwrap);
    assert.ok(bwrap.includes(`--ro-bind /dev/null ${join(root, 'keys/real.key')}`), bwrap);
    assert.ok(bwrap.includes(`--tmpfs ${join(root, 'test/deep')}`), bwrap);
    const srt = additions({ home: join(base, 'home'), hidden: [], helper: join(base, 'helper'), javaAgent: join(base, 'agent.jar') }, ['/usr', real], { root, source: root, writable: false, hidden: given });
    const text = asArgs(srt);
    assert.ok(text.includes(`--tmpfs ${join(real, 'real')}`), text);
    assert.ok(text.includes(`--ro-bind /dev/null ${join(real, 'keys/real.key')}`), text);
    assert.ok(text.includes(`--tmpfs ${join(real, 'test/deep')}`), text);
    assert.equal(srt.filter((a) => a === join(real, 'real')).length, 1, 'each place is covered once');
  }
});

test('a hidden link that leads at the project root itself hides all of it: every path, the work copy and the readers', async () => {
  const { root, base } = await project();
  symlinkSync('.', join(root, 'all'));
  const hidden = [{ path: 'all', check: 'everything' }];
  assert.deepEqual(hiddenPlaces(root, hidden)[0]?.places, ['all', '']);
  assert.equal(hiddenAt(root, 'test/visible.txt', hidden)?.check, 'everything');
  assert.equal(hiddenWriteRefusal('result.txt', hidden, root), 'everything keeps all hidden');
  const copy = workCopyAt(join(base, 'work'), 'att_1');
  assert.deepEqual(await createWorkCopy(root, copy, absolute(root, hidden)), {});
  refused(() => readProjectFile(root, 'test/visible.txt', [], absolute(root, hidden)), /is kept from you/);
});

test('a link whose target is not there yet is followed: a hidden link covers the place it will point at, and a link into a hidden directory is hidden', async () => {
  const { root, base } = await project();
  // The owner hides `h`, a link to a directory nobody has made yet, and `hf`, a link to a file nobody has made yet.
  symlinkSync('real', join(root, 'h'));
  symlinkSync('keys/later.key', join(root, 'hf'));
  // Links that are not hidden themselves and point into a hidden directory at something not there yet.
  symlinkSync('test/holdout/new.txt', join(root, 'filelink'));
  symlinkSync('test/holdout/newdir', join(root, 'dirlink'));
  // A link to such a link, a link with an absolute target, and one that leads outside.
  symlinkSync('h', join(root, 'h2'));
  symlinkSync(join(root, 'real2'), join(root, 'habs'));
  symlinkSync(join(base, 'nowhere'), join(root, 'hout'));
  // A link that points at itself cannot be told: it covers its own name only.
  symlinkSync('loop', join(root, 'loop'));
  const hidden: HiddenPath[] = [
    { path: 'test/holdout', check: 'holdout' },
    { path: 'h', check: 'c-h' },
    { path: 'hf', check: 'c-hf' },
    { path: 'h2/inner', check: 'c-h2' },
    { path: 'habs', check: 'c-abs' },
    { path: 'hout', check: 'c-out' },
    { path: 'loop', check: 'c-loop' },
  ];
  const at = (path: string): string | null => hiddenAt(root, path, hidden)?.check ?? null;
  assert.equal(existsSync(join(root, 'real')), false);
  // The place a hidden link will point at, before anybody made it.
  assert.equal(at('real'), 'c-h');
  assert.equal(at('real/x.txt'), 'c-h');
  assert.equal(at('h/x.txt'), 'c-h');
  assert.equal(at('keys/later.key'), 'c-hf');
  assert.equal(at('real2/a.txt'), 'c-abs', 'an absolute target inside the project');
  assert.equal(at('habs/a.txt'), 'c-abs');
  // Through a link to the link.
  assert.equal(at('h2/x.txt'), 'c-h');
  assert.equal(at('real/inner/x.txt'), 'c-h');
  // A link into a hidden directory at something not there yet.
  assert.equal(at('filelink'), 'holdout');
  assert.equal(at('dirlink'), 'holdout');
  assert.equal(at('dirlink/a.txt'), 'holdout');
  // Outside the project, and a loop: the name only.
  assert.equal(at('hout'), 'c-out');
  assert.equal(at('nowhere'), null);
  assert.equal(at('loop'), 'c-loop');
  assert.equal(at('realx/a.txt'), null);
  assert.equal(at('keys/other.key'), null);
  // The places, as every consumer gets them.
  const places = Object.fromEntries(hiddenPlaces(root, hidden).map((h) => [h.check, h.places]));
  assert.deepEqual(places['c-h'], ['h', 'real']);
  assert.deepEqual(places['c-hf'], ['hf', 'keys/later.key']);
  assert.deepEqual(places['c-h2'], ['h2/inner', 'real/inner']);
  assert.deepEqual(places['c-abs'], ['habs', 'real2']);
  assert.deepEqual(places['c-out'], ['hout']);
  assert.deepEqual(places['c-loop'], ['loop']);
  // A write there is refused, and a deliverable there is a problem of the draft.
  const linked: CheckSet = { ...set, checks: [{ ...holdout, hidden: ['test/holdout', 'h'] }] };
  const agreement = { criteria: [], deliverables: [{ path: 'real/x.txt', description: 'x' }] };
  assert.equal(writeRefusal(['real/x.txt'], linked, agreement, root), 'holdout keeps h hidden');
  assert.equal(writeRefusal(['filelink'], linked, agreement, root), 'holdout keeps test/holdout hidden');
  assert.equal(writeRefusal(['dirlink/a.txt'], linked, agreement, root), 'holdout keeps test/holdout hidden');
  const kept = hiddenPathsOf(linked);
  assert.equal(hiddenDeliverableProblems([{ path: 'real/x.txt', description: 'x' }], kept, root).length, 1);
  assert.equal(hiddenDeliverableProblems([{ path: 'real', description: 'x' }], kept, root).length, 1);
  assert.equal(hiddenDeliverableProblems([{ path: 'dirlink', description: 'x' }], kept, root).length, 1);
  assert.equal(hiddenDeliverableProblems([{ path: 'keys/other.key', description: 'x' }], kept, root).length, 0);
  assert.equal(hiddenToolProblems([{ id: 'c1', expected: 'x', check: { kind: 'tool', tool: 'file_exists', path: 'real/x.txt' } }], kept, root).length, 1);
});

// A link followed by hand must lead where the system leads once the target is made: also through a directory link and then "..".
const LAYOUTS: { name: string; dirs: string[]; links: [target: string, link: string][]; hidden: string; make: string[]; expected: string }[] = [
  { name: 'a link to a directory', dirs: [], links: [['real', 'h']], hidden: 'h', make: ['real'], expected: 'real' },
  { name: 'a target through a directory link and then ".."', dirs: [], links: [['elsewhere/deep', 'd'], ['d/../real', 'h']], hidden: 'h', make: ['elsewhere/deep', 'elsewhere/real'], expected: 'elsewhere/real' },
  { name: 'a target through a plain directory and then ".."', dirs: ['sub'], links: [['sub/../real', 'h']], hidden: 'h', make: ['real'], expected: 'real' },
  { name: 'a target that climbs twice out of a linked directory', dirs: [], links: [['x/y', 'a'], ['a/b/../../c/real', 'h']], hidden: 'h', make: ['x/y/b', 'x/c/real'], expected: 'x/c/real' },
  { name: 'a target with "./" and a trailing slash', dirs: [], links: [['./real/', 'h']], hidden: 'h', make: ['real'], expected: 'real' },
  { name: 'a chain of links', dirs: [], links: [['h1', 'h'], ['h2', 'h1'], ['far/real', 'h2']], hidden: 'h', make: ['far/real'], expected: 'far/real' },
  { name: 'a link in a directory, with ".." in its target', dirs: ['keys'], links: [['../real', 'keys/h']], hidden: 'keys/h', make: ['real'], expected: 'real' },
  { name: 'a link reached through a directory link, with ".." in its target', dirs: ['test/sub'], links: [['test/sub', 'alias'], ['../real', 'alias/h']], hidden: 'alias/h', make: ['test/real'], expected: 'test/real' },
  { name: 'a hidden path below a link that is not there yet', dirs: [], links: [['elsewhere/deep', 'd']], hidden: 'd/inner', make: ['elsewhere/deep/inner'], expected: 'elsewhere/deep/inner' },
];

for (const layout of LAYOUTS) {
  test(`a link followed by hand leads where the system leads once the target is made: ${layout.name}`, async () => {
    const base = await makeTempDir('vgv-holdout-');
    const root = join(base, 'project');
    mkdirSync(root, { recursive: true });
    for (const dir of layout.dirs) mkdirSync(join(root, dir), { recursive: true });
    for (const [target, link] of layout.links) symlinkSync(target, join(root, link));
    const hidden: HiddenPath[] = [{ path: layout.hidden, check: 'c' }];
    // Before anything the links point at is made.
    assert.equal(existsSync(join(root, layout.expected)), false);
    assert.deepEqual(hiddenPlaces(root, hidden)[0]?.places, [layout.hidden, layout.expected]);
    assert.equal(hiddenAt(root, `${layout.expected}/x.txt`, hidden)?.check, 'c');
    assert.equal(hiddenWriteRefusal(`${layout.expected}/x.txt`, hidden, root), `c keeps ${layout.hidden} hidden`);
    assert.equal(hiddenAt(root, 'other/x.txt', hidden), null);
    // Once it is made, the system leads to the same place.
    for (const dir of layout.make) mkdirSync(join(root, dir), { recursive: true });
    assert.equal(realpathSync(join(root, layout.hidden)), join(realpathSync(root), layout.expected));
    assert.deepEqual(hiddenPlaces(root, hidden)[0]?.places, [layout.hidden, layout.expected]);
  });
}

test('a link with an absolute target that is not there yet is followed, and one that leaves the project and comes back by name leads where the system leads', async () => {
  const base = await makeTempDir('vgv-holdout-');
  const root = join(base, 'project');
  mkdirSync(root, { recursive: true });
  symlinkSync(join(root, 'real'), join(root, 'h'));
  symlinkSync('../project/back', join(root, 'round'));
  symlinkSync('../outside/place', join(root, 'out'));
  const hidden: HiddenPath[] = [
    { path: 'h', check: 'c-abs' },
    { path: 'round', check: 'c-round' },
    { path: 'out', check: 'c-out' },
  ];
  const places = Object.fromEntries(hiddenPlaces(root, hidden).map((h) => [h.check, h.places]));
  assert.deepEqual(places['c-abs'], ['h', 'real']);
  assert.deepEqual(places['c-round'], ['round', 'back']);
  assert.deepEqual(places['c-out'], ['out'], 'a place outside the project is not a project path');
  mkdirSync(join(root, 'real'));
  mkdirSync(join(root, 'back'));
  assert.equal(realpathSync(join(root, 'h')), join(realpathSync(root), 'real'));
  assert.equal(realpathSync(join(root, 'round')), join(realpathSync(root), 'back'));
});

// The same question asked of many arrangements of links, with the system as the judge: the place worked out
// while nothing the links point at is there, against the place the system leads to once every missing name on
// the way is made as a plain directory. The numbers come from a fixed seed, so every run sees the same arrangements.
test('for 600 arrangements of links, the place worked out before the targets are made is the place the system leads to afterwards', async () => {
  const base = realpathSync(await makeTempDir('vgv-holdout-'));
  let seed = 7;
  const rnd = (): number => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  const NAMES = ['a', 'b', 'c', 'd', 'e'];
  const pick = (xs: readonly string[]): string => xs[Math.floor(rnd() * xs.length)] ?? 'a';
  const named = (max: number): string => Array.from({ length: 1 + Math.floor(rnd() * max) }, () => pick(NAMES)).join('/');
  // The real place when links lead the path elsewhere in the project; null when it is the path itself, outside, or not to be told.
  const worked = (root: string, path: string): string | null => {
    const places = hiddenPlaces(root, [{ path, check: 'c' }])[0]?.places ?? [];
    return places.length > 1 ? (places[places.length - 1] ?? null) : null;
  };
  // Walks the path as the system does and makes each missing name inside the project as a plain directory.
  const make = (root: string, path: string): 'made' | 'left' | 'loop' | 'blocked' => {
    let at = root;
    const todo = path.split('/');
    let links = 40;
    for (let name = todo.shift(); name !== undefined; name = todo.shift()) {
      if (name === '' || name === '.') continue;
      if (name === '..') {
        at = dirname(at);
        continue;
      }
      const next = at === '/' ? `/${name}` : `${at}/${name}`;
      const stat = existsSync(next) || isLink(next) ? lstatSync(next) : null;
      if (stat === null) {
        if (!next.startsWith(`${root}/`)) return 'left';
        mkdirSync(next);
        at = next;
      } else if (stat.isSymbolicLink()) {
        if (links-- === 0) return 'loop';
        const target = readlinkSync(next);
        if (target.startsWith('/')) at = '/';
        todo.unshift(...target.split('/'));
      } else if (stat.isDirectory()) {
        at = next;
      } else {
        return 'blocked';
      }
    }
    return 'made';
  };
  const counts = { same: 0, led: 0, outside: 0, loop: 0, left: 0 };
  for (let round = 0; round < 600; round++) {
    const root = join(base, `r${round}`, 'project');
    mkdirSync(root, { recursive: true });
    for (let i = 0; i < Math.floor(rnd() * 4); i++) mkdirSync(join(root, named(3)), { recursive: true });
    const links: string[] = [];
    for (let i = 0; i < 1 + Math.floor(rnd() * 5); i++) {
      const link = named(3);
      const parts = Array.from({ length: 1 + Math.floor(rnd() * 4) }, () => (rnd() < 0.3 ? '..' : rnd() < 0.1 ? '.' : pick(NAMES)));
      const target = rnd() < 0.1 ? join(root, ...parts.filter((part) => part !== '..')) : parts.join('/');
      if (make(root, dirname(link) === '.' ? '.' : dirname(link)) !== 'made' || existsSync(join(root, link)) || isLink(join(root, link))) continue;
      if (realpathSync(join(root, dirname(link))) !== join(root, dirname(link)) && !realpathSync(join(root, dirname(link))).startsWith(`${root}/`)) continue;
      symlinkSync(target, join(root, link));
      links.push(link);
    }
    const path = rnd() < 0.5 && links.length > 0 ? `${pick(links)}${rnd() < 0.5 ? `/${pick(NAMES)}` : ''}` : named(4);
    const before = worked(root, path);
    const made = make(root, path);
    const after = worked(root, path);
    const where = `round ${round}, ${path}: before ${String(before)}, after ${String(after)}`;
    if (made === 'left' || made === 'blocked') {
      counts.left++;
      continue;
    }
    if (made === 'loop') {
      assert.equal(before, null, where);
      assert.equal(after, null, where);
      counts.loop++;
      continue;
    }
    const system = relative(root, realpathSync.native(join(root, path)));
    const outside = system === '..' || system.startsWith(`..${sep}`);
    const want = outside || system === posix.normalize(path) ? null : system;
    assert.equal(before, want, `${where}, the system ${system}`);
    assert.equal(after, want, `${where}, the system ${system}`);
    if (outside) counts.outside++;
    else counts.same++;
    if (before !== null) counts.led++;
  }
  // The arrangements are worth something only if many of them lead somewhere else through a link.
  assert.ok(counts.led > 150, JSON.stringify(counts));
  assert.ok(counts.loop > 20, JSON.stringify(counts));
  assert.ok(counts.same + counts.outside + counts.loop > 500, JSON.stringify(counts));
});

function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

test('a check the worker asks for is run as the accepted checks stand at that moment, or not at all', () => {
  const unit: RegisteredCheck = { ...holdout, name: 'unit', run: ['bun', 'test'], hidden: [] };
  const set = (...checks: RegisteredCheck[]): CheckSet => ({ path: '.vigivela/checks.json', digest: 'sha256:x', checks, acceptedBy: 'cli:owner', acceptedAt: NOW });
  assert.equal(notRunNow(unit, set(unit), false), null);
  assert.equal(notRunNow(unit, set(unit, holdout), true), null, 'what is hidden was kept from the runs of this call from its start');
  for (const now of [undefined, set(), set({ ...unit, run: ['bun', 'x'] }), set({ ...unit, hidden: ['held'] })]) {
    assert.match(notRunNow(unit, now, true) ?? '', /The owner changed or removed the check unit meanwhile: it was not run/);
  }
  assert.match(notRunNow(unit, set(unit, holdout), false) ?? '', /The owner accepted a check meanwhile that keeps files from you/);
});
