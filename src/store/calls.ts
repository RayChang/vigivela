// What each call of an executor was sent and what the agent did on the way (the audit trail, slice 3; migration 29). The
// one place that writes and reads `call_texts` and `call_runs`.
//
// A text is kept once per digest of the text as kept: masked as an answer the service could not read is masked, with
// each document given as context already in place of its path and digest (the adapter renders it so), and compressed.
// It is written when a run starts, so a call that is stopped, times out or fails keeps what it was sent. The way of each
// run (the agent's messages, its tool calls, and of each result its size and whether it failed) is held in memory and
// written once, when the call settles, however it ended; a call keeps at most `wayBytes` of way across all its runs, and
// past that its steps are counted and not kept. After each write the store is held to `storeBytes`: past it, the texts
// and ways of the oldest closed work go first (orders by the time they closed; try-outs and canary runs once ended, by
// that time, among them), one journal entry says which, and open work is never removed.
//
// Nothing of a text or a way goes to a log line, an error message, `status`, or any judging role.
import type { CallRunView, CallStep } from '../core/contracts.ts';
import { newId } from '../core/ids.ts';
import { testTimes } from '../core/test-times.ts';
import { digestOf } from '../core/workspace.ts';
import type { CallRecorder } from '../executor/adapter.ts';
import { masked } from '../executor/masking.ts';
import { transaction, type Database } from './database.ts';
import { insertEntry } from './journal.ts';

export type CallKind = 'attempt' | 'role_call' | 'tryout' | 'canary';

// The call whose runs are kept: its kind and ID, and the order it belongs to (null for a try-out or a canary run).
export interface CallOwner {
  kind: CallKind;
  id: string;
  orderId: string | null;
}

export interface CallBounds {
  // The way a call keeps across all its runs, in bytes, as kept (masked JSON lines).
  wayBytes: number;
  // What the store keeps on a machine, in bytes, as stored (compressed texts and ways of the runs not removed).
  storeBytes: number;
}

export const DEFAULT_CALL_BOUNDS: CallBounds = { wayBytes: 4 * 1024 * 1024, storeBytes: 2 * 1024 * 1024 * 1024 };

// The bounds the service keeps to: the product's, unless a drill set smaller ones (src/core/test-times.ts).
export function callBounds(env: NodeJS.ProcessEnv): CallBounds {
  const times = testTimes(env);
  return { wayBytes: times.call_way_bytes ?? DEFAULT_CALL_BOUNDS.wayBytes, storeBytes: times.call_store_bytes ?? DEFAULT_CALL_BOUNDS.storeBytes };
}

export interface OpenCall {
  // What the adapter is given with the call.
  record: CallRecorder;
  // Write the way of every run of the call that has not been written. Once is enough; later calls do nothing.
  settle(): void;
}

interface Run {
  runId: string;
  lines: string[];
  bytes: number;
  dropped: number;
}

const OWNER_TABLE: Record<Exclude<CallKind, 'canary'>, { table: string; key: string }> = {
  attempt: { table: 'attempts', key: 'attempt_id' },
  role_call: { table: 'role_calls', key: 'call_id' },
  tryout: { table: 'tryouts', key: 'tryout_id' },
};

// A transaction of its own, or a savepoint where the caller is already in one: what is written here is all or nothing.
function within(db: Database, write: () => void): void {
  if (!db.inTransaction) {
    transaction(db, write);
    return;
  }
  db.run('SAVEPOINT call_record');
  try {
    write();
    db.run('RELEASE call_record');
  } catch (error) {
    db.run('ROLLBACK TO call_record');
    db.run('RELEASE call_record');
    throw error;
  }
}

const gzip = (text: string): Uint8Array<ArrayBuffer> => Bun.gzipSync(new TextEncoder().encode(text));
const gunzip = (bytes: Uint8Array<ArrayBuffer>): string => new TextDecoder().decode(Bun.gunzipSync(bytes));

// A step as it is kept: its words masked. The size and the failure of a result are numbers and kept as they are.
function keptStep(step: CallStep): CallStep {
  switch (step.kind) {
    case 'message':
      return { kind: 'message', text: masked(step.text) };
    case 'tool_call':
      return { kind: 'tool_call', id: masked(step.id), name: masked(step.name), input: masked(step.input) };
    case 'tool_result':
      return { kind: 'tool_result', id: masked(step.id), bytes: step.bytes, failed: step.failed };
  }
}

