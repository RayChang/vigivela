import {
  ORDER_STATES,
  type ClosureOutcome,
  type OrderState,
  type PendingDecision,
} from '../core/contracts.ts';
import type { Waits } from '../core/causes.ts';
import { VigivelaError } from '../core/errors.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';
import { isBeingRemoved } from './removals.ts';

export interface OrderRow {
  orderId: OrderId;
  projectId: ProjectId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  sourceKind: 'direct';
  // The interface the submission was admitted through.
  sourceInterface: 'cli' | 'plugin';
  requester: string | null;
  originalRequest: string;
  pendingDecision: PendingDecision | null;
  waiting: Waits | null;
  step: string | null;
  outcome: ClosureOutcome | null;
  closedAt: string | null;
  // The closed order whose work this one goes on from; null for one that begins anew.
  continues: OrderId | null;
  createdAt: string;
  updatedAt: string;
}

interface RawOrderRow {
  order_id: string;
  project_id: string;
  revision: number;
  state_version: number;
  state: string;
  source_kind: string;
  source_interface: string;
  requester: string | null;
  original_request: string;
  pending_decision: string | null;
  waiting: string | null;
  step: string | null;
  outcome: string | null;
  closed_at: string | null;
  continues: string | null;
  created_at: string;
  updated_at: string;
}

function toOrder(row: RawOrderRow): OrderRow {
  if (!(ORDER_STATES as readonly string[]).includes(row.state)) {
    throw new Error(`Order ${row.order_id} has unknown state "${row.state}".`);
  }
  return {
    orderId: row.order_id as OrderId,
    projectId: row.project_id as ProjectId,
    revision: row.revision,
    stateVersion: row.state_version,
    state: row.state as OrderState,
    sourceKind: 'direct',
    sourceInterface: row.source_interface === 'plugin' ? 'plugin' : 'cli',
    requester: row.requester,
    originalRequest: row.original_request,
    pendingDecision: row.pending_decision ? (JSON.parse(row.pending_decision) as PendingDecision) : null,
    waiting: row.waiting ? (JSON.parse(row.waiting) as Waits) : null,
    step: row.step,
    outcome: row.outcome as ClosureOutcome | null,
    closedAt: row.closed_at,
    continues: row.continues as OrderId | null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type NewOrder = Pick<
  OrderRow,
  | 'orderId'
  | 'projectId'
  | 'revision'
  | 'stateVersion'
  | 'state'
  | 'sourceKind'
  | 'sourceInterface'
  | 'requester'
  | 'originalRequest'
  | 'createdAt'
  | 'updatedAt'
> &
  Partial<Pick<OrderRow, 'continues'>>;

export function insertOrder(db: Database, order: NewOrder): void {
  // What came before it took time (the remote is asked first), and the owner agreed to delete a number of orders.
  if (isBeingRemoved(db, order.projectId)) throw new VigivelaError('project_not_registered', 'Nothing was placed: this project is being removed at this moment.', { projectId: order.projectId });
  db.query(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface,
       requester, original_request, continues, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    order.orderId,
    order.projectId,
    order.revision,
    order.stateVersion,
    order.state,
    order.sourceKind,
    order.sourceInterface,
    order.requester,
    order.originalRequest,
    order.continues ?? null,
    order.createdAt,
    order.updatedAt,
  );
}

// Newest first. rowid breaks ties between orders created in the same millisecond.
export function listOrders(db: Database, projectId: ProjectId): OrderRow[] {
  return db
    .query<RawOrderRow, [string]>('SELECT * FROM orders WHERE project_id = ? ORDER BY created_at DESC, rowid DESC')
    .all(projectId)
    .map(toOrder);
}

// The project ID is part of the lookup, so an order from another project is
// indistinguishable from one that does not exist.
export function getOrder(db: Database, projectId: ProjectId, orderId: string): OrderRow | undefined {
  const row = db
    .query<RawOrderRow, [string, string]>('SELECT * FROM orders WHERE project_id = ? AND order_id = ?')
    .get(projectId, orderId);
  return row ? toOrder(row) : undefined;
}

// For the engine, which already holds an order ID it read from this database.
export function getOrderById(db: Database, orderId: string): OrderRow | undefined {
  const row = db.query<RawOrderRow, [string]>('SELECT * FROM orders WHERE order_id = ?').get(orderId);
  return row ? toOrder(row) : undefined;
}

export function listOpenOrderIds(db: Database): string[] {
  return db
    .query<{ order_id: string }, []>("SELECT order_id FROM orders WHERE state <> 'closed' ORDER BY created_at, rowid")
    .all()
    .map((r) => r.order_id);
}

export interface OrderChange {
  state: OrderState;
  pendingDecision: PendingDecision | null;
  waiting: Waits | null;
  step: string | null;
  outcome?: ClosureOutcome | null;
  closedAt?: string | null;
  // Set only when an approved change makes a new revision the agreement in force.
  revision?: number;
}

// Write a new state only if the order is still at expectedVersion, and advance
// the version by one. Returns false when another writer got there first.
export function writeOrderState(
  db: Database,
  orderId: string,
  expectedVersion: number,
  change: OrderChange,
  now: string,
): boolean {
  const result = db
    .query(
      `UPDATE orders
         SET state = ?, state_version = state_version + 1, pending_decision = ?, waiting = ?, step = ?,
             outcome = ?, closed_at = ?, revision = COALESCE(?, revision), updated_at = ?
       WHERE order_id = ? AND state_version = ?`,
    )
    .run(
      change.state,
      change.pendingDecision ? JSON.stringify(change.pendingDecision) : null,
      change.waiting ? JSON.stringify(change.waiting) : null,
      change.step,
      change.outcome ?? null,
      change.closedAt ?? null,
      change.revision ?? null,
      now,
      orderId,
      expectedVersion,
    );
  return result.changes === 1;
}
