// A command behind the wall in a copy of a project that it may write to: no network, no login, nothing else of the machine
// writable. No rule of the wall is changed and no model is called.
//   VGV_SRC=<checkout of Vigivela with its packages> bun in-copy.ts <copy> <seconds> <program> [argument ...]
import { spawn } from 'node:child_process';
import { mkdirSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';

const src = resolve(process.env.VGV_SRC ?? join(import.meta.dir, '../../..'));
const { detectWall } = (await import(join(src, 'src/engine/wall.ts'))) as typeof import('../../../src/engine/wall.ts');
const { diffWorkCopy } = (await import(join(src, 'src/engine/workcopy.ts'))) as typeof import('../../../src/engine/workcopy.ts');
const { checkEnvironment } = (await import(join(src, 'src/engine/command.ts'))) as typeof import('../../../src/engine/command.ts');
const [place = '', seconds = '120', ...argv] = process.argv.slice(2);
const copy = realpathSync(place);
const dir = join(copy, '..');
mkdirSync(join(dir, 'helpers'), { recursive: true });
const manifest = JSON.parse(await Bun.file(join(dir, 'manifest.json')).text());
const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(dir, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const at = performance.now();
const walled = await wall.wrap(argv, { root: copy, source: copy, writable: true }, checkEnvironment(process.env), { hosts: [], read: [] });
const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
let output = '';
for (const s of [child.stdout, child.stderr]) s.on('data', (c: Buffer) => (output += c.toString()));
let late = false;
const timer = setTimeout(() => { late = true; try { process.kill(-(child.pid ?? 0), 'SIGKILL'); } catch {} }, Number(seconds) * 1000);
const ended = await new Promise<string>((done) => child.once('close', (code, signal) => done(String(code ?? signal))));
clearTimeout(timer);
walled.release();
console.log(`${argv.join(' ')}\n  ended: ${ended}${late ? ' (time limit)' : ''} after ${Math.round(performance.now() - at)} ms`);
console.log(output.trimEnd().split('\n').slice(-(Number(process.env.LINES ?? 14))).map((l) => `  | ${l.slice(0, 220)}`).join('\n'));
const t = performance.now();
const diff = await diffWorkCopy({ dir, tree: copy }, manifest);
console.log(`  compared in ${Math.round(performance.now() - t)} ms: ${diff.changed.length} changed or new, ${diff.deleted.length} deleted, ${diff.irregular.length} not read, ${diff.oversized.length} too large`);
const all = [...diff.changed.map((c) => `${manifest[c.path] ? 'changed' : 'new'} ${c.path}`), ...diff.deleted.map((p) => `deleted ${p}`), ...diff.irregular.map((i) => `irregular ${i.path}: ${i.detail}`)];
console.log(all.slice(0, 25).map((l) => `    ${l}`).join('\n'));
await wall.close();
process.exit(0);
