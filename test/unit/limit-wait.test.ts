// The wait for the end of a subscription's limit, without a service: which refusals stand in one row, how long the
// next wait is, when a person is asked, and how the row is told (tasks/2026-12-20-subscription-limit-wait, section 2).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { UsageEntry } from '../../src/core/contracts.ts';
import { parseExecutorResponse, type ExecutorResponse } from '../../src/executor/adapter.ts';
import { parseJudgeResponse } from '../../src/executor/roles.ts';
import { DEFAULT_LIMITS } from '../../src/engine/ladder.ts';
import { callsAsMade, limitPlan, limitRow, passedOver, limitWaitOf, passingOf, timerMs, usableUntil, usesNoAttempt, type LimitRow, type LimitWait } from '../../src/engine/limit-wait.ts';
import { goingOnFrom } from '../../src/engine/transitions.ts';
import { autonomyDecisions } from '../../src/engine/report.ts';
import type { AttemptRow, OrderEvent } from '../../src/store/engine.ts';
import type { RoleCallRow } from '../../src/store/roles.ts';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T = (minutes: number): string => new Date(Date.UTC(2026, 11, 21, 0, minutes)).toISOString();

const used = (outputTokens: number | null, phase: UsageEntry['phase'] = 'execution'): UsageEntry => ({ callId: 'c', phase, source: 's', inputTokens: 10, outputTokens, totalTokens: null, models: null, turns: null, durationMs: null, end: null });
const refused = (usage: UsageEntry[] = [], passes: { until: string | null } | null = { until: null }): ExecutorResponse => ({ kind: 'unavailable', reason: 'quota', detail: 'Used up.', usage, ...(passes ? { passes } : {}) });
const OUTAGE: ExecutorResponse = { kind: 'error', message: '529', retryable: true, usage: [] };
const DONE: ExecutorResponse = { kind: 'result', proposal: null, artifacts: [], summary: null, usage: [] };

// Attempts a1, a2, … in the order they were made. A string is an outcome without an answer.
const attempts = (...answers: (ExecutorResponse | 'interrupted')[]): AttemptRow[] =>
  answers.map((a, i) => ({ attemptId: `a${i + 1}`, endedAt: T(i), outcome: a === 'interrupted' ? a : a.kind, response: a === 'interrupted' ? null : a }) as unknown as AttemptRow);

let n = 0;
const event = (kind: string, payload: unknown, at = T(n)): OrderEvent => ({ eventId: ++n, kind, actor: 'service', reason: 'r', payload, createdAt: at }) as unknown as OrderEvent;
const waited = (attemptId: string, more: Partial<LimitWait> = {}): OrderEvent => event('executor_unavailable', { limit: { attemptId, first: 'a1', waitMs: 1000, until: null, asked: false, ...more } });
const resumed = (attemptId: string, waitMs: number, first = 'a1', at?: string): OrderEvent => event('resumed', { blockId: 'b', policyDigest: 'p', limit: { attemptId, first, waitMs, until: null, asked: false } }, at);

test("the calls of the roles stand in the row with the attempts, in the order they began; a role's refusals lengthen it, its answer ends it", () => {
  const at = (minute: number, id: string, answer: ExecutorResponse | 'interrupted'): AttemptRow =>
    ({ attemptId: id, startedAt: T(minute), endedAt: T(minute), outcome: answer === 'interrupted' ? answer : answer.kind, response: answer === 'interrupted' ? null : answer }) as unknown as AttemptRow;
  const role = (minute: number, id: string, answer: ExecutorResponse | null): RoleCallRow =>
    ({ callId: id, startedAt: T(minute), endedAt: answer ? T(minute) : null, outcome: answer?.kind ?? null, response: answer }) as unknown as RoleCallRow;
  const made = callsAsMade([at(1, 'a1', DONE), at(5, 'a2', DONE)], [role(2, 'j1', refused()), role(3, 'j2', refused()), role(6, 'j3', refused())]);
  assert.deepEqual(made.map((c) => c.attemptId), ['a1', 'j1', 'j2', 'a2', 'j3']);
  // A call made at the same time as an attempt stands after it.
  assert.deepEqual(callsAsMade([at(1, 'a1', DONE)], [role(1, 'r1', null)]).map((c) => c.attemptId), ['a1', 'r1']);
  assert.deepEqual(callsAsMade([], []), []);
  // A call by itself that a model's own limit refused is waited for as any other: only a look has another way to take.
  const its = { ...refused(), notOffered: true } as ReturnType<typeof refused>;
  assert.equal(limitRow(callsAsMade([], [role(1, 'r1', refused()), role(2, 'r2', its)]), [])?.refusals, 2);
  // The attempt that went through between them ends the first row: the newest refusal stands alone.
  assert.deepEqual([limitRow(made, [])?.first, limitRow(made, [])?.refusals], ['j3', 1]);
  assert.deepEqual([limitRow(made.slice(0, 3), [])?.first, limitRow(made.slice(0, 3), [])?.refusals], ['j1', 2]);
  // A role that answered ends the row as an attempt does; one cut short by a restart is passed over.
  const answered = callsAsMade([at(1, 'a1', refused())], [role(2, 'j1', DONE), role(3, 'j2', refused())]);
  assert.equal(limitRow(answered, [])?.refusals, 1);
  const cut = callsAsMade([at(1, 'a1', refused())], [role(2, 'j1', null), role(3, 'j2', refused())]);
  assert.equal(limitRow(cut, [])?.refusals, 2);
});

