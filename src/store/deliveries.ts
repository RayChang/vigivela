// Storage for where a project's results go, and for the directory and branch
// an order works in (src/engine/repository.ts makes them).
import type { DeliveryChoice, OrderRequest, ProjectRemote, SendProblem } from '../core/contracts.ts';
import type { Database } from './database.ts';

// Where the results of a project go now: its newest choice. A project that
// never chose has them written straight into its directory.
export const deliveryOf = (db: Database, projectId: string): DeliveryChoice => chosenDelivery(db, projectId) ?? { way: 'directory' };

// The newest choice as it was made; null where none was.
export function chosenDelivery(db: Database, projectId: string): DeliveryChoice | null {
  const row = db
    .query<{ way: string; main_line: string | null; settings: string | null }, [string]>('SELECT way, main_line, settings FROM project_deliveries WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  if (!row) return null;
  if (row.main_line === null) return { way: 'directory' };
  if (row.settings === null) return { way: 'branch', mainLine: row.main_line };
  return { way: 'request', mainLine: row.main_line, ...(JSON.parse(row.settings) as Omit<Extract<DeliveryChoice, { way: 'request' }>, 'way' | 'mainLine'>) };
}

export function insertDelivery(db: Database, d: { deliveryId: string; projectId: string; actId: string | null; choice: DeliveryChoice; chosenAt: string }): void {
  const { choice } = d;
  db.query('INSERT INTO project_deliveries (delivery_id, project_id, act_id, way, main_line, settings, chosen_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    d.deliveryId,
    d.projectId,
    d.actId,
    choice.way,
    choice.way === 'directory' ? null : choice.mainLine,
    choice.way === 'request' ? JSON.stringify({ remote: choice.remote, with: choice.with, credential: choice.credential }) : null,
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
  // The commit the order's own work stands on: where it began, or the end of its series' line it was put on top of.
  base: string;
  branch: string;
  // The name its branch is sent under: its own, or that of its series (engine/series.ts).
  goesTo: string;
  // The order's worktree: a checkout of the whole repository.
  tree: string;
  // The commit the worktree is still to be set to, after the order was put on another base; null where it is there.
  movesTo: string | null;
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
  base_now: string | null;
  moves_to: string | null;
  branch: string;
  goes_to: string | null;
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
  base: r.base_now ?? r.base,
  movesTo: r.moves_to,
  branch: r.branch,
  goesTo: r.goes_to ?? r.branch,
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

export type NewOrderTree = Pick<OrderTreeRow, 'orderId' | 'top' | 'prefix' | 'gitDir' | 'mainLine' | 'base' | 'branch' | 'tree'> & { goesTo?: string };

export function insertOrderTree(db: Database, t: NewOrderTree): void {
  db.query('INSERT INTO order_trees (order_id, top, prefix, git_dir, main_line, base, branch, tree, goes_to) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    t.orderId,
    t.top,
    t.prefix,
    t.gitDir,
    t.mainLine,
    t.base,
    t.branch,
    t.tree,
    t.goesTo === undefined || t.goesTo === t.branch ? null : t.goesTo,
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

// The work of an order was put on another base, as the commit `to`. Its worktree follows (markMoved).
export const recordMove = (db: Database, orderId: string, base: string, to: string): void => void db.query('UPDATE order_trees SET base_now = ?, moves_to = ? WHERE order_id = ?').run(base, to, orderId);

export const markMoved = (db: Database, orderId: string): void => void db.query('UPDATE order_trees SET moves_to = NULL WHERE order_id = ?').run(orderId);

export const markTreeRemoved = (db: Database, orderId: string, branchKept: boolean, now: string): void => void db.query('UPDATE order_trees SET branch_kept = ?, removed_at = ? WHERE order_id = ?').run(branchKept ? 1 : 0, now, orderId);

export function recordDelivered(db: Database, orderId: string, commit: string, ignored: readonly string[]): void {
  db.query('UPDATE order_trees SET delivered = ?, ignored = ? WHERE order_id = ?').run(commit, JSON.stringify(ignored), orderId);
}

export function recordTakenIn(db: Database, orderId: string, commit: string, merged: boolean): void {
  db.query('UPDATE order_trees SET taken_in = ?, merged = ? WHERE order_id = ?').run(commit, merged ? 1 : 0, orderId);
}

// --- The branch of an order at the project's remote ---------------------------------

export interface OrderRequestRow {
  orderId: string;
  remote: ProjectRemote;
  // How many commits were offered to the owner, and how often one was stopped because of what looks like a secret.
  offers: number;
  secretFinds: number;
  // A commit the owner sends though it holds what looks like a secret.
  cleared: string | null;
  // The main line there as it was known before the branch was first sent.
  mainBefore: string | null;
  // The commit of ours the branch there was last given, and the one it was last seen at.
  sent: string | null;
  there: string | null;
  added: number;
  address: string | null;
  opens: 'request' | 'form' | null;
  notOpened: string | null;
  problem: SendProblem | null;
  problemDetail: string | null;
  problemTries: number;
  nextTry: string | null;
  clash: string[];
  gone: boolean;
  // Its request was closed there without being merged.
  closed: boolean;
  seen: OrderRequest['seen'];
}

const REQUEST_COLUMNS = {
  offers: 'offers',
  secretFinds: 'secret_finds',
  cleared: 'cleared',
  mainBefore: 'main_before',
  sent: 'sent',
  there: 'there',
  added: 'added',
  address: 'address',
  opens: 'opens',
  notOpened: 'not_opened',
  problem: 'problem',
  problemDetail: 'problem_detail',
  problemTries: 'problem_tries',
  nextTry: 'next_try',
  clash: 'clash',
  gone: 'gone',
  closed: 'closed',
  seen: 'seen',
} as const satisfies Partial<Record<keyof OrderRequestRow, string>>;

export const insertOrderRequest = (db: Database, orderId: string, remote: ProjectRemote): void => void db.query('INSERT INTO order_requests (order_id, remote) VALUES (?, ?)').run(orderId, JSON.stringify(remote));

export function orderRequestOf(db: Database, orderId: string): OrderRequestRow | undefined {
  const row = db.query<Record<string, unknown>, [string]>('SELECT * FROM order_requests WHERE order_id = ?').get(orderId);
  if (!row) return undefined;
  const read = Object.fromEntries(Object.entries(REQUEST_COLUMNS).map(([name, column]) => [name, row[column]]));
  return { ...read, orderId, remote: JSON.parse(String(row.remote)), clash: JSON.parse(String(row.clash)), gone: row.gone === 1, closed: row.closed === 1 } as OrderRequestRow;
}

export function updateOrderRequest(db: Database, orderId: string, change: Partial<Omit<OrderRequestRow, 'orderId' | 'remote' | 'closed'>>): void {
  const entries = Object.entries(change) as [keyof typeof REQUEST_COLUMNS, unknown][];
  if (entries.length === 0) return;
  const value = (v: unknown): string | number | null => (Array.isArray(v) ? JSON.stringify(v) : typeof v === 'boolean' ? Number(v) : (v as string | number | null));
  db.query(`UPDATE order_requests SET ${entries.map(([name]) => `${REQUEST_COLUMNS[name]} = ?`).join(', ')} WHERE order_id = ?`).run(...entries.map(([, v]) => value(v)), orderId);
}

// Whether the order's request was closed there without being merged, for every order that shares it. A request is known by
// its address: a series may have had one that was closed, and another after it. Call once the address is on record.
export function recordClosedThere(db: Database, orderId: string, closed: boolean): void {
  db.query('UPDATE order_requests SET closed = ?1 WHERE order_id = ?2 OR address = (SELECT address FROM order_requests WHERE order_id = ?2)').run(Number(closed), orderId);
}

// The addresses of the requests of these orders that are open there as far as is known.
export function openRequests(db: Database, orderIds: readonly string[]): string[] {
  const known = orderIds.flatMap((id) => orderRequestOf(db, id) ?? []).filter((row) => row.opens === 'request');
  const ended = new Set(known.filter((row) => row.seen !== null || row.gone || row.closed).map((row) => row.address));
  return [...new Set(known.flatMap(({ address }) => (address === null || ended.has(address) ? [] : [address])))];
}

export function requestView(row: OrderRequestRow): OrderRequest {
  const { remote, sent, added, address, opens, notOpened, problem, problemDetail, nextTry, clash, gone, seen } = row;
  return { remote, sent, added, address, opens, notOpened, problem: problem === null ? null : { kind: problem, detail: problemDetail ?? '', nextTry }, clash, gone, seen };
}
