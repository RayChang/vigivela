// The words the status has for who works on an order and since when.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { ordersFound, orderList } from '../../src/cli/format.ts';
import { endsTheWait } from '../../src/cli/wait.ts';
import type { OrderList } from '../../src/core/contracts.ts';
import { executorName, startedWords, statusRow, largeWords, workedWords } from '../../src/core/words.ts';

test('an executor has the name a person knows it by, and any other goes by its own', () => {
  assert.equal(executorName('claude-code'), 'Claude Code');
  assert.equal(executorName('model-api'), 'the model API');
  assert.equal(executorName('scripted'), 'scripted');
});

test('a start is the time of day in UTC and how long ago it was', () => {
  const at = '2026-12-20T02:56:11.123Z';
  for (const [now, ago] of [
    ['2026-12-20T02:56:11.123Z', 'just now'],
    ['2026-12-20T02:57:11.122Z', 'just now'],
    ['2026-12-20T02:57:11.123Z', '1 min ago'],
    ['2026-12-20T03:56:11.122Z', '59 min ago'],
    ['2026-12-20T03:56:11.123Z', '1 h 0 min ago'],
    ['2026-12-21T05:01:12.000Z', '26 h 5 min ago'],
    // A clock that was set back.
    ['2026-12-20T02:50:00.000Z', 'just now'],
  ] as const) assert.equal(startedWords(at, now), `started 02:56 UTC, ${ago}`, now);
});

test('who worked an order is told with how often and how hard, and a model that is not the usual one by what it is', () => {
  const by = { model: 'm', whose: 'usual' as const, attempts: 1, effort: 'medium' as const };
  assert.deepEqual([workedWords(by, 'en'), workedWords({ ...by, whose: 'lighter', effort: 'high' }, 'en'), workedWords({ ...by, model: null, attempts: 3, effort: 'xhigh' }, 'en'), workedWords({ ...by, effort: null }, 'en')],
    ['m: 1 attempt, at medium effort', 'm (a lighter model): 1 attempt, at high effort', "the agent's own choice of model: 3 attempts, up to extra high effort", 'm: 1 attempt']);
  assert.deepEqual([workedWords(by, 'zh'), workedWords({ ...by, whose: 'lighter', attempts: 2, effort: 'max' }, 'zh')], ['m：做了 1 次，推理強度「中等」', 'm（較輕的模型）：做了 2 次，推理強度最高到「最高」']);
  assert.match(workedWords({ ...by, whose: 'stronger' }, 'en'), /^m \(a stronger model\)/);
  assert.equal(largeWords({ by: 'stronger' }, 'en'), 'a stronger model does it');
  assert.equal(largeWords({ by: 'usual' }, 'en'), 'the usual model does it');
  assert.equal(largeWords({ by: 'usual', why: 'switch_off' }, 'en'), 'the usual model does it; you can allow a stronger one (--stronger-work)');
  assert.deepEqual([largeWords({ by: 'usual', why: 'none_above' }, 'zh'), largeWords({ by: 'usual', why: 'not_to_be_had' }, 'en')], ['由平常的模型做，沒有更強的可用', 'the usual model does it: the stronger one was not to be had']);
});

test('a row of status puts its value in the column after a name padded to 15, two spaces in', () => {
  assert.equal(statusRow(['state', 'running']), '  state:         running');
  assert.equal(statusRow(['recommended', 'reply: Only an answer lets the work go on.']), '  recommended:   reply: Only an answer lets the work go on.');
});

type Listed = OrderList['orders'][number];
const person = { actor: 'person', description: 'Do it.' };
const listed = (orderId: string, state: string, more: object = {}): Listed => ({ orderId, state, outcome: null, waiting: null, pendingDecision: null, nextAction: { actor: 'service', description: 'Wait.' }, originalRequest: orderId, goal: null, createdAt: '2026-12-28T00:00:00.000Z', ...more }) as unknown as Listed;
const offered = (orderId: string, cause: string): Listed => listed(orderId, 'waiting_for_person', { pendingDecision: { kind: 'take_in' }, waiting: { cause, detail: '' }, nextAction: person });
const listOf = (...orders: Listed[]): OrderList => ({ projectId: 'prj_1', orders }) as unknown as OrderList;

test('a result that only waits to be merged is ready; what stands still without its owner needs them', () => {
  const marks = (order: Listed): string => /^ {2}\S+ {2}\S+ +(needs you|ready|)/m.exec(orderList(listOf(order)))?.[1] ?? '';
  for (const cause of ['request_open', 'request_to_open', 'not_taken_in']) assert.equal(marks(offered('ord_1', cause)), 'ready', cause);
  for (const cause of ['push_needs_login', 'push_refused', 'secret_found', 'request_clash', 'request_gone']) assert.equal(marks(offered('ord_1', cause)), 'needs you', cause);
  assert.equal(marks(listed('ord_1', 'blocked', { nextAction: person })), 'needs you');
  assert.equal(marks(listed('ord_1', 'running')), '');
  assert.equal(marks({ ...offered('ord_1', 'request_open'), state: 'closed' }), '');
  const told = orderList(listOf(offered('ord_1', 'request_open'), offered('ord_2', 'not_taken_in'), listed('ord_3', 'blocked', { nextAction: person })));
  assert.ok(told.endsWith('\n1 order needs you: vigivela status <id> shows what to do.\n2 results are ready to be merged: vigivela status <id> shows how.'), told);
  assert.ok(orderList(listOf(offered('ord_1', 'request_open'))).endsWith('\n1 result is ready to be merged: vigivela status <id> shows how.'));
  assert.equal(ordersFound(listOf(offered('ord_1', 'request_open'))), 'ord_1  waiting_for_person  ready\n  Do it.');
});

test('a wait for the project does not end for a result that was ready before, while another order is at work', () => {
  const look = endsTheWait();
  const ready = offered('ord_1', 'request_open');
  const ids = (orders: Listed[]): string[] => look(orders).map((o) => o.orderId);
  assert.deepEqual(ids([ready, listed('ord_2', 'running')]), []);
  assert.deepEqual(ids([ready, offered('ord_2', 'push_waits')].map((o, i) => (i === 1 ? { ...o, nextAction: { actor: 'service', description: '' } } as Listed : o))), [], 'one that is sent later is at work');
  // Another one becomes ready, or needs its owner: every order that waits is told.
  assert.deepEqual(ids([ready, offered('ord_2', 'not_taken_in'), listed('ord_3', 'running')]), ['ord_1', 'ord_2']);
  assert.deepEqual(ids([ready, listed('ord_2', 'blocked', { nextAction: person }), listed('ord_3', 'running')]), ['ord_1', 'ord_2']);
  // The ready one comes to need its owner.
  assert.deepEqual(ids([offered('ord_1', 'request_clash'), listed('ord_3', 'running')]), ['ord_1']);
  // It was worked on again, and is ready once more.
  assert.deepEqual(ids([listed('ord_1', 'running'), listed('ord_3', 'running')]), []);
  assert.deepEqual(ids([ready, listed('ord_3', 'running')]), ['ord_1']);
  // Nothing is at work any more: what is ready is what there is to do.
  const other = endsTheWait();
  assert.deepEqual(other([ready, listed('ord_3', 'running')]), []);
  assert.deepEqual(other([ready, listed('ord_3', 'closed')]).map((o) => o.orderId), ['ord_1']);
  assert.deepEqual(endsTheWait()([ready]).map((o) => o.orderId), ['ord_1'], 'nor was anything at the start');
  assert.deepEqual(endsTheWait()([listed('ord_3', 'closed')]), []);
});
