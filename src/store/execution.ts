// Storage for execution: authorizations, claims, operation intents, artifacts,
// reviews, closure reports and later observations. Callers group writes that
// must land together in one transaction.
import {
  USAGE_PHASES,
  type ArtifactRef,
  type Authorization,
  type Budget,
  type CheckEvidence,
  type CriterionOutcome,
  type CriterionReview,
  type DeliveryReport,
  type LeftOutChange,
  type ChangedScript,
  type ReviewLook,
  type Observation,
  type ObservationKind,
  type Review,
  type UsageSummary,
} from '../core/contracts.ts';
import type { OrderId } from '../core/ids.ts';
import type { Database } from './database.ts';

// --- Authorizations -------------------------------------------------------------

interface RawAuthorization {
  authorization_id: string;
  revision: number;
  actor: string;
  policy: string;
  executor: string;
  capabilities: string;
  limits: string;
  granted_at: string;
  revoked_at: string | null;
  revoke_reason: string | null;
  policy_digest: string | null;
  rule_id: string | null;
}

function toAuthorization(r: RawAuthorization): Authorization {
  return {
    authorizationId: r.authorization_id,
    revision: r.revision,
    actor: r.actor,
    policy: r.policy === 'standing_policy' ? 'standing_policy' : 'explicit_approval',
    policyDigest: r.policy_digest,
    ruleId: r.rule_id,
    executor: r.executor,
    grantedCapabilities: JSON.parse(r.capabilities) as string[],
    limits: JSON.parse(r.limits) as Budget,
    grantedAt: r.granted_at,
    revokedAt: r.revoked_at,
    revokeReason: r.revoke_reason,
  };
}

