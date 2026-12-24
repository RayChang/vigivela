// The earlier checks of a series. What an order was shown to do has to stay true while the ones after it are worked, so
// its points are criteria of theirs as well: those a program checks of every later order, those the evaluator judged of
// the last one, where the files they speak of may have changed since. The service gives them their IDs, and no proposal can.
//
// A later order may be meant to undo such a point. It then names it under `replaces`, with the reason, and the point is
// carried no further.
import type { CheckSet, Criterion, CriterionReview, Deliverable, GivenUp, WorkOrder } from '../core/contracts.ts';
import type { WorkOrderProposal } from '../executor/adapter.ts';
import { overlaps } from '../project/checks-file.ts';
import type { Database } from '../store/database.ts';
import { getRevision } from '../store/engine.ts';
import { listReviews } from '../store/execution.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import { placeInSeries } from '../store/series.ts';
import { hiddenPathsOf, hiddenToolProblems } from './holdout.ts';
import { acceptedTogether, evaluatorCriteria } from './judging.ts';
import { commandCheckFrom, resolveCriteria, type ResolvedCriteria } from './registered.ts';
import { heldBy, membersOf, type Member } from './series.ts';

export const EARLIER_PREFIX = 'earlier:';

// The ID under which a point of the order at a place goes on.
export const earlierId = (place: number, criterionId: string): string => `${EARLIER_PREFIX}${place}:${criterionId}`;

// The points an agreement has of its own.
export const ownCriteria = (agreement: { criteria: readonly Criterion[] }): Criterion[] => agreement.criteria.filter((c) => c.from === undefined);

// An order whose result the next one starts from, and which of its criteria passed.
export interface Shown {
  orderId: string;
  place: number;
  workOrder: WorkOrder;
  passed: ReadonlySet<string>;
}

// A point of an earlier order. `where`: it has to be looked at again only by an order that delivers there; null for every one.
export interface EarlierPoint {
  criterion: Criterion;
  where: string[] | null;
}

export const passedIn = (criteria: readonly Pick<CriterionReview, 'criterionId' | 'result'>[]): Set<string> => new Set(criteria.filter((c) => c.result === 'pass').map((c) => c.criterionId));

const paths = (deliverables: readonly Deliverable[]): string[] => deliverables.map((d) => d.path);
const meet = (some: readonly string[], others: readonly string[]): boolean => some.some((a) => others.some((b) => overlaps(a, b)));

const givenUpIn = (shown: readonly Shown[]): Set<string> => new Set(shown.flatMap((s) => (s.workOrder.replaces ?? []).map((r) => r.criterion)));

// Whether two criteria are one check: the same command, or the same look into the same file.
const sameCheck = (a: Criterion, b: Criterion): boolean =>
  b.check.kind === 'command' ? a.check.kind === 'command' && a.check.name === b.check.name : b.check.kind === 'tool' && JSON.stringify(a.check) === JSON.stringify(b.check);

// The points that passed in their own order and that nothing looked at after a later order may have changed what they
// speak of: the evaluator judged one, and the order that was to be the last ended without a result; or the owner took a
// check away. They were true then, and nobody knows now. One that was given up, or was not confirmed when it was looked at
// again, is said by the order that did so. `results`: those that are offered together.
export function notSeenSince(results: readonly Shown[]): Set<string> {
  const givenUp = givenUpIn(results);
  return new Set(
    results.flatMap((s, i) =>
      ownCriteria(s.workOrder).flatMap((c) => {
        const id = earlierId(s.place, c.id);
        if (!s.passed.has(c.id) || givenUp.has(id)) return [];
        const looks = (r: Shown): Criterion | undefined => r.workOrder.criteria.find((o) => o.id === id || sameCheck(o, c));
        const seen = results.findLastIndex((later, j) => j === i || (j > i && looks(later) !== undefined));
        const last = results[seen];
        const look = last && seen > i ? looks(last) : undefined;
        if (look && !last?.passed.has(look.id)) return [];
        const since = results.slice(seen + 1);
        const own = paths(s.workOrder.deliverables);
        return since.some((later) => c.check.kind !== 'human' || meet(own, paths(later.workOrder.deliverables))) ? [id] : [];
      }),
    ),
  );
}

// `last`: no other order of the series comes after the one these points are for.
export function pointsOf(shown: readonly Shown[], last: boolean): EarlierPoint[] {
  const givenUp = givenUpIn(shown);
  return shown.flatMap((s, i) => {
    const judged = new Set(evaluatorCriteria(s.workOrder).map((c) => c.criterionId));
    const own = paths(s.workOrder.deliverables);
    const since = shown.slice(i + 1).flatMap((later) => paths(later.workOrder.deliverables));
    return ownCriteria(s.workOrder).flatMap((c): EarlierPoint[] => {
      const id = earlierId(s.place, c.id);
      // What nobody could confirm then is no point to hold a later order to.
      if (!s.passed.has(c.id) || givenUp.has(id)) return [];
      const byProgram = c.check.kind !== 'human';
      if (!byProgram && !(last && judged.has(c.id))) return [];
      return [{ criterion: { ...c, id, from: { orderId: s.orderId, place: s.place, criterionId: c.id } }, where: byProgram || meet(own, since) ? null : own }];
    });
  });
}

// The orders before a place whose points still count there: those that joined and that no main line holds yet. One that
// found everything there already changed nothing and closed: what it showed counts like the rest.
export const heldTo = (members: readonly Member[], place: number): Member[] =>
  members.slice(members.findLastIndex((m) => m.joined && m.state === 'closed') + 1).filter((m) => m.place < place && (m.joined || (m.began && m.outcome === 'succeeded')));

