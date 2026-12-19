// The records of the renewal of Claude Code's login: the migration that adds the usage phase "renewal" and the
// table of holds, and the table's writer and reader.
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { UsageEntry } from '../../src/core/contracts.ts';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { openDatabase } from '../../src/store/database.ts';
import { listUsage } from '../../src/store/engine.ts';
import { activeHold, liftHold, setHold } from '../../src/store/login-holds.ts';
import { MIGRATIONS } from '../../src/store/migrations.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const AT = '2026-12-17T10:00:00.000Z';
const renewalUsage = (callId: string): UsageEntry => ({ callId, phase: 'renewal', source: 'claude-code', inputTokens: 5, outputTokens: 7, totalTokens: 12, models: null, turns: null, durationMs: null, end: null });

async function freshDb(): Promise<{ db: Database; orderId: string }> {
  const path = join(await makeTempDir('vgv-hold-'), 'test.db');
  const db = openDatabase(path);
  const projectId = newProjectId();
  const orderId = newOrderId();
  db.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, '/tmp/p', ?, ?)", [projectId, AT, AT]);
  db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, 'running', 'person', 'cli', 'x', ?, ?)",
    [orderId, projectId, AT, AT],
  );
  return { db, orderId };
}

test('the migration adds the phase renewal and keeps every usage row with its values and order', async () => {
  const path = join(await makeTempDir('vgv-mig-'), 'test.db');
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = OFF');
  // The migration under test is 20: the later ones add columns of their own (checked in database.test.ts).
  const before = MIGRATIONS.filter((m) => m.version < 20);
  for (const m of before) {
    seed.run(m.sql);
    seed.run(`PRAGMA user_version = ${m.version}`);
  }
  seed.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/tmp/p', ?, ?)", [AT, AT]);
  for (const id of ['ord_a', 'ord_b']) {
    seed.run("INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, 'prj_1', 1, 1, 'running', 'person', 'cli', 'x', ?, ?)", [id, AT, AT]);
  }
  const insert = seed.query("INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at) VALUES (?, ?, NULL, ?, 's', ?, NULL, ?, ?)");
  insert.run('ord_b', 'c2', 'review', 3, 3, AT);
  insert.run('ord_a', 'c1', 'execution', null, null, AT);
  insert.run('ord_a', 'c3', 'resolution', 1, 2, AT);
  assert.throws(() => insert.run('ord_a', 'bad', 'renewal', 1, 1, AT));
  const dump = (db: Database) => db.query<Record<string, unknown>, []>('SELECT order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at, role_call_id FROM usage_records ORDER BY rowid').all();
  const was = dump(seed);
  seed.close();
  assert.equal(was.length, 3);

  const db = openDatabase(path);
  assert.deepEqual(dump(db), was);
  assert.deepEqual(db.query("SELECT name FROM sqlite_schema WHERE name LIKE '%before_%' AND name LIKE 'usage%'").all(), []);
  db.query("INSERT INTO usage_records (order_id, call_id, phase, source, recorded_at) VALUES ('ord_a', 'r1', 'renewal', 's', ?)").run(AT);
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM login_holds').get()?.n, 0);
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('no hold stands in a new database, and a lift with no hold writes nothing', async () => {
  const { db } = await freshDb();
  assert.equal(activeHold(db), null);
  assert.equal(liftHold(db, { person: 'ann', orderId: null, tryoutId: null }, AT), false);
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM login_holds').get()?.n, 0);
  db.close();
});

test('a set hold stands, with its usage under the phase renewal, and a lift ends it', async () => {
  const { db, orderId } = await freshDb();
  const set = setHold(db, { orderId, attemptId: null, tryoutId: null }, [renewalUsage('rn1')], AT);
  const held = activeHold(db);
  assert.equal(held?.holdId, set.holdId);
  assert.deepEqual([held?.kind, held?.at], ['set', AT]);
  assert.deepEqual(held?.cause, { orderId, attemptId: null, tryoutId: null, usage: [renewalUsage('rn1')] });
  assert.deepEqual(listUsage(db, orderId), [renewalUsage('rn1')]);

  assert.equal(liftHold(db, { person: 'ann', orderId, tryoutId: null }, AT), true);
  assert.equal(activeHold(db), null);
  assert.equal(liftHold(db, { person: 'ann', orderId, tryoutId: null }, AT), false);
  const rows = db.query<{ kind: string; cause: string }, []>('SELECT kind, cause FROM login_holds ORDER BY rowid').all();
  assert.deepEqual(rows.map((r) => r.kind), ['set', 'lift']);
  assert.deepEqual(JSON.parse(rows[1]?.cause ?? ''), { person: 'ann', orderId, tryoutId: null });

  setHold(db, { orderId, attemptId: null, tryoutId: null }, [renewalUsage('rn2')], AT);
  assert.equal(activeHold(db)?.kind, 'set');
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM login_holds').get()?.n, 3);
  db.close();
});

test('a hold set by a try-out keeps its usage in the cause only', async () => {
  const { db } = await freshDb();
  setHold(db, { orderId: null, attemptId: null, tryoutId: 'try_1' }, [renewalUsage('rn1')], AT);
  assert.deepEqual(activeHold(db)?.cause, { orderId: null, attemptId: null, tryoutId: 'try_1', usage: [renewalUsage('rn1')] });
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM usage_records').get()?.n, 0);
  db.close();
});

test('a set whose usage cannot be written writes no hold', async () => {
  const { db } = await freshDb();
  assert.throws(() => setHold(db, { orderId: 'ord_missing', attemptId: null, tryoutId: null }, [renewalUsage('rn1')], AT));
  assert.equal(activeHold(db), null);
  db.close();
});

test('rows of holds are refused an update and a delete', async () => {
  const { db } = await freshDb();
  setHold(db, { orderId: null, attemptId: null, tryoutId: 'try_1' }, [], AT);
  assert.throws(() => db.run("UPDATE login_holds SET kind = 'lift'"), /kept as they were/);
  assert.throws(() => db.run('DELETE FROM login_holds'), /kept as they were/);
  assert.equal(activeHold(db)?.kind, 'set');
  db.close();
});
