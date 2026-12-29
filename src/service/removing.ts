// Removing a project with everything kept of it: the only act that deletes orders. What it stops is ended first, then the
// rows go in one transaction, then the files. The mark in the database (src/store/removals.ts) stands until nothing is
// left, so that a service that ends in between goes on with it at its next start.
import { existsSync, readdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { SCHEMA_VERSION, type ProjectRemoved, type RemovalView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId, type ProjectId } from '../core/ids.ts';
import type { InProject, RemoveParams } from '../core/protocol.ts';
import type { Engine } from '../engine/engine.ts';
import { secretsDirOf } from '../project/secrets.ts';
import { transaction, type Database } from '../store/database.ts';
import { orderRequestOf, orderTreeOf } from '../store/deliveries.ts';
import { insertEntry, type Act } from '../store/journal.ts';
import { listOrders } from '../store/orders.ts';
import { getProjectById } from '../store/projects.ts';
import { beginRemoval, clearTheFile, deleteRowsOf, endRemoval, eraseRemoval, hideKeysOf, listRemovals, type Removal, type RemovalFiles } from '../store/removals.ts';
import { requireProject, type ServiceContext } from './handlers.ts';

// How long a result that is on its way to its remote, or into the main line, is waited for.
// The page's connection may be silent for 120 s (dashboard.ts), and is to hear the refusal.
const ENDING_LIMIT_MS = 90_000;

// The folder of a project's keys, where it holds anything or cannot be looked into.
function keysOf(root: string): string | null {
  const dir = secretsDirOf(root);
  try {
    return readdirSync(dir).length > 0 ? dir : null;
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? '') ? null : dir;
  }
}

export function handleRemoval(ctx: ServiceContext, params: InProject): RemovalView {
  const project = requireProject(ctx.db, params);
  const orders = listOrders(ctx.db, project.projectId);
  const open = orders.filter((order) => order.state !== 'closed');
  const trees = orders.flatMap((order) => orderTreeOf(ctx.db, order.orderId) ?? []);
  // Put aside when the worktree went, or in the worktree that still stands.
  const kept = trees.flatMap((tree) => tree.keptIn ?? (tree.removedAt === null && tree.ignored.length > 0 ? tree.tree : [])).filter((dir) => existsSync(dir));
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    root: project.root,
    missing: !existsSync(project.root),
    orders: orders.length,
    unfinished: open.length,
    // Each lies in a directory of its order's own, and those lie side by side.
    onlyHere: kept[0] === undefined ? null : { orders: kept.length, directory: dirname(dirname(kept[0])) },
    keys: keysOf(project.root),
    branches: trees.filter((tree) => tree.branchKept !== false).length,
    // Those known to have been opened there and not to be closed; the orders of a series share one.
    requests: new Set(
      trees.filter((tree) => {
        const request = orderRequestOf(ctx.db, tree.orderId);
        return request?.opens === 'request' && request.seen === null && !request.gone && !request.closed;
      }).map((tree) => tree.goesTo),
    ).size,
  };
}

export async function handleRemove(ctx: ServiceContext, params: RemoveParams, act: Act | null = null): Promise<ProjectRemoved> {
  const { db, engine } = ctx;
  const { projectId, root } = requireProject(db, params);
  if (act) act.projectId = projectId;
  // No order joins them once the mark is set (`insertOrder`).
  const orders: string[] = listOrders(db, projectId).map((order) => order.orderId);
  if (orders.length !== params.orders) {
    throw new VigivelaError('stale_state', `Nothing was removed: the project has ${orders.length} order(s) now, and you agreed to ${params.orders}. Look again at what would be deleted.`, { orders: orders.length });
  }
  const by = { actor: act?.actor() ?? `person:${params.requester ?? 'unknown'}`, caller: act?.caller ?? null };
  transaction(db, () => beginRemoval(db, projectId, { orders: orders.length, ...by }, ctx.now()));
  try {
    if (!(await engine.leave(projectId, orders, ENDING_LIMIT_MS))) {
      throw new VigivelaError('claim_conflict', 'Nothing was removed: a result of this project is on its way to its remote or into its main line, and that has not ended yet. Try again in a few minutes.');
    }
    const files = transaction(db, () => {
      const files = deleteProject(db, projectId, root, ctx.now());
      act?.record(db, { orders: orders.length }, { projectId: null, orderId: null });
      return files;
    });
    ctx.journal.forget([projectId, ...orders]);
    const left = await finish(db, engine, projectId, files);
    return { schemaVersion: SCHEMA_VERSION, projectId, root, orders: orders.length, left };
  } catch (error) {
    // Its rows are still there: it goes on as before.
    if (getProjectById(db, projectId)) {
      endRemoval(db, projectId);
      engine.stay(projectId, orders);
    }
    throw error;
  }
}

// Call inside a transaction. The keys of the project stay where they are, and hidden.
function deleteProject(db: Database, projectId: ProjectId, root: string, now: string): RemovalFiles {
  if (keysOf(root) !== null) hideKeysOf(db, root, now);
  return deleteRowsOf(db, projectId, root);
}

// What is left to do once the rows are gone. The answer names what could not be removed: the next start tries again.
async function finish(db: Database, engine: Engine, projectId: ProjectId, files: RemovalFiles): Promise<string[]> {
  const left: string[] = [];
  try {
    clearTheFile(db);
  } catch (error) {
    engine.log(`removing a project: the space in the database was not given back: ${(error as Error).message}`);
    left.push(db.filename);
  }
  left.push(...(await engine.dropFilesOf(files)));
  try {
    if (left.length === 0) eraseRemoval(db, projectId);
  } catch (error) {
    // The project is gone all the same; the next start finds nothing left to do and erases it.
    engine.log(`removing a project: its mark stands until the next start: ${(error as Error).message}`);
  }
  return left;
}

// At a start, once no process of the last service runs and before any order goes on: a removal that was under way when that
// service ended is carried out, as its owner agreed to it. The files go beside the work that begins.
export function finishRemovals(db: Database, engine: Engine, now: () => string): void {
  for (const removal of listRemovals(db)) {
    try {
      const files = removal.files ?? deleteAtStart(db, removal, now());
      void finish(db, engine, removal.projectId, files).then(
        (left) => engine.log(left.length === 0 ? 'removing a project: what the last service left of it is gone' : `removing a project: still there: ${left.join(', ')}`),
        (error: unknown) => engine.log(`removing a project: it was not finished: ${(error as Error).message}`),
      );
    } catch (error) {
      engine.log(`removing a project: its records could not be deleted, and it goes on as before: ${(error as Error).message}`);
      endRemoval(db, removal.projectId);
    }
  }
}

function deleteAtStart(db: Database, { projectId, orders, actor, caller }: Removal, now: string): RemovalFiles {
  return transaction(db, () => {
    const root = getProjectById(db, projectId)?.root;
    if (root === undefined) throw new Error('the project is not on record');
    const files = deleteProject(db, projectId, root, now);
    insertEntry(db, { entryId: newId('jnl'), at: now, kind: 'project.remove', actor, caller, projectId: null, orderId: null, outcome: 'done', code: null, message: null, payload: { orders } });
    return files;
  });
}

