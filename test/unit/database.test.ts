import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ORDER_STATES, type SourceSet, type WorkOrder } from '../../src/core/contracts.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { newOrderId, newProjectId, type ProjectId } from '../../src/core/ids.ts';
import { openDatabase, openMigrated, transaction } from '../../src/store/database.ts';
import { approveRevision, listDraftHistory, listUsage, saveDraft } from '../../src/store/engine.ts';
import { insertEntry, listEntries, recordStart, type StartFacts } from '../../src/store/journal.ts';
import { VERSION } from '../../src/core/version.ts';
import { getSources, insertProject, listSourceSets, replaceSources } from '../../src/store/projects.ts';
import { activeHold } from '../../src/store/login-holds.ts';
import { getTryout } from '../../src/store/tryouts.ts';
import { insertQuestion, listQuestions } from '../../src/store/engine.ts';
import { insertExecutorChoice, latestExecutorChoice } from '../../src/store/executors.ts';
import { insertMachineSettings, lastChangeOf, latestMachineSettings } from '../../src/store/machine.ts';
import { markInLine, placesOf } from '../../src/store/series.ts';
import { heldTo } from '../../src/engine/earlier.ts';
import { membersOf, standingOf } from '../../src/engine/series.ts';
import { LATEST_MIGRATION, MIGRATIONS } from '../../src/store/migrations.ts';
import { endNotice, hasNotice, insertNotice, lastNoticeSince, listOpenNotices } from '../../src/store/notices.ts';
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
      'agreement_points',
      'artifacts',
      'attempts',
      'audits',
      'authorizations',
      'blocks',
      'call_runs',
      'call_texts',
      'canary_cases',
      'canary_runs',
      'check_runs',
      'claims',
      'client_requests',
      'codex_control_runs',
      'criterion_results',
      'draft_history',
      'gate_holds',
      'hidden_keys',
      'journal',
      'lg_checkpoints',
      'lg_writes',
      'login_exchanges',
      'login_holds',
      'machine_settings',
      'notices',
      'observations',
      'operation_intents',
      'order_events',
      'order_requests',
      'order_revisions',
      'order_trees',
      'orders',
      'project_check_sets',
      'project_check_tries',
      'project_deliveries',
      'project_executor_choices',
      'project_policy_sets',
      'project_source_sets',
      'project_sources',
      'projects',
      'questions',
      'removals',
      'reports',
      'reviews',
      'role_calls',
      'series',
      'series_after',
      'series_orders',
      'sqlite_sequence',
      'system_decisions',
      'tryouts',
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

// A version 3 database with two reviewed candidates, their criterion results
// and two observations (one linked to a review).
function seedVersion3(path: string): void {
  const seed = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 3)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 3');
  const at = '2026-12-11T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 9, 'closed', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  for (const n of [1, 2]) {
    seed.run(
      `INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, executor, executor_version, context_versions, started_at)
       VALUES ('att_${n}', 'ord_1', 1, 'execute', ${n}, 'scripted', '1', '[]', '${at}')`,
    );
    seed.run(
      `INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at)
       VALUES ('rev_${n}', 'ord_1', 1, 'att_${n}', ${n}, '[{"path":"result.txt","digest":"sha256:${String(n).repeat(64)}","size":${n}}]', '2026-12-11T00:0${n}:00.000Z')`,
    );
  }
  seed.run(`INSERT INTO criterion_results (review_id, criterion_id, result, tested_version, evidence, reviewer, decided_at) VALUES
    ('rev_1', 'A', 'pass', 'sha256:a', '{"tool":"file_exists"}', 'reviewer:vigivela', '${at}'),
    ('rev_1', 'B', 'fail', NULL, NULL, 'person:ray', '${at}'),
    ('rev_2', 'A', 'pass', 'sha256:b', NULL, 'reviewer:vigivela', '${at}'),
    ('rev_2', 'B', 'pass', 'result.txt@sha256:b', NULL, 'person:ray', '${at}')`);
  seed.run(`INSERT INTO observations (observation_id, order_id, kind, review_id, criterion_id, value, note, actor, observed_at) VALUES
    ('obs_1', 'ord_1', 'false_rejection', 'rev_1', 'B', NULL, 'B was fine', 'person:ray', '${at}'),
    ('obs_2', 'ord_1', 'impact_measurement', NULL, NULL, '12', 'measured', 'person:ray', '${at}')`);
  seed.close();
}

test('a version 3 database keeps every review, result and observation when reviews is rebuilt, and then allows a second review of a candidate', async () => {
  const path = await dbPath();
  seedVersion3(path);
  const tables = ['reviews', 'criterion_results', 'observations', 'attempts', 'orders'] as const;
  const dump = (db: Database): Record<string, unknown[]> =>
    Object.fromEntries(tables.map((t) => [t, db.query(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
  const before = new Database(path, { readonly: true });
  const expected = dump(before);
  before.close();
  assert.equal((expected.reviews ?? []).length, 2);
  assert.equal((expected.criterion_results ?? []).length, 4);

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 4);
  // Every row is as it was. A column a later migration added (attempts.import)
  // holds nothing for a row that existed before it.
  const after = dump(db);
  for (const table of tables) {
    const was = (expected[table] ?? []) as Record<string, unknown>[];
    const now = (after[table] ?? []) as Record<string, unknown>[];
    assert.equal(now.length, was.length, table);
    now.forEach((row, i) => {
      const before = was[i] ?? {};
      for (const column of Object.keys(before)) assert.ok(column in row, `${table}.${column} is still there`);
      for (const [column, value] of Object.entries(row)) {
        if (column in before) assert.deepEqual(value, before[column], `${table}.${column}`);
        else assert.equal(value, null, `${table}.${column} was added empty`);
      }
    });
  }
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(db.query("SELECT name FROM sqlite_schema WHERE name LIKE 'reviews_before%'").all(), [], 'the copy used for the rebuild is gone');

  const insert = db.query(
    "INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at) VALUES (?, 'ord_1', 1, ?, ?, '[]', '2026-12-12T00:00:00.000Z')",
  );
  // The reason for the rebuild: one candidate, reviewed again.
  insert.run('rev_3', 'att_2', 3);
  assert.deepEqual(db.query("SELECT review_id FROM reviews WHERE attempt_id = 'att_2' ORDER BY sequence").all(), [{ review_id: 'rev_2' }, { review_id: 'rev_3' }]);
  // What the table still refuses.
  assert.throws(() => insert.run('rev_4', 'att_2', 3), /UNIQUE constraint failed: reviews.order_id, reviews.revision, reviews.sequence/);
  assert.throws(() => insert.run('rev_3', 'att_2', 4), /UNIQUE constraint failed: reviews.review_id/);
  assert.throws(() => insert.run('rev_5', 'att_none', 5), /FOREIGN KEY constraint failed/);
  assert.throws(() => insert.run('rev_6', 'att_2', 0), /CHECK constraint failed/);
  // The records that refer to a review still do.
  assert.throws(
    () => db.run("INSERT INTO criterion_results (review_id, criterion_id, result, reviewer, decided_at) VALUES ('rev_none', 'A', 'pass', 'x', 'now')"),
    /FOREIGN KEY constraint failed/,
  );
  assert.throws(() => db.run("DELETE FROM reviews WHERE review_id = 'rev_1'"), /FOREIGN KEY constraint failed/);
  db.close();
});

test('a version 8 database is upgraded in place: an authorization a person gave keeps its record and names no policy', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 8)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 8');
  const at = '2026-12-12T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 4, 'running', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  const before = seed.query<Record<string, unknown>, []>('SELECT * FROM authorizations').all();
  assert.deepEqual(before, []);
  seed.run(
    `INSERT INTO authorizations (authorization_id, order_id, revision, actor, policy, executor, capabilities, limits, granted_at)
     VALUES ('auth_1', 'ord_1', 1, 'person:ray', 'explicit_approval', 'scripted', '["workspace.write"]', '{"maxTokens":null,"maxAttempts":3}', '${at}')`,
  );
  const kept = seed.query<Record<string, unknown>, []>('SELECT * FROM authorizations').get();
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 9);
  assert.deepEqual(db.query<Record<string, unknown>, []>('SELECT * FROM authorizations').get(), { ...kept, policy_digest: null, rule_id: null });
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM project_policy_sets').get()?.n, 0, 'an upgrade accepts no policy');
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM system_decisions').get()?.n, 0);
  // The new tables hold only what they were made for.
  assert.throws(() => db.run("INSERT INTO project_policy_sets VALUES ('pol_1', 'prj_1', 'default', 'p', 'd', '{}', 'a', 't')"), /CHECK constraint failed/);
  assert.throws(
    () => db.run("INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, decided_at) VALUES ('sdc_1', 'prj_1', 'ord_1', 1, 'start', 'person', 'rule', 'allow', 'r', 'd', 't')"),
    /CHECK constraint failed/,
  );
  db.close();
});

