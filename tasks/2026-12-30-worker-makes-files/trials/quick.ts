// Which files a run changed, by the times of the entries (ctime cannot be set by a program), then what git ignores of them.
import { lstatSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
const [tree = '', since = '0', repo = ''] = process.argv.slice(2);
const t = performance.now();
let n = 0; const hit: string[] = [];
const walk = (d: string, rel: string) => { for (const e of readdirSync(d)) { const p = `${d}/${e}`, r = rel ? `${rel}/${e}` : e; const s = lstatSync(p); n++; if (s.isDirectory()) walk(p, r); else if (s.ctimeMs >= Number(since)) hit.push(r); } };
walk(tree, '');
console.log(`${n} entries looked at in ${Math.round(performance.now() - t)} ms: ${hit.length} touched`);
const g = spawnSync('git', ['-C', repo, 'check-ignore', '--stdin', '--no-index'], { input: hit.join('\n') });
const ignored = new Set(g.stdout.toString().split('\n').filter(Boolean));
console.log(`git ignores ${ignored.size}; left: ${hit.filter((h) => !ignored.has(h)).slice(0, 10).join(', ')}`);
