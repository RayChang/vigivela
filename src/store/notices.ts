// Storage for the notices of waiting orders: one row for an order at one state version, so that a wait is told once, also
// over a restart. It is kept apart from the order's events, which the engine decides from and the report takes its
// times from: a notice touches neither. The trial of a program has a row too, of no order, so that a service that
// starts after one that died finds its process.
import type { ProcessRecord } from '../executor/process.ts';
import type { Database } from './database.ts';

// `sent`: the program ended without an error. `cut_short`: the service stopped while it ran. `not_told`: the order
// waited already when a program was named, so no program was run for it.
export const NOTICE_OUTCOMES = ['sent', 'failed', 'timed_out', 'cut_short', 'not_told'] as const;
export type NoticeOutcome = (typeof NOTICE_OUTCOMES)[number];

export interface NoticeRow {
  noticeId: number;
  // Both null for a trial.
  orderId: string | null;
  stateVersion: number | null;
  // The name the owner gave (`vigivela-notify-<name>`).
  program: string;
  begunAt: string;
  endedAt: string | null;
  outcome: NoticeOutcome | null;
  // The program's process while it runs, for a service that starts after one that died.
  process: ProcessRecord | null;
}

interface RawNotice {
  notice_id: number;
  order_id: string | null;
  state_version: number | null;
  program: string;
  begun_at: string;
  ended_at: string | null;
  outcome: NoticeOutcome | null;
  process: string | null;
}

const COLUMNS = 'notice_id, order_id, state_version, program, begun_at, ended_at, outcome, process';

const toRow = (raw: RawNotice): NoticeRow => ({
  noticeId: raw.notice_id,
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

// The record of a notice or of a trial (no order) that begins, or of a wait that is not told (with its outcome at
// once). Returns its ID.
export function insertNotice(db: Database, notice: { order: { orderId: string; stateVersion: number } | null; program: string; at: string; outcome: 'not_told' | null }): number {
  const made = db
    .query<{ notice_id: number }, (string | number | null)[]>('INSERT INTO notices (order_id, state_version, program, begun_at, ended_at, outcome) VALUES (?, ?, ?, ?, ?, ?) RETURNING notice_id')
    .get(notice.order?.orderId ?? null, notice.order?.stateVersion ?? null, notice.program, notice.at, notice.outcome === null ? null : notice.at, notice.outcome);
  if (!made) throw new Error('The record of a notice vanished.');
  return made.notice_id;
}

export function setNoticeProcess(db: Database, noticeId: number, record: ProcessRecord): void {
  db.query('UPDATE notices SET process = ? WHERE notice_id = ?').run(JSON.stringify(record), noticeId);
}

export function endNotice(db: Database, noticeId: number, outcome: NoticeOutcome, at: string): void {
  db.query('UPDATE notices SET outcome = ?, ended_at = ?, process = NULL WHERE notice_id = ? AND outcome IS NULL').run(outcome, at, noticeId);
}

export function listOpenNotices(db: Database): NoticeRow[] {
  return db.query<RawNotice, []>(`SELECT ${COLUMNS} FROM notices WHERE outcome IS NULL ORDER BY notice_id`).all().map(toRow);
}

// The last wait a program was run for since a moment, or undefined.
export function lastNoticeSince(db: Database, since: string): NoticeRow | undefined {
  const raw = db
    .query<RawNotice, [string]>(`SELECT ${COLUMNS} FROM notices WHERE order_id IS NOT NULL AND begun_at >= ? AND outcome IS NOT NULL AND outcome <> 'not_told' ORDER BY notice_id DESC LIMIT 1`)
    .get(since);
  return raw ? toRow(raw) : undefined;
}