test('a version 9 database is upgraded in place: a project keeps its records and has no executor chosen', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 9)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 9');
  const at = '2026-12-12T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run("INSERT INTO project_policy_sets VALUES ('pol_1', 'prj_1', 'basic', 'p', 'd', '{}', 'person:x', 't')");
  const kept = seed.query<Record<string, unknown>, []>('SELECT * FROM project_policy_sets').all();
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 10);
  assert.deepEqual(db.query<Record<string, unknown>, []>('SELECT * FROM project_policy_sets').all(), kept);
  assert.equal(latestExecutorChoice(db, 'prj_1'), undefined, 'an upgrade chooses no executor');
  // Every choice is kept, and the latest one is in force.
  const settings = { model: null, billingSource: 'subscription:max', budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 1800 };
  insertExecutorChoice(db, { choiceId: 'exc_1', projectId: 'prj_1', executor: 'claude-code', settings, chosenBy: 'person:x', chosenAt: at });
  assert.deepEqual(latestExecutorChoice(db, 'prj_1'), { choiceId: 'exc_1', projectId: 'prj_1', executor: 'claude-code', settings, chosenBy: 'person:x', chosenAt: at });
  insertExecutorChoice(db, { choiceId: 'exc_2', projectId: 'prj_1', executor: 'none', settings: null, chosenBy: 'person:x', chosenAt: at });
  assert.equal(latestExecutorChoice(db, 'prj_1')?.executor, 'none');
  assert.equal(db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM project_executor_choices').get()?.n, 2);
  assert.throws(() => insertExecutorChoice(db, { choiceId: 'exc_3', projectId: 'prj_none', executor: 'none', settings: null, chosenBy: 'x', chosenAt: at }), /FOREIGN KEY constraint failed/);
  db.close();
});

