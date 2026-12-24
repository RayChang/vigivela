// A series of orders for its owner: placing one, how it stands, and what they do about it. How it goes on by itself is
// in src/engine/series.ts and in the engine.
import { SCHEMA_VERSION, type SeriesList, type SeriesOrderView, type SeriesResult, type SeriesView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId, newOrderId, type OrderId } from '../core/ids.ts';
import { goalIn } from '../core/order-form.ts';
import { MAX_SERIES_ORDERS, type Interface, type SeriesActParams, type SeriesShowParams, type SeriesSubmitParams } from '../core/protocol.ts';
import { placeWord, requestWord, waitsForOwner } from '../core/words.ts';
import { endBlocks, isWorkLoop } from '../engine/blocks.ts';
import { closeOrder, GONE_ON } from '../engine/report.ts';
import { titleOf } from '../engine/request-text.ts';
import { closeWithCarrier, seriesBranch, standingOf, toldAt, type Standing } from '../engine/series.ts';
import { transition } from '../engine/transitions.ts';
import { transaction, type Database } from '../store/database.ts';
import { deliveryOf, insertOrderRequest, insertOrderTree, orderRequestOf } from '../store/deliveries.ts';
import { getRevision, writingFor } from '../store/engine.ts';
import type { Act } from '../store/journal.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import type { ProjectRow } from '../store/projects.ts';
import { findRequest, recordRequest } from '../store/requests.ts';
import { getSeries, insertPlace, insertSeries, listSeries, markPassed, placesOf, type SeriesPlace, type SeriesRow } from '../store/series.ts';
import { leftThere, OPEN_STATES } from './decisions.ts';
import { digest, notInProject, orderView, planOrder, receiveOrder, requireProject, type ServiceContext } from './handlers.ts';

const orderAt = (db: Database, orderId: string): OrderRow => {
  const row = getOrderById(db, orderId);
  if (!row) throw new Error(`Order ${orderId} of a series does not exist.`);
  return row;
};

function orderIn(ctx: ServiceContext, place: SeriesPlace): SeriesOrderView {
  const row = orderAt(ctx.db, place.orderId);
  const { orderId, stateVersion, state, waiting, outcome, nextAction } = orderView(ctx, row);
  return {
    orderId,
    stateVersion,
    state,
    waiting,
    outcome,
    nextAction,
    place: place.place,
    goal: titleOf(getRevision(ctx.db, row.orderId, row.revision)?.workOrder.goal ?? goalIn(row.originalRequest)),
    lookAfter: place.lookAfter,
    done: place.joinedAt !== null || row.outcome === 'succeeded',
  };
}

function seriesView(ctx: ServiceContext, series: SeriesRow): SeriesView {
  const orders = placesOf(ctx.db, series.seriesId).map((place) => orderIn(ctx, place));
  const waits = orders.find((o) => o.state !== 'closed' && waitsForOwner(o));
  return {
    seriesId: series.seriesId,
    title: series.title,
    mainLine: series.mainLine,
    remote: series.remote,
    standing: standingOf(ctx.db, series.seriesId).kind,
    needs: waits ? { orderId: waits.orderId, description: waits.nextAction.description } : null,
    orders,
    createdAt: series.createdAt,
  };
}

function requireSeries(ctx: ServiceContext, project: ProjectRow, seriesId: string): SeriesRow {
  const series = getSeries(ctx.db, seriesId);
  if (series?.projectId !== project.projectId) throw new VigivelaError('order_not_found', `No series ${seriesId} in this project. Which there are: vigivela series.`, { projectId: project.projectId });
  return series;
}

export function handleSeriesShow(ctx: ServiceContext, params: SeriesShowParams): SeriesList {
  const project = requireProject(ctx.db, params.cwd);
  const series = params.seriesId === null ? listSeries(ctx.db, project.projectId) : [requireSeries(ctx, project, params.seriesId)];
  return { schemaVersion: SCHEMA_VERSION, projectId: project.projectId, series: series.map((s) => seriesView(ctx, s)) };
}

type Operation = 'series.submit' | 'series.go-on' | 'series.add' | 'series.cancel';

// Do it once: a request that was answered before gets its answer again. The act's entry holds the request ID and what
// was done to which series; the requests themselves stay in the orders.
function once(ctx: ServiceContext, project: ProjectRow, seriesId: string, operation: Operation, requestId: string, paramsDigest: string, act: Act | null, via: Interface | null, work: (now: string) => SeriesResult): SeriesResult {
  const { db } = ctx;
  return transaction(db, () => {
    const prior = findRequest(db, project.projectId, requestId);
    if (prior) {
      if (prior.operation !== operation || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError('request_id_conflict', `Request ID ${requestId} was already used for a different request in this project.`, { requestId });
      }
      const result = JSON.parse(prior.response) as SeriesResult;
      act?.record(db, { requestId, seriesId: result.series.seriesId, replayed: true });
      return result;
    }
    const now = ctx.now();
    // First: the events written on the way name it.
    act?.record(db, { requestId, seriesId });
    const result = writingFor(db, { actId: act?.entryId ?? null, via }, () => work(now));
    recordRequest(db, project.projectId, requestId, operation, paramsDigest, JSON.stringify(result), now);
    return result;
  });
}

