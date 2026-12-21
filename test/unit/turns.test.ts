// The service's turns: which Claude Code programs run, and on whose behalf. Nothing is held yet; `quiet()` only says
// whether nothing runs.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { Turns } from '../../src/engine/turns.ts';

test('a turn is open from begin to end, and ending it twice does nothing', async () => {
  const turns = new Turns();
  assert.equal(turns.quiet(), true);
  const turn = await turns.begin('attempt', 'ord_1', 'ord_1');
  assert.equal(turn.open, true);
  assert.equal(turns.quiet(), false);
  turn.end();
  assert.equal(turn.open, false);
  assert.equal(turns.quiet(), true);
  const other = await turns.begin('role call', 'ord_2', 'ord_2');
  turn.end();
  assert.equal(turns.quiet(), false, 'ending the first turn again does not end another');
  other.end();
  assert.equal(turns.quiet(), true);
});

test('a renewal or a look outside a turn is counted on its own, and ended once', () => {
  const turns = new Turns();
  const renewal = turns.outside('renewal');
  assert.equal(turns.quiet(), false);
  renewal.end();
  renewal.end();
  assert.equal(turns.quiet(), true);
  const a = turns.outside('look');
  const b = turns.outside('look');
  a.end();
  assert.equal(turns.quiet(), false);
  b.end();
  assert.deepEqual(turns.snapshot(), { turns: [], outside: { renewal: 0, look: 0 } });
});

test('inside a turn a look or a renewal is covered by the turn, so it is not counted; once the turn ends the code is outside again', async () => {
  const turns = new Turns();
  const turn = await turns.begin('try-out', 'try_1');
  await turn.run(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1));
    const look = turns.outside('look');
    assert.deepEqual(turns.snapshot().outside, { renewal: 0, look: 0 });
    look.end();
  });
  // A look started inside the turn, still running when it ends, leaves nothing counted and nothing open.
  const late = await turn.run(async () => turns.outside('look'));
  turn.end();
  assert.equal(turns.quiet(), true);
  late.end();
  assert.equal(turns.quiet(), true);
  // The turn is over: what runs in its context now is outside.
  const after = await turn.run(async () => turns.outside('renewal'));
  assert.equal(turns.quiet(), false);
  after.end();
  assert.equal(turns.quiet(), true);
});

test('the current turn is carried across awaits, timers and callbacks, and is not seen outside it', async () => {
  const turns = new Turns();
  assert.equal(turns.inside(), undefined);
  const turn = await turns.begin('attempt', 'ord_1', 'ord_1');
  const seen = await turn.run(async () => {
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 1));
    return await new Promise<unknown>((resolve) => setImmediate(() => resolve(turns.inside())));
  });
  assert.equal(seen, turn);
  assert.equal(turns.inside(), undefined);
  turn.end();
});

test('within ends the turn however the call settles', async () => {
  const turns = new Turns();
  assert.equal(await turns.within('role call', 'ord_1', 'ord_1', async () => (turns.quiet() ? 'quiet' : 'held')), 'held');
  assert.equal(turns.quiet(), true);
  await assert.rejects(
    turns.within('attempt', 'ord_1', 'ord_1', async () => {
      throw new Error('broke');
    }),
    /broke/,
  );
  assert.equal(turns.quiet(), true);
  assert.equal(await turns.counted('look', async () => (turns.quiet() ? 'quiet' : 'counted')), 'counted');
  await assert.rejects(turns.counted('renewal', async () => Promise.reject(new Error('broke'))), /broke/);
  assert.equal(turns.quiet(), true);
});

test('snapshot lists the open turns with kind, id and order, and the counts outside; it is a copy', async () => {
  const turns = new Turns();
  const a = await turns.begin('attempt', 'ord_1', 'ord_1');
  const b = await turns.begin('canary case', 'cnr_1');
  const look = turns.outside('look');
  const snap = turns.snapshot();
  assert.deepEqual(snap, {
    turns: [
      { kind: 'attempt', id: 'ord_1', orderId: 'ord_1' },
      { kind: 'canary case', id: 'cnr_1', orderId: null },
    ],
    outside: { renewal: 0, look: 1 },
  });
  a.end();
  b.end();
  look.end();
  assert.equal(snap.turns.length, 2, 'what was read does not change');
  assert.equal(turns.snapshot().turns.length, 0);
});

test('a renewal begun inside a turn still keeps the service from being quiet after the turn ends', async () => {
  const turns = new Turns();
  const turn = await turns.begin('attempt', 'ord_1', 'ord_1');
  const renewal = await turn.run(async () => turns.outside('renewal'));
  assert.deepEqual(turns.snapshot().outside, { renewal: 0, look: 0 }, 'the turn covers it in the snapshot');
  assert.equal(turns.renewalsRunning(), 1);
  turn.end();
  assert.equal(turns.quiet(), false, 'the renewal outlived its turn, and counts');
  renewal.end();
  renewal.end();
  assert.equal(turns.renewalsRunning(), 0);
  assert.equal(turns.quiet(), true);
});
