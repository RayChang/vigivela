// Where a series of orders stands, from its orders alone (src/engine/series.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { OrderState } from '../../src/core/contracts.ts';
import { GONE_ON, JOINED, timingFrom } from '../../src/engine/report.ts';
import { standing, toldAt, type Member, type Standing } from '../../src/engine/series.ts';

const NEW: Omit<Member, 'orderId' | 'place' | 'after'> = { lookAfter: false, joined: false, line: null, upto: 0, passed: false, began: false, offers: false, state: 'received', outcome: null };
const works: Partial<Member> = { began: true, state: 'running' };
const joined: Partial<Member> = { began: true, joined: true, state: 'waiting_for_person' };
const merged: Partial<Member> = { began: true, joined: true, state: 'closed', outcome: 'succeeded' };
const ended = (outcome: Member['outcome'], began = true): Partial<Member> => ({ began, state: 'closed', outcome });

// The orders of a series, each with the places of those it depends on. Those that joined did so in the order they stand
// here, unless `line` says otherwise.
const graph = (...members: [after: number[], is: Partial<Member>][]): Member[] =>
  members.map(([after, is], i) => ({ ...NEW, orderId: `ord_${i + 1}`, place: i + 1, after: after.map((n) => `ord_${n}`), ...(is.joined ? { line: i + 1 } : {}), ...is }));
// Each depends on the one before.
const chain = (...members: Partial<Member>[]): Member[] => graph(...members.map((is, i): [number[], Partial<Member>] => [i === 0 ? [] : [i], is]));

// In short: what it is, and the numbers of the orders that matter for it.
function said({ kind, turns, stops, last }: Standing): string {
  const n = (...of: (Member | null)[]): string => of.map((m) => m?.place ?? '-').join('+') || '-';
  const words = [
    kind,
    ...(turns.length > 0 ? [`begin ${n(...turns)} from ${n(last)}`] : []),
    ...(kind === 'deliver' || kind === 'offered' ? [n(last)] : []),
    ...stops.map((s) => `stop at ${n(s.at)} (${s.why}) for ${n(...s.holds)}, told at ${n(toldAt(s, last))}`),
  ];
  return words.join('; ');
}