// Place all orders of a series. The first one is given its place in the repository now, so that what would refuse an
// order refuses the series; the others get theirs when their turn comes.
export async function handleSeriesSubmit(ctx: ServiceContext, params: SeriesSubmitParams, via: Interface | null = null, act: Act | null = null): Promise<SeriesResult> {
  const { db } = ctx;
  const project = requireProject(db, params.cwd);
  if (act) act.projectId = project.projectId;
  const delivery = deliveryOf(db, project.projectId);
  if (delivery.way === 'directory') {
    throw new VigivelaError('invalid_request', 'Nothing was placed: the orders of this project write into the project itself, and those of a series are kept apart until they are all done. To give each order a branch of its own: vigivela init --deliver branch, or --deliver request.');
  }
  const paramsDigest = digest(['series.submit', params.title, ...params.orders.map((o) => [o.request, o.lookAfter])]);
  const ids: OrderId[] = params.orders.map(() => newOrderId());
  const [first] = ids;
  if (first === undefined) throw new Error('A series without an order.');
  const plan = findRequest(db, project.projectId, params.requestId) ? null : await planOrder(ctx, project.projectId, delivery, first);
  const seriesId = newId('ser');
  const result = once(ctx, project, seriesId, 'series.submit', params.requestId, paramsDigest, act, via, (now) => {
    if (plan === null) throw new Error('A series was asked for again and is not on record.');
    const branch = seriesBranch(seriesId);
    insertSeries(db, { seriesId, projectId: project.projectId, title: params.title, requester: params.requester, branch, mainLine: delivery.mainLine, remote: plan.remote ?? null, createdAt: now });
    for (const [i, { request, lookAfter }] of params.orders.entries()) {
      const orderId = ids[i] as OrderId;
      receiveOrder(db, { orderId, projectId: project.projectId, requester: params.requester, request, via }, now);
      insertPlace(db, { seriesId, orderId, place: i + 1, lookAfter });
    }
    insertOrderTree(db, { ...plan.tree, ...(plan.remote ? { goesTo: branch } : {}) });
    if (plan.remote) insertOrderRequest(db, first, plan.remote);
    const notFound = [...new Set(params.orders.flatMap((o) => notInProject(project.root, o.request)))];
    return { ...answer(ctx, project, seriesId), startsFrom: { ...plan.start, ...(plan.remote ? { branch } : {}) }, ...(notFound.length > 0 ? { notFound } : {}) };
  });
  for (const o of result.series.orders) ctx.engine.kick(o.orderId);
  return result;
}

const answer = (ctx: ServiceContext, project: ProjectRow, seriesId: string): SeriesResult => ({
  schemaVersion: SCHEMA_VERSION,
  projectId: project.projectId,
  series: seriesView(ctx, requireSeries(ctx, project, seriesId)),
});

// Past a stop. The order it was told at gets an event of it, and with that a new state version: a later stop is then told
// anew, also where it is told at the same order.
function goPast(db: Database, held: Extract<Standing, { kind: 'held' }>, actor: string, now: string): void {
  markPassed(db, held.at.orderId, now);
  const told = toldAt(held);
  if (told === null) return;
  const row = orderAt(db, told.orderId);
  transition(
    db,
    { orderId: row.orderId, expectedVersion: row.stateVersion, from: [row.state], to: row.state, kind: GONE_ON, actor, payload: { at: held.at.orderId, why: held.why }, pendingDecision: row.pendingDecision, waiting: row.waiting },
    now,
  );
}

// Have a series that stopped go on: past the order it was to be looked at after, or past one that ended without a result.
export function handleSeriesGoOn(ctx: ServiceContext, params: SeriesActParams, via: Interface | null = null, act: Act | null = null): SeriesResult {
  const { project, series } = named(ctx, params, act);
  const { seriesId } = series;
  const result = once(ctx, project, seriesId, 'series.go-on', params.requestId, digest(['series.go-on', seriesId]), act, via, (now) => {
    const standing = standingOf(ctx.db, seriesId);
    if (standing.kind !== 'held') throw notHeld(seriesId, standing);
    goPast(ctx.db, standing, `person:${params.requester ?? 'unknown'}`, now);
    return answer(ctx, project, seriesId);
  });
  goOn(ctx, seriesId);
  return result;
}

