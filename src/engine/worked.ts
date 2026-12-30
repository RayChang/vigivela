// Who did the work of an order, as its attempts have it: what the status, the report and the numbers tell.
import { WORK_EFFORTS, type ExecutorChoice, type LargeWork, type WorkedBy, type WorkKind } from '../core/contracts.ts';
import type { ExecutorResponse } from '../executor/adapter.ts';
import { answeredBy, idleSwitch } from '../executor/looks.ts';
import type { Database } from '../store/database.ts';
import { attemptModel, listEvents, listOrderAttempts, type AttemptRow } from '../store/engine.ts';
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

// What is known of who works a large order. `worked`: the attempts that came to the work, oldest first; `showed`: its call
// reported a model. `ended`: a stronger model was not to be had. `allowed`: the owner lets one work; null where no agent is
// chosen, so that nothing tells. `choice`: the one in force, null where there is none or a test executor works every project.
export interface LargeFacts {
  worked: readonly { meantFor: AttemptRow['meantFor']; startedAt: string; showed: boolean }[];
  ended: boolean;
  allowed: boolean | null;
  choice: Pick<ExecutorChoice, 'executor' | 'model' | 'planningModel' | 'chosenAt'> | null;
  closed: boolean;
}

// Which model works a large order: for an open one the one that makes its next attempt, for a closed one the one that made
// the last. Undefined for one that closed before any work.
export function whoWorksLarge({ worked, ended, allowed, choice, closed }: LargeFacts): LargeWork | undefined {
  const usual = (why?: LargeWork['why']): LargeWork => ({ by: 'usual', ...(why ? { why } : {}) });
  const last = worked.at(-1);
  if (closed) {
    if (!last) return undefined;
    if (last.meantFor === 'stronger') return { by: 'stronger' };
  }
  if (ended) return usual('not_to_be_had');
  // Why the usual one worked it is only known while the choice is the one it worked under.
  if (allowed === null || (closed && last && choice !== null && choice.chosenAt > last.startedAt)) return usual();
  if (!allowed) return usual('switch_off');
  const idle = choice && idleSwitch('stronger', choice.executor, choice.model, choice.planningModel);
  if (idle === 'none_above') return usual('none_above');
  // With no model named and one for the planning, only a call of the work tells which the usual one is.
  const told = (before: number): boolean => idle !== 'unnamed' || worked.slice(0, before).some((a) => a.meantFor !== 'lighter' && a.meantFor !== 'stronger' && a.showed);
  if (closed) return usual(told(worked.length - 1) ? 'none_above' : 'unnamed');
  if (!told(worked.length)) return usual('unnamed');
  // The usual one was asked although a stronger one was allowed and the usual one known: the agent has none to give.
  if (last && last.meantFor !== 'stronger' && choice !== null && last.startedAt >= choice.chosenAt && told(worked.length - 1)) return usual('none_above');
  // Which models a Codex account has only the agent can tell, and the first attempt shows it.
  return choice?.executor === 'codex-cli' && last?.meantFor !== 'stronger' ? { by: 'stronger', why: 'if_offered' } : { by: 'stronger' };
}

// The same from the record; nothing for an order whose work is not large.
export function largeWork(db: Database, orderId: string, workKind: WorkKind | undefined, choice: Pick<LargeFacts, 'allowed' | 'choice' | 'closed'>): { largeWork?: LargeWork } {
  if (workKind?.kind !== 'large') return {};
  const worked = listOrderAttempts(db, orderId, 'execute')
    .filter((a) => !noWork(a.response))
    .map((a) => ({ meantFor: a.meantFor, startedAt: a.startedAt, showed: (a.response?.usage ?? []).some((u) => (u.models ?? []).length > 0) }));
  const by = whoWorksLarge({ worked, ended: otherModelsEnded(listEvents(db, orderId)).some((e) => e.use === 'stronger'), ...choice });
  return by ? { largeWork: by } : {};
}

export function withWorkedBy(db: Database, orderId: string): { workedBy?: WorkedBy[] } {
  const by = workedBy(db, orderId);
  return by.length > 0 ? { workedBy: by } : {};
}