test('a series stands where its orders put it: each begins when what it depends on is done, held where the owner has to look, delivered once', () => {
  const cases: [string, Member[], string][] = [
    ['placed', chain({}, {}, {}), 'turn; begin 1 from -'],
    ['the first is at work', chain(works, {}, {}), 'working'],
    ['the first has passed', chain(joined, {}, {}), 'turn; begin 2 from 1'],
    ['the second has passed', chain(joined, joined, {}), 'turn; begin 3 from 2'],
    ['a question of the second stops only the ones after it', chain(joined, { ...works, state: 'waiting_for_person' }, {}), 'working'],
    ['all have passed', chain(joined, joined, joined), 'deliver; 3'],
    ['the last one is sending', chain(joined, joined, { ...joined, state: 'running' }), 'working'],
    ['the last one offers it', chain(joined, joined, { ...joined, offers: true }), 'offered; 3'],
    ['merged', chain(merged, merged, merged), 'over'],

    ['an order that changed nothing is passed over', chain(joined, ended('succeeded'), {}), 'turn; begin 3 from 1'],
    ['the last one changed nothing', chain(joined, ended('succeeded')), 'deliver; 1'],
    ['none changed anything', chain(ended('succeeded'), ended('succeeded')), 'over'],

    ['a look after the first', chain({ ...joined, lookAfter: true }, {}, {}), 'held; stop at 1 (look) for 2, told at 1'],
    ['the owner had it go on', chain({ ...joined, lookAfter: true, passed: true }, {}, {}), 'turn; begin 2 from 1'],
    ['a look after one that nothing follows any more', chain({ ...joined, lookAfter: true }, ended('cancelled', false)), 'deliver; 1'],

    ['the second was cancelled at work', chain(joined, ended('cancelled'), {}), 'held; stop at 2 (ended) for 3, told at 3'],
    ['the second failed, and was the last', chain(joined, ended('failed')), 'held; stop at 2 (ended) for -, told at 1'],
    ['gone on past it', chain(joined, { ...ended('failed'), passed: true }, {}), 'turn; begin 3 from 1'],
    ['the first failed', chain(ended('failed'), {}), 'held; stop at 1 (ended) for 2, told at 2'],
    ['cancelled before its turn: only taken off the list', chain(joined, ended('cancelled', false), {}), 'turn; begin 3 from 1'],
    ['and what depended on it waits for what it waited for', chain(works, ended('cancelled', false), {}), 'working'],

    ['an added one failed while the result is offered: that still waits', chain(joined, { ...joined, offers: true }, ended('failed')), 'offered; 2'],
    ['added while the result is offered', chain(joined, { ...joined, offers: true }, {}), 'turn; begin 3 from 2'],
    ['the others were merged meanwhile', chain(merged, merged, {}), 'turn; begin 3 from -'],
    ['and the added one passed', chain(merged, merged, joined), 'deliver; 3'],

    // 2 and 3 depend on 1, and 4 on both.
    ['two that depend on the same one begin together', graph([[], joined], [[1], {}], [[1], {}], [[2, 3], {}]), 'turn; begin 2+3 from 1'],
    ['one of them is at work already', graph([[], joined], [[1], works], [[1], {}], [[2, 3], {}]), 'turn; begin 3 from 1'],
    ['one of them is done: what needs both waits', graph([[], joined], [[1], works], [[1], joined], [[2, 3], {}]), 'working'],
    ['both are done, the second of them first: the end of the line is the one that joined last', graph([[], joined], [[1], { ...joined, line: 3 }], [[1], { ...joined, line: 2 }], [[2, 3], {}]), 'turn; begin 4 from 2'],
    ['the last to join offers it, whatever its number', graph([[], joined], [[1], { ...joined, line: 3 }], [[1], { ...joined, line: 2 }]), 'deliver; 2'],
    ['two that depend on nothing', graph([[], {}], [[], {}], [[1], {}]), 'turn; begin 1+2 from -'],
    ['one ended: only what depends on it is held up', graph([[], joined], [[1], ended('failed')], [[1], works], [[2], {}], [[3], {}]), 'working; stop at 2 (ended) for 4, told at 4'],
    ['a look at one holds up only what depends on it', graph([[], { ...joined, lookAfter: true }], [[1], {}], [[], {}]), 'turn; begin 3 from 1; stop at 1 (look) for 2, told at 1'],
    ['one ended that nothing depends on: the owner is asked once the others are done', graph([[], joined], [[1], ended('failed')], [[1], works]), 'working'],
    ['and they are', graph([[], joined], [[1], ended('failed')], [[1], joined]), 'held; stop at 2 (ended) for -, told at 3'],
    ['two stops', graph([[], ended('failed')], [[], { ...joined, lookAfter: true }], [[1], {}], [[2], {}]), 'held; stop at 1 (ended) for 3, told at 3; stop at 2 (look) for 4, told at 2'],
    ['one that depends on both waits for both', graph([[], ended('failed')], [[], { ...joined, lookAfter: true }], [[1, 2], {}]), 'held; stop at 1 (ended) for 3, told at 3; stop at 2 (look) for 3, told at 2'],
  ];
  for (const [what, members, expected] of cases) assert.equal(said(standing(members)), expected, what);
});

test('the time an order stands still for the others is nobody\'s, but the look they had asked for is the owner\'s', () => {
  // Each event, a second after the one before.
  const humanSeconds = (...events: [string, OrderState, unknown?][]): number => {
    const at = (n: number): string => new Date(Date.UTC(2026, 11, 25) + n * 1000).toISOString();
    const row = { orderId: 'ord_1', revision: 1, actor: 'service', reason: null, interface: null, actId: null, fromState: 'running' as const, eventId: 1 };
    const all = events.map(([kind, toState, payload = null], i) => ({ ...row, kind, toState, payload, stateVersion: i + 1, createdAt: at(i) }));
    return timingFrom(at(0), all, at(events.length)).humanWaitMs / 1000;
  };
  const waits = 'waiting_for_person';
  assert.equal(humanSeconds(['started', 'running'], [JOINED, waits], ['merged', 'closed']), 0);
  assert.equal(humanSeconds(['started', 'running'], [JOINED, waits], [GONE_ON, waits, { why: 'look' }], ['merged', 'closed']), 1);
  assert.equal(humanSeconds(['started', 'running'], [JOINED, waits], [GONE_ON, waits, { why: 'ended' }], ['merged', 'closed']), 0);
  // The last one: it offers the result, and that waits for the owner.
  assert.equal(humanSeconds(['started', 'running'], [JOINED, waits], ['series_done', 'running'], ['delivered', waits], ['request_news', waits], ['merged', 'closed']), 2);
});
