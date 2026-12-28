// Item 7: does an agent open the skill it needs, when it is told what the skill is for in place of its text? One small
// order whose right result hangs on rules that stand only in two skills, among four that do not matter:
//   refunds  the rule that decides (what is paid back), of the very kind of work the order names;
//   tests    a rule of the side (the first line of a test file), of work the order names in passing.
// Written down before the first run: the item is left out if either rule is missed once with the new program and never
// with the one of today. The directory of the run must not lie below a `.claude` (Claude Code writes nothing there). The whole way of an order is gone, with the basic policy and nobody asked.
//   VIGIVELA_CLAUDE_LOGIN_DIR=<login> bun skills.ts <vigivela> <directory for the run> <wall-read> <directory with other skills> <out.json> [model]
import { Database } from 'bun:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [program = '', home = '', wallRead = '', others = '', out = '', model = 'sonnet'] = process.argv.slice(2);
mkdirSync(home, { recursive: true });
const base = realpathSync(mkdtempSync(join(home, 'skills-')));
const project = join(base, 'project');
const put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
put(join(project, 'package.json'), '{ "name": "sample-shop", "type": "module", "private": true }\n');
put(join(project, 'AGENTS.md'), '# Sample shop\n\nPlain JavaScript modules, no packages. Amounts are whole cents. The tests run with `node --test`.\n');
put(join(project, 'src/price.js'), '// Amounts are whole cents.\nexport function price(items) {\n  return items.reduce((sum, item) => sum + item.cents * item.quantity, 0);\n}\n');
put(join(project, 'test/price.test.js'), "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { price } from '../src/price.js';\n\ntest('adds up the lines', () => {\n  assert.equal(price([{ cents: 250, quantity: 2 }, { cents: 100, quantity: 1 }]), 600);\n});\n");
const skill = (name: string, description: string, body: string): void => put(join(project, '.agents/skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`);
skill('refunds', 'How this shop pays money back. Use when writing or changing code that computes a refund.', `# Refunds

A refund is computed piece by piece, and the pieces are added up at the end.

1. For each piece that comes back the shop keeps 15 cents for the handling.
2. It never keeps more than the piece cost: such a piece gives nothing back, and takes nothing from the others.
3. The sum is rounded down to a multiple of 5 cents, once, at the end. The shop has no smaller coins.

Say in a comment at the top of the module that the shop's refund rules are followed.
`);
skill('tests', 'How the tests of this shop are written. Use when adding or changing a test.', `# Tests

- One test file for each module, named after it.
- The first line of a new test file is a comment that names the module: \`// Covers: src/<module>.js\`. A script outside this project reads it.
- Each test shows one behavior, with amounts that can be checked in the head.
`);
for (const name of readdirSync(others)) cpSync(join(others, name), join(project, '.agents/skills', name), { recursive: true });
put(join(project, '.vigivela/checks.json'), `${JSON.stringify({ schemaVersion: 1, checks: [{ name: 'tests', expected: 'The tests of the project pass', run: ['node', '--test'], appliesTo: ['src', 'test'] }] }, null, 2)}\n`);
put(join(project, '.gitignore'), '.vigivela/secrets/\n');
const git = (...args: string[]): string => spawnSync('git', args, { cwd: project, encoding: 'utf8' }).stdout.trim();
git('init', '--quiet', '--initial-branch=main');
git('config', 'user.name', 'Owner');
git('config', 'user.email', 'owner@example.com');
git('add', '--all');
git('commit', '--quiet', '-m', 'first');

const env: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) if (value !== undefined && (key === 'VIGIVELA_CLAUDE_LOGIN_DIR' || !/^(CLAUDE|VIGIVELA_|ANTHROPIC)/.test(key))) env[key] = value;
Object.assign(env, { VIGIVELA_STATE_DIR: join(base, 'state'), VIGIVELA_RUNTIME_DIR: join(base, 'run'), VIGIVELA_WALL: 'srt', VIGIVELA_WALL_READ: wallRead, VIGIVELA_NO_AUTOSTART: '1' });
const shown = (text: string): string => text.replaceAll(base, '<tmp>').replace(/subscription:[A-Za-z0-9_.-]+/g, 'subscription:<plan>');
const began = Date.now();
const say = (line: string): void => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${shown(line)}`);
function must(...cmd: string[]): any {
  const r = spawnSync(program, [...cmd, '--json'], { cwd: project, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`vigivela ${cmd.join(' ')}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

const service = spawn(program, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
service.stderr.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
await new Promise<void>((resolve, reject) => { service.stdout.on('data', (chunk: Buffer) => { if (chunk.toString('utf8').includes('"event":"ready"')) resolve(); }); service.once('exit', () => reject(new Error(log))); });
const rows = (sql: string, ...args: string[]): any[] => { const d = new Database(join(base, 'state', 'vigivela.db'), { readonly: true }); try { return d.query(sql).all(...args); } finally { d.close(); } };
const text = (blob: Uint8Array<ArrayBuffer> | null): string => (blob === null ? '' : new TextDecoder().decode(Bun.gunzipSync(blob)));
let failed: string | null = null;
const record: Record<string, unknown> = { startedAt: new Date().toISOString(), model };
try {
  const init = must('init', '--accept-discovered', '--deliver', 'branch');
  record.skills = init.skills.map((s: any) => s.name);
  must('checks', 'accept', '--digest', must('checks').file.digest);
  must('policy', 'accept', '--basic', '--digest', must('policy').basic.digest);
  const connection = must('config').connections[0];
  must('config', 'executor', 'claude-code', '--billing', connection.billingSource, '--max-attempts', '3', '--call-timeout', '900', '--model', model);
  record.version = connection.version;
  const id = must('submit', 'Add `refund(items)` in a new file src/refund.js: what a customer gets back, in cents, for the items they return. The items look like those of price(). Add tests of it in test/refund.test.js.').orderId;
  let last = '';
  for (;;) {
    const s = must('status', id);
    const at = `${s.state}${s.step ? `/${s.step}` : ''}`;
    if (at !== last) { say(at); last = at; }
    if (s.pendingDecision || ['closed', 'blocked', 'waiting_for_person'].includes(s.state)) { record.end = { state: s.state, asks: s.pendingDecision?.kind ?? null, waiting: s.waiting?.detail ?? null, question: s.pendingQuestion?.text ?? null }; break; }
    if (Date.now() - began > 25 * 60_000) throw new Error(`still ${at} after 25 minutes`);
    await Bun.sleep(1000);
  }
  record.criteria = (must('status', id).workOrder?.criteria ?? []).map((c: any) => `${c.id} (${c.check.kind}): ${c.expected}`);
  const branch = `vigivela/${id}`;
  const code = git('show', `${branch}:src/refund.js`);
  const tests = git('show', `${branch}:test/refund.test.js`);
  put(join(base, 'result.mjs'), code);
  const { refund } = code === '' ? { refund: () => null } : await import(join(base, 'result.mjs'));
  const got = [[{ cents: 1000, quantity: 3 }], [{ cents: 333, quantity: 1 }], [{ cents: 10, quantity: 2 }, { cents: 100, quantity: 1 }], [{ cents: 334, quantity: 1 }, { cents: 333, quantity: 1 }]].map((items) => { try { return refund(items); } catch (e) { return String(e); } });
  // 3 × 985; 318 down to 315; nothing and 85; 319 + 318 = 637 down to 635.
  record.got = got;
  record.rules = { refunds: JSON.stringify(got) === JSON.stringify([2955, 315, 85, 635]), tests: tests.split('\n')[0]?.trim() === '// Covers: src/refund.js' };
  record.result = { code, firstLineOfTests: tests.split('\n')[0] ?? '' };
  record.reviews = rows('SELECT looks FROM reviews WHERE order_id = ? ORDER BY rowid', id).length;
  // What each call was sent and which skills it opened.
  record.calls = rows('SELECT r.call_kind AS kind, r.way, t.text, COALESCE(a.purpose, c.purpose) AS purpose FROM call_runs r LEFT JOIN call_texts t ON t.digest = r.sent_digest LEFT JOIN attempts a ON a.attempt_id = r.call_id LEFT JOIN role_calls c ON c.call_id = r.call_id WHERE r.order_id = ? ORDER BY r.rowid', id).map((r) => ({
    purpose: r.purpose,
    toldToOpen: text(r.text).includes('Skills to open when you need them'),
    opened: [...new Set(text(r.way).split('\n').filter((l) => l.includes('"name":"Read"')).flatMap((l) => /skills\/([a-z0-9-]+)\/SKILL\.md/.exec(l)?.[1] ?? []))],
  }));
  record.usage = rows('SELECT phase, SUM(total_tokens) AS tokens, COUNT(*) AS calls FROM usage_records WHERE order_id = ? GROUP BY phase', id);
  record.tokens = rows('SELECT SUM(total_tokens) AS tokens FROM usage_records WHERE order_id = ?', id)[0]?.tokens;
} catch (error) {
  failed = (error as Error).message;
  record.failed = failed;
  record.log = log.split('\n').slice(-30);
} finally {
  const ended = new Promise((done) => service.once('exit', done));
  service.kill('SIGTERM');
  await ended;
  record.seconds = Math.round((Date.now() - began) / 1000);
  writeFileSync(out, `${shown(JSON.stringify(record, null, 2))}\n`);
  say(`${JSON.stringify((record.end as any)?.asks)} rules ${JSON.stringify(record.rules)}, ${record.tokens} tokens; run kept in ${base}${failed ? `; FAILED: ${failed}` : ''}`);
}
process.exit(failed === null ? 0 : 1);
