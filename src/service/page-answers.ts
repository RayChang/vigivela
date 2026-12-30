// What only the page asks for (PAGE_ONLY_METHODS in core/protocol.ts): the projects with their open orders, one project
// with all of its orders, or with its settings, one order with every step, and whether anything changed since. It only reads.
import type { DeliveryReport, OrderStatus } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { AddingLook, But, Changes, FolderList, OrderCall, OrderPage, OrderRowView, ProjectPage, ProjectSettings, ProjectsPage, SeriesOnPage, Stage, WorkerCheck } from '../core/page-views.ts';
import { parseAddingLook, parseFolder, parseMachineShowParams, parseOrderNamed, parseProjectNamed, parseProjectSettings, type PageOnlyMethod } from '../core/protocol.ts';
import { seriesOf, standingOf, toldAt } from '../engine/series.ts';
import { listOpenBlocks } from '../store/blocks.ts';
import { listCheckRuns } from '../store/checks.ts';
import type { Database } from '../store/database.ts';
import { orderTreeOf } from '../store/deliveries.ts';
import { getQuestion, getRevision, listEvents, listOrderAttempts, listOrderUsage } from '../store/engine.ts';
import { getReport, listReviews } from '../store/execution.ts';
import { getOrder, getOrderById, listOrders, type OrderRow } from '../store/orders.ts';
import type { OrderId } from '../core/ids.ts';
import { listProjects, type ProjectRow } from '../store/projects.ts';
import { latestMachineSettings } from '../store/machine.ts';
import { listRoleCalls } from '../store/roles.ts';
import { placeInSeries, placesOf, withSeries } from '../store/series.ts';
import { calledOf, describeState, projectSummary, requireProject, standsOf, statusOf, type ServiceContext } from './handlers.ts';
import { foldersIn, lookAtFolder, settingsOf } from './adding.ts';
import { barsOf, tally, tokensByOrder, usageOf } from './figures.ts';
import { wayOf, type Way } from './steps.ts';

export function answerPageOnly(ctx: ServiceContext, method: PageOnlyMethod, body: unknown): Changes | ProjectsPage | ProjectPage | Promise<OrderPage | FolderList | AddingLook | ProjectSettings> {
  switch (method) {
    case 'changes.since':
      parseMachineShowParams(body);
      return { mark: markOf(ctx), mayAct: ctx.engine.wallInForce(), language: latestMachineSettings(ctx.db)?.language ?? null };
    case 'projects.page':
      parseMachineShowParams(body);
      return {
        projects: listProjects(ctx.db).map((project) => {
          const summary = projectSummary(ctx, project);
          const last = summary.last === null ? undefined : getOrderById(ctx.db, summary.last.orderId);
          const open = rowsOf(ctx, project, (row) => row.state !== 'closed');
          return { ...summary, open, lastIn: last ? calledInOf(ctx.db, last) : null, ...(open.length > 0 ? { bars: barsOf(ctx, project), usage: usageOf(ctx, project) } : { bars: [], usage: null }) };
        }),
      };
    case 'project.page': {
      const project = requireProject(ctx.db, parseProjectNamed(body));
      return { project: projectSummary(ctx, project), orders: rowsOf(ctx, project) };
    }
    case 'project.settings': {
      const { projectId, mainLine } = parseProjectSettings(body);
      return settingsOf(ctx, requireProject(ctx.db, { projectId }), mainLine);
    }
    case 'order.page': {
      const { projectId, orderId } = parseOrderNamed(body);
      return orderPage(ctx, requireProject(ctx.db, { projectId }), orderId);
    }
    case 'directories.list':
      return foldersIn(ctx, parseFolder(body).path);
    case 'adding.look':
      return lookAtFolder(ctx, parseAddingLook(body));
  }
}

// Every row the service writes goes through its one connection, which counts them. The count begins anew with the service.
const markOf = (ctx: ServiceContext): string => `${ctx.health.pid}-${ctx.health.startedAt}-${ctx.db.query<{ n: number }, []>('SELECT total_changes() AS n').get()?.n ?? 0}`;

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

export const calledInOf = (db: Database, row: OrderRow): OrderRowView['calledIn'] => getRevision(db, row.orderId, row.revision)?.workOrder.titleIn ?? null;

