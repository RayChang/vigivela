// What the owner does with a finished order beside deciding on it: a look at the result (`vigivela open`), and how the
// last orders went (`vigivela numbers`). Both only read. A fault found later is an observation (handlers.ts).
import { SCHEMA_VERSION, type NumbersView, type OpenView } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { ListParams, StatusParams } from '../core/protocol.ts';
import { numbersOf } from '../engine/numbers.ts';
import { placeOf } from '../engine/ordertree.ts';
import { titleOf } from '../engine/request-text.ts';
import { textOf } from '../engine/requests.ts';
import { joinedSeries } from '../engine/series.ts';
import { pageCommandOf } from '../project/page.ts';
import { getRevision } from '../store/engine.ts';
import type { OrderRow } from '../store/orders.ts';
import { orderView, requireOrder, requireProject, type ServiceContext } from './handlers.ts';

export const handleNumbers = (ctx: ServiceContext, params: ListParams): NumbersView => numbersOf(ctx.db, requireProject(ctx.db, params.cwd).projectId, ctx.now());

export function handleOpen(ctx: ServiceContext, params: StatusParams): OpenView {
  const project = requireProject(ctx.db, params.cwd);
  const row = requireOrder(ctx, params.cwd, params.orderId);
  const place = placeOf(ctx.db, row.orderId);
  const workOrder = getRevision(ctx.db, row.orderId, row.revision)?.workOrder;
  const no = (why: string): VigivelaError => new VigivelaError('invalid_request', `Nothing was opened: ${why}`, { orderId: row.orderId, state: row.state });
  if (place === null) throw no(`order ${row.orderId} works in the project itself. Start the project as you always do.`);
  if (row.state === 'closed') throw no(closedAs(row, place));
  const series = joinedSeries(ctx.db, row.orderId);
  if ((row.pendingDecision?.kind !== 'take_in' && series === null) || !workOrder) throw no(`order ${row.orderId} has no finished result yet: vigivela status ${row.orderId}`);
  if (place.directory === null) throw no(series === null ? `the directory of order ${row.orderId} is gone. Its result is on the branch ${place.branch}.` : `a later order of the series holds the result of order ${row.orderId} too, and has the directory to look at: vigivela series ${series}`);
  const text = textOf(ctx.db, row, ctx.now());
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    orderId: row.orderId,
    goal: titleOf(workOrder.goal ?? row.originalRequest),
    directory: place.directory,
    page: project.page,
    suggested: project.page === null ? pageCommandOf(project.root) : null,
    parts: text.parts.flatMap(({ about, heading, lines }) => (about === 'confirmed' || about === 'look' ? [] : [{ heading, lines }])),
    next: orderView(ctx, row).nextAction.description,
  };
}

function closedAs(row: OrderRow, place: { branch: string; mainLine: string; branchKept: boolean | null }): string {
  if (row.outcome === 'succeeded') return `order ${row.orderId} was taken into ${place.mainLine}. Start the project as you always do.`;
  return `order ${row.orderId} is closed as ${row.outcome}${place.branchKept ? `; what it made stays on the branch ${place.branch}` : ''}.`;
}
