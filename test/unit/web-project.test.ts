// What the pages of the projects do with a list of orders before they draw it (src/web/orders.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { OrderRowView, Stands } from '../../src/core/page-views.ts';
import { barOf, choicesOf, countsOf, filtered, needFirst, showOf } from '../../src/web/orders.ts';

const row = (orderId: string, stands: Stands, called = orderId, series: string | null = null): OrderRowView =>
  ({ orderId, stands, called, series: series === null ? null : { seriesId: 's', title: series, place: 1, of: 2 } }) as OrderRowView;
const orders = [row('ord_a', 'working', 'Export the list'), row('ord_b', 'succeeded', 'Dark theme', 'Opening Hours'), row('ord_c', 'waiting', 'Sort the list'), row('ord_d', 'succeeded')];
const ids = (rows: OrderRowView[]): string[] => rows.map((r) => r.orderId);

test('a filter and a search together leave what both allow, by title, ID or series, whatever the case', () => {
  assert.deepEqual(ids(filtered(orders, 'all', '  LIST ')), ['ord_a', 'ord_c']);
  assert.deepEqual(ids(filtered(orders, 'waiting', 'list')), ['ord_c']);
  assert.deepEqual(ids(filtered(orders, 'all', 'opening hours')), ['ord_b']);
  assert.deepEqual(ids(filtered(orders, 'all', 'ORD_D')), ['ord_d']);
  assert.deepEqual(ids(filtered(orders, 'failed', '')), []);
});

test('the filter offers each kind with an order, and the chosen one even without', () => {
  const counts = countsOf(orders);
  assert.deepEqual([counts.all, counts.succeeded, counts.failed], [4, 2, 0]);
  assert.deepEqual(choicesOf(counts, 'all'), ['all', 'waiting', 'working', 'succeeded']);
  assert.deepEqual(choicesOf(counts, showOf('failed')), ['all', 'waiting', 'working', 'succeeded', 'failed']);
  assert.equal(showOf('no-such-kind'), 'all');
});

test('open orders that need the owner come first, the others stay as they came', () => {
  assert.deepEqual(ids(needFirst([row('1', 'working'), row('2', 'waiting'), row('3', 'working'), row('4', 'waiting')])), ['2', '4', '1', '3']);
});

test('where an order ended is red only for one that failed', () => {
  assert.equal(barOf('stopped', 'failed'), 'failed');
  assert.equal(barOf('stopped', 'cancelled'), 'cancelled');
  assert.equal(barOf('paused', 'working'), 'paused');
});
