// What an order changed in a file that was there before it (src/engine/before.ts).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BEFORE_MAX_BYTES, changedLines, dropBefore, keepBefore, keptOrders, readBefore } from '../../src/engine/before.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);
const lines = (...l: (string | number)[]): Uint8Array => bytes(l.map((x) => `${x}\n`).join(''));
const upTo = (n: number): number[] => Array.from({ length: n }, (_, i) => i + 1);

test('the changed lines are those of the file as it is now', () => {
  const ten = upTo(10);
  const change = (...now: (string | number)[]) => changedLines(lines(...ten), lines(...now));
  assert.deepEqual(change(...ten), { lines: [], removedAfter: [] });
  assert.deepEqual(change(1, 'x', ...ten.slice(2)), { lines: [[2, 2]], removedAfter: [] });
  assert.deepEqual(change('a', 'b', ...ten), { lines: [[1, 2]], removedAfter: [] });
  assert.deepEqual(change(...ten, 'z'), { lines: [[11, 11]], removedAfter: [] });
  assert.deepEqual(change(...ten.slice(2)), { lines: [], removedAfter: [0] });
  assert.deepEqual(change(1, 2, 5, 6, 7, 8, 9, 'x'), { lines: [[8, 8]], removedAfter: [2] });
  assert.deepEqual(change(1, 'x', 3, 4, 'y', ...ten.slice(5)), { lines: [[2, 5]], removedAfter: [] }, 'near changes are told as one');
  assert.deepEqual(change('x', ...ten.slice(1, 9), 'y'), { lines: [[1, 1], [10, 10]], removedAfter: [] });
  assert.deepEqual(changedLines(bytes(''), lines(1, 2)), { lines: [[1, 2]], removedAfter: [] });
  assert.deepEqual(changedLines(lines(1, 2), bytes('')), { lines: [], removedAfter: [0] });
  assert.equal(changedLines(new Uint8Array([0]), lines(1)), null);
  assert.deepEqual(changedLines(new Uint8Array([0xff, 0x41]), new Uint8Array([0xfe, 0x41])), { lines: [[1, 1]], removedAfter: [] }, 'not UTF-8');
});

test('a file changed all over is told in one piece, and quickly', () => {
  const many = upTo(20_000);
  const began = Date.now();
  assert.deepEqual(changedLines(lines(...many), lines(...many.map((n) => `new ${n}`))), { lines: [[1, 20_000]], removedAfter: [] });
  assert.deepEqual(changedLines(lines(...many), lines(...many.map((n) => (n % 100 === 0 ? 'x' : n)))), { lines: [[100, 20_000]], removedAfter: [] });
  assert.ok(Date.now() - began < 5000);
});

test('every line that is not told as changed was there before, in the same order', () => {
  let seed = 7;
  const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
  for (let round = 0; round < 300; round += 1) {
    const a = Array.from({ length: next(12) }, () => next(4));
    const b = Array.from({ length: next(12) }, () => next(4));
    const told = changedLines(lines(...a), lines(...b));
    const kept = b.filter((_, i) => !told?.lines.some(([from, to]) => i + 1 >= from && i + 1 <= to));
    let at = 0;
    for (const x of a) if (kept[at] === x) at += 1;
    assert.equal(at, kept.length, JSON.stringify({ a, b, told }));
    if (a.join() !== b.join()) assert.ok((told?.lines.length ?? 0) + (told?.removedAfter.length ?? 0) > 0, JSON.stringify({ a, b }));
  }
});

test('a file is kept once, as the order first found it, and goes with the order', async () => {
  const dir = await makeTempDir('vgv-before-');
  const [base, root] = [join(dir, 'before'), join(dir, 'project')];
  mkdirSync(root);
  const keep = (path: string): void => keepBefore(base, 'ord_1', root, path);
  const kept = (path: string): string | null => { const b = readBefore(base, 'ord_1', path); return b === null || b === 'none' ? b : new TextDecoder().decode(b); };
  writeFileSync(join(root, 'a'), 'first');
  keep('a');
  writeFileSync(join(root, 'a'), 'second');
  keep('a');
  assert.equal(kept('a'), 'first');
  // One the order made is never taken for one that was there, also when it is written again.
  keep('new');
  writeFileSync(join(root, 'new'), 'made');
  keep('new');
  assert.equal(kept('new'), 'none');
  // Nothing is known of a link or of a large file.
  symlinkSync(join(root, 'a'), join(root, 'link'));
  writeFileSync(join(root, 'large'), new Uint8Array(BEFORE_MAX_BYTES + 1));
  for (const path of ['link', 'large']) {
    keep(path);
    rmSync(join(root, path));
    writeFileSync(join(root, path), 'x');
    keep(path);
    assert.equal(kept(path), null, path);
  }
  // Nor of a file the order wrote before anything was kept, nor of two names that some file systems take for one.
  keepBefore(base, 'ord_1', root, 'large', true);
  writeFileSync(join(root, 'written'), 'x');
  keepBefore(base, 'ord_1', root, 'written', true);
  assert.equal(kept('written'), null);
  keep('A');
  assert.equal(kept('a'), null);
  assert.deepEqual(keptOrders(base), ['ord_1']);
  dropBefore(base, 'ord_1');
  assert.deepEqual(keptOrders(base), []);
});
