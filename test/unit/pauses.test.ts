// How long work leaves the service to others: the pauses of a copy, and turns at one directory.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { OneAtATime } from '../../src/core/one-at-a-time.ts';
import { pauses } from '../../src/core/pauses.ts';

const spin = (ms: number): void => {
  for (const end = performance.now() + ms; performance.now() < end; );
};

test('work goes on until it has taken its share, then others get a turn, and it has a new share', async () => {
  const pause = pauses(undefined, 5);
  assert.equal(pause(), undefined);
  spin(6);
  let others = false;
  setImmediate(() => (others = true));
  const wait = pause();
  assert.ok(wait);
  await wait;
  assert.equal(others, true);
  assert.equal(pause(), undefined);
});

test('a stop ends the work at the next question, and in a pause', async () => {
  const stopped = new AbortController();
  const pause = pauses(stopped.signal, 0);
  const wait = pause();
  assert.ok(wait);
  stopped.abort(new Error('stopped'));
  await assert.rejects(wait, /^Error: stopped$/);
  assert.throws(() => pauses(stopped.signal)(), /^Error: stopped$/, 'though its share is not used up');
});

test('work on one thing takes turns in the order it was asked, other things do not wait, and work that fails gives its turn back', async () => {
  const turns = new OneAtATime();
  const said: string[] = [];
  let open: () => void = () => {};
  const held = new Promise<void>((resolve) => (open = resolve));
  const first = turns.within('a', async () => {
    said.push('first begins');
    await held;
    said.push('first ends');
    throw new Error('failed');
  });
  const second = turns.within('a', () => said.push('second'));
  const third = turns.within('a', () => said.push('third'));
  await turns.within('b', () => said.push('elsewhere'));
  assert.deepEqual(said, ['first begins', 'elsewhere']);
  open();
  await assert.rejects(first, /^Error: failed$/);
  await Promise.all([second, third]);
  await turns.within('a', () => said.push('fourth'));
  assert.deepEqual(said, ['first begins', 'elsewhere', 'first ends', 'second', 'third', 'fourth']);
});
