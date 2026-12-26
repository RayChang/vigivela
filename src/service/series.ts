// A series of orders for its owner: placing one, how it stands, and what they do about it. How it goes on by itself is
// in src/engine/series.ts and in the engine.
import { arrange, sameWords, type Group, type NamedForm } from '../core/arrange.ts';
import { SCHEMA_VERSION, type OrdersPlaced, type SeriesList, type SeriesOrderView, type SeriesResult, type SeriesView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId, newOrderId, type OrderId } from '../core/ids.ts';
import { FormError, goalIn } from '../core/order-form.ts';
import { MAX_SERIES_ORDERS, type Interface, type OrdersSubmitParams, type SeriesActParams, type SeriesShowParams, type SeriesSubmitParams } from '../core/protocol.ts';
import { placeWord, requestWord, waitsForOwner } from '../core/words.ts';
import { endBlocks, isWorkLoop } from '../engine/blocks.ts';
import { closeOrder, GONE_ON } from '../engine/report.ts';
import { titleOf } from '../engine/request-text.ts';
import { closeWithCarrier, seriesBranch, standingOf, toldAt, type Member, type Standing, type Stop } from '../engine/series.ts';
import { transition } from '../engine/transitions.ts';
import { transaction, type Database } from '../store/database.ts';
import { deliveryOf, insertOrderRequest, insertOrderTree, orderRequestOf } from '../store/deliveries.ts';
import { getRevision, writingFor } from '../store/engine.ts';
import type { Act } from '../store/journal.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import type { ProjectRow } from '../store/projects.ts';
import { findRequest, recordRequest } from '../store/requests.ts';
import { getSeries, insertAfter, insertPlace, insertSeries, listSeries, markPassed, placesOf, type SeriesPlace, type SeriesRow } from '../store/series.ts';
import { leftThere, OPEN_STATES } from './decisions.ts';
import { digest, left, notInProject, orderView, planOrder, planOrders, putOrder, receiveOrder, relationOf, requireProject, type OrderPlan, type ServiceContext } from './handlers.ts';

const orderAt = (db: Database, orderId: string): OrderRow => {
  const row = getOrderById(db, orderId);
  if (!row) throw new Error(`Order ${orderId} of a series does not exist.`);
  return row;
};

function orderIn(ctx: ServiceContext, place: SeriesPlace, places: readonly SeriesPlace[]): SeriesOrderView {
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
    dependsOn: places.filter((p) => place.after.includes(p.orderId)).map((p) => p.place),
    goal: titleOf(getRevision(ctx.db, row.orderId, row.revision)?.workOrder.goal ?? goalIn(row.originalRequest)),
    lookAfter: place.lookAfter,
    done: place.joinedAt !== null || row.outcome === 'succeeded',
  };
}

