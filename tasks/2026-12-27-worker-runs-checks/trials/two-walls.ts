// Two walls over one work copy: a stand-in for the agent (no model) works behind the first and stays, while a check runs behind
// a second one, read-only, with the version control metadata of the order's worktree in reach of the check alone. No rule of
// the wall is changed, and no login is used.
//   VGV_SRC=<checkout of Vigivela with its packages> bun two-walls.ts
import { execFileSync, spawn } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const { detectWall } = (await import(join(resolve(process.env.VGV_SRC ?? join(import.meta.dir, '../../..')), 'src/engine/wall.ts'))) as typeof import('../../../src/engine/wall.ts');
const home = join(homedir(), '.cache', 'vigivela-tests', '2026-12-27');
mkdirSync(home, { recursive: true });
const base = realpathSync(mkdtempSync(join(home, 'walls-')));
const [main, tree, copy] = ['main', 'tree', 'copy'].map((d) => join(base, d)) as [string, string, string];
for (const d of [main, copy, join(base, 'helpers')]) mkdirSync(d);
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], { cwd, encoding: 'utf8' }).trim();
git(main, 'init', '-q');
writeFileSync(join(main, 'a.txt'), 'one\n');
git(main, 'add', '.');
git(main, 'commit', '-qm', 'x');
git(main, 'worktree', 'add', '-q', tree, '-b', 'order');
const gitDir = git(tree, 'rev-parse', '--path-format=absolute', '--git-common-dir');
copyFileSync(join(tree, 'a.txt'), join(copy, 'a.txt'));
copyFileSync(join(tree, '.git'), join(copy, '.git'));

const wall = await detectWall({ mode: undefined, read: process.env.VGV_READ, hidden: [], path: process.env.PATH, helperDir: join(base, 'helpers'), log: (line) => console.error(`[log] ${line}`) });
if (wall.containment.mode !== 'srt') throw new Error(`no wall: ${wall.containment.detail}`);
const start = async (script: string, writable: boolean, read: string[]) => {
  const at = performance.now();
  const walled = await wall.wrap(['/bin/sh', '-c', script], { root: copy, source: copy, writable }, process.env, { hosts: [], read });
  const child = spawn(walled.argv[0] ?? '', walled.argv.slice(1), { cwd: walled.cwd, env: walled.env, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  let output = '';
  for (const s of [child.stdout, child.stderr]) s.on('data', (c: Buffer) => (output += c.toString()));
  const ended = new Promise<string>((done) => child.once('close', (code, signal) => { walled.release(); done(`${code ?? signal} after ${Math.round(performance.now() - at)} ms\n${output}`); }));
  return { ended, seen: () => output };
};
const agent = await start(
  `echo two > a.txt; echo new > b.txt; ls "${gitDir}" >/dev/null 2>&1 && echo "agent: METADATA IN REACH" || echo "agent: metadata not in reach"; echo ready; i=0; while [ ! -f stop ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done; echo "agent: still alive when told to stop, a.txt says $(cat a.txt)"`,
  true, []);
for (let i = 0; i < 100 && !agent.seen().includes('ready'); i++) await Bun.sleep(100);
const check = `echo "sees: $(cat a.txt) $(cat b.txt)"; (echo x > a.txt) 2>/dev/null && echo "COULD WRITE" || echo "read-only"; echo "ls-files: $(git ls-files 2>&1 | head -2 | tr '\\n' ' ')"; echo "status: $(git status --short 2>&1 | head -4 | tr '\\n' ';')"; (echo x > "${gitDir}/x") 2>/dev/null && echo "METADATA WRITABLE" || echo "metadata read-only"; curl -sS -m 3 https://example.com >/dev/null 2>&1 && echo "NETWORK OPEN" || echo "no network"`;
for (const n of [1, 2]) console.log(`check ${n}: ${await (await start(check, false, [gitDir])).ended}`);
console.log(`a check without the metadata: ${await (await start('git ls-files 2>&1 | head -1', false, [])).ended}`);
writeFileSync(join(copy, 'stop'), '');
console.log(`agent: ${await agent.ended}`);
console.log(`the order's own worktree: "${git(tree, 'status', '--short')}" (empty: untouched); its back pointer: ${readFileSync(join(gitDir, 'worktrees', 'tree', 'gitdir'), 'utf8').trim() === join(tree, '.git') ? 'as it was' : 'CHANGED'}`);
await wall.close();
rmSync(base, { recursive: true, force: true });
process.exit(0);