test('an order that waited goes on at its own step: a role is asked again, and the work before it is not made again', () => {
  assert.deepEqual(
    ['intake', 'negotiate', 'review', 'resolve', 'arbitrate', 'execute', null].map(goingOnFrom),
    ['draft', 'draft', 'review', 'running', 'running', 'queued', 'queued'],
  );
});

test('a refusal that passes by itself is one only for a used-up quota, and both parsers keep the mark', () => {
  const given = { kind: 'unavailable', reason: 'quota', detail: 'x', usage: [] };
  for (const parse of [parseExecutorResponse, (v: unknown) => parseJudgeResponse(v, new Set())]) {
    assert.deepEqual(parse({ ...given, passes: { until: null } }), { ...given, passes: { until: null } } as never);
    assert.deepEqual(parse({ ...given, passes: { until: T(1) } }), { ...given, passes: { until: T(1) } } as never);
    assert.deepEqual(parse(given), given as never, 'without the mark everything is as before');
    assert.throws(() => parse({ ...given, passes: true }), /passes must be an object/);
    assert.throws(() => parse({ ...given, passes: { until: 5 } }), /passes\.until must be a string/);
    assert.throws(() => parse({ ...given, reason: 'login', passes: { until: null } }), /passes is given only with the reason "quota"/);
  }
  assert.deepEqual(passingOf(refused()), { until: null });
  for (const lacking of [{ ...given, notOffered: true }, { kind: 'error', message: 'x', retryable: false, usage: [], notOffered: true }]) assert.deepEqual(parseExecutorResponse(lacking), lacking as never, 'that the model is not to be had is kept');
  for (const other of [refused([], null), OUTAGE, DONE, null]) assert.equal(passingOf(other), null);
});

test('a used-up quota uses no attempt, whoever reports it; every other end of a call does, but one cut short by a restart', () => {
  const [a, b, c, d, e, f] = attempts(refused(), refused([], null), OUTAGE, DONE, 'interrupted', { kind: 'unavailable', reason: 'login', detail: '', usage: [] });
  assert.deepEqual([a, b, c, d, e, f].map((x) => usesNoAttempt(x as AttemptRow)), [true, true, false, false, true, false]);
});

test('the row goes back to the last answer that was no refusal; a restart neither breaks nor lengthens it', () => {
  assert.equal(limitRow(attempts(refused(), DONE), []), null);
  assert.deepEqual(limitRow(attempts(refused()), []), { first: 'a1', since: T(0), refusals: 1, cutOffs: 0, waitedMs: 0, timed: 0 });
  assert.deepEqual(limitRow(attempts(refused(), DONE, refused(), 'interrupted', refused()), []), { first: 'a3', since: T(2), refusals: 2, cutOffs: 0, waitedMs: 0, timed: 0 });
  // A refusal without the mark, and an outage, are other things.
  assert.equal(limitRow(attempts(refused(), refused([], null), refused()), [])?.first, 'a3');
  assert.equal(limitRow(attempts(refused(), OUTAGE, refused()), [])?.first, 'a3');
});

test('the waits are those the service planned, of this row alone; a person asked at a bound begins a new row', () => {
  const four = attempts(refused(), DONE, refused(), refused(), refused());
  const events = [waited('a1'), resumed('a1', 7 * DAY), waited('a3'), resumed('a3', 1000, 'a3'), waited('a4'), resumed('a4', 2000, 'a3')];
  assert.equal(limitRow(four, events)?.waitedMs, 3000);
  // A person's retry before the wait is over: no wait of the service ended, and the row goes on.
  assert.deepEqual(limitRow(attempts(refused(), refused()), [waited('a1'), event('retry', null)]), { first: 'a1', since: T(0), refusals: 2, cutOffs: 0, waitedMs: 0, timed: 0 });
  // At a bound the person was asked: what comes after their retry counts anew.
  assert.deepEqual(limitRow(attempts(refused(), refused(), refused()), [waited('a1'), resumed('a1', 8 * DAY), waited('a2', { waitMs: null, asked: true }), event('retry', null)]), { first: 'a3', since: T(2), refusals: 1, cutOffs: 0, waitedMs: 0, timed: 0 });
  // An event of another shape is no wait for the limit.
  for (const payload of [null, 'x', { limit: null }, { limit: { attemptId: 1 } }]) assert.equal(limitWaitOf(event('executor_unavailable', payload)), null);
});

