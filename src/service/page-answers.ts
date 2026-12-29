// What only the page asks for (PAGE_ONLY_METHODS in core/protocol.ts): the projects with their open orders, one project
// with all of its orders, one order with every step, and whether anything changed since. It only reads.
import type { DeliveryReport, OrderStatus } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { Changes, OrderCall, OrderPage, OrderRowView, ProjectPage, ProjectsPage, Stage, WorkerCheck } from '../core/page-views.ts';
import { parseMachineShowParams, parseOrderNamed, parseProjectNamed, type PageOnlyMethod } from '../core/protocol.ts';
import { summarizeUsage } from '../engine/usage.ts';
import { listOpenBlocks } from '../store/blocks.ts';
import { listCheckRuns } from '../store/checks.ts';
import type { Database } from '../store/database.ts';
import { orderTreeOf } from '../store/deliveries.ts';
import { listEvents, listOrderAttempts, listUsage, tokensByOrder } from '../store/engine.ts';
import { getReport, listReviews } from '../store/execution.ts';
import { getOrder, getOrderById, listOrders, type OrderRow } from '../store/orders.ts';
import { getProjectById, listProjects, type ProjectRow } from '../store/projects.ts';
import { listRoleCalls } from '../store/roles.ts';
import { placeInSeries, withSeries } from '../store/series.ts';
import { calledOf, describeState, projectSummary, standsOf, statusOf, type ServiceContext } from './handlers.ts';
import { wayOf, type Way } from './steps.ts';

export function answerPageOnly(ctx: ServiceContext, method: PageOnlyMethod, body: unknown): Changes | ProjectsPage | ProjectPage | Promise<OrderPage> {
  switch (method) {
    case 'changes.since':
      parseMachineShowParams(body);
      return { mark: markOf(ctx) };
    case 'projects.page':
      parseMachineShowParams(body);
      return { projects: listProjects(ctx.db).map((project) => ({ ...projectSummary(ctx, project), open: rowsOf(ctx, project, (row) => row.state !== 'closed') })) };
    case 'project.page': {
      const project = projectNamed(ctx.db, parseProjectNamed(body).projectId);
      return { project: projectSummary(ctx, project), orders: rowsOf(ctx, project) };
    }
    case 'order.page': {
      const { projectId, orderId } = parseOrderNamed(body);
      return orderPage(ctx, projectNamed(ctx.db, projectId), orderId);
    }
  }
}

// Every row the service writes goes through its one connection, which counts them. The count begins anew with the service.
const markOf = (ctx: ServiceContext): string => `${ctx.health.pid}-${ctx.health.startedAt}-${ctx.db.query<{ n: number }, []>('SELECT total_changes() AS n').get()?.n ?? 0}`;

export function projectNamed(db: Database, projectId: string): ProjectRow {
  const project = getProjectById(db, projectId);
  if (!project) throw new VigivelaError('project_not_registered', 'There is no such project here: it was removed, or never registered.', { projectId });
  return project;
}

const rowsOf = (ctx: ServiceContext, project: ProjectRow, which: (row: OrderRow) => boolean = () => true): OrderRowView[] => {
  const tokens = tokensByOrder(ctx.db, project.projectId);
  return listOrders(ctx.db, project.projectId).filter(which).map((row) => rowView(ctx, row, tokens.get(row.orderId) ?? 0, wayFor(ctx, row)));
};

function wayFor(ctx: ServiceContext, row: OrderRow): Way {
  const { waiting, nextAction } = describeState(ctx, row);
  return wayOf(row.createdAt, listEvents(ctx.db, row.orderId), {
    state: row.state,
    step: row.step,
    decision: row.pendingDecision?.kind ?? null,
    cause: waiting?.cause ?? null,
    ownersTurn: row.state !== 'closed' && nextAction.actor === 'person',
    outcome: row.outcome,
    hasBranch: orderTreeOf(ctx.db, row.orderId) !== undefined,
  });
}

