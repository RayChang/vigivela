// Work on many files runs on the one thread that also answers every command.
// It pauses for the others after so much of it, and a pause is where a call
// that was stopped ends it.
const WORK_MS = 25;

export type Pause = () => Promise<void> | undefined;

// Asked between two pieces of the work: nothing where it may go on, else a
// promise to wait for. It throws where the work is no longer wanted. `restMs`
// is for tests: how long a pause lasts at least.
export function pauses(signal?: AbortSignal, workMs = WORK_MS, restMs = 0): Pause {
  let since = performance.now();
  return () => {
    signal?.throwIfAborted();
    if (performance.now() - since < workMs) return undefined;
    return new Promise<void>((resolve) => void (restMs > 0 ? setTimeout(resolve, restMs) : setImmediate(resolve))).then(() => {
      since = performance.now();
      signal?.throwIfAborted();
    });
  };
}
