// Storage for where a project's results go, and for the directory and branch
// an order works in (src/engine/repository.ts makes them).
import type { DeliveryChoice } from '../core/contracts.ts';
import type { Database } from './database.ts';

// Where the results of a project go now: its newest choice. A project that
// never chose has them written straight into its directory.
export function deliveryOf(db: Database, projectId: string): DeliveryChoice {
  const row = db
    .query<{ way: string; main_line: string | null }, [string]>('SELECT way, main_line FROM project_deliveries WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  return row?.way === 'branch' && row.main_line !== null ? { way: 'branch', mainLine: row.main_line } : { way: 'directory' };
}

export function insertDelivery(db: Database, d: { deliveryId: string; projectId: string; actId: string | null; choice: DeliveryChoice; chosenAt: string }): void {
  db.query('INSERT INTO project_deliveries (delivery_id, project_id, act_id, way, main_line, chosen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    d.deliveryId,
    d.projectId,
    d.actId,
    d.choice.way,
    d.choice.way === 'branch' ? d.choice.mainLine : null,
    d.chosenAt,
  );
}

export interface OrderTreeRow {
  orderId: string;
  // The top directory of the owner's checkout, and where the project lies in it ('' for the top itself).
  top: string;
  prefix: string;
  // The directory git keeps the repository in.
  gitDir: string;
  mainLine: string;
  // The commit the order starts from.
  base: string;
  branch: string;
  // The order's worktree: a checkout of the whole repository.
  tree: string;
  // When the worktree stood, with what git ignores copied into it; null until then.
  readyAt: string | null;
  // The commit last offered to the owner.
  delivered: string | null;
  // Paths of the result that git ignores: they are in the worktree and not in the branch.
  ignored: string[];
  // The commit of the main line that holds the order.
  takenIn: string | null;
  // The main line had moved on since the order began, and was merged into it first.
  merged: boolean;
  // Once the worktree is gone: where the files git ignores were put (null where there were none), and whether the branch was kept.
  keptIn: string | null;
  branchKept: boolean | null;
  removedAt: string | null;
}

interface RawTree {
  order_id: string;
  top: string;
  prefix: string;
  git_dir: string;
  main_line: string;
  base: string;
  branch: string;
  tree: string;
  ready_at: string | null;
  delivered: string | null;
  ignored: string;
  taken_in: string | null;
  merged: number;
  kept_in: string | null;
  branch_kept: number | null;
  removed_at: string | null;
}

const toTree = (r: RawTree): OrderTreeRow => ({
  orderId: r.order_id,
  top: r.top,
  prefix: r.prefix,
  gitDir: r.git_dir,
  mainLine: r.main_line,
  base: r.base,
  branch: r.branch,
  tree: r.tree,
  readyAt: r.ready_at,
  delivered: r.delivered,
  ignored: JSON.parse(r.ignored) as string[],
  takenIn: r.taken_in,
  merged: r.merged === 1,
  keptIn: r.kept_in,
  branchKept: r.branch_kept === null ? null : r.branch_kept === 1,
  removedAt: r.removed_at,
});

export type NewOrderTree = Pick<OrderTreeRow, 'orderId' | 'top' | 'prefix' | 'gitDir' | 'mainLine' | 'base' | 'branch' | 'tree'>;

export function insertOrderTree(db: Database, t: NewOrderTree): void {
  db.query('INSERT INTO order_trees (order_id, top, prefix, git_dir, main_line, base, branch, tree) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    t.orderId,
    t.top,
    t.prefix,
    t.gitDir,
    t.mainLine,
    t.base,
    t.branch,
    t.tree,
  );
}

// The order's directory and branch; undefined for an order that works in the project itself.
export function orderTreeOf(db: Database, orderId: string): OrderTreeRow | undefined {
  const row = db.query<RawTree, [string]>('SELECT * FROM order_trees WHERE order_id = ?').get(orderId);
  return row ? toTree(row) : undefined;
}

// Every worktree that may still stand.
export function standingTrees(db: Database): OrderTreeRow[] {
  return db.query<RawTree, []>('SELECT * FROM order_trees WHERE removed_at IS NULL ORDER BY rowid').all().map(toTree);
}

export const markTreeReady = (db: Database, orderId: string, now: string): void => void db.query('UPDATE order_trees SET ready_at = ? WHERE order_id = ?').run(now, orderId);

// The files of the result that git ignores were put into `keptIn`, before the worktree goes.
export function recordKept(db: Database, orderId: string, ignored: readonly string[], keptIn: string): void {
  db.query('UPDATE order_trees SET ignored = ?, kept_in = ? WHERE order_id = ?').run(JSON.stringify(ignored), keptIn, orderId);
}

export const markTreeRemoved = (db: Database, orderId: string, branchKept: boolean, now: string): void => void db.query('UPDATE order_trees SET branch_kept = ?, removed_at = ? WHERE order_id = ?').run(branchKept ? 1 : 0, now, orderId);

export function recordDelivered(db: Database, orderId: string, commit: string, ignored: readonly string[]): void {
  db.query('UPDATE order_trees SET delivered = ?, ignored = ? WHERE order_id = ?').run(commit, JSON.stringify(ignored), orderId);
}

export function recordTakenIn(db: Database, orderId: string, commit: string, merged: boolean): void {
  db.query('UPDATE order_trees SET taken_in = ?, merged = ? WHERE order_id = ?').run(commit, merged ? 1 : 0, orderId);
}
