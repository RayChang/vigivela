// Token totals: each distinct call counts once, and one unmeasured call makes
// the total unknown while the measured part stays visible.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { USAGE_PHASES, type UsageEntry } from '../../src/core/contracts.ts';
import { summarizeUsage } from '../../src/engine/usage.ts';
import { getReport } from '../../src/store/execution.ts';

const call = (callId: string, totalTokens: number | null, phase: UsageEntry['phase'] = 'execution'): UsageEntry => ({
  callId,
  phase,
  source: 'scripted',
  inputTokens: null,
  outputTokens: null,
  totalTokens,
  models: null,
  turns: null,
  durationMs: null,
  end: null,
});

test('calls of 400, 250 and 100 tokens total 750, and a duplicate callback adds nothing', () => {
  const usage = summarizeUsage([call('a', 400, 'intake'), call('b', 250), call('c', 100), call('c', 100)]);
  assert.equal(usage.totalTokens, 750);
  assert.equal(usage.calls, 3);
  assert.equal(usage.byPhase.intake.knownTokens, 400);
  assert.equal(usage.byPhase.execution.knownTokens, 350);
});

test('one call without a count makes the total unknown and keeps the known part', () => {
  const usage = summarizeUsage([call('a', 400), call('b', null), call('c', 100)]);
  assert.equal(usage.totalTokens, null);
  assert.equal(usage.knownTokens, 500);
  assert.equal(usage.unmeasuredCalls, 1);
});

test('without a provider total, disjoint input and output counts are added', () => {
  const usage = summarizeUsage([{ ...call('a', null), inputTokens: 30, outputTokens: 12 }]);
  assert.equal(usage.totalTokens, 42);
});

test('the calls of the judging roles are counted in phases of their own, and every phase has an entry', () => {
  const usage = summarizeUsage([call('a', 400), call('n', 30, 'negotiation'), call('e1', 50, 'evaluation'), call('e2', null, 'evaluation'), call('r', 70, 'resolution')]);
  assert.deepEqual(Object.keys(usage.byPhase), [...USAGE_PHASES]);
  assert.deepEqual(usage.byPhase.negotiation, { calls: 1, measuredCalls: 1, knownTokens: 30 });
  assert.deepEqual(usage.byPhase.evaluation, { calls: 2, measuredCalls: 1, knownTokens: 50 });
  assert.deepEqual(usage.byPhase.arbitration, { calls: 0, measuredCalls: 0, knownTokens: 0 });
  assert.deepEqual(usage.byPhase.resolution, { calls: 1, measuredCalls: 1, knownTokens: 70 });
  // What the roles used is part of the order's total.
  assert.equal(usage.knownTokens, 550);
  assert.equal(usage.totalTokens, null);
});

test('a report stored before the judging roles existed reads with their phases empty and its own as they were', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE reports (order_id TEXT PRIMARY KEY, revision INTEGER, outcome TEXT, report TEXT, created_at TEXT)');
  const intake = { calls: 2, measuredCalls: 2, knownTokens: 400 };
  const empty = { calls: 0, measuredCalls: 0, knownTokens: 0 };
  const stored = {
    orderId: 'ord_1',
    usage: { totalTokens: 400, knownTokens: 400, calls: 2, unmeasuredCalls: 0, byPhase: { intake, execution: empty, review: empty, retry: empty }, sources: ['p'] },
    firstDelivery: null,
    finalReview: null,
    earlierRevisions: [],
  };
  db.query("INSERT INTO reports VALUES ('ord_1', 1, 'succeeded', ?, 't')").run(JSON.stringify(stored));
  const usage = getReport(db, 'ord_1')?.usage;
  assert.deepEqual(usage, { ...stored.usage, models: null, byPhase: { intake, execution: empty, review: empty, retry: empty, negotiation: empty, evaluation: empty, arbitration: empty, resolution: empty, renewal: empty } });
  db.close();
});