// Add an order: last, or right after the one the series is held at.
export function handleSeriesAdd(ctx: ServiceContext, params: SeriesActParams, via: Interface | null = null, act: Act | null = null): SeriesResult {
  const { project, series } = named(ctx, params, act);
  const { seriesId } = series;
  const request = params.text ?? '';
  const result = once(ctx, project, seriesId, 'series.add', params.requestId, digest(['series.add', seriesId, request]), act, via, (now) => {
    const { db } = ctx;
    const standing = standingOf(db, seriesId);
    const places = placesOf(db, seriesId);
    if (standing.kind === 'over') throw new VigivelaError('decision_not_pending', `Series ${seriesId} is over, and nothing can be added to it. Place an order by itself: vigivela submit "<request>".`, { seriesId });
    if (places.length >= MAX_SERIES_ORDERS) throw new VigivelaError('invalid_request', `Series ${seriesId} has ${places.length} orders, which is the most there can be.`, { seriesId });
    const orderId = newOrderId();
    receiveOrder(db, { orderId, projectId: project.projectId, requester: params.requester, request, via }, now);
    const held = standing.kind === 'held' ? standing : null;
    // Whoever changes what they looked at looks again once that is done.
    insertPlace(db, { seriesId, orderId, place: (held?.at.place ?? places.length) + 1, lookAfter: held?.why === 'look' });
    if (held) goPast(db, held, `person:${params.requester ?? 'unknown'}`, now);
    const notFound = notInProject(project.root, request);
    return { ...answer(ctx, project, seriesId), added: orderId, ...(notFound.length > 0 ? { notFound } : {}) };
  });
  goOn(ctx, seriesId);
  return result;
}

// Give a series up: every open order closes. What they made stays on their branches, and the request is closed where the
// owner named a program for that.
export async function handleSeriesCancel(ctx: ServiceContext, params: SeriesActParams, via: Interface | null = null, act: Act | null = null): Promise<SeriesResult> {
  const { db, engine } = ctx;
  const { project, series } = named(ctx, params, act);
  const { seriesId } = series;
  const reason = params.text ?? '';
  let closed: string[] = [];
  const result = once(ctx, project, seriesId, 'series.cancel', params.requestId, digest(['series.cancel', seriesId, reason]), act, via, (now) => {
    const standing = standingOf(db, seriesId);
    if (standing.kind === 'over') throw new VigivelaError('decision_not_pending', `Series ${seriesId} is over already.`, { seriesId });
    const open = (): OrderRow[] => placesOf(db, seriesId).map((p) => orderAt(db, p.orderId)).filter((row) => row.state !== 'closed');
    const busy = open().find((row) => engine.beingTakenIn(row.orderId));
    if (busy) throw new VigivelaError('decision_not_pending', `Order ${busy.orderId} of series ${seriesId} is being taken in at this moment. Look at it again: vigivela series ${seriesId}.`, { seriesId });
    const actor = `person:${params.requester ?? 'unknown'}`;
    const how = { outcome: 'cancelled', kind: 'cancelled', code: 'cancelled', actor, reason: () => reason, payload: () => ({ seriesId }) } as const;
    closed = open().map((row) => row.orderId);
    for (const orderId of closed) endBlocks(db, orderId, (block) => !isWorkLoop(block), { ending: 'person', by: actor, command: 'cancel', what: 'A person cancelled the series.' }, now);
    // Those whose result was sent close with what is known of it there.
    const carrier = open().find((row) => row.pendingDecision?.kind === 'take_in');
    if (carrier) closeWithCarrier(db, carrier, how, now);
    for (const row of open()) closeOrder(db, { orderId: row.orderId, expectedVersion: row.stateVersion, from: OPEN_STATES, outcome: 'cancelled', kind: 'cancelled', actor, reason, payload: { seriesId } }, now);
    const note = carrier && leftThere(ctx, carrier.orderId);
    return { ...answer(ctx, project, seriesId), ...(note ? { note } : {}) };
  });
  for (const orderId of closed) engine.abortOrder(orderId);
  for (const orderId of closed) engine.kick(orderId);
  const sent = closed.map((orderId) => orderRequestOf(db, orderId)).findLast((r) => r?.sent != null);
  if (!sent) return result;
  const address = await engine.requests.closeThere(orderAt(db, sent.orderId));
  return address === null ? result : { ...result, note: `Its ${requestWord(sent.remote.service)} at ${placeWord(sent.remote)} is closed: ${address}. Its branch is still there.` };
}

function named(ctx: ServiceContext, params: SeriesActParams, act: Act | null): { project: ProjectRow; series: SeriesRow } {
  const project = requireProject(ctx.db, params.cwd);
  if (act) act.projectId = project.projectId;
  return { project, series: requireSeries(ctx, project, params.seriesId) };
}

// The engine looks at the series after a run of any of its open orders.
function goOn(ctx: ServiceContext, seriesId: string): void {
  const open = placesOf(ctx.db, seriesId).find((p) => orderAt(ctx.db, p.orderId).state !== 'closed');
  if (open) ctx.engine.kick(open.orderId);
}

function notHeld(seriesId: string, standing: Standing): VigivelaError {
  const why = standing.kind === 'over' ? 'it is over' : standing.kind === 'offered' ? 'all of it is done, and its result waits for you' : 'it goes on by itself';
  return new VigivelaError('decision_not_pending', `Series ${seriesId} waits for no word to go on: ${why}. How it stands: vigivela series ${seriesId}.`, { seriesId, standing: standing.kind });
}
