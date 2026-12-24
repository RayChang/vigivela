// A series of orders: orders of one feature that build on each other. They are placed at once, worked strictly one after
// another, and merged as one. Each has a branch of its own that starts from the commit of the one before, so the branch
// of the newest one holds them all. An order has joined when its result passed and is committed for the next to start
// from; the last one that joined offers everything to the owner.
//
// Where a series stands follows from its orders alone (`standing`). The engine asks for it after each run of one of them
// and at the start of the service, and nothing about it is kept in memory.
import type { ClosureCode, ClosureOutcome, OrderState, WaitingReason } from '../core/contracts.ts';
import type { Database } from '../store/database.ts';
import { orderRequestOf, orderTreeOf, recordTakenIn, updateOrderRequest } from '../store/deliveries.ts';
import { getRevision } from '../store/engine.ts';
import { listReviews } from '../store/execution.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import { getSeries, placeInSeries, placesOf, type SeriesPlace, type SeriesRow } from '../store/series.ts';
import { acceptedTogether } from './judging.ts';
import { closeOrder } from './report.ts';

// The name the results of a series are sent under.
export const seriesBranch = (seriesId: string): string => `vigivela/${seriesId}`;

export interface Member {
  orderId: string;
  place: number;
  lookAfter: boolean;
  joined: boolean;
  passed: boolean;
  // It was given its own directory: its turn has come.
  began: boolean;
  // The result is offered to the owner by it.
  offers: boolean;
  state: OrderState;
  outcome: ClosureOutcome | null;
}

export type Standing =
  // An order is at work, or waits for its owner by itself.
  | { kind: 'working'; order: Member }
  // The next one may begin, from the result of `after`; null where the main line holds all there is.
  | { kind: 'turn'; order: Member; after: Member | null }
  // Nothing goes on before the owner says so: they asked for a look after `at`, or it ended without a result.
  | { kind: 'held'; at: Member; why: 'look' | 'ended'; next: Member | null; last: Member | null }
  // All work is done, and the last one that joined is to offer it.
  | { kind: 'deliver'; order: Member }
  | { kind: 'offered'; order: Member }
  | { kind: 'over' };

export function standing(members: readonly Member[]): Standing {
  if (members.every((m) => m.state === 'closed')) return { kind: 'over' };
  // The last one that joined and is in no main line yet.
  let last: Member | null = null;
  for (const [i, m] of members.entries()) {
    const next = members.slice(i + 1).find((n) => n.state !== 'closed') ?? null;
    if (m.joined) {
      if (m.state === 'closed') continue;
      last = m;
      if (m.lookAfter && !m.passed && next !== null) return { kind: 'held', at: m, why: 'look', next, last };
    } else if (m.state !== 'closed') {
      return m.began ? { kind: 'working', order: m } : { kind: 'turn', order: m, after: last };
    } else if (m.began && m.outcome !== 'succeeded' && !m.passed) {
      // What comes after it may count on it. One that was cancelled before its turn was only taken off the list.
      if (next === null && last?.offers) continue;
      return { kind: 'held', at: m, why: 'ended', next, last };
    }
  }
  if (last === null) return { kind: 'over' };
  if (last.offers) return { kind: 'offered', order: last };
  return last.state === 'waiting_for_person' ? { kind: 'deliver', order: last } : { kind: 'working', order: last };
}

function memberOf(db: Database, p: SeriesPlace): Member {
  const order = getOrderById(db, p.orderId);
  if (!order) throw new Error(`Order ${p.orderId} of series ${p.seriesId} does not exist.`);
  return {
    orderId: p.orderId,
    place: p.place,
    lookAfter: p.lookAfter,
    joined: p.joinedAt !== null,
    passed: p.passedAt !== null,
    began: orderTreeOf(db, p.orderId) !== undefined,
    offers: order.pendingDecision?.kind === 'take_in',
    state: order.state,
    outcome: order.outcome,
  };
}

export const membersOf = (db: Database, seriesId: string): Member[] => placesOf(db, seriesId).map((p) => memberOf(db, p));

export const standingOf = (db: Database, seriesId: string): Standing => standing(membersOf(db, seriesId));

// The series an order belongs to, with its place; undefined for an order by itself.
export function seriesOf(db: Database, orderId: string): { series: SeriesRow; place: SeriesPlace } | undefined {
  const place = placeInSeries(db, orderId);
  const series = place && getSeries(db, place.seriesId);
  return place && series ? { series, place } : undefined;
}

export const hasJoined = (db: Database, orderId: string): boolean => joinedSeries(db, orderId) !== null;

// An order of a series whose turn has not come: it has no directory and no branch.
export const notBegun = (db: Database, orderId: string): boolean => placeInSeries(db, orderId) !== undefined && orderTreeOf(db, orderId) === undefined;

// The series an order has joined; null where it may still be returned or cancelled by itself.
export function joinedSeries(db: Database, orderId: string): string | null {
  const place = placeInSeries(db, orderId);
  return place && place.joinedAt !== null ? place.seriesId : null;
}

