// `vigivela numbers`: what the project's orders used, below how they went.
import type { UsageView } from '../core/contracts.ts';
import { dollarsSaid } from '../core/prices.ts';

const counted = (n: number | null): string => (n === null ? 'unknown' : n.toLocaleString('en'));
const calls = (n: number): string => `${counted(n)} ${n === 1 ? 'call' : 'calls'}`;

export function usageLines(view: UsageView): string[] {
  if (view.calls === 0) return ['', 'No call of any order has been recorded yet, so there is no usage to show.'];
  const { price, unnamed, unmeasuredCalls } = view;
  return [
    '',
    `All ${view.orders.total} order(s) of the project used ${counted(view.tokens)} tokens in ${calls(view.calls)}.`,
    price === null
      ? '  cost:           unknown, no model with a known price was recorded'
      : `  cost:           ${dollarsSaid(price)}, converted at list prices (of ${price.asOf}, or as the coding agent told it); not a bill${price.unpriced.length > 0 || unnamed.tokens > 0 ? ', and not of everything' : ''}`,
    ...view.models.map(
      (m) =>
        `  ${m.model}: ${counted(m.tokens)} tokens (new input ${counted(m.freshInputTokens)}, output ${counted(m.outputTokens)}, cache read ${counted(m.cacheReadTokens)}, cache written ${counted(m.cacheWriteTokens)}); ${m.price === null ? 'no price' : dollarsSaid(m.price)}`,
    ),
    ...(unnamed.calls > 0 || unnamed.tokens > 0 ? [`  no model named: ${counted(unnamed.tokens)} tokens in ${calls(unnamed.calls)}, without a price`] : []),
    ...(price !== null && price.unpriced.length > 0 ? [`  not in the cost: ${price.unpriced.join(', ')}`] : []),
    ...(unmeasuredCalls > 0 ? [`  not measured:   ${calls(unmeasuredCalls)} in full, so the figures above fall short`] : []),
  ];
}
