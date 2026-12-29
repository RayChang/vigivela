// What the figures and charts work out before they are drawn (figures.tsx, usage.tsx): scales, shares and the colours
// of the models.
import type { UsageDay, UsageView } from '../../core/contracts.ts';
import type { Language } from '../words.ts';

// A round top of the axis and the lines up to it, four at most.
export function ticksOf(max: number): number[] {
  if (max <= 0) return [0];
  const rough = max / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = Math.max(1, [1, 2, 2.5, 5, 10].map((n) => n * power).find((n) => n >= rough) ?? rough);
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step);
}

// A number on the axis, as short as it can be said: 10 M, 1,000 萬.
export function axisSaid(tokens: number, language: Language): string {
  const short = (n: number): string => n.toLocaleString('en', { maximumFractionDigits: 1 });
  if (language === 'zh') return tokens >= 1e8 ? `${short(tokens / 1e8)} 億` : tokens >= 1e4 ? `${short(tokens / 1e4)} 萬` : short(tokens);
  return tokens >= 1e9 ? `${short(tokens / 1e9)} B` : tokens >= 1e6 ? `${short(tokens / 1e6)} M` : tokens >= 1e3 ? `${short(tokens / 1e3)} k` : short(tokens);
}

export function percentSaid(part: number, whole: number): string {
  if (whole <= 0 || part <= 0) return '0%';
  const percent = Math.round((100 * part) / whole);
  return percent === 0 ? '<1%' : percent === 100 && part < whole ? '>99%' : `${percent}%`;
}

// Of the orders that closed, how many succeeded; null where none has closed. 100 is said only of all, and 0 only of none.
export function completion(orders: Pick<UsageView['orders'], 'succeeded' | 'failed' | 'cancelled'>): { closed: number; percent: number | null } {
  const closed = orders.succeeded + orders.failed + orders.cancelled;
  const { succeeded } = orders;
  const percent = succeeded === 0 ? 0 : succeeded === closed ? 100 : Math.min(99, Math.max(1, Math.round((100 * succeeded) / closed)));
  return { closed, percent: closed === 0 ? null : percent };
}

export const dayName = (day: string): string => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

// Which of n columns carry their day, so that the names do not run into each other: the latest always.
export const named = (i: number, n: number, most = 6): boolean => (n - 1 - i) % Math.ceil(n / most) === 0;

export const MODEL_COLOURS = 6;

// Which colour each model wears, by 0 to 5: the most used get one, and it goes by when a model first appeared, so that
// a model keeps it as the figures grow. The others are told together.
export function coloursOf(days: readonly UsageDay[], models: readonly { model: string }[]): Map<string, number> {
  const first: string[] = [];
  for (const day of days) {
    for (const name of day.models.flatMap((m) => (m.model === null ? [] : [m.model])).sort()) if (!first.includes(name)) first.push(name);
  }
  // `models` comes the most used first.
  const shown = new Set(models.slice(0, MODEL_COLOURS).map((m) => m.model));
  const order = [...first, ...models.map((m) => m.model).filter((name) => !first.includes(name)).sort()];
  const taken = new Set<number>();
  const colours = new Map<string, number>();
  for (const [i, name] of order.entries()) {
    if (!shown.has(name)) continue;
    let colour = i % MODEL_COLOURS;
    while (taken.has(colour)) colour = (colour + 1) % MODEL_COLOURS;
    taken.add(colour);
    colours.set(name, colour);
  }
  return colours;
}

// What a mark stands for: one of the six colours, the other models together, or the calls without a model.
export type Series = number | 'others' | 'unnamed';
export const seriesOf = (model: string | null, colours: ReadonlyMap<string, number>): Series => (model === null ? 'unnamed' : (colours.get(model) ?? 'others'));

// The parts of one day's column, from the baseline up, always in the same order.
export function stackOf(day: UsageDay, colours: ReadonlyMap<string, number>): { series: Series; tokens: number }[] {
  const sums = new Map<Series, number>();
  for (const { model, tokens } of day.models) sums.set(seriesOf(model, colours), (sums.get(seriesOf(model, colours)) ?? 0) + tokens);
  const rank = (series: Series): number => (series === 'others' ? MODEL_COLOURS : series === 'unnamed' ? MODEL_COLOURS + 1 : series);
  return [...sums].map(([series, tokens]) => ({ series, tokens })).sort((a, b) => rank(a.series) - rank(b.series));
}
