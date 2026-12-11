// One candidate can be reviewed more than once. A review that could not check
// a criterion is repeated once the person has resolved the cause and retries;
// a person who is asked for a judgment can have the files reviewed again as
// they are now. Every review stays on record; none replaces another.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderStatus } from '../../src/core/contracts.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { Database } from 'bun:sqlite';
import { cleanup, queryDb, runCli } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const RESULT = 'the result\n';

interface ReviewRow {
  review_id: string;
  attempt_id: string;
  sequence: number;
}

function reviewRows(d: Drill, orderId: string): ReviewRow[] {
  return queryDb<ReviewRow>(d.sb, 'SELECT review_id, attempt_id, sequence FROM reviews WHERE order_id = ? ORDER BY sequence', orderId);
}

test('retry after a review that could not check a criterion reviews the same candidate again', async () => {
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              criteria: [
                { id: 'A', expected: 'result.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'result.txt' } },
                { id: 'L', expected: 'the log says done', check: { kind: 'tool', tool: 'text_contains', path: 'out/log.txt', text: 'done' } },
              ],
            }),
          },
        ],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: RESULT }] }],
      },
    ]),
  );
  // out/ leads outside the project, so nothing under it can be checked.
  await mkdir(join(d.sb.base, 'elsewhere'));
  await writeFile(join(d.sb.base, 'elsewhere', 'log.txt'), 'done\n');
  await symlink(join(d.sb.base, 'elsewhere'), join(d.project, 'out'));

  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'unverifiable_criteria');
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.deepEqual(
    blocked.latestReview?.criteria.map((c) => [c.criterionId, c.result]),
    [['A', 'pass'], ['L', 'unverified']],
  );

  // The person resolves the cause: out/ becomes a directory inside the project.
  await rm(join(d.project, 'out'));
  await mkdir(join(d.project, 'out'));
  await writeFile(join(d.project, 'out', 'log.txt'), 'done\n');
  await decideOk(d, 'retry', orderId, blocked.stateVersion);

  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.doesNotMatch(d.service.log(), /engine error/);

  const rows = reviewRows(d, orderId);
  assert.deepEqual(rows.map((r) => r.sequence), [1, 2]);
  assert.equal(rows[0]?.attempt_id, rows[1]?.attempt_id, 'both reviews are of the one candidate');
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 1, 'no new attempt ran');

  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.firstDelivery?.reviewId, rows[0]?.review_id);
  assert.deepEqual([r.firstDelivery?.passed, r.firstDelivery?.total], [1, 2]);
  assert.equal(r.firstDelivery?.criteria.find((c) => c.criterionId === 'L')?.result, 'unverified', 'the first review is kept as it was');
  assert.equal(r.finalReview?.reviewId, rows[1]?.review_id);
  assert.deepEqual([r.finalReview?.passed, r.finalReview?.total], [2, 2]);
  assert.equal(r.finalReview?.criteria.find((c) => c.criterionId === 'L')?.testedVersion, digestOf('done\n'));
  // Both reviews name the candidate they read, so the second is seen to repeat the first.
  assert.deepEqual([r.firstDelivery?.attempt, r.firstDelivery?.candidate], [1, 1]);
  assert.deepEqual([r.finalReview?.attempt, r.finalReview?.candidate], [2, 1]);
  assert.equal(r.timing.retries, 1);
  assert.equal(r.interventions.reworks, 0, 'a second review is not rework');
});

const REVIEWED = 'v1 is out.\n';
const EDITED = 'v1 is out. Thank you for waiting.\n';
const BROKEN = 'coming soon\n';
const REWORKED = 'v1 is out, again.\n';

