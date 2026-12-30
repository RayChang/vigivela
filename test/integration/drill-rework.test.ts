// Drill "First delivery and rework" (plan §2). Three tool-checked criteria; the
// first artifact meets two, the corrected one meets all three. The service
// checks the file bytes itself, binds each result to the digest it read, and
// later observations can flag a missed defect or a wrongly rejected result.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Observation } from '../../src/core/contracts.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, queryDb, runCli } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const FIRST = 'items: 3\ntotal: 3\nTODO: double-check the count\n';
const FINAL = 'items: 3\ntotal: 3\n';

const CRITERIA = [
  { id: 'A', expected: 'report.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'report.txt' } },
  { id: 'B', expected: 'the total is stated', check: { kind: 'tool', tool: 'text_contains', path: 'report.txt', text: 'total: 3' } },
  { id: 'C', expected: 'no open TODO remains', check: { kind: 'tool', tool: 'text_absent', path: 'report.txt', text: 'TODO' } },
];

test('first delivery meets 2 of 3 criteria, the correction meets 3 of 3, and the evidence is tied to each tested version', async () => {
  const d = await setup(
    script([
      {
        match: 'count report',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: CRITERIA }) }],
        execute: [
          // The executor claims both candidates are complete; only the files decide.
          { respond: 'artifacts', files: [{ path: 'report.txt', content: FIRST }], summary: 'All criteria met.' },
          { respond: 'artifacts', files: [{ path: 'report.txt', content: FINAL }], summary: 'Removed the TODO.' },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the count report');
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  assert.equal(proposed.workOrder?.criteria.length, 3);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const view = await report(d, orderId);
  const r = view.report;
  assert.ok(r, 'a closed order has its report');
  assert.equal(r.outcome, 'succeeded');
  assert.equal(r.firstDelivery?.passed, 2);
  assert.equal(r.firstDelivery?.total, 3);
  assert.equal(r.finalReview?.passed, 3);
  assert.equal(r.finalReview?.total, 3);
  assert.equal(r.interventions.corrections, 1, 'one return');
  assert.equal(r.interventions.reworks, 1, 'one rework');
  assert.equal(r.interventions.approvals, 1, 'the revision approval is counted separately');
  assert.equal(r.interventions.clarifications, 0);

  // Each result is bound to the bytes that were tested.
  const first = Object.fromEntries((r.firstDelivery?.criteria ?? []).map((c) => [c.criterionId, c]));
  const final = Object.fromEntries((r.finalReview?.criteria ?? []).map((c) => [c.criterionId, c]));
  assert.deepEqual(
    ['A', 'B', 'C'].map((id) => first[id]?.result),
    ['pass', 'pass', 'fail'],
  );
  for (const id of ['A', 'B', 'C']) {
    assert.equal(first[id]?.testedVersion, digestOf(FIRST), `first review of ${id} tested the first candidate`);
    assert.equal(final[id]?.testedVersion, digestOf(FINAL), `final review of ${id} tested the corrected candidate`);
    assert.equal(final[id]?.result, 'pass');
    assert.equal(final[id]?.reviewer, 'reviewer:vigivela');
  }
  assert.match(first.C?.evidence?.observed ?? '', /Contains "TODO"/);
  assert.deepEqual(r.firstDelivery?.artifacts, [{ path: 'report.txt', digest: digestOf(FIRST), size: FIRST.length }]);
  assert.deepEqual(r.artifacts, [{ path: 'report.txt', digest: digestOf(FINAL), size: FINAL.length }]);
  assert.equal(await readFile(join(d.project, 'report.txt'), 'utf8'), FINAL);
  // The second attempt was told why the first was returned.
  const reasons = queryDb<{ reason: string }>(d.sb, "SELECT reason FROM order_events WHERE order_id = ? AND kind = 'correction'", orderId);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0]?.reason ?? '', /2\/3 criteria pass\. Failed: C/);

  // Later independent evidence: the final review missed a defect in B, and the
  // first review wrongly rejected C. Neither changes the report itself.
  const base = { cwd: d.project, orderId, value: null, requester: 'auditor' };
  const missed = await serviceRpc<Observation>(d.sb, 'order.observe', {
    ...base,
    kind: 'missed_defect',
    reviewId: r.finalReview?.reviewId,
    criterionId: 'B',
    note: 'The total is stale.',
    requestId: 'obs-1',
  });
  assert.equal(missed.status, 200, JSON.stringify(missed.body));
  const rejected = await serviceRpc<Observation>(d.sb, 'order.observe', {
    ...base,
    kind: 'false_rejection',
    reviewId: r.firstDelivery?.reviewId,
    criterionId: 'C',
    note: 'The TODO was allowed by the project rules.',
    requestId: 'obs-2',
  });
  assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
  // A false rejection needs a failed result, a missed defect a passed one.
  const wrong = await serviceRpc<{ error: { code: string } }>(d.sb, 'order.observe', {
    ...base,
    kind: 'false_rejection',
    reviewId: r.finalReview?.reviewId,
    criterionId: 'A',
    note: 'A passed, so it was not rejected.',
    requestId: 'obs-3',
  });
  assert.equal(wrong.body.error.code, 'invalid_request');

  const after = await report(d, orderId);
  assert.deepEqual(after.report, r, 'the closure report is unchanged');
  assert.deepEqual(
    after.observations.map((o) => [o.kind, o.criterionId, o.reviewId]),
    [
      ['missed_defect', 'B', r.finalReview?.reviewId],
      ['false_rejection', 'C', r.firstDelivery?.reviewId],
    ],
  );
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /first delivery: 2\/3 pass/);
  assert.match(human.stdout, /final review: {3}3\/3 pass/);
  assert.match(human.stdout, /1 correction\(s\), 1 rework\(s\)/);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 1);
});

