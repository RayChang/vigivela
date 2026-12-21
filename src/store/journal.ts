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

// --- The service's own errors ------------------------------------------------------------------

// The kinds of the errors of the service that are entries of the journal (spec section 8, "Its errors"): each is
// written with the actor `service` and the outcome `failed`, beside the line of the log that tells it.
export const ERROR_KINDS = [
  // An error of a request that the service did not foresee (the request's answer is `internal`).
  'error.request',
  // An error nobody foresaw in a step of an order's workflow; the first one sets a second try.
  'error.step',
  // Another worker claimed the step first, or the step was not started (its claim found the order blocked).
  'error.claim_lost',
  'error.step_not_started',
  // A retry the service owes: its timer could not be armed, the retry failed in its timer, it could not be started,
  // or it could not be withdrawn after that.
  'error.retry_not_armed',
  'error.retry_failed',
  'error.retry_not_started',
  'error.retry_not_withdrawn',
  // A process the service could not stop, and what a service that is gone left, found at a start.
  'error.process_not_stopped',
  'error.leftover',
  // A notice to the owner that did not go through, or a look at the orders that failed.
  'error.notice',
  // The wall could not be looked for again, or could not be closed.
  'error.wall_not_looked',
  'error.wall_not_closed',
  // An entry of an executor's usage that did not parse and was dropped, and a call ID repeated with other counts than
  // those on record, which the store ignored.
  'error.usage_dropped',
  'error.usage_repeated',
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

// An error of the service, as the place that met it tells the keeper. `place` says where in the service, with the
// order, attempt, call or block where there is one: with the kind and the first line of the message, it makes two
// errors the same one.
export interface ServiceError {
  kind: ErrorKind;
  place: string;
  // What was thrown, or a sentence.
  error: unknown;
  // The code where what was thrown has none of its own.
  code?: string;
  projectId?: string | null;
  orderId?: string | null;
  // What the entry says besides: the attempt, call, block, run, notice or act it names, and the like.
  payload?: Record<string, unknown>;
}

// Where the places of the service tell their errors. It never throws.
export interface ErrorSink {
  failed(error: ServiceError): void;
}

// What tells nobody: an engine or a notifier made without a keeper (a test of something else).
export const NO_ERROR_SINK: ErrorSink = { failed: () => {} };

// The frames of a stack an entry keeps, and the longest of them.
const STACK_FRAMES = 6;
const FRAME_CHARS = 300;

// The code, message and first frames of the stack of what was thrown. The code is the error's own (a VigivelaError's,
// or a system error's such as ENOSPC), else the one given, else `internal`. Frames are masked here; the code and the
// message are masked where the entry is written.
export function errorParts(error: unknown, fallback = 'internal'): { code: string; message: string; stack: string[] } {
  const own = (error as { code?: unknown } | null)?.code;
  const code = error instanceof VigivelaError ? error.code : typeof own === 'string' && own !== '' ? own : fallback;
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  const raw = error instanceof Error && typeof error.stack === 'string' ? error.stack : '';
  const stack = raw
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('at '))
    .slice(0, STACK_FRAMES)
    .map((line) => masked(line).slice(0, FRAME_CHARS));
  return { code, message, stack };
}

// The first line of a message, by which two errors are the same.
function firstLine(message: string): string {
  return (message.split('\n')[0] ?? '').trim();
}

// The same error counted since its last entry.
export interface Repeated {
  count: number;
  from: string;
  to: string;
}

interface RepeatState {
  writtenAt: number;
  counted: Repeated | null;
  error: ServiceError;
}

// The same error (kind, place and first line) is written at its first occurrence, then at most once in a window of
// `windowMs` (an hour) with the count since: those in between are counted, and written as one entry once the window
// has ended. The times are given, so that a test needs no clock; the window is settable, so that none waits an hour.
export class RepeatBound {
  private readonly seen = new Map<string, RepeatState>();
  readonly windowMs: number;

  constructor(windowMs = 3_600_000) {
    this.windowMs = windowMs;
  }

  static keyOf(error: ServiceError): string {
    return `${error.kind}\n${error.place}\n${firstLine(errorParts(error.error).message)}`;
  }

  // Whether the error at `nowMs` is written ('write', with what was counted of it since its last entry), or counted.
  take(nowMs: number, error: ServiceError): { write: true; since: Repeated | null } | { write: false } {
    const key = RepeatBound.keyOf(error);
    const state = this.seen.get(key);
    if (state === undefined || nowMs >= state.writtenAt + this.windowMs) {
      this.seen.set(key, { writtenAt: nowMs, counted: null, error });
      return { write: true, since: state?.counted ?? null };
    }
    const at = new Date(nowMs).toISOString();
    state.counted = state.counted === null ? { count: 1, from: at, to: at } : { ...state.counted, count: state.counted.count + 1, to: at };
    return { write: false };
  }

  // The errors counted in a window that has ended by `nowMs` (any window, with `all`), each once with its count. A window
  // begins again with that entry. Errors whose window ended with nothing counted are forgotten.
  due(nowMs: number, all = false): { error: ServiceError; since: Repeated }[] {
    const out: { error: ServiceError; since: Repeated }[] = [];
    for (const [key, state] of this.seen) {
      const ended = nowMs >= state.writtenAt + this.windowMs;
      if (state.counted === null) {
        if (ended) this.seen.delete(key);
        continue;
      }
      if (!all && !ended) continue;
      out.push({ error: state.error, since: state.counted });
      this.seen.set(key, { writtenAt: nowMs, counted: null, error: state.error });
    }
    return out;
  }

