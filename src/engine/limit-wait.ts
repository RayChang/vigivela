// The wait for the end of a subscription's limit (tasks/2026-12-20-subscription-limit-wait, section 2): which refusals
// of an order stand in one row, how long the next wait is, and when a person decides after all. Pure functions over
// the records of the order; the engine applies what they answer. They go by the order of the records and by the waits
// the service planned, never by the time between two records, so a machine that slept or a changed clock counts for nothing.
import type { Passing } from '../core/contracts.ts';
import type { ExecutorResponse } from '../executor/adapter.ts';
import type { RoleResponse } from '../executor/roles.ts';
import type { AttemptRow, OrderEvent } from '../store/engine.ts';
import type { RoleCallRow } from '../store/roles.ts';
import type { LadderLimits } from './ladder.ts';

const HOUR_MS = 3_600_000;
const LONGEST_WAIT_MS = HOUR_MS;
// One day more than the longest window of a plan.
const LONGEST_ROW_MS = 8 * 24 * HOUR_MS;
const MOST_CUT_OFF = 3;

// What an order's event of kind `executor_unavailable` or `resumed` holds under `limit`, where the wait is for the end of a limit.
export interface LimitWait {
  // The call that was refused, and the first of its row: an attempt, or a call of a judging role (its call id).
  attemptId: string;
  first: string;
  // How long the service planned to wait; null where a person retries.
  waitMs: number | null;
  // When the limit ends, where the executor named it.
  until: string | null;
  // The service stopped at a bound of its own and handed the order to a person. Their retry begins a new row.
  asked: boolean;
}

// The refusals in a row that end with the newest call.
export interface LimitRow {
  first: string;
  // When the first refusal came.
  since: string;
  refusals: number;
  // How many of them cut off work that was under way, since a person last tried again.
  cutOffs: number;
  // The waits of the service that ended with a try, as they were planned.
  waitedMs: number;
  // How many of the newest refusals, in a row, were tried at a time the executor had named (the oldest is never counted).
  timed: number;
}

// The end of a limit as the engine takes it: ahead of its clock and at most eight days ahead. Otherwise null.
export function usableUntil(until: string | null | undefined, now: string): string | null {
  if (typeof until !== 'string') return null;
  const at = Date.parse(until);
  const from = Date.parse(now);
  return Number.isFinite(at) && Number.isFinite(from) && at > from && at - from <= LONGEST_ROW_MS ? until : null;
}

// The mark of a refusal that ends without anybody doing anything, or null.
export function passingOf(response: ExecutorResponse | RoleResponse | null): Passing | null {
  return response?.kind === 'unavailable' && response.reason === 'quota' ? (response.passes ?? null) : null;
}

// Whether an attempt counts for nothing in the limit of the agreement, and a role's call for nothing in the caps on the
// role: it was cut short by a restart, or a quota was used up.
export function usesNoAttempt(attempt: { outcome: string | null; response: ExecutorResponse | RoleResponse | null }): boolean {
  return attempt.outcome === 'interrupted' || (attempt.response?.kind === 'unavailable' && attempt.response.reason === 'quota');
}

export function limitWaitOf(event: Pick<OrderEvent, 'payload'>): LimitWait | null {
  const limit = (event.payload as { limit?: Partial<LimitWait> | null } | null)?.limit;
  if (typeof limit !== 'object' || limit === null || typeof limit.attemptId !== 'string' || typeof limit.first !== 'string') return null;
  return { attemptId: limit.attemptId, first: limit.first, waitMs: typeof limit.waitMs === 'number' ? limit.waitMs : null, until: typeof limit.until === 'string' ? limit.until : null, asked: limit.asked === true };
}

// The renewal of a login is no work, so what it used does not make a refused call one that was cut off.
const cutOff = (response: ExecutorResponse | RoleResponse): boolean => response.usage.some((u) => u.phase !== 'renewal' && (u.outputTokens ?? 0) > 0);

// A call of the order as the row reads it: an attempt at intake or in work, or a call of a judging role, whose call id
// stands in `attemptId`.
export interface MadeCall {
  attemptId: string;
  outcome: string | null;
  response: ExecutorResponse | RoleResponse | null;
  startedAt: string;
  endedAt: string | null;
}

