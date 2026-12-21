// The journal: every act of a person, as one entry that is never changed or deleted (migration 25). An act that
// changes a record writes its entry in the same transaction, so that both stand or neither; an act that changes
// nothing in the database writes its entry before it takes effect; a run that ends later (a canary run, a try-out)
// writes its entry when it starts, naming the run. A refused act is an entry too, written after its transaction was
// rolled back, in one of its own, and a burst of refusals is bounded (RefusalBound). What an act was refused with is
// masked, and a refused token's value is never in it: the token is never copied out of the request.
import { SCHEMA_VERSION, type JournalCaller, type JournalEntry, type JournalOutcome } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import type { Interface, ReportedCaller, RpcMethod } from '../core/protocol.ts';
import { VERSION } from '../core/version.ts';
import { masked } from '../executor/masking.ts';
import { transaction, type Database } from './database.ts';

// The kinds of a person's act: every method of the protocol that does more than read (src/core/protocol.ts,
// READ_METHODS). `project.init` is one only when it accepts; its preview reads. A method added later is one of these,
// unless it is put among the reads: a unit test compares the two lists.
export const ACT_KINDS = [
  'shutdown',
  'project.init',
  'checks.accept',
  'policy.accept',
  'canaries.run',
  'canaries.remove',
  'audits.done',
  'config.executor',
  'machine.change',
  'wall.look',
  'login.prepare',
  'login.check',
  'login.replace',
  'login.exchange',
  'login.cancel',
  'logout.prepare',
  'logout.run',
  'logout.state',
  'logout.cancel',
  'tryout.run',
  'order.submit',
  'order.observe',
  'order.reply',
  'order.approve',
  'order.return',
  'order.cancel',
  'order.retry',
  'order.fail',
  'order.revoke',
] as const satisfies readonly RpcMethod[];
export type ActKind = (typeof ACT_KINDS)[number];

// The entry that stands for the refusals of a minute that were counted and not written one by one.
export const COUNTED_KIND = 'refusals';

export function isActKind(method: string): method is ActKind {
  return (ACT_KINDS as readonly string[]).includes(method);
}

// The longest message an entry keeps.
const MESSAGE_CHARS = 2000;

export interface NewEntry {
  entryId: string;
  at: string;
  kind: string;
  actor: string;
  caller: JournalCaller | null;
  projectId: string | null;
  orderId: string | null;
  outcome: JournalOutcome;
  code: string | null;
  message: string | null;
  payload: unknown;
}

