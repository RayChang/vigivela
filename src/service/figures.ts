// What the calls of a project's orders used (`usage.show`), and the bars of its chart on the page.
import { SCHEMA_VERSION, USAGE_STEPS, type ListPrice, type UsageEntry, type UsagePhase, type UsageStep, type UsageView } from '../core/contracts.ts';
import type { OrderBar } from '../core/page-views.ts';
import type { InProject } from '../core/protocol.ts';
import { PRICES_AS_OF, priceOf } from '../core/prices.ts';
import { nameOf } from '../engine/request-text.ts';
import { measuredTokens } from '../engine/usage.ts';
import { countReviewed, listProjectUsage, titlesByOrder, type ProjectCall } from '../store/engine.ts';
import { listOrders, type OrderRow } from '../store/orders.ts';
import type { Database } from '../store/database.ts';
import type { ProjectRow } from '../store/projects.ts';
import { requireProject, standsOf, type ServiceContext } from './handlers.ts';

export const MAX_BARS = 40;

export const handleUsage = (ctx: ServiceContext, params: InProject): UsageView => usageOf(ctx, requireProject(ctx.db, params));

const STEP_OF: Record<UsagePhase, UsageStep> = {
  intake: 'draft', negotiation: 'check', execution: 'work', retry: 'again', review: 'review', evaluation: 'review', arbitration: 'rest', resolution: 'rest', renewal: 'rest',
};

