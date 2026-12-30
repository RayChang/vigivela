// The removal of a project (design of the dashboard, section 8): the only place that deletes orders. A row of `removals`
// stands from the moment its owner confirmed until nothing of the project is left, and the guards against deleting let go
// only of what belongs to a project that has such a row.
import type { JournalCaller } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

// What lies in the state directory for the project, by the IDs its places are named with.
export interface RemovalFiles {
  root: string;
  orders: string[];
  // The orders with a worktree that may still stand, each with the repository that lists it.
  trees: { orderId: string; gitDir: string }[];
  // What names a work copy: an attempt.
  copies: string[];
  cases: string[];
}

export interface Removal {
  projectId: ProjectId;
  begunAt: string;
  orders: number;
  // Who agreed to it, for the line of the journal that says so.
  actor: string;
  caller: JournalCaller | null;
  // Null while the project's rows are still there.
  files: RemovalFiles | null;
}

const ids = (db: Database, sql: string, projectId: string): string[] => db.query<{ id: string }, [string]>(sql).all(projectId).map((row) => row.id);

export function beginRemoval(db: Database, projectId: string, { orders, actor, caller }: Pick<Removal, 'orders' | 'actor' | 'caller'>, now: string): void {
  db.query('INSERT INTO removals (project_id, begun_at, orders, actor, caller) VALUES (?, ?, ?, ?, ?)').run(projectId, now, orders, actor, caller === null ? null : JSON.stringify(caller));
}

export const isBeingRemoved = (db: Database, projectId: string): boolean => db.query('SELECT 1 FROM removals WHERE project_id = ?').get(projectId) !== null;

// For what is written down after a wait: the project may have been removed meanwhile, or is being removed.
export function stillThere(db: Database, projectId: string): void {
  if (!isBeingRemoved(db, projectId) && db.query('SELECT 1 FROM projects WHERE project_id = ?').get(projectId) !== null) return;
  throw new VigivelaError('project_not_registered', 'Nothing was changed: this project has just been removed, or is being removed at this moment.', { projectId });
}

export function listRemovals(db: Database): Removal[] {
  return db
    .query<{ project_id: string; begun_at: string; orders: number; actor: string; caller: string | null; files: string | null }, []>('SELECT * FROM removals ORDER BY begun_at')
    .all()
    .map((row) => ({ projectId: row.project_id as ProjectId, begunAt: row.begun_at, orders: row.orders, actor: row.actor, caller: row.caller === null ? null : (JSON.parse(row.caller) as JournalCaller), files: row.files === null ? null : (JSON.parse(row.files) as RemovalFiles) }));
}

// The mark is taken away: the removal was given up before anything was deleted, or nothing is left to do.
export const endRemoval = (db: Database, projectId: string): void => void db.query('DELETE FROM removals WHERE project_id = ?').run(projectId);

// --- The keys that stay hidden -----------------------------------------------------------------

export const hideKeysOf = (db: Database, root: string, now: string): void => void db.query('INSERT OR REPLACE INTO hidden_keys (root, since) VALUES (?, ?)').run(root, now);

// The roots of removed projects whose folder of keys was not empty.
export const hiddenKeyRoots = (db: Database): string[] => db.query<{ root: string }, []>('SELECT root FROM hidden_keys ORDER BY root').all().map((row) => row.root);

// --- The rows --------------------------------------------------------------------------------------

const ITS_ORDERS = '(SELECT order_id FROM orders WHERE project_id = ?1)';
const ITS_SERIES = '(SELECT series_id FROM series WHERE project_id = ?1)';
const ITS_RUNS = '(SELECT run_id FROM canary_runs WHERE project_id = ?1)';

