// The store of what each call of an executor was sent and what the agent did on the way (the audit trail, slice 3):
// a text kept once per digest, masked and compressed; the way of each run, held to its bound and counted past it; the
// bound of the whole store, which removes the oldest closed work first and says so in the journal; and the reader.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { digestOf } from '../../src/core/workspace.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { listEntries } from '../../src/store/journal.ts';
import { finishRoleCall, insertRoleCall, listRoleCalls, openRoleCall } from '../../src/store/roles.ts';
import { enforceCallBound, openCall, readOrderCalls, readRuns, storedCallBytes, type CallKind } from '../../src/store/calls.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const AT = '2026-12-22T09:00:00.000Z';
const at = (minute: number): string => new Date(Date.parse(AT) + minute * 60_000).toISOString();
const BIG = { wayBytes: 4 * 1024 * 1024, storeBytes: 2 * 1024 * 1024 * 1024 };

async function freshDb(): Promise<Database> {
  const db = openDatabase(join(await makeTempDir('vgv-calls-'), 'test.db'));
  db.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', ?, ?)", [AT, AT]);
  return db;
}

// An order, closed at the given time or open.
function order(db: Database, orderId: string, closedAt: string | null): void {
  db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at, closed_at) VALUES (?, 'prj_1', 1, 1, ?, 'direct', 'cli', 'Write it.', ?, ?, ?)",
    [orderId, closedAt === null ? 'running' : 'closed', AT, AT, closedAt],
  );
}
function attempt(db: Database, attemptId: string, orderId: string, number: number, purpose: 'intake' | 'execute' = 'intake'): void {
  db.run(
    "INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, executor, executor_version, context_versions, started_at) VALUES (?, ?, 1, ?, ?, 'claude-code', '9.9.9', '[]', ?)",
    [attemptId, orderId, purpose, number, AT],
  );
}
function roleCall(db: Database, callId: string, orderId: string): void {
  db.run(
    "INSERT INTO role_calls (call_id, order_id, revision, purpose, number, executor, executor_version, input_digest, started_at) VALUES (?, ?, 1, 'negotiate', 1, 'claude-code', '9.9.9', 'sha256:0', ?)",
    [callId, orderId, AT],
  );
}
// The calls of the two looks at one result may both be under way: what a person is told is when the first began.
test('of two calls of one role under way at once, the one that began first is the one a person is told of', async () => {
  const db = await freshDb();
  order(db, 'ord_1', null);
  for (const [n, startedAt] of [[2, at(1)], [1, AT]] as const) {
    insertRoleCall(db, { callId: `rcl_${n}`, orderId: 'ord_1', revision: 1, purpose: 'judge', number: n, subject: 'att_1', executor: 'claude-code', executorVersion: '9.9.9', model: null, look: n, effort: null, looksRun: 'lks_1', inputDigest: 'sha256:0', startedAt });
  }
  assert.equal(openRoleCall(db, 'ord_1', 'judge')?.startedAt, AT);
  assert.deepEqual(listRoleCalls(db, 'ord_1', 'judge').map((c) => c.looksRun), ['lks_1', 'lks_1']);
  finishRoleCall(db, 'rcl_1', 'answered', null, AT);
  assert.equal(openRoleCall(db, 'ord_1', 'judge')?.startedAt, at(1));
  db.close();
});

function tryout(db: Database, tryoutId: string, endedAt: string | null): void {
  db.run(
    "INSERT INTO tryouts (tryout_id, candidate, requested_by, save_as_default, started_at, ended_at, outcome) VALUES (?, '{}', 'person:ann', 0, ?, ?, ?)",
    [tryoutId, AT, endedAt, endedAt === null ? null : 'answered'],
  );
}

