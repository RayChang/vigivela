// The directory and the branch an order works in, where its project delivers
// on branches: planned when the order is placed, made before its work begins,
// committed when its result is accepted, taken into the main line at the
// owner's word, and removed when the order is closed. What git does is in
// repository.ts; what is on record is in store/deliveries.ts.
//
// Every step can be repeated: the service may stop between any two of them,
// and the next start goes on from what is on record and on disk.
import { existsSync, lstatSync } from 'node:fs';
import { copyFile, mkdir, rm, rmdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { OrderPlace, OrderStart } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { landingPath } from '../core/workspace.ts';
import { LOCK_NAMES, locksIn, staleIn, type LockFiles } from '../project/packages.ts';
import type { Database } from '../store/database.ts';
import { markMoved, markTreeReady, markTreeRemoved, orderRequestOf, orderTreeOf, recordKept, requestView, standingTrees, type NewOrderTree, type OrderTreeRow } from '../store/deliveries.ts';
import { getRevision, listOrderAttempts } from '../store/engine.ts';
import { listArtifacts } from '../store/execution.ts';
import { getOrderById, type OrderRow } from '../store/orders.ts';
import { getProjectById } from '../store/projects.ts';
import { placeInSeries } from '../store/series.ts';
import { addOrderTree, addTreeAside, branchRef, changeIn, commitLeft, commitPaths, contentOf, copyIgnored, dropEmptyBranch, fileIn, filesChanged, git, joinInto, lookAtRepository, mainLineCommit, notInOrder, ownCommit, projectIn, putOnto, renewPackages, removeOrderTree, rolledUp, setTree, takeIn, type ChangedFiles, type CommitResult, type Inspect, type JoinResult, type PutOnto, type TakeResult } from './repository.ts';
import { mainThere, seenThere } from './remote.ts';
import { dropLink, emptied } from './workcopy.ts';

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
  const request = orderRequestOf(db, orderId);
  return {
    branch: tree.branch,
    mainLine: tree.mainLine,
    directory: tree.readyAt !== null && tree.removedAt === null ? filesIn(tree) : null,
    commit: tree.delivered,
    ignored: tree.ignored,
    ignoredIn: tree.keptIn,
    branchKept: tree.branchKept,
    request: request ? requestView(request) : null,
  };
}

// The message of an order's commit: what it was for, and the order it came from.
export function commitMessage(goal: string, orderId: string, unfinished = false, called = goal): string {
  const line = called.trim().replace(/\s+/g, ' ');
  const title = `${unfinished ? 'Unfinished: ' : ''}${line}`;
  const short = title.length > 72 ? `${title.slice(0, 71).trimEnd()}…` : title;
  return `${short}\n\n${short === title && called === goal ? '' : `${goal.trim()}\n\n`}Vigivela-Order: ${orderId}\n`;
}

// What the orders of a project start from now, where each has a branch of its own.
export interface OrdersStart {
  gitDir: string;
  prefix: string;
  commit: string;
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

  // Where an order placed now would work, and what of the owner's work it would not see. Nothing is made yet. It starts
  // from the main line on this machine, or from the commit `from` finds for the project.
  async plan(projectId: string, mainLine: string, orderId: string, from: (root: string) => Promise<string> = (root) => mainLineCommit(root, mainLine)): Promise<{ tree: NewOrderTree; start: OrderStart }> {
    const root = projectRoot(this.db, projectId);
    const look = await lookAtRepository(root, mainLine);
    if (!look.ok) {
      throw new VigivelaError('invalid_request', `The order was not saved: it cannot have a branch of its own. ${look.reason} To have orders write into the project itself instead: vigivela init --deliver directory.`, { reason: look.reason });
    }
    const base = await from(root);
    const left = await notInOrder(root, mainLine, base);
    const locks: LockFiles = {};
    for (const name of LOCK_NAMES) {
      const text = await fileIn(root, look.repository.prefix, base, name).catch(() => null);
      if (text !== null) locks[name] = new TextDecoder().decode(text);
    }
    const packages = staleIn(locks, root);
    const branch = branchOf(orderId);
    return {
      tree: { orderId, ...look.repository, mainLine, base, branch, tree: join(this.base, orderId, 'tree') },
      start: { branch, mainLine, commit: base, notCommitted: left.files, notCommittedCount: left.fileCount, otherBranch: left.otherBranch, ...(left.commits > 0 ? { notPushed: left.commits } : {}), ...(packages === null ? {} : { packages }) },
    };
  }

