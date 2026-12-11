// Closure and the delivery report. closeOrder() closes an order and writes its
// one report in the same transaction; the report is derived from the records
// (reviews, artifacts, events, usage) rather than from executor text.
import {
  SCHEMA_VERSION,
  type ArtifactRef,
  type ClosureOutcome,
  type DeliveryReport,
  type Intervention,
  type InterventionKind,
  type InterventionSummary,
  type OrderState,
  type Timing,
} from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import type { Database } from '../store/database.ts';
import { getRevision, listAttempts, listEvents, listRevisions, listUsage, type OrderEvent } from '../store/engine.ts';
import { endActiveClaim, insertReport, latestAuthorization, listArtifacts, listIntents, listReviews } from '../store/execution.ts';
import type { OrderRow } from '../store/orders.ts';
import { transition } from './transitions.ts';
import { summarizeUsage } from './usage.ts';

// Event kinds that are interventions, and how they count.
function interventionKind(event: OrderEvent): InterventionKind | null {
  switch (event.kind) {
    case 'clarification':
    // Returning a proposed change settles the scope under the revision in force.
    case 'change_rejected':
      return 'clarification';
    case 'approval':
      return 'approval';
    case 'correction':
      return 'correction';
    case 'claimed':
      return (event.payload as { rework?: boolean } | null)?.rework ? 'rework' : null;
    case 'cancelled':
      return 'cancellation';
    case 'retry':
      return 'retry';
    case 'failed':
      return 'failure';
    default:
      return null;
  }
}

export function interventionsFrom(events: readonly OrderEvent[]): InterventionSummary {
  const list: Intervention[] = [];
  for (const event of events) {
    const kind = interventionKind(event);
    if (kind) list.push({ kind, actor: event.actor, stateVersion: event.stateVersion, reason: event.reason, at: event.createdAt });
  }
  const count = (kind: InterventionKind): number => list.filter((i) => i.kind === kind).length;
  return {
    corrections: count('correction'),
    reworks: count('rework'),
    clarifications: count('clarification'),
    approvals: count('approval'),
    events: list,
  };
}

// Time spent in each kind of state, from the event log.
export function timingFrom(createdAt: string, events: readonly OrderEvent[], closedAt: string): Timing {
  const timing: Timing = { createdAt, closedAt, queueMs: 0, executionMs: 0, hostWaitMs: 0, humanWaitMs: 0, retries: 0 };
  const add = (state: OrderState, from: string, to: string): void => {
    const ms = Math.max(0, Date.parse(to) - Date.parse(from));
    if (state === 'queued') timing.queueMs += ms;
    else if (state === 'running' || state === 'review') timing.executionMs += ms;
    else if (state === 'waiting_for_executor' || state === 'waiting_for_retry') timing.hostWaitMs += ms;
    else if (state === 'waiting_for_person' || state === 'blocked') timing.humanWaitMs += ms;
  };
  let state: OrderState = 'received';
  let since = createdAt;
  for (const event of events) {
    add(state, since, event.createdAt);
    state = event.toState;
    since = event.createdAt;
    if (event.kind === 'retry') timing.retries += 1;
  }
  return timing;
}

// The latest version of each artifact path.
function latestArtifacts(db: Database, orderId: string, revision: number): ArtifactRef[] {
  const latest = new Map<string, ArtifactRef>();
  for (const a of listArtifacts(db, orderId).filter((x) => x.revision === revision)) {
    latest.set(a.path, { path: a.path, digest: a.digest, size: a.size });
  }
  return [...latest.values()];
}

function buildReport(db: Database, row: OrderRow, reason: string): DeliveryReport {
  const closedAt = row.closedAt ?? row.updatedAt;
  const outcome = row.outcome as ClosureOutcome;
  const reviews = listReviews(db, row.orderId, row.revision);
  const finalReview = reviews.at(-1) ?? null;
  const workOrder = getRevision(db, row.orderId, row.revision)?.workOrder ?? null;
  const attempts = listAttempts(db, row.orderId, row.revision);
  const grant = latestAuthorization(db, row.orderId, row.revision);
  const unresolved =
    outcome === 'succeeded'
      ? []
      : (workOrder?.criteria ?? [])
          .map((c) => c.id)
          .filter((id) => finalReview?.criteria.find((c) => c.criterionId === id)?.result !== 'pass');
  const exceptions: string[] = [];
  for (const intent of listIntents(db, row.orderId, ['intended', 'ambiguous'])) {
    exceptions.push(`Write of ${intent.path} (operation ${intent.operationKey}) is ${intent.status}${intent.resolution ? `: ${intent.resolution}` : ''}.`);
  }
  if (grant?.revokedAt) exceptions.push(`The grant for revision ${grant.revision} was revoked at ${grant.revokedAt}: ${grant.revokeReason ?? 'no reason given'}.`);
  const events = listEvents(db, row.orderId);
  return {
    schemaVersion: SCHEMA_VERSION,
    orderId: row.orderId as OrderId,
    projectId: row.projectId as ProjectId,
    revision: row.revision,
    outcome,
    reason,
    executor: grant?.executor ?? attempts.at(-1)?.executor ?? null,
    // A success delivers the versions that passed the final review; otherwise
    // list the latest published version of each path.
    artifacts: outcome === 'succeeded' && finalReview ? finalReview.artifacts : latestArtifacts(db, row.orderId, row.revision),
    firstDelivery: reviews[0] ?? null,
    finalReview,
    interventions: interventionsFrom(events),
    usage: summarizeUsage(listUsage(db, row.orderId)),
    timing: timingFrom(row.createdAt, events, closedAt),
    unresolvedCriteria: unresolved,
    exceptions,
    impactStudy: workOrder?.impactStudy ?? null,
    earlierRevisions: listRevisions(db, row.orderId)
      .filter((r) => r.revision < row.revision && r.status !== 'draft')
      .map((r) => ({ revision: r.revision, status: r.status as 'approved' | 'superseded', approvedAt: r.approvedAt, reviews: listReviews(db, row.orderId, r.revision) })),
    baseline: workOrder?.baseline ?? null,
    closedAt,
  };
}

export interface CloseInput {
  orderId: string;
  expectedVersion: number;
  from: readonly OrderState[];
  outcome: ClosureOutcome;
  kind: string;
  actor: string;
  reason: string;
  payload?: unknown;
}

// Close the order and write its report. Cancellation and failure revoke an
// outstanding claim, so an obsolete worker can no longer write. Call inside
// transaction(); the reports primary key refuses a second report.
export function closeOrder(db: Database, input: CloseInput, now: string): OrderRow {
  endActiveClaim(db, input.orderId, input.outcome === 'succeeded' ? 'completed' : 'revoked', now);
  const row = transition(
    db,
    {
      orderId: input.orderId,
      expectedVersion: input.expectedVersion,
      from: input.from,
      to: 'closed',
      kind: input.kind,
      actor: input.actor,
      reason: input.reason,
      payload: input.payload,
      outcome: input.outcome,
      step: null,
    },
    now,
  );
  insertReport(db, buildReport(db, row, input.reason));
  return row;
}
