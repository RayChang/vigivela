// The single path for changing an order's state. Every caller (the engine,
// person decisions from any interface, executor workers) goes through
// transition(), inside a transaction: compare the state version the caller
// saw, check the state allows this step, write, advance the version and log
// the event. A caller that saw an older version gets stale_state.
import type {
  ClosureOutcome,
  OrderState,
  PendingDecision,
} from '../core/contracts.ts';
import type { Waits } from '../core/causes.ts';
import { VigivelaError } from '../core/errors.ts';
import type { Database } from '../store/database.ts';
import { insertEvent } from '../store/engine.ts';
import { getOrderById, writeOrderState, type OrderRow } from '../store/orders.ts';

export interface TransitionInput {
  orderId: string;
  // The state version the caller based its decision on.
  expectedVersion: number;
  from: readonly OrderState[];
  to: OrderState;
  kind: string;
  actor: string;
  reason?: string | null;
  payload?: unknown;
  pendingDecision?: PendingDecision | null;
  waiting?: Waits | null;
  step?: string | null;
  outcome?: ClosureOutcome | null;
  // Make this revision the agreement in force (an approved change).
  revision?: number;
}

export function loadOrder(db: Database, orderId: string): OrderRow {
  const row = getOrderById(db, orderId);
  if (!row) throw new Error(`Order ${orderId} does not exist.`);
  return row;
}

export function staleState(row: OrderRow, seen: number): VigivelaError {
  return new VigivelaError(
    'stale_state',
    `Order ${row.orderId} has moved on: you saw state version ${seen}, it is now ${row.stateVersion} (${row.state}). Check the current state and decide again.`,
    { orderId: row.orderId, seenVersion: seen, stateVersion: row.stateVersion, state: row.state },
  );
}

// Call inside transaction(). Returns the order as written.
// The state in which an order that waits goes on at its step, when the call it waited for is made again: by the service
// after a wait, or at a person's retry. A judging role is asked again at its own step, not the work before it.
export function goingOnFrom(step: string | null): OrderState {
  switch (step) {
    case 'intake':
    case 'negotiate':
      return 'draft';
    case 'review':
      return 'review';
    case 'resolve':
    case 'arbitrate':
    case 'deliver':
      return 'running';
    default:
      return 'queued';
  }
}

export function transition(db: Database, input: TransitionInput, now: string): OrderRow {
  const row = loadOrder(db, input.orderId);
  if (row.stateVersion !== input.expectedVersion) throw staleState(row, input.expectedVersion);
  if (!input.from.includes(row.state)) {
    throw new VigivelaError(
      'decision_not_pending',
      `Order ${row.orderId} is ${row.state}; "${input.kind}" applies only when it is ${input.from.join(' or ')}.`,
      { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion },
    );
  }
  const closing = input.to === 'closed';
  const written = writeOrderState(
    db,
    row.orderId,
    row.stateVersion,
    {
      state: input.to,
      pendingDecision: input.pendingDecision ?? null,
      waiting: input.waiting ?? null,
      step: input.step === undefined ? row.step : input.step,
      outcome: closing ? (input.outcome ?? null) : null,
      closedAt: closing ? now : null,
      revision: input.revision,
    },
    now,
  );
  if (!written) throw staleState(loadOrder(db, row.orderId), input.expectedVersion);
  insertEvent(db, {
    orderId: row.orderId,
    revision: input.revision ?? row.revision,
    stateVersion: row.stateVersion + 1,
    fromState: row.state,
    toState: input.to,
    kind: input.kind,
    actor: input.actor,
    reason: input.reason ?? null,
    payload: input.payload ?? null,
    createdAt: now,
  });
  return loadOrder(db, row.orderId);
}