  // When the first window that holds counted errors ends; null when none are counted.
  endsAt(): number | null {
    let first: number | null = null;
    for (const state of this.seen.values()) {
      if (state.counted === null) continue;
      const ends = state.writtenAt + this.windowMs;
      if (first === null || ends < first) first = ends;
    }
    return first;
  }
}

// Write an entry beside whatever the connection does now: in a transaction of its own, or, inside one that is open (the
// place that met the error is in the middle of one), as a savepoint of it, so that a failure of the entry leaves that
// transaction as it was. An entry written inside a transaction that is rolled back goes with it, as what it tells of does.
function writeBeside(db: Database, write: () => void): void {
  if (!db.inTransaction) {
    transaction(db, write);
    return;
  }
  db.run('SAVEPOINT journal_beside');
  try {
    write();
    db.run('RELEASE journal_beside');
  } catch (error) {
    db.run('ROLLBACK TO journal_beside');
    db.run('RELEASE journal_beside');
    throw error;
  }
}

export interface KeeperDeps {
  db: Database;
  now: () => string;
  log: (message: string) => void;
  bound?: RefusalBound;
  // The clock of the bounds, in milliseconds.
  clock?: () => number;
  // The window in which the same error of the service is written once (an hour); settable for tests.
  repeatWindowMs?: number;
}

// Writes the entries a request's admission and its end call for: the refusals, bounded, and the acts that the
// handler cannot record in a transaction of its own (the login and logout, written where they are dispatched). It is
// also the one keeper of the service's own errors (`failed`), each written once an hour at most.
export class JournalKeeper implements ErrorSink {
  private readonly bound: RefusalBound;
  private readonly repeats: RepeatBound;
  private readonly clock: () => number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private repeatTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  private readonly deps: KeeperDeps;

  constructor(deps: KeeperDeps) {
    this.deps = deps;
    this.bound = deps.bound ?? new RefusalBound();
    this.repeats = new RepeatBound(deps.repeatWindowMs);
    this.clock = deps.clock ?? Date.now;
  }

  // An error of the service: an entry with the actor `service` and the outcome `failed`, unless the same error was
  // written within the hour, when it is counted. Never throws into the path that met the error: where the entry cannot
  // be written, the line of the log that the place wrote stands as before, and a line says that the entry is missing.
  failed(error: ServiceError): void {
    if (this.stopped) return;
    try {
      const nowMs = this.clock();
      // This error first: where its hour has ended it is written itself, with the count since. Then what other errors
      // counted in an hour that has ended.
      const taken = this.repeats.take(nowMs, error);
      if (taken.write) this.writeError(error, taken.since);
      this.flushRepeats(nowMs, false);
      if (!taken.write) this.armRepeats();
    } catch (failure) {
      this.quietLog(`journal: an error of the service (${error.kind}) could not be written: ${(failure as Error)?.message ?? String(failure)}`);
    }
  }

  private writeError(error: ServiceError, since: Repeated | null): void {
    const parts = errorParts(error.error, error.code);
    const db = this.deps.db;
    writeBeside(db, () =>
      insertEntry(db, {
        entryId: newId('jnl'),
        at: this.deps.now(),
        kind: error.kind,
        actor: 'service',
        caller: null,
        projectId: error.projectId ?? null,
        orderId: error.orderId ?? null,
        outcome: 'failed',
        code: parts.code,
        message: parts.message,
        payload: { place: error.place, ...(error.payload ?? {}), stack: parts.stack, ...(since === null ? {} : { repeats: since }) },
      }),
    );
  }

  // Write the errors counted in a window that has ended (all of them, with `all`), each as one entry with its count.
  flushRepeats(nowMs: number = this.clock(), all = false): void {
    for (const { error, since } of this.repeats.due(nowMs, all)) {
      try {
        this.writeError(error, since);
      } catch (failure) {
        this.quietLog(`journal: ${since.count} repeat(s) of an error of the service (${error.kind}) could not be written: ${(failure as Error)?.message ?? String(failure)}`);
      }
    }
  }

  // The counted errors are written when their window ends, even if the error does not come again.
  private armRepeats(): void {
    if (this.repeatTimer !== undefined) return;
    const ends = this.repeats.endsAt();
    if (ends === null) return;
    this.repeatTimer = setTimeout(() => {
      this.repeatTimer = undefined;
      if (this.stopped) return;
      this.flushRepeats();
      this.armRepeats();
    }, Math.max(0, ends - this.clock()));
    this.repeatTimer.unref?.();
  }

  // A line of the log that cannot itself become a failure of the path.
  private quietLog(message: string): void {
    try {
      this.deps.log(message);
    } catch {
      // Nothing is left to tell it with.
    }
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
    if (this.repeatTimer !== undefined) clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
    this.flush(this.clock(), true);
    this.flushRepeats(this.clock(), true);
    this.stopped = true;
  }
}