test('a version 10 database keeps every usage record and system decision when the two tables are rebuilt, and then takes what the judging roles record', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 10)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 10');
  const at = '2026-12-14T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 4, 'running', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  seed.run(
    `INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, claim_id, executor, executor_version, context_versions, started_at)
     VALUES ('att_1', 'ord_1', 1, 'intake', 1, NULL, 'scripted', '1', '[]', '${at}')`,
  );
  const usage = seed.query('INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // In an order that is not the order of their call IDs: the rebuild keeps the order they were recorded in.
  usage.run('ord_1', 'call-b', 'att_1', 'intake', 'provider', 100, 20, null, at);
  usage.run('ord_1', 'call-a', null, 'execution', 'provider', null, null, 900, at);
  usage.run('ord_1', 'call-c', 'att_1', 'retry', 'other', null, null, null, at);
  usage.run('ord_1', 'call-d', null, 'review', 'provider', 0, 0, 0, at);
  const decision = seed.query(
    `INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, rule_id, state_version, decided_at, person_command, person_actor, person_at, agreed)
     VALUES (?, 'prj_1', 'ord_1', 1, ?, ?, 'rule', ?, ?, 'sha256:p', ?, ?, '${at}', ?, ?, ?, ?)`,
  );
  decision.run('sdc_2', 'start', 'shadow', 'allow', 'The rule covers it.', 'docs', 3, 'approve', 'person:x', at, 1);
  decision.run('sdc_1', 'change', 'auto', 'allow', 'Inside the bounds.', null, null, null, null, null, null);
  decision.run('sdc_3', 'start', 'shadow', 'escalate', 'No rule covers it.', null, 5, 'cancel', 'person:x', at, null);
  const tables = ['usage_records', 'system_decisions', 'orders', 'attempts'] as const;
  const dump = (db: Database): Record<string, Record<string, unknown>[]> =>
    Object.fromEntries(tables.map((t) => [t, db.query<Record<string, unknown>, []>(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
  const expected = dump(seed);
  seed.close();
  assert.equal(expected.usage_records?.length, 4);
  assert.equal(expected.system_decisions?.length, 3);

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 11);
  // Every row is as it was, in the order it was written. A column the
  // migration added holds nothing for a row that existed before it.
  const after = dump(db);
  for (const table of tables) {
    const was = expected[table] ?? [];
    const now = after[table] ?? [];
    assert.equal(now.length, was.length, table);
    now.forEach((row, i) => {
      const before = was[i] ?? {};
      for (const column of Object.keys(before)) assert.ok(column in row, `${table}.${column} is still there`);
      for (const [column, value] of Object.entries(row)) {
        if (column in before) assert.deepEqual(value, before[column], `${table}.${column}`);
        else assert.equal(value, null, `${table}.${column} was added empty`);
      }
    });
  }
  assert.deepEqual(Object.keys(after.usage_records?.[0] ?? {}).filter((c) => !(c in (expected.usage_records?.[0] ?? {}))), ['role_call_id', 'models', 'turns', 'duration_ms', 'end_kind']);
  assert.deepEqual(Object.keys(after.system_decisions?.[0] ?? {}).filter((c) => !(c in (expected.system_decisions?.[0] ?? {}))), ['call_id', 'input_digest', 'by_sign_in']);
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual(db.query("SELECT name FROM sqlite_schema WHERE name LIKE '%before_11'").all(), [], 'the copies used for the rebuild are gone');
  assert.deepEqual(
    db.query<{ name: string }, []>("SELECT name FROM sqlite_schema WHERE type = 'index' AND tbl_name = 'system_decisions' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name),
    ['system_decisions_by_order', 'system_decisions_by_project'],
  );

  // The reason for the rebuild: the calls of the roles, their usage and a refusal the system decides.
  db.run(
    `INSERT INTO role_calls (call_id, order_id, revision, purpose, number, subject, executor, executor_version, model, input_digest, started_at)
     VALUES ('rol_1', 'ord_1', 1, 'arbitrate', 1, NULL, 'scripted', '1', 'm', 'sha256:i', '${at}')`,
  );
  const recorded = db.query('INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at, role_call_id) VALUES (?, ?, NULL, ?, ?, 1, 1, NULL, ?, ?)');
  for (const phase of ['negotiation', 'evaluation', 'arbitration', 'resolution']) recorded.run('ord_1', `role-${phase}`, phase, 'provider', at, 'rol_1');
  db.run(
    `INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, decided_at, call_id, input_digest)
     VALUES ('sdc_4', 'prj_1', 'ord_1', 1, 'change', 'auto', 'arbiter:scripted:m', 'deny', 'Not what was asked for.', 'sha256:p', '${at}', 'rol_1', 'sha256:i')`,
  );
  // What the tables still refuse.
  assert.throws(() => recorded.run('ord_1', 'role-x', 'judging', 'provider', at, 'rol_1'), /CHECK constraint failed/);
  assert.throws(() => recorded.run('ord_1', 'role-negotiation', 'negotiation', 'provider', at, 'rol_1'), /UNIQUE constraint failed: usage_records.order_id, usage_records.call_id/);
  assert.throws(() => recorded.run('ord_1', 'role-y', 'evaluation', 'provider', at, 'rol_none'), /FOREIGN KEY constraint failed/);
  assert.throws(() => recorded.run('ord_none', 'role-z', 'evaluation', 'provider', at, 'rol_1'), /FOREIGN KEY constraint failed/);
  assert.throws(() => usage.run('ord_1', 'call-e', 'att_none', 'intake', 'provider', 1, 1, null, at), /FOREIGN KEY constraint failed|closed|finalized/);
  assert.throws(
    () => db.run("INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, recorded_at) VALUES ('ord_1', 'call-f', NULL, 'intake', 'p', -1, 't')"),
    /CHECK constraint failed/,
  );
  const refuse = (sql: string, message: RegExp): void => assert.throws(() => db.run(sql), message, sql);
  const sdc = "INSERT INTO system_decisions (decision_id, project_id, order_id, revision, gate, mode, decider, verdict, reason, policy_digest, decided_at";
  refuse(`${sdc}) VALUES ('sdc_5', 'prj_1', 'ord_1', 1, 'change', 'auto', 'rule', 'refuse', 'r', 'd', 't')`, /CHECK constraint failed/);
  refuse(`${sdc}) VALUES ('sdc_5', 'prj_1', 'ord_1', 1, 'change', 'person', 'rule', 'allow', 'r', 'd', 't')`, /CHECK constraint failed/);
  refuse(`${sdc}) VALUES ('sdc_4', 'prj_1', 'ord_1', 1, 'change', 'auto', 'rule', 'allow', 'r', 'd', 't')`, /UNIQUE constraint failed: system_decisions.decision_id/);
  refuse(`${sdc}, call_id) VALUES ('sdc_5', 'prj_1', 'ord_1', 1, 'change', 'auto', 'rule', 'allow', 'r', 'd', 't', 'rol_none')`, /FOREIGN KEY constraint failed/);
  refuse(`${sdc}, agreed) VALUES ('sdc_5', 'prj_1', 'ord_1', 1, 'change', 'auto', 'rule', 'allow', 'r', 'd', 't', 2)`, /CHECK constraint failed/);
  refuse(
    "INSERT INTO role_calls (call_id, order_id, revision, purpose, number, executor, executor_version, input_digest, started_at) VALUES ('rol_2', 'ord_1', 1, 'execute', 1, 'e', '1', 'd', 't')",
    /CHECK constraint failed/,
  );
  refuse(
    "INSERT INTO role_calls (call_id, order_id, revision, purpose, number, executor, executor_version, input_digest, started_at) VALUES ('rol_2', 'ord_1', 2, 'arbitrate', 1, 'e', '1', 'd', 't')",
    /UNIQUE constraint failed: role_calls.order_id, role_calls.purpose, role_calls.number/,
  );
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

test('a version 11 database with check runs opens with every row as it was, and then records the runs of the evaluator', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 11)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 11');
  const at = '2026-12-14T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 4, 'review', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  seed.run(
    `INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, claim_id, executor, executor_version, context_versions, started_at)
     VALUES ('att_1', 'ord_1', 1, 'execute', 1, NULL, 'scripted', '1', '[]', '${at}')`,
  );
  const run = seed.query(
    `INSERT INTO check_runs (run_id, order_id, revision, attempt_id, criterion_id, check_name, process, started_at, ended_at, outcome, result)
     VALUES (?, 'ord_1', 1, 'att_1', ?, ?, '{"pid":1}', '${at}', ?, ?, ?)`,
  );
  run.run('run_b', 'T2', 'lint', `${at}`, 'completed', '{"runId":"run_b","exitCode":0}');
  run.run('run_a', 'T1', 'total', null, null, null);
  const expected = seed.query<Record<string, unknown>, []>('SELECT * FROM check_runs ORDER BY rowid').all();
  seed.close();
  assert.equal(expected.length, 2);

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 12);
  const after = db.query<Record<string, unknown>, []>('SELECT * FROM check_runs ORDER BY rowid').all();
  assert.equal(after.length, expected.length);
  after.forEach((row, i) => {
    const before = expected[i] ?? {};
    for (const [column, value] of Object.entries(before)) assert.deepEqual(row[column], value, `check_runs.${column}`);
    // The columns the migrations added (12, and 27's wall and version) hold nothing for a row that existed before them.
    assert.equal(row.role_call_id, null);
    assert.equal(row.argv, null);
    assert.equal(row.walls, null);
    assert.equal(row.vigivela_version, null);
  });
  assert.deepEqual(Object.keys(after[0] ?? {}).filter((c) => !(c in (expected[0] ?? {}))), ['role_call_id', 'argv', 'walls', 'vigivela_version', 'asked_by']);
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);

  // The reason for the migration: a run the evaluator made in a judge call.
  db.run(
    `INSERT INTO role_calls (call_id, order_id, revision, purpose, number, subject, executor, executor_version, model, input_digest, started_at)
     VALUES ('rol_1', 'ord_1', 1, 'judge', 1, 'att_1', 'scripted', '1', 'm', 'sha256:i', '${at}')`,
  );
  db.run(
    `INSERT INTO check_runs (run_id, order_id, revision, attempt_id, criterion_id, check_name, process, started_at, role_call_id, argv)
     VALUES ('run_c', 'ord_1', 1, 'att_1', 'H', 'evaluator', '{"pid":2}', '${at}', 'rol_1', '["cat","result.txt"]')`,
  );
  assert.deepEqual(db.query('SELECT role_call_id, argv FROM check_runs WHERE run_id = ?').get('run_c'), { role_call_id: 'rol_1', argv: '["cat","result.txt"]' });
  assert.throws(
    () => db.run(`INSERT INTO check_runs (run_id, order_id, revision, attempt_id, criterion_id, check_name, process, started_at, role_call_id) VALUES ('run_d', 'ord_1', 1, 'att_1', 'H', 'evaluator', '{}', '${at}', 'rol_none')`),
    /FOREIGN KEY constraint failed/,
  );
  db.close();
});