// Every table that holds something of a project, with what of it is the project's. What is found through other rows goes
// before those. test/unit/removals.test.ts asks the database for its tables, so that one that is missing here is noticed.
const ROWS: readonly (readonly [table: string, where: string])[] = [
  // The engine's own record of an order's way: its key is the order's ID and a revision.
  ...(['lg_writes', 'lg_checkpoints'] as const).map((table) => [table, `substr(thread_id, 1, instr(thread_id || ':', ':') - 1) IN ${ITS_ORDERS}`] as const),
  ['call_runs', `order_id IN ${ITS_ORDERS} OR (call_kind = 'canary' AND call_id IN ${ITS_RUNS})`],
  ['criterion_results', `review_id IN (SELECT review_id FROM reviews WHERE order_id IN ${ITS_ORDERS})`],
  ['series_after', `order_id IN ${ITS_ORDERS}`],
  ['series_orders', `order_id IN ${ITS_ORDERS} OR series_id IN ${ITS_SERIES}`],
  ...(
    ['agreement_points', 'artifacts', 'attempts', 'authorizations', 'blocks', 'check_runs', 'claims', 'draft_history', 'notices', 'observations', 'operation_intents', 'order_events', 'order_requests', 'order_revisions', 'order_trees', 'questions', 'reports', 'reviews', 'role_calls', 'usage_records'] as const
  ).map((table) => [table, `order_id IN ${ITS_ORDERS}`] as const),
  ['journal', `project_id = ?1 OR order_id IN ${ITS_ORDERS}`],
  ...(
    ['audits', 'canary_cases', 'canary_runs', 'client_requests', 'gate_holds', 'system_decisions', 'project_check_sets', 'project_check_tries', 'project_deliveries', 'project_executor_choices', 'project_policy_sets', 'project_source_sets', 'project_sources', 'series', 'orders', 'projects'] as const
  ).map((table) => [table, 'project_id = ?1'] as const),
];

// What of the project lies in the state directory. Asked before its rows go.
export function filesOfProject(db: Database, projectId: string, root: string): RemovalFiles {
  return {
    root,
    orders: ids(db, 'SELECT order_id AS id FROM orders WHERE project_id = ?', projectId),
    trees: db
      .query<{ orderId: string; gitDir: string }, [string]>('SELECT order_id AS orderId, git_dir AS gitDir FROM order_trees WHERE removed_at IS NULL AND order_id IN (SELECT order_id FROM orders WHERE project_id = ?)')
      .all(projectId),
    copies: ids(db, 'SELECT attempt_id AS id FROM attempts WHERE order_id IN (SELECT order_id FROM orders WHERE project_id = ?)', projectId),
    cases: ids(db, 'SELECT case_id AS id FROM canary_cases WHERE project_id = ?', projectId),
  };
}

// Delete every row of a project whose removal is under way, and note what is left to do outside the database. Call inside
// a transaction. Rows point at each other in both directions, so what they point at is looked at when it ends.
export function deleteRowsOf(db: Database, projectId: string, root: string): RemovalFiles {
  const files = filesOfProject(db, projectId, root);
  db.run('PRAGMA defer_foreign_keys = ON');
  for (const [table, where] of ROWS) db.query(`DELETE FROM ${table} WHERE ${where}`).run(projectId);
  // The texts of calls are shared: those that no call names any more.
  db.run('DELETE FROM call_texts WHERE digest NOT IN (SELECT sent_digest FROM call_runs WHERE removed_at IS NULL)');
  db.query('UPDATE removals SET files = ? WHERE project_id = ?').run(JSON.stringify(files), projectId);
  return files;
}

// Give the space back and empty the write-ahead log, so that what was deleted is in neither file. Outside any transaction.
export function clearTheFile(db: Database): void {
  db.run('VACUUM');
  emptyTheLog(db);
}

export function emptyTheLog(db: Database): void {
  const said = db.query<{ busy: number }, []>('PRAGMA wal_checkpoint(TRUNCATE)').get();
  if (said?.busy) throw new Error('the write-ahead log of the database is in use and could not be emptied');
}

// The last trace: the row that held the folder's path. It is written over and not only let go of.
export function eraseRemoval(db: Database, projectId: string): void {
  const { secure_delete: usual } = db.query<{ secure_delete: number }, []>('PRAGMA secure_delete').get() ?? { secure_delete: 0 };
  db.run('PRAGMA secure_delete = ON');
  try {
    endRemoval(db, projectId);
  } finally {
    db.run(`PRAGMA secure_delete = ${usual}`);
  }
  emptyTheLog(db);
}
