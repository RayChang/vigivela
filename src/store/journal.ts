// The journal: every act of a person, as one entry that is never changed or deleted (migration 25). An act that
// changes a record writes its entry in the same transaction, so that both stand or neither; an act that changes
// nothing in the database writes its entry before it takes effect; a run that ends later (a canary run, a try-out)
// writes its entry when it starts, naming the run. A refused act is an entry too, written after its transaction was
// rolled back, in one of its own, and a burst of refusals is bounded (RefusalBound). What an act was refused with is
// masked, and a refused token's value is never in it: the token is never copied out of the request.
import { SCHEMA_VERSION, type JournalCaller, type JournalEntry, type JournalOutcome, type ProvenCaller } from '../core/contracts.ts';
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
  'project.remove',
  'checks.accept',
  'checks.try',
  'checks.stop-trying',
  'policy.accept',
  'canaries.run',
  'canaries.remove',
  'audits.done',
  'config.executor',
  'config.delivery',
  'machine.change',
  'machine.key',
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
  'dashboard.open',
  'order.submit',
  'orders.submit',
  'series.submit',
  'series.go-on',
  'series.add',
  'series.cancel',
  'order.observe',
  'order.push',
  'order.reply',
  'order.approve',
  'order.return',
  'order.cancel',
  'order.retry',
  'order.fail',
  'order.take',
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
  const sql = `SELECT * FROM journal${where.length > 0 ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY at DESC, rowid DESC`;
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
  // What a refusal of this act carries in its payload, where the handler knows it before it can refuse (the coding agent).
  refusedWith: Record<string, unknown> | null = null;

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
    return `person:${this.requester ?? this.caller?.reported?.user ?? 'unknown'}`;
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

// The caller of an entry: what the client reported (null where it reported nothing), and the process the socket proved
// (src/service/peer.ts), or why it is unproven. Where the client reported another uid or pid than the one proved, the
// entry says so (`differs`), and the proven one counts. Null only where neither is known (a test of something else).
export function journalCaller(reported: ReportedCaller | null, peer?: Omit<Extract<ProvenCaller, { uid: number }>, 'differs'> | { unproven: string }): JournalCaller | null {
  if (peer === undefined) return reported === null ? null : { reported };
  if ('unproven' in peer) return { reported, proven: { unproven: peer.unproven } };
  const differs: ('uid' | 'pid')[] = [];
  if (reported?.uid != null && reported.uid !== peer.uid) differs.push('uid');
  if (reported?.pid != null && reported.pid !== peer.pid) differs.push('pid');
  return { reported, proven: { ...peer, differs } };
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
  // The remote of an order's branch could not be looked at, for a reason nobody foresaw.
  'error.request',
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

// --- The service's own story -------------------------------------------------------------------

// The kinds of the entries the service writes of itself that are not errors (spec section 6, "The service's life" and
// "Renewals outside an order"): each is written with the actor `service`.
export const SERVICE_KINDS = [
  // A start: the version, pid and host; each executor's program with its version; the wall and where it came from;
  // the `VIGIVELA_` variables that are set (a value only where it is a path, a mode or an address).
  'service.start',
  // A stop: by a person's act (`shutdown`, which it names), by a signal (which it names), or by the program that ran it.
  'service.stop',
  // A service found at the next start to have ended without a stop, with the time of its last entry.
  'service.ended_without_stop',
  // A start whose version of Vigivela differs from that of the last start, or that applied migrations.
  'service.upgrade',
  // An executor's program that reports another version than the last one seen, at a start or a look.
  'service.program',
  // The wall changed: at a start, from the wall of the last start; at a person's look, from the wall before it.
  'service.wall',
  // A start that finished an exchange of Vigivela's own login which a service that ended left made: the coding agent and
  // the exchange's ID. The orders it let go on carry this entry as their act; the person's act is the exchange's own.
  'login.repaired',
  // A renewal of a login for a try-out or a canary run, which has no order to record it on.
  'service.renewal',
  // The bound of the store of what calls sent and did removed the texts and ways of the oldest closed work: the IDs of
  // the orders, try-outs and canary runs, the number of runs and the bytes freed, never a word of a text (src/store/calls.ts).
  'calls.removed',
] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];