test('a report stored before decisions carried a verdict reads every decision as an allow, and keeps a verdict it has', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE reports (order_id TEXT PRIMARY KEY, revision INTEGER, outcome TEXT, report TEXT, created_at TEXT)');
  const empty = { calls: 0, measuredCalls: 0, knownTokens: 0 };
  const decision = { gate: 'start', mode: 'auto', decider: 'rule', reason: 'r', at: 't', policyDigest: null, ruleId: null };
  const stored = {
    orderId: 'ord_1',
    usage: { totalTokens: 0, knownTokens: 0, calls: 0, unmeasuredCalls: 0, byPhase: { intake: empty, execution: empty, review: empty, retry: empty }, sources: [] },
    autonomy: { blocks: [], decisions: [decision, { ...decision, gate: 'accept', verdict: 'deny' }], leftOut: [], refused: [], assumptions: [], verification: [] },
    firstDelivery: null,
    finalReview: null,
    earlierRevisions: [],
  };
  db.query("INSERT INTO reports VALUES ('ord_1', 1, 'succeeded', ?, 't')").run(JSON.stringify(stored));
  assert.deepEqual(getReport(db, 'ord_1')?.autonomy?.decisions.map((d) => [d.gate, d.verdict]), [['start', 'allow'], ['accept', 'deny']]);
  db.close();
});

test('a report stored without autonomy.assumptions or autonomy.resolverAnswers reads empty lists; both are kept as stored', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE reports (order_id TEXT PRIMARY KEY, revision INTEGER, outcome TEXT, report TEXT, created_at TEXT)');
  const empty = { calls: 0, measuredCalls: 0, knownTokens: 0 };
  const base = { usage: { totalTokens: 0, knownTokens: 0, calls: 0, unmeasuredCalls: 0, byPhase: { intake: empty, execution: empty, review: empty, retry: empty }, sources: [] }, firstDelivery: null, finalReview: null, earlierRevisions: [] };
  const autonomy = { blocks: [], decisions: [], leftOut: [], refused: [], verification: [] };
  const line = 'Asked: Which file? Assumed: a.csv';
  const auto = { questionId: 'qst_1', question: 'Which file?', answer: 'a.csv', assumed: true, evidence: ['docs/a.txt'], answeredBy: 'resolver:scripted:default', mode: 'auto', personAnswer: null };
  const shadow = { questionId: 'qst_2', question: 'Which sheet?', answer: 'sheet one', assumed: false, evidence: [], answeredBy: 'resolver:scripted:default', mode: 'shadow', personAnswer: 'the second' };
  const stored: [string, unknown][] = [
    ['ord_1', { ...base, orderId: 'ord_1', autonomy }],
    ['ord_2', { ...base, orderId: 'ord_2', autonomy: { ...autonomy, assumptions: [], resolverAnswers: [] } }],
    ['ord_3', { ...base, orderId: 'ord_3', autonomy: { ...autonomy, assumptions: [line], resolverAnswers: [auto, shadow] } }],
    ['ord_4', { ...base, orderId: 'ord_4', autonomy: { ...autonomy, assumptions: ['an earlier line'] } }],
  ];
  for (const [id, report] of stored) db.query("INSERT INTO reports VALUES (?, 1, 'succeeded', ?, 't')").run(id, JSON.stringify(report));
  for (const id of ['ord_1', 'ord_2']) {
    assert.deepEqual(getReport(db, id)?.autonomy?.assumptions, [], id);
    assert.deepEqual(getReport(db, id)?.autonomy?.resolverAnswers, [], id);
  }
  assert.deepEqual(getReport(db, 'ord_3')?.autonomy?.assumptions, [line]);
  assert.deepEqual(getReport(db, 'ord_3')?.autonomy?.resolverAnswers, [auto, shadow]);
  // A report stored with lines and without the new list keeps its lines as they are.
  assert.deepEqual(getReport(db, 'ord_4')?.autonomy?.assumptions, ['an earlier line']);
  assert.deepEqual(getReport(db, 'ord_4')?.autonomy?.resolverAnswers, []);
  db.close();
});

const mu = (model: string, fresh: number | null, out: number | null, read: number | null = 0, write: number | null = 0) => ({ model, freshInputTokens: fresh, outputTokens: out, cacheReadTokens: read, cacheWriteTokens: write });
const named = (callId: string, models: UsageEntry['models']): UsageEntry => ({ ...call(callId, 10), models });

test('models: two models in one call each count the call once, in the order of first use', () => {
  const usage = summarizeUsage([named('a', [mu('big', 1, 2, 3, 4), mu('small', 5, 6)])]);
  assert.deepEqual(usage.models, {
    byModel: [
      { model: 'big', calls: 1, freshInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 },
      { model: 'small', calls: 1, freshInputTokens: 5, outputTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0 },
    ],
    unnamedCalls: 0,
  });
});

