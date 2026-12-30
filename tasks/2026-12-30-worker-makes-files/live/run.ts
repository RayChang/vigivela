// The live check of the evaluator with a browser: real service, real wall, real Claude Code as the evaluator (at the draft and
// at the judgment); claude.sh plays the worker from files. `accept` is in shadow: the conclusion is recorded and not acted on.
//   bun run.ts <cases of build.py> <vigivela program> <model> <id> [real: site, request]
// One order. Its service, state and project are in <cases>/runs/<id>/ and stay there. Writes <cases>/runs/<id>/result.json.
import { Database } from 'bun:sqlite';
import { spawn } from 'node:child_process';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const [casesArg = '', cliArg = '', model = '', id = '', realSite, realRequest] = process.argv.slice(2);
const cases = realpathSync(resolve(casesArg));
const CLI = realpathSync(resolve(cliArg));
const base = join(cases, 'runs', id);
if (existsSync(base)) throw new Error(`${base} is there already: an order is not run twice`);
const shown = join(base, 'shown');
mkdirSync(shown, { recursive: true });
const real = realpathSync(join(homedir(), '.local/bin/claude'));
const answers = join(cases, 'shown', 'answers', id);
copyFileSync(join(import.meta.dir, 'claude.sh'), join(shown, 'claude.sh'));
chmodSync(join(shown, 'claude.sh'), 0o755);
writeFileSync(join(shown, 'real'), real);
if (!realSite) for (const f of ['file', 'intake.json', 'execute.json']) copyFileSync(join(answers, f), join(shown, f));
const site = realSite ?? readFileSync(join(answers, 'site'), 'utf8');
const request = realRequest ?? readFileSync(join(answers, 'request'), 'utf8');
const project = join(base, site);
cpSync(join(cases, 'base', site), project, { recursive: true });
Bun.spawnSync(['git', 'init', '-q', '-b', 'main'], { cwd: project });
Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'add', '-A'], { cwd: project });
Bun.spawnSync(['git', '-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-qm', 'the project'], { cwd: project });

const env: Record<string, string> = {};
for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !/^(CLAUDE|VIGIVELA_|ANTHROPIC_|HERDR|AI_AGENT)/.test(k)) env[k] = v;
Object.assign(env, {
  PATH: '/usr/bin:/bin:/home/linuxbrew/.linuxbrew/bin',
  VIGIVELA_CLAUDE_LOGIN_DIR: join(homedir(), '.local/state/vigivela-claude/login'),
  VIGIVELA_CLAUDE: join(shown, 'claude.sh'),
  VIGIVELA_STATE_DIR: join(base, 'state'),
  VIGIVELA_RUNTIME_DIR: join(base, 'run'),
  VIGIVELA_NO_AUTOSTART: '1',
  VIGIVELA_DASHBOARD: 'off',
  VIGIVELA_CODEX: join(base, 'no-codex'),
  VIGIVELA_WALL: 'srt',
  VIGIVELA_WALL_READ: [shown, real, '/home/linuxbrew/.linuxbrew'].join(':'),
});
type Json = Record<string, any>;
const cli = async (cmd: string[], json = true): Promise<Json> => {
  const child = Bun.spawn([CLI, ...cmd, ...(json ? ['--json'] : [])], { cwd: project, env, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [text, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(`vigivela ${cmd.slice(0, 2).join(' ')}: ${text.slice(0, 1500)} ${err.slice(0, 600)}`);
  return json ? (JSON.parse(text) as Json) : { text };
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
const started = Date.now();
const result: Json = { id, site, kind: realSite ? 'real worker' : 'played worker', model };
try {
  await cli(['init', '--accept-discovered', '--page', 'node server.mjs'], false);
  mkdirSync(join(project, '.vigivela'), { recursive: true });
  writeFileSync(join(project, '.vigivela', 'policy.json'), JSON.stringify({
    schemaVersion: 1,
    gates: { start: 'auto', change: 'person', unblock: 'person', accept: realSite ? 'auto' : 'shadow' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'any', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 3_000_000, maxAttempts: 2 }],
    ceilings: { orderTokens: 3_000_000, dailyTokens: 6_000_000, ordersPerDay: 2 },
    limits: { negotiationRounds: realSite ? 2 : 1, resolutionRuns: 1 },
  }));
  await cli(['policy', 'accept', '--digest', String((await cli(['policy'])).file?.digest)]);
  const config = JSON.stringify(await cli(['config']));
  const billing = config.match(/subscription:[A-Za-z0-9_.-]+/)?.[0];
  if (!billing) throw new Error(`no subscription: ${config.slice(0, 1200)}`);
  await cli(['config', 'executor', 'claude-code', '--billing', billing, '--max-attempts', '2', '--max-tokens', '3000000', '--call-timeout', '900', '--model', model]);
  result.doctor = (await cli(['doctor'], false).catch((e: Error) => ({ text: e.message }))).text.split('\n').filter((l: string) => /browser|wall|problem/.test(l));
  const { orderId } = await cli(['submit', request]);
  result.orderId = orderId;
  const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
  let s: Json = {};
  for (;;) {
    s = await cli(['status', orderId]);
    // The draft of a real worker may wait for the owner's yes: given here, and noted.
    if (realSite && s.pendingDecision?.kind === 'approve_revision') { result.approved = s.waiting; await cli(['approve', orderId, '--at', String(s.stateVersion)]); continue; }
    if (s.state === 'closed' || s.pendingDecision || s.pendingQuestion || Date.now() - started > 25 * 60_000) break;
    await Bun.sleep(1500);
  }
  const all = (q: string): Json[] => db.query(q).all() as Json[];
  Object.assign(result, {
    state: s.state, waiting: s.waiting, outcome: s.outcome, pending: s.pendingDecision?.kind ?? null, question: s.pendingQuestion ?? null,
    criteria: s.workOrder?.criteria, review: s.latestReview?.criteria?.map((c: Json) => ({ id: c.criterionId, result: c.result, observed: c.evidence?.observed })),
    calls: all('SELECT purpose, outcome, response, model FROM role_calls').map((c) => ({ ...c, response: c.response ? JSON.parse(c.response) : null })),
    decisions: all('SELECT gate, verdict, reason FROM system_decisions'),
    runs: all('SELECT * FROM check_runs'),
    usage: all('SELECT phase, total_tokens AS total, output_tokens AS output FROM usage_records'),
  });
  db.close();
  result.steps = result.runs.filter((x: Json) => x.check_name === 'browser').map((x: Json) => x.output_tail ?? JSON.parse(x.result ?? '{}').outputTail);
} catch (e) {
  result.error = (e as Error).message;
} finally {
  result.seconds = Math.round((Date.now() - started) / 1000);
  service.removeAllListeners('exit');
  service.kill('SIGTERM');
  await new Promise((done) => { service.once('exit', done); setTimeout(done, 15_000).unref(); });
  writeFileSync(join(base, 'service.log'), log);
  writeFileSync(join(base, 'result.json'), JSON.stringify(result, null, 1));
}
console.log(JSON.stringify({ id, error: result.error?.slice(0, 1500), state: result.state, pending: result.pending, waiting: result.waiting, seconds: result.seconds, decisions: result.decisions?.map((d: Json) => `${d.gate}: ${d.verdict}`), verdicts: result.calls?.filter((c: Json) => c.purpose === 'judge').map((c: Json) => c.response?.verdicts ?? c.outcome) }, null, 1));
process.exit(result.error ? 1 : 0);
