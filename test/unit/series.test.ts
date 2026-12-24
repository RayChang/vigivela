// Where a series of orders stands, from its orders alone (src/engine/series.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { OrderState } from '../../src/core/contracts.ts';
import { GONE_ON, JOINED, timingFrom } from '../../src/engine/report.ts';
import { standing, toldAt, type Member, type Standing } from '../../src/engine/series.ts';

const NEW: Omit<Member, 'orderId' | 'place'> = { lookAfter: false, joined: false, passed: false, began: false, offers: false, state: 'received', outcome: null };
const works: Partial<Member> = { began: true, state: 'running' };
const joined: Partial<Member> = { began: true, joined: true, state: 'waiting_for_person' };
const merged: Partial<Member> = { began: true, joined: true, state: 'closed', outcome: 'succeeded' };
const ended = (outcome: Member['outcome'], began = true): Partial<Member> => ({ began, state: 'closed', outcome });

const series = (...members: Partial<Member>[]): Member[] => members.map((m, i) => ({ ...NEW, orderId: `ord_${i + 1}`, place: i + 1, ...m }));

// In short: what it is, and the numbers of the orders it names.
function said(s: Standing): string {
  const n = (m: Member | null): string => (m === null ? '-' : String(m.place));
  switch (s.kind) {
    case 'turn':
      return `turn ${n(s.order)} from ${n(s.after)}`;
    case 'held':
      return `held at ${n(s.at)} (${s.why}), then ${n(s.next)}, tell ${n(toldAt(s))}`;
    case 'over':
      return 'over';
    default:
      return `${s.kind} ${n(s.order)}`;
  }
}

test('a series stands where its orders put it: one after another, held where the owner has to look, delivered once', () => {
  const cases: [string, Member[], string][] = [
    ['placed', series({}, {}, {}), 'turn 1 from -'],
    ['the first is at work', series(works, {}, {}), 'working 1'],
    ['the first has passed', series(joined, {}, {}), 'turn 2 from 1'],
    ['the second has passed', series(joined, joined, {}), 'turn 3 from 2'],
    ['a question of the second stops only the ones after it', series(joined, { ...works, state: 'waiting_for_person' }, {}), 'working 2'],
    ['all have passed', series(joined, joined, joined), 'deliver 3'],
    ['the last one is sending', series(joined, joined, { ...joined, state: 'running' }), 'working 3'],
    ['the last one offers it', series(joined, joined, { ...joined, offers: true }), 'offered 3'],
    ['merged', series(merged, merged, merged), 'over'],

    ['an order that changed nothing is passed over', series(joined, ended('succeeded'), {}), 'turn 3 from 1'],
    ['the last one changed nothing', series(joined, ended('succeeded')), 'deliver 1'],
    ['none changed anything', series(ended('succeeded'), ended('succeeded')), 'over'],

    ['a look after the first', series({ ...joined, lookAfter: true }, {}, {}), 'held at 1 (look), then 2, tell 1'],
    ['the owner had it go on', series({ ...joined, lookAfter: true, passed: true }, {}, {}), 'turn 2 from 1'],
    ['a look after one that nothing follows any more', series({ ...joined, lookAfter: true }, ended('cancelled', false)), 'deliver 1'],

    ['the second was cancelled at work', series(joined, ended('cancelled'), {}), 'held at 2 (ended), then 3, tell 3'],
    ['the second failed, and was the last', series(joined, ended('failed')), 'held at 2 (ended), then -, tell 1'],
    ['gone on past it', series(joined, { ...ended('failed'), passed: true }, {}), 'turn 3 from 1'],
    ['the first failed', series(ended('failed'), {}), 'held at 1 (ended), then 2, tell 2'],
    ['cancelled before its turn: only taken off the list', series(joined, ended('cancelled', false), {}), 'turn 3 from 1'],

    ['an added one failed while the result is offered: that still waits', series(joined, { ...joined, offers: true }, ended('failed')), 'offered 2'],
    ['added while the result is offered', series(joined, { ...joined, offers: true }, {}), 'turn 3 from 2'],
    ['the others were merged meanwhile', series(merged, merged, {}), 'turn 3 from -'],
    ['and the added one passed', series(merged, merged, joined), 'deliver 3'],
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
