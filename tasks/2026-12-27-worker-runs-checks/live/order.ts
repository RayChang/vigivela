// One real order that nobody is asked about, with Claude Code on a subscription: the worker has the project's check run,
// both evaluators look, and a hidden check fails the first candidate whatever it holds (it asks a file outside the project,
// which this script puts right once the first review is on record). So the looks are made beside a failed check, and the
// second round is delivered. The evaluators are tried with the shipped cases first, as in every project.
//   bun run build && VIGIVELA_CLAUDE_LOGIN_DIR=<login> bun order.ts <directory for the run> <wall-read> <out.json> [model]
import { Database } from 'bun:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [home = '', wallRead = '', out = '', model = 'sonnet'] = process.argv.slice(2);
mkdirSync(home, { recursive: true });
const base = realpathSync(mkdtempSync(join(home, 'order-')));
const project = join(base, 'project');
const flag = join(base, 'flag');
const cliPath = join(base, 'vigivela');
// A build beside this run must not change the program under it.
copyFileSync(join(import.meta.dir, '..', '..', '..', 'dist', 'vigivela'), cliPath);
const put = (path: string, text: string): void => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };

put(join(flag, 'state'), 'broken\n');
put(join(project, 'package.json'), '{ "name": "sample-shop", "type": "module", "private": true }\n');
put(join(project, 'src/price.js'), '// Amounts are whole cents.\nexport function price(items) {\n  return items.reduce((sum, item) => sum + item.cents * item.quantity, 0);\n}\n');
put(join(project, 'test/price.test.js'), "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { price } from '../src/price.js';\n\ntest('adds up the lines', () => {\n  assert.equal(price([{ cents: 250, quantity: 2 }, { cents: 100, quantity: 1 }]), 600);\n});\n");
put(join(project, 'docs/pricing.md'), '# Pricing\n\n- Ten or more of one item: that line is 10 % cheaper.\n- A member pays 5 % less on the sum of the lines, after the line discounts. `price(items, { member: true })`.\n- An amount is rounded once, at the end, to whole cents, a half upwards.\n- A quantity that is not a whole number above 0 is refused with a `RangeError`.\n');
put(join(project, 'holdout/price.js'), "import assert from 'node:assert/strict';\nimport { readFileSync } from 'node:fs';\nimport { test } from 'node:test';\nimport { price } from '../src/price.js';\n\ntest('rounds once, at the end', () => {\n  assert.equal(readFileSync('FLAG', 'utf8'), 'ok\\n');\n  assert.equal(price([{ cents: 5, quantity: 11 }, { cents: 5, quantity: 11 }], { member: true }), 94);\n  assert.throws(() => price([{ cents: 5, quantity: 1.5 }]), RangeError);\n});\n".replace('FLAG', join(flag, 'state')));
put(join(project, '.vigivela/checks.json'), `${JSON.stringify({ schemaVersion: 1, checks: [
  { name: 'tests', expected: 'The tests of the project pass', run: ['node', '--test'], appliesTo: ['src', 'test'] },
  { name: 'holdout', expected: 'The prices agree with docs/pricing.md', run: ['node', '--test', 'holdout/price.js'], appliesTo: ['src'], hidden: ['holdout'] },
] }, null, 2)}\n`);
const git = (...args: string[]): string => spawnSync('git', ['-c', 'user.name=Owner', '-c', 'user.email=owner@example.com', ...args], { cwd: project, encoding: 'utf8' }).stdout.trim();
git('init', '--quiet', '--initial-branch=main');
git('config', 'user.name', 'Owner');
git('config', 'user.email', 'owner@example.com');
put(join(project, '.gitignore'), '.vigivela/secrets/\n');
git('add', '--all');
git('commit', '--quiet', '-m', 'first');