// The attempts of the order and the calls of its roles, each in the order of its records, in one line. The two are kept
// apart, so they are put together by the time each call began. The calls of one order are made one after the other, but
// for the two looks at a result, which stand here as one: only a clock set back between two calls can put one of them in
// the wrong place.
export function callsAsMade(attempts: readonly AttemptRow[], roleCalls: readonly RoleCallRow[]): MadeCall[] {
  const calls: MadeCall[] = [];
  const joined = new Set<string>();
  let i = 0;
  for (const call of roleCalls) {
    if (call.looksRun != null && joined.has(call.looksRun)) continue;
    for (; i < attempts.length && (attempts[i] as AttemptRow).startedAt <= call.startedAt; i += 1) calls.push(attempts[i] as AttemptRow);
    if (call.looksRun == null) {
      calls.push(asMade(call));
      continue;
    }
    joined.add(call.looksRun);
    calls.push(asOne(roleCalls.filter((c) => c.looksRun === call.looksRun)));
  }
  return [...calls, ...attempts.slice(i)];
}

const asMade = ({ callId, outcome, response, startedAt, endedAt }: RoleCallRow): MadeCall => ({ attemptId: callId, outcome, response, startedAt, endedAt });

// The calls of one run of both looks as one call: refused if any was, under the ID of the first that was; else answered if
// any was. What the refused ones had written counts, so that it was cut off if either was. Where all that came back is that
// a model is not to be had, it says nothing of the limit.
function asOne(calls: readonly RoleCallRow[]): MadeCall {
  const refused = refusedOf(calls);
  const answered = calls.find((c) => c.response !== null && passingOf(c.response) === null && !lacksModel(c.response));
  const call = (refused[0] ?? answered ?? calls[0]) as RoleCallRow;
  const response = refused.length > 1 && call.response ? { ...call.response, usage: refused.flatMap((c) => c.response?.usage ?? []) } : (refused[0] ?? answered)?.response ?? null;
  return { ...asMade(call), response, startedAt: (calls[0] as RoleCallRow).startedAt };
}

// Those of the two looks' calls that the limit of the subscription refused. One that a model's own limit refused is not among
// them: that model was not to be had, and the look took its next way (two-looks.ts).
const refusedOf = (calls: readonly RoleCallRow[]): RoleCallRow[] => calls.filter((c) => passingOf(c.response) !== null && !lacksModel(c.response)).sort((a, b) => a.number - b.number);

// The refusal an order waits for where the limit met one of its two looks, or both: the first of them, with the later time
// where both name one. Null where it met neither.
export function refusalOf(calls: readonly RoleCallRow[]): RoleCallRow | null {
  const refused = refusedOf(calls);
  const [first] = refused;
  if (first?.response?.kind !== 'unavailable') return null;
  const times = refused.flatMap((c) => passingOf(c.response)?.until ?? []).filter((t) => Number.isFinite(Date.parse(t)));
  const until = times.reduce<string | null>((latest, t) => (latest === null || Date.parse(t) > Date.parse(latest) ? t : latest), null);
  return { ...first, response: { ...first.response, passes: { until } } };
}

// The calls the order went past: the model they asked for was not to be had and the usual one was asked instead
// (`other_model_ended`). They are no try at anything: no run of a role, and no refusal in a row, though the words of such
// a refusal may be a limit's too.
export const passedOver = (events: readonly Pick<OrderEvent, 'kind' | 'payload'>[]): Set<string> => new Set(otherModelsEnded(events).flatMap((e) => (e.callId === null ? [] : [e.callId])));

// The models in the place of the usual one that an order goes on without, as its events say it.
export interface OtherModelEnded {
  use: 'planning' | 'lighter' | 'stronger';
  model: string | null;
  reason: string;
  // The call its provider refused, where that ended it.
  callId: string | null;
  // The attempt of a lighter model that ended its try.
  attemptId: string | null;
}
export function otherModelsEnded(events: readonly Pick<OrderEvent, 'kind' | 'payload'>[]): OtherModelEnded[] {
  const said = (value: unknown): string | null => (typeof value === 'string' ? value : null);
  return events.flatMap((e): OtherModelEnded[] => {
    const p = e.kind === 'other_model_ended' ? (e.payload as Record<string, unknown> | null) : null;
    if (p?.use !== 'planning' && p?.use !== 'lighter' && p?.use !== 'stronger') return [];
    return [{ use: p.use, model: said(p.model), reason: said(p.reason) ?? '', callId: said(p.callId), attemptId: said(p.attemptId) }];
  });
}

// Whether what came back says that the model asked for is not to be had.
export const lacksModel = (response: ExecutorResponse | RoleResponse | null): boolean => (response?.kind === 'unavailable' || response?.kind === 'error') && response.notOffered === true;

