// Drill "Stop safely" (plan §2). A used-up attempt limit or token budget stops
// work with a reason and a next action. Cancelling or revoking during a run
// leaves the running worker unable to publish or to move the order on, and
// failed and cancelled orders keep their evidence and closure reports. A person
// who stops the service leaves their act, and the journal names it in the
// service's stop (the audit trail, slice 4).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { hostname } from 'node:os';
import { join } from 'node:path';
import type { DecisionResult } from '../../src/core/contracts.ts';
import { cleanup, queryDb, runCli, waitFor } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const NEEDS_DONE = [{ id: 'A', expected: 'says done', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'done' } }];

const SCRIPT = script([
  {
    match: 'one try',
    intake: [{ respond: 'proposal', proposal: proposal({ criteria: NEEDS_DONE, budget: { maxTokens: null, maxAttempts: 1 } }) }],
    execute: [
      { respond: 'artifacts', files: [{ path: 'result.txt', content: 'not yet\n' }] },
      // The third attempt in all, the second of those the owner gave.
      { respond: 'artifacts', files: [{ path: 'result.txt', content: 'not yet either\n' }] },
    ],
  },
  {
    match: 'expensive',
    intake: [
      {
        respond: 'proposal',
        proposal: proposal({ budget: { maxTokens: 300, maxAttempts: 3 } }),
        usage: [{ callId: 'big', phase: 'intake', source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: 400 }],
      },
    ],
  },
  {
    match: 'long run',
    // late.txt is a deliverable, so that only the revoked claim stands between the worker and the file.
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'result.txt', description: 'The result.' }, { path: 'late.txt', description: 'Written late.' }] }) }],
    // Keeps running until the service aborts it, then still tries to write and claims success.
    execute: [{ respond: 'artifacts', afterAbort: true, ignorePublishErrors: true, files: [{ path: 'late.txt', content: 'too late\n' }] }],
  },
]);

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

test('a used-up attempt limit blocks with the reason and next action; the owner gives more attempts, and failing it keeps the evidence', async () => {
  const d = await setup(SCRIPT);
  const orderId = await approved(d, 'Give it one try');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /0\/1 criteria pass\. Failed: A .* The attempt limit of 1 is used up\./);
  assert.equal(blocked.nextAction.actor, 'person');
  assert.match(blocked.nextAction.description, new RegExp(`vigivela fail ${orderId}`));
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.match(blocked.nextAction.description, new RegExp(`Give it one more attempt: vigivela retry ${orderId} --at ${blocked.stateVersion} `));

  // Two more: both are used without asking again, under the same agreement with a higher limit.
  const more = await runCli(d.sb, d.project, ['retry', orderId, '--attempts', '2', '--at', String(blocked.stateVersion), '--json']);
  assert.equal(more.code, 0, more.stdout + more.stderr);
  const again = await until(d, orderId, 'the block after them', (s) => inState('blocked')(s) && s.stateVersion > blocked.stateVersion);
  assert.match(again.waiting?.detail ?? '', /^Review 2: 0\/1 criteria pass\..* The attempt limit of 3 is used up\.$/);
  assert.deepEqual([again.revision, again.workOrder?.budget, again.workOrder?.criteria], [2, { maxTokens: null, maxAttempts: 3 }, blocked.workOrder?.criteria]);
  const given = queryDb<{ reason: string; actor: string }>(d.sb, "SELECT reason, actor FROM order_events WHERE order_id = ? AND kind = 'retry'", orderId);
  assert.equal(given.length, 1);
  assert.match(given[0]?.reason ?? '', /^Review 1: 0\/1 criteria pass\..* The attempt limit of 1 is used up\. The owner gave it 2 more\.$/);
  assert.match(given[0]?.actor ?? '', /^person:/);

  await decideOk(d, 'fail', orderId, again.stateVersion, 'Out of attempts.');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.interventions.events.map((e) => e.kind), ['approval', 'retry', 'correction', 'rework', 'failure']);
  assert.ok(r);
  assert.equal(r.outcome, 'failed');
  assert.equal(r.reason, 'Out of attempts.');
  assert.equal(r.firstDelivery?.passed, 0, 'the failed candidate review is kept');
  assert.deepEqual(r.unresolvedCriteria, ['A']);
  assert.equal(r.artifacts[0]?.path, 'result.txt');
  assert.equal(r.interventions.events.at(-1)?.kind, 'failure');

  // The service's start is an entry: its version, pid and host, the programs found, the wall and where it came from,
  // and the variables that are set. A person stops it: their act, and the stop that names it.
  const entries = (kind: string): { entry_id: string; actor: string; outcome: string; payload: string }[] =>
    queryDb(d.sb, 'SELECT entry_id, actor, outcome, payload FROM journal WHERE kind = ? ORDER BY at, rowid', kind);
  const [start] = entries('service.start');
  assert.ok(start, 'the start is an entry');
  assert.deepEqual([start.actor, start.outcome], ['service', 'done']);
  const started = JSON.parse(start.payload) as Record<string, unknown>;
  assert.deepEqual(Object.keys(started).sort(), ['credentialVariables', 'database', 'host', 'pid', 'programs', 'variables', 'version', 'wall']);
  assert.deepEqual([started.pid, started.host], [d.service.pid, hostname()]);
  assert.match(String(started.version), /^\d+\.\d+\.\d+/);
  assert.deepEqual((started.programs as { executor: string }[]).map((p) => p.executor), ['claude-code', 'model-api']);
  assert.deepEqual((started.variables as Record<string, unknown>).VIGIVELA_STATE_DIR, { kind: 'path', value: d.sb.stateDir });
  assert.deepEqual((started.variables as Record<string, unknown>).VIGIVELA_TEST_EXECUTOR, { kind: 'path', value: d.sb.env.VIGIVELA_TEST_EXECUTOR });
  assert.deepEqual(started.wall, { mode: 'srt', detail: null, modeFrom: 'default', readFrom: 'environment', directories: (d.sb.env.VIGIVELA_WALL_READ ?? '').split(':').filter(Boolean) });
  const stopped = await runCli(d.sb, d.project, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stdout + stopped.stderr);
  const [act] = entries('shutdown');
  assert.equal(act?.outcome, 'done');
  // The CLI is answered before the service has ended: its last line follows, and the stop's entry comes before that
  // line, so it is read only once the line is there.
  await waitFor('the last line of the service', async () => (/service stopped \(asked by a person\)/.test(d.service.log()) ? true : undefined));
  assert.deepEqual(entries('service.stop').map((e) => JSON.parse(e.payload)), [{ start: start.entry_id, by: 'person', act: act?.entry_id }]);
});