// Open the record of one call. `failed` is told of a write that failed (with the database's own message, which holds
// nothing of the text); the call goes on.
export function openCall(db: Database, owner: CallOwner, options: { bounds: CallBounds; now: () => string; failed: (error: unknown) => void }): OpenCall {
  const { bounds, now, failed } = options;
  const runs: Run[] = [];
  let keptBytes = 0;
  let full = false;
  let settled = false;
  const guard = (write: () => void): void => {
    try {
      write();
    } catch (error) {
      failed(error);
    }
  };
  const record: CallRecorder = {
    sent: (text) => {
      if (settled) return;
      const run: Run = { runId: newId('crn'), lines: [], bytes: 0, dropped: 0 };
      runs.push(run);
      guard(() => {
        const kept = masked(text);
        const digest = digestOf(kept);
        const stored = gzip(kept);
        const at = now();
        within(db, () => {
          db.query('INSERT OR IGNORE INTO call_texts (digest, text, bytes, stored_bytes) VALUES (?, ?, ?, ?)').run(digest, stored, Buffer.byteLength(kept), stored.byteLength);
          const place = (db.query<{ n: number }, [string, string]>('SELECT COALESCE(MAX(place), 0) + 1 AS n FROM call_runs WHERE call_kind = ? AND call_id = ?').get(owner.kind, owner.id)?.n ?? 1);
          db.query('INSERT INTO call_runs (run_id, call_kind, call_id, order_id, place, sent_digest, started_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(run.runId, owner.kind, owner.id, owner.orderId, place, digest, at);
          if (owner.kind === 'canary') {
            db.query("UPDATE canary_runs SET sent_digests = json_insert(COALESCE(sent_digests, '[]'), '$[#]', ?) WHERE run_id = ?").run(digest, owner.id);
          } else if (place === 1) {
            const { table, key } = OWNER_TABLE[owner.kind];
            db.query(`UPDATE ${table} SET sent_digest = ? WHERE ${key} = ? AND sent_digest IS NULL`).run(digest, owner.id);
          }
          holdBound(db, bounds.storeBytes, at);
        });
      });
    },
    step: (step) => {
      const run = runs.at(-1);
      if (settled || run === undefined) return;
      if (full) {
        run.dropped += 1;
        return;
      }
      const line = `${JSON.stringify(keptStep(step))}\n`;
      const bytes = Buffer.byteLength(line);
      // From the first step that does not fit, every step is counted and none is kept: the way is whole up to a point.
      if (keptBytes + bytes > bounds.wayBytes) {
        full = true;
        run.dropped += 1;
        return;
      }
      keptBytes += bytes;
      run.lines.push(line);
      run.bytes += bytes;
    },
  };
  const settle = (): void => {
    if (settled) return;
    settled = true;
    if (runs.length === 0) return;
    guard(() => {
      const at = now();
      within(db, () => {
        for (const run of runs) {
          const way = gzip(run.lines.join(''));
          db.query('UPDATE call_runs SET way = ?, way_bytes = ?, way_stored_bytes = ?, steps_dropped = ?, ended_at = ? WHERE run_id = ? AND ended_at IS NULL AND removed_at IS NULL').run(
            way,
            run.bytes,
            way.byteLength,
            run.dropped,
            at,
            run.runId,
          );
        }
        holdBound(db, bounds.storeBytes, at);
      });
    });
  };
  return { record, settle };
}

// What the store holds now, in bytes as stored: every text, and the ways of the runs not removed.
export function storedCallBytes(db: Database): number {
  const texts = db.query<{ n: number }, []>('SELECT COALESCE(SUM(stored_bytes), 0) AS n FROM call_texts').get()?.n ?? 0;
  const ways = db.query<{ n: number }, []>('SELECT COALESCE(SUM(way_stored_bytes), 0) AS n FROM call_runs WHERE removed_at IS NULL').get()?.n ?? 0;
  return texts + ways;
}

// Hold the store to its bound, in a transaction of its own.
export function enforceCallBound(db: Database, storeBytes: number, now: () => string): void {
  within(db, () => holdBound(db, storeBytes, now()));
}

interface Candidate {
  kind: 'order' | 'tryout' | 'canary';
  id: string;
}

// Inside a transaction: past the bound, remove the texts and ways of the oldest closed work until the store is within it.
// One journal entry names everything one pass removed. Where only open work is left, nothing is removed.
function holdBound(db: Database, storeBytes: number, at: string): void {
  let total = storedCallBytes(db);
  if (total <= storeBytes) return;
  // Closed work that still holds a run not removed, oldest first.
  const candidates = db
    .query<Candidate & { closed: string }, []>(
      `SELECT kind, id, closed FROM (
         SELECT 'order' AS kind, o.order_id AS id, o.closed_at AS closed FROM orders o
           WHERE o.closed_at IS NOT NULL AND EXISTS (SELECT 1 FROM call_runs r WHERE r.order_id = o.order_id AND r.removed_at IS NULL)
         UNION ALL
         SELECT 'tryout', t.tryout_id, t.ended_at FROM tryouts t
           WHERE t.ended_at IS NOT NULL AND EXISTS (SELECT 1 FROM call_runs r WHERE r.call_kind = 'tryout' AND r.call_id = t.tryout_id AND r.removed_at IS NULL)
         UNION ALL
         SELECT 'canary', c.run_id, c.ended_at FROM canary_runs c
           WHERE c.ended_at IS NOT NULL AND EXISTS (SELECT 1 FROM call_runs r WHERE r.call_kind = 'canary' AND r.call_id = c.run_id AND r.removed_at IS NULL)
       ) ORDER BY closed, id`,
    )
    .all();
  if (candidates.length === 0) return;
  // What each text weighs, and how many runs not removed name it.
  const textBytes = new Map<string, number>();
  for (const t of db.query<{ digest: string; stored_bytes: number }, []>('SELECT digest, stored_bytes FROM call_texts').all()) textBytes.set(t.digest, t.stored_bytes);
  const named = new Map<string, number>();
  for (const r of db.query<{ sent_digest: string; n: number }, []>('SELECT sent_digest, COUNT(*) AS n FROM call_runs WHERE removed_at IS NULL GROUP BY sent_digest').all()) named.set(r.sent_digest, r.n);
  const runsOf = (c: Candidate): { run_id: string; sent_digest: string; way_stored_bytes: number | null }[] =>
    c.kind === 'order'
      ? db.query<{ run_id: string; sent_digest: string; way_stored_bytes: number | null }, [string]>('SELECT run_id, sent_digest, way_stored_bytes FROM call_runs WHERE order_id = ? AND removed_at IS NULL').all(c.id)
      : db
          .query<{ run_id: string; sent_digest: string; way_stored_bytes: number | null }, [string, string]>('SELECT run_id, sent_digest, way_stored_bytes FROM call_runs WHERE call_kind = ? AND call_id = ? AND removed_at IS NULL')
          .all(c.kind === 'tryout' ? 'tryout' : 'canary', c.id);
  const removed: Candidate[] = [];
  const runIds: string[] = [];
  const gone = new Set<string>();
  let freed = 0;
  for (const c of candidates) {
    if (total <= storeBytes) break;
    let bytes = 0;
    for (const run of runsOf(c)) {
      runIds.push(run.run_id);
      bytes += run.way_stored_bytes ?? 0;
      const left = (named.get(run.sent_digest) ?? 0) - 1;
      named.set(run.sent_digest, left);
      if (left === 0) {
        gone.add(run.sent_digest);
        bytes += textBytes.get(run.sent_digest) ?? 0;
      }
    }
    removed.push(c);
    freed += bytes;
    total -= bytes;
  }
  const entryId = newId('jnl');
  insertEntry(db, {
    entryId,
    at,
    kind: 'calls.removed',
    actor: 'service',
    caller: null,
    projectId: null,
    orderId: null,
    outcome: 'done',
    code: null,
    message: null,
    payload: {
      orders: removed.filter((c) => c.kind === 'order').map((c) => c.id),
      tryouts: removed.filter((c) => c.kind === 'tryout').map((c) => c.id),
      canaryRuns: removed.filter((c) => c.kind === 'canary').map((c) => c.id),
      runs: runIds.length,
      bytesFreed: freed,
    },
  });
  const mark = db.query('UPDATE call_runs SET way = NULL, removed_at = ?, removed_entry = ? WHERE run_id = ?');
  for (const runId of runIds) mark.run(at, entryId, runId);
  const drop = db.query('DELETE FROM call_texts WHERE digest = ?');
  for (const digest of gone) drop.run(digest);
}

// --- Reading --------------------------------------------------------------------------------------

// One run as the store holds it, its text and its way read back.
export interface StoredRun {
  runId: string;
  kind: CallKind;
  callId: string;
  orderId: string | null;
  place: number;
  sentDigest: string;
  // Null once removed.
  text: string | null;
  // Null once removed, or where the call never settled.
  way: CallStep[] | null;
  wayBytes: number | null;
  wayStoredBytes: number | null;
  stepsNotKept: number | null;
  startedAt: string;
  endedAt: string | null;
  removed: { at: string; entryId: string } | null;
}

interface RawRun {
  run_id: string;
  call_kind: CallKind;
  call_id: string;
  order_id: string | null;
  place: number;
  sent_digest: string;
  way: Uint8Array<ArrayBuffer> | null;
  way_bytes: number | null;
  way_stored_bytes: number | null;
  steps_dropped: number | null;
  started_at: string;
  ended_at: string | null;
  removed_at: string | null;
  removed_entry: string | null;
  text: Uint8Array<ArrayBuffer> | null;
}

const RUN_COLUMNS = `r.run_id, r.call_kind, r.call_id, r.order_id, r.place, r.sent_digest, r.way, r.way_bytes, r.way_stored_bytes,
  r.steps_dropped, r.started_at, r.ended_at, r.removed_at, r.removed_entry, t.text`;

function toRun(r: RawRun): StoredRun {
  const removed = r.removed_at !== null && r.removed_entry !== null ? { at: r.removed_at, entryId: r.removed_entry } : null;
  return {
    runId: r.run_id,
    kind: r.call_kind,
    callId: r.call_id,
    orderId: r.order_id,
    place: r.place,
    sentDigest: r.sent_digest,
    text: removed !== null || r.text === null ? null : gunzip(r.text),
    way: removed !== null || r.way === null ? null : gunzip(r.way).split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as CallStep),
    wayBytes: r.way_bytes,
    wayStoredBytes: r.way_stored_bytes,
    stepsNotKept: r.steps_dropped,
    startedAt: r.started_at,
    endedAt: r.ended_at,
    removed,
  };
}

