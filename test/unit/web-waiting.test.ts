// What the page offers an owner whose order waits (src/web/waiting/): a sentence for every cause, the ways on that the
// service allows and no other, and an answer in the AI's own words whatever language it was read in. How it looks and
// that a click arrives: test/integration/dashboard.test.ts.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { WAITING_CAUSES } from '../../src/core/causes.ts';
import type { ConfigView, DecisionCommand, OrderStatus, WorkOrder } from '../../src/core/contracts.ts';
import type { OrderPage, OrderRowView } from '../../src/core/page-views.ts';
import { isPageAct } from '../../src/core/protocol.ts';
import { UNAVAILABLE_REASON_LIST } from '../../src/executor/adapter.ts';
import { toldOf } from '../../src/web/waiting/causes.ts';
import { changesOf } from '../../src/web/waiting/changes.ts';
import { choiceSent, choicesOf } from '../../src/web/waiting/choosing.ts';
import { answerOf, didIt, longestFirst, movesOf, shownIn, type Move } from '../../src/web/waiting/moves.ts';

type Decision = NonNullable<OrderStatus['pendingDecision']>;
const waits = (cause: string, kind: Decision['kind'] | null, commands: DecisionCommand[], more: { series?: OrderPage['series']; question?: OrderStatus['pendingQuestion'] } = {}) =>
  ({
    row: { cause },
    status: { orderId: 'ord_1', projectId: 'prj_1', stateVersion: 7, pendingDecision: kind === null ? null : { kind, commands, mainLine: 'main' }, pendingQuestion: more.question ?? null },
    series: more.series ?? null,
  }) as unknown as Pick<OrderPage, 'row' | 'status' | 'series'>;
const brief = (moves: Move[]) => moves.map((m) => [m.method, m.weight, m.says]);

test('every cause the service has a name for says the next step in both languages, those of an AI that cannot be used among them; another name says nothing', () => {
  for (const cause of WAITING_CAUSES) {
    const told = toldOf(cause);
    for (const text of [told?.next.en, told?.next.zh, told?.why.en, told?.why.zh]) assert.ok(text, cause);
    assert.match(told?.next.zh ?? '', /\p{Script=Han}/u, cause);
    assert.doesNotMatch(told?.next.en ?? '', /^[A-Z][a-z]/, `${cause}: it follows "Next:"`);
  }
  for (const reason of UNAVAILABLE_REASON_LIST) assert.ok(toldOf(`executor_${reason}`), reason);
  for (const other of ['a_cause_of_tomorrow', 'constructor', null]) assert.equal(toldOf(other), null);
  // Where the owner can do something else than the cause says, the step says that.
  for (const [cause, but] of [['limit_reached', 'closes'], ['change_pending', 'no_agreeing'], ['push_needs_login', 'token'], ['series_look', 'last']] as const) {
    assert.notEqual(toldOf(cause, but)?.next.en, toldOf(cause)?.next.en, but);
    assert.match(toldOf(cause, but)?.next.zh ?? '', /\p{Script=Han}/u, but);
  }
});

test('the buttons are the decisions the service allows, the way on first, each at the state it was read in', () => {
  const stopped = movesOf(waits('limit_reached', 'resolve_block', ['retry', 'fail', 'cancel']));
  assert.deepEqual(brief(stopped), [['order.retry', 'main', null], ['order.fail', 'quiet', 'reason'], ['order.cancel', 'quiet', 'reason']]);
  assert.deepEqual(stopped[0]?.params, { projectId: 'prj_1', orderId: 'ord_1', at: 7 });
  assert.equal(stopped[1]?.command, 'vigivela fail ord_1 "<reason>" --at 7');
  const closing = waits('not_authorized', 'resolve_block', ['fail', 'cancel']);
  assert.deepEqual(brief(movesOf(closing))[0], ['order.fail', 'main', 'reason']);
  assert.deepEqual(brief(movesOf(waits('judgment_pending', 'judge' as never, ['approve', 'return', 'retry', 'cancel']))).map(([m, w]) => [m, w]), [['order.approve', 'main'], ['order.retry', 'side'], ['order.return', 'side'], ['order.cancel', 'quiet']]);
  // Nothing to decide on, but it can be given up.
  assert.deepEqual(brief(movesOf(waits('intake_not_started', null, []))), [['order.cancel', 'quiet', 'reason']]);
  assert.deepEqual(movesOf(waits('in_series', null, [])), []);
  // One main way at most, whatever the cause is, and nothing the page may not ask.
  for (const cause of WAITING_CAUSES) {
    for (const [kind, commands] of [['take_in', ['take', 'return', 'cancel']], ['take_in', ['take']], ['resolve_block', ['retry', 'fail', 'cancel']]] as const) {
      const moves = movesOf(waits(cause, kind, [...commands]));
      assert.ok(moves.filter((m) => m.weight === 'main').length <= 1, `${cause} ${kind}`);
      for (const move of moves) assert.ok(isPageAct(move.method), move.method);
    }
  }
});

