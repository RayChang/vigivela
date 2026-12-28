// Pieces of work on the same thing take turns, in the order they asked; work
// on another thing does not wait. Used for a directory that one order copies
// from and another writes into: a copy that pauses must not hold half of a
// change. Nothing asks for a second turn inside one, so two never wait for
// each other.
export class OneAtATime {
  private readonly last = new Map<string, Promise<void>>();

  async within<T>(key: string, work: () => T | Promise<T>): Promise<T> {
    const before = this.last.get(key);
    let done: () => void = () => {};
    const mine = new Promise<void>((resolve) => (done = resolve));
    this.last.set(key, mine);
    try {
      await before;
      return await work();
    } finally {
      done();
      if (this.last.get(key) === mine) this.last.delete(key);
    }
  }
}
