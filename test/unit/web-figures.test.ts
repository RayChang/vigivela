// What the charts of the page work out before they are drawn (src/web/figures/scale.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { UsageDay } from '../../src/core/contracts.ts';
import { axisSaid, coloursOf, completion, dayName, named, percentSaid, stackOf, ticksOf } from '../../src/web/figures/scale.ts';

const day = (name: string, ...models: [string | null, number][]): UsageDay => ({ day: name, models: models.map(([model, tokens]) => ({ model, tokens })) });
const listed = (...names: string[]): { model: string }[] => names.map((model) => ({ model }));

test('the axis ends on a round number above the most, from zero in equal steps', () => {
  assert.deepEqual(ticksOf(34_460_000), [0, 10e6, 20e6, 30e6, 40e6]);
  assert.deepEqual(ticksOf(9), [0, 2.5, 5, 7.5, 10]);
  assert.deepEqual(ticksOf(1), [0, 1]);
  assert.deepEqual(ticksOf(0), [0]);
  assert.deepEqual([axisSaid(0, 'en'), axisSaid(2.5e6, 'en'), axisSaid(10e6, 'zh'), axisSaid(2e8, 'zh'), axisSaid(1500, 'en')], ['0', '2.5 M', '1,000 萬', '2 億', '1.5 k']);
});

test('a model keeps its colour as models come and as their ranks change; past six they are told together', () => {
  const before = coloursOf([day('2026-12-01', ['b', 5])], listed('b'));
  const later = coloursOf([day('2026-12-01', ['b', 5]), day('2026-12-02', ['a', 900])], listed('a', 'b'));
  assert.deepEqual([before.get('b'), later.get('b'), later.get('a')], [0, 0, 1]);
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  // The least used has no colour of its own, and no two share one.
  const many = coloursOf([day('2026-12-01', ...names.map((n): [string, number] => [n, 1]))], listed('g', 'a', 'b', 'c', 'd', 'e', 'f'));
  assert.equal(many.has('f'), false);
  assert.equal(new Set(many.values()).size, 6);
});

test('a column is stacked in one order: by colour, then the others, then the calls without a model', () => {
  const colours = new Map([['a', 0], ['b', 1]]);
  assert.deepEqual(stackOf(day('2026-12-01', [null, 3], ['x', 4], ['b', 9], ['y', 1], ['a', 2]), colours), [
    { series: 0, tokens: 2 }, { series: 1, tokens: 9 }, { series: 'others', tokens: 5 }, { series: 'unnamed', tokens: 3 },
  ]);
});

test('shares and the completion rate, with nothing to take a share of', () => {
  assert.deepEqual([percentSaid(1, 3), percentSaid(1, 1000), percentSaid(0, 0)], ['33%', '<1%', '0%']);
  assert.deepEqual(completion({ succeeded: 4, failed: 1, cancelled: 4 }), { closed: 9, percent: 44 });
  assert.deepEqual(completion({ succeeded: 0, failed: 0, cancelled: 0 }), { closed: 0, percent: null });
});

test('days are named by month and day, and among many only every so often, the latest always', () => {
  assert.equal(dayName('2026-02-09'), '2/9');
  const shown = (n: number): number[] => Array.from({ length: n }, (_, i) => i).filter((i) => named(i, n));
  assert.deepEqual(shown(3), [0, 1, 2]);
  assert.deepEqual(shown(60), [9, 19, 29, 39, 49, 59]);
});