const COUNTS = ['freshInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const;

// Of an entry it reads the three token counts alone.
type Counted = Pick<ProjectCall, 'inputTokens' | 'outputTokens' | 'totalTokens' | 'models'>;

const measuredOf = (call: Counted): number | null => measuredTokens(call as UsageEntry);

// What one call's tokens are, and which model they are told under. The models' own counts where all were reported: they
// hold every model that ran, which the call's total need not. Where a count is missing they would fall short, so the
// total stands: under the one model named, or what no model accounts for under none.
export function sharesOf(call: Counted): { model: string | null; tokens: number }[] {
  const measured = measuredOf(call);
  if (!call.models?.length) return measured === null ? [] : [{ model: null, tokens: measured }];
  const known = new Map<string, number>();
  for (const use of call.models) known.set(use.model, (known.get(use.model) ?? 0) + COUNTS.reduce((sum, key) => sum + (use[key] ?? 0), 0));
  const shares = [...known].map(([model, tokens]): { model: string | null; tokens: number } => ({ model, tokens }));
  if (call.models.every((use) => COUNTS.every((key) => use[key] !== null))) return shares;
  if (shares.length === 1) return [{ model: shares[0]!.model, tokens: measured ?? shares[0]!.tokens }];
  const rest = (measured ?? 0) - shares.reduce((sum, share) => sum + share.tokens, 0);
  return rest > 0 ? [...shares, { model: null, tokens: rest }] : shares;
}

// Whether every token of the call is known: from its total, or from the models' own counts.
const isMeasured = (call: Counted): boolean => measuredOf(call) !== null || (!!call.models?.length && call.models.every((use) => COUNTS.every((key) => use[key] !== null)));

// The tokens on record for each order of a project, by the same shares as every other figure.
export function tokensByOrder(db: Database, projectId: string): Map<string, number> {
  const tokens = new Map<string, number>();
  for (const call of listProjectUsage(db, projectId)) tokens.set(call.orderId, sharesOf(call).reduce((sum, share) => sum + share.tokens, tokens.get(call.orderId) ?? 0));
  return tokens;
}

// The day where the service runs.
function dayOf(at: string): string {
  const when = new Date(at);
  return `${when.getFullYear()}-${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')}`;
}

const add = (a: ListPrice, b: ListPrice): ListPrice => ({ low: a.low + b.low, high: a.high + b.high });
const byUse = (a: { tokens: number; model: string | null }, b: { tokens: number; model: string | null }): number => b.tokens - a.tokens || (a.model ?? '￿').localeCompare(b.model ?? '￿');

export type Tallied = Pick<UsageView, 'tokens' | 'calls' | 'unmeasuredCalls' | 'days' | 'steps' | 'models' | 'unnamed' | 'price'>;

// Every figure of tokens comes from the same shares, so that the days, the steps and the models with the unnamed rest
// each add up to `tokens`.
export function tally(calls: readonly Omit<ProjectCall, 'orderId'>[]): Tallied {
  const days = new Map<string, Map<string | null, number>>();
  const steps = new Map(USAGE_STEPS.map((step) => [step, { step, calls: 0, tokens: 0 }]));
  const models = new Map<string, UsageView['models'][number] & { unpriced: boolean }>();
  const unnamed = { calls: 0, tokens: 0 };
  let tokens = 0;
  let unmeasured = 0;
  for (const call of calls) {
    const shares = sharesOf(call);
    const day = dayOf(call.recordedAt);
    const onDay = days.get(day) ?? new Map<string | null, number>();
    days.set(day, onDay);
    const step = steps.get(STEP_OF[call.phase])!;
    step.calls += 1;
    if (!call.models?.length) unnamed.calls += 1;
    if (!isMeasured(call)) unmeasured += 1;
    const named = new Set<string>();
    for (const use of call.models ?? []) {
      let total = models.get(use.model);
      if (!total) {
        total = { model: use.model, calls: 0, freshInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, tokens: 0, price: { low: 0, high: 0 }, unpriced: false };
        models.set(use.model, total);
      }
      if (!named.has(use.model)) total.calls += 1;
      named.add(use.model);
      for (const key of COUNTS) {
        const have = total[key];
        total[key] = have === null || use[key] === null ? null : have + use[key];
      }
      const price = priceOf(use);
      if (price === null) total.unpriced = true;
      else total.price = add(total.price!, price);
    }
    for (const share of shares) {
      tokens += share.tokens;
      step.tokens += share.tokens;
      if (share.tokens > 0) onDay.set(share.model, (onDay.get(share.model) ?? 0) + share.tokens);
      if (share.model === null) unnamed.tokens += share.tokens;
      else models.get(share.model)!.tokens += share.tokens;
    }
  }
  const listed = [...models.values()].sort(byUse).map(({ unpriced, ...model }) => ({ ...model, price: unpriced ? null : model.price }));
  const priced = listed.flatMap((model) => (model.price === null ? [] : [model.price]));
  return {
    tokens,
    calls: calls.length,
    unmeasuredCalls: unmeasured,
    days: [...days].sort(([a], [b]) => a.localeCompare(b)).map(([day, onDay]) => ({ day, models: [...onDay].map(([model, n]) => ({ model, tokens: n })).sort(byUse) })),
    steps: [...steps.values()],
    models: listed,
    unnamed,
    price: priced.length === 0 ? null : { ...priced.reduce(add), unpriced: listed.filter((model) => model.price === null).map((model) => model.model), asOf: PRICES_AS_OF },
  };
}

function ordersOf(rows: readonly OrderRow[]): UsageView['orders'] {
  const orders = { total: rows.length, open: 0, succeeded: 0, failed: 0, cancelled: 0 };
  for (const row of rows) orders[row.outcome ?? 'open'] += 1;
  return orders;
}

export function usageOf(ctx: ServiceContext, project: ProjectRow): UsageView {
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: project.projectId,
    orders: ordersOf(listOrders(ctx.db, project.projectId)),
    reviewed: countReviewed(ctx.db, project.projectId),
    ...tally(listProjectUsage(ctx.db, project.projectId)),
  };
}

export function barsOf(ctx: ServiceContext, project: ProjectRow): OrderBar[] {
  const titles = titlesByOrder(ctx.db, project.projectId);
  const tokens = tokensByOrder(ctx.db, project.projectId);
  return listOrders(ctx.db, project.projectId)
    .slice(0, MAX_BARS)
    .reverse()
    .map((row) => {
      const known = titles.get(row.orderId);
      return { orderId: row.orderId, called: nameOf(known?.workOrder, row.originalRequest), calledIn: known?.workOrder?.titleIn ?? null, stands: standsOf(ctx, row), tokens: tokens.get(row.orderId) ?? 0 };
    });
}
