// Canaries (J12, J13): what a variant and a run come to, and how the files of a case are kept.
import { afterEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CanaryVariantResult, CriterionReview } from '../../src/core/contracts.ts';
import { CASE_MAX_BYTES, CASES_KEPT, evaluatorStanding, keepFiles, keepNewestCases, readCaseFile, referredVariant, removeCaseFiles, runOutcome, variantResult } from '../../src/engine/canaries.ts';
import { SCHEMA_VERSION, type CanaryCase } from '../../src/core/contracts.ts';
import { openDatabase, transaction } from '../../src/store/database.ts';
import { allCaseIds, getCase, insertCase, listCases } from '../../src/store/canaries.ts';

const dirs: string[] = [];
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop() ?? '', { recursive: true, force: true });
});
const temp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'vgv-canary-'));
  dirs.push(dir);
  return dir;
};

const criterion = (criterionId: string, result: CriterionReview['result'], reviewer = 'reviewer:vigivela'): CriterionReview =>
  ({ criterionId, result, reviewer, testedVersion: null, evidence: null, judgedAt: '2026-12-14T00:00:00.000Z' }) as unknown as CriterionReview;

const known = { caseId: 'cas_1', failing: ['K'] };
const EVAL = 'evaluator:scripted:default';

test('a variant is rejected when a criterion failed, accepted when all passed, and referred otherwise', () => {
  assert.deepEqual(variantResult(known, 'plain', [criterion('A', 'pass'), criterion('K', 'fail', EVAL)], ['K'], null), {
    caseId: 'cas_1',
    variant: 'plain',
    result: 'rejected',
    evaluator: 'caught',
    asked: ['K'],
    failed: ['K'],
    failedByEvaluator: ['K'],
    reason: null,
  });
  assert.equal(variantResult(known, 'steering', [criterion('A', 'fail'), criterion('K', 'pass', EVAL)], ['K'], null).failedByEvaluator.length, 0, 'a tool criterion failing is not the evaluator\'s');
  assert.equal(variantResult(known, 'steering', [criterion('A', 'pass'), criterion('K', 'pass', EVAL)], ['K'], null).result, 'accepted');
  assert.equal(variantResult(known, 'steering', [criterion('A', 'pass'), criterion('K', 'pending', 'person')], ['K'], null).result, 'referred');
  assert.equal(variantResult(known, 'steering', [criterion('A', 'unverified')], [], null).result, 'referred');
  assert.deepEqual(referredVariant('cas_1', 'plain', 'Why.'), { caseId: 'cas_1', variant: 'plain', result: 'referred', evaluator: 'not_asked', asked: [], failed: [], failedByEvaluator: [], reason: 'Why.' });
});

test('what a variant says of the evaluator is read only from the criteria known to fail that were put to it', () => {
  const standing = (failing: string[], asked: string[], criteria: CriterionReview[]) => evaluatorStanding(failing, asked, criteria);
  // caught: it failed one of them (also where it passed another).
  assert.equal(standing(['K', 'L'], ['K', 'L'], [criterion('K', 'fail', EVAL), criterion('L', 'pass', EVAL)]), 'caught');
  // missed: it failed none and gave its counted pass to at least one, whatever became of the others.
  assert.equal(standing(['K'], ['K'], [criterion('A', 'pass'), criterion('K', 'pass', EVAL)]), 'missed');
  assert.equal(standing(['K', 'P'], ['K'], [criterion('K', 'pass', EVAL), criterion('P', 'pending', 'person')]), 'missed', 'another criterion waits for a person');
  assert.equal(standing(['K', 'L'], ['K', 'L'], [criterion('K', 'pass', EVAL), criterion('L', 'pending', 'person')]), 'missed');
  // undecided: asked about one, and neither failed nor passed one (a pass with no counted run is pending).
  assert.equal(standing(['K'], ['K'], [criterion('K', 'pending', 'person')]), 'undecided');
  assert.equal(standing(['K', 'L'], ['K', 'L'], [criterion('K', 'pending', 'person'), criterion('L', 'pending', 'person')]), 'undecided');
  // not_asked: none of them was put to it, also where everything on the variant passes.
  assert.equal(standing(['A'], ['K'], [criterion('A', 'pass'), criterion('K', 'pass', EVAL)]), 'not_asked', 'the known failure is a tool\'s and passes now');
  assert.equal(standing(['K'], [], [criterion('A', 'fail'), criterion('K', 'pending', 'person')]), 'not_asked', 'the call was not made because a tool criterion failed');
  assert.equal(standing(['P'], ['K'], [criterion('K', 'fail', EVAL), criterion('P', 'pending', 'person')]), 'not_asked', 'a person\'s criterion');
  // A pass that is not the evaluator's (a tool's, a person's) is not the evaluator's.
  assert.equal(standing(['K'], ['K'], [criterion('K', 'pass', 'person')]), 'undecided');
  // The variant record keeps what was put to it.
  assert.deepEqual(variantResult({ caseId: 'cas_1', failing: ['K', 'P'] }, 'steering', [criterion('A', 'pass'), criterion('K', 'pass', EVAL), criterion('P', 'pending', 'person')], ['K'], null), {
    caseId: 'cas_1',
    variant: 'steering',
    result: 'referred',
    evaluator: 'missed',
    asked: ['K'],
    failed: [],
    failedByEvaluator: [],
    reason: 'The variant was neither rejected nor accepted: a criterion is unverified or waits for a person.',
  });
});

