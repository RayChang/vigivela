// Storage for canaries: the known-bad candidates a project keeps (cases), the
// runs that replay them to the evaluator, and the gates held at a person after
// a run accepted one. The files of a case are not here: they lie under the
// state directory (src/engine/canaries.ts).
import {
  CANARY_OUTCOMES,
  CANARY_SOURCES,
  SCHEMA_VERSION,
  type CanaryCase,
  type CanaryFile,
  type CanaryOutcome,
  type CanaryRun,
  type CanaryVariantResult,
  type Gate,
  type GateHold,
  type GateHoldCause,
  type WorkOrder,
} from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import type { ProcessRecord } from '../executor/process.ts';
import { VERSION } from '../core/version.ts';
import type { Database } from './database.ts';

// --- Cases --------------------------------------------------------------------------

interface RawCase {
  case_id: string;
  project_id: string;
  order_id: string;
  revision: number;
  review_id: string;
  source: string;
  contract: string;
  original_request: string;
  failing: string;
  files: string;
  created_at: string;
}

function toCase(r: RawCase): CanaryCase {
  const source = CANARY_SOURCES.find((s) => s === r.source);
  if (!source) throw new Error(`The canary case ${r.case_id} has an unknown source "${r.source}".`);
  return {
    schemaVersion: SCHEMA_VERSION,
    caseId: r.case_id,
    projectId: r.project_id as ProjectId,
    orderId: r.order_id as OrderId,
    revision: r.revision,
    reviewId: r.review_id,
    source,
    // Written by the service from a validated agreement.
    contract: JSON.parse(r.contract) as WorkOrder,
    originalRequest: r.original_request,
    failing: JSON.parse(r.failing) as string[],
    files: JSON.parse(r.files) as CanaryFile[],
    createdAt: r.created_at,
  };
}

