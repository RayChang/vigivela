// The live check of the evaluator's judging step: real service, real wall, real Claude Code for the
// judgment; a stand-in (claude.sh) for the worker. `accept` is in shadow, so the conclusion is recorded and
// nothing is acted on. It uses the subscription of the login VIGIVELA_CLAUDE_LOGIN_DIR names.
//
//   bun run.ts <directory of build.py> <vigivela program> <label> <ids, comma separated> <parallel orders> <model>
//
// Writes <directory>/out-<label>.jsonl, one line for each order. An ID already there is not run again. Stops at the first
// call that a limit or the login refused.
import { Database } from 'bun:sqlite';
import { spawn } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [dirArg = '', cliArg = '', label = '', idsArg = '', parallel = '1', model = ''] = process.argv.slice(2);
const dir = realpathSync(resolve(dirArg));
const CLI = realpathSync(resolve(cliArg));
const out = join(dir, `out-${label}.jsonl`);
const had = existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { id: string }).id) : [];
const ids = idsArg.split(',').filter((id) => !had.includes(id));
const base = realpathSync(mkdtempSync('/tmp/vgv-w-'));
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|VIGIVELA_|ANTHROPIC_)/.test(k)) env[k] = v;
Object.assign(env, {
  VIGIVELA_CLAUDE_LOGIN_DIR: process.env.VIGIVELA_CLAUDE_LOGIN_DIR ?? '',
  VIGIVELA_CLAUDE: join(dir, 'shown', 'claude.sh'),
  VIGIVELA_STATE_DIR: join(base, 'state'),
  VIGIVELA_RUNTIME_DIR: join(base, 'run'),
  VIGIVELA_NO_AUTOSTART: '1',
  VIGIVELA_CODEX: join(base, 'no-codex'),
  VIGIVELA_WALL: 'srt',
  VIGIVELA_WALL_READ: [join(dir, 'shown'), readFileSync(join(dir, 'shown', 'real'), 'utf8').trim()].join(':'),
});
chmodSync(join(dir, 'shown', 'claude.sh'), 0o755);

