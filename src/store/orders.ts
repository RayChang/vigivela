import { ORDER_STATES, type OrderState } from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

export interface OrderRow {
  orderId: OrderId;
  projectId: ProjectId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  sourceKind: 'direct';
  sourceInterface: 'cli';
  requester: string | null;
  originalRequest: string;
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
    sourceInterface: 'cli',
    requester: row.requester,
    originalRequest: row.original_request,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function insertOrder(db: Database, order: OrderRow): void {
  db.query(
    `INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface,
       requester, original_request, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
