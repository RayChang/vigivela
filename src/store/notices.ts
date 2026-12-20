// Storage for the notices of waiting orders: one row for an order at one state version, so that a wait is told once, also
// over a restart. It is kept apart from the order's events, which the engine decides from and the report takes its
// times from: a notice touches neither.
import type { ProcessRecord } from '../executor/process.ts';
import type { Database } from './database.ts';

// `sent`: the program ended without an error. `cut_short`: the service stopped while it ran. `not_told`: the order
// waited already when a program was named, so no program was run for it.
export const NOTICE_OUTCOMES = ['sent', 'failed', 'timed_out', 'cut_short', 'not_told'] as const;
export type NoticeOutcome = (typeof NOTICE_OUTCOMES)[number];

export interface NoticeRow {
  orderId: string;
  stateVersion: number;
  // The name the owner gave (`vigivela-notify-<name>`).
  program: string;
  begunAt: string;
  endedAt: string | null;
  outcome: NoticeOutcome | null;
  // The program's process while it runs, for a service that starts after one that died.
  process: ProcessRecord | null;
}

interface RawNotice {
  order_id: string;
  state_version: number;
  program: string;
  begun_at: string;
  ended_at: string | null;
  outcome: NoticeOutcome | null;
  process: string | null;
}

const COLUMNS = 'order_id, state_version, program, begun_at, ended_at, outcome, process';

const toRow = (raw: RawNotice): NoticeRow => ({
  orderId: raw.order_id,
  stateVersion: raw.state_version,
  program: raw.program,
  begunAt: raw.begun_at,
  endedAt: raw.ended_at,
  outcome: raw.outcome,
  process: raw.process === null ? null : (JSON.parse(raw.process) as ProcessRecord),
});

export function hasNotice(db: Database, orderId: string, stateVersion: number): boolean {
  return db.query('SELECT 1 FROM notices WHERE order_id = ? AND state_version = ?').get(orderId, stateVersion) !== null;
}

// The record of a notice that begins, or of a wait that is not told (with its outcome at once).
export function insertNotice(db: Database, notice: { orderId: string; stateVersion: number; program: string; at: string; outcome: 'not_told' | null }): void {
  db.query('INSERT INTO notices (order_id, state_version, program, begun_at, ended_at, outcome) VALUES (?, ?, ?, ?, ?, ?)').run(
    notice.orderId,
    notice.stateVersion,
    notice.program,
    notice.at,
    notice.outcome === null ? null : notice.at,
    notice.outcome,
  );
}

export function setNoticeProcess(db: Database, orderId: string, stateVersion: number, record: ProcessRecord): void {
  db.query('UPDATE notices SET process = ? WHERE order_id = ? AND state_version = ?').run(JSON.stringify(record), orderId, stateVersion);
}

export function endNotice(db: Database, orderId: string, stateVersion: number, outcome: NoticeOutcome, at: string): void {
  db.query('UPDATE notices SET outcome = ?, ended_at = ?, process = NULL WHERE order_id = ? AND state_version = ? AND outcome IS NULL').run(outcome, at, orderId, stateVersion);
}

export function listOpenNotices(db: Database): NoticeRow[] {
  return db.query<RawNotice, []>(`SELECT ${COLUMNS} FROM notices WHERE outcome IS NULL ORDER BY rowid`).all().map(toRow);
}

// The last notice a program was run for since a moment, or undefined.
export function lastNoticeSince(db: Database, since: string): NoticeRow | undefined {
  const raw = db
    .query<RawNotice, [string]>(`SELECT ${COLUMNS} FROM notices WHERE begun_at >= ? AND outcome IS NOT NULL AND outcome <> 'not_told' ORDER BY begun_at DESC, rowid DESC LIMIT 1`)
    .get(since);
  return raw ? toRow(raw) : undefined;
}
