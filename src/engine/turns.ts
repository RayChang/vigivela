import { AsyncLocalStorage } from 'node:async_hooks';

// The service's own account of which Claude Code programs it has running, and on whose behalf.
// A call holds a *turn* from where it is prepared until it settles. A renewal of the login, or a look at it
// (`auth status`, `--version`), that runs outside any turn is counted on its own. Nothing is held or refused here:
// `quiet()` only says whether nothing runs.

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

  // A later task makes this wait while an exchange is wanted; for now it resolves at once.
  async begin(kind: TurnKind, id: string, orderId: string | null = null): Promise<Turn> {
    const held = this.held;
    const current = this.current;
    const changed = (): void => this.changed();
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
      },
    };
  }

  // `fn` counted as `outside(kind)`, ended however it settles.
  async counted<T>(kind: OutsideKind, fn: () => Promise<T>): Promise<T> {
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