function seriesView(ctx: ServiceContext, series: SeriesRow): SeriesView {
  const orders = placesOf(ctx.db, series.seriesId).map((place, _, places) => orderIn(ctx, place, places));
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

type Operation = 'orders.submit' | 'series.submit' | 'series.go-on' | 'series.add' | 'series.cancel';

const once = (ctx: ServiceContext, project: ProjectRow, seriesId: string, operation: Operation, requestId: string, paramsDigest: string, act: Act | null, via: Interface | null, work: (now: string) => SeriesResult): SeriesResult =>
  onceFor(ctx, project, { operation, requestId, paramsDigest }, { seriesId }, (r: SeriesResult) => ({ seriesId: r.series.seriesId }), act, via, work);

// Do it once: a request that was answered before gets its answer again. The act's entry holds the request ID and what
// was done to which orders or series (`about`, or what a former answer says of it); the requests themselves stay in the
// orders.
function onceFor<T>(ctx: ServiceContext, project: ProjectRow, asked: { operation: Operation; requestId: string; paramsDigest: string }, about: object, formerly: (result: T) => object, act: Act | null, via: Interface | null, work: (now: string) => T): T {
  const { db } = ctx;
  const { operation, requestId, paramsDigest } = asked;
  return transaction(db, () => {
    const prior = findRequest(db, project.projectId, requestId);
    if (prior) {
      if (prior.operation !== operation || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError('request_id_conflict', `Request ID ${requestId} was already used for a different request in this project.`, { requestId });
      }
      const result = JSON.parse(prior.response) as T;
      act?.record(db, { requestId, ...formerly(result), replayed: true });
      return result;
    }
    const now = ctx.now();
    // First: the events written on the way name it.
    act?.record(db, { requestId, ...about });
    const result = writingFor(db, { actId: act?.entryId ?? null, via }, () => work(now));
    recordRequest(db, project.projectId, requestId, operation, paramsDigest, JSON.stringify(result), now);
    return result;
  });
}

// Place orders that are worked one after another, as they are named here: each depends on the one before.
export async function handleSeriesSubmit(ctx: ServiceContext, params: SeriesSubmitParams, via: Interface | null = null, act: Act | null = null): Promise<SeriesResult> {
  const { db } = ctx;
  const project = requireProject(db, params.cwd);
  if (act) act.projectId = project.projectId;
  const delivery = deliveryOf(db, project.projectId);
  if (delivery.way === 'directory') throw needsBranches();
  for (const [i, { request }] of params.orders.entries()) {
    const { partOf, dependsOn } = relationOf(request);
    if (partOf !== null || dependsOn.length > 0) {
      throw new VigivelaError('invalid_request', `Nothing was placed: order ${i + 1} says under "${partOf === null ? 'Depends on' : 'Part of'}" how it stands to the others. To have the orders worked as they say themselves: vigivela submit --file <form> <form>...`);
    }
  }
  const paramsDigest = digest(['series.submit', params.title, ...params.orders.map((o) => [o.request, o.lookAfter])]);
  const ids: OrderId[] = params.orders.map(() => newOrderId());
  const [first] = ids;
  if (first === undefined) throw new Error('A series without an order.');
  const plan = findRequest(db, project.projectId, params.requestId) ? null : await planOrder(ctx, project.projectId, delivery, first);
  const seriesId = newId('ser');
  const result = once(ctx, project, seriesId, 'series.submit', params.requestId, paramsDigest, act, via, (now) => {
    if (plan === null) throw new Error('A series was asked for again and is not on record.');
    const orders = params.orders.map((o, i) => ({ ...o, dependsOn: i === 0 ? [] : [i - 1] }));
    return putSeries(ctx, project, delivery.mainLine, { ...params, orders, seriesId, ids, via }, [plan], now);
  });
  for (const o of result.series.orders) ctx.engine.kick(o.orderId);
  return result;
}

const needsBranches = (): VigivelaError =>
  new VigivelaError('invalid_request', 'Nothing was placed: the orders of this project write into the project itself, and those of a series are kept apart until they are all done. To give each order a branch of its own: vigivela init --deliver branch, or --deliver request.');

interface NewSeries {
  seriesId: string;
  title: string;
  // Each after all it depends on, which are named by their places here.
  orders: readonly { request: string; lookAfter: boolean; dependsOn: readonly number[] }[];
  // The IDs of these orders.
  ids: readonly OrderId[];
  requester: string | null;
  via: Interface | null;
}

// Put a series on record with its orders. Those that depend on none are given their places in the repository now
// (`plans`, in their order), so that what would refuse an order refuses the series, and so that all of them begin from
// the same commit; the others get theirs when their turn comes. Call inside transaction().
function putSeries(ctx: ServiceContext, project: ProjectRow, mainLine: string, s: NewSeries, plans: readonly OrderPlan[], now: string): SeriesResult {
  const { db } = ctx;
  const { seriesId, title, requester, via } = s;
  const [plan] = plans;
  if (plan === undefined) throw new Error('A series without a start.');
  const branch = seriesBranch(seriesId);
  insertSeries(db, { seriesId, projectId: project.projectId, title, requester, branch, mainLine, remote: plan.remote ?? null, createdAt: now });
  for (const [i, { request, lookAfter, dependsOn }] of s.orders.entries()) {
    const orderId = s.ids[i] as OrderId;
    receiveOrder(db, { orderId, projectId: project.projectId, requester, request, via }, now);
    insertPlace(db, { seriesId, orderId, place: i + 1, after: dependsOn.map((n) => s.ids[n] as OrderId), lookAfter });
  }
  for (const { tree, remote } of plans) {
    insertOrderTree(db, { ...tree, ...(remote ? { goesTo: branch } : {}) });
    if (remote) insertOrderRequest(db, tree.orderId, remote);
  }
  const notFound = [...new Set(s.orders.flatMap((o) => notInProject(project.root, o.request)))];
  return { ...answer(ctx, project, seriesId), startsFrom: { ...plan.start, ...(plan.remote ? { branch } : {}) }, ...(notFound.length > 0 ? { notFound } : {}) };
}

// Place several orders in one go, each as its form says it stands to the others (core/arrange.ts): those of one feature
// as a series, every other one by itself. All of them or none.
export async function handleOrdersSubmit(ctx: ServiceContext, params: OrdersSubmitParams, via: Interface | null = null, act: Act | null = null): Promise<OrdersPlaced> {
  const { db } = ctx;
  const project = requireProject(db, params.cwd);
  const { projectId } = project;
  if (act) act.projectId = projectId;
  const { requester, requestId } = params;
  const delivery = deliveryOf(db, projectId);
  // A request that was answered before gets its answer again, whatever became of the project since.
  const groups = (findRequest(db, projectId, requestId) ? [] : arranged(ctx, project, params.forms)).map((group) => {
    const ids = group.forms.map(() => newOrderId());
    return { ...group, seriesId: newId('ser'), ids, starts: ids.filter((_, i) => group.forms[i]?.dependsOn.length === 0) };
  });
  if (delivery.way === 'directory' && groups.some(({ title }) => title !== null)) throw needsBranches();
  const plans = delivery.way === 'directory' ? [] : await planOrders(ctx, projectId, delivery, groups.flatMap(({ starts }) => starts));
  const about: Placed = { orders: groups.flatMap(({ ids }) => ids), series: groups.flatMap(({ title, seriesId }) => (title === null ? [] : [seriesId])) };
  const formerly = (r: OrdersPlaced): Placed => ({ orders: idsIn(r), series: r.series.map((s) => s.series.seriesId) });
  const asked = { operation: 'orders.submit', requestId, paramsDigest: digest(['orders.submit', ...params.forms.map((f) => [f.name, f.request, f.lookAfter])]) } as const;
  const result = onceFor<OrdersPlaced>(ctx, project, asked, about, formerly, act, via, (now) => {
    if (groups.length === 0) throw new Error('Orders were asked for again and are not on record.');
    const idOf = new Map(groups.flatMap(({ forms, ids }) => forms.map((f, i): [string, OrderId] => [f.name, ids[i] as OrderId])));
    const named = params.forms.map(({ name }) => ({ name, orderId: idOf.get(name) as OrderId }));
    const placed: OrdersPlaced = { schemaVersion: SCHEMA_VERSION, projectId, series: [], orders: [], named };
    for (const { title, forms, ids, starts, seriesId } of groups) {
      const own = plans.filter(({ tree }) => starts.some((id) => id === tree.orderId));
      if (title === null) for (const [i, { request }] of forms.entries()) placed.orders.push(putOrder(db, project, { orderId: ids[i] as OrderId, request, requester, via }, own[i] ?? null, now));
      else if (delivery.way === 'directory') throw needsBranches();
      else placed.series.push(putSeries(ctx, project, delivery.mainLine, { seriesId, title, orders: forms, ids, requester, via }, own, now));
    }
    return placed;
  });
  for (const orderId of idsIn(result)) ctx.engine.kick(orderId);
  return result;
}

interface Placed {
  orders: string[];
  series: string[];
}

const idsIn = (r: OrdersPlaced): string[] => [...r.series.flatMap((s) => s.series.orders.map((o) => o.orderId)), ...r.orders.map((o) => o.orderId)];

function arranged(ctx: ServiceContext, project: ProjectRow, forms: readonly NamedForm[]): Group[] {
  const open = listSeries(ctx.db, project.projectId).filter((s) => standingOf(ctx.db, s.seriesId).kind !== 'over');
  for (const { name, request } of forms) {
    const { partOf } = relationOf(request);
    const same = partOf === null ? undefined : open.find((s) => sameWords(s.title, partOf));
    if (same) throw new VigivelaError('invalid_request', `Nothing was placed: "${name}" is part of "${same.title}", and a series of that name is under way (${same.seriesId}). To add the order to it: vigivela series add ${same.seriesId} --file <form>. Orders of something else need another name under "Part of".`);
  }
  try {
    return arrange(forms);
  } catch (error) {
    if (error instanceof FormError) throw new VigivelaError('invalid_request', `Nothing was placed. ${error.message}`);
    throw error;
  }
}

const answer = (ctx: ServiceContext, project: ProjectRow, seriesId: string): SeriesResult => ({
  schemaVersion: SCHEMA_VERSION,
  projectId: project.projectId,
  series: seriesView(ctx, requireSeries(ctx, project, seriesId)),
});

// Past a stop. The order it was told at gets an event of it, and with that a new state version: a later stop is then told
// anew, also where it is told at the same order.
function goPast(db: Database, stop: Stop, last: Member | null, actor: string, now: string): void {
  markPassed(db, stop.at.orderId, now);
  const told = toldAt(stop, last);
  if (told === null) return;
  const row = orderAt(db, told.orderId);
  transition(
    db,
    { orderId: row.orderId, expectedVersion: row.stateVersion, from: [row.state], to: row.state, kind: GONE_ON, actor, payload: { at: stop.at.orderId, why: stop.why }, pendingDecision: row.pendingDecision, waiting: row.waiting },
    now,
  );
}

// The stop that is meant: the one at the order that was named, or the only one. Null where the series has not stopped.
function stopMeant(seriesId: string, { stops }: Standing, orderId: string | null): Stop | null {
  const found = orderId === null ? stops[0] : stops.find((s) => s.at.orderId === orderId);
  const there = stops.map((s) => `${s.at.orderId} (number ${s.at.place})`).join(', ');
  if (orderId !== null && !found) throw new VigivelaError('decision_not_pending', `Series ${seriesId} has not stopped at order ${orderId}.${there === '' ? '' : ` It has at ${there}.`} How it stands: vigivela series ${seriesId}.`, { seriesId });
  if (orderId === null && stops.length > 1) throw new VigivelaError('invalid_request', `Series ${seriesId} has stopped at more than one order: ${there}. Name the one you mean: --order <orderId>.`, { seriesId });
  return found ?? null;
}

// Have a series that stopped go on: past the order it was to be looked at after, or past one that ended without a result.
export function handleSeriesGoOn(ctx: ServiceContext, params: SeriesActParams, via: Interface | null = null, act: Act | null = null): SeriesResult {
  const { project, series } = named(ctx, params, act);
  const { seriesId } = series;
  const result = once(ctx, project, seriesId, 'series.go-on', params.requestId, digest(['series.go-on', seriesId, ...(params.orderId === null ? [] : [params.orderId])]), act, via, (now) => {
    const standing = standingOf(ctx.db, seriesId);
    const stop = stopMeant(seriesId, standing, params.orderId);
    if (stop === null) throw notHeld(seriesId, standing);
    goPast(ctx.db, stop, standing.last, `person:${params.requester ?? 'unknown'}`, now);
    return answer(ctx, project, seriesId);
  });
  goOn(ctx, seriesId);
  return result;
}

// Add an order: after all the others, or right after the one the series has stopped at, before what depends on that.
export async function handleSeriesAdd(ctx: ServiceContext, params: SeriesActParams, via: Interface | null = null, act: Act | null = null): Promise<SeriesResult> {
  const { project, series } = named(ctx, params, act);
  const { seriesId } = series;
  const { from } = params;
  const request = params.text ?? '';
  const { partOf, dependsOn } = relationOf(request);
  if (partOf !== null && !sameWords(partOf, series.title)) throw new VigivelaError('invalid_request', `Nothing was placed: the order is part of "${partOf}", and series ${seriesId} is "${series.title}".`, { seriesId });
  if (dependsOn.length > 0) throw new VigivelaError('invalid_request', 'Nothing was placed: an order that is added begins after all the others of its series, or next where the series has stopped. Leave its "Depends on" out.', { seriesId });
  if (!findRequest(ctx.db, project.projectId, params.requestId)) await left(ctx, project, from);
  const paramsDigest = digest(['series.add', seriesId, request, ...(params.orderId === null ? [] : [params.orderId]), ...(from === null ? [] : [['from', from]])]);
  const result = once(ctx, project, seriesId, 'series.add', params.requestId, paramsDigest, act, via, (now) => {
    const { db } = ctx;
    const standing = standingOf(db, seriesId);
    const places = placesOf(db, seriesId);
    if (standing.kind === 'over') throw new VigivelaError('decision_not_pending', `Series ${seriesId} is over, and nothing can be added to it. Place an order by itself: vigivela submit "<request>".`, { seriesId });
    if (places.length >= MAX_SERIES_ORDERS) throw new VigivelaError('invalid_request', `Series ${seriesId} has ${places.length} orders, which is the most there can be.`, { seriesId });
    // An order that goes on from the one the series has stopped at is meant to take its place.
    const at = params.orderId ?? standing.stops.find((s) => s.at.orderId === from)?.at.orderId ?? null;
    const stop = stopMeant(seriesId, standing, at);
    const orderId = newOrderId();
    receiveOrder(db, { orderId, projectId: project.projectId, requester: params.requester, request, via, continues: from as OrderId | null }, now);
    const ends = places.filter((p) => !places.some((o) => o.after.includes(p.orderId)));
    // Whoever changes what they looked at looks again once that is done.
    insertPlace(db, { seriesId, orderId, place: places.length + 1, after: stop ? [stop.at.orderId] : ends.map((p) => p.orderId), lookAfter: stop?.why === 'look' });
    if (stop) {
      for (const held of stop.holds) insertAfter(db, held.orderId, orderId);
      goPast(db, stop, standing.last, `person:${params.requester ?? 'unknown'}`, now);
    }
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
