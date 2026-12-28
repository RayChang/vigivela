// An order that goes on from what a closed one left on its branch (`--from`). What that comes to is worked out once,
// before the order is drafted, and is on record as an event: the draft lists the files, and the first attempt begins with
// them in place, written by the service under the agreement as it writes the worker's own. So they are agreed, reviewed
// and committed like everything else the order makes. What git does is in ordertree.ts.
import type { WorkOrder } from '../core/contracts.ts';
import type { ExecutorRequest } from '../executor/adapter.ts';
import { covers } from '../project/checks-file.ts';
import type { Database } from '../store/database.ts';
import { getRevision, listEvents, type OrderEvent } from '../store/engine.ts';
import { latestCheckSet } from '../store/checks.ts';
import { listReviews } from '../store/execution.ts';
import type { OrderRow } from '../store/orders.ts';
import { hiddenPathsOf, workerReview } from './holdout.ts';

export const GOES_ON = 'goes_on';
export const TOOK_OVER = 'took_over';

export interface NotTaken {
  path: string;
  why: string;
}

// The payload of GOES_ON: what the closed order changed, on top of what this one starts from.
export interface GoesOn {
  from: string;
  files: string[];
  removed: string[];
  notTaken: NotTaken[];
}

// The payload of TOOK_OVER: what the service brought in for the first attempt.
export interface TookOver extends Omit<GoesOn, 'files'> {
  attemptId: string;
  files: { path: string; digest: string }[];
}

const lastOf = (db: Database, orderId: string, kind: string): OrderEvent | undefined => listEvents(db, orderId).findLast((e) => e.kind === kind);

// Both are written by the service and by nobody else.
export const goesOnFrom = (db: Database, orderId: string): GoesOn | null => (lastOf(db, orderId, GOES_ON)?.payload as GoesOn | undefined) ?? null;
export const tookOver = (db: Database, orderId: string): TookOver | null => (lastOf(db, orderId, TOOK_OVER)?.payload as TookOver | undefined) ?? null;

// The draft with every file that is taken over among its deliverables. What the draft says is not to be touched stays as
// it is on the main line, and is not taken over.
export function withTakenOver(draft: WorkOrder, goesOn: GoesOn | null): WorkOrder {
  if (goesOn === null) return draft;
  const named = (places: readonly string[], path: string): boolean => places.some((place) => covers(place, path));
  const listed = draft.deliverables.map((d) => d.path);
  const more = [...goesOn.files, ...goesOn.removed].filter((path) => !named(listed, path) && !named(draft.doNotTouch ?? [], path));
  if (more.length === 0) return draft;
  return { ...draft, deliverables: [...draft.deliverables, ...more.map((path) => ({ path, description: `${goesOn.removed.includes(path) ? 'Removed' : 'Changed'} by order ${goesOn.from}, which this one goes on from.` }))] };
}

// What an executor is told of it. What the last review of the closed order found is told until this order has one of its own.
export function goingOnFor(db: Database, order: OrderRow, from: OrderRow): Pick<ExecutorRequest, 'goesOn'> {
  const goesOn = goesOnFrom(db, order.orderId);
  if (goesOn === null) return {};
  const took = tookOver(db, order.orderId);
  const review = listReviews(db, order.orderId).length > 0 ? undefined : listReviews(db, from.orderId).at(-1);
  const criteria = review ? (getRevision(db, from.orderId, review.revision)?.workOrder.criteria ?? []) : [];
  const found = (review ? workerReview(review, criteria, hiddenPathsOf(latestCheckSet(db, order.projectId)).length > 0).criteria : [])
    .filter((c) => c.result !== 'pass')
    .map((c) => `${criteria.find((x) => x.id === c.criterionId)?.expected ?? c.criterionId} (${c.result}${c.evidence ? `: ${c.evidence.observed}` : ''})`);
  return {
    goesOn: {
      orderId: goesOn.from,
      closed: `${from.outcome ?? 'closed'}${closedBecause(db, from.orderId)}`,
      files: took ? took.files.map((f) => f.path) : goesOn.files,
      removed: (took ?? goesOn).removed,
      notTaken: (took ?? goesOn).notTaken,
      found,
    },
  };
}

function closedBecause(db: Database, orderId: string): string {
  const reason = listEvents(db, orderId).findLast((e) => e.toState === 'closed')?.reason;
  return reason ? `: ${reason}` : '';
}