test('models: one model in two calls adds the counts and counts two calls', () => {
  const usage = summarizeUsage([named('a', [mu('big', 1, 2, 3, 4)]), named('b', [mu('big', 10, 20, 30, 40)])]);
  assert.deepEqual(usage.models?.byModel, [{ model: 'big', calls: 2, freshInputTokens: 11, outputTokens: 22, cacheReadTokens: 33, cacheWriteTokens: 44 }]);
});

test('models: a count one call did not report makes that count null, the others stay', () => {
  const usage = summarizeUsage([named('a', [mu('big', 1, 2, null, 4)]), named('b', [mu('big', 10, 20, 30, 40)])]);
  assert.deepEqual(usage.models?.byModel, [{ model: 'big', calls: 2, freshInputTokens: 11, outputTokens: 22, cacheReadTokens: null, cacheWriteTokens: 44 }]);
});

test('models: a model named twice in one entry counts one call and both counts', () => {
  const usage = summarizeUsage([named('a', [mu('big', 1, 2), mu('big', 3, 4)])]);
  assert.deepEqual(usage.models?.byModel, [{ model: 'big', calls: 1, freshInputTokens: 4, outputTokens: 6, cacheReadTokens: 0, cacheWriteTokens: 0 }]);
});

test('models: an empty list adds neither a model nor an unnamed call; a null list is an unnamed call', () => {
  const usage = summarizeUsage([named('a', []), named('b', null), named('c', null)]);
  assert.deepEqual(usage.models, { byModel: [], unnamedCalls: 2 });
  assert.equal(usage.calls, 3);
});

test('models: no calls give an empty list and no unnamed call; a repeated callId counts once', () => {
  assert.deepEqual(summarizeUsage([]).models, { byModel: [], unnamedCalls: 0 });
  const usage = summarizeUsage([named('a', [mu('big', 1, 2)]), named('a', [mu('big', 1, 2)])]);
  assert.equal(usage.models?.byModel[0]?.calls, 1);
  assert.equal(usage.models?.byModel[0]?.freshInputTokens, 1);
});

test('models: a report stored without the field reads models null; one with it is kept', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE reports (order_id TEXT PRIMARY KEY, revision INTEGER, outcome TEXT, report TEXT, created_at TEXT)');
  const empty = { calls: 0, measuredCalls: 0, knownTokens: 0 };
  const base = { totalTokens: 0, knownTokens: 0, calls: 0, unmeasuredCalls: 0, byPhase: { intake: empty }, sources: [] };
  const stored = (id: string, usage: object) => db.query("INSERT INTO reports VALUES (?, 1, 'succeeded', ?, 't')").run(id, JSON.stringify({ orderId: id, usage, firstDelivery: null, finalReview: null, earlierRevisions: [] }));
  stored('old', base);
  stored('new', { ...base, models: { byModel: [], unnamedCalls: 3 } });
  assert.equal(getReport(db, 'old')?.usage.models, null);
  assert.deepEqual(getReport(db, 'new')?.usage.models, { byModel: [], unnamedCalls: 3 });
  db.close();
});

test('a report stored without a closure reads closure null; one that has it keeps it', () => {
  const db = new Database(':memory:');
  db.run('CREATE TABLE reports (order_id TEXT PRIMARY KEY, revision INTEGER, outcome TEXT, report TEXT, created_at TEXT)');
  const empty = { calls: 0, measuredCalls: 0, knownTokens: 0 };
  const base = { usage: { totalTokens: 0, knownTokens: 0, calls: 0, unmeasuredCalls: 0, byPhase: { intake: empty, execution: empty, review: empty, retry: empty }, sources: [] }, firstDelivery: null, finalReview: null, earlierRevisions: [] };
  const closure = { code: 'failed', heldBy: ['unavailable'] };
  for (const [id, report] of [['ord_1', { ...base, orderId: 'ord_1' }], ['ord_2', { ...base, orderId: 'ord_2', closure }]] as const) {
    db.query("INSERT INTO reports VALUES (?, 1, 'succeeded', ?, 't')").run(id, JSON.stringify(report));
  }
  assert.equal(getReport(db, 'ord_1')?.closure, null);
  assert.deepEqual(getReport(db, 'ord_2')?.closure, closure);
  db.close();
});
