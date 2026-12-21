// The record of an exchange of Vigivela's own login of Claude Code. It is written before the first rename, so that a
// service that ended in between can tell what it found. Nothing of a login is kept here: who signed in, the plan that
// pays, the times and the state.
import { newId } from '../core/ids.ts';
import type { ProcessRecord } from '../executor/process.ts';
import type { Database } from './database.ts';

import type { LoginAgent } from '../core/protocol.ts';
export type { LoginAgent } from '../core/protocol.ts';
export type ExchangeState = 'wanted' | 'renamed' | 'done' | 'failed';

export interface ExchangeRow {
  exchangeId: string;
  agent: LoginAgent;
  who: string;
  payer: string;
  startedAt: string;
  endedAt: string | null;
  state: ExchangeState;
  reason: string | null;
}

interface Raw {
  exchange_id: string;
  agent: LoginAgent;
  who: string;
  payer: string;
  started_at: string;
  ended_at: string | null;
  state: ExchangeState;
  reason: string | null;
}

const COLUMNS = 'exchange_id, agent, who, payer, started_at, ended_at, state, reason';

const toRow = (r: Raw): ExchangeRow => ({ exchangeId: r.exchange_id, agent: r.agent, who: r.who, payer: r.payer, startedAt: r.started_at, endedAt: r.ended_at, state: r.state, reason: r.reason });

// The exchange is wanted: recorded before anything is renamed.
export function insertWanted(db: Database, input: { who: string; payer: string; at: string; agent?: LoginAgent }): string {
  const id = newId('lgx');
  db.query("INSERT INTO login_exchanges (exchange_id, who, payer, started_at, agent, state) VALUES (?, ?, ?, ?, ?, 'wanted')").run(id, input.who, input.payer, input.at, input.agent ?? 'claude-code');
  return id;
}

// The newest exchange that is neither done nor failed.
export function openExchange(db: Database, agent: LoginAgent = 'claude-code'): ExchangeRow | undefined {
  const raw = db.query<Raw, [LoginAgent]>(`SELECT ${COLUMNS} FROM login_exchanges WHERE agent = ? AND state IN ('wanted', 'renamed') ORDER BY rowid DESC LIMIT 1`).get(agent);
  return raw === null || raw === undefined ? undefined : toRow(raw);
}

export function markRenamed(db: Database, id: string): void {
  db.query("UPDATE login_exchanges SET state = 'renamed' WHERE exchange_id = ? AND state = 'wanted'").run(id);
}

export function markDone(db: Database, id: string, at: string): void {
  db.query("UPDATE login_exchanges SET state = 'done', ended_at = ? WHERE exchange_id = ? AND state IN ('wanted', 'renamed')").run(at, id);
}

export function markFailed(db: Database, id: string, at: string, reason: string): void {
  db.query("UPDATE login_exchanges SET state = 'failed', ended_at = ?, reason = ? WHERE exchange_id = ? AND state IN ('wanted', 'renamed')").run(at, reason, id);
}

export function listExchanges(db: Database): ExchangeRow[] {
  return db.query<Raw, []>(`SELECT ${COLUMNS} FROM login_exchanges ORDER BY rowid`).all().map(toRow);
}

// Account-only official-client programs have no order or role call. Record
// their process identity so a restart stops them before touching the grant.
export function recordCodexControl(db: Database, operation: 'probe' | 'logout', process: ProcessRecord): string {
  const id = newId('ctl');
  db.query('INSERT INTO codex_control_runs (control_id, operation, process, started_at) VALUES (?, ?, ?, ?)').run(id, operation, JSON.stringify(process), process.startedAt);
  return id;
}

export function endCodexControl(db: Database, id: string, at: string): void {
  db.query('UPDATE codex_control_runs SET ended_at = ? WHERE control_id = ? AND ended_at IS NULL').run(at, id);
}

export function openCodexControls(db: Database): { controlId: string; process: ProcessRecord }[] {
  return db.query<{ control_id: string; process: string }, []>('SELECT control_id, process FROM codex_control_runs WHERE ended_at IS NULL').all()
    .map(row => ({ controlId: row.control_id, process: JSON.parse(row.process) as ProcessRecord }));
}
