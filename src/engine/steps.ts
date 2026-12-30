// The steps of the work: which model is asked and how hard it is to think, from what came of the attempts so far. Work that
// comes back goes one level up, and after the last level of the usual model to a stronger one, where the owner allows that;
// nothing else moves it, and it never goes down. A large order begins with the stronger one. A lighter model may have one
// try before them. Pure: the engine gathers the facts.
import { WORK_EFFORTS, type HowFar, type WorkEffort } from '../core/contracts.ts';

export { WORK_EFFORTS, type HowFar, type WorkEffort };

export interface WorkStep {
  whose: 'lighter' | 'usual' | 'stronger';
  // Null where the model has no level to be asked for.
  effort: WorkEffort | null;
}

const rank = (effort: WorkEffort): number => WORK_EFFORTS.indexOf(effort);
export const higherThan = (a: WorkEffort, b: WorkEffort): boolean => rank(a) > rank(b);

// An attempt at the work that has a step: none of a lighter model, and none whose model was not to be had. One with nothing
// said of whose turn it was is of the usual model.
export interface Stepped {
  whose?: WorkStep['whose'] | null;
  effort: WorkEffort | null;
}

// The highest level of these attempts, as a rank; -1 where none has one on record.
const highest = (attempts: readonly Stepped[]): number => Math.max(-1, ...attempts.map((a) => (a.effort === null ? -1 : rank(a.effort))));

// The step of the next attempt. `attempts`: those of the whole order, every revision, oldest first. `cameBack`: the last one's
// result was sent back. `usual` and `stronger`: the levels each model has; `stronger` is null where no stronger one may work.
// `large`: the order's work is large. A level that a model does not have is passed over. One attempt with no effort on record,
// of an earlier version or by a model without levels, leaves the step where it was, which is medium at first.
export function nextStep(attempts: readonly Stepped[], cameBack: boolean, usual: readonly WorkEffort[], stronger: readonly WorkEffort[] | null = null, large = false): WorkStep {
  const reached = highest(attempts);
  const wanted = attempts.length === 0 ? rank('medium') : (reached < 0 ? rank('medium') : reached) + (cameBack ? 1 : 0);
  const has = (levels: readonly WorkEffort[]): WorkEffort[] => WORK_EFFORTS.filter((level) => levels.includes(level));
  const on = (whose: WorkStep['whose'], levels: readonly WorkEffort[], from: number): WorkStep => ({
    whose,
    effort: has(levels).find((level) => rank(level) >= from) ?? has(levels).at(-1) ?? null,
  });
  if (stronger === null) return on('usual', usual, wanted);
  if (large) return on('stronger', stronger, wanted);
  // Where the stronger model takes over from the usual one it begins at high, and goes on from its own levels.
  const above = attempts.filter((a) => a.whose === 'stronger');
  if (above.length > 0) return on('stronger', stronger, Math.max(rank('high'), highest(above)) + (cameBack ? 1 : 0));
  const usualIsAtItsLast = cameBack && attempts.length > 0 && !has(usual).some((level) => rank(level) >= wanted);
  return usualIsAtItsLast ? on('stronger', stronger, rank('high')) : on('usual', usual, wanted);
}

// Whether work that comes back now would be asked a higher step than it has had: a higher level, or the stronger model.
export function hasHigherStep(attempts: readonly Stepped[], usual: readonly WorkEffort[], stronger: readonly WorkEffort[] | null = null, large = false): boolean {
  const next = nextStep(attempts, true, usual, stronger, large);
  const above = attempts.filter((a) => a.whose === 'stronger');
  if (next.whose === 'stronger' && above.length === 0) return true;
  const had = highest(next.whose === 'stronger' ? above : attempts);
  return next.effort !== null && rank(next.effort) > (had < 0 ? rank('medium') : had);
}

// The one try of a lighter model: at high, where most of the gap to the usual one closes, else at the last level it has.
export const lighterEffort = (levels: readonly WorkEffort[]): WorkEffort | null => (levels.includes('high') ? 'high' : (levels.at(-1) ?? null));

// The fewest attempts, and rounds of review, with which an order gets to the last level.
export const WHOLE_WAY = WORK_EFFORTS.length;

// How far an order gets with the numbers in force. `rounds` is null where no rules cap them; `stops`: rules that stop an
// order whose two reviews in a row fail the same points, whatever step is left. `stronger`: a stronger model may take over
// after the last level, which is one step more.
export function howFar(attempts: number, rounds: number | null, stops: boolean, stronger = false): HowFar {
  const taken = Math.max(1, Math.min(attempts, rounds ?? attempts, WHOLE_WAY + (stronger ? 1 : 0)));
  return { attempts, rounds, effort: WORK_EFFORTS[Math.min(taken, WHOLE_WAY) - 1] as WorkEffort, mayStopEarlier: stops && taken > 1, ...(stronger ? { stronger: taken > WHOLE_WAY } : {}) };
}
