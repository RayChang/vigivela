// What tokens would cost at the providers' list prices. A conversion for comparing, never what anybody paid.
//
// Sources, read on PRICES_AS_OF (US dollars per million tokens):
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing (Standard)
import type { ListPrice, ModelUsage } from './contracts.ts';

export const PRICES_AS_OF = '2026-12-29';

// null: the provider lists no price for writing to its cache.
interface Rate {
  input: number;
  write: number | null;
  writeLong: number | null;
  read: number;
  output: number;
}
// `long`: the rate of a request above the model's length limit, for a model that has two.
interface Row {
  names: string[];
  short: Rate;
  long?: Rate;
}

const rate = (input: number, write: number | null, writeLong: number | null, read: number, output: number): Rate => ({ input, write, writeLong, read, output });

const PRICES: Row[] = [
  // Anthropic: the two writes are kept for 5 minutes and for 1 hour. Haiku 5.5 changes its price above 100,000 prompt tokens.
  { names: ['claude-fable-5-2', 'claude-mythos-5-2'], short: rate(8, 10, 16, 0.2, 40) },
  { names: ['claude-fable-5-1', 'claude-mythos-5-1'], short: rate(10, 12.5, 20, 0.25, 50) },
  { names: ['claude-fable-5', 'claude-mythos-5'], short: rate(10, 12.5, 20, 1, 50) },
  { names: ['claude-opus-5-6', 'claude-opus-5-5'], short: rate(4, 5, 8, 0.2, 20) },
  { names: ['claude-opus-5', 'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-opus-4-5'], short: rate(5, 6.25, 10, 0.5, 25) },
  { names: ['claude-opus-4-1', 'claude-opus-4'], short: rate(15, 18.75, 30, 1.5, 75) },
  { names: ['claude-sonnet-5-6', 'claude-sonnet-5-5'], short: rate(2, 2.5, 4, 0.1, 10) },
  { names: ['claude-sonnet-5'], short: rate(2, 2.5, 4, 0.2, 10) },
  { names: ['claude-sonnet-4-6', 'claude-sonnet-4-5', 'claude-sonnet-4'], short: rate(3, 3.75, 6, 0.3, 15) },
  { names: ['claude-haiku-5-5'], short: rate(0.1, 0.125, 0.2, 0.01, 0.5), long: rate(0.5, 0.625, 1, 0.05, 2.5) },
  { names: ['claude-haiku-4-5'], short: rate(1, 1.25, 2, 0.1, 5) },
  // OpenAI: the two writes are kept for 30 minutes and for 12 hours; "long" is a request above 272,000 input tokens.
  { names: ['gpt-6.3-astra', 'gpt-6.2-astra'], short: rate(8, 10, 20, 0.4, 40), long: rate(16, 20, 40, 0.8, 60) },
  { names: ['gpt-6.2-sol', 'gpt-6.1-sol'], short: rate(2, 2.5, 5, 0.1, 10), long: rate(4, 5, 10, 0.2, 15) },
  { names: ['gpt-6.1-terra'], short: rate(1, 1.25, 2.5, 0.05, 5), long: rate(2, 2.5, 5, 0.1, 7.5) },
  { names: ['gpt-6-luna'], short: rate(0.1, 0.125, 0.25, 0.01, 0.5), long: rate(0.2, 0.25, 0.5, 0.02, 0.75) },
  { names: ['gpt-6-astra'], short: rate(10, 12.5, 25, 1, 50), long: rate(20, 25, 50, 2, 75) },
  { names: ['gpt-6-sol'], short: rate(2, 2.5, 5, 0.2, 10), long: rate(4, 5, 10, 0.4, 15) },
  { names: ['gpt-5.6-sol'], short: rate(5, 6.25, 12.5, 0.5, 30), long: rate(10, 12.5, 25, 1, 45) },
  { names: ['gpt-5.6-terra'], short: rate(2, 2.5, 5, 0.2, 12), long: rate(4, 5, 10, 0.4, 18) },
  { names: ['gpt-5.6-luna'], short: rate(0.2, 0.25, 0.5, 0.02, 1.2), long: rate(0.4, 0.5, 1, 0.04, 1.8) },
  { names: ['gpt-5.5'], short: rate(5, null, null, 0.5, 30), long: rate(10, null, null, 1, 45) },
  { names: ['gpt-5.4'], short: rate(2.5, null, null, 0.25, 15), long: rate(5, null, null, 0.5, 22.5) },
  { names: ['gpt-5.4-mini'], short: rate(0.75, null, null, 0.075, 4.5) },
];

const BY_NAME = new Map(PRICES.flatMap((row) => row.names.map((name) => [name, row] as const)));

// The whole name must be known: a date or "[1m]" at its end is all that may follow, so that a newer model is never
// priced as the one whose name it begins with.
function rowOf(model: string): Row | undefined {
  return BY_NAME.get(model.replace(/\[1m\]$/, '').replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, ''));
}

function costAt(at: Rate, fresh: number, output: number, read: number, write: number, long: number): number | null {
  if (write > 0 && (at.write === null || at.writeLong === null)) return null;
  return (fresh * at.input + output * at.output + read * at.read + (write - long) * (at.write ?? 0) + long * (at.writeLong ?? 0)) / 1e6;
}

// One model's counts of one call. The program's own figure is taken where it gave one. Otherwise what was not recorded
// (the length of each request, how long the cache was written for) makes the two ends of the range.
export function priceOf(use: ModelUsage): ListPrice | null {
  if (use.costUsd !== undefined) return { low: use.costUsd, high: use.costUsd };
  const row = rowOf(use.model);
  const { freshInputTokens: fresh, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write } = use;
  if (row === undefined || fresh === null || output === null || read === null || write === null) return null;
  const known = use.cacheWriteLongTokens === undefined ? null : Math.min(use.cacheWriteLongTokens, write);
  const low = costAt(row.short, fresh, output, read, write, known ?? 0);
  const high = costAt(row.long ?? row.short, fresh, output, read, write, known ?? write);
  return low === null || high === null ? null : { low, high };
}

const amount = (dollars: number): string => (dollars >= 10 ? Math.round(dollars).toLocaleString('en') : dollars.toFixed(2));

// "US$103–141", "US$1.25"; under a cent is said as such.
export function dollarsSaid({ low, high }: ListPrice): string {
  if (high > 0 && high < 0.005) return '<US$0.01';
  const [from, to] = [amount(low), amount(high)];
  return from === to ? `US$${from}` : `US$${from}–${to}`;
}