test('a used-up token budget stops work before it starts', async () => {
  const d = await setup(SCRIPT);
  const orderId = await approved(d, 'An expensive order');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /token budget of 300 is used up \(400 tokens recorded\)/);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM claims WHERE order_id = ?', orderId)[0]?.n, 0);
});

test('cancelling during a run revokes the claim: the worker cannot publish or move the order, and the report stays', async () => {
  const d = await setup(SCRIPT);
  const orderId = await approved(d, 'A long run');
  const running = await until(d, orderId, 'the run', inState('running'));
  const cancelled = await decideOk(d, 'cancel', orderId, running.stateVersion, 'Not needed any more.');
  assert.equal(cancelled.state, 'closed');

  await waitFor('the obsolete worker to return', async () => (/ignored the result of obsolete attempt 1/.test(d.service.log()) ? true : undefined));
  assert.match(d.service.log(), /refused a write of late\.txt by claim .*: Claim .* is revoked/);
  assert.equal(existsSync(join(d.project, 'late.txt')), false);
  const after = await status(d, orderId);
  assert.equal(after.stateVersion, cancelled.stateVersion, 'the obsolete result did not change the order');
  assert.equal(after.outcome, 'cancelled');
  assert.deepEqual(queryDb<{ status: string }>(d.sb, 'SELECT status FROM claims WHERE order_id = ?', orderId), [{ status: 'revoked' }]);
  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'cancelled');
  assert.equal(r?.reason, 'Not needed any more.');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 1);
});

test('revoking the grant during a run blocks the order, fences the worker, and failing it records the revocation', async () => {
  const d = await setup(SCRIPT);
  const orderId = await approved(d, 'Another long run');
  const running = await until(d, orderId, 'the run', inState('running'));
  const revoked = await serviceRpc<DecisionResult>(d.sb, 'order.revoke', {
    cwd: d.project,
    orderId,
    at: running.stateVersion,
    text: 'Budget withdrawn.',
    requestId: 'revoke-1',
    requester: 'owner',
  });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(revoked.body.state, 'blocked');

  await waitFor('the obsolete worker to return', async () => (/ignored the result of obsolete attempt 1/.test(d.service.log()) ? true : undefined));
  assert.match(d.service.log(), /refused a write of late\.txt/);
  assert.equal(existsSync(join(d.project, 'late.txt')), false);
  const blocked = await status(d, orderId);
  assert.equal(blocked.state, 'blocked', 'the worker\'s success claim did not reach review');
  assert.equal(blocked.stateVersion, revoked.body.stateVersion);
  assert.equal(blocked.waiting?.cause, 'authorization_revoked');
  assert.ok(blocked.workOrder?.authorization?.revokedAt);
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);

  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'Stopped by the owner.');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'failed');
  assert.ok(r?.exceptions.some((e) => /was revoked at .*: Budget withdrawn\./.test(e)));
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 1);
});
