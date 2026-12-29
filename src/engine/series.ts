// A series of orders: the orders of one feature, placed at once and merged as one. Which depends on which is a graph that
// may branch and come together: an order begins when all it depends on are done, and those that do not depend on each
// other are worked at the same time.
//
// Their results make one line. An order begins from the end of the line as it is then, on a branch of its own. Its result
// joins at the end: where others joined meanwhile, it is put on top of theirs and checked again first (the engine's
// `ontoLine`). So the branch of the one that joined last holds them all, and it offers everything to the owner.
//
// Where a series stands follows from its orders alone (`standing`). The engine asks for it after each run of one of them
// and at the start of the service, and nothing about it is kept in memory.
import type { ClosureCode, ClosureOutcome, OrderState, SeriesStanding } from '../core/contracts.ts';
import type { Waits } from '../core/causes.ts';
import type { Database } from '../store/database.ts';
import { orderRequestOf, orderTreeOf, recordTakenIn, updateOrderRequest } from '../store/deliveries.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import { getSeries, placeInSeries, placesOf, type SeriesPlace, type SeriesRow } from '../store/series.ts';
import { closeOrder } from './report.ts';

// The name the results of a series are sent under.
export const seriesBranch = (seriesId: string): string => `vigivela/${seriesId}`;

// The event of an order whose result was put on top of those that joined while it was at work, to be checked again; and of
// one that goes back to its worker, because it changed the same place as one of them.
export const PUT_ON_TOP = 'put_on_top';
export const CLASHED = 'clashed';

export interface Member {
  orderId: string;
  place: number;
  // The orders it depends on.
  after: readonly string[];
  lookAfter: boolean;
  joined: boolean;
  // Its number in the line of results, and the last number of it that its own work stands on.
  line: number | null;
  upto: number;
  passed: boolean;
  // It was given its own directory: its turn has come.
  began: boolean;
  // The result is offered to the owner by it.
  offers: boolean;
  state: OrderState;
  outcome: ClosureOutcome | null;
}

// Nothing that depends on `at` goes on before the owner says so: they asked for a look after it, or it ended without a result.
export interface Stop {
  at: Member;
  why: 'look' | 'ended';
  // The orders that are kept waiting; none where only the whole result is.
  holds: Member[];
}

export interface Standing {
  kind: SeriesStanding;
  // The orders that may begin now, from the end of the line.
  turns: Member[];
  stops: Stop[];
  // The end of the line: the last one that joined and is in no main line yet. Null where the main line holds all there is.
  last: Member | null;
}

export const isClosed = (m: Pick<Member, 'state'>): boolean => m.state === 'closed';

// The orders that joined and are in no main line yet, in the order they did.
export const openLine = (members: readonly Member[]): Member[] => members.filter((m) => m.joined && !isClosed(m)).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));

// The orders that one depends on. One that was cancelled before its turn was only taken off the list: what depended on it
// waits for what it waited for.
export const needsOf = (members: readonly Member[], m: Pick<Member, 'after'>): Member[] =>
  m.after.flatMap((id) => {
    const it = members.find((n) => n.orderId === id);
    return it === undefined ? [] : isClosed(it) && !it.began ? needsOf(members, it) : [it];
  });

export function standing(members: readonly Member[]): Standing {
  const left = members.filter((m) => !isClosed(m) && !m.joined);
  const last = openLine(members).at(-1) ?? null;
  const stops = members.flatMap((at): Stop[] => {
    const why = at.passed ? null : at.joined ? (at.lookAfter && !isClosed(at) ? 'look' : null) : isClosed(at) && at.began && at.outcome !== 'succeeded' ? 'ended' : null;
    if (why === null) return [];
    const holds = left.filter((m) => needsOf(members, m).includes(at));
    // Where nothing depends on one that ended without a result, the owner is asked before the others are offered without it.
    return holds.length > 0 || (why === 'ended' && left.length === 0 && last !== null && !last.offers) ? [{ at, why, holds }] : [];
  });
  const done = (m: Member): boolean => (m.joined || isClosed(m)) && !stops.some((s) => s.at === m);
  const turns = left.filter((m) => !m.began && needsOf(members, m).every(done));
  const kind = (): SeriesStanding => {
    if (turns.length > 0) return 'turn';
    if (left.some((m) => m.began)) return 'working';
    if (stops.length > 0) return 'held';
    if (last === null) return 'over';
    if (last.offers) return 'offered';
    return last.state === 'waiting_for_person' ? 'deliver' : 'working';
  };
  return { kind: kind(), turns, stops, last };
}