// The orders whose results the branch of this one holds and no main line does, itself the last: those of its series that
// joined up to its place, or the order alone.
export function heldBy(db: Database, order: OrderRow): OrderRow[] {
  const place = placeInSeries(db, order.orderId);
  if (!place || place.joinedAt === null) return [order];
  return membersOf(db, place.seriesId).flatMap((m) => {
    if (m.orderId === order.orderId) return [order];
    const row = m.joined && m.state !== 'closed' && m.place < place.place ? getOrderById(db, m.orderId) : undefined;
    return row ? [row] : [];
  });
}

// How the results that an order offers are spoken of.
export const passedWords = (db: Database, order: OrderRow): string =>
  acceptedTogether(heldBy(db, order).map((o) => ({ review: listReviews(db, o.orderId, o.revision).at(-1), criteria: getRevision(db, o.orderId, o.revision)?.workOrder.criteria ?? [] }))).passed;

// Why an order of a series that waits for nothing of its own does wait, and what the owner does about it; null where that
// is not so. The words follow from where the series stands now, not from what was so when the order began to wait.
export function seriesWait(db: Database, row: OrderRow): { waiting: WaitingReason; person: string | null; service: string } | null {
  const found = seriesOf(db, row.orderId);
  if (!found) return null;
  const { series, place } = found;
  const { seriesId } = series;
  const before = row.state === 'received' && orderTreeOf(db, row.orderId) === undefined;
  const joined = place.joinedAt !== null && row.state === 'waiting_for_person' && row.pendingDecision === null;
  if (!before && !joined) return null;
  const now = standingOf(db, seriesId);
  if (now.kind === 'turn' && now.order.orderId === row.orderId) return null;
  const others = `How the series stands: vigivela series ${seriesId}`;
  if (now.kind === 'held' && toldAt(now)?.orderId === row.orderId) {
    const go = now.next === null ? 'offer what is done' : `go on with order ${now.next.place}`;
    const add = `vigivela series add ${seriesId} "<what to do first>"`;
    return now.why === 'look'
      ? {
          waiting: { cause: 'series_look', detail: `The series is done up to here (order ${place.place}), and you wanted to look at it before it goes on.` },
          person: `Look at it: vigivela open ${row.orderId}. Then ${go}: vigivela series go-on ${seriesId}. To have something changed first: ${add}.`,
          service: '',
        }
      : {
          waiting: { cause: 'series_held', detail: `Order ${now.at.place} of the series (${now.at.orderId}) ended as ${now.at.outcome ?? 'closed'}, and what comes after it may count on it.` },
          person: `To have another order do it: ${add}. To ${go} without it: vigivela series go-on ${seriesId}. To give the series up: vigivela series cancel ${seriesId} "<reason>".`,
          service: '',
        };
  }
  return joined
    ? { waiting: { cause: 'in_series', detail: 'Its result passed. It is merged together with the other orders of its series.' }, person: null, service: `Offer the whole series when its last order has passed. ${others}` }
    : { waiting: { cause: 'series_turn', detail: `It is number ${place.place} of its series and begins when the ones before it are done.` }, person: null, service: `Begin when its turn comes. ${others}` };
}

// A stop is told once, at the order it is about: the one to look at, or else the one that is kept waiting.
export const toldAt = (held: Extract<Standing, { kind: 'held' }>): Member | null => (held.why === 'look' ? held.at : (held.next ?? held.last));

export interface ClosesWith {
  outcome: Extract<ClosureOutcome, 'succeeded' | 'cancelled'>;
  kind: string;
  code: ClosureCode;
  actor: string;
  reason: (row: OrderRow) => string;
  payload: (row: OrderRow) => unknown;
  // The commit of the main line that holds them all.
  takenIn?: { commit: string; merged: boolean };
}

// What `carrier` offered was merged, or given up: the orders whose results came with its own close the same way. The
// caller closes the carrier itself. Call inside transaction().
export function closeWithCarrier(db: Database, carrier: OrderRow, how: ClosesWith, now: string): OrderRow[] {
  const request = orderRequestOf(db, carrier.orderId);
  return heldBy(db, carrier)
    .filter((row) => row.orderId !== carrier.orderId)
    .map((row) => {
      if (how.takenIn) recordTakenIn(db, row.orderId, how.takenIn.commit, how.takenIn.merged);
      // What was sent and what became of it is the same for all of them.
      if (request && orderRequestOf(db, row.orderId)) {
        const { sent, there, added, address, opens, seen, gone } = request;
        updateOrderRequest(db, row.orderId, { sent, there, added, address, opens, seen, gone });
      }
      return closeOrder(
        db,
        { orderId: row.orderId, expectedVersion: row.stateVersion, from: [row.state], outcome: how.outcome, kind: how.kind, code: how.code, actor: how.actor, reason: how.reason(row), payload: how.payload(row) },
        now,
      );
    });
}
