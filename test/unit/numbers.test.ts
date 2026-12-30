// The reckoning of `vigivela numbers`: which orders count, what counts as having waited for the owner, and what counts
// as a fault. The command itself: test/integration/drill-order-request.test.ts.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { numbersView } from '../../src/cli/format.ts';
import { SCHEMA_VERSION, type NumbersView } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { byModels, faultShare, numbered, type EndedOrder } from '../../src/engine/numbers.ts';

type Event = EndedOrder['events'][number];
const NOW = '2026-12-24T00:00:00.000Z';
const event = (kind: string, fromState: string, toState: string, actor = 'service', reason: string | null = null): Event => ({ kind, fromState, toState, actor, reason }) as Event;

const START = event('approved', 'waiting_for_person', 'queued', 'person:a');
const DELIVERED = event('delivered', 'running', 'waiting_for_person');
const TAKEN = event('taken_in', 'waiting_for_person', 'closed', 'person:a', 'Taken in.');

const ended = (events: Event[], more: Partial<EndedOrder['order']> = {}, observations: EndedOrder['observations'] = []): EndedOrder => ({
  order: { orderId: 'ord_1' as OrderId, goal: 'Do it', outcome: 'succeeded', closedAt: '2026-12-01T00:00:00.000Z', ...more },
  events,
  observations,
  usage: { totalTokens: 100, knownTokens: 100 },
  workedBy: [{ model: 'claude-opus-5-6', whose: 'usual', attempts: 1, effort: 'medium' }],
});
const count = (...args: Parameters<typeof ended>): ReturnType<typeof numbered> => numbered(ended(...args), NOW);

test('what the owner is asked before the start, and the wait for them to take the result in, are no stops; what comes between is', () => {
  const asked = event('question_asked', 'draft', 'waiting_for_person', 'executor');
  assert.deepEqual(count([asked, START, DELIVERED, event('request_news', 'waiting_for_person', 'waiting_for_person'), TAKEN])?.stops, []);

  const between: [Event, string][] = [
    [event('question_asked', 'running', 'waiting_for_person', 'executor'), 'a question'],
    [event('change_proposed', 'running', 'waiting_for_person', 'executor'), 'a change of what was agreed'],
    [event('judgment_requested', 'review', 'waiting_for_person', 'reviewer'), 'a point of the result to judge'],
    [event('limit_reached', 'running', 'blocked'), 'it could not go on by itself'],
    [event('retried', 'waiting_for_executor', 'queued', 'person:a'), 'the AI could not be used, or a call failed'],
  ];
  assert.deepEqual(count([START, ...between.map(([e]) => e), DELIVERED, TAKEN])?.stops, between.map(([, said]) => said));
  // The service went on by itself, as it does after the limit of a subscription.
  assert.deepEqual(count([START, event('executor_unavailable', 'running', 'waiting_for_retry'), event('resumed', 'waiting_for_retry', 'queued'), DELIVERED, TAKEN])?.stops, []);
  // Where results go straight into the project there is no delivery: everything up to the end is between.
  assert.deepEqual(count([START, event('judgment_requested', 'review', 'waiting_for_person', 'reviewer'), event('accepted', 'waiting_for_person', 'closed', 'person:a')])?.stops, ['a point of the result to judge']);
});

test('a fault told later, a result sent back and one never taken in are faults; the correction of a reviewer is none', () => {
  const back = event('correction', 'waiting_for_person', 'queued', 'person:a', 'The colour is wrong.');
  assert.deepEqual(count([START, event('correction', 'review', 'queued', 'reviewer', 'A fails.'), DELIVERED, TAKEN])?.fault, null);
  assert.deepEqual(count([START, DELIVERED, back, DELIVERED, TAKEN])?.fault, { kind: 'sent_back', what: 'The colour is wrong.' });
  assert.deepEqual(count([START, DELIVERED, back, DELIVERED, TAKEN], {}, [{ kind: 'missed_defect', note: 'It adds wrong.' }])?.fault, { kind: 'told', what: 'It adds wrong.' });
  assert.deepEqual(count([START, DELIVERED, TAKEN], {}, [{ kind: 'false_rejection', note: 'x' }])?.fault, null, 'a result that was too good for its review is no fault');
  assert.deepEqual(count([START, DELIVERED, event('cancelled', 'waiting_for_person', 'closed', 'person:a', 'It clashes.')], { outcome: 'cancelled' })?.fault, { kind: 'not_taken_in', what: 'It clashes.' });
});

test('an order withdrawn while nothing waited for its owner does not count; one that failed always counts against both numbers', () => {
  const cancelled = event('cancelled', 'running', 'closed', 'person:a', 'Not needed.');
  assert.equal(count([cancelled], { outcome: 'cancelled' }), null, 'before the start');
  assert.equal(count([START, cancelled], { outcome: 'cancelled' }), null, 'under way');
  assert.deepEqual(count([START, event('question_asked', 'running', 'waiting_for_person', 'executor'), cancelled], { outcome: 'cancelled' })?.stops, ['a question']);
  const failed = event('failed', 'blocked', 'closed', 'person:a', 'No way.');
  const never = count([failed], { outcome: 'failed' });
  assert.deepEqual([never?.stops, never?.fault?.kind], [['it could not be started'], 'not_taken_in']);
  assert.equal(count([START], { outcome: null, closedAt: null }), null, 'still open');
});

