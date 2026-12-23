// The directory and the branch an order works in, where its project delivers
// on branches: planned when the order is placed, made before its work begins,
// committed when its result is accepted, taken into the main line at the
// owner's word, and removed when the order is closed. What git does is in
// repository.ts; what is on record is in store/deliveries.ts.
//
// Every step can be repeated: the service may stop between any two of them,
// and the next start goes on from what is on record and on disk.
import { existsSync, lstatSync } from 'node:fs';
import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { OrderPlace, OrderStart } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { landingPath } from '../core/workspace.ts';
import type { Database } from '../store/database.ts';
import { markTreeReady, markTreeRemoved, orderTreeOf, recordKept, standingTrees, type NewOrderTree, type OrderTreeRow } from '../store/deliveries.ts';
import { getRevision, listOrderAttempts } from '../store/engine.ts';
import { listArtifacts } from '../store/execution.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import { getProjectById } from '../store/projects.ts';
import { addOrderTree, branchRef, commitLeft, commitPaths, copyIgnored, dropEmptyBranch, lookAtRepository, mainLineCommit, notInOrder, projectIn, removeOrderTree, takeIn, type CommitResult, type TakeResult } from './repository.ts';

export const branchOf = (orderId: string): string => `vigivela/${orderId}`;

function projectRoot(db: Database, projectId: string): string {
  const root = getProjectById(db, projectId)?.root;
  if (!root) throw new Error(`Project ${projectId} does not exist.`);
  return root;
}

const filesIn = (tree: OrderTreeRow): string => projectIn(tree.tree, tree.prefix);

// Where the files of an order are: the project in the order's own worktree, or
// the project itself where the order has none. Everything that reads or writes
// what the order delivers goes by this; the checks file, the policy and the
// sources of context are the owner's and are read in the project.
export function filesOf(db: Database, order: Pick<OrderRow, 'orderId' | 'projectId'>): string {
  const tree = orderTreeOf(db, order.orderId);
  return tree ? filesIn(tree) : projectRoot(db, order.projectId);
}

// The worktrees that stand, as the project lies in each.
export const standingFiles = (db: Database): string[] => standingTrees(db).map(filesIn);

export function placeOf(db: Database, orderId: string): OrderPlace | null {
  const tree = orderTreeOf(db, orderId);
  if (!tree) return null;
  return {
    branch: tree.branch,
    mainLine: tree.mainLine,
    directory: tree.readyAt !== null && tree.removedAt === null ? filesIn(tree) : null,
    commit: tree.delivered,
    ignored: tree.ignored,
    ignoredIn: tree.keptIn,
    branchKept: tree.branchKept,
  };
}

// The message of an order's commit: what it was for, and the order it came from.
export function commitMessage(goal: string, orderId: string, unfinished = false): string {
  const line = goal.trim().replace(/\s+/g, ' ');
  const title = `${unfinished ? 'Unfinished: ' : ''}${line}`;
  const short = title.length > 72 ? `${title.slice(0, 71).trimEnd()}…` : title;
  return `${short}\n\n${short === title ? '' : `${goal.trim()}\n\n`}Vigivela-Order: ${orderId}\n`;
}

export interface OrderTreesOptions {
  db: Database;
  // Where the worktrees are kept, one directory per order: a directory only the service uses.
  base: string;
  // What is not copied into a worktree: the service's directories and every project's secrets.
  hidden: () => readonly string[];
  now: () => string;
}

export class OrderTrees {
  private readonly db: Database;
  private readonly base: string;
  private readonly hidden: () => readonly string[];
  private readonly now: () => string;
  // What is under way in each repository: one thing at a time, so that two orders never meet at git's own locks.
  private readonly turns = new Map<string, Promise<unknown>>();

  constructor(options: OrderTreesOptions) {
    this.db = options.db;
    this.base = options.base;
    this.hidden = options.hidden;
    this.now = options.now;
  }

  private inTurn<T>(repository: string, work: () => Promise<T>): Promise<T> {
    const turn = (this.turns.get(repository) ?? Promise.resolve()).then(work, work);
    this.turns.set(repository, turn);
    const over = (): void => {
      if (this.turns.get(repository) === turn) this.turns.delete(repository);
    };
    turn.then(over, over);
    return turn;
  }

  // Where an order placed now would work, and what of the owner's work it would not see. Nothing is made yet.
  async plan(projectId: string, mainLine: string, orderId: string): Promise<{ tree: NewOrderTree; start: OrderStart }> {
    const root = projectRoot(this.db, projectId);
    const look = await lookAtRepository(root, mainLine);
    if (!look.ok) {
      throw new VigivelaError('invalid_request', `The order was not saved: it cannot have a branch of its own. ${look.reason} To have orders write into the project itself instead: vigivela init --deliver directory.`, { reason: look.reason });
    }
    const base = await mainLineCommit(root, mainLine);
    const left = await notInOrder(root, mainLine, base);
    const branch = branchOf(orderId);
    return {
      tree: { orderId, ...look.repository, mainLine, base, branch, tree: join(this.base, orderId, 'tree') },
      start: { branch, mainLine, commit: base, notCommitted: left.files, notCommittedCount: left.fileCount, otherBranch: left.otherBranch },
    };
  }

