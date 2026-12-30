// The commands of the two looks at one result take turns: two runs of a project's tests at the same time can meet at a
// database, a port or the machine's strength, and what comes of that is no fault of the work. What a call has left holds
// for the wait and the command together, so that a look ends by its own time whatever the other one runs.

// Runs `work` when its turn has come. Who waits leaves the line when `givenUp` says so.
export type Turn = <T>(work: () => Promise<T>, givenUp: AbortSignal) => Promise<T>;

export const CALL_ENDED_RUN = 'The call has ended: no command can run.';
export const CALL_WITHOUT_TIME = 'The call had no time left for the command when its turn came.';

export async function inTurn<T>(turn: Turn, given: { timeoutMs: number; leftMs?: number; ended: AbortSignal }, run: (timeoutMs: number) => Promise<T>): Promise<T> {
  const { timeoutMs, ended } = given;
  const leftMs = given.leftMs === undefined ? null : Math.max(0, Math.floor(given.leftMs));
  const until = leftMs === null ? null : Date.now() + leftMs;
  let begun = false;
  try {
    return await turn(() => {
      begun = true;
      return run(until === null ? timeoutMs : Math.max(1, Math.min(timeoutMs, until - Date.now())));
    }, leftMs === null ? ended : AbortSignal.any([ended, AbortSignal.timeout(leftMs)]));
  } catch (error) {
    if (begun) throw error;
    throw new Error(ended.aborted ? CALL_ENDED_RUN : CALL_WITHOUT_TIME);
  }
}