test('a try counts as cut off when it wrote something; the use of a renewal is not the work\'s', () => {
  assert.equal(limitRow(attempts(refused([used(0)]), refused([used(null)]), refused([used(5, 'renewal')]), refused([used(7)])), [])?.cutOffs, 1);
});

test('a person who tries again before the wait is over starts the count of cut-off work anew; the row itself goes on', () => {
  const cut = refused([used(7)]);
  const four = attempts(cut, cut, refused(), cut);
  assert.equal(limitRow(four, [waited('a1'), resumed('a1', 1000), waited('a2'), resumed('a2', 1000), waited('a3'), resumed('a3', 1000)])?.cutOffs, 3);
  const row = limitRow(four, [waited('a1'), resumed('a1', 1000), waited('a2'), event('retry', null), waited('a3'), resumed('a3', 1000)]);
  assert.deepEqual([row?.refusals, row?.cutOffs, row?.waitedMs], [4, 1, 2000]);
});

test('a timer is never set for more than an hour, so that a machine that slept is at most that late', () => {
  const now = Date.parse(T(0));
  assert.equal(timerMs(now + 5 * 60_000, now), 5 * 60_000);
  assert.equal(timerMs(now + HOUR, now), HOUR);
  assert.equal(timerMs(now + 8 * DAY, now), HOUR);
  assert.equal(timerMs(now - DAY, now), 0, 'one that is due is made at once');
});

test('the wait doubles up to one hour; after eight days, or three tries cut off in their middle, a person is asked', () => {
  const limits = { ...DEFAULT_LIMITS, resumeFirstDelaySeconds: 30, resumeAttempts: 1, resumeMaxWaitHours: 0.001 };
  const row = (more: Partial<LimitRow>): LimitRow => ({ first: 'a1', since: T(0), refusals: 1, cutOffs: 0, waitedMs: 0, timed: 0, ...more });
  // Neither the number of retries nor the allowance of an outage applies.
  assert.deepEqual([1, 2, 3, 7, 8, 9, 200, 5000].map((refusals) => limitPlan(limits, row({ refusals }))), [30_000, 60_000, 120_000, 1_920_000, HOUR, HOUR, HOUR, HOUR].map((delayMs) => ({ delayMs })));
  assert.deepEqual(limitPlan({ ...limits, resumeFirstDelaySeconds: 7200 }, row({})), { delayMs: HOUR }, 'a longer first wait of the policy is cut to the hour');

  assert.deepEqual(limitPlan(limits, row({ refusals: 200, waitedMs: 8 * DAY - HOUR })), { delayMs: HOUR });
  const bound = limitPlan(limits, row({ refusals: 200, waitedMs: 8 * DAY - HOUR + 1 }));
  assert.ok('stop' in bound);
  assert.match(bound.stop, new RegExp(`refused every try since ${T(0)}: 200 in a row`));
  assert.match(bound.stop, /eight days/);

  assert.deepEqual(limitPlan(limits, row({ cutOffs: 2 })), { delayMs: 30_000 });
  const cut = limitPlan(limits, row({ refusals: 5, cutOffs: 3 }));
  assert.ok('stop' in cut);
  assert.match(cut.stop, /cut off the work 3 times in a row/);
});

test('the report tells a row of tries at the limit as one decision, and every other retry as its own', () => {
  const other = (at: string): OrderEvent => event('resumed', { blockId: 'b', policyDigest: 'p' }, at);
  const { decisions } = autonomyDecisions([resumed('a1', 1, 'a1', T(1)), resumed('a2', 1, 'a1', T(2)), resumed('a3', 1, 'a1', T(3)), other(T(4)), other(T(5)), resumed('a6', 1, 'a6', T(6))], []);
  assert.deepEqual(decisions.map((d) => [d.at, d.tries ?? null]), [
    [T(1), { count: 3, lastAt: T(3) }],
    [T(4), null],
    [T(5), null],
    [T(6), { count: 1, lastAt: T(6) }],
  ]);
  assert.equal('tries' in (decisions[1] ?? {}), false, 'the record of an ordinary retry is as it was');
});