// Write one entry. The code and the message are masked here, whoever wrote them. Call inside a transaction.
export function insertEntry(db: Database, e: NewEntry): void {
  db.query(
    `INSERT INTO journal (entry_id, at, version, kind, actor, caller, project_id, order_id, outcome, code, message, payload)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    e.entryId,
    e.at,
    VERSION,
    e.kind,
    e.actor,
    e.caller === null ? null : JSON.stringify(e.caller),
    e.projectId,
    e.orderId,
    e.outcome,
    e.code === null ? null : masked(e.code).slice(0, 64),
    e.message === null ? null : masked(e.message).slice(0, MESSAGE_CHARS),
    e.payload === undefined || e.payload === null ? null : JSON.stringify(e.payload),
  );
}

interface RawEntry {
  entry_id: string;
  at: string;
  version: string;
  kind: string;
  actor: string;
  caller: string | null;
  project_id: string | null;
  order_id: string | null;
  outcome: string;
  code: string | null;
  message: string | null;
  payload: string | null;
}

function toEntry(r: RawEntry): JournalEntry {
  const outcome: JournalOutcome = r.outcome === 'refused' ? 'refused' : r.outcome === 'failed' ? 'failed' : 'done';
  return {
    schemaVersion: SCHEMA_VERSION,
    entryId: r.entry_id,
    at: r.at,
    version: r.version,
    kind: r.kind,
    actor: r.actor,
    // Written by the service from a validated caller header.
    caller: r.caller === null ? null : (JSON.parse(r.caller) as JournalCaller),
    projectId: r.project_id,
    orderId: r.order_id,
    outcome,
    code: r.code,
    message: r.message,
    payload: r.payload === null ? null : (JSON.parse(r.payload) as unknown),
  };
}

export function getEntry(db: Database, entryId: string): JournalEntry | undefined {
  const row = db.query<RawEntry, [string]>('SELECT * FROM journal WHERE entry_id = ?').get(entryId);
  return row ? toEntry(row) : undefined;
}

// The entries, newest first: all of them, or those of a project, of an order, or since a time (ISO 8601, UTC).
export function listEntries(db: Database, filter: { projectId?: string | null; orderId?: string | null; since?: string | null } = {}): JournalEntry[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.projectId) {
    where.push('project_id = ?');
    params.push(filter.projectId);
  }
  if (filter.orderId) {
    where.push('order_id = ?');
    params.push(filter.orderId);
  }
  if (filter.since) {
    where.push('at >= ?');
    params.push(filter.since);
  }
  const sql = `SELECT * FROM journal${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, entry_id DESC`;
  return db.query<RawEntry, string[]>(sql).all(...params).map(toEntry);
}

// The caller of each entry named, for the interventions of a report.
export function callerOf(db: Database, entryId: string): JournalCaller | null {
  const row = db.query<{ caller: string | null }, [string]>('SELECT caller FROM journal WHERE entry_id = ?').get(entryId);
  return row?.caller ? (JSON.parse(row.caller) as JournalCaller) : null;
}

// --- An act under way --------------------------------------------------------------------------

// A person's act as the service takes it in: its entry's ID, its kind, the caller the client reported, and what the
// handler learns of it on the way (the requester it names, its project and order). `record` writes its entry as
// done; where the act is refused instead, the keeper writes it as refused, with what was learnt by then.
export class Act {
  readonly entryId = newId('jnl');
  // Whether the request presented the token of this run: a request that did not is recorded with the actor `unknown`.
  admitted = false;
  via: Interface | null = null;
  requester: string | null = null;
  projectId: string | null = null;
  orderId: string | null = null;

  readonly kind: ActKind;
  readonly caller: JournalCaller | null;
  private readonly now: () => string;

  constructor(kind: ActKind, caller: JournalCaller | null, now: () => string) {
    this.kind = kind;
    this.caller = caller;
    this.now = now;
  }

  // Named as events name actors. An act whose parameters name nobody is named by the caller's name.
  actor(): string {
    if (!this.admitted) return 'unknown';
    return `person:${this.requester ?? this.caller?.reported.user ?? 'unknown'}`;
  }

  // Write the act's entry as done, with what it changed. Call inside the transaction of what it changed, so that both
  // stand or neither; for an act that changes nothing in the database, before it takes effect.
  record(db: Database, payload: unknown, where: { projectId?: string | null; orderId?: string | null } = {}): void {
    if (where.projectId !== undefined) this.projectId = where.projectId;
    if (where.orderId !== undefined) this.orderId = where.orderId;
    insertEntry(db, {
      entryId: this.entryId,
      at: this.now(),
      kind: this.kind,
      actor: this.actor(),
      caller: this.caller,
      projectId: this.projectId,
      orderId: this.orderId,
      outcome: 'done',
      code: null,
      message: null,
      payload,
    });
  }
}

// The caller of an entry, from what the client reported; null where it reported nothing.
export function journalCaller(reported: ReportedCaller | null): JournalCaller | null {
  return reported === null ? null : { reported };
}

// --- Refusals ----------------------------------------------------------------------------------

// What was counted in a window and not written one by one.
export interface Counted {
  count: number;
  from: string;
  to: string;
  kinds: Record<string, number>;
  codes: Record<string, number>;
}

// At most `perMinute` refusals in a window of `windowMs` are written one by one; the rest are counted, and written
// as one entry once the window has ended. A window begins with the first refusal after the last one ended. The
// times are given, so that a test needs no clock.
export class RefusalBound {
  private start: number | null = null;
  private written = 0;
  private counted: Counted | null = null;

  readonly perMinute: number;
  readonly windowMs: number;

  constructor(perMinute = 60, windowMs = 60_000) {
    this.perMinute = perMinute;
    this.windowMs = windowMs;
  }

  // Whether a refusal at `nowMs` is written by itself, or only counted. Take what is due first.
  take(nowMs: number, kind: string, code: string): 'write' | 'count' {
    if (this.start === null || nowMs >= this.start + this.windowMs) {
      this.start = nowMs;
      this.written = 0;
    }
    if (this.written < this.perMinute) {
      this.written += 1;
      return 'write';
    }
    const at = new Date(nowMs).toISOString();
    const c = (this.counted ??= { count: 0, from: at, to: at, kinds: {}, codes: {} });
    c.count += 1;
    c.to = at;
    c.kinds[kind] = (c.kinds[kind] ?? 0) + 1;
    c.codes[code] = (c.codes[code] ?? 0) + 1;
    return 'count';
  }

  // The refusals counted in a window that has ended by `nowMs` (any window, with `all`), once; null when there are none.
  due(nowMs: number, all = false): Counted | null {
    if (this.counted === null) return null;
    if (!all && this.start !== null && nowMs < this.start + this.windowMs) return null;
    const out = this.counted;
    this.counted = null;
    return out;
  }

  // When the window that holds counted refusals ends; null when none are counted.
  endsAt(): number | null {
    return this.counted === null || this.start === null ? null : this.start + this.windowMs;
  }
}

export interface KeeperDeps {
  db: Database;
  now: () => string;
  log: (message: string) => void;
  bound?: RefusalBound;
  // The clock of the bound, in milliseconds.
  clock?: () => number;
}

// Writes the entries a request's admission and its end call for: the refusals, bounded, and the acts that the
// handler cannot record in a transaction of its own (the login and logout, written where they are dispatched).
export class JournalKeeper {
  private readonly bound: RefusalBound;
  private readonly clock: () => number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  private readonly deps: KeeperDeps;

  constructor(deps: KeeperDeps) {
    this.deps = deps;
    this.bound = deps.bound ?? new RefusalBound();
    this.clock = deps.clock ?? Date.now;
  }

  open(kind: ActKind, caller: JournalCaller | null): Act {
    return new Act(kind, caller, this.deps.now);
  }

  // Write an act's entry as done in a transaction of its own (an act whose handler records nothing itself).
  done(act: Act, payload: unknown): void {
    transaction(this.deps.db, () => act.record(this.deps.db, payload));
  }

  // The act was refused, or failed. Its transaction was rolled back; this writes the entry in one of its own. Where
  // the act's own entry stands already (it was written before the act took effect, or when its run started), the
  // refusal is an entry of its own that names it. A refusal past the bound is counted. Never throws.
  refused(act: Act, error: unknown): void {
    if (this.stopped) return;
    const known = error instanceof VigivelaError;
    const code = known ? error.code : 'internal';
    const message = known ? error.message : `Internal service error: ${(error as Error)?.message ?? String(error)}`;
    try {
      const nowMs = this.clock();
      this.flush(nowMs, false);
      if (known && this.bound.take(nowMs, act.kind, code) === 'count') {
        this.arm();
        return;
      }
      const db = this.deps.db;
      transaction(db, () => {
        const stands = getEntry(db, act.entryId) !== undefined;
        insertEntry(db, {
          entryId: stands ? newId('jnl') : act.entryId,
          at: this.deps.now(),
          kind: act.kind,
          actor: act.actor(),
          caller: act.caller,
          projectId: act.projectId,
          orderId: act.orderId,
          outcome: known ? 'refused' : 'failed',
          code,
          message,
          payload: stands ? { act: act.entryId } : null,
        });
      });
    } catch (failure) {
      this.deps.log(`journal: the refusal of ${act.kind} could not be written: ${(failure as Error).message}`);
    }
  }

  // Write the refusals counted in a window that has ended (all of them, with `all`) as one entry.
  flush(nowMs: number = this.clock(), all = false): void {
    const counted = this.bound.due(nowMs, all);
    if (counted === null) return;
    try {
      transaction(this.deps.db, () =>
        insertEntry(this.deps.db, {
          entryId: newId('jnl'),
          at: this.deps.now(),
          kind: COUNTED_KIND,
          actor: 'unknown',
          caller: null,
          projectId: null,
          orderId: null,
          outcome: 'refused',
          code: 'counted',
          message: `${counted.count} more refusal(s) between ${counted.from} and ${counted.to}, past ${this.bound.perMinute} in a minute, were counted and not written one by one.`,
          payload: counted,
        }),
      );
    } catch (failure) {
      this.deps.log(`journal: ${counted.count} counted refusal(s) could not be written: ${(failure as Error).message}`);
    }
  }

  // The counted refusals are written when their window ends, even if no refusal follows.
  private arm(): void {
    if (this.timer !== undefined) return;
    const ends = this.bound.endsAt();
    if (ends === null) return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (!this.stopped) this.flush();
    }, Math.max(0, ends - this.clock()));
    this.timer.unref?.();
  }

  // The service stops: what is counted is written now, and nothing after.
  stop(): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.flush(this.clock(), true);
    this.stopped = true;
  }
}
