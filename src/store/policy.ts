// Storage for accepted policies and for what the service concluded at a gate.
import type { Budget, DecisionCommand, Gate, PolicyRules, PolicySet, ShadowCount } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import { completeRules } from '../project/policy-file.ts';
import { canaryTokensSince } from './canaries.ts';
import type { Database } from './database.ts';

// --- Accepted policies -------------------------------------------------------------

interface RawPolicySet {
  source: string;
  path: string;
  digest: string;
  rules: string;
  accepted_by: string;
  accepted_at: string;
}

// The policy in force for a project: the latest one its owner accepted.
export function latestPolicySet(db: Database, projectId: ProjectId | string): PolicySet | undefined {
  const row = db
    .query<RawPolicySet, [string]>('SELECT source, path, digest, rules, accepted_by, accepted_at FROM project_policy_sets WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  if (!row) return undefined;
  return {
    source: row.source === 'basic' ? 'basic' : 'file',
    path: row.path,
    digest: row.digest,
    rules: completeRules(JSON.parse(row.rules) as PolicyRules),
    acceptedBy: row.accepted_by,
    acceptedAt: row.accepted_at,
  };
}

export function insertPolicySet(db: Database, setId: string, projectId: ProjectId, set: PolicySet): void {
  db.query('INSERT INTO project_policy_sets (set_id, project_id, source, path, digest, rules, accepted_by, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    setId,
    projectId,
    set.source,
    set.path,
    set.digest,
    JSON.stringify(set.rules),
    set.acceptedBy,
    set.acceptedAt,
  );
}

// --- What the service concluded at a gate --------------------------------------------

export interface SystemDecisionRow {
  decisionId: string;
  projectId: string;
  orderId: string;
  revision: number;
  gate: Gate;
  mode: 'shadow' | 'auto';
  decider: string;
  verdict: 'allow' | 'deny' | 'escalate';
  reason: string;
  policyDigest: string;
  ruleId: string | null;
  // The order's state version while a person decides this gate; null when the
  // service decided and nobody was asked.
  stateVersion: number | null;
  decidedAt: string;
  personCommand: DecisionCommand | null;
  personActor: string | null;
  personAt: string | null;
  // Whether the person decided as the service had concluded; null when that
  // cannot be said (the service concluded that a person must decide, or the
  // person has not decided).
  agreed: boolean | null;
  // The owner's sign-in retried the order, not a person deciding the gate (src/engine/login-retries.ts).
  bySignIn?: boolean;
}

interface RawSystemDecision {
  decision_id: string;
  project_id: string;
  order_id: string;
  revision: number;
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  policy_digest: string;
  rule_id: string | null;
  state_version: number | null;
  decided_at: string;
  person_command: string | null;
  person_actor: string | null;
  person_at: string | null;
  agreed: number | null;
  by_sign_in: number | null;
}

function toDecision(r: RawSystemDecision): SystemDecisionRow {
  return {
    decisionId: r.decision_id,
    projectId: r.project_id,
    orderId: r.order_id,
    revision: r.revision,
    gate: r.gate as Gate,
    mode: r.mode === 'auto' ? 'auto' : 'shadow',
    decider: r.decider,
    verdict: r.verdict === 'allow' ? 'allow' : r.verdict === 'deny' ? 'deny' : 'escalate',
    reason: r.reason,
    policyDigest: r.policy_digest,
    ruleId: r.rule_id,
    stateVersion: r.state_version,
    decidedAt: r.decided_at,
    personCommand: r.person_command as DecisionCommand | null,
    personActor: r.person_actor,
    personAt: r.person_at,
    agreed: r.agreed === null ? null : r.agreed === 1,
    bySignIn: r.by_sign_in === 1,
  };
}

// `callId` and `inputDigest` name the call of a role and the request it was
// given, for a conclusion a role reached.
export function insertSystemDecision(
  db: Database,
  d: Omit<SystemDecisionRow, 'personCommand' | 'personActor' | 'personAt' | 'agreed' | 'bySignIn'> & { callId?: string | null; inputDigest?: string | null },
): void {
  db.query(
    `INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, rule_id, state_version, decided_at, call_id, input_digest)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(d.decisionId, d.projectId, d.orderId, d.revision, d.gate, d.mode, d.decider, d.verdict, d.reason, d.policyDigest, d.ruleId, d.stateVersion, d.decidedAt, d.callId ?? null, d.inputDigest ?? null);
}

// The command by which a person decides a gate the way the service would have,
// for a conclusion of `allow` and for one of `deny`.
export const AGREES: Record<Gate, { allow: DecisionCommand | null; deny: DecisionCommand | null }> = {
  start: { allow: 'approve', deny: null },
  change: { allow: 'approve', deny: 'return' },
  resume: { allow: 'retry', deny: null },
  clarify: { allow: null, deny: null },
  accept: { allow: 'approve', deny: 'return' },
  unblock: { allow: 'retry', deny: null },
};

// A person decided an order that waited at `stateVersion`. Where the service
// had concluded on that gate too, their command is written beside it. Only a
// `shadow` conclusion of `allow` or `deny` can be agreed with: the service would
// have acted, and the person did the same or did not.
export function recordPersonDecision(db: Database, orderId: string, stateVersion: number, command: DecisionCommand, actor: string, now: string): void {
  const open = db
    .query<RawSystemDecision, [string, number]>('SELECT * FROM system_decisions WHERE order_id = ? AND state_version = ? AND person_command IS NULL')
    .all(orderId, stateVersion)
    .map(toDecision);
  for (const decision of open) {
    // A gate with no command that stands for the conclusion (`clarify`: a person's reply
    // cannot be compared with the resolver's answer) counts conclusions and no agreement.
    const comparable = decision.mode === 'shadow' && (decision.verdict === 'allow' || decision.verdict === 'deny') && decision.gate !== 'clarify';
    const agreed = comparable ? (AGREES[decision.gate][decision.verdict as 'allow' | 'deny'] === command ? 1 : 0) : null;
    db.query('UPDATE system_decisions SET person_command = ?, person_actor = ?, person_at = ?, agreed = ? WHERE decision_id = ?').run(command, actor, now, agreed, decision.decisionId);
  }
}

// An owner who signed in again retried an order that waited at `stateVersion` (src/engine/login-retries.ts). A conclusion
// of the rules beside it is marked as answered by the sign-in, and `agreed` stays empty: it is neither a person agreeing
// with the rules nor disagreeing, and shadowCounts leaves the row out.
export function recordSignInDecision(db: Database, orderId: string, stateVersion: number, actor: string, now: string): void {
  db.query("UPDATE system_decisions SET person_command = 'retry', person_actor = ?, person_at = ?, agreed = NULL, by_sign_in = 1 WHERE order_id = ? AND state_version = ? AND person_command IS NULL").run(actor, now, orderId, stateVersion);
}

export function listSystemDecisions(db: Database, orderId: string): SystemDecisionRow[] {
  return db.query<RawSystemDecision, [string]>('SELECT * FROM system_decisions WHERE order_id = ? ORDER BY decided_at, rowid').all(orderId).map(toDecision);
}

// How often a person decided as the service had concluded in `shadow`, by gate.
// Until a person has decided, every conclusion counts as `waiting` whatever its
// verdict, so that the view does not tell an `escalate` from an `allow` or a
// `deny` before the person decides (J24).
export function shadowCounts(db: Database, projectId: string): ShadowCount[] {
  return db
    .query<{ gate: string; decided: number; agreed: number; escalated: number; waiting: number }, [string]>(
      `SELECT gate,
              SUM(CASE WHEN verdict IN ('allow', 'deny') AND agreed IS NOT NULL THEN 1 ELSE 0 END) AS decided,
              SUM(CASE WHEN verdict IN ('allow', 'deny') AND agreed = 1 THEN 1 ELSE 0 END) AS agreed,
              SUM(CASE WHEN verdict = 'escalate' AND person_command IS NOT NULL AND by_sign_in IS NULL THEN 1 ELSE 0 END) AS escalated,
              SUM(CASE WHEN person_command IS NULL THEN 1 ELSE 0 END) AS waiting
       FROM system_decisions WHERE project_id = ? AND mode = 'shadow' GROUP BY gate ORDER BY gate`,
    )
    .all(projectId)
    .map((r) => ({ gate: r.gate as Gate, decided: r.decided, agreed: r.agreed, escalated: r.escalated, waiting: r.waiting }));
}

// Decisions of a kind the service took by itself for one order.
export function countAllowed(db: Database, orderId: string, gate: Gate): number {
  return (
    db.query<{ n: number }, [string, string]>("SELECT COUNT(*) AS n FROM system_decisions WHERE order_id = ? AND gate = ? AND mode = 'auto' AND verdict = 'allow'").get(orderId, gate)?.n ?? 0
  );
}

// --- What counts against the ceilings ------------------------------------------------

// Orders of the project the service started by itself since `since`.
export function ordersStartedSince(db: Database, projectId: string, since: string): number {
  return (
    db
      .query<{ n: number }, [string, string]>(
        "SELECT COUNT(DISTINCT order_id) AS n FROM system_decisions WHERE project_id = ? AND gate = 'start' AND mode = 'auto' AND verdict = 'allow' AND decided_at >= ?",
      )
      .get(projectId, since)?.n ?? 0
  );
}

// The tokens of one recorded call, as usage.ts counts them: the total the
// provider gave, else input plus output, else nothing known.
const KNOWN_TOKENS = 'COALESCE(u.total_tokens, CASE WHEN u.input_tokens IS NOT NULL AND u.output_tokens IS NOT NULL THEN u.input_tokens + u.output_tokens END, 0)';

// Known tokens of every call recorded for the project's orders since `since`,
// and of the project's canary runs started since then (J13): a run counts
// against the day's ceiling, not against any order.
export function projectTokensSince(db: Database, projectId: string, since: string): number {
  const orders =
    db
      .query<{ n: number | null }, [string, string]>(
        `SELECT SUM(${KNOWN_TOKENS}) AS n FROM usage_records u JOIN orders o ON o.order_id = u.order_id WHERE o.project_id = ? AND u.recorded_at >= ?`,
      )
      .get(projectId, since)?.n ?? 0;
  return orders + canaryTokensSince(db, projectId, since);
}

// What the open orders the service admitted may still spend: for each order of
// the project that is not closed and runs on a grant by rule, the tokens left
// of its limit. `except` leaves one order out.
//
// An order without a token limit counts 0: it has no limit to count what is
// left of. Only a policy that names `ceilings.dailyTokens` reads this sum, and
// under such a policy the rules grant no order without a token limit
// (`admissionVerdict` and `changeVerdict` in src/engine/policy.ts escalate it,
// and `extensionVerdict` never raises its budget). So the 0 is read only for an
// order granted under an earlier policy that named no token ceiling, such as
// the basic policy since 2026-12-21 (open item 29), and still open when the
// owner accepts one that names `dailyTokens`: the day's ceiling then leaves
// out what that order may still spend. Look at this again when token limits
// come back to the basic policy (open item 29: once there is enough data to
// judge them by), since projects then move to a day's ceiling while such
// orders may be open; or when the rules may grant an order without a token
// limit under a policy that names a token ceiling. What such an order commits
// is then a decision for the user, not a number this function can know.
export function standingCommitment(db: Database, projectId: string, except: string): number {
  const rows = db
    .query<{ order_id: string; limits: string; known: number | null }, [string, string]>(
      `SELECT o.order_id, a.limits,
              (SELECT SUM(${KNOWN_TOKENS}) FROM usage_records u WHERE u.order_id = o.order_id) AS known
       FROM orders o JOIN authorizations a ON a.order_id = o.order_id AND a.revision = o.revision
       WHERE o.project_id = ? AND o.order_id != ? AND o.state != 'closed' AND a.revoked_at IS NULL AND a.policy = 'standing_policy'
       GROUP BY o.order_id`,
    )
    .all(projectId, except);
  let left = 0;
  for (const row of rows) {
    const limit = (JSON.parse(row.limits) as Budget).maxTokens;
    if (limit !== null) left += Math.max(0, limit - (row.known ?? 0));
  }
  return left;
}
