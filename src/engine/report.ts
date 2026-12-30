// Closure and the delivery report. closeOrder() closes an order and writes its
// one report in the same transaction; the report is derived from the records
// (reviews, artifacts, events, usage) rather than from executor text.
import {
  SCHEMA_VERSION,
  type ArtifactRef,
  type AutonomyReport,
  BLOCK_KINDS,
  type BlockKind,
  type ClosureCode,
  type ClosureOutcome,
  type DeliveryReport,
  type Intervention,
  type InterventionKind,
  type InterventionSummary,
  type JournalCaller,
  type ModelNotToBeHad,
  type OrderState,
  type ReferredDecision,
  type ReportedDelivery,
  type Review,
  type SystemDecision,
  type Timing,
  type UnconfirmedPoint,
  type VerifiedBy,
  type WorkOrder,
} from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import { lastTry, latestCheckSet } from '../store/checks.ts';
import type { Database } from '../store/database.ts';
import { blockRecord, listBlocks } from '../store/blocks.ts';
import { getRevision, listAttempts, listEvents, listOrderAttempts, listResolverAnswers, listRevisions, listUsage, type OrderEvent } from '../store/engine.ts';
import { withSeries } from '../store/series.ts';
import { endActiveClaim, insertReport, latestAuthorization, listArtifacts, listIntents, listReviews } from '../store/execution.ts';
import type { OrderRow } from '../store/orders.ts';
import { endBlocks } from './blocks.ts';
import { REVIEWER } from './checks.ts';
import { acceptedWords, bySecondLook } from './judging.ts';
import { limitWaitOf, otherModelsEnded } from './limit-wait.ts';
import { testsOfResult } from './tests-here.ts';
import { transition } from './transitions.ts';
import { summarizeUsage } from './usage.ts';
import { largeWork, withWorkedBy } from './worked.ts';
import { listSystemDecisions, type SystemDecisionRow } from '../store/policy.ts';
import { orderRequestOf, orderTreeOf, requestView } from '../store/deliveries.ts';
import { latestExecutorChoice } from '../store/executors.ts';
import { callerOf } from '../store/journal.ts';

