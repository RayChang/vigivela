// What the pages of the projects do with a list of orders before they draw it (src/web/orders.ts), and the colour a project
// is known by (src/web/colors.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { ProjectId } from '../../src/core/ids.ts';
import type { OrderRowView, Stands } from '../../src/core/page-views.ts';
import { colorsOf } from '../../src/web/colors.ts';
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

test('a project keeps its colour when a newer one is added, and all are different as long as there are enough', () => {
  const list = ['prj_01A', 'prj_02B', 'prj_03C', 'prj_04D', 'prj_05E', 'prj_06F', 'prj_07G', 'prj_08H', 'prj_09J'].map((projectId) => ({ projectId }) as { projectId: ProjectId });
  for (let n = 1; n <= list.length; n += 1) {
    const colors = colorsOf(list.slice(0, n).reverse());
    assert.equal(new Set(colors.values()).size, Math.min(n, 8));
    for (const [id, color] of colorsOf(list.slice(0, n - 1))) assert.equal(colors.get(id), color);
  }
  // Alone, a project has the colour of its own ID, whoever was there before it.
  assert.equal(colorsOf(list.slice(0, 1)).get('prj_01A'), colorsOf(list).get('prj_01A'));
});