// An entry of the service that is not an error, as the place that has it tells the keeper.
export interface ServiceNote {
  kind: ServiceKind;
  // `done` unless said otherwise; a `failed` one has a code.
  outcome?: 'done' | 'failed';
  code?: string | null;
  message?: string | null;
  projectId?: string | null;
  orderId?: string | null;
  payload: Record<string, unknown>;
}

// Where the service tells its own entries: its errors, and the rest of its story. It never throws.
export interface ServiceSink extends ErrorSink {
  noted(note: ServiceNote): void;
  // A project was removed with its orders: nothing is written of them any more, by any of these IDs.
  forget(ids: readonly string[]): void;
}

// What tells nobody (a test of something else).
export const NO_SERVICE_SINK: ServiceSink = { failed: () => {}, noted: () => {}, forget: () => {} };

// An executor's program as a start or a look found it: its path and the version it reports (null where none was
// found, or it was not asked), and why not.
export interface ProgramSeen {
  executor: string;
  program: string | null;
  version: string | null;
  detail: string | null;
}

// The wall in force, and where it came from: its mode from VIGIVELA_WALL (`variable`) or by default; its directories from
// VIGIVELA_WALL_READ (`environment`), the machine's settings (`machine`) or nowhere.
export interface WallSeen {
  mode: string;
  detail: string | null;
  modeFrom: 'variable' | 'default';
  readFrom: 'environment' | 'machine' | 'none';
  directories: string[];
}

// A `VIGIVELA_` variable that is set, as a start keeps it: its value where it is a path, a mode or an address (an
// address without its user part); else only that it is set. One that a credential reference names is never kept by its
// value, whatever it is.
export type VariableSeen = { kind: 'path' | 'mode' | 'address'; value: string } | { kind: 'credential' | 'address' | 'other'; set: true };

export interface StartVariables {
  variables: Record<string, VariableSeen>;
  // Every variable a credential reference names (`env:<NAME>`), of any name: whether it is set. Never its value.
  credentialVariables: Record<string, boolean>;
}

export interface StartFacts extends StartVariables {
  version: string;
  pid: number;
  host: string;
  // SQLite's user_version before and after the migrations of this start.
  database: { before: number; after: number };
  programs: ProgramSeen[];
  wall: WallSeen;
}

// What a start wrote: its entry, and the version of each executor's program last seen, for the looks that follow.
export interface StartRecord {
  startId: string;
  // The program and version of each executor last seen, this start's included.
  seen: Map<string, { program: string | null; version: string }>;
}

// What the value of each `VIGIVELA_` variable the service knows is: a path (or a list of paths), a mode (a setting, a
// switch, a number), or an address. A variable it does not know is kept only as set: its value could be anything.
const KNOWN_VARIABLES: Record<string, 'path' | 'mode' | 'address'> = {
  VIGIVELA_STATE_DIR: 'path',
  VIGIVELA_RUNTIME_DIR: 'path',
  VIGIVELA_WALL_READ: 'path',
  VIGIVELA_CLAUDE: 'path',
  VIGIVELA_CLAUDE_LOGIN_DIR: 'path',
  VIGIVELA_TEST_EXECUTOR: 'path',
  VIGIVELA_TEST_TURNS_FILE: 'path',
  VIGIVELA_WALL: 'mode',
  VIGIVELA_WALL_PORTS: 'mode',
  VIGIVELA_NO_AUTOSTART: 'mode',
  VIGIVELA_TEST_FAULT: 'mode',
  VIGIVELA_TEST_TIMES: 'mode',
  VIGIVELA_LOGIN_RESERVATION_SECONDS: 'mode',
  VIGIVELA_LOGIN_ASK_MS: 'mode',
  VIGIVELA_MODEL_API_URL: 'address',
};

// The longest value of a variable a start keeps.
const VARIABLE_CHARS = 4096;

// An address without its user part (`<user>` in place of a name and a password); null where it is not an address.
export function addressWithoutUser(value: string): string | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const user = url.username !== '' || url.password !== '' ? '<user>@' : '';
  return masked(`${url.protocol}//${user}${url.host}${url.pathname}${url.search}${url.hash}`).slice(0, VARIABLE_CHARS);
}