  // Make the order's worktree, unless it stands or the order has none. One that was half made is made anew.
  async make(order: OrderRow, halt: () => void): Promise<void> {
    const tree = orderTreeOf(this.db, order.orderId);
    // It is gone where a later order of its series holds the result.
    if (!tree || tree.removedAt !== null) return;
    if (tree.readyAt !== null) {
      if (!existsSync(filesIn(tree))) throw new Error(`the order's directory ${filesIn(tree)} is gone`);
      await this.settle(order);
      return;
    }
    const root = projectRoot(this.db, order.projectId);
    await this.inTurn(tree.gitDir, () => addOrderTree(root, tree, tree.base));
    await copyIgnored(root, filesIn(tree), this.hidden(), halt);
    markTreeReady(this.db, order.orderId, this.now());
  }

  // The files as an order placed now would find them, for no order: made for what runs in them, and dropped afterwards.
  async aside(root: string, { gitDir, prefix, commit }: OrdersStart, tree: string, halt: () => void): Promise<{ files: string; drop: () => Promise<unknown> }> {
    const drop = (): Promise<unknown> => this.inTurn(gitDir, () => removeOrderTree(root, tree));
    const files = projectIn(tree, prefix);
    try {
      await this.inTurn(gitDir, () => addTreeAside(root, tree, commit));
      await copyIgnored(root, files, this.hidden(), halt);
    } catch (error) {
      await drop();
      throw error;
    }
    return { files, drop };
  }

