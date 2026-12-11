import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ORDER_STATES } from '../../src/core/contracts.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { openDatabase, transaction } from '../../src/store/database.ts';
import { LATEST_MIGRATION, MIGRATIONS } from '../../src/store/migrations.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

async function dbPath(): Promise<string> {
  return join(await makeTempDir('vgv-db-'), 'test.db');
}

function userVersion(db: Database): number {
  return db.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version ?? -1;
}

test('a new database is migrated to the latest version, and reopening changes nothing', async () => {
  const path = await dbPath();
  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  const tables = db.query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name").all();
  assert.deepEqual(
    tables.map((r) => r.name),
    [
      'artifacts',
      'attempts',
      'authorizations',
      'claims',
      'client_requests',
      'criterion_results',
      'lg_checkpoints',
      'lg_writes',
      'observations',
      'operation_intents',
      'order_events',
      'order_revisions',
      'orders',
      'project_sources',
      'projects',
      'questions',
      'reports',
      'reviews',
      'sqlite_sequence',
      'usage_records',
    ],
  );
  db.close();
  const again = openDatabase(path);
  assert.equal(userVersion(again), LATEST_MIGRATION);
  again.close();
});

test('a version 2 database is upgraded in place and keeps its attempts', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 2)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 2');
  seed.run(
    "INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, executor, executor_version, context_versions, started_at) VALUES ('att_1', 'ord_1', 1, 'execute', 1, 'scripted', '1', '[]', '2026-12-11T00:00:00.000Z')",
  );
  seed.close();
  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 3);
  const rows = db.query<Record<string, unknown>, []>('SELECT attempt_id, executor, outcome, process, process_ended_at FROM attempts').all();
  assert.deepEqual(rows, [{ attempt_id: 'att_1', executor: 'scripted', outcome: null, process: null, process_ended_at: null }]);
  db.close();
});

test('a newer database is refused and left unchanged', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA user_version = 42');
  seed.close();
  assert.throws(
    () => openDatabase(path),
    (error: unknown) => error instanceof VigivelaError && error.code === 'unsupported_database_version',
  );
  const check = new Database(path, { readonly: true });
  assert.equal(userVersion(check), 42);
  assert.deepEqual(check.query('PRAGMA journal_mode').get(), { journal_mode: 'delete' });
  check.close();
});

test('a failing transaction leaves no partial write', async () => {
  const db = openDatabase(await dbPath());
  const now = new Date().toISOString();
  assert.throws(() =>
    transaction(db, () => {
      db.query('INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
        newProjectId(),
        '/p',
        now,
        now,
      );
      throw new Error('boom');
    }),
  );
  assert.equal(db.inTransaction, false);
  assert.deepEqual(db.query('SELECT count(*) AS n FROM projects').get(), { n: 0 });
  db.close();
});

test('foreign keys are enforced', async () => {
  const db = openDatabase(await dbPath());
  const now = new Date().toISOString();
  assert.throws(
    () =>
      db
        .query(
          `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface,
             requester, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, 'received', 'direct', 'cli', NULL, 'r', ?, ?)`,
        )
        .run(newOrderId(), newProjectId(), now, now),
    /FOREIGN KEY constraint failed/,
  );
  db.close();
});

test('the orders table accepts exactly the public order states', async () => {
  const db = openDatabase(await dbPath());
  const now = new Date().toISOString();
  const projectId = newProjectId();
  db.query('INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
    projectId,
    '/p',
    now,
    now,
  );
  const insert = db.query(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface,
       requester, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, ?, 'direct', 'cli', NULL, 'r', ?, ?)`,
  );
  for (const state of ORDER_STATES) insert.run(newOrderId(), projectId, state, now, now);
  assert.throws(() => insert.run(newOrderId(), projectId, 'done', now, now), /CHECK constraint failed/);
  db.close();
});

test('IDs are prefixed, ULID-shaped and unique', () => {
  const ids = new Set(Array.from({ length: 1000 }, () => newOrderId()));
  assert.equal(ids.size, 1000);
  for (const id of ids) assert.match(id, /^ord_[0-9A-HJKMNP-TV-Z]{26}$/);
  assert.match(newProjectId(), /^prj_[0-9A-HJKMNP-TV-Z]{26}$/);
});