test('a person returns a human-judged criterion with a reason, and approves the corrected artifact', async () => {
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
                { id: 'A', expected: 'note.md exists', check: { kind: 'tool', tool: 'file_exists', path: 'note.md' } },
                { id: 'B', expected: 'reads well', check: { kind: 'human', instructions: 'Read note.md; is the tone right?' } },
              ],
            }),
          },
        ],
        execute: [
          { respond: 'artifacts', files: [{ path: 'note.md', content: 'v1 SHOUTING\n' }] },
          { respond: 'artifacts', files: [{ path: 'note.md', content: 'v1 is out.\n' }] },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the release note');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  const judging = await until(d, orderId, 'a judgment request', pendingKind('judge_criteria'));
  const pending = judging.pendingDecision;
  assert.equal(pending?.kind, 'judge_criteria');
  if (pending?.kind !== 'judge_criteria') return;
  assert.deepEqual(pending.criteria, ['B']);
  assert.deepEqual(pending.testedVersions, [{ path: 'note.md', digest: digestOf('v1 SHOUTING\n'), size: 12 }]);
  assert.match(judging.nextAction.description, /approve|return/);

  // Returning needs a reason.
  assert.equal((await decide(d, 'return', orderId, judging.stateVersion, '')).code, 2);
  await decideOk(d, 'return', orderId, judging.stateVersion, 'Too loud; use sentence case.');
  const again = await until(d, orderId, 'a second judgment request', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > judging.stateVersion);
  await decideOk(d, 'approve', orderId, again.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));

  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.outcome, 'succeeded');
  assert.equal(r.firstDelivery?.passed, 1, 'the tool check passed, the person rejected B');
  assert.equal(r.finalReview?.passed, 2);
  const firstB = r.firstDelivery?.criteria.find((c) => c.criterionId === 'B');
  const finalB = r.finalReview?.criteria.find((c) => c.criterionId === 'B');
  assert.equal(firstB?.result, 'fail');
  assert.equal(firstB?.testedVersion, `note.md@${digestOf('v1 SHOUTING\n')}`);
  assert.match(firstB?.reviewer ?? '', /^person:/);
  assert.equal(finalB?.result, 'pass');
  assert.equal(finalB?.testedVersion, `note.md@${digestOf('v1 is out.\n')}`);
  assert.equal(r.interventions.corrections, 1);
  assert.equal(r.interventions.reworks, 1);
  assert.equal(r.interventions.approvals, 2, 'the revision approval and the acceptance of B');
  // What a person sent back is asked one level higher.
  const efforts = queryDb<{ effort: string }>(d.sb, "SELECT effort FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number", orderId);
  assert.deepEqual(efforts.map((a) => a.effort), ['medium', 'high']);
  assert.equal((await status(d, orderId)).state, 'closed');
});