// One call with one run of the given text and steps, settled.
function call(db: Database, kind: CallKind, id: string, orderId: string | null, text: string, steps: Parameters<ReturnType<typeof openCall>['record']['step']>[0][] = [], bounds = BIG): void {
  const open = openCall(db, { kind, id, orderId }, { bounds, now: () => AT, failed: (error) => assert.fail(String(error)) });
  open.record.sent(text);
  for (const step of steps) open.record.step(step);
  open.settle();
}

// Text that compresses badly, so that its stored size is known to be large.
const noise = (bytes: number): string => randomBytes(bytes).toString('hex');

test('a text is kept once per digest, masked and compressed; each run of a call names it, and the call\'s row names its first run\'s', async () => {
  const db = await freshDb();
  order(db, 'ord_1', null);
  attempt(db, 'att_1', 'ord_1', 1);
  attempt(db, 'att_2', 'ord_1', 2);
  const sent = 'Write the file. Mail ann@example.invalid, key sk-abcdef123456.';
  const open = openCall(db, { kind: 'attempt', id: 'att_1', orderId: 'ord_1' }, { bounds: BIG, now: () => AT, failed: (error) => assert.fail(String(error)) });
  open.record.sent(sent);
  open.record.step({ kind: 'message', text: 'I will read it. sk-zzzzzz999999' });
  open.record.step({ kind: 'tool_call', id: 'tu_1', name: 'Read', input: '{"file_path":"x","header":"Bearer abc.def"}' });
  open.record.step({ kind: 'tool_result', id: 'tu_1', bytes: 120, failed: false });
  // The correction run: a second run of the same call.
  open.record.sent('Your answer could not be read. Answer again.');
  open.record.step({ kind: 'tool_result', id: 'tu_2', bytes: 0, failed: true });
  open.settle();
  // Another call sent the same text: it is kept once.
  call(db, 'attempt', 'att_2', 'ord_1', sent);

  const kept = 'Write the file. Mail <address>, key <key>.';
  const runs = readRuns(db, 'attempt', 'att_1');
  assert.deepEqual(runs.map((r) => [r.place, r.text, r.sentDigest, r.stepsNotKept, r.removed]), [
    [1, kept, digestOf(kept), 0, null],
    [2, 'Your answer could not be read. Answer again.', digestOf('Your answer could not be read. Answer again.'), 0, null],
  ]);
  assert.deepEqual(runs[0]?.way, [
    { kind: 'message', text: 'I will read it. <key>' },
    { kind: 'tool_call', id: 'tu_1', name: 'Read', input: '{"file_path":"x","header":"Bearer <key>' },
    { kind: 'tool_result', id: 'tu_1', bytes: 120, failed: false },
  ]);
  assert.deepEqual(runs[1]?.way, [{ kind: 'tool_result', id: 'tu_2', bytes: 0, failed: true }]);
  assert.deepEqual(readRuns(db, 'attempt', 'att_2').map((r) => r.sentDigest), [digestOf(kept)]);
  assert.deepEqual(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM call_texts').get()?.n, 2, 'one row per text');
  assert.deepEqual(db.query<{ attempt_id: string; sent_digest: string | null }, []>('SELECT attempt_id, sent_digest FROM attempts ORDER BY attempt_id').all(), [
    { attempt_id: 'att_1', sent_digest: digestOf(kept) },
    { attempt_id: 'att_2', sent_digest: digestOf(kept) },
  ]);
  // Compressed: the words are not there as they were written, and the store's sizes add up.
  const raw = db.query<{ text: Uint8Array<ArrayBuffer>; bytes: number; stored_bytes: number }, [string]>('SELECT text, bytes, stored_bytes FROM call_texts WHERE digest = ?').get(digestOf(kept));
  assert.equal(Buffer.from(raw?.text ?? new Uint8Array()).toString('latin1').includes('Write the file'), false);
  assert.equal(new TextDecoder().decode(Bun.gunzipSync(raw?.text ?? new Uint8Array())), kept);
  assert.deepEqual([raw?.bytes, raw?.stored_bytes], [Buffer.byteLength(kept), raw?.text.byteLength]);
  assert.ok(storedCallBytes(db) > 0);
});

test('a way past its bound keeps what fits, across all the runs of its call, and counts the rest', async () => {
  const db = await freshDb();
  order(db, 'ord_1', null);
  attempt(db, 'att_1', 'ord_1', 1);
  const step = (n: number) => ({ kind: 'message' as const, text: `step ${n} ${'x'.repeat(40)}` });
  const line = (n: number): number => Buffer.byteLength(`${JSON.stringify(step(n))}\n`);
  const bound = line(1) + line(2) + line(3) + 5;
  const open = openCall(db, { kind: 'attempt', id: 'att_1', orderId: 'ord_1' }, { bounds: { wayBytes: bound, storeBytes: BIG.storeBytes }, now: () => AT, failed: (error) => assert.fail(String(error)) });
  open.record.sent('first run');
  for (const n of [1, 2]) open.record.step(step(n));
  open.record.sent('second run');
  // The third fits; the fourth does not, and from there every step is counted, even one that would fit.
  for (const n of [3, 4]) open.record.step(step(n));
  open.record.step({ kind: 'tool_result', id: 't', bytes: 1, failed: false });
  open.settle();
  const runs = readRuns(db, 'attempt', 'att_1');
  assert.deepEqual(runs.map((r) => [r.way?.length, r.stepsNotKept]), [[2, 0], [1, 2]]);
  assert.deepEqual(runs[1]?.way, [step(3)]);
  assert.ok((runs[0]?.wayBytes ?? 0) + (runs[1]?.wayBytes ?? 0) <= bound);
});

test('past the store\'s bound the oldest closed work goes first, with one journal entry naming it; a text another run names stays, and open work is never removed', async () => {
  const db = await freshDb();
  order(db, 'ord_a', at(1));
  order(db, 'ord_b', at(3));
  order(db, 'ord_c', null);
  attempt(db, 'att_a', 'ord_a', 1);
  attempt(db, 'att_b', 'ord_b', 1);
  attempt(db, 'att_c', 'ord_c', 1);
  tryout(db, 'try_x', at(2));
  const shared = noise(600);
  call(db, 'attempt', 'att_a', 'ord_a', noise(800), [{ kind: 'message', text: noise(300) }]);
  call(db, 'tryout', 'try_x', null, noise(800));
  call(db, 'attempt', 'att_b', 'ord_b', shared);
  call(db, 'attempt', 'att_c', 'ord_c', shared);
  const sizeOf = (kind: CallKind, id: string): number =>
    readRuns(db, kind, id).reduce((sum, r) => sum + (r.wayStoredBytes ?? 0), 0) +
    (db.query<{ n: number }, [string]>('SELECT stored_bytes AS n FROM call_texts WHERE digest = ?').get(readRuns(db, kind, id)[0]?.sentDigest ?? '')?.n ?? 0);
  const total = storedCallBytes(db);
  const a = sizeOf('attempt', 'att_a');
  const x = sizeOf('tryout', 'try_x');

  // Over by more than the oldest order: it goes, and then the try-out that ended next.
  enforceCallBound(db, total - a - 1, () => at(10));
  const entries = listEntries(db).filter((e) => e.kind === 'calls.removed');
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.deepEqual([entry?.actor, entry?.outcome, entry?.orderId, entry?.projectId], ['service', 'done', null, null]);
  assert.deepEqual(entry?.payload, { orders: ['ord_a'], tryouts: ['try_x'], canaryRuns: [], runs: 2, bytesFreed: a + x });
  for (const [kind, id] of [['attempt', 'att_a'], ['tryout', 'try_x']] as const) {
    const [run] = readRuns(db, kind, id);
    assert.deepEqual([run?.text, run?.way, run?.removed], [null, null, { at: at(10), entryId: entry?.entryId }], id);
  }
  assert.equal(storedCallBytes(db), total - a - x);
  assert.equal(readRuns(db, 'attempt', 'att_b')[0]?.text, shared);

  // Down to almost nothing: the closed order goes, its text stays for the open order that names it, and the open order stays.
  enforceCallBound(db, 1, () => at(11));
  assert.equal(readRuns(db, 'attempt', 'att_b')[0]?.removed?.at, at(11));
  assert.equal(readRuns(db, 'attempt', 'att_c')[0]?.text, shared);
  assert.equal(readRuns(db, 'attempt', 'att_c')[0]?.removed, null);
  // Only open work is left: nothing is removed, and no entry says otherwise.
  enforceCallBound(db, 1, () => at(12));
  const all = listEntries(db).filter((e) => e.kind === 'calls.removed');
  assert.equal(all.length, 2);
  assert.deepEqual(all.map((e) => (e.payload as { orders: string[] }).orders).sort(), [['ord_a'], ['ord_b']]);
  // The entries name IDs and counts, never a word of what was sent.
  assert.equal(JSON.stringify(all).includes(shared.slice(0, 32)), false);
  // A run is never deleted, and a removal is not undone.
  assert.throws(() => db.run("DELETE FROM call_runs WHERE call_id = 'att_a'"));
  assert.throws(() => db.run("UPDATE call_runs SET removed_at = NULL WHERE call_id = 'att_a'"));
});

test('each write keeps the store within its bound, and the reader of an order gives each run of its calls in time order with its role', async () => {
  const db = await freshDb();
  order(db, 'ord_old', at(1));
  order(db, 'ord_1', null);
  attempt(db, 'att_old', 'ord_old', 1);
  call(db, 'attempt', 'att_old', 'ord_old', noise(2000));
  attempt(db, 'att_1', 'ord_1', 1);
  roleCall(db, 'rcl_1', 'ord_1');
  attempt(db, 'att_2', 'ord_1', 1, 'execute');
  // A bound the next write passes: the write itself removes the closed order.
  const small = { wayBytes: BIG.wayBytes, storeBytes: storedCallBytes(db) + 100 };
  call(db, 'attempt', 'att_1', 'ord_1', noise(400), [{ kind: 'message', text: 'proposing' }], small);
  assert.equal(readRuns(db, 'attempt', 'att_old')[0]?.removed?.at, AT);
  call(db, 'role_call', 'rcl_1', 'ord_1', 'Judge the proposal.', [], small);
  call(db, 'attempt', 'att_2', 'ord_1', 'Do the work.', [{ kind: 'tool_call', id: 'w', name: 'Write', input: '{}' }], small);
  assert.equal(db.query<{ n: string }, []>("SELECT sent_digest AS n FROM role_calls WHERE call_id = 'rcl_1'").get()?.n, digestOf('Judge the proposal.'));

  const view = readOrderCalls(db, 'ord_1');
  assert.deepEqual(view.map((r) => [r.kind, r.callId, r.purpose, r.role, r.run]), [
    ['attempt', 'att_1', 'intake', 'worker', 1],
    ['role_call', 'rcl_1', 'negotiate', 'evaluator', 1],
    ['attempt', 'att_2', 'execute', 'worker', 1],
  ]);
  assert.deepEqual(view[0]?.way, [{ kind: 'message', text: 'proposing' }]);
  assert.equal(view[1]?.text, 'Judge the proposal.');
  assert.deepEqual(Object.keys(view[0] ?? {}).sort(), ['callId', 'endedAt', 'kind', 'purpose', 'removed', 'role', 'run', 'sentDigest', 'startedAt', 'stepsNotKept', 'text', 'way', 'wayBytes']);
  const old = readOrderCalls(db, 'ord_old');
  assert.deepEqual([old[0]?.text, old[0]?.way, old[0]?.removed?.entryId?.startsWith('jnl_')], [null, null, true]);
});
