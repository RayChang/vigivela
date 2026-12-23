// Runs one command behind Vigivela's real wall, as the service would, and prints how it ended. For the experiments of
// 0.2.3 only; no part of the product.
//
//   bun walled.ts [--host <name>]... [--read <path>]... [--wall-read <dirs>] [--seconds <n>] --dir <work dir> -- <argv>...
//
// Without --host the process has no network (what a check gets); with one, it reaches that host through the wall's proxy
// (what a coding agent gets).
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { detectWall } from '../../../src/engine/wall.ts';

const args = process.argv.slice(2);
const end = args.indexOf('--');
const argv = args.slice(end + 1);
const all = (name: string): string[] => args.slice(0, end).flatMap((a, i) => (a === name ? [args[i + 1] ?? ''] : []));
const dir = realpathSync(all('--dir')[0] ?? '');
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-exp-')));
mkdirSync(join(base, 'helpers'));
const wall = await detectWall({ mode: undefined, read: all('--wall-read')[0], hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
console.error(`[wall] ${wall.containment.mode} ${wall.containment.detail ?? ''}`);
const inherit = all('--inherit');
const walled = await wall.wrap(argv, { root: dir, source: dir, writable: true }, process.env, { hosts: all('--host'), read: all('--read').map((p) => p.replace(/^~/, homedir())), inherit, temp: ['CLAUDE_CODE_TMPDIR'] });
// --nest: what if the wall let a process make namespaces of its own (Linux)? The wall never does.
const nest = args.slice(0, end).includes('--nest');
const line = nest ? walled.argv.map((word) => word.replaceAll('SRT_ALLOW_NESTED_USERNS=0', 'SRT_ALLOW_NESTED_USERNS=1')) : [...walled.argv];
// --port <n>: what if the wall of a Mac let a process use one port of the machine itself?
// Nothing else can be added: a rule that opens `signal` lets the wall's own `kill -KILL -1` reach every process of the user
// (it did, on 2026-12-23).
const more = [...all('--port').flatMap((n) => [`(allow network-bind network-inbound (local ip "localhost:${n}"))`, `(allow network-outbound (remote ip "localhost:${n}"))`])];
if (more.length > 0) for (const [i, word] of line.entries()) if (word.includes('(version 1)')) line[i] = `${word}\n${more.join('\n')}\n`;
if (nest && line.every((word, i) => word === walled.argv[i])) console.error('[nest] nothing to change in this command');
const child = spawn(line[0] ?? '', line.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['inherit', 'inherit', 'inherit'], detached: true });
const limit = setTimeout(() => {
  console.error('[late] ended by the time limit');
  if (child.pid !== undefined) process.kill(-child.pid, 'SIGKILL');
}, Number(all('--seconds')[0] ?? 60) * 1000);
const code = await new Promise((resolve) => child.once('close', (c, signal) => resolve(c ?? signal)));
clearTimeout(limit);
walled.release();
await wall.close();
rmSync(base, { recursive: true, force: true });
console.error(`[exit] ${String(code)}`);
process.exit(0);