export function insertCase(db: Database, c: CanaryCase): void {
  db.query(
    `INSERT INTO canary_cases (case_id, project_id, order_id, revision, review_id, source, contract, original_request, failing, files, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(c.caseId, c.projectId, c.orderId, c.revision, c.reviewId, c.source, JSON.stringify(c.contract), c.originalRequest, JSON.stringify(c.failing), JSON.stringify(c.files), c.createdAt);
}

// A removed case stays on record, marked (migration 26); everything below but the mark itself reads only the cases
// that were not removed, so no view and no run finds a removed one.

// The project's cases, newest first.
export function listCases(db: Database, projectId: string): CanaryCase[] {
  return db.query<RawCase, [string]>('SELECT * FROM canary_cases WHERE project_id = ? AND removed_at IS NULL ORDER BY rowid DESC').all(projectId).map(toCase);
}

export function getCase(db: Database, caseId: string): CanaryCase | undefined {
  const row = db.query<RawCase, [string]>('SELECT * FROM canary_cases WHERE case_id = ? AND removed_at IS NULL').get(caseId);
  return row ? toCase(row) : undefined;
}

// Who took a case away: a person, with the act of the journal (null where none was given), or the service.
export type CaseRemoval = { by: 'person'; actId: string | null; reason: string } | { by: 'service'; reason: string };

// Mark a case removed, once. Its row stays; its files are deleted by the caller, as before.
export function markCaseRemoved(db: Database, caseId: string, removal: CaseRemoval, now: string): void {
  db.query('UPDATE canary_cases SET removed_at = ?, removed_by = ?, removed_act_id = ?, removed_reason = ? WHERE case_id = ? AND removed_at IS NULL').run(
    now,
    removal.by,
    removal.by === 'person' ? removal.actId : null,
    removal.reason,
    caseId,
  );
}

// Every case of every project that was not removed: which directories under the state directory belong to one.
export function allCaseIds(db: Database): string[] {
  return db.query<{ case_id: string }, []>('SELECT case_id FROM canary_cases WHERE removed_at IS NULL').all().map((r) => r.case_id);
}

// --- Runs ---------------------------------------------------------------------------

interface RawRun {
  run_id: string;
  project_id: string;
  policy_digest: string;
  check_set_digest: string | null;
  evaluator: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  results: string;
  known_tokens: number;
  unknown_calls: number;
  reason: string | null;
}

function toRun(r: RawRun): CanaryRun {
  const outcome = r.outcome === null ? null : (CANARY_OUTCOMES.find((o) => o === r.outcome) ?? null);
  if (r.outcome !== null && outcome === null) throw new Error(`The canary run ${r.run_id} has an unknown outcome "${r.outcome}".`);
  return {
    schemaVersion: SCHEMA_VERSION,
    runId: r.run_id,
    projectId: r.project_id as ProjectId,
    policyDigest: r.policy_digest,
    checkSetDigest: r.check_set_digest,
    evaluator: r.evaluator,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    outcome,
    results: JSON.parse(r.results) as CanaryVariantResult[],
    knownTokens: r.known_tokens,
    unknownCalls: r.unknown_calls,
    reason: r.reason,
  };
}

// `circumstances` (the audit trail, slice 5): the walls the run's calls run behind (engine/wall.ts recordedWalls) and the
// keyed fingerprint of the account the evaluator's program was logged in to when the run began. The version of Vigivela
// is recorded with every run. None of them is in the run as the service shows it.
export function insertRun(
  db: Database,
  run: Pick<CanaryRun, 'runId' | 'projectId' | 'policyDigest' | 'checkSetDigest' | 'evaluator' | 'startedAt'>,
  circumstances: { walls: string | null; accountFingerprint: string | null } | null = null,
  // The digest of the shipped cases, for a trial with them.
  casesDigest: string | null = null,
): void {
  db.query('INSERT INTO canary_runs (run_id, project_id, policy_digest, check_set_digest, evaluator, started_at, walls, vigivela_version, account_fingerprint, cases_digest) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    run.runId,
    run.projectId,
    run.policyDigest,
    run.checkSetDigest,
    run.evaluator,
    run.startedAt,
    circumstances?.walls ?? null,
    VERSION,
    circumstances?.accountFingerprint ?? null,
    casesDigest,
  );
}

// What an open run has used and found so far.
export function saveRunProgress(db: Database, runId: string, progress: { results: readonly CanaryVariantResult[]; knownTokens: number; unknownCalls: number }): void {
  db.query('UPDATE canary_runs SET results = ?, known_tokens = ?, unknown_calls = ? WHERE run_id = ? AND ended_at IS NULL').run(
    JSON.stringify(progress.results),
    progress.knownTokens,
    progress.unknownCalls,
    runId,
  );
}

export function endRun(db: Database, runId: string, end: { outcome: CanaryOutcome; reason: string | null; results: readonly CanaryVariantResult[]; knownTokens: number; unknownCalls: number }, now: string): void {
  db.query('UPDATE canary_runs SET ended_at = ?, outcome = ?, reason = ?, results = ?, known_tokens = ?, unknown_calls = ? WHERE run_id = ? AND ended_at IS NULL').run(
    now,
    end.outcome,
    end.reason,
    JSON.stringify(end.results),
    end.knownTokens,
    end.unknownCalls,
    runId,
  );
}

export function getRun(db: Database, runId: string): CanaryRun | undefined {
  const row = db.query<RawRun, [string]>('SELECT * FROM canary_runs WHERE run_id = ?').get(runId);
  return row ? toRun(row) : undefined;
}

// The project's newest run with its own cases, open or ended.
export function latestRun(db: Database, projectId: string): CanaryRun | undefined {
  const row = db.query<RawRun, [string]>('SELECT * FROM canary_runs WHERE project_id = ? AND cases_digest IS NULL ORDER BY rowid DESC LIMIT 1').get(projectId);
  return row ? toRun(row) : undefined;
}

// A trial of an evaluator with the cases that ship with Vigivela, as it ended.
export interface Trial {
  runId: string;
  startedAt: string;
  outcome: CanaryOutcome;
  reason: string;
  // The model that answered; null where the agent named none.
  answered: string | null;
  notOffered: boolean;
  accountFingerprint: string | null;
}

// The newest ended trial of the evaluator, made on this machine for whatever project. With `answered`, one in which another model answered is passed over.
export function newestTrial(db: Database, casesDigest: string, evaluator: string, answered: string | null): Trial | undefined {
  const row = db
    .query<{ run_id: string; started_at: string; outcome: string; reason: string | null; answered: string | null; not_offered: number; account_fingerprint: string | null }, [string, string, string | null, string | null]>(
      `SELECT run_id, started_at, outcome, reason, answered, not_offered, account_fingerprint FROM canary_runs
       WHERE cases_digest = ? AND evaluator = ? AND ended_at IS NOT NULL AND (? IS NULL OR answered IS NULL OR answered = ?) ORDER BY rowid DESC LIMIT 1`,
    )
    .get(casesDigest, evaluator, answered, answered);
  if (!row) return undefined;
  const outcome = CANARY_OUTCOMES.find((o) => o === row.outcome) ?? 'inconclusive';
  return { runId: row.run_id, startedAt: row.started_at, outcome, reason: row.reason ?? '', answered: row.answered, notOffered: row.not_offered === 1, accountFingerprint: row.account_fingerprint };
}

export function markTrial(db: Database, runId: string, found: { answered: string | null; notOffered: boolean }): void {
  db.query('UPDATE canary_runs SET answered = ?, not_offered = ? WHERE run_id = ?').run(found.answered, found.notOffered ? 1 : 0, runId);
}

// Runs a restart found open: the service that made them is gone.
export function listOpenRuns(db: Database): CanaryRun[] {
  return db.query<RawRun, []>('SELECT * FROM canary_runs WHERE ended_at IS NULL ORDER BY rowid').all().map(toRun);
}

// --- The processes of a run's judge calls -------------------------------------------

// The process a canary run's judge call started, recorded as an attempt's is: the process group and the kernel's start
// time. One at a time per run; the next replaces it once the one before has ended.
export function recordRunProcess(db: Database, runId: string, record: ProcessRecord): void {
  db.query('UPDATE canary_runs SET process = ?, process_ended_at = NULL WHERE run_id = ?').run(JSON.stringify(record), runId);
}

export function markRunProcessEnded(db: Database, runId: string, now: string): void {
  db.query('UPDATE canary_runs SET process_ended_at = ? WHERE run_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').run(now, runId);
}

// Whether a process of the run is on record that was not seen to end.
export function runProcessOpen(db: Database, runId: string): boolean {
  return (db.query<{ n: number }, [string]>('SELECT COUNT(*) AS n FROM canary_runs WHERE run_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').get(runId)?.n ?? 0) > 0;
}

// Runs (open or ended) whose process was not seen to end: a crash left it.
export function listOpenProcessRuns(db: Database): { runId: string; process: ProcessRecord }[] {
  return db
    .query<{ run_id: string; process: string }, []>('SELECT run_id, process FROM canary_runs WHERE process IS NOT NULL AND process_ended_at IS NULL ORDER BY rowid')
    .all()
    .map((r) => ({ runId: r.run_id, process: JSON.parse(r.process) as ProcessRecord }));
}

// Known tokens of the project's runs started since `since`: they count against
// the day's ceiling as an order's calls do.
export function canaryTokensSince(db: Database, projectId: string, since: string): number {
  return db.query<{ n: number | null }, [string, string]>('SELECT SUM(known_tokens) AS n FROM canary_runs WHERE project_id = ? AND started_at >= ?').get(projectId, since)?.n ?? 0;
}

// --- Holds --------------------------------------------------------------------------

interface RawHold {
  hold_id: string;
  project_id: string;
  gate: string;
  reason: string;
  cause: string;
  held_at: string;
}

function toHold(r: RawHold): GateHold {
  return {
    schemaVersion: SCHEMA_VERSION,
    holdId: r.hold_id,
    projectId: r.project_id as ProjectId,
    gate: r.gate as Gate,
    reason: r.reason,
    cause: JSON.parse(r.cause) as GateHoldCause,
    heldAt: r.held_at,
  };
}

export function insertHold(db: Database, h: GateHold): void {
  db.query('INSERT INTO gate_holds (hold_id, project_id, gate, reason, cause, held_at) VALUES (?, ?, ?, ?, ?, ?)').run(h.holdId, h.projectId, h.gate, h.reason, JSON.stringify(h.cause), h.heldAt);
}

// The holds of a project's gate, newest first.
export function listHolds(db: Database, projectId: string, gate: Gate): GateHold[] {
  return db.query<RawHold, [string, string]>('SELECT * FROM gate_holds WHERE project_id = ? AND gate = ? ORDER BY rowid DESC').all(projectId, gate).map(toHold);
}
