// RPC handlers. Each one runs synchronously from start to finish, so two
// requests never interleave inside a handler; writes also run in a transaction
// so a crash leaves either the whole change or none of it.
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import {
  SCHEMA_VERSION,
  type InitPreview,
  type InitResult,
  type NextAction,
  type OrderList,
  type OrderState,
  type OrderStatus,
  type OrderView,
  type ProjectRecord,
  type SourceSet,
  type SubmissionResult,
  type WaitingReason,
} from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newOrderId, newProjectId } from '../core/ids.ts';
import type { HealthResult, InitParams, ListParams, StatusParams, SubmitParams } from '../core/protocol.ts';
import { discoverSources } from '../project/discovery.ts';
import { canonicalDir } from '../project/resolve.ts';
import { selectSources } from '../project/selection.ts';
import { transaction, type Database } from '../store/database.ts';
import { getOrder, insertOrder, listOrders, type OrderRow } from '../store/orders.ts';
import {
  findEnclosingProject,
  findProjectByRoot,
  getSources,
  insertProject,
  replaceSources,
  touchProject,
  type ProjectRow,
} from '../store/projects.ts';
import { findRequest, recordRequest } from '../store/requests.ts';

export interface ServiceContext {
  db: Database;
  health: HealthResult;
  now: () => string;
}

function projectRecord(row: ProjectRow, sources: SourceSet): ProjectRecord {
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: row.projectId,
    root: row.root,
    contextSources: sources.contextSources,
    skills: sources.skills,
    executor: null,
    allowedCapabilities: row.allowedCapabilities,
    budget: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function handleInit(ctx: ServiceContext, params: InitParams): InitResult | InitPreview {
  const { db } = ctx;
  const cwd = canonicalDir(params.cwd);

  // Without an explicit path, init inside a registered project updates that
  // project; with one, it registers exactly that directory.
  let root: string;
  let existing: ProjectRow | undefined;
  if (params.path !== null) {
    root = canonicalDir(resolve(cwd, params.path));
    existing = findProjectByRoot(db, root);
  } else {
    existing = findEnclosingProject(db, cwd);
    root = existing?.root ?? cwd;
  }

  const discovered = discoverSources(root);
  const saved = existing ? getSources(db, existing.projectId) : null;
  const { toSave, skipped } = selectSources({
    root,
    cwd,
    discovered,
    saved,
    add: params.add,
    exclude: params.exclude,
  });

  if (params.mode === 'preview') {
    return {
      schemaVersion: SCHEMA_VERSION,
      root,
      registered: existing !== undefined,
      projectId: existing?.projectId ?? null,
      discovered: { contextSources: discovered.contextSources, skills: discovered.skills },
      skipped,
      saved,
      toSave,
    };
  }

  const now = ctx.now();
  return transaction(db, () => {
    const current = findProjectByRoot(db, root);
    const projectId = current?.projectId ?? newProjectId();
    if (current) touchProject(db, projectId, now);
    else insertProject(db, projectId, root, now);
    replaceSources(db, projectId, toSave, now);
    const row = findProjectByRoot(db, root);
    if (!row) throw new Error(`Project ${projectId} vanished inside its own transaction.`);
    return { ...projectRecord(row, getSources(db, projectId)), created: current === undefined };
  });
}

function requireProject(db: Database, cwd: string): ProjectRow {
  const dir = canonicalDir(cwd);
  const project = findEnclosingProject(db, dir);
  if (!project) {
    throw new VigivelaError(
      'project_not_registered',
      `No vigivela project contains ${dir}. Run "vigivela init" in the project root first.`,
      { cwd: dir },
    );
  }
  return project;
}

function digest(value: unknown): string {
  return `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
}

export function handleSubmit(ctx: ServiceContext, params: SubmitParams): SubmissionResult {
  const { db } = ctx;
  const project = requireProject(db, params.cwd);
  const paramsDigest = digest(['order.submit', params.request]);

  return transaction(db, () => {
    const prior = findRequest(db, project.projectId, params.requestId);
    if (prior) {
      if (prior.operation !== 'order.submit' || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError(
          'request_id_conflict',
          `Request ID ${params.requestId} was already used for a different request in this project.`,
          { requestId: params.requestId },
        );
      }
      return JSON.parse(prior.response) as SubmissionResult;
    }

    const now = ctx.now();
    const order: OrderRow = {
      orderId: newOrderId(),
      projectId: project.projectId,
      revision: 1,
      stateVersion: 1,
      state: 'received',
      sourceKind: 'direct',
      sourceInterface: 'cli',
      requester: params.requester,
      originalRequest: params.request,
      createdAt: now,
      updatedAt: now,
    };
    insertOrder(db, order);
    const response: SubmissionResult = {
      schemaVersion: SCHEMA_VERSION,
      projectId: order.projectId,
      orderId: order.orderId,
      revision: order.revision,
      stateVersion: order.stateVersion,
      state: order.state,
    };
    recordRequest(db, project.projectId, params.requestId, 'order.submit', paramsDigest, JSON.stringify(response), now);
    return response;
  });
}

// What the order waits for and who acts next. Phase 1 has no intake engine, so a
// received order says so instead of implying that work is under way.
function describeState(state: OrderState): { waiting: WaitingReason | null; nextAction: NextAction } {
  switch (state) {
    case 'received':
      return {
        waiting: {
          cause: 'intake_not_started',
          detail: 'The request is saved. This version of vigivela has no intake engine yet, so the order stays received.',
        },
        nextAction: { actor: 'service', description: 'Draft the work order from the request once intake is available.' },
      };
    default:
      return {
        waiting: null,
        nextAction: { actor: 'service', description: `This version defines no next action for state ${state}.` },
      };
  }
}

function orderView(row: OrderRow): OrderView {
  const { waiting, nextAction } = describeState(row.state);
  return {
    orderId: row.orderId,
    revision: row.revision,
    stateVersion: row.stateVersion,
    state: row.state,
    source: { kind: row.sourceKind, interface: row.sourceInterface, requester: row.requester },
    originalRequest: row.originalRequest,
    waiting,
    pendingQuestion: null,
    nextAction,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function handleList(ctx: ServiceContext, params: ListParams): OrderList {
  const project = requireProject(ctx.db, params.cwd);
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    orders: listOrders(ctx.db, project.projectId).map(orderView),
  };
}

export function handleStatus(ctx: ServiceContext, params: StatusParams): OrderStatus {
  const project = requireProject(ctx.db, params.cwd);
  const row = getOrder(ctx.db, project.projectId, params.orderId);
  if (!row) {
    throw new VigivelaError('order_not_found', `No order ${params.orderId} in this project.`, {
      projectId: project.projectId,
    });
  }
  return { schemaVersion: SCHEMA_VERSION, projectId: project.projectId, ...orderView(row) };
}