function memberOf(db: Database, p: SeriesPlace): Member {
  const order = getOrderById(db, p.orderId);
  if (!order) throw new Error(`Order ${p.orderId} of series ${p.seriesId} does not exist.`);
  return {
    orderId: p.orderId,
    place: p.place,
    after: p.after,
    lookAfter: p.lookAfter,
    joined: p.joinedAt !== null,
    line: p.line,
    upto: p.upto,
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

// The orders whose results the branch of this one holds and no main line does, in the order they joined, itself the last;
// or the order alone.
export function heldBy(db: Database, order: OrderRow): OrderRow[] {
  const place = placeInSeries(db, order.orderId);
  if (!place || place.joinedAt === null) return [order];
  const line = openLine(membersOf(db, place.seriesId)).filter((m) => m.orderId !== order.orderId && (m.line ?? 0) < (place.line ?? 0));
  return [...line.flatMap((m) => getOrderById(db, m.orderId) ?? []), order];
}

const listed = (places: readonly number[]): string => (places.length === 1 ? `order ${places[0] ?? ''}` : `orders ${places.slice(0, -1).join(', ')} and ${places.at(-1) ?? ''}`);

// Orders of a series by their numbers, in words.
export const byPlace = (orders: readonly Pick<Member, 'place'>[]): string => listed(orders.map((o) => o.place).sort((a, b) => a - b));

// Why an order of a series that waits for nothing of its own does wait, and what the owner does about it; null where that
// is not so. The words follow from where the series stands now, not from what was so when the order began to wait.
export function seriesWait(db: Database, row: OrderRow): { waiting: Waits; person: string | null; service: string } | null {
  const found = seriesOf(db, row.orderId);
  if (!found) return null;
  const { series, place } = found;
  const { seriesId } = series;
  const before = row.state === 'received' && orderTreeOf(db, row.orderId) === undefined;
  const joined = place.joinedAt !== null && row.state === 'waiting_for_person' && row.pendingDecision === null;
  if (!before && !joined) return null;
  const now = standingOf(db, seriesId);
  if (now.turns.some((m) => m.orderId === row.orderId)) return null;
  const others = `How the series stands: vigivela series ${seriesId}`;
  const stop = now.stops.find((s) => toldAt(s, now.last)?.orderId === row.orderId);
  if (stop) {
    const { at, why, holds } = stop;
    const which = now.stops.length > 1 ? ` --order ${at.orderId}` : '';
    const go = holds.length === 0 ? 'offer what is done' : `go on with ${byPlace(holds)}`;
    const add = `vigivela series add ${seriesId} "<what to do first>"${which}`;
    const kept = orderTreeOf(db, at.orderId)?.branchKept !== false;
    return why === 'look'
      ? {
          waiting: { cause: 'series_look', detail: `Order ${at.place} of the series is done, and you wanted to look at it before what depends on it begins.` },
          person: `Look at it: vigivela open ${row.orderId}. Then ${go}: vigivela series go-on ${seriesId}${which}. To have something changed first: ${add}.`,
          service: '',
        }
      : {
          waiting: { cause: 'series_held', detail: `Order ${at.place} of the series (${at.orderId}) ended as ${at.outcome ?? 'closed'}, and ${holds.length === 0 ? 'the others are done' : `${byPlace(holds)} ${holds.length === 1 ? 'depends' : 'depend'} on it`}.` },
          person: `To have another order do it: ${add}${kept ? `, with --from ${at.orderId} to go on from what that one made` : ''}. To ${go} without it: vigivela series go-on ${seriesId}${which}. To give the series up: vigivela series cancel ${seriesId} "<reason>".`,
          service: '',
        };
  }
  if (joined) return { waiting: { cause: 'in_series', detail: 'Its result passed. It is merged together with the other orders of its series.' }, person: null, service: `Offer the whole series when all its orders are done. ${others}` };
  const waitsFor = needsOf(membersOf(db, seriesId), place).filter((m) => !m.joined && !isClosed(m));
  return {
    waiting: { cause: 'series_turn', detail: waitsFor.length > 0 ? `It depends on ${byPlace(waitsFor)} of its series and begins when ${waitsFor.length === 1 ? 'that is' : 'those are'} done.` : 'What it depends on in its series waits for your word first.' },
    person: null,
    service: `Begin when its turn comes. ${others}`,
  };
}

// A stop is told once, at the order it is about: the one to look at, or else one that is kept waiting.
export const toldAt = (stop: Stop, last: Member | null): Member | null => (stop.why === 'look' ? stop.at : (stop.holds[0] ?? last));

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