test('a result is taken in, sent or told of by the one way that fits, and what may be a secret goes only at the state that was seen', () => {
  const of = (cause: string) => movesOf(waits(cause, 'take_in', ['take', 'return', 'cancel']));
  assert.deepEqual([of('not_taken_in')[0]?.method, of('not_taken_in')[0]?.label.en], ['order.take', 'Take it into main']);
  assert.equal(of('request_gone')[0]?.params.merged, true);
  assert.deepEqual([of('push_refused')[0]?.params.anyway, of('push_refused')[0]?.params.at], [false, null]);
  assert.deepEqual([of('secret_found')[0]?.params.anyway, of('secret_found')[0]?.params.at], [true, 7]);
  // The service answers a push that was refused too, and an owner who read "Sent" would wait for nothing.
  assert.deepEqual([didIt('order.push', { sent: false }), didIt('order.push', { sent: false, joins: true }), didIt('order.push', { sent: true }), didIt('order.approve', {})], [false, true, true, true]);
  // It is merged at the remote: a button here would only bring it to this machine.
  for (const cause of ['request_open', 'request_to_open', 'request_clash', 'secret_found']) assert.ok(!of(cause).some((m) => m.method === 'order.take'), cause);
});

test('a series that stopped is let on, or given up, from the order it stopped at', () => {
  const series = (why: 'look' | 'ended', holds: number[]) => ({ seriesId: 'ser_1', title: 'S', orders: [], stop: { orderId: 'ord_0', place: 1, why, holds } }) as unknown as OrderPage['series'];
  const moves = movesOf(waits('series_held', null, [], { series: series('ended', [2]) }));
  assert.deepEqual(brief(moves), [['series.go-on', 'main', null], ['series.cancel', 'quiet', 'reason']]);
  assert.deepEqual(moves[0]?.params, { projectId: 'prj_1', seriesId: 'ser_1', orderId: 'ord_0' });
  const label = (why: 'look' | 'ended', holds: number[]) => movesOf(waits('series_look', null, [], { series: series(why, holds) }))[0]?.label.en;
  assert.equal(new Set([label('ended', [2]), label('look', [2]), label('look', [])]).size, 3);
});

test('an answer is sent in the AI\'s own words, whatever language it was read in', () => {
  const question = { questionId: 'q', text: 'Which?', expectedDecision: 'One.', textIn: { language: 'zh-TW', text: '哪個？' }, choices: [{ answer: 'This', answerIn: '這個', recommended: true }, { answer: 'That', recommended: false }] };
  const asked = waits('question_pending', 'answer_question', ['reply', 'cancel'], { question });
  assert.deepEqual(answerOf(asked, 'zh')?.choices, [{ answer: 'This', shown: '這個', recommended: true }, { answer: 'That', shown: 'That', recommended: false }]);
  assert.deepEqual(answerOf(asked, 'en')?.choices.map((c) => c.shown), ['This', 'That']);
  assert.deepEqual([answerOf(asked, 'en')?.move.method, brief(movesOf(asked))], ['order.reply', [['order.cancel', 'quiet', 'reason']]]);
  assert.equal(answerOf(waits('approval_pending', 'approve_revision', ['approve']), 'en'), null);
  // An owner of a third language reads theirs on either page.
  assert.deepEqual(shownIn('Which?', { language: 'ja', text: 'どれ？' }, 'en'), { shown: 'どれ？', original: 'Which?' });
  assert.deepEqual(shownIn('Which?', question.textIn, 'en'), { shown: 'Which?', original: null });
  assert.deepEqual(shownIn('Which?', null, 'zh'), { shown: 'Which?', original: null });
});

