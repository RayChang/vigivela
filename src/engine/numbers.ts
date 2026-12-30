// The numbers of `vigivela numbers`: how many of a project's last orders went from the start to the delivery without
// their owner, in how many no fault was found, and what they used. A merge says that a result was taken in, and never
// that it is right: what counts there is whether anybody found a fault. Where it is not clear, an order counts as less
// good than it may be, and its line says why.
import { SCHEMA_VERSION, type FaultShare, type FoundFault, type NumberedOrder, type NumbersView, type Observation, type UsageSummary, type WorkedBy } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import type { Database } from '../store/database.ts';
import { getRevision, listEvents, listUsage, type OrderEvent } from '../store/engine.ts';
import { listObservations } from '../store/execution.ts';
import { listOrders, type OrderRow } from '../store/orders.ts';
import { JOINED } from './report.ts';
import { nameOf } from './request-text.ts';
import { summarizeUsage } from './usage.ts';
import { workedBy } from './worked.ts';

const LAST = 10;
const RECENT = 20;
const YOUNG_MS = 14 * 24 * 60 * 60 * 1000;

// What an order stopped for, by the event that says so.
const STOPS: Record<string, string> = {
  question_asked: 'a question',
  change_proposed: 'a change of what was agreed',
  judgment_requested: 'a point of the result to judge',
};

export interface EndedOrder {
  order: Pick<OrderRow, 'orderId' | 'outcome' | 'closedAt'> & { goal: string };
  events: readonly Pick<OrderEvent, 'kind' | 'actor' | 'fromState' | 'toState' | 'reason'>[];
  observations: readonly Pick<Observation, 'kind' | 'note'>[];
  usage: Pick<UsageSummary, 'totalTokens' | 'knownTokens'>;
  workedBy: WorkedBy[];
}

const byPerson = (e: { actor: string }): boolean => e.actor.startsWith('person:');

// The result was done: offered to the owner, or kept for the next order of its series.
const delivered = (e: { kind: string }): boolean => e.kind === 'delivered' || e.kind === JOINED;

// What stopped an order for its owner before its first delivery. A wait the service ended by itself, as at the limit of a
// subscription, is none.
function stopsOf({ order, events }: EndedOrder): string[] {
  const start = events.findIndex((e) => e.toState === 'queued');
  if (start < 0) return order.outcome === 'failed' ? ['it could not be started'] : [];
  const end = events.findIndex((e, i) => i > start && delivered(e));
  return events.slice(start + 1, end < 0 ? undefined : end).flatMap((e) => {
    if (e.toState === 'waiting_for_person') return [STOPS[e.kind] ?? 'a decision'];
    if (e.toState === 'blocked') return ['it could not go on by itself'];
    return (e.fromState === 'waiting_for_executor' || e.fromState === 'waiting_for_retry') && byPerson(e) ? ['the AI could not be used, or a call failed'] : [];
  });
}

function faultOf({ order, events, observations }: EndedOrder): FoundFault | null {
  const told = observations.find((o) => o.kind === 'missed_defect');
  if (told) return { kind: 'told', what: told.note };
  if (order.outcome !== 'succeeded') return { kind: 'not_taken_in', what: events.at(-1)?.reason || null };
  const back = events.find((e) => e.kind === 'correction' && byPerson(e));
  return back ? { kind: 'sent_back', what: back.reason || null } : null;
}

// An order as it counts. Null for one its owner withdrew: cancelled before it was delivered, and while nothing waited for them.
export function numbered(ended: EndedOrder, now: string): NumberedOrder | null {
  const { order, events, usage } = ended;
  if (order.outcome === null || order.closedAt === null) return null;
  const stops = stopsOf(ended);
  if (order.outcome === 'cancelled' && stops.length === 0 && !events.some(delivered)) return null;
  const fault = faultOf(ended);
  return {
    orderId: order.orderId,
    goal: order.goal,
    closedAt: order.closedAt,
    outcome: order.outcome,
    stops,
    fault,
    young: fault === null && Date.parse(now) - Date.parse(order.closedAt) < YOUNG_MS,
    totalTokens: usage.totalTokens,
    knownTokens: usage.knownTokens,
    workedBy: ended.workedBy,
  };
}

