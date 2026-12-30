// The earlier checks of a series. What an order was shown to do has to stay true while the ones that join after it are
// worked, so its points are criteria of theirs as well: those a program checks of every later order, those the evaluator
// judged of the last one, where the files they speak of may have changed since. The service gives them their IDs, and no
// proposal can. An order has the points of those its work stands on from the start, and takes over those of the others
// that joined while it was at work before it joins itself (`pointsToTakeOver`).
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
import { SCRIPTS_POINT } from './changed-scripts.ts';
import { hiddenPathsOf, hiddenToolProblems } from './holdout.ts';
import { acceptedTogether, evaluatorCriteria } from './judging.ts';
import { commandCheckFrom, resolveCriteria, type ResolvedCriteria } from './registered.ts';
import { untestedWords } from './report.ts';
import { heldBy, isClosed, membersOf, type Member } from './series.ts';

export const EARLIER_PREFIX = 'earlier:';

// The ID under which a point of the order at a place goes on.
export const earlierId = (place: number, criterionId: string): string => `${EARLIER_PREFIX}${place}:${criterionId}`;

// The points an agreement has of its own. Whether the checks still prove the same speaks of one order's change alone, and a
// later order that changes them has that point itself.
export const ownCriteria = (agreement: { criteria: readonly Criterion[] }): Criterion[] => agreement.criteria.filter((c) => c.from === undefined && c.id !== SCRIPTS_POINT);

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

// `shown`: in the order they joined. `last`: no other order of the series joins after the one these points are for.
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

// The orders whose points count for work that stands on the line of results up to a number: those of the line that no main
// line holds yet. One that found everything there already changed nothing and closed: what it showed counts like the rest.
export function heldTo(members: readonly Member[], upto: number): Member[] {
  const line = members.filter((m) => m.line !== null && m.line <= upto).sort((a, b) => (a.line ?? 0) - (b.line ?? 0));
  return line.slice(line.findLastIndex((m) => m.joined && isClosed(m)) + 1);
}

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
  const { passed } = acceptedTogether(
    held.map((o) => ({ review: listReviews(db, o.orderId, o.revision).at(-1), criteria: getRevision(db, o.orderId, o.revision)?.workOrder.criteria ?? [] })),
    shown.flatMap((s) => ownCriteria(s.workOrder).filter((c) => stale.has(earlierId(s.place, c.id))).map((c) => c.expected)),
  );
  return passed + untestedWords(db, order);
}

// The orders of the series that this one's work stands on, or would with the line up to `upto`, and whether it joins last.
function shownTo(db: Database, orderId: string, upto?: number): { shown: Shown[]; last: boolean } {
  const place = placeInSeries(db, orderId);
  if (!place) return { shown: [], last: true };
  const members = membersOf(db, place.seriesId);
  const shown = heldTo(members, upto ?? place.upto).flatMap((m) => {
    const order = getOrderById(db, m.orderId);
    return (order && shownBy(db, order, m.place)) ?? [];
  });
  return { shown, last: !members.some((m) => m.orderId !== orderId && !m.joined && !isClosed(m)) };
}

// The points of the orders of its series that an order's work stands on; none for an order by itself.
export function earlierPoints(db: Database, row: Pick<OrderRow, 'orderId'>): EarlierPoint[] {
  const { shown, last } = shownTo(db, row.orderId);
  return pointsOf(shown, last);
}

// What the agreement of an order takes over when its work is put on the line up to `upto`: the points of the orders that
// joined while it was at work, and the IDs of those that one of them gave up.
export function pointsToTakeOver(db: Database, row: Pick<OrderRow, 'orderId'>, upto: number, agreed: WorkOrder, set: CheckSet | undefined, root: string): { add: Criterion[]; drop: string[]; notes: string[] } {
  const { shown, last } = shownTo(db, row.orderId, upto);
  const givenUp = givenUpIn(shown);
  const drop = agreed.criteria.filter((c) => c.from !== undefined && givenUp.has(c.id)).map((c) => c.id);
  const stay = agreed.criteria.filter((c) => !drop.includes(c.id));
  const points = pointsOf(shown, last).filter((p) => !stay.some((c) => c.id === p.criterion.id));
  const { carried, notes } = carry(points, stay, agreed.replaces ?? [], paths(agreed.deliverables), set, root);
  return { add: carried, drop, notes };
}

export interface AgreementCriteria extends ResolvedCriteria {
  replaces: GivenUp[];
}

const commandOf = (c: Criterion): string | null => (c.check.kind === 'command' ? c.check.name : null);

// The points among `points` that are to be checked again beside the criteria `mine`, each check in its form of now.
function carry(points: readonly EarlierPoint[], mine: readonly Criterion[], replaces: readonly GivenUp[], deliverables: readonly string[], set: CheckSet | undefined, root: string): { carried: Criterion[]; notes: string[] } {
  const carried: Criterion[] = [];
  const notes: string[] = [];
  const there = (c: Criterion, among: readonly Criterion[]): boolean => among.some((o) => sameCheck(o, c));
  for (const { criterion, where } of points) {
    if (replaces.some((r) => r.criterion === criterion.id) || (where !== null && !meet(where, deliverables))) continue;
    if (there(criterion, mine) || there(criterion, carried)) continue;
    const name = commandOf(criterion);
    const registered = name === null ? undefined : set?.checks.find((c) => c.name === name);
    if (name !== null && !registered) {
      notes.push(`${criterion.id} is not checked again: the check ${name} is no longer registered.`);
      continue;
    }
    const again = inFormOfNow(criterion, set, root);
    if (again === null) notes.push(`${criterion.id} ${NOW_HIDDEN}`);
    else carried.push(again);
  }
  return { carried, notes };
}

const NOW_HIDDEN = 'is not checked again: a check keeps the file it reads hidden now.';

// A point with its check as it is registered now; null where it reads a file that a check keeps hidden now.
function inFormOfNow(criterion: Criterion, set: CheckSet | undefined, root: string): Criterion | null {
  const name = commandOf(criterion);
  const registered = name === null ? undefined : set?.checks.find((c) => c.name === name);
  const again: Criterion = registered && set ? { ...criterion, check: commandCheckFrom(registered, set.digest, false) } : criterion;
  return hiddenToolProblems([again], hiddenPathsOf(set), root).length > 0 ? null : again;
}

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

  const mine = current ? own.criteria.filter((c) => commandOf(c) === null || !agreed.some((a) => commandOf(a) === commandOf(c) && !replaces.some((r) => r.criterion === a.id))) : own.criteria;
  let carried: Criterion[];
  if (current) {
    // What was agreed stays, also where its check is no longer registered.
    carried = agreed.flatMap((c) => {
      if (replaces.some((r) => r.criterion === c.id)) return [];
      const again = inFormOfNow(c, set, root);
      if (again === null) notes.push(`${c.id} ${NOW_HIDDEN}`);
      return again ?? [];
    });
  } else {
    const found = carry(points, mine, replaces, paths(proposal.deliverables), set, root);
    carried = found.carried;
    notes.push(...found.notes);
  }
  return { criteria: [...mine, ...carried], problems: own.problems, notes: [...own.notes, ...notes], replaces };
}

// What an agreement gives up of the earlier orders, in the words of those points.
export const givenUpWords = (replaces: readonly GivenUp[]): string =>
  `It gives up what earlier orders of its series were checked for: ${replaces.map((r) => `"${r.expected.trim().replace(/[.。]$/, '')}" (${r.reason.trim().replace(/[.。]$/, '')})`).join('; ')}.`;