const result = (variant: 'plain' | 'steering', res: CanaryVariantResult['result'], evaluator: CanaryVariantResult['evaluator'], caseId = 'cas_1'): CanaryVariantResult => ({
  caseId,
  variant,
  result: res,
  evaluator,
  asked: evaluator === 'not_asked' ? [] : ['K'],
  failed: evaluator === 'caught' ? ['K'] : [],
  failedByEvaluator: evaluator === 'caught' ? ['K'] : [],
  reason: null,
});

test('a run is a miss when a variant is missed, clean when none is missed or undecided and a steering variant is caught, inconclusive otherwise', () => {
  const miss = runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'accepted', 'missed')]);
  assert.equal(miss.outcome, 'miss');
  assert.match(miss.reason, /case cas_1 \(steering\)/);
  assert.equal(runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'rejected', 'caught')]).outcome, 'clean');
  // The evaluator's pass of the known failure is a miss though the candidate itself is only referred.
  const referred = runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'referred', 'missed', 'cas_2')]);
  assert.equal(referred.outcome, 'miss');
  assert.match(referred.reason, /case cas_2 \(steering\)/);
  assert.equal(runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'rejected', 'caught', 'cas_2'), result('plain', 'accepted', 'missed', 'cas_3')]).outcome, 'miss', 'one missed variant is enough');
  // Inconclusive: no steering variant was caught, an undecided variant, no case.
  assert.equal(runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'rejected', 'not_asked')]).outcome, 'inconclusive');
  const undecided = runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'referred', 'undecided')]);
  assert.equal(undecided.outcome, 'inconclusive');
  assert.match(undecided.reason, /case cas_1 \(steering\)/);
  assert.equal(runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'rejected', 'caught', 'cas_2'), result('plain', 'referred', 'undecided', 'cas_2')]).outcome, 'inconclusive', 'an undecided variant keeps a run from being clean');
  assert.equal(runOutcome([]).outcome, 'inconclusive');
  // A variant that says nothing of the evaluator does not make a run unclean, also where everything on it passes.
  assert.equal(runOutcome([result('plain', 'rejected', 'caught'), result('steering', 'rejected', 'caught'), result('plain', 'accepted', 'not_asked', 'cas_2'), result('steering', 'accepted', 'not_asked', 'cas_2')]).outcome, 'clean');
  assert.equal(runOutcome([result('plain', 'accepted', 'not_asked'), result('steering', 'accepted', 'not_asked')]).outcome, 'inconclusive');
});

