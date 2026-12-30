// Who did the work of an order, as its attempts have it: what the status, the report and the numbers tell.
import { WORK_EFFORTS, type WorkedBy } from '../core/contracts.ts';
import type { ExecutorResponse } from '../executor/adapter.ts';
import { answeredBy } from '../executor/looks.ts';
import type { Database } from '../store/database.ts';
import { attemptModel, listOrderAttempts } from '../store/engine.ts';

// A call that never came to the work: its agent or its model was not to be had, or it was not made at all.
const noWork = (response: ExecutorResponse | null): boolean =>
  response?.kind === 'unavailable' || (response?.kind === 'error' && (response.notOffered === true || response.neverBegan === true));

export function workedBy(db: Database, orderId: string): WorkedBy[] {
  const by: WorkedBy[] = [];
  for (const a of listOrderAttempts(db, orderId, 'execute')) {
    if (noWork(a.response)) continue;
    const model = answeredBy(a.response?.usage ?? []) ?? attemptModel(db, a.attemptId);
    const whose = a.meantFor ?? 'usual';
    const last = by.at(-1);
    if (last && last.model === model && last.whose === whose) {
      last.attempts += 1;
      if (a.effort !== null && (last.effort === null || WORK_EFFORTS.indexOf(a.effort) > WORK_EFFORTS.indexOf(last.effort))) last.effort = a.effort;
    } else by.push({ model, whose, attempts: 1, effort: a.effort });
  }
  return by;
}

export function withWorkedBy(db: Database, orderId: string): { workedBy?: WorkedBy[] } {
  const by = workedBy(db, orderId);
  return by.length > 0 ? { workedBy: by } : {};
}