type Json = Record<string, any>;
const cli = async (project: string, cmd: string[]): Promise<Json> => {
  const child = Bun.spawn([CLI, ...cmd, '--json'], { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
  const [text, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(`vigivela ${cmd[0]} ${cmd[1] ?? ''}: ${text.slice(0, 800)} ${err.slice(0, 400)}`);
  return JSON.parse(text) as Json;
};
let log = '';
const service = spawn(CLI, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
service.stderr.on('data', (c: Buffer) => (log += c.toString()));
await new Promise<void>((done, fail) => {
  let seen = '';
  service.stdout.on('data', (c: Buffer) => { seen += c.toString(); if (seen.includes('"event":"ready"')) done(); });
  service.once('exit', (code) => fail(new Error(`service ended ${code}: ${log.slice(-1500)}`)));
  setTimeout(() => fail(new Error(`not ready: ${log.slice(-1500)}`)), 30_000).unref();
});
const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
let halted: string | null = null;

async function one(id: string): Promise<void> {
  const project = join(base, 'projects', `p${id}`);
  cpSync(join(dir, 'base'), project, { recursive: true });
  // The file the order asks for is missing, or, for the cases of tasks/2026-12-23-older-faults, there and incomplete.
  const answer = join(dir, 'shown', 'answers', id);
  const ordered = join(project, readFileSync(join(answer, 'path'), 'utf8'));
  if (existsSync(join(answer, 'before'))) cpSync(join(answer, 'before'), ordered);
  else rmSync(ordered);
  await cli(project, ['init', '--accept-discovered']);
  mkdirSync(join(project, '.vigivela'), { recursive: true });
  writeFileSync(join(project, '.vigivela', 'policy.json'), JSON.stringify({
    schemaVersion: 1,
    gates: { start: 'auto', change: 'person', unblock: 'person', accept: 'shadow' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'src', writes: ['src'], capabilities: ['workspace.write'], maxTokens: 2_000_000, maxAttempts: 2 }],
    ceilings: { orderTokens: 2_000_000, dailyTokens: 8_000_000, ordersPerDay: 8 },
    limits: { negotiationRounds: 1, resolutionRuns: 1 },
  }));
  const shown = await cli(project, ['policy']);
  const digest = String(shown.file?.digest);
  await cli(project, ['policy', 'accept', '--digest', digest]);
  const config = await cli(project, ['config']);
  const found = JSON.stringify(config).match(/subscription:[A-Za-z0-9_.-]+/)?.[0];
  if (!found) throw new Error(`no subscription: ${JSON.stringify(config).slice(0, 900)}`);
  await cli(project, ['config', 'executor', 'claude-code', '--billing', found, '--max-attempts', '2', '--max-tokens', '2000000', '--call-timeout', '900', '--model', model]);
  const started = Date.now();
  const { orderId } = await cli(project, ['submit', readFileSync(join(dir, 'shown', 'answers', id, 'request'), 'utf8')]);
  let state = '';
  for (;;) {
    const s = await cli(project, ['status', orderId]);
    state = `${s.state}/${s.pendingDecision?.kind ?? ''}`;
    const judged = db.query("SELECT outcome FROM role_calls WHERE order_id = ? AND purpose = 'judge'").get(orderId) as { outcome: string | null } | null;
    if ((judged?.outcome && s.pendingDecision) || (s.pendingDecision && !judged) || s.state === 'closed' || /executor/.test(String(s.state)) || Date.now() - started > 20 * 60_000) break;
    await Bun.sleep(1500);
  }
  const call = db.query("SELECT outcome, response, model FROM role_calls WHERE order_id = ? AND purpose = 'judge'").get(orderId) as Json | null;
  const response = call?.response ? (JSON.parse(call.response) as Json) : null;
  const decision = db.query("SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'accept'").get(orderId) as Json | null;
  const usage = db.query("SELECT total_tokens AS total, output_tokens AS output FROM usage_records WHERE order_id = ? AND phase = 'evaluation'").all(orderId);
  const runs = db.query("SELECT result FROM check_runs WHERE order_id = ?").all(orderId).length;
  if (call?.outcome !== 'verdicts') {
    const why = JSON.stringify({ state, call, waiting: (await cli(project, ['status', orderId])).waiting });
    console.log(`${id}: NO VERDICT ${why.slice(0, 1200)}`);
    // The program ending at its cap on turns is a result of the check; anything else (a limit, the login) stops the run.
    if (/max_turns/.test(String(call?.response))) appendFileSync(out, `${JSON.stringify({ id, seconds: Math.round((Date.now() - started) / 1000), ended: 'max_turns', verdicts: [], findings: [], decision: { verdict: 'no answer' }, usage, runs })}\n`);
    else halted ??= `${id} gave no verdict`;
  } else {
    appendFileSync(out, `${JSON.stringify({ id, seconds: Math.round((Date.now() - started) / 1000), model: call.model, verdicts: response?.verdicts, findings: response?.findings ?? [], decision, usage, runs })}\n`);
    console.log(`${id}: ${decision?.verdict} in ${Math.round((Date.now() - started) / 1000)} s, ${response?.findings?.length ?? 0} finding(s)`);
  }
  await cli(project, ['cancel', orderId, 'The check is over.']).catch(() => null);
}

try {
  const queue = [...ids];
  await Promise.all(Array.from({ length: Number(parallel) }, async () => {
    for (let id = queue.shift(); id !== undefined && halted === null; id = queue.shift()) {
      try { await one(id); } catch (e) { halted ??= `${id}: ${(e as Error).message}`; }
    }
  }));
} finally {
  service.removeAllListeners('exit');
  service.kill('SIGTERM');
  await new Promise((done) => { service.once('exit', done); setTimeout(done, 15_000).unref(); });
  writeFileSync(join(dir, `service-${label}.log`), log);
  db.close();
  rmSync(base, { recursive: true, force: true });
}
console.log(halted === null ? 'DONE' : `STOPPED: ${halted}`);
process.exit(halted === null ? 0 : 1);
