// What a file was before an order first wrote it. The evaluator is asked to look beyond the criteria, and a file it
// reads may hold faults that were there before the work: those are told to the person and do not send the work back.
// To tell them apart the service keeps each file as the order found it, under the state directory, until the order is
// closed, and says to the evaluator which lines are the order's.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveForRead } from '../core/workspace.ts';
import type { ChangedLines } from '../executor/roles.ts';

// A larger file is not kept: nothing is said of what the order changed in it.
export const BEFORE_MAX_BYTES = 1024 * 1024;
// More steps than this between two versions, and what lies between their equal ends counts as changed whole.
const MAX_STEPS = 1000;
// Changes this near to each other are told as one, and no more than this many are told.
const NEAR = 3;
const MAX_RANGES = 60;

const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
// Names that some file systems take for one begin alike.
const alike = (path: string): string => sha(path.normalize('NFC').toLowerCase());
// `path` is where the write lands (landingPath), so that a file reached through a linked directory has one name.
const at = (base: string, orderId: string, path: string): string => join(base, orderId, `${alike(path)}.${sha(path)}`);

// Keep the file as it is now, unless the order has it kept already. Called before the order writes or removes it.
// A file that is not there is noted as such, and so is one that cannot be kept, or that the order wrote already
// (`written`): all are final for the order.
export function keepBefore(base: string, orderId: string, root: string, path: string, written = false): void {
  const kept = at(base, orderId, path);
  if (['file', 'none', 'unknown'].some((end) => existsSync(`${kept}.${end}`))) return;
  let bytes: Uint8Array = new Uint8Array();
  let end = 'unknown';
  try {
    const file = resolveForRead(root, path);
    const stat = lstatSync(file);
    if (!written && stat.isFile() && stat.size <= BEFORE_MAX_BYTES) {
      bytes = readFileSync(file);
      end = 'file';
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') end = 'none';
  }
  mkdirSync(join(base, orderId), { recursive: true, mode: 0o700 });
  writeFileSync(`${kept}.part`, bytes, { mode: 0o600 });
  renameSync(`${kept}.part`, `${kept}.${end}`);
}

// The file as the order found it; `none` where there was none, null where nothing is known of it. Two names that may be one
// file were each kept at their own time, so neither is known.
export function readBefore(base: string, orderId: string, path: string): Uint8Array | 'none' | null {
  try {
    const names = readdirSync(join(base, orderId)).filter((name) => name.startsWith(`${alike(path)}.`) && !name.endsWith('.part'));
    if (names.length > 1) return null;
    const kept = at(base, orderId, path);
    return existsSync(`${kept}.none`) ? 'none' : readFileSync(`${kept}.file`);
  } catch {
    return null;
  }
}

export const dropBefore = (base: string, orderId: string): void => rmSync(join(base, orderId), { recursive: true, force: true });

// The orders something is kept for.
export const keptOrders = (base: string): string[] => (existsSync(base) ? readdirSync(base) : []);

// What the order changed in a file, as the lines of the file as it is now; null where one of the two is no text.
export function changedLines(before: Uint8Array, now: Uint8Array): ChangedLines | null {
  if (before.includes(0) || now.includes(0)) return null;
  const lines = (bytes: Uint8Array): string[] => {
    // Byte for byte: text that is not UTF-8 must not come out alike.
    const all = Buffer.from(bytes).toString('latin1').split('\n');
    if (all.at(-1) === '') all.pop();
    return all;
  };
  const [a, b] = [lines(before), lines(now)];
  let head = 0;
  while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
  let tail = 0;
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  const { added, removedAt } = differences(a.slice(head, a.length - tail), b.slice(head, b.length - tail));
  const ranges: [number, number][] = [];
  for (const i of added) {
    const line = head + i + 1;
    const last = ranges.at(-1);
    if (last && line - last[1] <= NEAR) last[1] = line;
    else ranges.push([line, line]);
  }
  const within = (line: number): boolean => ranges.some(([from, to]) => line >= from - 1 && line <= to);
  const removedAfter = [...new Set(removedAt.map((i) => head + i))].filter((line) => !within(line));
  if (ranges.length + removedAfter.length <= MAX_RANGES) return { lines: ranges, removedAfter };
  const every = [...ranges.flat(), ...removedAfter.map((line) => Math.max(line, 1))];
  return { lines: [[Math.min(...every), Math.max(...every)]], removedAfter: [] };
}

// The lines of `b` that are not in `a`, and before which lines of `b` something of `a` is gone (Myers' shortest edit script).
function differences(a: readonly string[], b: readonly string[]): { added: number[]; removedAt: number[] } {
  const whole = { added: b.map((_, i) => i), removedAt: b.length === 0 && a.length > 0 ? [0] : [] };
  if (a.length === 0 || b.length === 0) return whole;
  const limit = Math.min(a.length + b.length, MAX_STEPS);
  const furthest = new Int32Array(2 * limit + 3);
  const mid = limit + 1;
  const trace: Int32Array[] = [];
  for (let d = 0; d <= limit; d += 1) {
    trace.push(furthest.slice(mid - d - 1, mid + d + 2));
    for (let k = -d; k <= d; k += 2) {
      const down = k === -d || (k !== d && (furthest[mid + k - 1] as number) < (furthest[mid + k + 1] as number));
      let x = down ? (furthest[mid + k + 1] as number) : (furthest[mid + k - 1] as number) + 1;
      while (x < a.length && x - k < b.length && a[x] === b[x - k]) x += 1;
      furthest[mid + k] = x;
      if (x >= a.length && x - k >= b.length) return walkBack(trace, a.length, b.length);
    }
  }
  return whole;
}

function walkBack(trace: readonly Int32Array[], fromX: number, fromY: number): { added: number[]; removedAt: number[] } {
  const added: number[] = [];
  const removedAt: number[] = [];
  let [x, y] = [fromX, fromY];
  for (let d = trace.length - 1; d > 0; d -= 1) {
    const row = trace[d] as Int32Array;
    const value = (k: number): number => row[k + d + 1] as number;
    const k = x - y;
    const down = k === -d || (k !== d && value(k - 1) < value(k + 1));
    const beforeX = value(down ? k + 1 : k - 1);
    const beforeY = beforeX - (down ? k + 1 : k - 1);
    if (down) added.push(beforeY);
    else removedAt.push(beforeY);
    [x, y] = [beforeX, beforeY];
  }
  return { added: added.reverse(), removedAt: removedAt.reverse() };
}
