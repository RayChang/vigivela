// The steps of the work: how hard the model is asked to think, from what came of the attempts so far. Work that comes back
// goes one level up; nothing else moves it, and it never goes down. A lighter model may have one try before them. Pure: the
// engine gathers the facts.
import { WORK_EFFORTS, type HowFar, type WorkEffort } from '../core/contracts.ts';

export { WORK_EFFORTS, type HowFar, type WorkEffort };

export interface WorkStep {
  // Whose turn it is. A stronger model has none yet.
  whose: 'lighter' | 'usual' | 'stronger';
  effort: WorkEffort;
}

const rank = (effort: WorkEffort): number => WORK_EFFORTS.indexOf(effort);
export const higherThan = (a: WorkEffort, b: WorkEffort): boolean => rank(a) > rank(b);

// The step of the usual model's next attempt. `attempts`: its own at the work of the whole order, every revision, oldest
// first. One with no effort on record, of an earlier version or by a model without levels, leaves the step where it was,
// which is medium at first. `cameBack`: the last one's result was sent back. `levels`: those the model has; a level it does
// not have is passed over. Null where the model has none to be asked for.
export function nextStep(attempts: readonly { effort: WorkEffort | null }[], cameBack: boolean, levels: readonly WorkEffort[]): WorkStep | null {
  const wanted = attempts.length === 0 ? 0 : rank(attempts.findLast((a) => a.effort !== null)?.effort ?? 'medium') + (cameBack ? 1 : 0);
  const has = WORK_EFFORTS.filter((level) => levels.includes(level));
  const effort = has.find((level) => rank(level) >= wanted) ?? has.at(-1);
  return effort ? { whose: 'usual', effort } : null;
}

// The one try of a lighter model: at high, where most of the gap to the usual one closes, else at the last level it has.
export const lighterEffort = (levels: readonly WorkEffort[]): WorkEffort | null => (levels.includes('high') ? 'high' : (levels.at(-1) ?? null));

// The fewest attempts, and rounds of review, with which an order gets to the last level.
export const WHOLE_WAY = WORK_EFFORTS.length;

// How far an order gets with the numbers in force. `rounds` is null where no rules cap them; `stops`: rules that stop an
// order whose two reviews in a row fail the same points, whatever step is left.
export function howFar(attempts: number, rounds: number | null, stops: boolean): HowFar {
  const taken = Math.max(1, Math.min(attempts, rounds ?? attempts, WHOLE_WAY));
  return { attempts, rounds, effort: WORK_EFFORTS[taken - 1] as WorkEffort, mayStopEarlier: stops && taken > 1 };
}