test('the end of a limit is taken only when it is ahead of the clock and at most eight days ahead', () => {
  const now = T(0);
  const ahead = (ms: number): string => new Date(Date.parse(now) + ms).toISOString();
  assert.equal(usableUntil(ahead(HOUR), now), ahead(HOUR));
  assert.equal(usableUntil(ahead(8 * DAY), now), ahead(8 * DAY));
  for (const bad of [now, ahead(-1000), ahead(8 * DAY + 1), 'tomorrow', '', null, undefined]) assert.equal(usableUntil(bad, now), null, String(bad));
});

test('a refusal counts as tried at a given time when the try before it was made at one; the oldest is never counted, and a try without one ends the count', () => {
  const four = attempts(refused(), refused(), refused(), refused());
  const at = (id: string, until: string | null): OrderEvent => event('resumed', { blockId: 'b', policyDigest: 'p', limit: { attemptId: id, first: 'a1', waitMs: 1000, until, asked: false } });
  assert.equal(limitRow(four, [at('a1', null), at('a2', null), at('a3', null)])?.timed, 0);
  assert.equal(limitRow(four, [at('a1', T(90)), at('a2', T(90)), at('a3', T(90))])?.timed, 3);
  assert.equal(limitRow(four, [at('a1', null), at('a2', T(90)), at('a3', T(90))])?.timed, 2);
  assert.equal(limitRow(four, [at('a1', T(90)), at('a2', null), at('a3', T(90))])?.timed, 1, 'the count stops at the first try without a time, going back');
  assert.equal(limitRow(four, [at('a1', T(90)), at('a2', T(90)), at('a3', null)])?.timed, 0);
  assert.equal(limitRow(attempts(refused()), [])?.timed, 0);
});

test('with the end of a limit the wait is to that time and a minute, and a refused try keeps a least distance; the hour does not cut the wait to the time', () => {
  const limits = { ...DEFAULT_LIMITS, resumeFirstDelaySeconds: 600 };
  const row = (more: Partial<LimitRow>): LimitRow => ({ first: 'a1', since: T(0), refusals: 1, cutOffs: 0, waitedMs: 0, timed: 0, ...more });
  const now = T(100);
  const ahead = (ms: number): { until: string; now: string } => ({ until: new Date(Date.parse(now) + ms).toISOString(), now });
  assert.deepEqual(limitPlan(limits, row({ refusals: 10 }), ahead(10 * 60_000)), { delayMs: 11 * 60_000 }, 'ten refusals would be an hour without the time');
  assert.deepEqual(limitPlan(limits, row({ refusals: 10 }), null), { delayMs: HOUR });
  assert.deepEqual(limitPlan(limits, row({ refusals: 2 }), ahead(3 * DAY)), { delayMs: 3 * DAY + 60_000 });
  const near = ahead(60_000);
  assert.deepEqual([0, 1, 2, 3, 200].map((timed) => limitPlan(limits, row({ refusals: 5, timed }), near)), [120_000, 600_000, 1_200_000, 2_400_000, HOUR].map((delayMs) => ({ delayMs })));
  // The wait to the time counts toward the eight days.
  const over = limitPlan(limits, row({ refusals: 3, waitedMs: 7 * DAY }), ahead(2 * DAY));
  assert.ok('stop' in over);
  assert.ok(over.stop.includes(ahead(2 * DAY).until), over.stop);
  assert.match(over.stop, /eight days/);
  assert.deepEqual(limitPlan(limits, row({ waitedMs: 7 * DAY }), ahead(DAY - 120_000)), { delayMs: DAY - 60_000 });
  const cut = limitPlan(limits, row({ cutOffs: 3 }), ahead(60_000));
  assert.ok('stop' in cut);
  assert.match(cut.stop, /cut off the work 3 times/);
});

test('a refused call the order went past, its model not to be had, is no try in the row; without that record it is one', () => {
  const made = attempts(DONE, refused(), { ...refused(), notOffered: true } as ExecutorResponse);
  const past = event('other_model_ended', { use: 'planning', model: 'opus', step: 'intake', reason: 'r', callId: 'a3' });
  assert.equal(limitRow(made, [])?.refusals, 2);
  assert.deepEqual([limitRow(made, [past])?.refusals, limitRow(made, [past])?.first], [1, 'a2']);
  assert.equal(limitRow(attempts(DONE, refused()), [past])?.refusals, 1);
  assert.equal(limitRow(attempts(DONE, DONE, refused()), [past]), null);
  assert.deepEqual([...passedOver([past, event('retry', null)])], ['a3']);
});
