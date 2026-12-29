// Removing a project deletes every row of it and none of another's. The tables are asked from the database, so that one
// that is added later and not thought of in src/store/removals.ts makes this fail.
import { afterEach, expect, test } from 'bun:test';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { OrderTrees } from '../../src/engine/ordertree.ts';
import { requireProject, type ServiceContext } from '../../src/service/handlers.ts';
import { handleRemoval } from '../../src/service/removing.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { insertOrderRequest, insertOrderTree, openRequests, recordClosedThere, recordDelivered, updateOrderRequest } from '../../src/store/deliveries.ts';
import { insertOrder, listOrders } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';
import { beginRemoval, clearTheFile, deleteRowsOf, eraseRemoval, listRemovals } from '../../src/store/removals.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

interface Column {
  name: string;
  type: string;
  pk: number;
}

// What is the machine's and no project's, and the removal's own.
const MACHINE = ['codex_control_runs', 'login_exchanges', 'login_holds', 'machine_settings', 'tryouts', 'schema_migrations', 'removals', 'hidden_keys'];

const tablesOf = (db: Database): string[] => db.query<{ name: string }, []>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name);

// One row in every table for a project, with the project's word in every text of it, joined as the tables are.
function fill(db: Database, word: string, tables: readonly string[]): void {
  const special: Record<string, string> = { 'call_runs.call_kind': 'attempt', 'call_runs.sent_digest': `${word}-text`, 'call_texts.digest': `${word}-text`, 'lg_checkpoints.thread_id': `${word}-order:r1`, 'lg_writes.thread_id': `${word}-order:r1` };
  const value = (table: string, column: Column, alone: boolean): string | number | null => {
    const at = `${table}.${column.name}`;
    if (special[at] !== undefined) return special[at];
    if (column.name === 'project_id') return `${word}-project`;
    if (column.name === 'order_id') return `${word}-order`;
    // A run whose text was let go of names none.
    if (at === 'call_runs.removed_at' || at === 'call_runs.removed_entry') return null;
    const key = db.query<{ from: string; table: string; to: string | null }, []>(`PRAGMA foreign_key_list(${table})`).all().find((k) => k.from === column.name);
    if (key) return `${word}-${key.table}-${key.to ?? column.name}`;
    if (/INT|REAL/.test(column.type)) return alone && column.pk > 0 ? null : 1;
    return `${word}-${table}-${column.name}`;
  };
  for (const table of tables) {
    const columns = db.query<Column, []>(`PRAGMA table_info(${table})`).all();
    db.query(`INSERT INTO ${table} (${columns.map((c) => c.name).join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...columns.map((c) => value(table, c, columns.filter((k) => k.pk > 0).length === 1)));
  }
}

const holding = (db: Database, word: string, tables: readonly string[]): string[] => tables.filter((table) => db.query<Record<string, unknown>, []>(`SELECT * FROM ${table}`).all().some((row) => JSON.stringify(row).includes(word)));

test('every row of the project goes, wherever it is, and none of another project', async () => {
  const path = join(await makeTempDir('vgv-removals-'), 'test.db');
  const db = openDatabase(path);
  const tables = tablesOf(db).filter((t) => !MACHINE.includes(t));
  expect(tables.length).toBeGreaterThan(40);
  db.run('PRAGMA foreign_keys = OFF');
  db.run('PRAGMA ignore_check_constraints = ON');
  fill(db, 'crimson', tables);
  fill(db, 'walnut', tables);
  // A replay has no order of its own, and is found through its run.
  db.run("INSERT INTO call_runs (run_id, call_kind, call_id, place, sent_digest, started_at) VALUES ('crimson-replay', 'canary', 'crimson-canary_runs-run_id', 1, 'crimson-replayed', 'then')");
  db.run("INSERT INTO call_texts (digest, text, bytes, stored_bytes) VALUES ('crimson-replayed', 'crimson', 1, 1)");
  db.run('PRAGMA ignore_check_constraints = OFF');
  db.run('PRAGMA foreign_keys = ON');
  expect(holding(db, 'crimson', tables)).toEqual(tables);

  // Without its owner's word nothing of it can be deleted.
  expect(() => transaction(db, () => deleteRowsOf(db, 'crimson-project', '/there/crimson'))).toThrow();
  expect(holding(db, 'crimson', tables)).toEqual(tables);

  beginRemoval(db, 'crimson-project', { orders: 1, actor: 'person:ada', caller: null }, '2026-12-29T00:00:00.000Z');
  transaction(db, () => deleteRowsOf(db, 'crimson-project', '/there/crimson'));
  expect(holding(db, 'crimson', tables)).toEqual([]);
  expect(holding(db, 'walnut', tables)).toEqual(tables);
  // The row of the removal holds what is still to be done.
  expect(listRemovals(db)).toMatchObject([{ projectId: 'crimson-project', files: { root: '/there/crimson', orders: ['crimson-order'], copies: ['crimson-attempts-attempt_id'], cases: ['crimson-canary_cases-case_id'] } }]);
  clearTheFile(db);
  eraseRemoval(db, 'crimson-project');
  for (const file of [path, `${path}-wal`]) expect(readFileSync(file).includes('crimson')).toBe(false);
  expect(readFileSync(path).includes('walnut')).toBe(true);
  // What is left is guarded as before.
  expect(() => db.run("DELETE FROM journal WHERE project_id = 'walnut-project'")).toThrow('never deleted');
  db.close();
});

test('an order that waits to be taken in is counted with its ignored files, and none joins once the removal has begun', async () => {
  const dir = await makeTempDir('vgv-removals-');
  const db = openDatabase(join(dir, 'test.db'));
  const now = '2026-12-10T00:00:00.000Z';
  const projectId = newProjectId();
  insertProject(db, projectId, dir, now);
  const place = (): string => {
    const orderId = newOrderId();
    insertOrder(db, { orderId, projectId, revision: 1, stateVersion: 1, state: 'waiting_for_person', sourceKind: 'direct', sourceInterface: 'cli', requester: 'me', originalRequest: 'Sort the list', createdAt: now, updatedAt: now });
    return orderId;
  };
  const orderId = place();
  const tree = join(dir, 'orders', orderId, 'tree');
  mkdirSync(tree, { recursive: true });
  insertOrderTree(db, { orderId, top: dir, prefix: '', gitDir: join(dir, '.git'), mainLine: 'main', base: 'c0', branch: `vigivela/${orderId}`, tree });
  recordDelivered(db, orderId, 'c1', ['local.cfg']);
  const view = handleRemoval({ db } as ServiceContext, { projectId });
  expect([view.onlyHere, view.branches]).toEqual([{ orders: 1, directory: join(dir, 'orders') }, 1]);

  // A request counts from when it is known to be open there until it is merged, closed or gone.
  insertOrderRequest(db, orderId, { name: 'origin', host: 'example.com', path: 'owner/app', web: null, service: 'github' });
  const requests = (change: Parameters<typeof updateOrderRequest>[2], closed = false): number => {
    updateOrderRequest(db, orderId, change);
    recordClosedThere(db, orderId, closed);
    return handleRemoval({ db } as ServiceContext, { projectId }).requests;
  };
  expect([requests({ sent: 'c1', address: 'https://example.com/new', opens: 'form' }), requests({ address: 'https://example.com/1', opens: 'request' }), requests({}, true), requests({ gone: true })]).toEqual([0, 1, 0, 0]);
  // Two orders of a series share the first request, which was closed; a third opened another one, which is what counts.
  const [second, third] = [place(), place()] as const;
  for (const id of [second, third]) {
    insertOrderTree(db, { orderId: id, top: dir, prefix: '', gitDir: join(dir, '.git'), mainLine: 'main', base: 'c0', branch: `vigivela/${id}`, tree: join(dir, 'orders', id, 'tree') });
    insertOrderRequest(db, id, { name: 'origin', host: 'example.com', path: 'owner/app', web: null, service: 'github' });
  }
  updateOrderRequest(db, orderId, { gone: false });
  updateOrderRequest(db, second, { address: 'https://example.com/1', opens: 'request' });
  recordClosedThere(db, second, true);
  updateOrderRequest(db, third, { address: 'https://example.com/2', opens: 'request' });
  recordClosedThere(db, third, false);
  expect(openRequests(db, [orderId, second, third])).toEqual(['https://example.com/2']);
  updateOrderRequest(db, third, { seen: 'told' });
  expect(openRequests(db, [orderId, second, third])).toEqual([]);

  beginRemoval(db, projectId, { orders: 1, actor: 'person:me', caller: null }, now);
  expect(place).toThrow(/Nothing was changed: this project has just been removed/);
  expect(listOrders(db, projectId).length).toBe(3);
  // What was under way before is still written down.
  expect(() => requireProject(db, { projectId })).toThrow(/being removed/);
  expect(requireProject(db, { projectId }, true).projectId).toBe(projectId);
  // One that was asked for before the removal and comes to be written after it is refused the same way.
  transaction(db, () => deleteRowsOf(db, projectId, dir));
  eraseRemoval(db, projectId);
  expect(place).toThrow(/Nothing was changed: this project has just been removed/);
  db.close();
});

test('where the place of an order is a link, the link goes and what it leads to stays', async () => {
  const dir = await makeTempDir('vgv-removals-');
  const outside = join(dir, 'outside');
  mkdirSync(join(outside, 'tree'), { recursive: true });
  mkdirSync(join(dir, 'orders', 'ord_2'), { recursive: true });
  mkdirSync(join(dir, '.git'));
  writeFileSync(join(outside, 'tree', 'mine.txt'), 'mine');
  symlinkSync(outside, join(dir, 'orders', 'ord_1'));
  symlinkSync(join(outside, 'tree'), join(dir, 'orders', 'ord_2', 'tree'));
  const trees = new OrderTrees({ db: openDatabase(join(dir, 'test.db')), base: join(dir, 'orders'), hidden: () => [], now: () => '' });
  for (const id of ['ord_1', 'ord_2']) expect(await trees.drop(dir, join(dir, '.git'), id)).toBe(true);
  expect([existsSync(join(outside, 'tree', 'mine.txt')), existsSync(join(dir, 'orders', 'ord_1')), existsSync(join(dir, 'orders', 'ord_2'))]).toEqual([true, false, false]);
});
