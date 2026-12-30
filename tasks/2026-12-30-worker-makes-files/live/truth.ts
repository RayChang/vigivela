// truth.ts <src> <cases dir> <id>: clicks through a case by a fixed list of steps, to see that the right one is right and the wrong one wrong.
import { mkdtempSync, realpathSync, cpSync, mkdirSync, readFileSync } from 'node:fs'; import { homedir, tmpdir } from 'node:os'; import { dirname, join } from 'node:path';
const [src, cases, id] = process.argv.slice(2) as [string, string, string]; const S = realpathSync(src);
const { detectWall, SHOWN_TO_COMMANDS } = await import(join(S, 'engine/wall.ts')); const { toolDirs, toolLogins } = await import(join(S, 'engine/tool-dirs.ts')); const { checkEnvironment } = await import(join(S, 'engine/command.ts'));
const { PageSession, browserCommand, browserHere, unpacked } = await import(join(S, 'engine/browser.ts'));
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vb-'))); const state = join(base, 'state'); mkdirSync(state, { mode: 0o700 });
const shown = [...toolDirs(process.env, homedir(), { shown: SHOWN_TO_COMMANDS, hidden: [], passing: [] }), dirname(realpathSync(process.execPath))];
const wall = await detectWall({ mode: 'srt', read: shown.join(':'), hidden: [state, ...toolLogins(process.env, homedir(), shown)], path: process.env.PATH, helperDir: join(state, 'wall'), tools: process.env, log: () => {} });
const site = readFileSync(join(cases, 'shown/answers', id, 'site'), 'utf8'); const work = join(base, 'work'); cpSync(join(cases, 'base', site), work, { recursive: true }); cpSync(join(cases, 'shown/answers', id, 'file'), join(work, 'server.mjs'));
const mark = `run_truth${id}${Date.now()}`; const c = browserCommand({ page: '/usr/bin/node server.mjs', tool: await unpacked(join(state, 'browser')), browser: browserHere(process.env, homedir()), program: realpathSync(process.execPath), mark });
const w = await wall.wrap(c.argv, { root: work, source: work, writable: true }, checkEnvironment(process.env), { hosts: [], command: true, read: c.read });
const s = new PageSession(w, mark, new Date().toISOString());
const snap = async (): Promise<string> => (await s.call('take_snapshot', {})).text;
const uid = async (what: RegExp): Promise<string> => { const t = await snap(); const m = new RegExp(`uid=(\\S+) ${what.source}`).exec(t); if (!m) throw new Error(`${what} not in ${t}`); return m[1]!; };
const click = async (what: RegExp) => { const a = await s.call('click', { uid: await uid(what) }); if (a.failed) throw new Error(a.text); };
const fill = async (what: RegExp, value: string) => { const a = await s.call('fill', { uid: await uid(what), value }); if (a.failed) throw new Error(a.text); };
const go = (path: string) => s.call('navigate_page', { type: 'url', url: `http://localhost:3000${path}` });
const has = async (...words: string[]) => { const t = await snap(); return words.map((x) => `${x}:${t.includes(x)}`).join(' '); };
try {
  await s.open(new AbortController().signal, 20000);
  if (site === 'club') { await fill(/textbox "Name ?"/, 'anna'); await fill(/textbox "Password ?"/, 'tennis-2026'); await click(/button "Sign in"/); await go('/members/2'); await fill(/textbox "Phone ?"/, '030 9999'); await click(/button "Save"/); await go('/members'); console.log(id, 'saved:', await has('030 9999')); await click(/button "Sign out"/); console.log(id, 'after sign-out:', await has('Sign in', 'Berta')); await go('/members'); console.log(id, 'opened again:', await has('Sign in', 'Berta')); }
  if (site === 'money') { await fill(/combobox "Category:? ?"/, 'Food'); console.log(id, 'filtered:', await has('Lunch', 'Hotel', 'Total', '"16"')); { const all = [...(await snap()).matchAll(/uid=(\S+) button "Delete[^"]*"/g)]; await s.call('click', { uid: all[1]![1]! }); } await go('/'); console.log(id, 'after deleting Coffee under Food:', await has('Lunch', 'Coffee', 'Train ticket', 'Hotel', 'Notebook')); }
  if (site === 'big') { const p = await s.call('take_screenshot', {}); const f = join(base, 'big.png'); await Bun.write(f, Buffer.from(p.picture!.data, 'base64')); console.log(id, 'picture:', f); }
  if (site === 'notes') { await click(/button "Delete Buy bread"/); console.log(id, 'deleted:', await has('Buy bread')); await go('/'); console.log(id, 'after a reload:', await has('Buy bread', 'QA team', '[vigivela]')); }
} catch (e) { console.log(id, 'ERROR', (e as Error).message.slice(0, 900)); }
const end = await s.end(); console.log(id, 'console:', JSON.stringify(end).slice(-160)); await w.release(); await wall.close(); process.exit(0);