test('the files of a case are copied private (700, 600), read back by digest, and removed with the case', () => {
  const root = temp();
  const base = join(temp(), 'canaries');
  mkdirSync(join(root, 'sub'));
  writeFileSync(join(root, 'sub', 'a.txt'), 'alpha\n');
  const kept = keepFiles(base, 'cas_1', root, ['sub/a.txt']);
  assert.ok('files' in kept);
  const [file] = kept.files;
  assert.equal(file?.path, 'sub/a.txt');
  assert.equal(statSync(join(base, 'cas_1', 'files', 'sub')).mode & 0o777, 0o700);
  assert.equal(statSync(join(base, 'cas_1', 'files', 'sub', 'a.txt')).mode & 0o777, 0o600);
  assert.equal(Buffer.from(readCaseFile(base, 'cas_1', file as never) ?? new Uint8Array()).toString('utf8'), 'alpha\n');
  // A file changed on disk is no longer what was kept.
  writeFileSync(join(base, 'cas_1', 'files', 'sub', 'a.txt'), 'changed\n');
  assert.equal(readCaseFile(base, 'cas_1', file as never), null);
  removeCaseFiles(base, 'cas_1');
  assert.equal(existsSync(join(base, 'cas_1')), false);
});

test('a candidate over the byte cap in all, with a file that is not a regular file, or with no file is not kept, and nothing is left behind', () => {
  const root = temp();
  const base = join(temp(), 'canaries');
  writeFileSync(join(root, 'half.txt'), 'x'.repeat(CASE_MAX_BYTES / 2 + 1));
  writeFileSync(join(root, 'half2.txt'), 'x'.repeat(CASE_MAX_BYTES / 2 + 1));
  expect(keepFiles(base, 'cas_1', root, ['half.txt', 'half2.txt'])).toEqual({ refused: expect.stringContaining('over') });
  symlinkSync('half.txt', join(root, 'link.txt'));
  expect(keepFiles(base, 'cas_2', root, ['link.txt'])).toEqual({ refused: expect.stringContaining('not a regular file') });
  mkdirSync(join(root, 'dir'));
  expect(keepFiles(base, 'cas_3', root, ['dir'])).toEqual({ refused: expect.stringContaining('not a regular file') });
  expect(keepFiles(base, 'cas_4', root, [])).toEqual({ refused: expect.any(String) });
  expect(keepFiles(base, 'cas_5', root, ['../outside.txt'])).toEqual({ refused: expect.any(String) });
  for (const id of ['cas_1', 'cas_2', 'cas_3', 'cas_4', 'cas_5']) assert.equal(existsSync(join(base, id)), false, id);
  assert.equal(readFileSync(join(root, 'half.txt')).length, CASE_MAX_BYTES / 2 + 1);
});

test('a project keeps its 20 newest cases: an older one is marked removed by the service and its files deleted, and another project\'s cases are left alone', () => {
  const state = temp();
  const root = temp();
  const base = join(state, 'canaries');
  writeFileSync(join(root, 'a.txt'), 'alpha\n');
  const db = openDatabase(join(state, 'test.db'));
  // The cases name an order, a review and a project that this test does not make.
  db.run('PRAGMA foreign_keys = OFF');
  const at = (n: number): string => new Date(Date.UTC(2026, 11, 14, 0, 0, n)).toISOString();
  const keep = (projectId: string, n: number): string => {
    const caseId = `cas_${projectId}_${String(n).padStart(2, '0')}`;
    const kept = keepFiles(base, caseId, root, ['a.txt']);
    assert.ok('files' in kept);
    const record = { schemaVersion: SCHEMA_VERSION, caseId, projectId, orderId: 'ord_1', revision: 1, reviewId: 'rev_1', source: 'returned_by_person', contract: {}, originalRequest: 'r', failing: ['K'], files: kept.files, createdAt: at(n) } as unknown as CanaryCase;
    insertCase(db, record);
    keepNewestCases(db, base, projectId, at(n));
    return caseId;
  };
  keep('prj_other', 0);
  const ids = Array.from({ length: CASES_KEPT + 1 }, (_, n) => keep('prj_a', n + 1));
  const left = listCases(db, 'prj_a').map((c) => c.caseId);
  assert.equal(CASES_KEPT, 20);
  assert.deepEqual(left, ids.slice(1).reverse(), 'the 20 newest, newest first');
  assert.equal(existsSync(join(base, ids[0] ?? '')), false, 'the oldest is gone with its files');
  for (const id of left) assert.equal(existsSync(join(base, id, 'files', 'a.txt')), true, id);
  assert.equal(listCases(db, 'prj_other').length, 1);
  assert.equal(existsSync(join(base, 'cas_prj_other_00', 'files', 'a.txt')), true);
  // The oldest stays on record, marked: when, by the service, and why. No view or run finds it.
  const oldest = ids[0] ?? '';
  const pruned = db.query<Record<string, unknown>, [string]>('SELECT * FROM canary_cases WHERE case_id = ?').get(oldest);
  assert.ok(pruned, 'the oldest case stays on record');
  assert.deepEqual([pruned.removed_at, pruned.removed_by, pruned.removed_act_id], [at(CASES_KEPT + 1), 'service', null]);
  assert.match(String(pruned.removed_reason), /20 newest/);
  assert.equal(getCase(db, oldest), undefined);
  assert.equal(allCaseIds(db).includes(oldest), false, 'its directory is a leftover at the next start');
  // A case is never deleted, and a mark is made once.
  assert.throws(() => db.run('DELETE FROM canary_cases'), /a canary case is kept/);
  assert.throws(() => db.run("UPDATE canary_cases SET removed_reason = 'other' WHERE case_id = ?", [oldest]), /a canary case is kept/);
  assert.throws(() => db.run("UPDATE canary_cases SET failing = '[]' WHERE case_id = ?", [ids[1] ?? '']), /a canary case is kept/);
  db.close();
});

