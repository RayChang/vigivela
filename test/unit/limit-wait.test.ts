// The wait for the end of a subscription's limit, without a service: which refusals stand in one row, how long the
// next wait is, when a person is asked, and how the row is told (tasks/2026-12-20-subscription-limit-wait, section 2).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { UsageEntry } from '../../src/core/contracts.ts';
import { parseExecutorResponse, type ExecutorResponse } from '../../src/executor/adapter.ts';
import { parseJudgeResponse } from '../../src/executor/roles.ts';
import { DEFAULT_LIMITS } from '../../src/engine/ladder.ts';
import { callsAsMade, limitPlan, limitRow, limitWaitOf, passingOf, timerMs, usesNoAttempt, type LimitRow, type LimitWait } from '../../src/engine/limit-wait.ts';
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
  for (const other of [refused([], null), OUTAGE, DONE, null]) assert.equal(passingOf(other), null);
});

test('a used-up quota uses no attempt, whoever reports it; every other end of a call does, but one cut short by a restart', () => {
  const [a, b, c, d, e, f] = attempts(refused(), refused([], null), OUTAGE, DONE, 'interrupted', { kind: 'unavailable', reason: 'login', detail: '', usage: [] });
  assert.deepEqual([a, b, c, d, e, f].map((x) => usesNoAttempt(x as AttemptRow)), [true, true, false, false, true, false]);
});

test('the row goes back to the last answer that was no refusal; a restart neither breaks nor lengthens it', () => {
  assert.equal(limitRow(attempts(refused(), DONE), []), null);
  assert.deepEqual(limitRow(attempts(refused()), []), { first: 'a1', since: T(0), refusals: 1, cutOffs: 0, waitedMs: 0 });
  assert.deepEqual(limitRow(attempts(refused(), DONE, refused(), 'interrupted', refused()), []), { first: 'a3', since: T(2), refusals: 2, cutOffs: 0, waitedMs: 0 });
  // A refusal without the mark, and an outage, are other things.
  assert.equal(limitRow(attempts(refused(), refused([], null), refused()), [])?.first, 'a3');
  assert.equal(limitRow(attempts(refused(), OUTAGE, refused()), [])?.first, 'a3');
});

test('the waits are those the service planned, of this row alone; a person asked at a bound begins a new row', () => {
  const four = attempts(refused(), DONE, refused(), refused(), refused());
  const events = [waited('a1'), resumed('a1', 7 * DAY), waited('a3'), resumed('a3', 1000, 'a3'), waited('a4'), resumed('a4', 2000, 'a3')];
  assert.equal(limitRow(four, events)?.waitedMs, 3000);
  // A person's retry before the wait is over: no wait of the service ended, and the row goes on.
  assert.deepEqual(limitRow(attempts(refused(), refused()), [waited('a1'), event('retry', null)]), { first: 'a1', since: T(0), refusals: 2, cutOffs: 0, waitedMs: 0 });
  // At a bound the person was asked: what comes after their retry counts anew.
  assert.deepEqual(limitRow(attempts(refused(), refused(), refused()), [waited('a1'), resumed('a1', 8 * DAY), waited('a2', { waitMs: null, asked: true }), event('retry', null)]), { first: 'a3', since: T(2), refusals: 1, cutOffs: 0, waitedMs: 0 });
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
  const row = (more: Partial<LimitRow>): LimitRow => ({ first: 'a1', since: T(0), refusals: 1, cutOffs: 0, waitedMs: 0, ...more });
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