test('a version 12 database opens with the canary tables added and every row as it was', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 12)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 12');
  const at = '2026-12-14T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 13);
  assert.deepEqual(db.query('SELECT project_id, root FROM projects').all(), [{ project_id: 'prj_1', root: '/p' }]);
  for (const table of ['canary_cases', 'canary_runs', 'gate_holds']) {
    assert.deepEqual(db.query(`SELECT count(*) AS n FROM ${table}`).get(), { n: 0 }, table);
  }
  db.run(`INSERT INTO canary_runs (run_id, project_id, policy_digest, check_set_digest, evaluator, started_at) VALUES ('cnr_1', 'prj_1', 'sha256:p', NULL, 'evaluator:scripted:default', '${at}')`);
  assert.deepEqual(db.query('SELECT outcome, results, known_tokens FROM canary_runs').get(), { outcome: null, results: '[]', known_tokens: 0 });
  assert.throws(() => db.run(`UPDATE canary_runs SET outcome = 'maybe' WHERE run_id = 'cnr_1'`), /CHECK constraint failed/);
  assert.throws(() => db.run(`INSERT INTO gate_holds (hold_id, project_id, gate, reason, cause, held_at) VALUES ('hld_1', 'prj_none', 'accept', 'r', '{}', '${at}')`), /FOREIGN KEY constraint failed/);
  db.close();
});

test('a version 14 database opens with the resolver\'s answer kept with a question and every row as it was', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 14)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 14');
  const at = '2026-12-14T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 15);
  assert.deepEqual(db.query('SELECT project_id, root FROM projects').all(), [{ project_id: 'prj_1', root: '/p' }]);
  const columns = db.query<{ name: string }, []>('PRAGMA table_info(questions)').all().map((c) => c.name);
  for (const column of ['resolver_answer', 'resolver_assumed', 'resolver_evidence', 'resolver_by', 'resolver_mode']) assert.ok(columns.includes(column), column);
  db.close();
});

test('a version 17 database opens with the machine settings table added, every row as it was, and a row never updated or removed', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 17)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 17');
  const at = '2026-12-16T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(`INSERT INTO project_executor_choices (choice_id, project_id, executor, settings, chosen_by, chosen_at) VALUES ('exc_1', 'prj_1', 'claude-code', '{}', 'person:a', '${at}')`);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 18);
  assert.deepEqual(db.query('SELECT project_id, root FROM projects').all(), [{ project_id: 'prj_1', root: '/p' }]);
  assert.deepEqual(db.query('SELECT choice_id, executor FROM project_executor_choices').all(), [{ choice_id: 'exc_1', executor: 'claude-code' }]);
  assert.deepEqual(db.query('SELECT count(*) AS n FROM machine_settings').get(), { n: 0 });

  const insert = (id: string, executor: string | null, settings: string | null): void => {
    db.run('INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at) VALUES (?, ?, ?, NULL, ?, ?, ?)', [id, executor, settings, '["wall_directories"]', 'person:a', at]);
  };
  insert('mst_1', null, null);
  insert('mst_2', 'claude-code', '{"billingSource":"subscription:max"}');
  // An executor and its settings come together or not at all.
  assert.throws(() => insert('mst_3', 'claude-code', null), /CHECK constraint failed/);
  assert.throws(() => insert('mst_4', null, '{}'), /CHECK constraint failed/);
  // A change is a new row: nothing is updated or removed.
  assert.throws(() => db.run("UPDATE machine_settings SET changed_by = 'x' WHERE setting_id = 'mst_1'"), /a change is a new row/);
  assert.throws(() => db.run('DELETE FROM machine_settings'), /a change is a new row/);
  assert.deepEqual(
    db.query('SELECT setting_id, changed_by FROM machine_settings ORDER BY rowid').all(),
    [
      { setting_id: 'mst_1', changed_by: 'person:a' },
      { setting_id: 'mst_2', changed_by: 'person:a' },
    ],
  );
  db.close();
});

test('a version 18 database opens with the try-outs table and the machine settings column added, every row as it was', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 18)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 18');
  const at = '2026-12-16T00:00:00.000Z';
  seed.run(`INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at) VALUES ('mst_1', 'claude-code', '{"billingSource":"subscription:max"}', NULL, '["default_executor"]', 'person:a', '${at}')`);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 19);
  // The earlier row is as it was, and no try-out saved it.
  assert.deepEqual(db.query('SELECT setting_id, executor, tryout_id FROM machine_settings').all(), [{ setting_id: 'mst_1', executor: 'claude-code', tryout_id: null }]);
  assert.deepEqual(db.query('SELECT count(*) AS n FROM tryouts').get(), { n: 0 });
  const columns = db.query<{ name: string }, []>('PRAGMA table_info(tryouts)').all().map((c) => c.name);
  for (const column of ['tryout_id', 'candidate', 'requested_by', 'save_as_default', 'started_at', 'process', 'process_ended_at', 'ended_at', 'outcome', 'failure_kind', 'detail', 'answer', 'duration_ms', 'input_tokens', 'output_tokens', 'total_tokens']) assert.ok(columns.includes(column), column);

  db.run(`INSERT INTO tryouts (tryout_id, candidate, requested_by, save_as_default, started_at) VALUES ('try_1', '{}', 'person:a', 1, '${at}')`);
  // A try-out is over, with an outcome, or it is not.
  assert.throws(() => db.run("UPDATE tryouts SET ended_at = '2026-12-16T00:00:01.000Z' WHERE tryout_id = 'try_1'"), /CHECK constraint failed/);
  assert.throws(() => db.run("UPDATE tryouts SET outcome = 'maybe', ended_at = '2026-12-16T00:00:01.000Z' WHERE tryout_id = 'try_1'"), /CHECK constraint failed/);
  db.run("UPDATE tryouts SET outcome = 'answered', ended_at = '2026-12-16T00:00:01.000Z' WHERE tryout_id = 'try_1'");
  // A machine setting names a try-out that exists, or none.
  db.run(`INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at, tryout_id) VALUES ('mst_2', 'claude-code', '{}', NULL, '["default_executor"]', 'person:a', '${at}', 'try_1')`);
  assert.throws(
    () => db.run(`INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at, tryout_id) VALUES ('mst_3', 'claude-code', '{}', NULL, '["default_executor"]', 'person:a', '${at}', 'try_nowhere')`),
    /FOREIGN KEY constraint failed/,
  );
  db.close();
});

