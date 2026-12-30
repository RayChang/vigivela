// Storage for the calls of the judging roles (the evaluator, the arbiter, the
// resolver). One row per call, as for an attempt of the worker: recorded when
// it starts, given its validated response when it returns, and marked once the
// service acted on it. A row without a response after a restart is a call that
// was cut short.
import type { ProcessRecord } from '../executor/process.ts';
import type { RolePurpose, RoleResponse } from '../executor/roles.ts';
import { VERSION } from '../core/version.ts';
import type { Database } from './database.ts';

export interface RoleCallRow {
  callId: string;
  orderId: string;
  revision: number;
  purpose: RolePurpose;
  // 1-based, counted within the order and the purpose across its revisions:
  // the caps on a role are per order.
  number: number;
  // What the call is about: a block, the attempt whose candidate is judged,
  // the revision of a draft.
  subject: string | null;
  executor: string;
  executorVersion: string;
  model: string | null;
  // Which of the two looks at a result a judge call is: 1 but for a second look, and what was asked for beside the model.
  look: 1 | 2;
  effort: string | null;
  // The run of both looks the call belongs to (engine/two-looks.ts); null for any other.
  looksRun: string | null;
  // The digest of the request the role was given.
  inputDigest: string;
  startedAt: string;
  endedAt: string | null;
  // completed: the role answered in shape. invalid_response: it answered out
  // of shape. failed: the call raised. interrupted: a restart found it open.
  outcome: string | null;
  response: RoleResponse | null;
  appliedAt: string | null;
  // The process the call started, if any, and when it was seen to end.
  process: ProcessRecord | null;
  processEndedAt: string | null;
}

interface RawRoleCall {
  call_id: string;
  order_id: string;
  revision: number;
  purpose: string;
  number: number;
  subject: string | null;
  executor: string;
  executor_version: string;
  model: string | null;
  look: number;
  effort: string | null;
  looks_run: string | null;
  input_digest: string;
  started_at: string;
  ended_at: string | null;
  outcome: string | null;
  response: string | null;
  applied_at: string | null;
  process: string | null;
  process_ended_at: string | null;
}

function toRoleCall(r: RawRoleCall): RoleCallRow {
  return {
    callId: r.call_id,
    orderId: r.order_id,
    revision: r.revision,
    purpose: r.purpose as RolePurpose,
    number: r.number,
    subject: r.subject,
    executor: r.executor,
    executorVersion: r.executor_version,
    model: r.model,
    look: r.look === 2 ? 2 : 1,
    effort: r.effort,
    looksRun: r.looks_run,
    inputDigest: r.input_digest,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    outcome: r.outcome,
    response: r.response ? (JSON.parse(r.response) as RoleResponse) : null,
    appliedAt: r.applied_at,
    process: r.process ? (JSON.parse(r.process) as ProcessRecord) : null,
    processEndedAt: r.process_ended_at,
  };
}

// `circumstances` (the audit trail, slice 5): the walls the call ran behind (engine/wall.ts recordedWalls) and the keyed
// fingerprint of the account the program was logged in to. The version of Vigivela is recorded with every call.
export function insertRoleCall(
  db: Database,
  c: Omit<RoleCallRow, 'endedAt' | 'outcome' | 'response' | 'appliedAt' | 'process' | 'processEndedAt'>,
  circumstances: { walls: string | null; accountFingerprint: string | null } | null = null,
): void {
  db.query(
    `INSERT INTO role_calls (call_id, order_id, revision, purpose, number, subject, executor, executor_version, model, look, effort, looks_run, input_digest, started_at, walls, vigivela_version, account_fingerprint)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(c.callId, c.orderId, c.revision, c.purpose, c.number, c.subject, c.executor, c.executorVersion, c.model, c.look, c.effort, c.looksRun, c.inputDigest, c.startedAt, circumstances?.walls ?? null, VERSION, circumstances?.accountFingerprint ?? null);
}

export function finishRoleCall(db: Database, callId: string, outcome: string, response: RoleResponse | null, now: string): void {
  db.query('UPDATE role_calls SET ended_at = ?, outcome = ?, response = ? WHERE call_id = ?').run(now, outcome, response ? JSON.stringify(response) : null, callId);
}

export function markRoleCallApplied(db: Database, callId: string, now: string): void {
  db.query('UPDATE role_calls SET applied_at = ? WHERE call_id = ?').run(now, callId);
}

export function recordRoleCallProcess(db: Database, callId: string, record: ProcessRecord): void {
  db.query('UPDATE role_calls SET process = ?, process_ended_at = NULL WHERE call_id = ?').run(JSON.stringify(record), callId);
}

export function markRoleCallProcessEnded(db: Database, callId: string, now: string): void {
  db.query('UPDATE role_calls SET process_ended_at = ? WHERE call_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').run(now, callId);
}

// Role calls whose process was not seen to end.
export function listOpenProcessRoleCalls(db: Database): RoleCallRow[] {
  return db.query<RawRoleCall, []>('SELECT * FROM role_calls WHERE process IS NOT NULL AND process_ended_at IS NULL ORDER BY started_at, rowid').all().map(toRoleCall);
}

export function getRoleCall(db: Database, callId: string): RoleCallRow | undefined {
  const row = db.query<RawRoleCall, [string]>('SELECT * FROM role_calls WHERE call_id = ?').get(callId);
  return row ? toRoleCall(row) : undefined;
}

// The call of a role that is under way (its end is not recorded), without its response: who makes it and its start. Of two
// looks made at once it is the one that began first.
export interface OpenRoleCall {
  executor: string;
  startedAt: string;
}
export function openRoleCall(db: Database, orderId: string, purpose: RolePurpose): OpenRoleCall | undefined {
  return (
    db
      .query<OpenRoleCall, [string, string]>('SELECT executor, started_at AS startedAt FROM role_calls WHERE order_id = ? AND purpose = ? AND ended_at IS NULL ORDER BY number LIMIT 1')
      .get(orderId, purpose) ?? undefined
  );
}

// The calls of an order, all revisions, oldest first; of one purpose when given.
export function listRoleCalls(db: Database, orderId: string, purpose?: RolePurpose): RoleCallRow[] {
  const rows = purpose
    ? db.query<RawRoleCall, [string, string]>('SELECT * FROM role_calls WHERE order_id = ? AND purpose = ? ORDER BY number').all(orderId, purpose)
    : db.query<RawRoleCall, [string]>('SELECT * FROM role_calls WHERE order_id = ? ORDER BY started_at, rowid').all(orderId);
  return rows.map(toRoleCall);
}