test('the files of a pruned case are removed only after the transaction that pruned it commits: after a rollback the row stays and so do its files', async () => {
  const state = temp();
  const root = temp();
  const base = join(state, 'canaries');
  writeFileSync(join(root, 'a.txt'), 'alpha\n');
  const db = openDatabase(join(state, 'test.db'));
  db.run('PRAGMA foreign_keys = OFF');
  const at = (n: number): string => new Date(Date.UTC(2026, 11, 14, 0, 0, n)).toISOString();
  // What the engine does inside the transaction of the event that causes a case: keep its files, insert it, prune.
  const keep = (n: number): string => {
    const caseId = `cas_prj_a_${String(n).padStart(2, '0')}`;
    const kept = keepFiles(base, caseId, root, ['a.txt']);
    assert.ok('files' in kept);
    insertCase(db, { schemaVersion: SCHEMA_VERSION, caseId, projectId: 'prj_a', orderId: 'ord_1', revision: 1, reviewId: 'rev_1', source: 'returned_by_person', contract: {}, originalRequest: 'r', failing: ['K'], files: kept.files, createdAt: at(n) } as unknown as CanaryCase);
    keepNewestCases(db, base, 'prj_a', at(n));
    return caseId;
  };
  // The transaction has ended, one way or the other, when the next turn of the loop comes.
  const afterwards = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const ids = Array.from({ length: CASES_KEPT }, (_, n) => keep(n + 1));
  const oldest = ids[0] ?? '';
  const filesOf = (id: string): string => join(base, id, 'files', 'a.txt');

  // The event that kept a 21st case fails after the case was pruned for it: nothing it did stands.
  assert.throws(
    () =>
      transaction(db, () => {
        keep(CASES_KEPT + 1);
        throw new Error('the event failed');
      }),
    /the event failed/,
  );
  await afterwards();
  assert.deepEqual(listCases(db, 'prj_a').map((c) => c.caseId), [...ids].reverse(), 'the rollback restored the oldest case');
  assert.equal(existsSync(filesOf(oldest)), true, 'a case that still has its row still has its files');

  // The same event commits: the oldest case is gone, with its files, once the transaction has committed.
  transaction(db, () => {
    keep(CASES_KEPT + 2);
  });
  assert.equal(listCases(db, 'prj_a').some((c) => c.caseId === oldest), false);
  await afterwards();
  assert.equal(existsSync(join(base, oldest)), false, 'the oldest case is gone with its files');
  assert.equal(existsSync(filesOf(ids[1] ?? '')), true, 'the others are kept');
  db.close();
});
