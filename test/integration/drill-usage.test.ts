// Drill "Count interventions and usage" (plan §2). A correction and its rework
// count separately from a routine clarification and approval. Calls of 400,
// 250 and 100 tokens total 750; duplicate callbacks add nothing; one call
// without a count makes the total unknown.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { cleanup, runCli } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const use = (callId: string, phase: string, totalTokens: number | null) => ({
  callId,
  phase,
  source: 'scripted-provider',
  inputTokens: null,
  outputTokens: null,
  totalTokens,
});

const CHECKED = proposal({
  criteria: [{ id: 'A', expected: 'says done', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'done' } }],
});

const SCRIPT = script([
  {
    match: 'counted',
    intake: [
      { respond: 'question', question: 'Which format?', expectedDecision: 'plain text', usage: [use('call-400', 'intake', 400)] },
      { respond: 'proposal', proposal: CHECKED },
    ],
    execute: [
      {
        respond: 'artifacts',
        files: [{ path: 'result.txt', content: 'almost\n' }],
        usage: [use('call-250', 'execution', 250)],
        // The same call reported twice through the callback.
        usageCallbacks: [use('call-100', 'execution', 100), use('call-100', 'execution', 100)],
      },
      // The retry re-reports an earlier call: still counted once.
      { respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }], usage: [use('call-100', 'execution', 100)] },
    ],
  },
  {
    match: 'unmeasured',
    intake: [{ respond: 'proposal', proposal: proposal(), usage: [use('call-a', 'intake', 400)] }],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'x\n' }], usage: [use('call-b', 'execution', null)] }],
  },
]);

test('corrections and rework count apart from clarification and approval; distinct calls total 750 tokens', async () => {
  const d = await setup(SCRIPT);
  const orderId = await submit(d, 'A counted order');
  const asked = await until(d, orderId, 'the question', pendingKind('answer_question'));
  await decideOk(d, 'reply', orderId, asked.stateVersion, 'plain text');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));

  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.usage.totalTokens, 750);
  assert.equal(r.usage.knownTokens, 750);
  assert.equal(r.usage.calls, 3);
  assert.equal(r.usage.unmeasuredCalls, 0);
  assert.equal(r.usage.byPhase.intake.knownTokens, 400);
  assert.equal(r.usage.byPhase.execution.knownTokens, 350);
  assert.deepEqual(r.usage.sources, ['scripted-provider']);

  assert.equal(r.interventions.clarifications, 1);
  assert.equal(r.interventions.approvals, 1);
  assert.equal(r.interventions.corrections, 1);
  assert.equal(r.interventions.reworks, 1);
  assert.deepEqual(
    r.interventions.events.map((e) => e.kind),
    ['clarification', 'approval', 'correction', 'rework'],
  );
  assert.equal(r.firstDelivery?.passed, 0);
  assert.equal(r.finalReview?.passed, 1);
});

test('one call without a count makes the total unknown; the measured part stays visible', async () => {
  const d = await setup(SCRIPT);
  const orderId = await submit(d, 'An unmeasured order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.equal(r.usage.totalTokens, null);
  assert.equal(r.usage.knownTokens, 400);
  assert.equal(r.usage.calls, 2);
  assert.equal(r.usage.unmeasuredCalls, 1);
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /usage: +unknown: 1 of 2 call\(s\) unmeasured; 400 tokens known/);
});
