// Drill "Count interventions and usage" (plan §2). A correction and its rework
// count separately from a routine clarification and approval. Calls of 400,
// 250 and 100 tokens total 750; duplicate callbacks add nothing; one call
// without a count makes the total unknown.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { cleanup, queryDb, runCli } from '../helpers/harness.ts';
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
    match: 'observed',
    intake: [
      {
        respond: 'proposal',
        proposal: proposal(),
        usage: [{ ...use('call-i', 'intake', 30), models: [{ model: 'scripted-model', freshInputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: null }], turns: 2, durationMs: 800, end: 'success' }],
      },
    ],
    execute: [
      {
        respond: 'artifacts',
        files: [{ path: 'result.txt', content: 'x\n' }],
        // One bad name among good ones, a bad turn count and an end outside the list: each reads null, the tokens stay.
        usage: [{ ...use('call-x', 'execution', 50), models: [{ model: 'ok', outputTokens: 1 }, { model: 'y'.repeat(201) }], turns: -1, durationMs: 5, end: 'error_max_turns' }],
        usageCallbacks: [{ ...use('call-y', 'execution', 7), models: [{ model: 'cb-model', freshInputTokens: 'x', outputTokens: 7 }], end: 'max_turns' }, use('call-z', 'execution', 1)],
      },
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

test('the models, turns, duration and end of a call are stored as reported, and what is out of shape is null without costing the call its tokens', async () => {
  const d = await setup(SCRIPT);
  const orderId = await submit(d, 'An observed order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const rows = queryDb<{ call_id: string; total_tokens: number | null; models: string | null; turns: number | null; duration_ms: number | null; end_kind: string | null }>(
    d.sb,
    'SELECT call_id, total_tokens, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? ORDER BY call_id',
    orderId,
  );
  const by = (id: string) => rows.find((r) => r.call_id === id);
  assert.deepEqual(by('call-i'), { call_id: 'call-i', total_tokens: 30, models: JSON.stringify([{ model: 'scripted-model', freshInputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: null }]), turns: 2, duration_ms: 800, end_kind: 'success' });
  assert.deepEqual(by('call-x'), { call_id: 'call-x', total_tokens: 50, models: null, turns: null, duration_ms: 5, end_kind: null });
  assert.deepEqual(by('call-y'), { call_id: 'call-y', total_tokens: 7, models: JSON.stringify([{ model: 'cb-model', freshInputTokens: null, outputTokens: 7, cacheReadTokens: null, cacheWriteTokens: null }]), turns: null, duration_ms: null, end_kind: 'max_turns' });
  assert.deepEqual(by('call-z'), { call_id: 'call-z', total_tokens: 1, models: null, turns: null, duration_ms: null, end_kind: null });
  assert.equal((await report(d, orderId)).report?.usage.totalTokens, 88);
});

test('the report says, per model, how many calls used it and the four counts, and how many calls named none; status holds none of it', async () => {
  const d = await setup(SCRIPT);
  const orderId = await submit(d, 'An observed order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  // The JSON as the command gives it: the keys of usage, of usage.models and of one model.
  const json = JSON.parse((await runCli(d.sb, d.project, ['report', orderId, '--json'])).stdout) as { report: { usage: Record<string, unknown> } };
  const usage = json.report.usage as { models: { byModel: Record<string, unknown>[]; unnamedCalls: number } };
  assert.deepEqual(Object.keys(json.report.usage).sort(), ['byPhase', 'calls', 'knownTokens', 'models', 'sources', 'totalTokens', 'unmeasuredCalls']);
  assert.deepEqual(Object.keys(usage.models).sort(), ['byModel', 'unnamedCalls']);
  assert.deepEqual(Object.keys(usage.models.byModel[0] ?? {}).sort(), ['cacheReadTokens', 'cacheWriteTokens', 'calls', 'freshInputTokens', 'model', 'outputTokens']);
  assert.deepEqual(usage.models, {
    byModel: [
      { model: 'scripted-model', calls: 1, freshInputTokens: 10, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: null },
      { model: 'cb-model', calls: 1, freshInputTokens: null, outputTokens: 7, cacheReadTokens: null, cacheWriteTokens: null },
    ],
    // call-x (one bad name spoils its list) and call-z name none.
    unnamedCalls: 2,
  });
  const plain = (await runCli(d.sb, d.project, ['report', orderId])).stdout.split('\n');
  const at = plain.indexOf("  by model, as reported (the program's internal calls included):");
  assert.ok(at > 0, plain.join('\n'));
  assert.deepEqual(plain.slice(at, at + 4), [
    "  by model, as reported (the program's internal calls included):",
    '    scripted-model: 1 call(s), 10 fresh input, 0 read from cache, unknown written to cache, 20 output',
    '    cb-model: 1 call(s), unknown fresh input, unknown read from cache, unknown written to cache, 7 output',
    '  2 call(s) did not report a model',
  ]);
  // Status does not carry it.
  const status = (await runCli(d.sb, d.project, ['status', orderId, '--json'])).stdout;
  assert.ok(!status.includes('"models"') && !status.includes('byModel'), status);
});