function shownBy(db: Database, order: OrderRow, place: number): Shown | null {
  const workOrder = getRevision(db, order.orderId, order.revision)?.workOrder;
  const criteria = listReviews(db, order.orderId, order.revision).at(-1)?.criteria ?? [];
  return workOrder ? { orderId: order.orderId, place, workOrder, passed: passedIn(criteria) } : null;
}

// How the results that an order offers are spoken of.
export function passedWords(db: Database, order: OrderRow): string {
  const held = heldBy(db, order);
  const shown = held.flatMap((o) => shownBy(db, o, placeInSeries(db, o.orderId)?.place ?? 0) ?? []);
  const stale = notSeenSince(shown);
  return acceptedTogether(
    held.map((o) => ({ review: listReviews(db, o.orderId, o.revision).at(-1), criteria: getRevision(db, o.orderId, o.revision)?.workOrder.criteria ?? [] })),
    shown.flatMap((s) => ownCriteria(s.workOrder).filter((c) => stale.has(earlierId(s.place, c.id))).map((c) => c.expected)),
  ).passed;
}

// The points of the orders before this one in its series; none for an order by itself.
export function earlierPoints(db: Database, row: Pick<OrderRow, 'orderId'>): EarlierPoint[] {
  const place = placeInSeries(db, row.orderId);
  if (!place) return [];
  const members = membersOf(db, place.seriesId);
  const shown: Shown[] = [];
  for (const m of heldTo(members, place.place)) {
    const order = getOrderById(db, m.orderId);
    const it = order && shownBy(db, order, m.place);
    if (it) shown.push(it);
  }
  return pointsOf(shown, !members.some((m) => m.place > place.place && m.state !== 'closed'));
}

export interface AgreementCriteria extends ResolvedCriteria {
  replaces: GivenUp[];
}

const commandOf = (c: Criterion): string | null => (c.check.kind === 'command' ? c.check.name : null);

// The criteria a proposal makes: its own, as resolveCriteria returns them, and the points of the earlier orders after them.
// A draft gets those of `points`; a change of `current` keeps those that were agreed. No command runs twice: at a draft the
// order's own check stands for the earlier one of the same name, in a change whichever was agreed.
export function criteriaOf(
  proposal: Pick<WorkOrderProposal, 'criteria' | 'deliverables' | 'replaces'>,
  points: readonly EarlierPoint[],
  current: WorkOrder | null,
  set: CheckSet | undefined,
  reach: readonly string[],
  root: string,
): AgreementCriteria {
  const agreed = (current?.criteria ?? []).filter((c) => c.from !== undefined);
  const offered = current ? agreed : points.map((p) => p.criterion);
  const notes: string[] = [];
  const own = resolveCriteria(
    proposal.criteria.filter((c) => {
      if (!c.id.startsWith(EARLIER_PREFIX)) return true;
      // Restating one that is there anyway is no matter.
      if (!offered.some((o) => o.id === c.id)) notes.push(`The proposed criterion ${c.id} was left out: IDs that start with "${EARLIER_PREFIX}" belong to the checks of the earlier orders of a series, which the service adds.`);
      return false;
    }),
    set,
    proposal.deliverables,
    reach,
    root,
  );

  const replaces: GivenUp[] = [...(current?.replaces ?? [])];
  for (const { criterion, reason } of proposal.replaces ?? []) {
    if (replaces.some((r) => r.criterion === criterion)) continue;
    const point = offered.find((c) => c.id === criterion);
    if (point) replaces.push({ criterion, expected: point.expected, reason });
    else notes.push(`${criterion} was named under "replaces" and is no point of an earlier order of the series, so nothing is given up by it.`);
  }

  const deliverables = paths(proposal.deliverables);
  const carried: Criterion[] = [];
  const mine = current ? own.criteria.filter((c) => commandOf(c) === null || !agreed.some((a) => commandOf(a) === commandOf(c) && !replaces.some((r) => r.criterion === a.id))) : own.criteria;
  const there = (c: Criterion, among: readonly Criterion[]): boolean => among.some((o) => sameCheck(o, c));
  for (const { criterion, where } of current ? agreed.map((c): EarlierPoint => ({ criterion: c, where: null })) : points) {
    if (replaces.some((r) => r.criterion === criterion.id) || (where !== null && !meet(where, deliverables))) continue;
    if (!current && (there(criterion, mine) || there(criterion, carried))) continue;
    const name = commandOf(criterion);
    const registered = name === null ? undefined : set?.checks.find((c) => c.name === name);
    if (name !== null && !registered && !current) {
      notes.push(`${criterion.id} is not checked again: the check ${name} is no longer registered.`);
      continue;
    }
    const again: Criterion = registered && set ? { ...criterion, check: commandCheckFrom(registered, set.digest, false) } : criterion;
    if (hiddenToolProblems([again], hiddenPathsOf(set), root).length > 0) {
      notes.push(`${criterion.id} is not checked again: a check keeps the file it reads hidden now.`);
      continue;
    }
    carried.push(again);
  }
  return { criteria: [...mine, ...carried], problems: own.problems, notes: [...own.notes, ...notes], replaces };
}

// What an agreement gives up of the earlier orders, in the words of those points.
export const givenUpWords = (replaces: readonly GivenUp[]): string =>
  `It gives up what earlier orders of its series were checked for: ${replaces.map((r) => `"${r.expected.trim().replace(/[.。]$/, '')}" (${r.reason.trim().replace(/[.。]$/, '')})`).join('; ')}.`;