  // Give an order the packages that are installed in the project now, where those fit its lock file better than the ones
  // it was made with: the owner has installed what was missing. Only while nobody works in its directory.
  async renewPackages(order: Pick<OrderRow, 'orderId' | 'projectId'>, halt: () => void): Promise<boolean> {
    const tree = orderTreeOf(this.db, order.orderId);
    if (!tree || tree.readyAt === null || tree.removedAt !== null) return false;
    const files = filesIn(tree);
    const root = projectRoot(this.db, order.projectId);
    const locks = locksIn(files);
    const stale = staleIn(locks, files);
    if (stale === null || (staleIn(locks, root)?.count ?? 0) >= stale.count) return false;
    await renewPackages(root, files, join(this.base, order.orderId, 'packages'), this.hidden(), halt);
    return true;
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

  // What the order's commits come to on top of `onto`, the end of its series' line of results. Nothing is moved yet: that
  // is put on record first (recordMove), and `settle` does it.
  putOnto(order: OrderRow, commit: string, onto: string): Promise<PutOnto> {
    const tree = this.treeOf(order.orderId);
    return this.inTurn(tree.gitDir, () => putOnto(projectRoot(this.db, order.projectId), join(this.base, order.orderId, 'onto'), { base: tree.base, commit, onto, prefix: tree.prefix }));
  }

  // Set the order's directory to the commit its work was put on record as, where that is still to be done.
  async settle(order: Pick<OrderRow, 'orderId'>): Promise<void> {
    const tree = this.treeOf(order.orderId);
    const { movesTo } = tree;
    if (movesTo === null) return;
    await this.inTurn(tree.gitDir, () => setTree(tree.tree, movesTo));
    markMoved(this.db, order.orderId);
  }

  // Where the work of a closed order is on its branch, and what it started from; null where it left nothing there.
  async leftBy(order: Pick<OrderRow, 'orderId' | 'projectId'>): Promise<{ base: string; commit: string } | null> {
    const tree = this.treeOf(order.orderId);
    if (tree.removedAt === null || tree.branchKept === false) return null;
    const root = projectRoot(this.db, order.projectId);
    return this.inTurn(tree.gitDir, async () => {
      const commit = await ownCommit(root, tree.branch);
      return commit === null || (await contentOf(root, commit)) === (await contentOf(root, tree.base)) ? null : { base: tree.base, commit };
    });
  }

  // What a closed order made, on top of what `order` starts from: a commit that is on no branch, and the files of the
  // project it changes. `clash`: what changed in both at the same place, which stays as `order` starts with it.
  async carriedOver(order: Pick<OrderRow, 'orderId' | 'projectId'>, from: Pick<OrderRow, 'orderId' | 'projectId'>): Promise<ChangedFiles & PutOnto> {
    const tree = this.treeOf(order.orderId);
    const left = await this.leftBy(from);
    if (left === null) throw new Error(`the branch of order ${from.orderId}, which it goes on from, is gone or holds nothing of that order`);
    const root = projectRoot(this.db, order.projectId);
    return this.inTurn(tree.gitDir, async () => {
      const put = await putOnto(root, join(this.base, order.orderId, 'onto'), { ...left, onto: tree.base, prefix: tree.prefix });
      return { ...put, ...(await filesChanged(root, tree.base, put.commit)) };
    });
  }

  // A file as such a commit has it.
  fileIn(order: Pick<OrderRow, 'orderId' | 'projectId'>, commit: string, path: string): Promise<Uint8Array> {
    return fileIn(projectRoot(this.db, order.projectId), this.treeOf(order.orderId).prefix, commit, path);
  }

  // What the commits of an order after `base` changed in some files of the project.
  changeIn(order: Pick<OrderRow, 'projectId'>, base: string, commit: string, files: readonly string[]): Promise<string> {
    return changeIn(projectRoot(this.db, order.projectId), base, commit, files);
  }

  // Commit on the order's branch what the order made and nothing else. Where the branch goes to a remote, `inspect`
  // looks at the change first. There and in a series, the commits that were not sent yet become one with it.
  commit(order: OrderRow, { unfinished = false, inspect = null }: { unfinished?: boolean; inspect?: Inspect | null } = {}): Promise<CommitResult> {
    const tree = this.treeOf(order.orderId);
    const agreed = getRevision(this.db, order.orderId, order.revision)?.workOrder;
    const goal = agreed?.goal ?? order.originalRequest;
    const request = orderRequestOf(this.db, order.orderId);
    const commit = (): Promise<CommitResult> => commitPaths(filesIn(tree), this.written(tree), commitMessage(goal, order.orderId, unfinished, agreed?.title), inspect);
    const asOne = request !== undefined || placeInSeries(this.db, order.orderId) !== undefined;
    return this.inTurn(tree.gitDir, () => (asOne ? rolledUp(tree.tree, request?.there ?? request?.sent ?? tree.base, commit) : commit()));
  }

  // Bring into the order's branch what somebody else added to it at the remote. git refuses where it would touch what
  // was changed in the order's directory meanwhile and is in no commit.
  async join(order: OrderRow, commit: string, called: string): Promise<JoinResult> {
    const tree = this.treeOf(order.orderId);
    await this.keepIgnored(tree, tree.ignored);
    return this.inTurn(tree.gitDir, () => joinInto(tree, commit, called));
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
  // the branch too where it holds nothing the main line lacks. An open order whose
  // result is in the branch `heldIn`, of a later order of its series, is let go of in the same way.
  async release(order: OrderRow, heldIn: string | null = null): Promise<void> {
    const tree = orderTreeOf(this.db, order.orderId);
    if (!tree || tree.removedAt !== null) return;
    const root = projectRoot(this.db, order.projectId);
    const stands = tree.readyAt !== null && existsSync(filesIn(tree));
    if (stands && heldIn !== null) await this.keepIgnored(tree, tree.ignored);
    else if (stands && tree.takenIn === null) await this.keepIgnored(tree, (await this.commit(order, { unfinished: true })).ignored);
    const request = orderRequestOf(this.db, order.orderId);
    const lines = [branchRef(tree.mainLine), ...(request ? [mainThere(request.remote, tree.mainLine)] : []), ...(heldIn === null ? [] : [branchRef(heldIn)])];
    // Seen by its content in the main line there, though under other commits: the branch holds nothing more.
    const merged = request?.seen === 'rebased' || request?.seen === 'squashed' ? tree.delivered : null;
    let branchKept = true;
    await this.inTurn(tree.gitDir, async () => {
      if (stands) await commitLeft(tree.tree, order.orderId);
      if (!(await removeOrderTree(root, tree.tree))) throw new Error(`${tree.tree} could not be removed`);
      await rm(join(this.base, order.orderId, 'packages'), { recursive: true, force: true });
      // The order's own directory goes with it, unless it holds what git ignored: only an empty one can be removed so.
      await rmdir(dirname(tree.tree)).catch(() => {});
      branchKept = !(await dropEmptyBranch(root, tree.branch, tree.base, lines, merged));
      if (request?.sent != null && heldIn === null) await git(root, ['update-ref', '-d', seenThere(tree.goesTo)]);
    });
    markTreeRemoved(this.db, order.orderId, branchKept, this.now());
  }

  // Where the directory of an order lies, and its worktree in it.
  placesOf(orderId: string): { directory: string; tree: string } {
    const directory = join(this.base, orderId);
    return { directory, tree: join(directory, 'tree') };
  }

  // The project was removed, and its orders with it: their directories go with everything in them. The branches stay, and
  // the repository forgets the worktree, where both are still there. Whether the directory is gone.
  async drop(root: string, gitDir: string | null, orderId: string): Promise<boolean> {
    const { directory, tree } = this.placesOf(orderId);
    try {
      if (!dropLink(directory) && !dropLink(tree) && gitDir !== null && existsSync(root) && existsSync(gitDir)) await this.inTurn(gitDir, () => removeOrderTree(root, tree));
    } finally {
      await emptied(directory);
    }
    return !existsSync(directory);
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