// The series an order belongs to, with the stop that is told at this order.
function seriesOnPage(ctx: ServiceContext, row: OrderRow): SeriesOnPage | null {
  const found = seriesOf(ctx.db, row.orderId);
  if (!found) return null;
  const { seriesId, title } = found.series;
  const { stops, last } = standingOf(ctx.db, seriesId);
  const stop = stops.find((s) => toldAt(s, last)?.orderId === row.orderId);
  const orders = placesOf(ctx.db, seriesId).flatMap((p) => {
    const order = getOrderById(ctx.db, p.orderId);
    return order ? [{ orderId: order.orderId, place: p.place, called: calledOf(ctx.db, order), calledIn: calledInOf(ctx.db, order), stands: standsOf(ctx, order), done: p.joinedAt !== null || order.outcome === 'succeeded' }] : [];
  });
  return { seriesId, title, orders: orders.sort((a, b) => a.place - b.place), stop: stop ? { orderId: stop.at.orderId as OrderId, place: stop.at.place, why: stop.why, holds: stop.holds.map((m) => m.place) } : null };
}

function rowView(ctx: ServiceContext, row: OrderRow, tokens: number, way: Way): OrderRowView {
  const place = placeInSeries(ctx.db, row.orderId);
  const review = listReviews(ctx.db, row.orderId, row.revision).at(-1);
  const question = row.pendingDecision?.kind === 'answer_question' ? getQuestion(ctx.db, row.pendingDecision.questionId) : undefined;
  const cause = row.state === 'closed' ? null : (describeState(ctx, row).waiting?.cause ?? null);
  return {
    orderId: row.orderId,
    called: calledOf(ctx.db, row),
    calledIn: calledInOf(ctx.db, row),
    asks: question ? { text: question.text, textIn: question.textIn ?? null } : null,
    stands: standsOf(ctx, row),
    state: row.state,
    cause,
    at: way.at,
    stages: way.stages.map((s) => s.state),
    since: way.since,
    goesOnAt: listOpenBlocks(ctx.db, row.orderId).find((b) => b.resumeAt !== null && b.waitVersion === row.stateVersion)?.resumeAt ?? null,
    but: butOf(ctx, row, cause),
    tokens,
    reviewed: review ? { passed: review.passed, total: review.total } : null,
    createdAt: row.createdAt,
    closedAt: row.closedAt,
    series: withSeries(ctx.db, row.orderId).series ?? null,
    after: (place?.after ?? []).flatMap((id) => {
      const before = getOrderById(ctx.db, id);
      return before ? [{ orderId: before.orderId, called: calledOf(ctx.db, before), calledIn: calledInOf(ctx.db, before), done: before.outcome === 'succeeded' || placeInSeries(ctx.db, id)?.joinedAt != null }] : [];
    }),
  };
}

function butOf(ctx: ServiceContext, row: OrderRow, cause: string | null): But | null {
  const { pendingDecision: pending } = row;
  if (pending?.kind === 'resolve_block' && pending.commands.length > 0 && pending.commands.every((c) => c === 'fail' || c === 'cancel')) return 'closes';
  if (pending?.kind === 'approve_change' && !pending.commands.includes('approve')) return 'no_agreeing';
  if (cause === 'push_needs_login' && ctx.engine.requests.hasToken(row.projectId)) return 'token';
  return cause === 'series_look' && seriesOnPage(ctx, row)?.stop?.holds.length === 0 ? 'last' : null;
}

async function orderPage(ctx: ServiceContext, project: ProjectRow, orderId: string): Promise<OrderPage> {
  const found = getOrder(ctx.db, project.projectId, orderId);
  if (!found) throw new VigivelaError('order_not_found', `No order ${orderId} in this project.`, { projectId: project.projectId });
  // Its request may have been merged a moment ago.
  await ctx.watched.refresh([found]);
  const row = getOrder(ctx.db, project.projectId, orderId) ?? found;
  const way = wayFor(ctx, row);
  const { tokens, calls, unmeasuredCalls, steps, models, unnamed } = tally(listOrderUsage(ctx.db, row.orderId));
  const { projectId, root, missing, delivery } = projectSummary(ctx, project);
  const status: OrderStatus = statusOf(ctx, row);
  const report: DeliveryReport | null = getReport(ctx.db, row.orderId) ?? null;
  return {
    project: { projectId, root, missing, delivery },
    row: rowView(ctx, row, tokens, way),
    status,
    series: seriesOnPage(ctx, row),
    stages: way.stages,
    workingSince: way.workingSince,
    sentBack: way.sentBack,
    moments: way.moments,
    calls: callsOf(ctx.db, row.orderId),
    workerChecks: workerChecksOf(ctx.db, row.orderId),
    usage: { tokens, calls, unmeasuredCalls, steps, models, unnamed },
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
