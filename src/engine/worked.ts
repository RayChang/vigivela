// Who did the work of an order, as its attempts have it: what the status, the report and the numbers tell.
import { WORK_EFFORTS, type ExecutorChoice, type LargeWork, type WorkedBy, type WorkKind } from '../core/contracts.ts';
import type { ExecutorResponse } from '../executor/adapter.ts';
import { answeredBy, idleSwitch } from '../executor/looks.ts';
import type { Database } from '../store/database.ts';
import { attemptModel, listEvents, listOrderAttempts } from '../store/engine.ts';
import { otherModelsEnded } from './limit-wait.ts';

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

// Who works a large order; nothing for another. For an open one it is who does its next attempt, as far as the record and
// the choice tell; for a closed one who did the last. `allowed`: the owner lets a stronger model work. `choice`: the one in
// force, null where a test executor works every project.
export function largeWork(
  db: Database,
  orderId: string,
  workKind: WorkKind | undefined,
  { allowed, choice, closed }: { allowed: boolean; choice: Pick<ExecutorChoice, 'executor' | 'model' | 'planningModel' | 'chosenAt'> | null; closed: boolean },
): { largeWork?: LargeWork } {
  if (workKind?.kind !== 'large') return {};
  const last = listOrderAttempts(db, orderId, 'execute').filter((a) => !noWork(a.response)).at(-1);
  if (closed && !last) return {};
  const usual = (why?: LargeWork['why']): { largeWork: LargeWork } => ({ largeWork: { by: 'usual', ...(why ? { why } : {}) } });
  if (otherModelsEnded(listEvents(db, orderId)).some((e) => e.use === 'stronger')) return usual('not_to_be_had');
  if (!closed && !allowed) return usual('switch_off');
  if (last?.meantFor === 'stronger') return { largeWork: { by: 'stronger' } };
  if (!allowed) return usual('switch_off');
  // Closed, with a stronger model allowed now: why the usual one did it is only known where that was so then.
  if (closed) return usual(last !== undefined && choice !== null && choice.chosenAt <= last.startedAt ? 'none_above' : undefined);
  if (choice !== null) {
    if (idleSwitch('stronger', choice.executor, choice.model, choice.planningModel) === 'none_above') return usual('none_above');
    // The usual model was asked although a stronger one was allowed then: the agent has none to give. Where the usual one is
    // not named and the planning has a model of its own, the first attempt only shows which it is.
    if (last && last.startedAt >= choice.chosenAt && (choice.model !== null || !choice.planningModel)) return usual('none_above');
  }
  return { largeWork: { by: 'stronger' } };
}

export function withWorkedBy(db: Database, orderId: string): { workedBy?: WorkedBy[] } {
  const by = workedBy(db, orderId);
  return by.length > 0 ? { workedBy: by } : {};
}