test('a version 20 database opens with the four observations added to its usage records, and a try-out and a login hold stored before read them as null', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 20)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 20');
  const at = '2026-12-19T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 4, 'running', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  const usage = seed.query('INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)');
  usage.run('ord_1', 'call-b', 'intake', 'provider', 100, 20, 120, at);
  usage.run('ord_1', 'call-a', 'execution', 'provider', null, null, null, at);
  const stored = { callId: 'rn1', phase: 'renewal', source: 'claude-code', inputTokens: 5, outputTokens: 7, totalTokens: 12 };
  seed.run(`INSERT INTO tryouts (tryout_id, candidate, requested_by, save_as_default, started_at, ended_at, outcome, usage) VALUES ('try_1', '{}', 'person:a', 0, '${at}', '${at}', 'failed', ?)`, [JSON.stringify([stored])]);
  seed.run("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_1', 'set', ?, ?)", [at, JSON.stringify({ orderId: 'ord_1', attemptId: null, tryoutId: null, usage: [stored] })]);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 21);
  const columns = db.query<{ name: string; type: string }, []>('PRAGMA table_info(usage_records)').all();
  for (const [name, type] of [['models', 'TEXT'], ['turns', 'INTEGER'], ['duration_ms', 'INTEGER'], ['end_kind', 'TEXT']] as const) assert.ok(columns.some((c) => c.name === name && c.type === type), name);
  // Every row is kept with its values, in order, and the new columns read null.
  assert.deepEqual(
    db.query('SELECT call_id, input_tokens, output_tokens, total_tokens, models, turns, duration_ms, end_kind FROM usage_records ORDER BY rowid').all(),
    [
      { call_id: 'call-b', input_tokens: 100, output_tokens: 20, total_tokens: 120, models: null, turns: null, duration_ms: null, end_kind: null },
      { call_id: 'call-a', input_tokens: null, output_tokens: null, total_tokens: null, models: null, turns: null, duration_ms: null, end_kind: null },
    ],
  );
  const nulls = { models: null, turns: null, durationMs: null, end: null };
  assert.deepEqual(listUsage(db, 'ord_1').map((u) => [u.callId, u.models, u.turns, u.durationMs, u.end]), [['call-b', null, null, null, null], ['call-a', null, null, null, null]]);
  assert.deepEqual(getTryout(db, 'try_1')?.usage, [{ ...stored, ...nulls }]);
  assert.deepEqual(activeHold(db)?.cause, { orderId: 'ord_1', attemptId: null, tryoutId: null, usage: [{ ...stored, ...nulls }] });
  // No CHECK on the new columns: a bad observation must not cost a record its tokens.
  db.run("INSERT OR IGNORE INTO usage_records (order_id, call_id, phase, source, recorded_at, turns, end_kind) VALUES ('ord_1', 'odd', 'intake', 's', 't', -3, 'nonsense')");
  assert.equal(db.query<{ n: number }, []>("SELECT COUNT(*) AS n FROM usage_records WHERE call_id = 'odd'").get()?.n, 1);
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);
  db.close();
});

test('a version 21 database opens with its machine settings kept and no program named, and then keeps one notice for a wait', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 21)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 21');
  const at = '2026-12-19T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 4, 'blocked', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  seed.run(`INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at) VALUES ('mst_1', NULL, NULL, '["/opt/tools"]', '["wall_directories"]', 'person:ann', '${at}')`);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.ok(LATEST_MIGRATION >= 22);
  const kept = { settingId: 'mst_1', executor: null, settings: null, wallRead: ['/opt/tools'], notify: null, dashboard: null, changed: ['wall_directories'], changedBy: 'person:ann', changedAt: at, tryoutId: null, language: null };
  assert.deepEqual(latestMachineSettings(db), kept as never);
  assert.equal(lastChangeOf(db, 'notify_program'), undefined);
  insertMachineSettings(db, { ...kept, settingId: 'mst_2', notify: 'me', changed: ['notify_program'], changedBy: 'person:bob', wallRead: ['/opt/tools'] });
  assert.equal(latestMachineSettings(db)?.notify, 'me');
  assert.equal(lastChangeOf(db, 'notify_program')?.changedBy, 'person:bob');

  // One record for an order at one state version, which is ended once.
  const four = { orderId: 'ord_1', stateVersion: 4 };
  const told = insertNotice(db, { order: four, program: 'me', at, outcome: null });
  assert.throws(() => insertNotice(db, { order: four, program: 'other', at, outcome: null }), /UNIQUE constraint failed/);
  assert.equal(hasNotice(db, 'ord_1', 4), true);
  assert.equal(hasNotice(db, 'ord_1', 5), false);
  assert.equal(lastNoticeSince(db, at), undefined, 'one that runs has no end to tell of');
  endNotice(db, told, 'timed_out', at);
  endNotice(db, told, 'sent', at);
  assert.equal(lastNoticeSince(db, at)?.outcome, 'timed_out');
  insertNotice(db, { order: { orderId: 'ord_1', stateVersion: 5 }, program: 'me', at, outcome: 'not_told' });
  // Trials have no order, and there may be several; each is open until it ends, and none is the last notice.
  const trials = [insertNotice(db, { order: null, program: 'me', at, outcome: null }), insertNotice(db, { order: null, program: 'me', at, outcome: null })];
  assert.deepEqual(listOpenNotices(db).map((n) => [n.noticeId, n.orderId, n.stateVersion]), trials.map((id) => [id, null, null]));
  for (const id of trials) endNotice(db, id, 'failed', at);
  assert.equal(lastNoticeSince(db, at)?.stateVersion, 4, 'a wait that is not told says nothing of the program');
  assert.deepEqual(listOpenNotices(db), []);
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);
  db.close();
});

// --- Migration 26: nothing changes in place without a trace -------------------------------------------------------

// A journal entry of a person's act, for the records that name one.
function act(db: Database, entryId: string, kind: string, at: string): void {
  insertEntry(db, { entryId, at, kind, actor: 'person:ann', caller: null, projectId: 'prj_1', orderId: null, outcome: 'done', code: null, message: null, payload: null });
}