// Too many: more than 1 in 10, so that one is too many among fewer than ten.
export const faultShare = (counted: readonly Pick<NumberedOrder, 'outcome' | 'fault'>[]): FaultShare => {
  const taken = counted.filter((o) => o.outcome === 'succeeded').slice(0, RECENT);
  const faults = taken.filter((o) => o.fault !== null).length;
  return { orders: taken.length, faults, tooMany: faults * 10 > taken.length };
};

// The orders of a project that ended, the last one first.
function* endedOrders(db: Database, projectId: ProjectId): Generator<EndedOrder> {
  const closed = listOrders(db, projectId).filter((o) => o.closedAt !== null);
  for (const row of closed.sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''))) {
    const goal = nameOf(getRevision(db, row.orderId, row.revision)?.workOrder, row.originalRequest);
    yield { order: { orderId: row.orderId, outcome: row.outcome, closedAt: row.closedAt, goal }, events: listEvents(db, row.orderId), observations: listObservations(db, row.orderId), usage: summarizeUsage(listUsage(db, row.orderId)), workedBy: workedBy(db, row.orderId) };
  }
}

// The orders that count, the last one first, until `enough` says so; and how many withdrawn ones lie among the first ten.
function counted(db: Database, projectId: ProjectId, now: string, enough: (orders: readonly NumberedOrder[]) => boolean): { orders: NumberedOrder[]; withdrawn: number } {
  const orders: NumberedOrder[] = [];
  let withdrawn = 0;
  for (const ended of endedOrders(db, projectId)) {
    if (enough(orders)) break;
    const order = numbered(ended, now);
    if (order !== null) orders.push(order);
    else if (orders.length < LAST) withdrawn += 1;
  }
  return { orders, withdrawn };
}

const enoughTaken = (orders: readonly NumberedOrder[]): boolean => orders.filter((o) => o.outcome === 'succeeded').length >= RECENT;

export const recentFaults = (db: Database, projectId: ProjectId, now: string): FaultShare => faultShare(counted(db, projectId, now, enoughTaken).orders);

// How many went by without their owner, how many had no fault, and what they used.
function reckoned(orders: readonly NumberedOrder[]): Pick<NumbersView, 'alone' | 'right' | 'averageTokens' | 'measured'> {
  const measured = orders.flatMap((o) => (o.totalTokens === null ? [] : [o.totalTokens]));
  return {
    alone: orders.filter((o) => o.stops.length === 0).length,
    right: orders.filter((o) => o.fault === null).length,
    averageTokens: measured.length === 0 ? null : Math.round(measured.reduce((sum, n) => sum + n, 0) / measured.length),
    measured: measured.length,
  };
}

// The orders of each model apart, and of those that went from one to another; nothing where all had the same. An order
// that nobody worked is of none.
export function byModels(orders: readonly NumberedOrder[]): Pick<NumbersView, 'byModels'> {
  const groups = new Map<string, { models: (string | null)[]; orders: NumberedOrder[] }>();
  for (const order of orders.filter((o) => o.workedBy.length > 0)) {
    const models = [...new Set(order.workedBy.map((w) => w.model))];
    const key = JSON.stringify(models);
    groups.set(key, { models, orders: [...(groups.get(key)?.orders ?? []), order] });
  }
  return groups.size < 2 ? {} : { byModels: [...groups.values()].map((g) => ({ models: g.models, orders: g.orders.length, ...reckoned(g.orders) })) };
}

export function numbersOf(db: Database, projectId: ProjectId, now: string): NumbersView {
  const all = counted(db, projectId, now, (orders) => orders.length >= LAST && enoughTaken(orders));
  const orders = all.orders.slice(0, LAST);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId,
    orders,
    ...reckoned(orders),
    ...byModels(orders),
    withdrawn: all.withdrawn,
    open: listOrders(db, projectId).filter((o) => o.closedAt === null).length,
    recent: faultShare(all.orders),
  };
}
