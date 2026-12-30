// Storage for registered checks and for the runs of check commands.
import { SCHEMA_VERSION, type CheckSet, type ChecksTried, type CommandRun, type RegisteredCheck } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import type { ProcessRecord } from '../executor/process.ts';
import { VERSION } from '../core/version.ts';
import type { Database } from './database.ts';

// --- Accepted check sets ----------------------------------------------------------

interface RawCheckSet {
  path: string;
  digest: string;
  checks: string;
  accepted_by: string;
  accepted_at: string;
}

// The checks in force for a project: the latest set its owner accepted.
export function latestCheckSet(db: Database, projectId: ProjectId | string): CheckSet | undefined {
  const row = db
    .query<RawCheckSet, [string]>('SELECT path, digest, checks, accepted_by, accepted_at FROM project_check_sets WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  if (!row) return undefined;
  return { path: row.path, digest: row.digest, // A set accepted before holdout checks has no `hidden`.
    checks: (JSON.parse(row.checks) as (Omit<RegisteredCheck, 'hidden'> & { hidden?: string[] })[]).map((c) => ({ ...c, hidden: c.hidden ?? [] })), acceptedBy: row.accepted_by, acceptedAt: row.accepted_at };
}

export function insertCheckSet(db: Database, setId: string, projectId: ProjectId, set: CheckSet): void {
  db.query('INSERT INTO project_check_sets (set_id, project_id, path, digest, checks, accepted_by, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    setId,
    projectId,
    set.path,
    set.digest,
    JSON.stringify(set.checks),
    set.acceptedBy,
    set.acceptedAt,
  );
}

// --- Tryings ----------------------------------------------------------------------

// What came of trying the commands that were found, with the reason of each that did not pass: kept, so that it can be
// said later why no order runs them.
export function keepTry(db: Database, tried: ChecksTried): void {
  db.query('INSERT INTO project_check_tries (try_id, project_id, started_at, ended_at, problem, results) VALUES (?, ?, ?, ?, ?, ?)').run(
    tried.tryId,
    tried.projectId,
    tried.startedAt,
    tried.endedAt,
    tried.problem,
    JSON.stringify(tried.results),
  );
}

export function lastTry(db: Database, projectId: ProjectId | string): ChecksTried | undefined {
  const row = db
    .query<{ try_id: string; project_id: string; started_at: string; ended_at: string; problem: string | null; results: string }, [string]>(
      'SELECT try_id, project_id, started_at, ended_at, problem, results FROM project_check_tries WHERE project_id = ? ORDER BY rowid DESC LIMIT 1',
    )
    .get(projectId);
  if (!row) return undefined;
  return { schemaVersion: SCHEMA_VERSION, projectId: row.project_id as ProjectId, tryId: row.try_id, startedAt: row.started_at, endedAt: row.ended_at, now: null, results: JSON.parse(row.results) as ChecksTried['results'], problem: row.problem };
}

// --- Check runs -------------------------------------------------------------------

export type CheckRunOutcome = 'completed' | 'timed_out' | 'stopped' | 'interrupted';

export interface CheckRunRow {
  runId: string;
  orderId: string;
  revision: number;
  attemptId: string;
  criterionId: string;
  checkName: string;
  process: ProcessRecord;
  startedAt: string;
  endedAt: string | null;
  outcome: CheckRunOutcome | null;
  result: CommandRun | null;
  // The judge call that caused the run and the command it ran; null for a check's own run.
  roleCallId: string | null;
  argv: string[] | null;
  // The worker of the attempt asked for the run while it worked; null for a review's own runs.
  askedBy: 'worker' | null;
}

interface RawCheckRun {
  run_id: string;
  order_id: string;
  revision: number;
  attempt_id: string;
  criterion_id: string;
  check_name: string;
  process: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  result: string | null;
  role_call_id: string | null;
  argv: string | null;
  asked_by: string | null;
}

function toCheckRun(r: RawCheckRun): CheckRunRow {
  return {
    runId: r.run_id,
    orderId: r.order_id,
    revision: r.revision,
    attemptId: r.attempt_id,
    criterionId: r.criterion_id,
    checkName: r.check_name,
    process: JSON.parse(r.process) as ProcessRecord,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    outcome: r.outcome as CheckRunOutcome | null,
    result: r.result ? (JSON.parse(r.result) as CommandRun) : null,
    roleCallId: r.role_call_id,
    argv: r.argv ? (JSON.parse(r.argv) as string[]) : null,
    askedBy: r.asked_by as 'worker' | null,
  };
}

// Record a command the service just started, before anything else happens.
// `walls` (the audit trail, slice 5): the walls the command ran behind (engine/wall.ts recordedWalls). The version of
// Vigivela that ran it is recorded with every run.
export function insertCheckRun(
  db: Database,
  run: Pick<CheckRunRow, 'runId' | 'orderId' | 'revision' | 'attemptId' | 'criterionId' | 'checkName' | 'process' | 'startedAt'> & Partial<Pick<CheckRunRow, 'roleCallId' | 'argv' | 'askedBy'>>,
  walls: string | null = null,
): void {
  db.query(
    'INSERT INTO check_runs (run_id, order_id, revision, attempt_id, criterion_id, check_name, process, started_at, role_call_id, argv, asked_by, walls, vigivela_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(
    run.runId,
    run.orderId,
    run.revision,
    run.attemptId,
    run.criterionId,
    run.checkName,
    JSON.stringify(run.process),
    run.startedAt,
    run.roleCallId ?? null,
    run.argv ? JSON.stringify(run.argv) : null,
    run.askedBy ?? null,
    walls,
    VERSION,
  );
}

export function endCheckRun(db: Database, runId: string, outcome: CheckRunOutcome, result: CommandRun | null, now: string): void {
  db.query('UPDATE check_runs SET ended_at = ?, outcome = ?, result = ? WHERE run_id = ? AND ended_at IS NULL').run(now, outcome, result ? JSON.stringify(result) : null, runId);
}

// Runs whose process was not seen to end.
export function listOpenCheckRuns(db: Database): CheckRunRow[] {
  return db.query<RawCheckRun, []>('SELECT * FROM check_runs WHERE ended_at IS NULL ORDER BY started_at, rowid').all().map(toCheckRun);
}

export function listCheckRuns(db: Database, orderId: string): CheckRunRow[] {
  return db.query<RawCheckRun, [string]>('SELECT * FROM check_runs WHERE order_id = ? ORDER BY started_at, rowid').all(orderId).map(toCheckRun);
}