test('a version 25 database keeps every row as it was; from then on an event is never deleted or changed, but its interface and its act are filled in once', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 25)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 25');
  const at = '2026-12-21T00:00:00.000Z';
  seed.run(`INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', '${at}', '${at}')`);
  seed.run(`INSERT INTO project_sources (project_id, kind, path, name, digest, origin, confirmed_at) VALUES
    ('prj_1', 'knowledge', 'kb/index.md', NULL, 'sha256:k', 'discovered', '${at}'),
    ('prj_1', 'instructions', 'AGENTS.md', NULL, 'sha256:a', 'discovered', '${at}')`);
  seed.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 2, 'review', 'direct', 'cli', NULL, 'r', '${at}', '${at}')`,
  );
  seed.run(`INSERT INTO order_revisions (order_id, revision, status, work_order, created_at) VALUES ('ord_1', 1, 'draft', '{"title":"t"}', '${at}')`);
  const event = seed.query(
    `INSERT INTO order_events (order_id, revision, state_version, from_state, to_state, kind, actor, reason, payload, created_at) VALUES ('ord_1', 1, ?, ?, ?, ?, ?, ?, NULL, '${at}')`,
  );
  event.run(1, 'received', 'draft', 'submitted', 'person:ann', null);
  event.run(2, 'draft', 'review', 'proposed', 'service', 'The work is done.');
  seed.run(`INSERT INTO attempts (attempt_id, order_id, revision, purpose, number, executor, executor_version, context_versions, started_at) VALUES ('att_1', 'ord_1', 1, 'execute', 1, 'scripted', '1', '[]', '${at}')`);
  seed.run(`INSERT INTO reviews (review_id, order_id, revision, attempt_id, sequence, artifacts, created_at) VALUES ('rev_1', 'ord_1', 1, 'att_1', 1, '[]', '${at}')`);
  seed.run(
    `INSERT INTO canary_cases (case_id, project_id, order_id, revision, review_id, source, contract, original_request, failing, files, created_at)
     VALUES ('cas_1', 'prj_1', 'ord_1', 1, 'rev_1', 'returned_by_person', '{}', 'r', '["A"]', '[]', '${at}')`,
  );
  const tables = ['project_sources', 'order_events', 'order_revisions', 'canary_cases'] as const;
  const dump = (db: Database): Record<string, Record<string, unknown>[]> =>
    Object.fromEntries(tables.map((t) => [t, db.query<Record<string, unknown>, []>(`SELECT * FROM ${t} ORDER BY rowid`).all()]));
  const expected = dump(seed);
  seed.close();

  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  // Every row is as it was; a column the migration added holds nothing for a row that existed before it.
  const after = dump(db);
  for (const table of tables) {
    const was = expected[table] ?? [];
    const now = after[table] ?? [];
    assert.equal(now.length, was.length, table);
    now.forEach((row, i) => {
      const before = was[i] ?? {};
      for (const [column, value] of Object.entries(row)) {
        if (column in before) assert.deepEqual(value, before[column], `${table}.${column}`);
        else assert.equal(value, null, `${table}.${column} was added empty`);
      }
    });
  }
  assert.deepEqual(db.query('PRAGMA foreign_key_check').all(), []);

  // An event is never deleted, and nothing of it changes...
  const refuse = (sql: string): void => assert.throws(() => db.run(sql), /an event is kept as it was/, sql);
  refuse("UPDATE order_events SET reason = 'Another reason.' WHERE event_id = 2");
  refuse("UPDATE order_events SET created_at = '2026-01-01T00:00:00.000Z'");
  refuse("UPDATE order_events SET payload = '{}' WHERE event_id = 1");
  refuse('DELETE FROM order_events WHERE event_id = 2');
  // ...but that its interface and its act are filled in once, from nothing. Writing the same value again changes nothing.
  db.run("UPDATE order_events SET interface = 'cli' WHERE event_id = 1");
  db.run("UPDATE order_events SET interface = 'cli' WHERE event_id = 1");
  refuse("UPDATE order_events SET interface = 'plugin' WHERE event_id = 1");
  refuse("UPDATE order_events SET interface = NULL WHERE event_id = 1");
  act(db, 'jnl_1', 'order.approve', at);
  act(db, 'jnl_2', 'order.approve', at);
  db.run("UPDATE order_events SET act_id = 'jnl_1' WHERE event_id = 2");
  refuse("UPDATE order_events SET act_id = 'jnl_2' WHERE event_id = 2");
  refuse("UPDATE order_events SET act_id = NULL WHERE event_id = 2");
  assert.deepEqual(db.query('SELECT event_id, reason, interface, act_id FROM order_events ORDER BY event_id').all(), [
    { event_id: 1, reason: null, interface: 'cli', act_id: null },
    { event_id: 2, reason: 'The work is done.', interface: null, act_id: 'jnl_1' },
  ]);

  // Nothing was made up for what was there before: no set of sources, no draft in the history. The sources accepted
  // before are in force until the next acceptance, which adds a set and leaves them where they are.
  assert.deepEqual(listSourceSets(db, 'prj_1'), []);
  assert.deepEqual(listDraftHistory(db, 'ord_1'), []);
  const legacy: SourceSet = {
    contextSources: [
      { kind: 'instructions', path: 'AGENTS.md', digest: 'sha256:a', origin: 'discovered' },
      { kind: 'knowledge', path: 'kb/index.md', digest: 'sha256:k', origin: 'discovered' },
    ],
    skills: [],
  };
  assert.deepEqual(getSources(db, 'prj_1' as ProjectId), legacy);
  const next: SourceSet = { contextSources: [{ kind: 'instructions', path: 'AGENTS.md', digest: 'sha256:b', origin: 'discovered' }], skills: [] };
  act(db, 'jnl_3', 'project.init', at);
  transaction(db, () => replaceSources(db, 'prj_1' as ProjectId, next, at, 'jnl_3'));
  assert.deepEqual(getSources(db, 'prj_1' as ProjectId), next);
  assert.deepEqual(db.query('SELECT * FROM project_sources ORDER BY rowid').all(), expected.project_sources, 'the sources accepted before stay');
  assert.throws(() => db.run("UPDATE project_sources SET digest = 'sha256:x'"), /kept as they were/);
  assert.throws(() => db.run('DELETE FROM project_sources'), /kept as they were/);
  db.close();
});

test('each accepting set of sources is added with its act: earlier sets stay, the latest is in force, and a set is never changed', async () => {
  const db = openDatabase(await dbPath());
  const at = (n: number): string => new Date(Date.UTC(2026, 11, 21, 0, 0, n)).toISOString();
  const project = 'prj_1' as ProjectId;
  insertProject(db, project, '/p', at(0));
  act(db, 'jnl_1', 'project.init', at(1));
  act(db, 'jnl_2', 'project.init', at(2));
  const first: SourceSet = {
    contextSources: [
      { kind: 'knowledge', path: 'kb/b.md', digest: 'sha256:b', origin: 'discovered' },
      { kind: 'instructions', path: 'AGENTS.md', digest: 'sha256:a', origin: 'discovered' },
    ],
    skills: [],
  };
  const second: SourceSet = {
    contextSources: [{ kind: 'instructions', path: 'AGENTS.md', digest: 'sha256:a2', origin: 'discovered' }],
    skills: [{ kind: 'skill', name: 'demo', path: '.agents/skills/demo/SKILL.md', digest: 'sha256:s', origin: 'added' }],
  };
  assert.deepEqual(getSources(db, project), { contextSources: [], skills: [] }, 'a project with no set has none in force');
  transaction(db, () => replaceSources(db, project, first, at(1), 'jnl_1'));
  // Read as before: by kind, then by path.
  assert.deepEqual(getSources(db, project), { contextSources: [first.contextSources[1], first.contextSources[0]], skills: [] });
  transaction(db, () => replaceSources(db, project, second, at(2), 'jnl_2'));
  assert.deepEqual(getSources(db, project), second);
  assert.deepEqual(
    listSourceSets(db, project).map((s) => [s.projectId, s.actId, s.acceptedAt, s.sources]),
    [
      [project, 'jnl_1', at(1), first],
      [project, 'jnl_2', at(2), second],
    ],
  );
  // A set names an act that exists, or none; it is never changed or removed.
  assert.throws(() => transaction(db, () => replaceSources(db, project, first, at(3), 'jnl_none')), /FOREIGN KEY constraint failed/);
  assert.equal(listSourceSets(db, project).length, 2);
  assert.throws(() => db.run(`UPDATE project_source_sets SET accepted_at = '${at(9)}'`), /a set of sources is kept as it was/);
  assert.throws(() => db.run('DELETE FROM project_source_sets'), /a set of sources is kept as it was/);
  db.close();
});

test('every draft written is kept in a history that is only added to: three drafts of one revision leave three rows', async () => {
  const db = openDatabase(await dbPath());
  const at = (n: number): string => new Date(Date.UTC(2026, 11, 21, 0, 0, n)).toISOString();
  insertProject(db, 'prj_1' as ProjectId, '/p', at(0));
  db.run(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, requester, original_request, created_at, updated_at)
     VALUES ('ord_1', 'prj_1', 1, 1, 'draft', 'direct', 'cli', NULL, 'r', '${at(0)}', '${at(0)}')`,
  );
  const draft = (title: string): WorkOrder => ({ title }) as unknown as WorkOrder;
  transaction(db, () => {
    saveDraft(db, 'ord_1', 1, draft('one'), at(1));
    saveDraft(db, 'ord_1', 1, draft('two'), at(2));
    saveDraft(db, 'ord_1', 1, draft('three'), at(3));
    saveDraft(db, 'ord_1', 2, draft('other'), at(4));
  });
  approveRevision(db, 'ord_1', 1, at(5));
  // An approved revision cannot change, and a refused draft leaves nothing in the history.
  assert.throws(() => saveDraft(db, 'ord_1', 1, draft('four'), at(6)), /an approved revision cannot change/);
  const history = (): unknown[][] => listDraftHistory(db, 'ord_1').map((h) => [h.orderId, h.revision, h.sequence, (h.workOrder as unknown as { title: string }).title, h.writtenAt]);
  assert.deepEqual(history(), [
    ['ord_1', 1, 1, 'one', at(1)],
    ['ord_1', 1, 2, 'two', at(2)],
    ['ord_1', 1, 3, 'three', at(3)],
    ['ord_1', 2, 1, 'other', at(4)],
  ]);
  // The revision holds its latest draft, as before.
  assert.deepEqual(db.query('SELECT revision, work_order FROM order_revisions ORDER BY revision').all(), [
    { revision: 1, work_order: '{"title":"three"}' },
    { revision: 2, work_order: '{"title":"other"}' },
  ]);
  assert.throws(() => db.run("UPDATE draft_history SET work_order = '{}'"), /a draft is kept as it was written/);
  assert.throws(() => db.run('DELETE FROM draft_history'), /a draft is kept as it was written/);
  db.close();
});

