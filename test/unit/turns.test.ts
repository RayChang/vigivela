// The service's turns: which Claude Code programs run, and on whose behalf; and, while an exchange is wanted, the holds
// (a new turn and a look outside a turn wait; a renewal and what is inside an open turn go through).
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

const later = (ms = 5): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
const settled = async <T>(promise: Promise<T>): Promise<boolean> => {
  let done = false;
  void promise.then(() => (done = true));
  await later();
  return done;
};

test('while an exchange is wanted a new turn and a look outside a turn wait, and a renewal and what is inside an open turn go through', async () => {
  const turns = new Turns();
  const open = await turns.begin('attempt', 'ord_1', 'ord_1');
  let atQuiet = 0;
  turns.want(() => void (atQuiet += 1));
  assert.equal(turns.isWanted(), true);
  const begun = turns.begin('attempt', 'ord_2', 'ord_2');
  const looked = turns.counted('look', async () => 'looked');
  assert.equal(await settled(begun), false, 'a held begin');
  assert.equal(await settled(looked), false, 'a look outside a turn is held');
  // Inside the open turn: a look, a renewal and a nested start go through.
  await open.run(async () => {
    assert.equal(await turns.counted('look', async () => 'inside'), 'inside');
    const renewal = turns.outside('renewal');
    assert.equal(turns.renewalsRunning(), 1);
    renewal.end();
    (await turns.begin('role call', 'ord_1', 'ord_1')).end();
  });
  // A renewal outside any turn is never held either: the queue of the renewals does not wait for the exchange.
  assert.equal(await turns.counted('renewal', async () => 'renewed'), 'renewed');
  assert.deepEqual(turns.snapshot().turns.map((t) => t.id), ['ord_1'], 'the held start is not a turn yet');
  assert.equal(atQuiet, 0);
  open.end();
  assert.equal(atQuiet, 1, 'told in the step of the last end, once');
  assert.equal(await settled(begun), false, 'still held until the exchange is made and released');
  turns.release();
  (await begun).end();
  assert.equal(await looked, 'looked');
  assert.equal(turns.isWanted(), false);
  assert.equal(turns.quiet(), true);
});

test('quiet, then the exchange, then release: nothing starts between the last end and the function that makes the exchange', async () => {
  const turns = new Turns();
  const a = await turns.begin('attempt', 'ord_1', 'ord_1');
  const b = await turns.begin('canary case', 'cnr_1');
  const renewal = await a.run(async () => turns.outside('renewal'));
  const seen: string[] = [];
  let held: Promise<unknown> | undefined;
  turns.want(() => {
    seen.push(`exchange with ${turns.snapshot().turns.length} turn(s), quiet ${turns.quiet()}`);
    // A start made while the exchange is being made waits too.
    held = turns.begin('attempt', 'ord_3', 'ord_3');
    turns.release();
  });
  a.end();
  b.end();
  assert.equal(seen.length, 0, 'a renewal still runs');
  renewal.end();
  assert.deepEqual(seen, ['exchange with 0 turn(s), quiet true']);
  assert.equal(turns.snapshot().turns.length, 0, 'the start made in it is not a turn until the next step');
  (await held as { end(): void }).end();
  // Nothing runs where it is wanted: the exchange is made at once.
  turns.want(() => seen.push('at once'));
  assert.deepEqual(seen.at(-1), 'at once');
  turns.release();
});

test('a turn that ends by a stop, a look that ends, and a given-up exchange each release what waited', async () => {
  const turns = new Turns();
  const stopped = await turns.begin('role call', 'ord_1', 'ord_1');
  const look = turns.outside('look');
  turns.want(() => turns.release());
  const begun = turns.begin('attempt', 'ord_2', 'ord_2');
  stopped.end();
  assert.equal(await settled(begun), false, 'a look still runs');
  look.end();
  (await begun).end();
  // Given up with a start waiting (a cancel, a lapse, the bound): release alone lets it go on.
  const open = await turns.begin('attempt', 'ord_3', 'ord_3');
  turns.want(() => assert.fail('never quiet'));
  const waiting = turns.begin('attempt', 'ord_4', 'ord_4');
  assert.equal(await settled(waiting), false);
  turns.release();
  (await waiting).end();
  open.end();
  assert.equal(turns.quiet(), true);
});

test('a second exchange is refused while one is wanted, so that it cannot overwrite the first one\'s function or free its holds', async () => {
  const turns = new Turns();
  const turn = await turns.begin('attempt', 'ord_1', 'ord_1');
  let made = 0;
  turns.want(() => {
    made += 1;
  });
  assert.throws(() => turns.want(() => {}), /already wanted/);
  assert.equal(turns.isWanted(), true, 'the first is still wanted');
  turn.end();
  assert.equal(made, 1, 'the first one\'s function is the one that ran');
  turns.release();
  turns.want(() => {});
  turns.release();
});
