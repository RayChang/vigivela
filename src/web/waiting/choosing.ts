// Which AIs a project's orders can be worked by, and what is sent for the one chosen.
import type { WaitingCause } from '../../core/causes.ts';
import type { ConfigView, ExecutorChoice, MachineConnection } from '../../core/contracts.ts';
import { AGENTS } from '../words.ts';

// The causes that choosing one ends.
export const CHOOSES: ReadonlySet<string> = new Set<WaitingCause>(['intake_not_started', 'executor_not_chosen', 'executor_not_authorized', 'executor_billing']);

export type Ready = MachineConnection & { billingSource: string };
// The model API needs the place of a key, which is named in a terminal. One that an order was agreed on for comes first.
export function choicesOf(view: ConfigView, formerly: string | null): { ready: Ready[]; not: MachineConnection[] } {
  const known = view.connections.filter((c) => Object.hasOwn(AGENTS, c.executor));
  const ready = known.filter((c): c is Ready => c.status === 'ready' && c.billingSource !== null && (c.executor !== 'model-api' || view.executor?.executor === 'model-api'));
  return { ready: ready.toSorted((a, b) => Number(b.executor === formerly) - Number(a.executor === formerly)), not: known.filter((c) => c.status !== 'ready' && c.executor !== 'model-api') };
}

// What was set for the AI stays as it is where the same one is chosen again.
export const choiceSent = (to: Ready, was: ExecutorChoice | null): Record<string, unknown> => ({
  executor: to.executor,
  billing: to.billingSource,
  ...(was?.executor === to.executor ? { model: was.model, credential: was.credential, maxAttempts: was.budget.maxAttempts, maxTokens: was.budget.maxTokens, callTimeoutSeconds: was.callTimeoutSeconds } : {}),
});
