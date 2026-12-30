// Which AIs a project's orders can be worked by, and what is sent for the one chosen.
import type { WaitingCause } from '../../core/causes.ts';
import type { ConfigView, ExecutorChoice, MachineConnection } from '../../core/contracts.ts';
import { AGENTS } from '../words.ts';

// The causes that choosing one ends.
export const CHOOSES: ReadonlySet<string> = new Set<WaitingCause>(['intake_not_started', 'executor_not_chosen', 'executor_not_authorized', 'executor_billing']);

export type Ready = MachineConnection & { billingSource: string };
// One that an order was agreed on for comes first. The model API needs the place of a key, which is named in a terminal:
// `byKey` where it is the one agreed on, or the only one there is.
export function choicesOf(view: ConfigView, formerly: string | null): { ready: Ready[]; not: MachineConnection[]; byKey: boolean } {
  const known = view.connections.filter((c) => Object.hasOwn(AGENTS, c.executor));
  const ready = known.filter((c): c is Ready => c.status === 'ready' && c.billingSource !== null && (c.executor !== 'model-api' || view.executor?.executor === 'model-api'));
  const byKey = !ready.some((c) => c.executor === 'model-api') && (formerly === 'model-api' || (ready.length === 0 && known.some((c) => c.executor === 'model-api' && c.status === 'ready')));
  return { byKey, ready: ready.toSorted((a, b) => Number(b.executor === formerly) - Number(a.executor === formerly)), not: known.filter((c) => c.status !== 'ready' && c.executor !== 'model-api') };
}

// What was set for the AI stays as it is where the same one is chosen again.
export const choiceSent = (to: Ready, was: ExecutorChoice | null): Record<string, unknown> => ({
  executor: to.executor,
  billing: to.billingSource,
  ...(was?.executor === to.executor ? { model: was.model, credential: was.credential, maxAttempts: was.attemptsNamed === false ? null : was.budget.maxAttempts, maxTokens: was.budget.maxTokens, callTimeoutSeconds: was.callTimeoutSeconds, ...(was.planningModel ? { planningModel: was.planningModel } : {}), ...(was.lighterWork ? { lighterWork: true } : {}), ...(was.strongerWork ? { strongerWork: true } : {}) } : {}),
});
