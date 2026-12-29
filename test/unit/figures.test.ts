// What `usage.show` and the bars of the page tell of a project's orders (src/service/figures.ts), with the lines of
// `vigivela numbers` below them (src/cli/usage-format.ts).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { usageLines } from '../../src/cli/usage-format.ts';
import { SCHEMA_VERSION, type ModelUsage, type UsagePhase, type UsageView } from '../../src/core/contracts.ts';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { sharesOf, tally, tokensByOrder } from '../../src/service/figures.ts';
import { openDatabase } from '../../src/store/database.ts';
import { countReviewed, insertEvent, listOrderUsage, listProjectUsage, recordUsage, titlesByOrder, type ProjectCall } from '../../src/store/engine.ts';
import { insertOrder } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const model = (name: string, more: Partial<ModelUsage> = {}): ModelUsage => ({ model: name, freshInputTokens: 10, outputTokens: 20, cacheReadTokens: 60, cacheWriteTokens: 10, ...more });
const call = (phase: UsagePhase, models: ModelUsage[] | null, totalTokens: number | null, recordedAt = '2026-12-10T12:00:00'): Omit<ProjectCall, 'orderId'> => ({ phase, models, totalTokens, inputTokens: null, outputTokens: null, recordedAt });
const sum = (list: readonly { tokens: number }[]): number => list.reduce((n, x) => n + x.tokens, 0);

test('the days, the steps and the models with the unnamed rest each add up to the tokens', () => {
  const view = tally([
    call('intake', [model('claude-opus-5-5')], 90),
    // A second model ran in this call, which its total does not hold.
    call('execution', [model('claude-opus-5-5'), model('claude-haiku-5-5')], 100, '2026-12-11T09:00:00'),
    call('retry', null, 40),
    call('evaluation', [model('mystery-9')], 100),
    call('renewal', null, null),
  ]);
  assert.equal(view.tokens, 440);
  assert.equal(view.days.reduce((n, day) => n + sum(day.models), 0), 440);
  assert.equal(sum(view.steps), 440);
  assert.equal(sum(view.models) + view.unnamed.tokens, 440);
  assert.deepEqual([view.calls, view.unmeasuredCalls, view.unnamed], [5, 1, { calls: 2, tokens: 40 }]);
  assert.deepEqual(view.steps.map((s) => [s.step, s.calls, s.tokens]), [['draft', 1, 100], ['check', 0, 0], ['work', 1, 200], ['again', 1, 40], ['review', 1, 100], ['rest', 1, 0]]);
  assert.deepEqual(view.days.map((d) => d.day), ['2026-12-10', '2026-12-11']);
  assert.deepEqual(view.days[0]?.models.map((m) => m.model), ['claude-opus-5-5', 'mystery-9', null], 'the most used first');
  assert.deepEqual(view.models.map((m) => [m.model, m.calls, m.tokens, m.cacheReadTokens, m.price === null]), [['claude-opus-5-5', 2, 200, 120, false], ['claude-haiku-5-5', 1, 100, 60, false], ['mystery-9', 1, 100, 60, true]]);
  assert.deepEqual(view.price?.unpriced, ['mystery-9']);
  assert.ok(view.price !== null && view.price.low > 0 && view.price.high >= view.price.low);
});

test('where a count of a model is missing, the total of the call stands', () => {
  const short = model('a', { freshInputTokens: null, cacheWriteTokens: null });
  assert.deepEqual(sharesOf({ models: [short], totalTokens: 500, inputTokens: null, outputTokens: null }), [{ model: 'a', tokens: 500 }]);
  assert.deepEqual(sharesOf({ models: [short, model('b')], totalTokens: 500, inputTokens: null, outputTokens: null }), [{ model: 'a', tokens: 80 }, { model: 'b', tokens: 100 }, { model: null, tokens: 320 }]);
  assert.equal(tally([call('execution', [short], 500)]).price, null);
  // Without one, what is known counts, and the call is told as not measured in full.
  const part = tally([call('execution', [short], null), call('execution', [model('b')], null)]);
  assert.deepEqual([part.tokens, part.unmeasuredCalls], [180, 1]);
});

test('nothing recorded is nothing, with every step listed and no price', () => {
  const view = tally([]);
  assert.deepEqual([view.tokens, view.calls, view.days, view.models, view.price, view.steps.length], [0, 0, [], [], null, 6]);
});