// The `VIGIVELA_` variables a start keeps, and the variables the credential references name: whether each is set.
export function startVariables(env: NodeJS.ProcessEnv, referenced: readonly string[]): StartVariables {
  const named = new Set(referenced);
  const variables: Record<string, VariableSeen> = {};
  for (const name of Object.keys(env).filter((n) => n.startsWith('VIGIVELA_')).sort()) {
    const value = env[name];
    if (value === undefined) continue;
    const kind = KNOWN_VARIABLES[name];
    if (named.has(name)) variables[name] = { kind: 'credential', set: true };
    else if (kind === 'address') {
      const address = addressWithoutUser(value);
      variables[name] = address === null ? { kind: 'address', set: true } : { kind: 'address', value: address };
    } else if (kind !== undefined) variables[name] = { kind, value: masked(value).slice(0, VARIABLE_CHARS) };
    else variables[name] = { kind: 'other', set: true };
  }
  const credentialVariables: Record<string, boolean> = {};
  for (const name of [...named].sort()) credentialVariables[name] = env[name] !== undefined;
  return { variables, credentialVariables };
}

// The variables the credential references on record name (`env:<NAME>`): those of the executors projects chose and of
// the machine's default, the earlier ones included, so that a variable once named is never kept by its value.
export function credentialVariablesNamed(db: Database): string[] {
  const rows = db
    .query<{ credential: unknown }, []>(
      `SELECT json_extract(settings, '$.credential') AS credential FROM project_executor_choices WHERE json_valid(settings)
       UNION SELECT json_extract(settings, '$.credential') FROM machine_settings WHERE settings IS NOT NULL AND json_valid(settings)`,
    )
    .all();
  const names = new Set<string>();
  for (const row of rows) {
    if (typeof row.credential === 'string' && row.credential.startsWith('env:')) names.add(row.credential.slice('env:'.length));
  }
  return [...names].sort();
}

interface StartRow {
  entry_id: string;
  at: string;
  payload: string | null;
}