function rowView(ctx: ServiceContext, row: OrderRow, tokens: number, way: Way): OrderRowView {
  const place = placeInSeries(ctx.db, row.orderId);
  const review = listReviews(ctx.db, row.orderId, row.revision).at(-1);
  return {
    orderId: row.orderId,
    called: calledOf(ctx.db, row),
    stands: standsOf(ctx, row),
    state: row.state,
    cause: row.state === 'closed' ? null : (describeState(ctx, row).waiting?.cause ?? null),
    at: way.at,
    stages: way.stages.map((s) => s.state),
    since: way.since,
    goesOnAt: listOpenBlocks(ctx.db, row.orderId).find((b) => b.resumeAt !== null && b.waitVersion === row.stateVersion)?.resumeAt ?? null,
    tokens,
    reviewed: review ? { passed: review.passed, total: review.total } : null,
    createdAt: row.createdAt,
    closedAt: row.closedAt,
    series: withSeries(ctx.db, row.orderId).series ?? null,
    after: (place?.after ?? []).flatMap((id) => {
      const before = getOrderById(ctx.db, id);
      return before ? [{ orderId: before.orderId, called: calledOf(ctx.db, before), done: before.outcome === 'succeeded' || placeInSeries(ctx.db, id)?.joinedAt != null }] : [];
    }),
  };
}

async function orderPage(ctx: ServiceContext, project: ProjectRow, orderId: string): Promise<OrderPage> {
  const found = getOrder(ctx.db, project.projectId, orderId);
  if (!found) throw new VigivelaError('order_not_found', `No order ${orderId} in this project.`, { projectId: project.projectId });
  // Its request may have been merged a moment ago.
  await ctx.watched.refresh([found]);
  const row = getOrder(ctx.db, project.projectId, orderId) ?? found;
  const way = wayFor(ctx, row);
  const usage = summarizeUsage(listUsage(ctx.db, row.orderId));
  const { projectId, root, missing, delivery } = projectSummary(ctx, project);
  const status: OrderStatus = statusOf(ctx, row);
  const report: DeliveryReport | null = getReport(ctx.db, row.orderId) ?? null;
  return {
    project: { projectId, root, missing, delivery },
    row: rowView(ctx, row, usage.knownTokens, way),
    status,
    stages: way.stages,
    workingSince: way.workingSince,
    sentBack: way.sentBack,
    moments: way.moments,
    calls: callsOf(ctx.db, row.orderId),
    workerChecks: workerChecksOf(ctx.db, row.orderId),
    usage,
    report,
  };
}

const STAGE_OF_ROLE: Record<string, Stage> = { negotiate: 'check', judge: 'review', arbitrate: 'work', resolve: 'work' };
const ROLE_OF: Record<string, OrderCall['role']> = { negotiate: 'evaluator', judge: 'evaluator', arbitrate: 'arbiter', resolve: 'resolver' };

function callsOf(db: Database, orderId: string): OrderCall[] {
  const attempts = (['intake', 'execute'] as const).flatMap((purpose) =>
    listOrderAttempts(db, orderId, purpose).map((a): OrderCall => ({ stage: purpose === 'intake' ? 'draft' : 'work', role: 'worker', executor: a.executor, model: null, number: a.number, startedAt: a.startedAt, endedAt: a.endedAt })),
  );
  const roles = listRoleCalls(db, orderId).map((c): OrderCall => ({ stage: STAGE_OF_ROLE[c.purpose] ?? 'work', role: ROLE_OF[c.purpose] ?? 'evaluator', executor: c.executor, model: c.model, number: c.number, startedAt: c.startedAt, endedAt: c.endedAt }));
  return [...attempts, ...roles].sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

function workerChecksOf(db: Database, orderId: string): WorkerCheck[] {
  const last = listOrderAttempts(db, orderId, 'execute').at(-1);
  if (!last) return [];
  return listCheckRuns(db, orderId)
    .filter((run) => run.askedBy === 'worker' && run.attemptId === last.attemptId)
    .map((run) => ({ name: run.checkName, ok: run.outcome === 'completed' && run.result ? run.result.exitCode === 0 : null, startedAt: run.startedAt, endedAt: run.endedAt }));
}
