// Storage for the try-outs: one short message to an executor, outside any order. A row is made when the try-out
// starts and ended when it is over. Its process is recorded on it as an attempt's, a role call's and a canary
// run's are (the process group and the start time the kernel gave it, as JSON, and when it was seen to end),
// so that the next start of the service stops one a crash left running.
import type { TryoutFailureKind, UsageEntry } from '../core/contracts.ts';
import { withFacts } from '../executor/usage-facts.ts';
import type { ProcessRecord } from '../executor/process.ts';
import { VERSION } from '../core/version.ts';
import type { Database } from './database.ts';

export interface TryoutOpen {
  tryoutId: string;
  // The candidate choice as it was asked for, as JSON: a credential is a reference, never a key.
  candidate: string;
  requestedBy: string;
  saveAsDefault: boolean;
  startedAt: string;
}

export interface TryoutEnd {
  outcome: 'answered' | 'failed';
  failureKind: TryoutFailureKind | null;
  detail: string | null;
  answer: string | null;
  durationMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  // What a renewal of the login that reached a model used; empty or absent where there was none.
  usage?: UsageEntry[];
}

export interface TryoutRow extends TryoutOpen {
  endedAt: string | null;
  outcome: 'answered' | 'failed' | null;
  failureKind: TryoutFailureKind | null;
  durationMs: number | null;
  totalTokens: number | null;
  usage: UsageEntry[];
}

interface Raw {
  tryout_id: string;
  candidate: string;
  requested_by: string;
  save_as_default: number;
  started_at: string;
  ended_at: string | null;
  outcome: 'answered' | 'failed' | null;
  failure_kind: TryoutFailureKind | null;
  duration_ms: number | null;
  total_tokens: number | null;
  usage: string | null;
}

export function insertTryout(db: Database, row: TryoutOpen): void {
  db.query('INSERT INTO tryouts (tryout_id, candidate, requested_by, save_as_default, started_at, vigivela_version) VALUES (?, ?, ?, ?, ?, ?)').run(
    row.tryoutId,
    row.candidate,
    row.requestedBy,
    row.saveAsDefault ? 1 : 0,
    row.startedAt,
    VERSION,
  );
}

// The walls the try-out's call runs behind (engine/wall.ts recordedWalls), as the call starts (the audit trail, slice 5).
export function recordTryoutWalls(db: Database, tryoutId: string, walls: string): void {
  db.query('UPDATE tryouts SET walls = ? WHERE tryout_id = ?').run(walls, tryoutId);
}

// The keyed fingerprint of the account the program was logged in to, as the call found it.
export function recordTryoutAccount(db: Database, tryoutId: string, accountFingerprint: string | null): void {
  db.query('UPDATE tryouts SET account_fingerprint = ? WHERE tryout_id = ?').run(accountFingerprint, tryoutId);
}

// A try-out is ended once; a second end changes nothing.
export function endTryout(db: Database, tryoutId: string, end: TryoutEnd, now: string): boolean {
  const done = db
    .query(
      `UPDATE tryouts SET ended_at = ?, outcome = ?, failure_kind = ?, detail = ?, answer = ?, duration_ms = ?, input_tokens = ?, output_tokens = ?, total_tokens = ?, usage = ?
       WHERE tryout_id = ? AND ended_at IS NULL`,
    )
    .run(now, end.outcome, end.failureKind, end.detail, end.answer, end.durationMs, end.inputTokens, end.outputTokens, end.totalTokens, end.usage && end.usage.length > 0 ? JSON.stringify(end.usage) : null, tryoutId);
  return done.changes > 0;
}

export function getTryout(db: Database, tryoutId: string): TryoutRow | undefined {
  const raw = db.query<Raw, [string]>('SELECT tryout_id, candidate, requested_by, save_as_default, started_at, ended_at, outcome, failure_kind, duration_ms, total_tokens, usage FROM tryouts WHERE tryout_id = ?').get(tryoutId);
  return raw
    ? {
        tryoutId: raw.tryout_id,
        candidate: raw.candidate,
        requestedBy: raw.requested_by,
        saveAsDefault: raw.save_as_default === 1,
        startedAt: raw.started_at,
        endedAt: raw.ended_at,
        outcome: raw.outcome,
        failureKind: raw.failure_kind,
        durationMs: raw.duration_ms,
        totalTokens: raw.total_tokens,
        usage: raw.usage === null ? [] : (JSON.parse(raw.usage) as UsageEntry[]).map(withFacts),
      }
    : undefined;
}

// --- The process of a try-out ------------------------------------------------------------

export function recordTryoutProcess(db: Database, tryoutId: string, record: ProcessRecord): void {
  db.query('UPDATE tryouts SET process = ?, process_ended_at = NULL WHERE tryout_id = ?').run(JSON.stringify(record), tryoutId);
}

export function markTryoutProcessEnded(db: Database, tryoutId: string, now: string): void {
  db.query('UPDATE tryouts SET process_ended_at = ? WHERE tryout_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').run(now, tryoutId);
}

// Whether a process of the try-out is on record that was not seen to end.
export function tryoutProcessOpen(db: Database, tryoutId: string): boolean {
  return (db.query<{ n: number }, [string]>('SELECT COUNT(*) AS n FROM tryouts WHERE tryout_id = ? AND process IS NOT NULL AND process_ended_at IS NULL').get(tryoutId)?.n ?? 0) > 0;
}

// Try-outs whose process was not seen to end: a crash left it.
export function listOpenProcessTryouts(db: Database): { tryoutId: string; process: ProcessRecord }[] {
  return db
    .query<{ tryout_id: string; process: string }, []>('SELECT tryout_id, process FROM tryouts WHERE process IS NOT NULL AND process_ended_at IS NULL ORDER BY rowid')
    .all()
    .map((r) => ({ tryoutId: r.tryout_id, process: JSON.parse(r.process) as ProcessRecord }));
}

// Try-outs that were not ended: the service that made them is gone.
export function listOpenTryouts(db: Database): { tryoutId: string; startedAt: string }[] {
  return db.query<{ tryout_id: string; started_at: string }, []>('SELECT tryout_id, started_at FROM tryouts WHERE ended_at IS NULL ORDER BY rowid').all().map((r) => ({ tryoutId: r.tryout_id, startedAt: r.started_at }));
}
