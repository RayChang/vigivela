// The closure code of a delivery report: closureOf, and what closeOrder stores.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BlockKind } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { REVIEWER } from '../../src/engine/checks.ts';
import { closeOrder, closureOf } from '../../src/engine/report.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { endBlock, insertBlock } from '../../src/store/blocks.ts';
import { getReport } from '../../src/store/execution.ts';
import { insertOrder } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';

const OPENED = '2026-12-11T00:00:00.000Z';
const EARLIER = '2026-12-11T01:00:00.000Z';
const NOW = '2026-12-11T02:00:00.000Z';
const ORDER = 'ord_test' as OrderId;
const PROJECT = 'prj_test' as ProjectId;

test('each of the four ways to close has one code', () => {
  assert.deepEqual(closureOf({ actor: REVIEWER, outcome: 'succeeded', heldBy: [] }), { code: 'accepted', heldBy: [] });
  assert.deepEqual(closureOf({ actor: 'person:ray', outcome: 'succeeded', heldBy: [] }), { code: 'approved', heldBy: [] });
  assert.deepEqual(closureOf({ actor: 'person:ray', outcome: 'cancelled', heldBy: [] }), { code: 'cancelled', heldBy: [] });
  assert.deepEqual(closureOf({ actor: 'person:ray', outcome: 'failed', heldBy: [] }), { code: 'failed', heldBy: [] });
});

test('a pair it does not know throws, naming the actor and the outcome', () => {
  expect(() => closureOf({ actor: REVIEWER, outcome: 'failed', heldBy: [] })).toThrow(/reviewer:vigivela.*failed/);
  expect(() => closureOf({ actor: 'service:x', outcome: 'succeeded', heldBy: [] })).toThrow(/service:x.*succeeded/);
});

test('heldBy holds each kind once, in the order of the list of kinds', () => {
  const heldBy: BlockKind[] = ['needs_decision', 'out_of_scope', 'needs_decision', 'unavailable'];
  assert.deepEqual(closureOf({ actor: 'person:ray', outcome: 'cancelled', heldBy }).heldBy, ['out_of_scope', 'needs_decision', 'unavailable']);
});

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vgv-closure-'));
  db = openDatabase(join(dir, 'vigivela.db'));
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

function block(id: string, kind: BlockKind): void {
  insertBlock(db, { blockId: id, orderId: ORDER, revision: 1, kind, attempt: null, step: 'review', facts: {} as never, rung: 1, openedAt: OPENED, steps: [] });
}

function end(id: string, at: string): void {
  endBlock(db, id, { ending: 'person', by: 'person:ray', command: 'cancel', steps: [], rung: 4 }, at);
}

test('closeOrder records what held the order: blocks still open, and those ended at its own time; not earlier ones', () => {
  transaction(db, () => {
    insertProject(db, PROJECT, dir, OPENED);
    insertOrder(db, {
      orderId: ORDER,
      projectId: PROJECT,
      revision: 1,
      stateVersion: 1,
      state: 'waiting_for_person',
      sourceKind: 'direct',
      sourceInterface: 'cli',
      requester: null,
      originalRequest: 'Do it',
      createdAt: OPENED,
      updatedAt: OPENED,
    });
    block('blk_open', 'unavailable');
    block('blk_same', 'needs_decision');
    block('blk_old', 'rounds');
    end('blk_old', EARLIER);
    end('blk_same', NOW);
    closeOrder(db, { orderId: ORDER, expectedVersion: 1, from: ['waiting_for_person'], outcome: 'cancelled', kind: 'cancelled', actor: 'person:ray', reason: 'No.' }, NOW);
  });
  assert.deepEqual(getReport(db, ORDER)?.closure, { code: 'cancelled', heldBy: ['needs_decision', 'unavailable'] });
});