const parsed = (payload: string | null): Record<string, unknown> => {
  try {
    const value: unknown = payload === null ? null : JSON.parse(payload);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

// The version of each executor's program last seen, by the entries of starts and of new programs, newest first.
function programsLastSeen(db: Database): Map<string, { program: string | null; version: string }> {
  const seen = new Map<string, { program: string | null; version: string }>();
  const rows = db
    .query<{ kind: string; payload: string | null }, []>("SELECT kind, payload FROM journal WHERE kind IN ('service.start', 'service.program') ORDER BY at DESC, rowid DESC LIMIT 200")
    .all();
  for (const row of rows) {
    const payload = parsed(row.payload);
    const found: { executor: unknown; program: unknown; version: unknown }[] =
      row.kind === 'service.start'
        ? Array.isArray(payload.programs)
          ? (payload.programs as { executor: unknown; program: unknown; version: unknown }[])
          : []
        : [{ executor: payload.executor, ...((payload.after ?? {}) as { program: unknown; version: unknown }) }];
    for (const p of found) {
      if (typeof p?.executor !== 'string' || typeof p.version !== 'string' || seen.has(p.executor)) continue;
      seen.set(p.executor, { program: typeof p.program === 'string' ? p.program : null, version: p.version });
    }
  }
  return seen;
}

// Two walls are the same where each field is: the order the fields were written in does not count.
const canonical = (value: unknown): string =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? `{${Object.keys(value)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`)
        .join(',')}}`
    : Array.isArray(value)
      ? `[${value.map(canonical).join(',')}]`
      : JSON.stringify(value);
export const sameWall = (a: unknown, b: unknown): boolean => canonical(a) === canonical(b);

// Write what a start finds: the service before it that ended without a stop, an upgrade, the start itself, a program
// that reports another version than the last one seen, and a wall that differs from the last start's. One transaction;
// it throws where it cannot be written, and the service then goes on with a line of its log.
export function recordStart(db: Database, facts: StartFacts, now: () => string): StartRecord {
  return transaction(db, () => {
    const startId = newId('jnl');
    const write = (kind: ServiceKind, payload: Record<string, unknown>, failed?: { code: string; message: string }): void =>
      insertEntry(db, {
        entryId: kind === 'service.start' ? startId : newId('jnl'),
        at: now(),
        kind,
        actor: 'service',
        caller: null,
        projectId: null,
        orderId: null,
        outcome: failed ? 'failed' : 'done',
        code: failed?.code ?? null,
        message: failed?.message ?? null,
        payload,
      });
    const last = db.query<StartRow, []>("SELECT entry_id, at, payload FROM journal WHERE kind = 'service.start' ORDER BY at DESC, rowid DESC LIMIT 1").get();
    const before = last ? parsed(last.payload) : null;
    const seen = programsLastSeen(db);
    if (last) {
      const stopped = db.query<{ n: number }, [string]>("SELECT count(*) AS n FROM journal WHERE kind = 'service.stop' AND json_extract(payload, '$.start') = ?").get(last.entry_id);
      if ((stopped?.n ?? 0) === 0) {
        // Everything after that start was written by that service, which held the lock.
        const lastEntryAt = db.query<{ at: string | null }, [string]>('SELECT max(at) AS at FROM journal WHERE at >= ?').get(last.at)?.at ?? last.at;
        const pid = typeof before?.pid === 'number' ? before.pid : null;
        write(
          'service.ended_without_stop',
          { start: last.entry_id, startedAt: last.at, pid, version: before?.version ?? null, lastEntryAt },
          { code: 'ended_without_stop', message: `The service started at ${last.at}${pid === null ? '' : ` (pid ${pid})`} ended without a stop; its last entry is of ${lastEntryAt}.` },
        );
      }
    }
    const from = typeof before?.version === 'string' ? before.version : null;
    const migrated = facts.database.before > 0 && facts.database.before < facts.database.after;
    if ((last && from !== facts.version) || migrated) write('service.upgrade', { from, to: facts.version, database: facts.database, start: startId });
    write('service.start', { ...facts });
    for (const program of facts.programs) {
      const earlier = seen.get(program.executor);
      if (program.version === null || earlier === undefined || earlier.version === program.version) continue;
      write('service.program', { executor: program.executor, before: earlier, after: { program: program.program, version: program.version }, start: startId });
    }
    if (before && before.wall !== undefined && !sameWall(before.wall, facts.wall)) write('service.wall', { before: before.wall, after: facts.wall, start: startId });
    const latest = new Map(seen);
    for (const program of facts.programs) if (program.version !== null) latest.set(program.executor, { program: program.program, version: program.version });
    return { startId, seen: latest };
  });
}

// The entry of a note of the service.
function noteEntry(note: ServiceNote, at: string): NewEntry {
  const failed = note.outcome === 'failed';
  return {
    entryId: newId('jnl'),
    at,
    kind: note.kind,
    actor: 'service',
    caller: null,
    projectId: note.projectId ?? null,
    orderId: note.orderId ?? null,
    outcome: failed ? 'failed' : 'done',
    code: failed ? (note.code ?? 'failed') : null,
    message: note.message ?? null,
    payload: note.payload,
  };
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
export class JournalKeeper implements ServiceSink {
  private readonly bound: RefusalBound;
  private readonly repeats: RepeatBound;
  private readonly clock: () => number;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private repeatTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;
  // What was removed while this service runs: an error counted before, or an act that ends only now, may still name it.
  private readonly gone = new Set<string>();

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

  // An entry of the service that is not an error. Never throws into the path that has it: where the entry cannot be
  // written, a line of the log says that it is missing.
  noted(note: ServiceNote): void {
    if (this.stopped) return;
    this.writeNote(note);
  }

  forget(ids: readonly string[]): void {
    for (const id of ids) this.gone.add(id);
  }

  private isGone({ projectId, orderId }: { projectId?: string | null; orderId?: string | null }): boolean {
    return this.gone.has(projectId ?? '') || this.gone.has(orderId ?? '');
  }

  private writeNote(note: ServiceNote): void {
    if (this.isGone(note)) return;
    try {
      const db = this.deps.db;
      writeBeside(db, () => insertEntry(db, noteEntry(note, this.deps.now())));
    } catch (failure) {
      this.quietLog(`journal: an entry of the service (${note.kind}) could not be written: ${(failure as Error)?.message ?? String(failure)}`);
    }
  }

  private writeError(error: ServiceError, since: Repeated | null): void {
    if (this.isGone(error)) return;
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
    if (this.stopped || this.isGone(act)) return;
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
          payload: stands ? { act: act.entryId, ...act.refusedWith } : act.refusedWith,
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

  // The service stops: what is counted is written now, then `last` (the stop itself), and nothing after.
  stop(last?: ServiceNote): void {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    if (this.repeatTimer !== undefined) clearTimeout(this.repeatTimer);
    this.repeatTimer = undefined;
    if (!this.stopped) {
      this.flush(this.clock(), true);
      this.flushRepeats(this.clock(), true);
      if (last !== undefined) this.writeNote(last);
    }
    this.stopped = true;
  }
}