test('a change shows only what differs, the command of a criterion too, and a field whose lines are the same is named all the same', () => {
  const order = (over: object) => ({ goal: 'G', deliverables: [{ path: 'a', description: '' }], criteria: [{ id: 'A', expected: 'It holds.', check: { kind: 'command', run: ['bun', 'test'] } }], budget: null, ...over }) as unknown as WorkOrder;
  const then = order({ deliverables: [{ path: 'a', description: '' }, { path: 'b', description: 'New.' }], criteria: [{ id: 'A', expected: 'It holds.', check: { kind: 'command', run: ['rm', 'x'] } }] });
  assert.deepEqual(changesOf(order({}), then, ['deliverables', 'criteria', 'goal']), [
    { field: 'deliverables', out: [], into: ['b: New.'] },
    { field: 'criteria', out: ['It holds. (bun test)'], into: ['It holds. (rm x)'] },
    { field: 'goal', out: [], into: [] },
  ]);
});

test('an AI is offered where it is ready, the one agreed on first, and one chosen again keeps what was set for it', () => {
  const at = (executor: string, status: string, billingSource: string | null) => ({ executor, status, billingSource, program: null, version: null, detail: null });
  const view = (executor: object | null) => ({ connections: [at('claude-code', 'ready', 'subscription:max'), at('codex-cli', 'ready', 'subscription:plus'), at('model-api', 'ready', 'api_key:X'), at('scripted', 'ready', 'x')], executor }) as unknown as ConfigView;
  assert.deepEqual(choicesOf(view(null), 'codex-cli').ready.map((c) => c.executor), ['codex-cli', 'claude-code']);
  const inUse = choicesOf(view({ executor: 'model-api' }), 'model-api');
  assert.deepEqual([inUse.ready.some((c) => c.executor === 'model-api'), inUse.byKey], [true, false]);
  // Its key is named in a terminal: told where it is the one agreed on, or the only one there is.
  const only = { ...view(null), connections: [at('model-api', 'ready', 'api_key:X')] } as unknown as ConfigView;
  assert.deepEqual([choicesOf(view(null), null).byKey, choicesOf(view(null), 'model-api').byKey, choicesOf(only, null).byKey], [false, true, true]);
  const was = { executor: 'codex-cli', model: 'm', credential: null, budget: { maxAttempts: 4, maxTokens: null }, callTimeoutSeconds: 60 } as never;
  const [codex, claude] = choicesOf(view(null), 'codex-cli').ready;
  assert.ok(codex && claude);
  assert.deepEqual(choiceSent(claude, was), { executor: 'claude-code', billing: 'subscription:max' });
  assert.deepEqual([choiceSent(codex, was).model, choiceSent(codex, was).maxAttempts], ['m', 4]);
  assert.equal(choiceSent(codex, { ...(was as object), attemptsNamed: false } as never).maxAttempts, null, 'a number that was not named is sent as not named');
  assert.equal(choiceSent(codex, { ...(was as object), planningModel: 'p' } as never).planningModel, 'p', 'the planning keeps its model with the same AI');
  assert.deepEqual([choiceSent(codex, { ...(was as object), lighterWork: true } as never).lighterWork, 'lighterWork' in choiceSent(codex, was)], [true, false]);
  assert.deepEqual([choiceSent(codex, { ...(was as object), strongerWork: true } as never).strongerWork, 'strongerWork' in choiceSent(codex, was)], [true, false]);
});

test('the strip leads to the order that has waited longest', () => {
  const row = (orderId: string, stands: string, since: string) => ({ projectId: 'p', project: null, row: { orderId, stands, since } as unknown as OrderRowView });
  assert.deepEqual(longestFirst([row('b', 'waiting', '2026-02'), row('c', 'working', '2026-01'), row('a', 'waiting', '2026-01')]).map((w) => w.row.orderId), ['a', 'b']);
});
