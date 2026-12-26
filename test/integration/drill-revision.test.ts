// New revisions on a material change (spec: "Changing scope, executor billing
// source or acceptance criteria opens a new decision and invalidates affected
// claims"; "A change to the agreement starts a new revision and keeps the
// earlier review history"). The executor proposes a change during a run; a
// person approves it (revision 2 runs on its own grant) or returns it (revision
// 1 continues). Attempt limits count across revisions.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, queryDb } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const A = { id: 'A', expected: 'notes.txt lists the items', check: { kind: 'tool', tool: 'text_contains', path: 'notes.txt', text: 'items:' } };
const B = { id: 'B', expected: 'notes.txt starts with a title', check: { kind: 'tool', tool: 'text_contains', path: 'notes.txt', text: '# Notes' } };
const DELIVERABLES = [{ path: 'notes.txt', description: 'The notes.' }];
const V1 = proposal({ deliverables: DELIVERABLES, criteria: [A] });
const REASON = 'The notes need a title line, which the approved criteria do not cover.';
const change = (budget = { maxTokens: null, maxAttempts: 3 }) => ({
  respond: 'change',
  reason: REASON,
  proposal: proposal({ deliverables: DELIVERABLES, criteria: [A, B], budget }),
});

test('a proposed change pauses the run; approving it runs revision 2 on its own grant and keeps revision 1 in the history', async () => {
  const d = await setup(
    script([
      {
        match: 'notes file',
        intake: [{ respond: 'proposal', proposal: { ...V1, context: 'For the move.', doNotTouch: ['old.txt'] } }],
        execute: [{ when: { revision: 1 }, then: change(), else: { respond: 'artifacts', files: [{ path: 'notes.txt', content: '# Notes\nitems: 3\n' }] } }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  // The run pauses for a decision; revision 1 is still the agreement in force.
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  const pending = asked.pendingDecision;
  assert.ok(pending?.kind === 'approve_change');
  assert.equal(pending.revision, 2);
  assert.equal(pending.fromRevision, 1);
  assert.deepEqual(pending.changed, ['criteria']);
  assert.equal(pending.reason, REASON);
  assert.deepEqual(pending.commands, ['approve', 'return', 'cancel']);
  assert.deepEqual(Object.keys(pending).sort(), ['changed', 'commands', 'fromRevision', 'kind', 'reason', 'revision']);
  assert.equal(asked.waiting?.cause, 'change_pending');
  assert.equal(asked.revision, 1);
  assert.equal(asked.workOrder?.revision, 1);
  assert.deepEqual(
    asked.proposedWorkOrder?.criteria.map((c) => c.id),
    ['A', 'B'],
  );
  assert.deepEqual([asked.proposedWorkOrder?.context, asked.proposedWorkOrder?.doNotTouch], ['For the move.', ['old.txt']], 'a change that does not speak of them keeps them');
  assert.match(asked.nextAction.description, /approve .* return .* cancel/);
  const count = (sql: string): number => queryDb<{ n: number }>(d.sb, sql, orderId)[0]?.n ?? -1;
  assert.equal(count("SELECT count(*) AS n FROM claims WHERE order_id = ? AND status = 'active'"), 0, 'the claim of revision 1 is ended');

  // An approval based on the earlier state is refused.
  const stale = await decide(d, 'approve', orderId, proposed.stateVersion);
  assert.equal(stale.code, 6, stale.stdout);

  await decideOk(d, 'approve', orderId, asked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.equal(await readFile(join(d.project, 'notes.txt'), 'utf8'), '# Notes\nitems: 3\n');

  const revisions = queryDb<{ revision: number; status: string }>(d.sb, 'SELECT revision, status FROM order_revisions WHERE order_id = ? ORDER BY revision', orderId);
  assert.deepEqual(
    revisions.map((r) => [r.revision, r.status]),
    [
      [1, 'superseded'],
      [2, 'approved'],
    ],
  );
  // Every draft written is in the history: each revision as it was proposed and as its approval froze it.
  const drafts = queryDb<{ revision: number; sequence: number; work_order: string }>(d.sb, 'SELECT revision, sequence, work_order FROM draft_history WHERE order_id = ? ORDER BY revision, sequence', orderId);
  assert.deepEqual(drafts.map((h) => [h.revision, h.sequence]), [[1, 1], [1, 2], [2, 1], [2, 2]]);
  for (const revision of [1, 2]) {
    const approved = queryDb<{ work_order: string }>(d.sb, 'SELECT work_order FROM order_revisions WHERE order_id = ? AND revision = ?', orderId, revision)[0]?.work_order;
    assert.equal(drafts.filter((h) => h.revision === revision).at(-1)?.work_order, approved, `the last draft of revision ${revision} is the one approved`);
  }
  const grants = queryDb<{ revision: number }>(d.sb, 'SELECT revision FROM authorizations WHERE order_id = ? ORDER BY revision', orderId);
  assert.deepEqual(
    grants.map((g) => g.revision),
    [1, 2],
    'each revision has its own grant',
  );
  const claims = queryDb<{ revision: number; status: string; fence: number }>(d.sb, 'SELECT revision, status, fence FROM claims WHERE order_id = ? ORDER BY fence', orderId);
  assert.deepEqual(
    claims.map((c) => [c.revision, c.status]),
    [
      [1, 'released'],
      [2, 'completed'],
    ],
  );
  const threads = queryDb<{ thread_id: string }>(d.sb, 'SELECT DISTINCT thread_id FROM lg_checkpoints WHERE thread_id LIKE ? ORDER BY thread_id', `${orderId}:%`);
  assert.deepEqual(
    threads.map((t) => t.thread_id),
    [`${orderId}:r1`, `${orderId}:r2`],
  );

  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.revision, 2);
  assert.equal(r.firstDelivery?.revision, 2, 'first delivery is the first review of the final revision');
  assert.equal(r.firstDelivery?.passed, 2);
  assert.equal(r.firstDelivery?.total, 2);
  assert.deepEqual(
    r.earlierRevisions.map((e) => [e.revision, e.status, e.reviews.length]),
    [[1, 'superseded', 0]],
  );
  assert.deepEqual(Object.keys(r.earlierRevisions[0] ?? {}).sort(), ['approvedAt', 'reviews', 'revision', 'status']);
  assert.equal(r.interventions.approvals, 2, 'the first approval and the change approval');
  assert.equal(r.interventions.corrections, 0);
  assert.equal(r.interventions.reworks, 0);
});

test('returning a proposed change keeps revision 1: the executor is told why and finishes under the original agreement', async () => {
  const d = await setup(
    script([
      {
        match: 'notes file',
        intake: [{ respond: 'proposal', proposal: V1 }],
        execute: [
          change(),
          {
            when: { returnReasonContains: 'original format' },
            then: { respond: 'artifacts', files: [{ path: 'notes.txt', content: 'items: 3\n' }] },
            else: { respond: 'error', message: 'The reason for the return was not passed on.', retryable: false },
          },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  await decideOk(d, 'return', orderId, asked.stateVersion, 'Keep the original format.');

  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 1);
  const revisions = queryDb<{ revision: number; status: string }>(d.sb, 'SELECT revision, status FROM order_revisions WHERE order_id = ? ORDER BY revision', orderId);
  assert.deepEqual(
    revisions.map((r) => [r.revision, r.status]),
    [
      [1, 'approved'],
      [2, 'draft'],
    ],
    'the returned proposal never took effect',
  );
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM authorizations WHERE order_id = ?', orderId)[0]?.n, 1);
  const rejected = queryDb<{ reason: string }>(d.sb, "SELECT reason FROM order_events WHERE order_id = ? AND kind = 'change_rejected'", orderId);
  assert.deepEqual(
    rejected.map((e) => e.reason),
    ['Keep the original format.'],
  );

  const r = (await report(d, orderId)).report;
  assert.equal(r?.revision, 1);
  assert.equal(r?.firstDelivery?.passed, 1);
  assert.deepEqual(r?.earlierRevisions, []);
  assert.equal(r?.interventions.approvals, 1);
  assert.equal(r?.interventions.clarifications, 1, 'returning the change is a clarification of scope');
});

test('attempt limits count across revisions, and a request for another agreement uses none of them', async () => {
  const d = await setup(
    script([
      {
        match: 'notes file',
        intake: [{ respond: 'proposal', proposal: V1 }],
        // Revision 2 allows two attempts in all; the work of revision 1 already used one.
        execute: [
          {
            when: { revision: 1 },
            then: { respond: 'artifacts', files: [{ path: 'notes.txt', content: 'nothing yet\n' }] },
            else: { respond: 'artifacts', files: [{ path: 'notes.txt', content: 'items: 3\n' }] },
          },
          { when: { revision: 1 }, then: change({ maxTokens: null, maxAttempts: 2 }), else: { respond: 'artifacts', files: [{ path: 'notes.txt', content: '# Notes\nitems: 3\n' }] } },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  await decideOk(d, 'approve', orderId, asked.stateVersion);

  // Revision 2's first candidate misses B. The work of revision 1 plus that of
  // revision 2 use up the limit of two, so the order blocks instead of retrying.
  const blocked = await until(d, orderId, 'the limit', inState('blocked'));
  assert.equal(blocked.revision, 2);
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /The attempt limit of 2 is used up\. 1 request to change the agreement is not counted\./);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 3);
});

test('a proposal identical to the agreement does not pause; a change that cannot be dispatched can only be returned or cancelled', async () => {
  const d = await setup(
    script([
      {
        match: 'notes file',
        intake: [{ respond: 'proposal', proposal: V1 }],
        execute: [
          { respond: 'change', reason: 'Restating the agreement.', proposal: V1 },
          { respond: 'change', reason: 'Drop the criteria.', proposal: proposal({ deliverables: DELIVERABLES, criteria: [] }) },
          { respond: 'artifacts', files: [{ path: 'notes.txt', content: 'items: 3\n' }] },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  // Attempt 1 restated the agreement: its (empty) candidate was reviewed and returned
  // for rework. Attempt 2 proposes a work order without criteria.
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  const pending = asked.pendingDecision;
  assert.ok(pending?.kind === 'approve_change');
  assert.deepEqual(pending.changed, ['criteria']);
  assert.deepEqual(pending.commands, ['return', 'cancel']);
  assert.match(asked.waiting?.detail ?? '', /cannot be approved as proposed: it lacks acceptance criteria/);
  assert.doesNotMatch(asked.nextAction.description, /approve/);
  const refused = await decide(d, 'approve', orderId, asked.stateVersion);
  assert.notEqual(refused.code, 0, refused.stdout);
  assert.equal(refused.json<{ error: { code: string } }>().error.code, 'not_authorized');

  await decideOk(d, 'return', orderId, asked.stateVersion, 'Keep the criteria.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 1);
  const proposals = queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM order_events WHERE order_id = ? AND kind = 'change_proposed'", orderId);
  assert.equal(proposals[0]?.n, 1, 'only the real change paused');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.firstDelivery?.passed, 0, 'the restated agreement was reviewed as a candidate');
  assert.equal(r?.interventions.reworks, 2);
});

test('cancelling a pending change closes the order under the revision in force', async () => {
  const d = await setup(script([{ match: 'notes file', intake: [{ respond: 'proposal', proposal: V1 }], execute: [change()] }]));
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  await decideOk(d, 'cancel', orderId, asked.stateVersion, 'Not worth it.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  assert.equal(closed.revision, 1);
  assert.equal(closed.proposedWorkOrder, null);
  const r = (await report(d, orderId)).report;
  assert.equal(r?.revision, 1);
  assert.deepEqual(r?.earlierRevisions, []);
});

test('returning a change when the attempt limit is used up blocks with the reason instead of running again', async () => {
  const d = await setup(
    script([{ match: 'notes file', intake: [{ respond: 'proposal', proposal: proposal({ deliverables: DELIVERABLES, criteria: [A], budget: { maxTokens: null, maxAttempts: 1 } }) }], execute: [change(), change(), change(), change()] }]),
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  // The first three requests use no attempt; the fourth does, and it was the only one.
  let seen = proposed.stateVersion;
  for (let n = 1; n <= 4; n += 1) {
    const asked = await until(d, orderId, `the change decision ${n}`, (s) => pendingKind('approve_change')(s) && s.stateVersion > seen);
    seen = asked.stateVersion;
    await decideOk(d, 'return', orderId, asked.stateVersion, 'Keep the original format.');
  }
  const blocked = await until(d, orderId, 'the limit', inState('blocked'));
  assert.equal(blocked.revision, 1);
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /Change returned: Keep the original format\. The attempt limit of 1 is used up\./);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 4);
});
