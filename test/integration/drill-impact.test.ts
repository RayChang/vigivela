// Drill "Observe impact when requested" (plan §2). Intake stores the metric,
// baseline and observation window; a missing baseline is shown as missing; the
// follow-up stays open after delivery and later measurements link to the
// closed order without changing its report.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { Observation } from '../../src/core/contracts.ts';
import { cleanup, runCli } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const STUDY = { metric: 'broken-link reports per week', baseline: null, window: 'four weeks after delivery' };

test('a requested impact study is stored with its missing baseline and measured after delivery', async () => {
  const d = await setup(
    script([
      {
        match: 'fewer broken links',
        intake: [{ respond: 'proposal', proposal: proposal({ impactStudy: STUDY }) }],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'fixed\n' }] }],
      },
    ]),
  );
  const orderId = await submit(d, 'Fix links so we get fewer broken links; tell me if reports drop');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(proposed.workOrder?.impactStudy, STUDY);
  const shown = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(shown.stdout, /impact study: +broken-link reports per week; baseline MISSING; window four weeks after delivery/);

  const measure = (requestId: string) =>
    serviceRpc<Observation | { error: { code: string } }>(d.sb, 'order.observe', {
      cwd: d.project,
      orderId,
      kind: 'impact_measurement',
      reviewId: null,
      criterionId: null,
      value: '2 reports in week 1',
      note: 'Down from about 9 a week, by recollection.',
      requestId,
      requester: 'owner',
    });
  // Not before delivery.
  const early = await measure('m-early');
  assert.equal((early.body as { error: { code: string } }).error.code, 'invalid_request');

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const closed = await report(d, orderId);
  assert.equal(closed.report?.outcome, 'succeeded');
  assert.deepEqual(closed.report?.impactStudy, STUDY);
  assert.deepEqual(closed.observations, []);

  const later = await measure('m-1');
  assert.equal(later.status, 200, JSON.stringify(later.body));
  const replayed = await measure('m-1');
  assert.deepEqual(replayed.body, later.body, 'replaying the request ID records nothing new');
  const after = await report(d, orderId);
  assert.deepEqual(after.report, closed.report, 'the report itself is unchanged');
  assert.equal(after.observations.length, 1);
  assert.equal(after.observations[0]?.kind, 'impact_measurement');
  assert.equal(after.observations[0]?.value, '2 reports in week 1');
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /impact study: +broken-link reports per week; baseline MISSING; .*follow-up open/);
  assert.match(human.stdout, /observation: +impact_measurement = 2 reports in week 1/);
});