export function insertAuthorization(db: Database, orderId: string, a: Authorization): void {
  db.query(
    `INSERT INTO authorizations (authorization_id, order_id, revision, actor, policy, executor, capabilities, limits, granted_at, policy_digest, rule_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(a.authorizationId, orderId, a.revision, a.actor, a.policy, a.executor, JSON.stringify(a.grantedCapabilities), JSON.stringify(a.limits), a.grantedAt, a.policyDigest, a.ruleId);
}

// The grant in force for a revision: the latest one that was not revoked.
export function activeAuthorization(db: Database, orderId: string, revision: number): Authorization | undefined {
  const row = db
    .query<RawAuthorization, [string, number]>(
      `SELECT * FROM authorizations WHERE order_id = ? AND revision = ? AND revoked_at IS NULL
       ORDER BY granted_at DESC, rowid DESC LIMIT 1`,
    )
    .get(orderId, revision);
  return row ? toAuthorization(row) : undefined;
}

export function latestAuthorization(db: Database, orderId: string, revision: number): Authorization | undefined {
  const row = db
    .query<RawAuthorization, [string, number]>(
      'SELECT * FROM authorizations WHERE order_id = ? AND revision = ? ORDER BY granted_at DESC, rowid DESC LIMIT 1',
    )
    .get(orderId, revision);
  return row ? toAuthorization(row) : undefined;
}

export function revokeAuthorization(db: Database, authorizationId: string, reason: string, now: string): void {
  db.query('UPDATE authorizations SET revoked_at = ?, revoke_reason = ? WHERE authorization_id = ? AND revoked_at IS NULL').run(
    now,
    reason,
    authorizationId,
  );
}

// --- Claims ---------------------------------------------------------------------

export type ClaimStatus = 'active' | 'completed' | 'released' | 'revoked';

export interface ClaimRow {
  claimId: string;
  orderId: string;
  revision: number;
  step: string;
  fence: number;
  worker: string;
  authorizationId: string;
  status: ClaimStatus;
  createdAt: string;
  endedAt: string | null;
}

interface RawClaim {
  claim_id: string;
  order_id: string;
  revision: number;
  step: string;
  fence: number;
  worker: string;
  authorization_id: string;
  status: string;
  created_at: string;
  ended_at: string | null;
}

function toClaim(r: RawClaim): ClaimRow {
  return {
    claimId: r.claim_id,
    orderId: r.order_id,
    revision: r.revision,
    step: r.step,
    fence: r.fence,
    worker: r.worker,
    authorizationId: r.authorization_id,
    status: r.status as ClaimStatus,
    createdAt: r.created_at,
    endedAt: r.ended_at,
  };
}

export function nextFence(db: Database, orderId: string): number {
  const row = db.query<{ fence: number | null }, [string]>('SELECT max(fence) AS fence FROM claims WHERE order_id = ?').get(orderId);
  return (row?.fence ?? 0) + 1;
}

export function insertClaim(db: Database, c: Omit<ClaimRow, 'status' | 'endedAt'>): void {
  db.query(
    `INSERT INTO claims (claim_id, order_id, revision, step, fence, worker, authorization_id, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
  ).run(c.claimId, c.orderId, c.revision, c.step, c.fence, c.worker, c.authorizationId, c.createdAt);
}

export function getClaim(db: Database, claimId: string): ClaimRow | undefined {
  const row = db.query<RawClaim, [string]>('SELECT * FROM claims WHERE claim_id = ?').get(claimId);
  return row ? toClaim(row) : undefined;
}

export function activeClaim(db: Database, orderId: string): ClaimRow | undefined {
  const row = db.query<RawClaim, [string]>("SELECT * FROM claims WHERE order_id = ? AND status = 'active'").get(orderId);
  return row ? toClaim(row) : undefined;
}

// End the order's active claim, if any. Returns the claim that was ended.
export function endActiveClaim(db: Database, orderId: string, status: Exclude<ClaimStatus, 'active'>, now: string): ClaimRow | undefined {
  const claim = activeClaim(db, orderId);
  if (!claim) return undefined;
  db.query("UPDATE claims SET status = ?, ended_at = ? WHERE claim_id = ? AND status = 'active'").run(status, now, claim.claimId);
  return claim;
}

// --- Operation intents and artifacts --------------------------------------------

export type IntentStatus = 'intended' | 'completed' | 'ambiguous' | 'absent';

export interface IntentRow {
  operationKey: string;
  orderId: string;
  revision: number;
  attemptId: string;
  claimId: string;
  path: string;
  expectedDigest: string;
  size: number;
  status: IntentStatus;
  createdAt: string;
  resolvedAt: string | null;
  resolution: string | null;
}

interface RawIntent {
  operation_key: string;
  order_id: string;
  revision: number;
  attempt_id: string;
  claim_id: string;
  path: string;
  expected_digest: string;
  size: number;
  status: string;
  created_at: string;
  resolved_at: string | null;
  resolution: string | null;
}

function toIntent(r: RawIntent): IntentRow {
  return {
    operationKey: r.operation_key,
    orderId: r.order_id,
    revision: r.revision,
    attemptId: r.attempt_id,
    claimId: r.claim_id,
    path: r.path,
    expectedDigest: r.expected_digest,
    size: r.size,
    status: r.status as IntentStatus,
    createdAt: r.created_at,
    resolvedAt: r.resolved_at,
    resolution: r.resolution,
  };
}

export function getIntent(db: Database, operationKey: string): IntentRow | undefined {
  const row = db.query<RawIntent, [string]>('SELECT * FROM operation_intents WHERE operation_key = ?').get(operationKey);
  return row ? toIntent(row) : undefined;
}

// Record (or re-record, for a retry of the same logical write) the intent to
// write path with the given bytes.
export function upsertIntent(db: Database, i: Omit<IntentRow, 'status' | 'resolvedAt' | 'resolution'>): void {
  db.query(
    `INSERT INTO operation_intents (operation_key, order_id, revision, attempt_id, claim_id, kind, path, expected_digest, size, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'publish_artifact', ?, ?, ?, 'intended', ?)
     ON CONFLICT (operation_key) DO UPDATE SET claim_id = excluded.claim_id, expected_digest = excluded.expected_digest,
       size = excluded.size, status = 'intended', resolved_at = NULL, resolution = NULL
     WHERE operation_intents.status <> 'completed'`,
  ).run(i.operationKey, i.orderId, i.revision, i.attemptId, i.claimId, i.path, i.expectedDigest, i.size, i.createdAt);
}

export function resolveIntent(db: Database, operationKey: string, status: Exclude<IntentStatus, 'intended'>, resolution: string, now: string): void {
  db.query('UPDATE operation_intents SET status = ?, resolution = ?, resolved_at = ? WHERE operation_key = ?').run(
    status,
    resolution,
    now,
    operationKey,
  );
}

export function listIntents(db: Database, orderId: string, statuses?: IntentStatus[]): IntentRow[] {
  const rows = db.query<RawIntent, [string]>('SELECT * FROM operation_intents WHERE order_id = ? ORDER BY created_at, rowid').all(orderId);
  return rows.map(toIntent).filter((i) => !statuses || statuses.includes(i.status));
}

export interface ArtifactRow extends ArtifactRef {
  artifactId: string;
  orderId: string;
  revision: number;
  attemptId: string;
  operationKey: string;
  createdAt: string;
}

export function insertArtifact(db: Database, a: ArtifactRow): void {
  db.query(
    `INSERT INTO artifacts (artifact_id, order_id, revision, attempt_id, operation_key, path, digest, size, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(a.artifactId, a.orderId, a.revision, a.attemptId, a.operationKey, a.path, a.digest, a.size, a.createdAt);
}

export function listArtifacts(db: Database, orderId: string, attemptId?: string): ArtifactRow[] {
  const rows = db
    .query<
      { artifact_id: string; order_id: string; revision: number; attempt_id: string; operation_key: string; path: string; digest: string; size: number; created_at: string },
      [string]
    >('SELECT * FROM artifacts WHERE order_id = ? ORDER BY created_at, rowid')
    .all(orderId);
  return rows
    .filter((r) => !attemptId || r.attempt_id === attemptId)
    .map((r) => ({
      artifactId: r.artifact_id,
      orderId: r.order_id,
      revision: r.revision,
      attemptId: r.attempt_id,
      operationKey: r.operation_key,
      path: r.path,
      digest: r.digest,
      size: r.size,
      createdAt: r.created_at,
    }));
}

// --- Reviews --------------------------------------------------------------------

export function insertReview(db: Database, orderId: string, attemptId: string, review: Review): void {
  db.query(
    `INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at, looks, changed_scripts)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(review.reviewId, orderId, review.revision, attemptId, review.attempt, JSON.stringify(review.artifacts), review.createdAt, review.looks ? JSON.stringify(review.looks) : null, review.changedScripts ? JSON.stringify(review.changedScripts) : null);
  for (const c of review.criteria) {
    db.query(
      `INSERT INTO criterion_results (review_id, criterion_id, result, tested_version, evidence, reviewer, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(review.reviewId, c.criterionId, c.result, c.testedVersion, c.evidence ? JSON.stringify(c.evidence) : null, c.reviewer, review.createdAt);
  }
}

// Record a person's judgment of a criterion that was pending on a review,
// bound to the artifact versions they were shown (testedVersion). Returns the
// pending result the judgment replaced, as the review left it, for the
// decision's event to keep; null where the criterion was not pending.
export interface ReplacedResult {
  criterionId: string;
  result: 'pending';
  testedVersion: string | null;
  evidence: CheckEvidence | null;
  reviewer: string;
  decidedAt: string;
}

export function judgeCriterion(
  db: Database,
  reviewId: string,
  criterionId: string,
  result: Extract<CriterionOutcome, 'pass' | 'fail'>,
  testedVersion: string,
  reviewer: string,
  now: string,
): ReplacedResult | null {
  const pending = db
    .query<{ tested_version: string | null; evidence: string | null; reviewer: string; decided_at: string }, [string, string]>(
      "SELECT tested_version, evidence, reviewer, decided_at FROM criterion_results WHERE review_id = ? AND criterion_id = ? AND result = 'pending'",
    )
    .get(reviewId, criterionId);
  if (!pending) return null;
  db.query(
    `UPDATE criterion_results SET result = ?, tested_version = ?, reviewer = ?, decided_at = ?
     WHERE review_id = ? AND criterion_id = ? AND result = 'pending'`,
  ).run(result, testedVersion, reviewer, now, reviewId, criterionId);
  return {
    criterionId,
    result: 'pending',
    testedVersion: pending.tested_version,
    // Written by the service from a validated review.
    evidence: pending.evidence ? (JSON.parse(pending.evidence) as CheckEvidence) : null,
    reviewer: pending.reviewer,
    decidedAt: pending.decided_at,
  };
}

export function listReviews(db: Database, orderId: string, revision?: number): Review[] {
  const reviews = db
    .query<{ review_id: string; revision: number; sequence: number; artifacts: string; created_at: string; looks: string | null; changed_scripts: string | null; candidate: number; import: string | null }, [string]>(
      `SELECT r.review_id, r.revision, r.sequence, r.artifacts, r.created_at, r.looks, r.changed_scripts, a.number AS candidate, a.import AS import
       FROM reviews r JOIN attempts a ON a.attempt_id = r.attempt_id WHERE r.order_id = ? ORDER BY r.revision, r.sequence`,
    )
    .all(orderId)
    .filter((r) => revision === undefined || r.revision === revision);
  return reviews.map((r) => {
    const criteria: CriterionReview[] = db
      .query<{ criterion_id: string; result: string; tested_version: string | null; evidence: string | null; reviewer: string }, [string]>(
        'SELECT criterion_id, result, tested_version, evidence, reviewer FROM criterion_results WHERE review_id = ? ORDER BY rowid',
      )
      .all(r.review_id)
      .map((c) => ({
        criterionId: c.criterion_id,
        result: c.result as CriterionOutcome,
        testedVersion: c.tested_version,
        evidence: c.evidence ? (JSON.parse(c.evidence) as CheckEvidence) : null,
        reviewer: c.reviewer,
      }));
    return {
      reviewId: r.review_id,
      revision: r.revision,
      attempt: r.sequence,
      candidate: r.candidate,
      artifacts: JSON.parse(r.artifacts) as ArtifactRef[],
      criteria,
      passed: criteria.filter((c) => c.result === 'pass').length,
      total: criteria.length,
      createdAt: r.created_at,
      leftOut: r.import ? (JSON.parse(r.import) as { leftOut: LeftOutChange[] }).leftOut : [],
      removed: r.import ? (JSON.parse(r.import) as { removed: string[] }).removed : [],
      ...(r.looks ? { looks: JSON.parse(r.looks) as ReviewLook[] } : {}),
      ...(r.changed_scripts ? { changedScripts: JSON.parse(r.changed_scripts) as ChangedScript[] } : {}),
    };
  });
}

// --- Reports and observations ---------------------------------------------------

// The primary key on order_id refuses a second closure report.
export function insertReport(db: Database, report: DeliveryReport): void {
  db.query('INSERT INTO reports (order_id, revision, outcome, report, created_at) VALUES (?, ?, ?, ?, ?)').run(
    report.orderId,
    report.revision,
    report.outcome,
    JSON.stringify(report),
    report.closedAt,
  );
}

// A review inside a report stored before reviews named their candidate.
function withCandidate(review: Review): Review {
  return { ...review, candidate: review.candidate ?? null };
}

// The usage by phase of a stored report, with an empty entry for a phase the
// report was stored without.
function withEveryPhase(byPhase: Partial<UsageSummary['byPhase']>): UsageSummary['byPhase'] {
  return Object.fromEntries(USAGE_PHASES.map((phase) => [phase, byPhase[phase] ?? { calls: 0, measuredCalls: 0, knownTokens: 0 }])) as UsageSummary['byPhase'];
}

export function getReport(db: Database, orderId: string): DeliveryReport | undefined {
  const row = db.query<{ report: string }, [string]>('SELECT report FROM reports WHERE order_id = ?').get(orderId);
  if (!row) return undefined;
  // A report stored before baselines existed has no such field.
  // The same for the autonomy part, on a report stored before blocks were recorded, and for the closure.
  const stored = {
    baseline: null,
    autonomy: null,
    closure: null,
    ...(JSON.parse(row.report) as Omit<DeliveryReport, 'baseline' | 'autonomy' | 'closure'> & {
      baseline?: DeliveryReport['baseline'];
      autonomy?: DeliveryReport['autonomy'];
      closure?: DeliveryReport['closure'];
    }),
  };
  return {
    ...stored,
    // A decision stored before the verdict was recorded was an allow.
    autonomy: stored.autonomy
      ? {
          ...stored.autonomy,
          decisions: stored.autonomy.decisions.map((d) => ({ ...d, verdict: d.verdict ?? 'allow' })),
          // A report stored before the clarify gate has neither list.
          assumptions: stored.autonomy.assumptions ?? [],
          resolverAnswers: stored.autonomy.resolverAnswers ?? [],
        }
      : null,
    // A report stored before the judging roles existed lacks their usage phases; one stored before models were recorded has none.
    usage: { ...stored.usage, byPhase: withEveryPhase(stored.usage.byPhase), models: stored.usage.models ?? null },
    firstDelivery: stored.firstDelivery ? withCandidate(stored.firstDelivery) : null,
    finalReview: stored.finalReview ? withCandidate(stored.finalReview) : null,
    earlierRevisions: stored.earlierRevisions.map((r) => ({ ...r, reviews: r.reviews.map(withCandidate) })),
  };
}

export function insertObservation(db: Database, o: Observation): void {
  db.query(
    `INSERT INTO observations (observation_id, order_id, kind, review_id, criterion_id, value, note, actor, observed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(o.observationId, o.orderId, o.kind, o.reviewId, o.criterionId, o.value, o.note, o.actor, o.observedAt);
}

export function listObservations(db: Database, orderId: string): Observation[] {
  return db
    .query<
      { observation_id: string; order_id: string; kind: string; review_id: string | null; criterion_id: string | null; value: string | null; note: string; actor: string; observed_at: string },
      [string]
    >('SELECT * FROM observations WHERE order_id = ? ORDER BY observed_at, rowid')
    .all(orderId)
    .map((r) => ({
      observationId: r.observation_id,
      orderId: r.order_id as OrderId,
      kind: r.kind as ObservationKind,
      reviewId: r.review_id,
      criterionId: r.criterion_id,
      value: r.value,
      note: r.note,
      actor: r.actor,
      observedAt: r.observed_at,
    }));
}
