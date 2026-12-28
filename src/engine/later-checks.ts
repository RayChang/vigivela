// The checks the owner accepts after an order was agreed. A standing check is a criterion of every order that delivers
// where it applies, and the owner's acceptance is their word for it: an order whose work is not done yet takes it over,
// without a new revision and without being asked again. An approved agreement is not altered: what it took over stands
// beside it (insertAgreementPoint). A result that is made already stays as it was judged, and takes the check over when it is
// worked on again (every attempt asks here first).
import { existsSync } from 'node:fs';
import type { CheckSet, OrderAgreedBefore, RegisteredCheck } from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import { reachOf } from '../core/workspace.ts';
import { latestCheckSet } from '../store/checks.ts';
import type { Database } from '../store/database.ts';
import { getRevision, insertAgreementPoint, insertEvent } from '../store/engine.ts';
import { listOpenOrderIds, type OrderRow } from '../store/orders.ts';
import { filesOf } from './ordertree.ts';
import { commandCheckFrom, STANDING_PREFIX, standingChecks, stillAccepted } from './registered.ts';
import { nameOf } from './request-text.ts';
import { hasJoined } from './series.ts';
import { loadOrder } from './transitions.ts';

// The standing checks in force that apply to what an order delivers and are not in its agreement. None before it is approved: a draft is held to them by its approval.
function lacking(db: Database, row: OrderRow, set: CheckSet | undefined): RegisteredCheck[] {
  const revision = getRevision(db, row.orderId, row.revision);
  if (!set || revision?.status !== 'approved') return [];
  const { criteria, deliverables } = revision.workOrder;
  const paths = deliverables.map((d) => d.path);
  // The directory of an order is gone where a later one of its series holds the result: then the paths as they are written.
  const files = filesOf(db, row);
  const reach = existsSync(files) ? reachOf(files, paths) : paths;
  return standingChecks(set, deliverables, reach).filter((check) => !criteria.some((c) => c.check.kind === 'command' && c.check.name === check.name));
}

// The checks of an approved agreement that are accepted with another command now, or not at all: they are not run any more.
function outdatedIn(db: Database, row: OrderRow, set: CheckSet | undefined): string[] {
  const revision = getRevision(db, row.orderId, row.revision);
  if (revision?.status !== 'approved') return [];
  return [...new Set(revision.workOrder.criteria.flatMap(({ check }) => (check.kind === 'command' && !stillAccepted(check, set) ? [check.name] : [])))];
}

// Give an order the checks it lacks, and return their names. Call inside a transaction.
export function takeOverChecks(db: Database, row: OrderRow, now: string): string[] {
  const set = latestCheckSet(db, row.projectId);
  const checks = lacking(db, row, set);
  if (!set || checks.length === 0) return [];
  for (const check of checks) {
    const id = `${STANDING_PREFIX}${check.name}`;
    insertAgreementPoint(db, row.orderId, row.revision, id, { id, expected: check.expected, check: commandCheckFrom(check, set.digest, true) }, now);
  }
  const names = checks.map((c) => c.name);
  insertEvent(db, {
    orderId: row.orderId,
    revision: row.revision,
    stateVersion: row.stateVersion,
    fromState: row.state,
    toState: row.state,
    kind: 'checks_added',
    actor: set.acceptedBy,
    reason: `The owner accepted ${names.join(', ')} after the order was agreed, and it applies to what the order delivers.`,
    payload: { checks: names, registration: set.digest },
    createdAt: now,
  });
  return names;
}

// After an acceptance: every order of the project that was agreed before it and lacks one of the checks, or holds one that is
// not run any more. Call inside its transaction.
export function reachOrdersAgreedBefore(db: Database, projectId: ProjectId, now: string): OrderAgreedBefore[] {
  return listOpenOrderIds(db).flatMap((orderId) => {
    const row = loadOrder(db, orderId);
    if (row.projectId !== projectId) return [];
    const set = latestCheckSet(db, projectId);
    const checks = lacking(db, row, set).map((c) => c.name);
    const outdated = outdatedIn(db, row, set);
    if (checks.length === 0 && outdated.length === 0) return [];
    // What waits for its owner was reviewed already, or waits for their word on something else first.
    const held = row.state !== 'waiting_for_person' && !hasJoined(db, orderId);
    if (held) takeOverChecks(db, row, now);
    return [{ orderId: row.orderId as OrderId, goal: nameOf(getRevision(db, orderId, row.revision)?.workOrder, row.originalRequest), checks, held, ...(outdated.length > 0 ? { outdated } : {}) }];
  });
}
