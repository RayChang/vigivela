// Trial for the design, not product code: run each command found behind Vigivela's own wall, first read-only as a check
// runs, then, where that failed, in a copy that it may change ("writes").
//   bun try.ts <a copy of a project> <seconds for each command>
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkEnvironment, runCommand } from '../../../src/engine/command.ts';
import { readOnlyNote } from '../../../src/engine/checks.ts';
import { detectWall } from '../../../src/engine/wall.ts';
import { find, type Candidate } from './find.ts';

const root = process.argv[2] as string;
const seconds = Number(process.argv[3] ?? 120);
const wall = await detectWall({ mode: undefined, read: process.env.TRY_READ, hidden: [], path: process.env.PATH, helperDir: mkdtempSync(join(tmpdir(), 'wall-')), log: () => {} });
console.log(`wall: ${wall.containment.mode}`);
const run = async (argv: string[], source: string, writable: boolean): Promise<{ code: number | null; ms: number; tail: string; timedOut: boolean }> => {
  let walled;
  try { walled = await wall.wrap(argv, { root, source, writable, hidden: [] }, checkEnvironment(process.env), { hosts: [], read: [] }); }
  catch (error) { return { code: null, ms: 0, tail: `not started: ${(error as Error).message}`, timedOut: false }; }
  const r = await runCommand(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label, timeoutMs: seconds * 1000, signal: new AbortController().signal, startedAt: new Date().toISOString(), onStart: () => {} }).finally(() => walled.release());
  return r.kind === 'not_started' ? { code: null, ms: 0, tail: r.reason, timedOut: false } : { code: r.exitCode, ms: r.durationMs, tail: r.outputTail, timedOut: r.timedOut };
};
const only = process.argv[4] ? new RegExp(process.argv[4]) : null;
// TRY_COMMAND: one command by hand, as a JSON list, in place of those found.
const given = process.env.TRY_COMMAND;
const tried: Candidate[] = given ? [{ kind: 'all', run: JSON.parse(given) as string[], from: 'by hand', script: null, ci: false }] : find(root).candidates;
for (const c of tried) {
  const name = c.run.join(' ');
  if (only && !only.test(name)) continue;
  const first = await run(c.run, root, false);
  let line = `${c.kind.padEnd(6)} ${c.ci ? 'CI' : '  '} ${name.slice(0, 70).padEnd(70)} read-only: ${first.timedOut ? 'time out' : first.code} in ${(first.ms / 1000).toFixed(1)} s`;
  let last = first;
  if (first.code !== 0 && first.code !== null) {
    const copy = mkdtempSync(join(process.env.TRY_COPIES ?? tmpdir(), 'copy-'));
    cpSync(root, join(copy, 'tree'), { recursive: true, verbatimSymlinks: true, mode: 2 });
    last = await run(c.run, join(copy, 'tree'), true);
    rmSync(copy, { recursive: true, force: true });
    line += `${readOnlyNote(first.tail) ? ' (note: writes)' : ''}; in a copy: ${last.timedOut ? 'time out' : last.code} in ${(last.ms / 1000).toFixed(1)} s`;
  }
  console.log(line);
  if (last.code !== 0) console.log(last.tail.trim().split('\n').slice(-Number(process.env.TRY_TAIL ?? 7)).map((l) => `         | ${l.slice(0, 170)}`).join('\n'));
}
await wall.close();
process.exit(0);