test('the review tests the bytes on disk, not the published record: a direct workspace change is caught and reported', async () => {
  const GOOD = 'approved wording\n';
  const BAD = 'changed behind the service\n';
  const d = await setup(
    script([
      {
        match: 'exact copy',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [{ path: 'copy.txt', description: 'The exact copy.' }],
              criteria: [{ id: 'A', expected: 'copy.txt is the approved text', check: { kind: 'tool', tool: 'sha256', path: 'copy.txt', digest: digestOf(GOOD) } }],
            }),
          },
        ],
        execute: [
          // Publishes the right bytes, then overwrites them without going through the service.
          { respond: 'artifacts', files: [{ path: 'copy.txt', content: GOOD }], tamper: [{ path: 'copy.txt', content: BAD }] },
          { respond: 'artifacts', files: [{ path: 'copy.txt', content: GOOD }] },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Make an exact copy');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  assert.ok(r);

  // The first review read the changed file: it failed A and records the bytes it read.
  const firstA = r.firstDelivery?.criteria.find((c) => c.criterionId === 'A');
  assert.equal(firstA?.result, 'fail');
  assert.equal(firstA?.testedVersion, digestOf(BAD));
  assert.deepEqual(r.firstDelivery?.artifacts, [{ path: 'copy.txt', digest: digestOf(BAD), size: BAD.length }], 'the review lists the version it tested');
  // The publication record still shows what the service wrote.
  const published = queryDb<{ digest: string }>(d.sb, 'SELECT digest FROM artifacts WHERE order_id = ? ORDER BY created_at, rowid', orderId);
  assert.deepEqual(published.map((p) => p.digest), [digestOf(GOOD), digestOf(GOOD)]);

  assert.equal(r.finalReview?.passed, 1);
  assert.deepEqual(r.finalReview?.artifacts, [{ path: 'copy.txt', digest: digestOf(GOOD), size: GOOD.length }]);
  assert.deepEqual(r.artifacts, r.finalReview?.artifacts, 'the delivered artifacts are the versions that passed');
});

test('a successful report delivers the versions that passed the final review, not the last published ones', async () => {
  const PUBLISHED = 'status: ok\n';
  const TESTED = 'status: ok\nedited after publishing\n';
  const d = await setup(
    script([
      {
        match: 'status file',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [{ path: 'status.txt', description: 'The status.' }],
              criteria: [{ id: 'A', expected: 'status.txt reports ok', check: { kind: 'tool', tool: 'text_contains', path: 'status.txt', text: 'status: ok' } }],
            }),
          },
        ],
        // Publishes one version, then changes the file directly; the change still meets A.
        execute: [{ respond: 'artifacts', files: [{ path: 'status.txt', content: PUBLISHED }], tamper: [{ path: 'status.txt', content: TESTED }] }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the status file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.ok(r);

  const tested = [{ path: 'status.txt', digest: digestOf(TESTED), size: TESTED.length }];
  assert.deepEqual(r.finalReview?.artifacts, tested, 'the final review lists the bytes it read');
  assert.deepEqual(r.artifacts, tested, 'the report delivers what passed the final review');
  // The publication record still holds the other version, so the two really differ.
  const published = queryDb<{ digest: string }>(d.sb, 'SELECT digest FROM artifacts WHERE order_id = ?', orderId);
  assert.deepEqual(published.map((p) => p.digest), [digestOf(PUBLISHED)]);
  assert.match(d.service.log(), /status\.txt changed after publication/);
});
