// The renewal of Claude Code's login, the records: the event of an attempt that tells how a renewal ended, and the
// hold on Vigivela's login. The hold is kept by rows that are only added: a "set" row, then a "lift" row. It stands
// while the newest row is a "set". Nothing here decides when a hold is set or lifted; the service does.
import { RENEWAL_EVENT_KIND, type LoginRenewalEvent, type OrderState, type UsageEntry } from '../core/contracts.ts';
import { withFacts } from '../executor/usage-facts.ts';
import { newId } from '../core/ids.ts';
import type { Database } from './database.ts';
import { transaction } from './database.ts';
import { insertEvent, recordUsage } from './engine.ts';

// --- The event of an attempt -------------------------------------------------------------

const EXCERPT_CHARS = 300;

// Words with no key or token in them: the shapes of an API key, a bearer token and a long token-like string.
// The token with dots is tried once in each run of its characters, at the first that is not a dash, and not again at every
// dash: that would take a time that grows with the square of the run.
function withoutSecrets(words: string): string {
  return words
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>')
    .replace(/\bBearer\s+\S+/gi, 'Bearer <key>')
    .replace(/(?<![A-Za-z0-9_-])(-*)[A-Za-z0-9_][A-Za-z0-9_-]{15,}(?:\.[A-Za-z0-9_-]{2,})+/g, '$1<token>')
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, '<token>');
}

export interface RenewalEventInput {
  outcome: LoginRenewalEvent['outcome'];
  programVersion: string | null;
  loginChanged: boolean;
  durationMs: number;
  stderr: string | null;
}

// The excerpt is kept only where the outcome is not renewed or current, cut short and with no key in it.
export function renewalEventPayload(input: RenewalEventInput): LoginRenewalEvent {
  const keep = input.outcome !== 'renewed' && input.outcome !== 'current';
  const excerpt = keep && input.stderr !== null ? withoutSecrets(input.stderr).trim().slice(0, EXCERPT_CHARS) : '';
  return {
    outcome: input.outcome,
    programVersion: input.programVersion,
    loginChanged: input.loginChanged,
    durationMs: input.durationMs,
    stderrExcerpt: excerpt === '' ? null : excerpt,
  };
}

// The event stays in the state the order is in.
export function recordRenewalEvent(db: Database, at: { orderId: string; revision: number; stateVersion: number; state: OrderState }, payload: LoginRenewalEvent, now: string): void {
  insertEvent(db, {
    orderId: at.orderId,
    revision: at.revision,
    stateVersion: at.stateVersion,
    fromState: at.state,
    toState: at.state,
    kind: RENEWAL_EVENT_KIND,
    actor: 'service',
    reason: payload.outcome,
    payload,
    createdAt: now,
  });
}

// --- The hold ---------------------------------------------------------------------------

// What a set names: the order (and attempt) or the try-out whose renewal reached a model, and what it used.
export interface HoldSetCause {
  orderId: string | null;
  attemptId: string | null;
  tryoutId: string | null;
  // The canary run whose judge call's renewal reached a model: it has no order, so its usage stays in the cause.
  canaryRunId?: string | null;
}

// What a lift names: the person, and the order whose retry lifted the hold or the try-out they ran.
export interface HoldLiftBy {
  person: string;
  orderId: string | null;
  tryoutId: string | null;
}

export type HoldRow =
  | { holdId: string; kind: 'set'; at: string; cause: HoldSetCause & { usage: UsageEntry[] } }
  | { holdId: string; kind: 'lift'; at: string; cause: HoldLiftBy };

interface Raw {
  hold_id: string;
  kind: 'set' | 'lift';
  at: string;
  cause: string;
}

const inTransaction = <T>(db: Database, fn: () => T): T => (db.inTransaction ? fn() : transaction(db, fn));

function newest(db: Database): HoldRow | null {
  const raw = db.query<Raw, []>('SELECT hold_id, kind, at, cause FROM login_holds ORDER BY rowid DESC LIMIT 1').get();
  if (!raw) return null;
  const cause = JSON.parse(raw.cause);
  // Entries stored before the four observations existed read them as null.
  if (raw.kind === 'set' && Array.isArray(cause.usage)) cause.usage = cause.usage.map(withFacts);
  return { holdId: raw.hold_id, kind: raw.kind, at: raw.at, cause } as HoldRow;
}

// The hold in force: the newest row where it is a set, else null.
export function activeHold(db: Database): (HoldRow & { kind: 'set' }) | null {
  const row = newest(db);
  return row !== null && row.kind === 'set' ? row : null;
}

// Writes the renewal's usage (under the phase renewal, on the order where there is one; a try-out has no order, so
// its usage stays in the cause and in its own record) and the set row, in one transaction.
export function setHold(db: Database, cause: HoldSetCause, usage: UsageEntry[], now: string): { holdId: string } {
  return inTransaction(db, () => {
    if (cause.orderId !== null) {
      const orderId = cause.orderId;
      for (const entry of usage) recordUsage(db, orderId, cause.attemptId, { ...entry, phase: 'renewal' }, now);
    }
    const holdId = newId('hld');
    const stored = { orderId: cause.orderId, attemptId: cause.attemptId, tryoutId: cause.tryoutId, ...(cause.canaryRunId == null ? {} : { canaryRunId: cause.canaryRunId }), usage: usage.map((u) => ({ ...u, phase: 'renewal' as const })) };
    db.query("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES (?, 'set', ?, ?)").run(holdId, now, JSON.stringify(stored));
    return { holdId };
  });
}

// Writes a lift row and answers true; where no hold stands, writes nothing and answers false.
export function liftHold(db: Database, by: HoldLiftBy, now: string): boolean {
  return inTransaction(db, () => {
    if (activeHold(db) === null) return false;
    db.query("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES (?, 'lift', ?, ?)").run(newId('hld'), now, JSON.stringify({ person: by.person, orderId: by.orderId, tryoutId: by.tryoutId }));
    return true;
  });
}