// Every run of one call, in its order.
export function readRuns(db: Database, kind: CallKind, callId: string): StoredRun[] {
  return db
    .query<RawRun, [string, string]>(`SELECT ${RUN_COLUMNS} FROM call_runs r LEFT JOIN call_texts t ON t.digest = r.sent_digest WHERE r.call_kind = ? AND r.call_id = ? ORDER BY r.place`)
    .all(kind, callId)
    .map(toRun);
}

const ROLE_OF: Record<string, CallRunView['role']> = { intake: 'worker', execute: 'worker', negotiate: 'evaluator', judge: 'evaluator', arbitrate: 'arbiter', resolve: 'resolver' };

// Each run of an order's calls (its attempts and its role calls), in time order, as `order.calls` shows them.
export function readOrderCalls(db: Database, orderId: string): CallRunView[] {
  return db
    .query<RawRun & { purpose: string | null }, [string]>(
      `SELECT ${RUN_COLUMNS}, COALESCE(a.purpose, c.purpose) AS purpose
         FROM call_runs r
         LEFT JOIN call_texts t ON t.digest = r.sent_digest
         LEFT JOIN attempts a ON r.call_kind = 'attempt' AND a.attempt_id = r.call_id
         LEFT JOIN role_calls c ON r.call_kind = 'role_call' AND c.call_id = r.call_id
        WHERE r.order_id = ? AND r.call_kind IN ('attempt', 'role_call')
        ORDER BY r.started_at, r.rowid`,
    )
    .all(orderId)
    .map((raw) => {
      const run = toRun(raw);
      const purpose = raw.purpose ?? 'unknown';
      return {
        kind: run.kind === 'attempt' ? 'attempt' : 'role_call',
        callId: run.callId,
        purpose,
        role: ROLE_OF[purpose] ?? (run.kind === 'attempt' ? 'worker' : 'evaluator'),
        run: run.place,
        startedAt: run.startedAt,
        endedAt: run.endedAt,
        sentDigest: run.sentDigest,
        text: run.text,
        removed: run.removed,
        way: run.way,
        wayBytes: run.wayBytes,
        stepsNotKept: run.stepsNotKept,
      };
    });
}