test('a newer version over an older state directory: its start records the run before it that ended without a stop, the upgrade with user_version before and after, and a program that reports another version', async () => {
  const path = await dbPath();
  const seed = new Database(path);
  seed.run('PRAGMA foreign_keys = ON');
  for (const migration of MIGRATIONS.filter((m) => m.version <= 25)) seed.run(migration.sql);
  seed.run('PRAGMA user_version = 25');
  const at = (n: number): string => new Date(Date.UTC(2026, 11, 21, 0, 0, n)).toISOString();
  const wall: StartFacts['wall'] = { mode: 'srt', detail: null, modeFrom: 'default', readFrom: 'none', directories: [] };
  const earlier: StartFacts = {
    version: '0.0.1',
    pid: 111,
    host: 'machine-a',
    database: { before: 24, after: 25 },
    programs: [{ executor: 'claude-code', program: '/opt/claude', version: '1.0.0', detail: null }],
    wall,
    variables: {},
    credentialVariables: {},
  };
  const entry = seed.query(`INSERT INTO journal (entry_id, at, version, kind, actor, outcome, payload) VALUES (?, ?, '0.0.1', ?, ?, 'done', ?)`);
  // The older service started, a person acted, and it ended without a stop.
  entry.run('jnl_A', at(1), 'service.start', 'service', JSON.stringify(earlier));
  entry.run('jnl_B', at(5), 'order.submit', 'person:ann', '{}');
  seed.close();

  const opened = openMigrated(path);
  const db = opened.db;
  assert.deepEqual([opened.before, opened.after], [25, LATEST_MIGRATION], 'user_version before and after the migrations');
  const facts: StartFacts = { ...earlier, version: VERSION, pid: 222, database: { before: opened.before, after: opened.after }, programs: [{ executor: 'claude-code', program: '/opt/claude', version: '1.1.0', detail: null }] };
  const started = recordStart(db, facts, () => at(9));
  const written = listEntries(db, { since: at(9) });
  const one = (kind: string): (typeof written)[number] => {
    const found = written.filter((e) => e.kind === kind);
    assert.equal(found.length, 1, `one entry of ${kind}: ${JSON.stringify(written.map((e) => e.kind))}`);
    return found[0] as (typeof written)[number];
  };
  const ended = one('service.ended_without_stop');
  assert.deepEqual([ended.actor, ended.outcome, ended.code], ['service', 'failed', 'ended_without_stop']);
  assert.deepEqual(ended.payload, { start: 'jnl_A', startedAt: at(1), pid: 111, version: '0.0.1', lastEntryAt: at(5) });
  const upgrade = one('service.upgrade');
  assert.deepEqual([upgrade.actor, upgrade.outcome], ['service', 'done']);
  assert.deepEqual(upgrade.payload, { from: '0.0.1', to: VERSION, database: { before: 25, after: LATEST_MIGRATION }, start: started.startId });
  const start = one('service.start');
  assert.equal(start.entryId, started.startId);
  assert.deepEqual(start.payload, facts);
  const program = one('service.program');
  assert.deepEqual(program.payload, { executor: 'claude-code', before: { program: '/opt/claude', version: '1.0.0' }, after: { program: '/opt/claude', version: '1.1.0' }, start: started.startId });
  assert.equal(written.filter((e) => e.kind === 'service.wall').length, 0, 'the wall is as it was');
  assert.deepEqual(started.seen.get('claude-code'), { program: '/opt/claude', version: '1.1.0' });

  // A stop names its start: the next start of the same version, with no migration, finds nothing but itself; a wall that
  // differs from the last start's is an entry with both.
  transaction(db, () => insertEntry(db, { entryId: 'jnl_C', at: at(20), kind: 'service.stop', actor: 'service', caller: null, projectId: null, orderId: null, outcome: 'done', code: null, message: null, payload: { start: started.startId, by: 'signal', signal: 'SIGTERM' } }));
  const off: StartFacts['wall'] = { mode: 'off', detail: 'Turned off by the owner (VIGIVELA_WALL=off).', modeFrom: 'variable', readFrom: 'none', directories: [] };
  const again = recordStart(db, { ...facts, pid: 333, database: { before: LATEST_MIGRATION, after: LATEST_MIGRATION }, wall: off }, () => at(30));
  const next = listEntries(db, { since: at(30) });
  assert.deepEqual(next.map((e) => e.kind).sort(), ['service.start', 'service.wall']);
  assert.deepEqual(next.find((e) => e.kind === 'service.wall')?.payload, { before: wall, after: off, start: again.startId });

  // A new state directory is no upgrade.
  const fresh = openMigrated(await dbPath());
  assert.deepEqual([fresh.before, fresh.after], [0, LATEST_MIGRATION]);
  recordStart(fresh.db, { ...facts, database: { before: 0, after: LATEST_MIGRATION } }, () => at(40));
  assert.deepEqual(listEntries(fresh.db).map((e) => e.kind), ['service.start']);
  fresh.db.close();
  db.close();
});