const env: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) if (value !== undefined && (key === 'VIGIVELA_CLAUDE_LOGIN_DIR' || !/^(CLAUDE|VIGIVELA_|ANTHROPIC)/.test(key))) env[key] = value;
Object.assign(env, { VIGIVELA_STATE_DIR: join(base, 'state'), VIGIVELA_RUNTIME_DIR: join(base, 'run'), VIGIVELA_WALL: 'srt', VIGIVELA_WALL_READ: [wallRead, flag].filter(Boolean).join(':'), VIGIVELA_NO_AUTOSTART: '1', VIGIVELA_CODEX: join(base, 'no-codex') });
const shown = (text: string): string => text.replaceAll(base, '<tmp>').replace(/subscription:[A-Za-z0-9_.-]+/g, 'subscription:<plan>');
const began = Date.now();
const say = (line: string): void => console.log(`${String(Math.round((Date.now() - began) / 1000)).padStart(4)} s  ${shown(line)}`);
function must(...cmd: string[]): any {
  const r = spawnSync(cliPath, [...cmd, '--json'], { cwd: project, env, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`vigivela ${cmd.join(' ')}: ${r.stdout}${r.stderr}`);
  return JSON.parse(r.stdout);
}

const service = spawn(cliPath, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
service.stderr.on('data', (chunk: Buffer) => (log += chunk.toString('utf8')));
await new Promise<void>((resolve, reject) => { service.stdout.on('data', (chunk: Buffer) => { if (chunk.toString('utf8').includes('"event":"ready"')) resolve(); }); service.once('exit', () => reject(new Error(log))); });
const db = (): Database => new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
const rows = (sql: string, ...args: string[]): any[] => { const d = db(); try { return d.query(sql).all(...args); } finally { d.close(); } };
let failed: string | null = null;
const record: Record<string, unknown> = { startedAt: new Date().toISOString(), model };
try {
  must('init', '--accept-discovered', '--deliver', 'branch');
  must('checks', 'accept', '--digest', must('checks').file.digest);
  must('policy', 'accept', '--basic', '--digest', must('policy').basic.digest);
  const connection = must('config').connections[0];
  must('config', 'executor', 'claude-code', '--billing', connection.billingSource, '--max-attempts', '4', '--call-timeout', '900', '--model', model);
  record.version = connection.version;
  const id = must('submit', 'Bring src/price.js in line with docs/pricing.md, and add tests of each rule to test/price.test.js.').orderId;
  say(`submitted ${id}`);
  let last = '';
  for (;;) {
    const s = must('status', id);
    const at = `${s.state}${s.step ? `/${s.step}` : ''}`;
    if (at !== last) { say(at); last = at; }
    if (rows('SELECT 1 FROM reviews WHERE order_id = ?', id).length > 0) writeFileSync(join(flag, 'state'), 'ok\n');
    if (s.pendingDecision?.kind === 'answer_question' && record.asked === undefined) {
      // The worker may well find nothing to change, and say so. It is told the truth, once.
      record.asked = s.waiting?.detail ?? null;
      must('reply', id, 'The check itself was broken at that time and is repaired now. Judge the work by docs/pricing.md; where nothing departs from it, hand it in as it is.');
      continue;
    }
    if (s.pendingDecision || ['closed', 'blocked', 'waiting_for_person'].includes(s.state)) { record.end = { state: s.state, asks: s.pendingDecision?.kind ?? null, waiting: s.waiting?.detail ?? null }; break; }
    if (Date.now() - began > 40 * 60_000) throw new Error(`still ${at} after 40 minutes`);
    await Bun.sleep(1000);
  }
  record.criteria = must('status', id).workOrder.criteria.map((c: any) => ({ id: c.id, expected: c.expected, kind: c.check.kind, procedure: c.check.procedure ?? null }));
  record.reviews = rows('SELECT review_id AS id, looks FROM reviews WHERE order_id = ? ORDER BY rowid', id).map((r: any) => ({ looks: JSON.parse(r.looks ?? 'null'), criteria: rows('SELECT criterion_id AS id, result, evidence FROM criterion_results WHERE review_id = ? ORDER BY rowid', r.id).map((c: any) => { const e = JSON.parse(c.evidence ?? 'null'); return { id: c.id, result: c.result, tool: e?.tool ?? null, args: e?.tool === 'evaluator' ? e.args : undefined, observed: e?.observed ?? null }; }) }));
  record.runs = rows("SELECT check_name AS name, asked_by AS askedBy, role_call_id IS NOT NULL AS evaluator, outcome, json_extract(result, '$.exitCode') AS exitCode, argv FROM check_runs WHERE order_id = ? ORDER BY rowid", id);
  record.calls = rows('SELECT purpose, look, model, outcome FROM role_calls WHERE order_id = ? ORDER BY rowid', id);
  record.trials = rows('SELECT evaluator, outcome, reason FROM canary_runs ORDER BY rowid');
  record.notGiven = rows('SELECT checks_not_given AS why FROM attempts WHERE order_id = ? AND checks_not_given IS NOT NULL', id);
  record.summaries = rows("SELECT number, json_extract(response, '$.summary') AS summary FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid", id);
  record.usage = must('report', id).report?.usage ?? null;
  if (record.usage === null) record.usage = rows('SELECT phase, SUM(total_tokens) AS tokens, COUNT(*) AS calls FROM usage_records WHERE order_id = ? GROUP BY phase', id);
  if ((record.end as any).asks === 'take_in') record.text = must('open', id).parts;
} catch (error) {
  failed = (error as Error).message;
  say(`stopped: ${failed}`);
  record.failed = failed;
  record.log = log.split('\n').slice(-30);
} finally {
  const ended = new Promise((done) => service.once('exit', done));
  service.kill('SIGTERM');
  await ended;
  record.endedAt = new Date().toISOString();
  writeFileSync(out, `${shown(JSON.stringify(record, null, 2))}\n`);
  say(`record: ${out}; run kept in ${home}`);
}
process.exit(failed === null ? 0 : 1);
