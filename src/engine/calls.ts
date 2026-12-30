// The calls under way for the orders, each with what stops it. An order has one at a time, but for the two looks at a
// result that are made at once (two-looks.ts): what stops the order stops all of them, and a call that ends takes away
// only itself.
export class Calls {
  private readonly open = new Map<string, Set<AbortController>>();

  begin(orderId: string, controller = new AbortController()): AbortController {
    const calls = this.open.get(orderId) ?? new Set();
    calls.add(controller);
    this.open.set(orderId, calls);
    return controller;
  }

  end(orderId: string, controller: AbortController): void {
    const calls = this.open.get(orderId);
    calls?.delete(controller);
    if (calls?.size === 0) this.open.delete(orderId);
  }

  underWay(orderId: string, controller: AbortController): boolean {
    return this.open.get(orderId)?.has(controller) === true;
  }

  // The call of an attempt, which has none beside it.
  only(orderId: string): AbortController | undefined {
    const [call] = this.open.get(orderId) ?? [];
    return call;
  }

  stop(orderId: string): void {
    for (const call of [...(this.open.get(orderId) ?? [])]) call.abort();
  }

  stopAll(): void {
    for (const orderId of [...this.open.keys()]) this.stop(orderId);
  }
}