test('from the database: the calls of this project alone, its titles, and the orders never sent back', async () => {
  const db = openDatabase(join(await makeTempDir('vigivela-figures-'), 'vigivela.db'));
  const now = '2026-12-10T00:00:00.000Z';
  const project = newProjectId();
  const other = newProjectId();
  // A review belongs to an attempt, which these orders do not have: nothing here reads it.
  db.exec('PRAGMA foreign_keys = OFF');
  insertProject(db, project, '/w/one', now);
  insertProject(db, other, '/w/two', now);
  const order = (projectId: typeof project, state: 'queued' | 'review', kinds: string[], reviewed: boolean, results: string[] = ['pass']): string => {
    const orderId = newOrderId();
    insertOrder(db, { orderId, projectId, revision: 1, stateVersion: 1, state, sourceKind: 'direct', sourceInterface: 'cli', requester: 'me', originalRequest: 'Make the list sortable', createdAt: now, updatedAt: now });
    for (const kind of kinds) insertEvent(db, { orderId, revision: 1, stateVersion: 1, fromState: 'review', toState: 'queued', kind, actor: 'reviewer:vigivela', reason: null, payload: null, createdAt: now });
    if (reviewed) {
      db.query("INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at) VALUES (?, ?, 1, ?, 1, '[]', ?)").run(`rev_${orderId}`, orderId, `att_${orderId}`, now);
      for (const [i, result] of results.entries()) db.query("INSERT INTO criterion_results (review_id, criterion_id, result, reviewer, decided_at) VALUES (?, ?, ?, 'r', ?)").run(`rev_${orderId}`, `c${i}`, result, now);
    }
    recordUsage(db, orderId, null, { callId: 'c1', phase: 'execution', source: 's', inputTokens: 1, outputTokens: 2, totalTokens: 3, models: null, turns: null, durationMs: null, end: null }, now);
    return orderId;
  };
  const first = order(project, 'queued', [], true);
  order(project, 'queued', ['correction', 'correction'], true);
  order(project, 'review', [], true);
  order(project, 'queued', [], false);
  // It failed at first and was ended there, or given more to use: no correction, and not accepted at once either.
  order(project, 'queued', ['limit_reached'], true, ['pass', 'fail']);
  // A person's judgement is still awaited.
  order(project, 'queued', [], true, ['pass', 'pending']);
  // The owner closed two before they judged: one was taken as it was, the other cancelled, which says nothing of the result.
  for (const outcome of ['succeeded', 'cancelled']) db.query("UPDATE orders SET state = 'closed', outcome = ? WHERE order_id = ?").run(outcome, order(project, 'queued', [], true, ['pass', 'pending']));
  order(other, 'queued', [], true);
  assert.deepEqual(countReviewed(db, project), { orders: 4, atOnce: 2 });
  assert.deepEqual(countReviewed(db, newProjectId()), { orders: 0, atOnce: 0 });
  assert.equal(listProjectUsage(db, project).length, 8);
  // The page of an order says what its bar says, also where the call's own total holds the last model alone.
  recordUsage(db, first, null, { callId: 'c2', phase: 'review', source: 's', inputTokens: 100, outputTokens: 50, totalTokens: 150, models: [model('claude-opus-5-5'), model('claude-haiku-5-5')], turns: null, durationMs: null, end: null }, now);
  const alone = tally(listOrderUsage(db, first));
  assert.equal(tokensByOrder(db, project).get(first), alone.tokens);
  assert.ok(alone.tokens > 153);
  assert.deepEqual(titlesByOrder(db, project).get(first), { asked: 'Make the list sortable', workOrder: undefined });
  db.close();
});

test('the lines under `vigivela numbers` say the conversion, each model and what has no price', () => {
  const view: UsageView = {
    schemaVersion: SCHEMA_VERSION, projectId: newProjectId(), orders: { total: 3, open: 1, succeeded: 2, failed: 0, cancelled: 0 }, reviewed: { orders: 3, atOnce: 1 },
    ...tally([call('execution', [model('claude-opus-5-5', { costUsd: 1.5 })], 100), call('execution', [model('mystery-9')], 100), call('intake', null, 40)]),
  };
  const said = usageLines(view).join('\n');
  assert.match(said, /All 3 order\(s\) of the project used 240 tokens in 3 calls\./);
  assert.match(said, /cost: +US\$1\.50, converted at list prices \(of 2026-12-29, or as the coding agent told it\); not a bill, and not of everything/);
  assert.match(said, /claude-opus-5-5: 100 tokens .*US\$1\.50/);
  assert.match(said, /mystery-9: 100 tokens .*no price/);
  assert.match(said, /no model named: 40 tokens in 1 call, without a price/);
  assert.match(said, /not in the cost: mystery-9/);
  assert.match(usageLines({ ...view, calls: 0 }).join('\n'), /no usage to show/);
});