// Event kinds that are interventions, and how they count.
function interventionKind(event: OrderEvent): InterventionKind | null {
  switch (event.kind) {
    // The resolver's answer in `auto` is written as a clarification with the role as actor: only a person's counts.
    case 'clarification':
      return event.actor.startsWith('person:') ? 'clarification' : null;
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

// `callerOf` gives the caller of an act's entry in the journal: each intervention names the act that wrote its event,
// with that caller.
export function interventionsFrom(events: readonly OrderEvent[], callerOf: (actId: string) => JournalCaller | null = () => null): InterventionSummary {
  const list: Intervention[] = [];
  for (const event of events) {
    const kind = interventionKind(event);
    const act = event.actId ?? null;
    if (kind) list.push({ kind, actor: event.actor, stateVersion: event.stateVersion, reason: event.reason, at: event.createdAt, act, caller: act === null ? null : callerOf(act) });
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

// The event of an order of a series whose result passed and waits for the others (series.ts).
export const JOINED = 'joined';
// The owner had a series go on that had stopped, at the order the stop was told at (toldAt). `why` is of the stop.
export const GONE_ON = 'series_go_on';

// Time spent in each kind of state, from the event log. A result that waits for the other orders of its series does not
// wait for a person, unless they had asked for a look at it.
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
  let joined = false;
  for (const event of events) {
    const looked = event.kind === GONE_ON && (event.payload as { why?: unknown } | null)?.why === 'look';
    if (!joined || looked) add(state, since, event.createdAt);
    joined = event.kind === JOINED || (joined && event.kind === GONE_ON);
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

// What the service decided by itself and what it concluded beside a person: a
// call it retried (from the event log), and every conclusion of mode `auto`
// whose verdict is `allow` or `deny` (a conclusion the system acted on is a
// decision it took, whatever the verdict). `referred` holds the rest: `escalate`
// in `auto`, and everything in `shadow`. A retry is counted once, from its
// event: the rows the `resume` gate writes in `auto` (at the first try of a row
// and at its bound, src/engine/engine.ts waitOnExecutor) are left out of both.
export function autonomyDecisions(events: readonly OrderEvent[], allConcluded: readonly SystemDecisionRow[]): { decisions: SystemDecision[]; referred: ReferredDecision[] } {
  const concluded = allConcluded.filter((d) => !(d.gate === 'resume' && d.mode === 'auto'));
  const tookByItself = (d: SystemDecisionRow): boolean => d.mode === 'auto' && (d.verdict === 'allow' || d.verdict === 'deny');
  // Tries at the limit of a subscription follow each other for days: a row of them is one decision.
  const rows = new Map<string, { count: number; lastAt: string }>();
  const retries = events.filter((e) => {
    const limit = e.kind === 'resumed' ? limitWaitOf(e) : null;
    if (limit === null) return e.kind === 'resumed';
    const row = rows.get(limit.first);
    rows.set(limit.first, { count: (row?.count ?? 0) + 1, lastAt: e.createdAt });
    return row === undefined;
  });
  const triesOf = (e: OrderEvent): { tries?: { count: number; lastAt: string } } => {
    const tries = rows.get(limitWaitOf(e)?.first ?? '');
    return tries ? { tries } : {};
  };
  const decisions: SystemDecision[] = [
    ...retries.map((e) => ({
        gate: 'resume' as const,
        mode: 'auto' as const,
        decider: 'rule',
        verdict: 'allow' as const,
        reason: e.reason ?? '',
        at: e.createdAt,
        policyDigest: (e.payload as { policyDigest?: string | null } | null)?.policyDigest ?? null,
        ruleId: null,
        ...triesOf(e),
      })),
    ...concluded.filter(tookByItself).map((d) => ({
      gate: d.gate,
      mode: 'auto' as const,
      decider: d.decider,
      verdict: d.verdict === 'deny' ? ('deny' as const) : ('allow' as const),
      reason: d.reason,
      at: d.decidedAt,
      policyDigest: d.policyDigest,
      ruleId: d.ruleId,
    })),
  ].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
  const referred: ReferredDecision[] = concluded
    .filter((d) => !tookByItself(d))
    .map((d) => ({
      gate: d.gate,
      mode: d.mode,
      decider: d.decider,
      verdict: d.verdict,
      reason: d.reason,
      at: d.decidedAt,
      policyDigest: d.policyDigest,
      ruleId: d.ruleId,
      person: d.personCommand && d.personActor && d.personAt ? { command: d.personCommand, actor: d.personActor, at: d.personAt } : null,
      agreed: d.agreed,
    }));
  return { decisions, referred };
}

// How the order went with regard to people, from the records: its blocks,
// what the service decided by itself, what stayed out of the project, and
// what the verdict on each criterion rests on.
function autonomyFrom(db: Database, row: OrderRow, workOrder: WorkOrder | null, finalReview: Review | null, events: readonly OrderEvent[]): AutonomyReport {
  const attempts = listOrderAttempts(db, row.orderId, 'execute');
  const { decisions, referred } = autonomyDecisions(events, listSystemDecisions(db, row.orderId));
  const resolverAnswers = listResolverAnswers(db, row.orderId);
  const checksNotGiven = attempts.flatMap((a) => (a.checksNotGiven === null ? [] : [{ revision: a.revision, attempt: a.number, why: a.checksNotGiven }]));
  return {
    blocks: listBlocks(db, row.orderId).map(blockRecord),
    decisions,
    referred,
    leftOut: attempts.filter((a) => (a.import?.leftOut.length ?? 0) > 0).map((a) => ({ revision: a.revision, attempt: a.number, changes: a.import?.leftOut ?? [] })),
    refused: attempts.filter((a) => (a.refusals?.writes.length ?? 0) > 0).map((a) => ({ revision: a.revision, attempt: a.number, writes: a.refusals?.writes ?? [] })),
    ...(checksNotGiven.length > 0 ? { checksNotGiven } : {}),
    assumptions: resolverAnswers.filter((a) => a.mode === 'auto' && a.assumed).map((a) => `Asked: ${a.question} Assumed: ${a.answer}`),
    resolverAnswers,
    verification: (workOrder?.criteria ?? []).map((criterion) => {
      const reviewed = finalReview?.criteria.find((c) => c.criterionId === criterion.id);
      const result = reviewed?.result ?? null;
      let by: VerifiedBy = 'none';
      if (reviewed && (result === 'pass' || result === 'fail')) {
        if (reviewed.reviewer.startsWith('evaluator:')) by = 'evaluator';
        else if (criterion.check.kind === 'tool') by = 'tool';
        else if (criterion.check.kind === 'command') by = 'command';
        else if (reviewed.reviewer.startsWith('person:')) by = 'person';
      }
      const how = by === 'evaluator' && result === 'pass' ? reviewed?.evidence?.args.how : undefined;
      return { criterionId: criterion.id, by, result, ...(how === 'ran' || how === 'read' ? { how } : {}), ...(criterion.check.kind === 'command' && criterion.check.doesNotCover !== undefined ? { doesNotCover: criterion.check.doesNotCover } : {}) };
    }),
  };
}

function unconfirmedOf(review: Review, workOrder: WorkOrder | null): UnconfirmedPoint[] {
  return review.criteria
    .filter((c) => c.result !== 'pass')
    .map((c) => {
      const agreed = workOrder?.criteria.find((x) => x.id === c.criterionId);
      return {
        criterionId: c.criterionId,
        expected: agreed?.expected ?? '',
        howToTry: agreed?.check.kind === 'human' ? agreed.check.instructions : null,
        seen: c.evidence?.observed ?? null,
        doubted: bySecondLook(c),
      };
    });
}

function deliveryFrom(db: Database, orderId: string): ReportedDelivery | null {
  const tree = orderTreeOf(db, orderId);
  if (!tree) return null;
  const row = orderRequestOf(db, orderId);
  const request = row ? requestView(row) : null;
  return {
    branch: tree.branch,
    mainLine: tree.mainLine,
    commit: tree.delivered,
    takenIn: tree.takenIn,
    merged: tree.merged,
    ignored: tree.ignored,
    ...(request ? { request: { remote: request.remote, sent: request.sent, added: request.added, address: request.address, opens: request.opens, seen: request.seen } } : {}),
  };
}

// A result is not offered as one that passed while tests of the project are known not to run here, without saying so.
// Said behind the words for its passing; empty where there is nothing to say.
export function untestedWords(db: Database, order: Pick<OrderRow, 'orderId' | 'projectId' | 'revision'>, review: Review | null = listReviews(db, order.orderId, order.revision).at(-1) ?? null): string {
  const { tests } = testsFrom(db, order, review);
  if (tests === undefined || tests.notRun.length === 0) return '';
  return tests.ran.length === 0 ? " (none of the project's own tests and checks was run on it)" : ` (not run on it: ${tests.notRun.map((t) => t.name).join(', ')})`;
}

// How the accepted result of an order is spoken of, from its newest review.
export function resultWords(db: Database, order: Pick<OrderRow, 'orderId' | 'projectId' | 'revision'>): ReturnType<typeof acceptedWords> {
  const { passes, passed } = acceptedWords(listReviews(db, order.orderId, order.revision).at(-1), getRevision(db, order.orderId, order.revision)?.workOrder.criteria ?? []);
  const untested = untestedWords(db, order);
  return { passes: passes + untested, passed: passed + untested };
}

// The report as it would be if the order closed as succeeded now: what the text of its request is drawn from.
export const reportDraft = (db: Database, row: OrderRow): DeliveryReport => buildReport(db, { ...row, outcome: 'succeeded' }, '', null);

// What the project's own checks leave open of a result that succeeded.
function testsFrom(db: Database, row: Pick<OrderRow, 'projectId'>, review: Review | null): Pick<DeliveryReport, 'tests'> {
  const accepted = (latestCheckSet(db, row.projectId)?.checks ?? []).map((check) => check.name);
  const tests = testsOfResult(review, lastTry(db, row.projectId), accepted);
  return tests === null ? {} : { tests };
}

// The models in the place of the usual one that were not to be had, as the order's events say them. A lighter one whose try
// came to nothing is told with those who worked.
export function notToBeHad(events: readonly Pick<OrderEvent, 'kind' | 'payload'>[]): Pick<DeliveryReport, 'modelsNotToBeHad'> {
  const met = otherModelsEnded(events).flatMap(({ use, model, reason, callId }): ModelNotToBeHad[] => (model !== null && callId !== null ? [{ use, model, reason }] : []));
  return met.length > 0 ? { modelsNotToBeHad: met } : {};
}

// Who the project's choice lets do the large work of an order that is closed.
function largeChoice(db: Database, projectId: OrderRow['projectId']): Parameters<typeof largeWork>[3] {
  const row = latestExecutorChoice(db, projectId);
  const settings = row?.settings ?? null;
  return {
    allowed: row && settings === null ? null : settings?.strongerWork === true,
    choice: row && settings ? { executor: row.executor, model: settings.model, planningModel: settings.planningModel ?? null, chosenAt: row.chosenAt } : null,
    closed: true,
  };
}

function buildReport(db: Database, row: OrderRow, reason: string, closure: DeliveryReport['closure']): DeliveryReport {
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
    interventions: interventionsFrom(events, (actId) => callerOf(db, actId)),
    usage: summarizeUsage(listUsage(db, row.orderId)),
    timing: timingFrom(row.createdAt, events, closedAt),
    unresolvedCriteria: unresolved,
    exceptions,
    impactStudy: workOrder?.impactStudy ?? null,
    earlierRevisions: listRevisions(db, row.orderId)
      .filter((r) => r.revision < row.revision && r.status !== 'draft')
      .map((r) => ({ revision: r.revision, status: r.status as 'approved' | 'superseded', approvedAt: r.approvedAt, reviews: listReviews(db, row.orderId, r.revision) })),
    baseline: workOrder?.baseline ?? null,
    closure,
    delivery: deliveryFrom(db, row.orderId),
    ...(outcome === 'succeeded' && finalReview?.looks ? { unconfirmed: unconfirmedOf(finalReview, workOrder) } : {}),
    ...(outcome === 'succeeded' ? testsFrom(db, row, finalReview) : {}),
    ...notToBeHad(events),
    ...(workOrder?.workKind ? { workKind: workOrder.workKind } : {}),
    ...withWorkedBy(db, row.orderId),
    ...largeWork(db, row.orderId, workOrder?.workKind, largeChoice(db, row.projectId)),
    autonomy: autonomyFrom(db, row, workOrder, finalReview, events),
    ...withSeries(db, row.orderId),
    closedAt,
  };
}

// How an order closed, from who closed it and the outcome: one place, so no
// caller works a code out itself. `heldBy` is kept once per kind, in the order
// of BLOCK_KINDS. A pair that is not one of the four ways to close is a fault, unless the caller names the way (`code`).
export function closureOf(input: { actor: string; outcome: ClosureOutcome; heldBy: readonly BlockKind[]; code?: ClosureCode | undefined }): { code: ClosureCode; heldBy: BlockKind[] } {
  const heldBy = BLOCK_KINDS.filter((kind) => input.heldBy.includes(kind));
  if (input.code !== undefined) return { code: input.code, heldBy };
  if (input.actor === REVIEWER && input.outcome === 'succeeded') return { code: 'accepted', heldBy };
  if (input.actor.startsWith('person:')) {
    if (input.outcome === 'succeeded') return { code: 'approved', heldBy };
    if (input.outcome === 'cancelled') return { code: 'cancelled', heldBy };
    if (input.outcome === 'failed') return { code: 'failed', heldBy };
  }
  throw new Error(`No closure code for actor "${input.actor}" closing an order as ${input.outcome}.`);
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
  // Given where who closed it and the outcome do not say how: the owner took in a result that was accepted before.
  code?: ClosureCode;
}

// Close the order and write its report. Cancellation and failure revoke an
// outstanding claim, so an obsolete worker can no longer write. Call inside
// transaction(); the reports primary key refuses a second report.
export function closeOrder(db: Database, input: CloseInput, now: string): OrderRow {
  // What held the order: its blocks still open, and those the closing step ended a moment ago. This rests on the
  // closing step passing one `now` to the block ends it makes and to closeOrder (the review: engine.ts, its one
  // `now`; handleDecision in service/decisions.ts), so equality with `now` finds exactly those.
  const heldBy = listBlocks(db, input.orderId)
    .filter((b) => b.endedAt === null || b.endedAt === now)
    .map((b) => b.kind);
  endActiveClaim(db, input.orderId, input.outcome === 'succeeded' ? 'completed' : 'revoked', now);
  // No block outlives its order. One that is still open ends with the order:
  // by the person who closed it, or recovered when the review accepted the work.
  const person = input.actor.startsWith('person:');
  endBlocks(
    db,
    input.orderId,
    () => true,
    {
      ending: person ? 'person' : 'recovered',
      by: input.actor,
      command: person ? (input.outcome === 'cancelled' ? 'cancel' : input.outcome === 'failed' ? 'fail' : 'approve') : null,
      what: `The order was closed as ${input.outcome}.`,
    },
    now,
  );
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
  const closure = closureOf({ actor: input.actor, outcome: input.outcome, heldBy, code: input.code });
  insertReport(db, buildReport(db, row, input.reason, closure));
  return row;
}
