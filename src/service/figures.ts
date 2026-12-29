// What the calls of a project's orders used (`usage.show`), and the bars of its chart on the page.
import { SCHEMA_VERSION, USAGE_STEPS, type UsageView } from '../core/contracts.ts';
import type { OrderBar } from '../core/page-views.ts';
import type { InProject } from '../core/protocol.ts';
import type { ProjectRow } from '../store/projects.ts';
import { requireProject, type ServiceContext } from './handlers.ts';

export const handleUsage = (ctx: ServiceContext, params: InProject): UsageView => usageOf(ctx, requireProject(ctx.db, params));

export function usageOf(_ctx: ServiceContext, project: ProjectRow): UsageView {
  return {
    schemaVersion: SCHEMA_VERSION, projectId: project.projectId, orders: { total: 0, open: 0, succeeded: 0, failed: 0, cancelled: 0 }, reviewed: { orders: 0, atOnce: 0 },
    tokens: 0, calls: 0, unmeasuredCalls: 0, days: [], steps: USAGE_STEPS.map((step) => ({ step, calls: 0, tokens: 0 })), models: [], unnamed: { calls: 0, tokens: 0 }, price: null,
  };
}

export const barsOf = (_ctx: ServiceContext, _project: ProjectRow): OrderBar[] => [];