test('an order taken in less than two weeks ago is marked, as long as no fault is known', () => {
  const on = (closedAt: string, told: EndedOrder['observations'] = []): boolean | undefined => count([START, DELIVERED, TAKEN], { closedAt }, told)?.young;
  assert.deepEqual([on('2026-12-10T00:00:01.000Z'), on('2026-12-10T00:00:00.000Z'), on('2026-12-23T00:00:00.000Z', [{ kind: 'missed_defect', note: 'x' }])], [true, false, false]);
});

test('more than 1 in 10 of the newest 20 that were taken in is too many: 2 of 20 is not, 3 of 20 and 1 of 9 are', () => {
  const share = (taken: number, faults: number, older = 0): ReturnType<typeof faultShare> =>
    faultShare([...Array.from({ length: taken }, (_, i) => ({ outcome: 'succeeded' as const, fault: i < faults ? { kind: 'told' as const, what: null } : null })), { outcome: 'failed' as const, fault: { kind: 'not_taken_in' as const, what: null } }, ...Array.from({ length: older }, () => ({ outcome: 'succeeded' as const, fault: { kind: 'told' as const, what: null } }))]);
  assert.deepEqual(share(20, 2, 5), { orders: 20, faults: 2, tooMany: false }, 'older ones and one never taken in are left out');
  assert.deepEqual([share(20, 3).tooMany, share(10, 1).tooMany, share(9, 1).tooMany, share(0, 0).tooMany], [true, false, true, false]);
});

test('the numbers in words: each order with what it waited for and what was wrong', () => {
  const first = count([START, event('question_asked', 'running', 'waiting_for_person', 'executor'), DELIVERED, TAKEN], { closedAt: '2026-12-20T00:00:00.000Z' });
  const second = count([START, DELIVERED, TAKEN], { orderId: 'ord_2' as OrderId }, [{ kind: 'missed_defect', note: 'It adds\nwrong.' }]);
  assert.ok(first && second);
  const view: NumbersView = { schemaVersion: SCHEMA_VERSION, projectId: 'prj_1' as ProjectId, orders: [first, second], alone: 1, right: 1, averageTokens: 100, measured: 2, withdrawn: 1, open: 2, recent: { orders: 2, faults: 1, tooMany: true } };
  assert.equal(
    numbersView(view),
    [
      'The 2 order(s) of project prj_1 that ended; the aim is set for ten',
      '  without you:    1 of 2 never waited for you between the start and the delivery',
      '  no fault found: 1 of 2 were taken in as first delivered, and nobody told a fault since; 1 of them less than two weeks ago',
      '  used:           100 tokens an order on average',
      '  Take care: 1 of the last 2 order(s) taken in had a fault, more than 1 in 10. Each further request says so at its top.',
      '',
      '  ord_1  2026-12-20  Do it',
      '    worked by claude-opus-5-6: 1 attempt, at medium effort',
      '    waited for you: a question',
      '    taken in less than two weeks ago: a fault may still turn up',
      '  ord_2  2026-12-01  Do it',
      '    worked by claude-opus-5-6: 1 attempt, at medium effort',
      '    a fault was told later: It adds wrong.',
      'Not counted: 1 you withdrew before anything was delivered, 2 still open.',
    ].join('\n'),
  );
  // Where the orders were not all worked by the same models, those of each stand apart.
  const lighter = { model: 'claude-sonnet-5-6', whose: 'lighter' as const, attempts: 1, effort: 'high' as const };
  const [usual] = first.workedBy;
  assert.ok(usual);
  const mixed = [first, second, { ...second, workedBy: [lighter] }, { ...first, workedBy: [lighter, usual], totalTokens: null }, { ...second, workedBy: [] }];
  const told = byModels(mixed);
  assert.deepEqual(told.byModels?.map((m) => [m.models, m.orders, m.alone, m.right, m.averageTokens]), [[['claude-opus-5-6'], 2, 1, 1, 100], [['claude-sonnet-5-6'], 1, 1, 0, 100], [['claude-sonnet-5-6', 'claude-opus-5-6'], 1, 0, 1, null]]);
  assert.deepEqual(byModels([first, second]), {});
  assert.match(numbersView({ ...view, ...told }), /\n {2}claude-sonnet-5-6, then claude-opus-5-6:\n {4}0 of 1 never waited for you, 1 of 1 had no fault, tokens unknown\n\n {2}ord_1/);
  const ten = numbersView({ ...view, orders: Array.from({ length: 10 }, () => second), averageTokens: null, measured: 0, recent: { orders: 10, faults: 1, tooMany: false } });
  assert.match(ten, /^The last 10 orders of project prj_1\n {2}without you: +1 of 10 [^\n]*\(the aim is 8\)\n[^\n]*\n {2}used: +unknown, no order was measured whole\n\n/);
  assert.match(numbersView({ ...view, orders: [], withdrawn: 0, open: 1 }), /^No order of project prj_1 has ended yet, so there is nothing to count\.\nNot counted: 1 still open\.$/);
});
