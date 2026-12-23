// The live check of slice 3: orders that reach their branch with nobody asked. Real service, real wall, real Claude Code for every
// part; only the first delivery of the tickets under shown/planted/ is played (shown/claude.sh). It uses the subscription of the
// login VIGIVELA_CLAUDE_LOGIN_DIR names, one order after the other.
//
//   bun run.ts <vigivela program> <working directory, kept> <model> <ticket,ticket,...>
//
// Writes <working directory>/result.jsonl, one line for each order and one for each trial. Stops at the first order that does
// not end on its branch or with a person.
import { Database } from 'bun:sqlite';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [cliArg = '', baseArg = '', model = '', tickets = ''] = process.argv.slice(2);
const here = realpathSync(import.meta.dir);
const CLI = realpathSync(resolve(cliArg));
mkdirSync(resolve(baseArg), { recursive: true });
const base = realpathSync(resolve(baseArg));
const project = join(base, 'project');
const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|VIGIVELA_|ANTHROPIC_)/.test(k)) env[k] = v;
Object.assign(env, {
  VIGIVELA_CLAUDE_LOGIN_DIR: process.env.VIGIVELA_CLAUDE_LOGIN_DIR ?? '',
  VIGIVELA_CLAUDE: join(here, 'shown', 'claude.sh'),
  VIGIVELA_STATE_DIR: join(base, 'state'),
  VIGIVELA_RUNTIME_DIR: join(base, 'run'),
  VIGIVELA_NO_AUTOSTART: '1',
  VIGIVELA_CODEX: join(base, 'no-codex'),
  VIGIVELA_WALL: 'srt',
  VIGIVELA_WALL_READ: [join(here, 'shown'), readFileSync(join(here, 'shown', 'real'), 'utf8').trim()].join(':'),
});
chmodSync(join(here, 'shown', 'claude.sh'), 0o755);

type Json = Record<string, any>;
const cli = async (...cmd: string[]): Promise<Json> => {
  const child = Bun.spawn([CLI, ...cmd, '--json'], { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
  const [text, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(`vigivela ${cmd[0]} ${cmd[1] ?? ''}: ${text.slice(0, 800)} ${err.slice(0, 400)}`);
  return JSON.parse(text) as Json;
};
const git = (...args: string[]): string => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim();
const say = (text: string): void => console.log(`${new Date().toTimeString().slice(0, 8)} ${text}`);

let log = '';
const fresh = !existsSync(project);
if (fresh) cpSync(join(here, 'project'), project, { recursive: true });
const service = spawn(CLI, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
service.stderr.on('data', (c: Buffer) => (log += c.toString()));
await new Promise<void>((done, fail) => {
  let seen = '';
  service.stdout.on('data', (c: Buffer) => { seen += c.toString(); if (seen.includes('"event":"ready"')) done(); });
  service.once('exit', (code) => fail(new Error(`service ended ${code}: ${log.slice(-1500)}`)));
  setTimeout(() => fail(new Error(`not ready: ${log.slice(-1500)}`)), 30_000).unref();
});
const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
const all = (sql: string, ...args: string[]): Json[] => db.query(sql).all(...args) as Json[];

async function prepare(): Promise<void> {
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Owner');
  git('config', 'user.email', 'owner@example.com');
  git('add', '-A');
  git('commit', '-q', '-m', 'first');
  await cli('init', '--accept-discovered', '--deliver', 'branch');
  writeFileSync(join(project, '.vigivela', 'policy.json'), JSON.stringify({
    schemaVersion: 1,
    deliversByItself: true,
    gates: { start: 'auto', change: 'auto', accept: 'auto' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxAttempts: 4 }],
    ceilings: { ordersPerDay: 20 },
    limits: { negotiationRounds: 2 },
  }));
  await cli('policy', 'accept', '--digest', String((await cli('policy')).file?.digest));
  const found = JSON.stringify(await cli('config')).match(/subscription:[A-Za-z0-9_.-]+/)?.[0];
  if (!found) throw new Error('no subscription was found');
  await cli('config', 'executor', 'claude-code', '--billing', found, '--model', model);
}

async function one(ticket: string): Promise<boolean> {
  const started = Date.now();
  const { orderId } = await cli('submit', readFileSync(join(here, 'orders', `${ticket}.txt`), 'utf8'));
  say(`ticket ${ticket}: ${orderId}`);
  let last = '';
  let s: Json = {};
  for (;;) {
    s = await cli('status', orderId);
    const at = `${s.state} ${s.pendingDecision?.kind ?? ''}`;
    if (at !== last) say(`  ${(last = at)}`);
    if (s.pendingDecision || s.state === 'closed' || Date.now() - started > 25 * 60_000) break;
    await Bun.sleep(1500);
  }
  appendFileSync(join(base, 'result.jsonl'), `${JSON.stringify({
    ticket,
    orderId,
    seconds: Math.round((Date.now() - started) / 1000),
    ended: last,
    waiting: s.waiting ?? null,
    events: all('SELECT kind, actor FROM order_events WHERE order_id = ? ORDER BY rowid', orderId),
    decisions: all('SELECT gate, verdict, reason FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId),
    calls: all('SELECT * FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId),
    checks: all('SELECT result FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId),
    usage: all('SELECT phase, total_tokens AS total, output_tokens AS output FROM usage_records WHERE order_id = ?', orderId),
  })}\n`);
  say(`  ${s.waiting?.detail ?? ''}`);
  return s.pendingDecision?.kind === 'take_in';
}

try {
  if (fresh) await prepare();
  for (const ticket of tickets.split(',')) if (!(await one(ticket))) { say('STOPPED'); break; }
} catch (e) {
  say(`STOPPED: ${(e as Error).message}`);
} finally {
  service.removeAllListeners('exit');
  service.kill('SIGTERM');
  await new Promise((done) => { service.once('exit', done); setTimeout(done, 15_000).unref(); });
  appendFileSync(join(base, 'service.log'), log);
  db.close();
}
say('END');