// `calls`: every call of the order, oldest first (callsAsMade). Null where the newest was no such refusal.
export function limitRow(calls: readonly MadeCall[], events: readonly OrderEvent[]): LimitRow | null {
  const waits = events.map((event) => ({ kind: event.kind, wait: limitWaitOf(event) }));
  const asked = new Set(waits.flatMap(({ wait }) => (wait?.asked ? [wait.attemptId] : [])));
  const row: MadeCall[] = [];
  const past = passedOver(events);
  for (const attempt of calls.toReversed()) {
    if (attempt.outcome === 'interrupted' || attempt.response === null || past.has(attempt.attemptId)) continue;
    if (passingOf(attempt.response) === null || asked.has(attempt.attemptId)) break;
    row.push(attempt);
  }
  const first = row.at(-1);
  if (!first) return null;
  const ids = new Set(row.map((a) => a.attemptId));
  const beforeRetry = new Set(waits.slice(0, Math.max(0, waits.findLastIndex(({ kind }) => kind === 'retry'))).flatMap(({ wait }) => (wait ? [wait.attemptId] : [])));
  // A refusal was tried at a given time when the try that followed the call before it was made at one.
  const ordered = row.toReversed();
  const timedAfter = new Set(waits.flatMap(({ kind, wait }) => (kind === 'resumed' && wait?.until ? [wait.attemptId] : [])));
  let timed = 0;
  for (let i = ordered.length - 1; i >= 1 && timedAfter.has((ordered[i - 1] as MadeCall).attemptId); i -= 1) timed += 1;
  return {
    first: first.attemptId,
    since: first.endedAt ?? first.startedAt,
    refusals: row.length,
    cutOffs: row.filter((a) => a.response !== null && cutOff(a.response) && !beforeRetry.has(a.attemptId)).length,
    waitedMs: waits.reduce((sum, { kind, wait }) => (kind === 'resumed' && wait && ids.has(wait.attemptId) ? sum + (wait.waitMs ?? 0) : sum), 0),
    timed,
  };
}

// The wait before the next try, or why a person decides. Neither `resumeAttempts` nor `resumeMaxWaitHours` applies:
// the limit passes by itself, and a try that it refuses brings nothing about.
export function limitPlan(limits: Pick<LadderLimits, 'resumeFirstDelaySeconds'>, row: LimitRow, at: { until: string; now: string } | null = null): { delayMs: number } | { stop: string } {
  if (row.cutOffs >= MOST_CUT_OFF) {
    return { stop: `The limit of the subscription cut off the work ${row.cutOffs} times in a row since ${row.since}, and each try begins anew: the task may be larger than the plan allows in one window.` };
  }
  // The exponent is bounded so that a long row gives no infinite number.
  let delayMs: number;
  if (at) {
    // To the time and a minute; after a try made at a time that was refused, never less than the growing distance (capped at the hour).
    const least = row.timed > 0 ? Math.min(LONGEST_WAIT_MS, Math.round(limits.resumeFirstDelaySeconds * 1000 * 2 ** Math.min(row.timed - 1, 40))) : 0;
    delayMs = Math.max(Date.parse(at.until) + 60_000 - Date.parse(at.now), least);
    if (row.waitedMs + delayMs > LONGEST_ROW_MS) {
      return { stop: `The limit of the subscription refused every try since ${row.since} and ends only at ${at.until}: that is over eight days of waiting.` };
    }
    return { delayMs };
  }
  delayMs = Math.min(LONGEST_WAIT_MS, Math.round(limits.resumeFirstDelaySeconds * 1000 * 2 ** Math.min(row.refusals - 1, 40)));
  if (row.waitedMs + delayMs > LONGEST_ROW_MS) {
    return { stop: `The limit of the subscription refused every try since ${row.since}: ${row.refusals} in a row, over eight days of waiting. No window of a plan is that long, so something else holds the order, or other work uses the plan up each time.` };
  }
  return { delayMs };
}

// How long a timer is set for until `due`, both in milliseconds. A longer wait is cut and armed again: a timer stands
// still while the machine sleeps, so after an hour at most the service looks at the clock again (setTimeout itself takes
// some 24 days, and fires at once when given more).
export function timerMs(due: number, now: number): number {
  return Math.min(HOUR_MS, Math.max(0, due - now));
}

// What the newest refusal adds to the block: the whole row in one sentence.
export function limitSentence(row: LimitRow): string {
  return row.refusals === 1 ? 'The limit of the subscription refused the call.' : `The limit of the subscription refused ${row.refusals} tries in a row, the first at ${row.since}.`;
}