  // Make the order's worktree, unless it stands or the order has none. One that was half made is made anew.
  async make(order: OrderRow, halt: () => void): Promise<void> {
    const tree = orderTreeOf(this.db, order.orderId);
    if (!tree) return;
    if (tree.readyAt !== null) {
      if (!existsSync(filesIn(tree))) throw new Error(`the order's directory ${filesIn(tree)} is gone`);
      return;
    }
    const root = projectRoot(this.db, order.projectId);
    await this.inTurn(tree.gitDir, () => addOrderTree(root, tree, tree.base));
    await copyIgnored(root, filesIn(tree), this.hidden(), halt);
    markTreeReady(this.db, order.orderId, this.now());
  }

  // Every path the order wrote or removed, by where it really lies: git adds nothing through a link.
  private written(tree: OrderTreeRow): string[] {
    const files = filesIn(tree);
    const named = [
      ...listArtifacts(this.db, tree.orderId).map((a) => a.path),
      ...listOrderAttempts(this.db, tree.orderId, 'execute').flatMap((a) => a.import?.removed ?? []),
    ];
    return named.map((path) => {
      try {
        return landingPath(files, path);
      } catch {
        return path;
      }
    });
  }

  // Commit on the order's branch what the order made and nothing else.
  commit(order: OrderRow, unfinished = false): Promise<CommitResult> {
    const tree = this.treeOf(order.orderId);
    const goal = getRevision(this.db, order.orderId, order.revision)?.workOrder.goal ?? order.originalRequest;
    return this.inTurn(tree.gitDir, () => commitPaths(filesIn(tree), this.written(tree), commitMessage(goal, order.orderId, unfinished)));
  }

  // Put the files of the result that git ignores beside the worktree.
  private async keepIgnored(tree: OrderTreeRow, ignored: readonly string[]): Promise<void> {
    if (ignored.length === 0) return;
    const beside = join(this.base, tree.orderId, 'not-in-git');
    for (const path of ignored) {
      const from = join(filesIn(tree), path);
      if (!lstatSync(from, { throwIfNoEntry: false })?.isFile()) continue;
      await mkdir(dirname(join(beside, path)), { recursive: true, mode: 0o700 });
      await copyFile(from, join(beside, path));
    }
    recordKept(this.db, tree.orderId, ignored, beside);
  }

  async takeIn(order: OrderRow): Promise<TakeResult> {
    const tree = this.treeOf(order.orderId);
    // First: a main line that moved on may have a file of the same path, which git would write over the ignored one.
    await this.keepIgnored(tree, tree.ignored);
    return this.inTurn(tree.gitDir, () => takeIn(projectRoot(this.db, order.projectId), tree, tree.mainLine, tree.base));
  }

  // The order is closed: what it brought in and never committed goes to its
  // branch, and after it what anybody else changed there; what git ignores is
  // put beside it, so that nothing made is lost. Then the worktree goes, and
  // the branch too where it holds nothing the main line lacks.
  async release(order: OrderRow): Promise<void> {
    const tree = orderTreeOf(this.db, order.orderId);
    if (!tree || tree.removedAt !== null) return;
    const root = projectRoot(this.db, order.projectId);
    const stands = tree.readyAt !== null && existsSync(filesIn(tree));
    if (stands && tree.takenIn === null) await this.keepIgnored(tree, (await this.commit(order, true)).ignored);
    let branchKept = true;
    await this.inTurn(tree.gitDir, async () => {
      if (stands) await commitLeft(tree.tree, `Left in the directory of the order when it closed\n\nVigivela-Order: ${order.orderId}\n`);
      if (!(await removeOrderTree(root, tree.tree))) throw new Error(`${tree.tree} could not be removed`);
      branchKept = !(await dropEmptyBranch(root, tree.branch, tree.base, [branchRef(tree.mainLine)]));
    });
    markTreeRemoved(this.db, order.orderId, branchKept, this.now());
  }

  // Closed orders whose worktree may still stand: the service stopped before it was removed, or it could not be.
  left(): OrderRow[] {
    return standingTrees(this.db).flatMap((tree) => {
      const order = getOrderById(this.db, tree.orderId);
      return order?.state === 'closed' ? [order] : [];
    });
  }

  private treeOf(orderId: string): OrderTreeRow {
    const tree = orderTreeOf(this.db, orderId);
    if (!tree) throw new Error(`Order ${orderId} has no directory of its own.`);
    return tree;
  }
}
