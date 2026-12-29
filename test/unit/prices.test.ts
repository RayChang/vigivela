// The conversion of a model's counts at list prices (src/core/prices.ts): which models it knows, and where it is a range.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ModelUsage } from '../../src/core/contracts.ts';
import { dollarsSaid, priceOf } from '../../src/core/prices.ts';

const M = 1_000_000;
const use = (model: string, more: Partial<ModelUsage> = {}): ModelUsage => ({ model, freshInputTokens: M, outputTokens: M, cacheReadTokens: M, cacheWriteTokens: 0, ...more });
const rounded = (model: ModelUsage): [number, number] | null => {
  const price = priceOf(model);
  return price && [Math.round(price.low * 1000) / 1000, Math.round(price.high * 1000) / 1000];
};

test('a model is known by its whole name, with a date or [1m] at its end, and never by the beginning of another', () => {
  for (const name of ['claude-opus-5', 'claude-opus-5-20261001', 'claude-opus-5[1m]', 'claude-opus-5-2026-10-01']) assert.deepEqual(rounded(use(name)), [30.5, 30.5], name);
  assert.deepEqual(rounded(use('claude-opus-5-5')), [24.2, 24.2]);
  for (const name of ['claude-opus-5-9', 'claude-opus-5-5-fast', 'claude-opus', 'gpt-6.1', 'my-claude-opus-5']) assert.equal(priceOf(use(name)), null, name);
});

test('how long the cache was written for decides its price: a range where nobody said, one figure where it is known', () => {
  const written = use('claude-opus-5-5', { cacheWriteTokens: M });
  assert.deepEqual(rounded(written), [29.2, 32.2]);
  assert.deepEqual(rounded({ ...written, cacheWriteLongTokens: M / 2 }), [30.7, 30.7]);
  assert.deepEqual(rounded({ ...written, cacheWriteLongTokens: 0 }), [29.2, 29.2]);
});

test('a model priced by the length of a request, which is not recorded, ranges from the short price to the long one', () => {
  assert.deepEqual(rounded(use('claude-haiku-5-5')), [0.61, 3.05]);
  assert.deepEqual(rounded(use('gpt-6.1-terra', { cacheWriteTokens: M })), [7.3, 14.6]);
});

test('the figure of the program is the price, for a model of any name and with counts missing', () => {
  assert.deepEqual(priceOf(use('some-new-model', { costUsd: 0.25, outputTokens: null })), { low: 0.25, high: 0.25 });
});

test('a count that was not reported is not guessed, nor a price the provider does not list', () => {
  for (const key of ['freshInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const) assert.equal(priceOf(use('claude-opus-5-5', { [key]: null })), null, key);
  assert.equal(priceOf(use('gpt-5.5', { cacheWriteTokens: 1 })), null, 'no price for writing to the cache');
  assert.deepEqual(rounded(use('gpt-5.4-mini')), [5.325, 5.325]);
});

test('dollars are said whole from ten on, with cents below, as one figure where both ends read alike', () => {
  assert.equal(dollarsSaid({ low: 102.6, high: 141.2 }), 'US$103–141');
  assert.equal(dollarsSaid({ low: 1234, high: 1234 }), 'US$1,234');
  assert.equal(dollarsSaid({ low: 1.25, high: 1.251 }), 'US$1.25');
  assert.equal(dollarsSaid({ low: 0.001, high: 0.002 }), '<US$0.01');
  assert.equal(dollarsSaid({ low: 0, high: 0 }), 'US$0.00');
});