test('the Codex account migration preserves old Claude exchanges and adds an empty control journal', async () => {
  const path = await dbPath();
  const old = new Database(path);
  for (const migration of MIGRATIONS.filter(migration => migration.version <= 27)) old.run(migration.sql);
  old.run("INSERT INTO login_exchanges (exchange_id, who, payer, started_at, state) VALUES ('old', 'person:owner', 'subscription:max', '2026-12-21T00:00:00.000Z', 'wanted')");
  old.run("INSERT INTO journal (entry_id, at, version, kind, actor, outcome, payload) VALUES ('jnl_old', '2026-12-21T00:00:00.000Z', '0.0.1', 'service.start', 'service', 'done', '{}')");
  old.run('PRAGMA user_version = 27');
  old.close();
  const db = openDatabase(path);
  assert.equal(userVersion(db), LATEST_MIGRATION);
  assert.deepEqual(db.query('SELECT exchange_id, agent, payer, state FROM login_exchanges').all(), [
    { exchange_id: 'old', agent: 'claude-code', payer: 'subscription:max', state: 'wanted' },
  ]);
  assert.deepEqual(db.query('SELECT * FROM codex_control_runs').all(), []);
  assert.deepEqual(db.query("SELECT entry_id, kind FROM journal WHERE entry_id = 'jnl_old'").all(), [{ entry_id: 'jnl_old', kind: 'service.start' }]);
  db.close();
});

test('a series placed before orders could depend on each other as a graph goes on: each depends on the one before, and what joined keeps its order', async () => {
  const path = await dbPath();
  const old = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 32)) old.run(migration.sql);
  old.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', 't', 't')");
  old.run("INSERT INTO series (series_id, project_id, title, branch, main_line, created_at) VALUES ('ser_1', 'prj_1', 'Offline', 'vigivela/ser_1', 'main', 't')");
  // One joined, one found everything there, one ended without a result and the owner had it go on, one is at work, one waits for its turn.
  const orders: [state: string, outcome: string | null, began: boolean, joined: boolean][] = [['waiting_for_person', null, true, true], ['closed', 'succeeded', true, false], ['closed', 'failed', true, false], ['running', null, true, false], ['received', null, false, false]];
  for (const [i, [state, outcome, began, joined]] of orders.entries()) {
    const id = `ord_${i + 1}`;
    old.query("INSERT INTO orders (order_id, project_id, revision, state_version, state, outcome, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, 'prj_1', 1, 1, ?, ?, 'person', 'cli', 'x', 't', 't')").run(id, state, outcome);
    old.query("INSERT INTO series_orders (order_id, series_id, place, joined_at) VALUES (?, 'ser_1', ?, ?)").run(id, i + 1, joined ? 't' : null);
    if (began) old.query("INSERT INTO order_trees (order_id, top, prefix, git_dir, main_line, base, branch, tree) VALUES (?, '/p', '', '/p/.git', 'main', 'b', ?, '/t')").run(id, `vigivela/${id}`);
  }
  old.run("UPDATE series_orders SET passed_at = 't' WHERE place = 3");
  old.run('PRAGMA user_version = 32');
  old.close();
  const db = openDatabase(path);
  assert.deepEqual(
    placesOf(db, 'ser_1').map((p) => [p.place, p.after, p.line, p.upto]),
    [[1, [], 1, 0], [2, ['ord_1'], 2, 1], [3, ['ord_2'], null, 2], [4, ['ord_3'], null, 3], [5, ['ord_4'], null, 0]],
  );
  const { turns, stops } = standingOf(db, 'ser_1');
  assert.deepEqual([turns, stops], [[], []]);
  assert.deepEqual(heldTo(membersOf(db, 'ser_1'), 3).map((m) => m.place), [1, 2]);
  markInLine(db, 'ord_4', 'u');
  assert.equal(placesOf(db, 'ser_1')[3]?.line, 3);
  assert.throws(() => db.run('DELETE FROM series_after'), /depends on/);
  db.close();
});

test('an order stopped with its attempts used up before more could be given is offered them once the database is upgraded, and no other one', async () => {
  const path = await dbPath();
  const old = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 33)) old.run(migration.sql);
  old.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', 't', 't')");
  const stopped: [cause: string, detail: string][] = [
    ['limit_reached', 'Review 3: 33/34 criteria pass. Failed: U. The attempt limit of 3 is used up.'],
    ['limit_reached', 'The token budget of 1000 is used up (1000 tokens recorded).'],
    ['authorization_revoked', 'The grant for revision 1 was revoked.'],
  ];
  for (const [i, [cause, detail]] of stopped.entries()) {
    old.query("INSERT INTO orders (order_id, project_id, revision, state_version, state, step, waiting, pending_decision, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, 'prj_1', 1, 7, 'blocked', 'execute', ?, ?, 'person', 'cli', 'x', 't', 't')").run(
      `ord_${i}`,
      JSON.stringify({ cause, detail }),
      JSON.stringify({ kind: 'resolve_block', reason: detail, commands: ['fail', 'cancel'] }),
    );
  }
  old.run('PRAGMA user_version = 33');
  old.close();
  const db = openDatabase(path);
  const rows = db.query<{ p: string; state_version: number }, []>('SELECT pending_decision AS p, state_version FROM orders ORDER BY order_id').all();
  assert.deepEqual(rows.map((r) => [(JSON.parse(r.p) as { commands: string[] }).commands, r.state_version]), [[['retry', 'fail', 'cancel'], 7], [['fail', 'cancel'], 7], [['fail', 'cancel'], 7]]);
  assert.equal((JSON.parse(rows[0]?.p ?? '') as { reason: string }).reason, stopped[0]?.[1]);
  db.close();
});

test('a question asked before answers could be offered has none, and one asked since keeps them and what it says in the owner\'s language', async () => {
  const path = await dbPath();
  const old = new Database(path);
  for (const migration of MIGRATIONS.filter((m) => m.version <= 37)) old.run(migration.sql);
  old.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES ('prj_1', '/p', 't', 't')");
  old.run("INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES ('ord_1', 'prj_1', 1, 1, 'waiting_for_person', 'person', 'cli', 'x', 't', 't')");
  old.run("INSERT INTO questions (question_id, order_id, revision, attempt_id, text, evidence, expected_decision, return_step, asked_at) VALUES ('que_1', 'ord_1', 1, 'att_1', 'Which?', '[]', 'One.', 'intake', 't')");
  old.run('PRAGMA user_version = 37');
  old.close();
  const db = openDatabase(path);
  const choices = [{ answer: 'a', recommended: true, answerIn: '甲' }, { answer: 'b', recommended: false }];
  insertQuestion(db, { questionId: 'que_2', orderId: 'ord_1', revision: 1, attemptId: 'att_2', text: 'And?', evidence: [], expectedDecision: 'One.', choices, textIn: { language: 'zh-TW', text: '還有？' }, returnStep: 'intake', askedAt: 'u' });
  assert.deepEqual(listQuestions(db, 'ord_1', 1).map((q) => [q.questionId, q.choices, q.textIn]), [['que_1', undefined, undefined], ['que_2', choices, { language: 'zh-TW', text: '還有？' }]]);
  db.close();
});