// An order that waits for a person's judgment of note.md.
async function awaitingJudgment(): Promise<{ d: Drill; orderId: string; judging: OrderStatus }> {
  const d = await setup(
    script([
      {
        match: 'release note',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [{ path: 'note.md', description: 'The release note.' }],
              criteria: [
                { id: 'V', expected: 'note.md names the version', check: { kind: 'tool', tool: 'text_contains', path: 'note.md', text: 'v1' } },
                { id: 'B', expected: 'reads well', check: { kind: 'human', instructions: 'Read note.md; is the tone right?' } },
              ],
            }),
          },
        ],
        execute: [
          { respond: 'artifacts', files: [{ path: 'note.md', content: REVIEWED }] },
          { respond: 'artifacts', files: [{ path: 'note.md', content: REWORKED }] },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the release note');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const judging = await until(d, orderId, 'a judgment request', pendingKind('judge_criteria'));
  return { d, orderId, judging };
}

test('while a judgment is pending, retry reviews the files as they are now, and the acceptance applies to them', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  assert.deepEqual(judging.pendingDecision?.commands, ['approve', 'return', 'retry', 'cancel']);
  assert.match(judging.nextAction.description, new RegExp(`vigivela retry ${orderId} --at ${judging.stateVersion}`));

  // The person edits the note. An acceptance of the reviewed version no longer applies.
  await writeFile(join(d.project, 'note.md'), EDITED);
  const refused = await decide(d, 'approve', orderId, judging.stateVersion);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  const error = refused.json<ErrorRecord>().error;
  assert.equal(error.code, 'artifacts_changed');
  assert.match(error.message, new RegExp(`vigivela retry ${orderId} --at ${judging.stateVersion}`), 'the refusal names the way to review again');

  await decideOk(d, 'retry', orderId, judging.stateVersion);
  const again = await until(d, orderId, 'a second judgment request', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > judging.stateVersion);
  const pending = again.pendingDecision;
  assert.ok(pending?.kind === 'judge_criteria');
  assert.deepEqual(pending.testedVersions, [{ path: 'note.md', digest: digestOf(EDITED), size: EDITED.length }]);
  assert.equal(again.latestReview?.attempt, 2);
  assert.equal(again.latestReview?.candidate, 1);
  assert.equal(again.latestReview?.criteria.find((c) => c.criterionId === 'V')?.testedVersion, digestOf(EDITED));

  await decideOk(d, 'approve', orderId, again.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const rows = reviewRows(d, orderId);
  assert.deepEqual(rows.map((r) => r.sequence), [1, 2]);
  assert.equal(rows[0]?.attempt_id, rows[1]?.attempt_id);
  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.deepEqual(r.artifacts, [{ path: 'note.md', digest: digestOf(EDITED), size: EDITED.length }]);
  // The first review keeps what it saw: the reviewed version, and a judgment nobody gave.
  assert.deepEqual(r.firstDelivery?.artifacts, [{ path: 'note.md', digest: digestOf(REVIEWED), size: REVIEWED.length }]);
  assert.equal(r.firstDelivery?.criteria.find((c) => c.criterionId === 'B')?.result, 'pending');
  const finalB = r.finalReview?.criteria.find((c) => c.criterionId === 'B');
  assert.equal(finalB?.result, 'pass');
  assert.equal(finalB?.testedVersion, `note.md@${digestOf(EDITED)}`);
  assert.equal(r.timing.retries, 1);
  assert.equal(r.interventions.corrections, 0);

  const plain = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(plain.stdout, /first delivery: 1\/2 pass \(review 1 of candidate 1: V pass, B pending\)/);
  assert.match(plain.stdout, /final review: +2\/2 pass \(review 2 of candidate 1: V pass, B pass\)/);

  // A report stored before reviews named their candidate reads with candidate null.
  const db = new Database(d.sb.dbPath);
  try {
    db.run('PRAGMA busy_timeout = 5000');
    const changed = db
      .query("UPDATE reports SET report = json_remove(report, '$.firstDelivery.candidate', '$.finalReview.candidate') WHERE order_id = ?")
      .run(orderId).changes;
    assert.equal(changed, 1);
  } finally {
    db.close();
  }
  const old = (await report(d, orderId)).report;
  assert.deepEqual([old?.firstDelivery?.candidate, old?.finalReview?.candidate], [null, null]);
  assert.equal(old?.finalReview?.attempt, 2);
  const oldPlain = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(oldPlain.stdout, /final review: +2\/2 pass \(review 2: V pass, B pass\)/);
});

test('a second review is a full review: a tool criterion that fails now sends the work back', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  await writeFile(join(d.project, 'note.md'), BROKEN);
  await decideOk(d, 'retry', orderId, judging.stateVersion);

  // Review 2 fails V on the changed file; the executor reworks; review 3 asks the person again.
  const again = await until(d, orderId, 'a judgment request on the reworked note', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.latestReview?.attempt === 3);
  const pending = again.pendingDecision;
  assert.ok(pending?.kind === 'judge_criteria');
  assert.deepEqual(pending.testedVersions, [{ path: 'note.md', digest: digestOf(REWORKED), size: REWORKED.length }]);
  await decideOk(d, 'approve', orderId, again.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const rows = reviewRows(d, orderId);
  assert.deepEqual(rows.map((r) => r.sequence), [1, 2, 3]);
  assert.equal(rows[0]?.attempt_id, rows[1]?.attempt_id);
  assert.notEqual(rows[1]?.attempt_id, rows[2]?.attempt_id);
  const reviews = queryDb<{ sequence: number; criterion_id: string; result: string; tested_version: string | null }>(
    d.sb,
    'SELECT r.sequence, c.criterion_id, c.result, c.tested_version FROM criterion_results c JOIN reviews r USING (review_id) WHERE r.order_id = ? AND c.criterion_id = ? ORDER BY r.sequence',
    orderId,
    'V',
  );
  assert.deepEqual(reviews, [
    { sequence: 1, criterion_id: 'V', result: 'pass', tested_version: digestOf(REVIEWED) },
    { sequence: 2, criterion_id: 'V', result: 'fail', tested_version: digestOf(BROKEN) },
    { sequence: 3, criterion_id: 'V', result: 'pass', tested_version: digestOf(REWORKED) },
  ]);
  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.interventions.corrections, 1);
  assert.equal(r.interventions.reworks, 1);
  assert.equal(r.timing.retries, 1);
  // Reviews 1 and 2 read the first candidate; review 3 read the reworked one.
  assert.deepEqual([r.firstDelivery?.attempt, r.firstDelivery?.candidate], [1, 1]);
  assert.deepEqual([r.finalReview?.attempt, r.finalReview?.candidate], [3, 2]);
});

test('retry is refused where the order does not wait for one', async () => {
  const d = await setup(
    script([
      {
        match: 'result',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: RESULT }] }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the result');
  // Waiting for the approval of the revision: approve or cancel, nothing to repeat.
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  const early = await decide(d, 'retry', orderId, proposed.stateVersion);
  assert.equal(early.code, 6, early.stdout + early.stderr);
  assert.equal(early.json<ErrorRecord>().error.code, 'decision_not_pending');
  const still = await status(d, orderId);
  assert.equal(still.stateVersion, proposed.stateVersion, 'a refused retry does not move the order');
  assert.equal(still.pendingDecision?.kind, 'approve_revision');

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  const late = await decide(d, 'retry', orderId, closed.stateVersion);
  assert.equal(late.code, 6, late.stdout + late.stderr);
  assert.equal(late.json<ErrorRecord>().error.code, 'decision_not_pending');
  assert.equal(reviewRows(d, orderId).length, 1);
});
