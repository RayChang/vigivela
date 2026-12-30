// Pieces of work on the same thing take turns, in the order they asked; work
// on another thing does not wait. Used for a directory that one order copies
// from and another writes into: a copy that pauses must not hold half of a
// change; and for the runs outside the wall. Nothing asks for a second turn
// inside one, so two never wait for each other.
export class OneAtATime {
  private readonly last = new Map<string, Promise<void>>();

  // With a `signal`, who is stopped while it waits leaves the line, and this throws.
  async within<T>(key: string, work: () => T | Promise<T>, signal?: AbortSignal): Promise<T> {
    const before = this.last.get(key);
    let done: () => void = () => {};
    const ended = new Promise<void>((resolve) => (done = resolve));
    // Whoever leaves the line is no reason to begin before the ones in front of it have ended.
    const mine = Promise.all([before, ended]).then(() => {});
    this.last.set(key, mine);
    try {
      await (signal === undefined ? before : Promise.race([before, stopped(signal)]));
      signal?.throwIfAborted();
      return await work();
    } finally {
      done();
      // Not at once: who left the line may have others in front of it that still run.
      void mine.then(() => {
        if (this.last.get(key) === mine) this.last.delete(key);
      });
    }
  }
}

const stopped = (signal: AbortSignal): Promise<never> =>
  new Promise((_, reject) => {
    if (signal.aborted) reject(signal.reason as Error);
    else signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
  });
