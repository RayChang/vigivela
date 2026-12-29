// What the pages do with a list of orders before they draw it.
import type { OrderRowView, StageState, Stands } from '../core/page-views.ts';

const KINDS: readonly Stands[] = ['waiting', 'working', 'succeeded', 'failed', 'cancelled'];
export type Show = 'all' | Stands;

// The filter as the address has it; what it does not know shows all.
export const showOf = (text: string): Show => KINDS.find((kind) => kind === text) ?? 'all';

export function countsOf(orders: readonly OrderRowView[]): Record<Show, number> {
  const counts: Record<Show, number> = { all: orders.length, waiting: 0, working: 0, succeeded: 0, failed: 0, cancelled: 0 };
  for (const order of orders) counts[order.stands] += 1;
  return counts;
}

// The kinds to choose from: those with an order, and the chosen one even without, so that the choice can be seen.
export const choicesOf = (counts: Record<Show, number>, chosen: Show): Show[] => ['all', ...KINDS.filter((kind) => counts[kind] > 0 || kind === chosen)];

export function filtered(orders: readonly OrderRowView[], show: Show, find: string): OrderRowView[] {
  const sought = find.trim().toLowerCase();
  return orders.filter(
    (order) => (show === 'all' || order.stands === show) && (sought === '' || [order.called, order.calledIn?.text ?? '', order.orderId, order.series?.title ?? ''].some((text) => text.toLowerCase().includes(sought))),
  );
}

// Those that need the owner first; the others keep the order they came in.
export const needFirst = (open: readonly OrderRowView[]): OrderRowView[] => open.toSorted((a, b) => Number(b.stands === 'waiting') - Number(a.stands === 'waiting'));

export type Bar = Exclude<StageState, 'stopped'> | 'failed' | 'cancelled';
// Where an order ended is red only for one that failed: a cancelled one is no bad result.
export const barOf = (state: StageState, stands: Stands): Bar => (state !== 'stopped' ? state : stands === 'failed' ? 'failed' : 'cancelled');
