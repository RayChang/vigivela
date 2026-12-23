// A defect found after delivery that no criterion covered. The acceptance as a
// whole missed it, so it is recorded against the final review of an order that
// closed as succeeded, with no criterion; the report itself never changes.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ErrorRecord, Observation } from '../../src/core/contracts.ts';
import { cleanup, queryDb, runCli } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const CRITERIA = [{ id: 'A', expected: 'the total is stated', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'total: 3' } }];

// One order: the first candidate fails A, the second passes, so the order has
// two reviews when it closes.
function reworkScript(match: string, maxAttempts = 3): Record<string, unknown> {
  return script([
    {
      match,
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: CRITERIA, budget: { maxTokens: null, maxAttempts } }) }],
      execute: [
        { respond: 'artifacts', files: [{ path: 'result.txt', content: 'total: ?\n' }] },
        { respond: 'artifacts', files: [{ path: 'result.txt', content: 'total: 3\ncurrency: missing\n' }] },
      ],
    },
  ]);
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

function observe(d: Drill, orderId: string, requestId: string, fields: Record<string, unknown>): Promise<{ status: number; body: unknown }> {
  return serviceRpc<unknown>(d.sb, 'order.observe', {
    cwd: d.project,
    orderId,
    kind: 'missed_defect',
    reviewId: null,
    criterionId: null,
    value: null,
    note: 'The currency is missing; no criterion asked for it.',
    requestId,
    requester: 'reviewer-b',
    ...fields,
  });
}

test('a missed defect that no criterion covered is recorded on the final review of a delivered order', async () => {
  const d = await setup(reworkScript('count report'));
  const orderId = await approved(d, 'Write the count report');
  await until(d, orderId, 'closure', inState('closed'));
  const before = await report(d, orderId);
  assert.equal(before.report?.outcome, 'succeeded');
  const finalReviewId = before.report?.finalReview?.reviewId;
  const firstReviewId = before.report?.firstDelivery?.reviewId;
  assert.ok(finalReviewId && firstReviewId && finalReviewId !== firstReviewId, 'the order has two reviews');

  const recorded = await observe(d, orderId, 'obs-uncovered-1', {});
  assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
  const observation = recorded.body as Observation;
  assert.equal(observation.kind, 'missed_defect');
  assert.equal(observation.criterionId, null);
  assert.equal(observation.reviewId, finalReviewId, 'linked to the acceptance that let the defect through');
  assert.equal(observation.actor, 'person:reviewer-b');

  // A repeated request returns the same record and adds nothing.
  const replay = await observe(d, orderId, 'obs-uncovered-1', {});
  assert.equal(replay.status, 200);
  assert.equal((replay.body as Observation).observationId, observation.observationId);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM observations WHERE order_id = ?', orderId)[0]?.n, 1);

  // Naming the final review is the same thing; naming an earlier review is refused.
  const explicit = await observe(d, orderId, 'obs-uncovered-2', { reviewId: finalReviewId, note: 'Also no unit on the total.' });
  assert.equal(explicit.status, 200, JSON.stringify(explicit.body));
  assert.equal((explicit.body as Observation).reviewId, finalReviewId);
  const earlier = await observe(d, orderId, 'obs-uncovered-3', { reviewId: firstReviewId });
  assert.equal(earlier.status, 400);
  assert.equal((earlier.body as ErrorRecord).error.code, 'invalid_request');
  assert.match((earlier.body as ErrorRecord).error.message, /final review/);
  // Only the two accepted requests keep their request ID; the refused one does not.
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM client_requests WHERE operation = 'order.observe'")[0]?.n, 2);

  // The report is unchanged; the observations are listed next to it.
  const after = await report(d, orderId);
  assert.deepEqual(after.report, before.report);
  assert.deepEqual(
    after.observations.map((o) => [o.kind, o.criterionId, o.reviewId]),
    [
      ['missed_defect', null, finalReviewId],
      ['missed_defect', null, finalReviewId],
    ],
  );
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /observation: +missed_defect \(no criterion covered it\): The currency is missing/);
});

test('a missed defect without a criterion needs an order that was delivered as succeeded', async () => {
  // Still open: waiting for approval.
  const d = await setup(reworkScript('count report', 1));
  const open = await submit(d, 'Write the count report');
  const proposed = await until(d, open, 'approval', pendingKind('approve_revision'));
  const onOpen = await observe(d, open, 'obs-open', {});
  assert.equal(onOpen.status, 400);
  assert.equal((onOpen.body as ErrorRecord).error.code, 'invalid_request');
  assert.match((onOpen.body as ErrorRecord).error.message, /^A fault is counted once an order was taken in, and order \S+ is still open: vigivela status \S+$/);

  // Cancelled.
  await decideOk(d, 'cancel', open, proposed.stateVersion, 'Not needed.');
  await until(d, open, 'closure', inState('closed'));
  const onCancelled = await observe(d, open, 'obs-cancelled', {});
  assert.equal(onCancelled.status, 400);
  assert.match((onCancelled.body as ErrorRecord).error.message, /is closed as cancelled: nothing of it was taken in, so there is nothing to count\.$/);

  // Failed: one attempt allowed, and the first candidate does not pass.
  const failing = await approved(d, 'Write the count report again');
  const blocked = await until(d, failing, 'the limit', inState('blocked'));
  await decideOk(d, 'fail', failing, blocked.stateVersion, 'Out of attempts.');
  const closed = await until(d, failing, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'failed');
  const onFailed = await observe(d, failing, 'obs-failed', {});
  assert.equal(onFailed.status, 400);
  assert.match((onFailed.body as ErrorRecord).error.message, /is closed as failed/);

  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM observations')[0]?.n, 0, 'nothing was recorded');
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM client_requests WHERE operation = 'order.observe'")[0]?.n, 0, 'a refused request keeps no request ID');
});

test('a judgment on one criterion still names its review and its criterion', async () => {
  const d = await setup(reworkScript('count report'));
  const orderId = await approved(d, 'Write the count report');
  await until(d, orderId, 'closure', inState('closed'));

  // A false rejection is about one failed criterion; it cannot be "no criterion".
  const refused = await observe(d, orderId, 'obs-false-rejection', { kind: 'false_rejection' });
  assert.equal(refused.status, 400);
  assert.equal((refused.body as ErrorRecord).error.code, 'invalid_request');
  assert.match((refused.body as ErrorRecord).error.message, /A false rejection names a review and a criterion/);

  // A missed defect on a criterion needs the review that passed it.
  const noReview = await observe(d, orderId, 'obs-no-review', { criterionId: 'A' });
  assert.equal(noReview.status, 400);
  assert.match((noReview.body as ErrorRecord).error.message, /names the review that passed it/);

  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM observations')[0]?.n, 0, 'nothing was recorded');
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM client_requests WHERE operation = 'order.observe'")[0]?.n, 0, 'a refused request keeps no request ID');
});
