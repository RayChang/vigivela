import { AsyncLocalStorage } from 'node:async_hooks';

// The service's own account of which Claude Code programs it has running, and on whose behalf.
// A call holds a *turn* from where it is prepared until it settles. A renewal of the login, or a look at it
// (`auth status`, `--version`), that runs outside any turn is counted on its own. Nothing is held or refused here:
// `quiet()` only says whether nothing runs.
//
// While an exchange of the login is wanted (`want`), a new turn (`begin`) and a look outside any turn (`counted('look')`)
// wait. A renewal, and anything inside an open turn, goes through, so that a running call can finish. When no turn is open
// the function given to `want` is called in the same step as the end that made it quiet, so nothing can start in between;
// the holds last until `release`.

export type TurnKind = 'attempt' | 'role call' | 'canary case' | 'try-out';
export type OutsideKind = 'renewal' | 'look';

export interface Turn {
  readonly kind: TurnKind;
  readonly id: string;
  readonly orderId: string | null;
  // Whether the turn is still held.
  readonly open: boolean;
  // Ends the turn; ending it again does nothing.
  end(): void;
  // Runs `fn` with this turn as the current one, so that code inside it can tell that it is inside a call.
  run<T>(fn: () => T): T;
}

export interface Outside {
  end(): void;
}

export interface TurnsSnapshot {
  turns: { kind: TurnKind; id: string; orderId: string | null }[];
  outside: Record<OutsideKind, number>;
}

export class Turns {
  private readonly held = new Set<Turn>();
  private readonly outsideCounts: Record<OutsideKind, number> = { renewal: 0, look: 0 };
  // Renewals that began inside a turn. A renewal can outlive the turn that asked for it, and nothing else counts it then.
  private insideRenewals = 0;
  private readonly current = new AsyncLocalStorage<Turn>();
  // Told after every change of what is held or counted; a test-only view of the service reads it.
  onChange: ((snapshot: TurnsSnapshot) => void) | undefined;
  // Whether an exchange is wanted: new turns and looks outside a turn wait for `release`.
  private wanting = false;
  private whenQuiet: (() => void) | undefined;
  private waiting: (() => void)[] = [];

  // An exchange is wanted. `atQuiet` is called once, synchronously, at the moment nothing runs (at once where nothing does); the
  // holds stay until `release`, which `atQuiet` or whoever gives the exchange up must call.
  want(atQuiet: () => void): void {
    // One at a time: a second would overwrite the function of the first, and one `release` would free the holds of both.
    if (this.wanting) throw new Error('An exchange is already wanted.');
    this.wanting = true;
    this.whenQuiet = atQuiet;
    this.checkQuiet();
  }

  // The exchange is made or given up: the starts and looks that waited go on.
  release(): void {
    this.wanting = false;
    this.whenQuiet = undefined;
    const waiting = this.waiting;
    this.waiting = [];
    for (const go of waiting) go();
  }

  isWanted(): boolean {
    return this.wanting;
  }

  // Waits until no exchange is wanted. Callers check again in the same step that goes on, with no await between the check and
  // what they do after it, so that nothing starts after an exchange was wanted.
  private holdOn(): Promise<void> {
    return new Promise<void>((go) => this.waiting.push(go));
  }

  private checkQuiet(): void {
    if (!this.wanting || this.whenQuiet === undefined || !this.quiet()) return;
    const go = this.whenQuiet;
    this.whenQuiet = undefined;
    go();
  }

  async begin(kind: TurnKind, id: string, orderId: string | null = null): Promise<Turn> {
    // Code already inside an open turn does not wait: the exchange waits for that turn.
    while (this.wanting && this.inside() === undefined) await this.holdOn();
    const held = this.held;
    const current = this.current;
    const changed = (): void => {
      this.changed();
      this.checkQuiet();
    };
    let open = true;
    const turn: Turn = {
      kind,
      id,
      orderId,
      get open() {
        return open;
      },
      end() {
        if (!open) return;
        open = false;
        held.delete(turn);
        changed();
      },
      run: (fn) => current.run(turn, fn),
    };
    held.add(turn);
    this.changed();
    return turn;
  }

  // Holds a turn for the time `fn` runs, inside it, and ends it however `fn` settles.
  async within<T>(kind: TurnKind, id: string, orderId: string | null, fn: () => Promise<T>): Promise<T> {
    const turn = await this.begin(kind, id, orderId);
    try {
      return await turn.run(fn);
    } finally {
      turn.end();
    }
  }

  // The turn the running code is inside, while it is held.
  inside(): Turn | undefined {
    const turn = this.current.getStore();
    return turn?.open ? turn : undefined;
  }

  // Counts a renewal or a look that runs outside any turn; inside one the turn covers it, and nothing is counted.
  outside(kind: OutsideKind): Outside {
    if (this.inside() !== undefined) {
      if (kind !== 'renewal') return { end: () => {} };
      // Not shown in the snapshot (the turn covers it), but `quiet()` stays false for as long as it runs.
      let over = false;
      this.insideRenewals += 1;
      return {
        end: () => {
          if (over) return;
          over = true;
          this.insideRenewals -= 1;
          this.checkQuiet();
        },
      };
    }
    let ended = false;
    this.outsideCounts[kind] += 1;
    this.changed();
    return {
      end: () => {
        if (ended) return;
        ended = true;
        this.outsideCounts[kind] -= 1;
        this.changed();
        this.checkQuiet();
      },
    };
  }

  // `fn` counted as `outside(kind)`, ended however it settles. A look outside any turn waits while an exchange is wanted;
  // a renewal never does (it is in the queue of the renewals, which the exchange never waits behind).
  async counted<T>(kind: OutsideKind, fn: () => Promise<T>): Promise<T> {
    if (kind === 'look') while (this.wanting && this.inside() === undefined) await this.holdOn();
    const count = this.outside(kind);
    try {
      return await fn();
    } finally {
      count.end();
    }
  }

  // No turn is open, no look outside a turn runs, and no renewal runs, wherever it began.
  quiet(): boolean {
    return this.held.size === 0 && this.outsideCounts.renewal === 0 && this.outsideCounts.look === 0 && this.insideRenewals === 0;
  }

  // How many renewals run now, wherever they began.
  renewalsRunning(): number {
    return this.outsideCounts.renewal + this.insideRenewals;
  }

  private changed(): void {
    this.onChange?.(this.snapshot());
  }

  snapshot(): TurnsSnapshot {
    return { turns: [...this.held].map((t) => ({ kind: t.kind, id: t.id, orderId: t.orderId })), outside: { ...this.outsideCounts } };
  }
}
