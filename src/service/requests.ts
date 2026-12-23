// Watching the requests that wait to be merged. While an order's branch is at the project's remote, the service looks
// at the main line there every few minutes and when the owner asks for a status, and sends a branch again whose remote
// could not be reached. What it finds out is in src/engine/requests.ts, and what follows for the order in the engine.
import { testTimes } from '../core/test-times.ts';
import type { Engine } from '../engine/engine.ts';
import type { Database } from '../store/database.ts';
import { orderRequestOf } from '../store/deliveries.ts';
import { NO_ERROR_SINK, type ErrorSink } from '../store/journal.ts';
import { getOrderById, listOpenOrderIds, type OrderRow } from '../store/orders.ts';

const LOOK_EVERY_MS = 5 * 60_000;
// A person who asks waits for a look no longer than this, and none is made for them right after the last one.
const ASKED_LIMIT_MS = 3_000;
const FRESH_MS = 15_000;

export interface RequestKeeperOptions {
  db: Database;
  engine: Engine;
  env: NodeJS.ProcessEnv;
  log: (message: string) => void;
  errors?: ErrorSink;
}

export class RequestKeeper {
  private readonly o: RequestKeeperOptions;
  private readonly everyMs: number;
  private readonly freshMs: number;
  private stopped = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  // The look under way for each order, and when the last one ended.
  private readonly looks = new Map<string, Promise<void>>();
  private readonly lastLook = new Map<string, number>();

  constructor(options: RequestKeeperOptions) {
    this.o = options;
    const set = testTimes(options.env).request_look_ms;
    this.everyMs = set ?? LOOK_EVERY_MS;
    this.freshMs = Math.min(FRESH_MS, this.everyMs);
  }

  start(): void {
    void this.all().finally(() => {
      if (!this.stopped) this.timer = setTimeout(() => this.start(), this.everyMs);
    });
  }

  // The engine stops git itself (Requests.stop); here the looks are waited for.
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await Promise.allSettled([...this.looks.values()]);
  }

  // Look anew for orders somebody asks about, one after the other; the answer goes out with what is known when the time is over.
  async refresh(rows: readonly OrderRow[]): Promise<void> {
    const due = rows.filter((row) => this.waits(row) && Date.now() - (this.lastLook.get(row.orderId) ?? 0) >= this.freshMs);
    if (due.length === 0 || this.stopped) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ASKED_LIMIT_MS);
    });
    let over = false;
    const looks = async (): Promise<void> => {
      for (const row of due) if (!over && !this.stopped) await this.look(row.orderId);
    };
    await Promise.race([looks(), limit]);
    over = true;
    clearTimeout(timer);
  }

  private waits(row: OrderRow): boolean {
    return row.state === 'waiting_for_person' && row.pendingDecision?.kind === 'take_in' && orderRequestOf(this.o.db, row.orderId) !== undefined;
  }

  private async all(): Promise<void> {
    try {
      for (const orderId of listOpenOrderIds(this.o.db)) {
        if (this.stopped) return;
        const row = getOrderById(this.o.db, orderId);
        if (row && this.waits(row)) await this.look(orderId);
      }
    } catch (error) {
      this.failed('all', error);
    }
  }

  // Raises no error: nothing would catch it.
  private look(orderId: string): Promise<void> {
    const under = this.looks.get(orderId);
    if (under) return under;
    const look = this.o.engine
      .lookAtRequest(orderId)
      .catch((error: unknown) => this.failed(orderId, error))
      .finally(() => {
        this.looks.delete(orderId);
        this.lastLook.set(orderId, Date.now());
      });
    this.looks.set(orderId, look);
    return look;
  }

  private failed(what: string, error: unknown): void {
    if (this.stopped) return;
    this.o.log(`requests: ${what === 'all' ? 'the orders could not be looked at' : `order ${what} could not be looked at`}: ${error instanceof Error ? error.message : String(error)}`);
    (this.o.errors ?? NO_ERROR_SINK).failed({ kind: 'error.request', place: `requests: ${what === 'all' ? 'look' : `order ${what}`}`, error });
  }
}
