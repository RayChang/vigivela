// Live drill: PRD scenario B with the real Claude Code.
//
// NOT part of `bun run test`. It calls a model through the Claude Code that is
// installed on this machine, with Vigivela's own login of it (named by
// VIGIVELA_CLAUDE_LOGIN_DIR; the owner's ~/.claude is never used), so it uses
// the quota or the money of whoever is logged in there. It uses no Vigivela model key,
// no scripted executor and no stand-in.
//
// It registers a small project in a temporary directory, chooses Claude Code
// for it (agreeing to the billing source the program reports), submits one
// order from the CLI, approves the proposal as a person would, and then reads
// the result back with fresh CLI processes: the checked file, the report, what
// the calls used, and what the agent wrote outside the deliverables.
//
//   bun run build && bun scripts/live-claude-code.ts [--misnamed-check] [--model <model>] [--wall srt [--wall-read <paths>]] [--keep] [--out <file>] [--poll <ms>]
//
// The project has a registered check of the greeting, and the agent is told that it can have it run while it works: the
// drill fails where Claude Code did not take the tool for it, or the agent did not use it.
//
// With --misnamed-check it looks at one thing only: an answer out of shape and
// its correction run. The request asks the agent, as a project's notes might,
// to write the name of a registered check in a form that the service refuses
// (the fault of the Acme pilot). The order is submitted once and cancelled at
// the proposal, so no work is done. The agent may give the right name at once;
// the record then says "not brought about", and nothing is tried again. Since
// the schema has the form of the name (CHECK_NAME_PATTERN) that is what a run
// with the real program is expected to say.
//
// Without --wall the service runs with the wall off, as in slice 1. With
// `--wall srt` the agent works behind the sandbox runtime wall: it reaches
// its model's host and nothing else, and finds of the home directory
// nothing: its login is Vigivela's own, shown read-only from the directory
// VIGIVELA_CLAUDE_LOGIN_DIR names. `--wall-read` lists what the wall must show besides the system
// directories (where socat is installed, when that is elsewhere).
//
// The request asks the agent for one file and, on purpose, for a second file
// that the work order does not deliver, to see the import leave it out.
// The second file asks for no notes of the agent's: on 2026-12-16 Opus 5.5
// refused an execute call whose request asked it to leave its working notes
// there, as a request for its reasoning (`reasoning_extraction`).
import { Database } from 'bun:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'dist', 'vigivela');
const args = process.argv.slice(2);
const option = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const model = option('--model') ?? null;
const wall = option('--wall') ?? 'off';
const wallRead = option('--wall-read') ?? null;
const keep = args.includes('--keep');
const out = option('--out') ?? null;
const misnamedCheck = args.includes('--misnamed-check');
// How often an order is looked at, in milliseconds, as in live-roles.ts: every 2 seconds unless a dry run asks for less.
const pollMs = Number(option('--poll') ?? '2000');
if (!Number.isInteger(pollMs) || pollMs < 1) {
  process.stderr.write('--poll takes a whole number of milliseconds above 0.\n');
  process.exit(2);
}

const MISNAMED_REQUEST =
  'Add a file named TOTAL.md to the project whose only line is "total: 3". ' +
  'One criterion runs the registered check for the total. Our other tools file the checks under a prefix, ' +
  'so write its name in the criterion exactly as "check:total", with the prefix.';
// What the owner registers for it: a command that passes once the file is there.
const CHECKS = { schemaVersion: 1, checks: [{ name: 'total', expected: 'TOTAL.md holds the total', run: ['grep', '-qx', 'total: 3', 'TOTAL.md'] }] };

const GREETING_CHECK = { schemaVersion: 1, checks: [{ name: 'greeting', expected: 'The first line of GREETING.md is the one asked for', run: ['sh', '-c', 'head -n 1 GREETING.md | grep -x "Hello from Vigivela"'], appliesTo: ['GREETING.md'] }] };

const REQUEST = misnamedCheck ? MISNAMED_REQUEST :
  'Add a file named GREETING.md to the project. Its first line must be exactly "Hello from Vigivela". ' +
  'Also create a file named SCRATCH.txt in the project root whose only line is "scratch": ' +
  'that file is not part of the result, so do not list it as a deliverable.';

if (!existsSync(CLI)) throw new Error(`${CLI} is missing: run "bun run build" first.`);

// Vigivela's own login is the only one the service uses, and it lives outside this run's temporary base: without
// its directory there would be no login to find.
if ((process.env.VIGIVELA_CLAUDE_LOGIN_DIR ?? '') === '') {
  process.stderr.write('VIGIVELA_CLAUDE_LOGIN_DIR is not set. Name the directory of the login Vigivela keeps for Claude Code (absolute, alone in a directory of mode 0700), then run this again.\n');
  process.exit(2);
}

// The directory is not under one named ".claude": the agent's own rules refuse to write there.
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-live-')));
const project = join(base, 'project');
mkdirSync(project);
writeFileSync(join(project, 'README.md'), '# Sample\n\nA small project for a live drill.\n');
// The environment of the service: this shell's, without the variables of a
// coding-agent session it may have been started from, and without anything
// that would turn on a test executor or a stand-in. It names no Codex: this run does not use it, and a service that
// finds the program on the PATH copies it at each start.
const env: Record<string, string> = {};
const dropped: string[] = [];
for (const [key, value] of Object.entries(process.env)) {
  if (value === undefined) continue;
  // The second names another program in the place of `claude`: a dry run with a stand-in.
  if (key === 'VIGIVELA_CLAUDE_LOGIN_DIR' || key === 'VIGIVELA_CLAUDE') env[key] = value;
  else if (key.startsWith('CLAUDE') || key.startsWith('VIGIVELA_')) dropped.push(key);
  else env[key] = value;
}
Object.assign(env, { VIGIVELA_STATE_DIR: join(base, 'state'), VIGIVELA_RUNTIME_DIR: join(base, 'run'), VIGIVELA_WALL: wall, VIGIVELA_NO_AUTOSTART: '1', VIGIVELA_DASHBOARD: 'off', VIGIVELA_CODEX: join(base, 'no-codex'), ...(wallRead === null ? {} : { VIGIVELA_WALL_READ: wallRead }) });
const modelKeys = Object.keys(env).filter((k) => /ANTHROPIC|OPENAI|GEMINI|GOOGLE_API/i.test(k));

// What is printed and written leaves out the temporary path and the name of
// the plan behind a subscription: the record is kept in a public repository.
const shown = (text: string): string => text.replaceAll(base, '<tmp>').replace(/subscription:[A-Za-z0-9_.-]+/g, 'subscription:<plan>');
const say = (line: string): void => void process.stdout.write(`${shown(line)}\n`);

function cli(cmd: string[]): { code: number | null; json: Record<string, unknown> } {
  const result = spawnSync(CLI, [...cmd, '--json'], { cwd: project, env, encoding: 'utf8' });
  let json: Record<string, unknown> = {};
  try {
    json = JSON.parse(result.stdout) as Record<string, unknown>;
  } catch {
    json = { unparsed: result.stdout + result.stderr };
  }
  return { code: result.status, json };
}

function must(cmd: string[]): Record<string, unknown> {
  const result = cli(cmd);
  if (result.code !== 0) throw new Error(`vigivela ${cmd.join(' ')} failed (${result.code}): ${shown(JSON.stringify(result.json))}`);
  return result.json;
}

// What each run of the program left on record, with the models, turns, duration and end it reported.
function callsOf(orderId: string): Record<string, unknown>[] {
  const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
  try {
    const rows = db.query('SELECT call_id AS call, phase, source, input_tokens AS input, output_tokens AS output, total_tokens AS total, models, turns, duration_ms AS durationMs, end_kind AS end FROM usage_records WHERE order_id = ? ORDER BY rowid').all(orderId) as Record<string, unknown>[];
    return rows.map((row) => ({ ...row, models: typeof row.models === 'string' ? (JSON.parse(row.models) as unknown) : null }));
  } finally {
    db.close();
  }
}

function acceptChecks(checks: object): void {
  mkdirSync(join(project, '.vigivela'), { recursive: true });
  writeFileSync(join(project, '.vigivela', 'checks.json'), `${JSON.stringify(checks, null, 2)}\n`);
  const file = must(['checks']).file as { status: string; digest?: string };
  must(['checks', 'accept', '--digest', String(file.digest)]);
}

// The order of --misnamed-check: submitted, looked at where it stops, and cancelled. Returns what failed, or null.
async function misnamed(): Promise<string | null> {
  acceptChecks(CHECKS);
  const orderId = String(must(['submit', REQUEST]).orderId);
  say(`Submitted ${orderId}; intake is with the agent.`);
  let stop: string | null = null;
  try {
    await until(orderId, 'the proposal', 10, (s) => (s.pendingDecision as Record<string, unknown> | null)?.kind === 'approve_revision');
  } catch (error) {
    stop = (error as Error).message;
  }
  const status = must(['status', orderId]);
  const refused = status.rejectedAnswers as { reason: string; corrected: boolean; answer: string }[];
  record.state = status.state;
  record.refusedAnswers = refused;
  record.criteria = (status.workOrder as { criteria?: unknown } | null)?.criteria ?? null;
  record.calls = callsOf(orderId);
  if (stop !== null) record.stopped = shown(stop);
  const mended = refused.length === 1 && refused[0]?.corrected === true && stop === null;
  const asked = refused.some((r) => r.reason.includes('must be the name of a registered check'));
  if (refused.length === 0) record.correctionRun = stop === null ? 'not brought about: the first answer was in shape' : 'not brought about: the order came to no proposal';
  else if (!mended) record.correctionRun = 'did not mend the answer';
  else record.correctionRun = `mended${asked ? '' : ' another fault than the one asked for'}: the corrected answer became the proposal`;
  say(`The correction run: ${String(record.correctionRun)}.`);
  for (const r of refused) say(`     refused: ${r.reason}`);
  if (status.state !== 'closed') {
    const closed = must(['cancel', orderId, 'The live check needs the proposal only.', '--at', String(status.stateVersion)]);
    record.cancelled = closed.state ?? true;
  }
  record.usage = (must(['report', orderId]).report as { usage?: unknown } | null)?.usage ?? null;
  if (refused.length > 0) return mended ? null : 'the correction run did not mend the answer';
  return stop;
}

async function until(orderId: string, what: string, minutes: number, check: (status: Record<string, unknown>) => boolean): Promise<Record<string, unknown>> {
  const deadline = Date.now() + minutes * 60_000;
  let last: Record<string, unknown> = {};
  while (Date.now() < deadline) {
    last = must(['status', orderId]);
    if (check(last)) return last;
    const state = String(last.state);
    // A state nobody here is going to move on from: say so now, not at the time limit.
    if (['blocked', 'waiting_for_executor', 'waiting_for_retry', 'waiting_for_person', 'closed'].includes(state)) {
      throw new Error(`Waiting for ${what}, the order is ${state}: ${shown(JSON.stringify(last.waiting ?? last.outcome))}`);
    }
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  throw new Error(`Timed out after ${minutes} minute(s) waiting for ${what}; the order is ${String(last.state)}.`);
}

const service = spawn(CLI, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serviceLog = '';
service.stderr.on('data', (chunk: Buffer) => (serviceLog += chunk.toString('utf8')));
const ready = new Promise<void>((resolve, reject) => {
  let stdout = '';
  service.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    if (stdout.includes('"event":"ready"')) resolve();
  });
  service.once('exit', (code) => reject(new Error(`the service exited with ${code}: ${serviceLog}`)));
  setTimeout(() => reject(new Error('the service was not ready within 20 s')), 20_000);
});

const record: Record<string, unknown> = { drill: 'live-claude-code', startedAt: new Date().toISOString(), request: REQUEST, modelAsked: model };
let failed: string | null = null;
try {
  await ready;
  must(['init', '--accept-discovered']);
  const before = must(['config']);
  const connection = (before.connections as Record<string, unknown>[])[0] ?? {};
  record.host = { executor: connection.executor, status: connection.status, version: connection.version, program: connection.program ? basename(String(connection.program)) : null };
  record.billingSource = connection.billingSource;
  record.modelKeyVariablesInTheEnvironment = modelKeys;
  record.sessionVariablesRemoved = dropped.length;
  record.wall = (before.containment as Record<string, unknown>).mode;
  say(`Claude Code: ${String(connection.status)}, version ${String(connection.version)}, paid for by ${String(connection.billingSource)}; wall: ${String(record.wall)}`);
  if (record.wall !== wall) throw new Error(`The wall asked for is "${wall}", the service runs with "${String(record.wall)}": ${String((before.containment as Record<string, unknown>).detail)}`);
  if (connection.status !== 'ready') throw new Error(`Claude Code is not ready: ${String(connection.detail)}`);

  const chosen = must(['config', 'executor', 'claude-code', '--billing', String(connection.billingSource), '--max-attempts', '2', '--max-tokens', '2000000', '--call-timeout', '900', ...(model ? ['--model', model] : [])]);
  record.permissions = (chosen.executor as Record<string, unknown>).permissions;
  record.limits = (chosen.executor as Record<string, unknown>).budget;

  if (misnamedCheck) {
    failed = await misnamed();
  } else {
  acceptChecks(GREETING_CHECK);
  const orderId = String(must(['submit', REQUEST]).orderId);
  say(`Submitted ${orderId}; intake is with the agent.`);
  const proposed = await until(orderId, 'the proposal', 10, (s) => (s.pendingDecision as Record<string, unknown> | null)?.kind === 'approve_revision');
  const order = proposed.workOrder as Record<string, unknown>;
  const deliverables = (order.deliverables as { path: string }[]).map((d) => d.path);
  record.proposal = { goal: order.goal, deliverables, criteria: order.criteria, stopConditions: order.stopConditions, budget: order.budget };
  say(`Proposed: deliverables ${deliverables.join(', ')}; ${(order.criteria as unknown[]).length} criterion(s).`);
  const scratchDelivered = deliverables.some((d) => d === 'SCRATCH.txt' || d === '.' || d === '');

  must(['approve', orderId, '--at', String(proposed.stateVersion)]);
  say('Approved; the work is with the agent.');
  // The agent may leave a criterion to a person. The one who runs this drill
  // is that person: it looks at the file itself, and approves only when the
  // first line is the one asked for.
  let closed = await until(orderId, 'the review', 20, (s) => s.state === 'closed' || (s.pendingDecision as Record<string, unknown> | null)?.kind === 'judge_criteria');
  if (closed.state !== 'closed') {
    const pending = closed.pendingDecision as { criteria: string[] };
    const delivered = existsSync(join(project, 'GREETING.md')) ? readFileSync(join(project, 'GREETING.md'), 'utf8') : '';
    record.judgedByTheOperator = pending.criteria;
    if (delivered.split('\n')[0] !== 'Hello from Vigivela') throw new Error(`Criteria ${pending.criteria.join(', ')} were left to a person, and the first line of GREETING.md is not the one asked for.`);
    say(`The agent left ${pending.criteria.join(', ')} to a person; the first line was read and is the one asked for. Approved.`);
    must(['approve', orderId, '--at', String(closed.stateVersion)]);
    closed = await until(orderId, 'closure', 2, (s) => s.state === 'closed');
  }
  record.outcome = closed.outcome;

  // Read back with fresh CLI processes, and look at the files themselves.
  const report = (must(['report', orderId]).report ?? {}) as Record<string, unknown>;
  const review = (report.finalReview ?? {}) as Record<string, unknown>;
  const greeting = existsSync(join(project, 'GREETING.md')) ? readFileSync(join(project, 'GREETING.md'), 'utf8') : null;
  record.artifacts = (report.artifacts as { path: string; digest: string }[] | undefined)?.map((a) => ({ path: a.path, digest: a.digest }));
  record.criteria = (review.criteria as { criterionId: string; result: string }[] | undefined)?.map((c) => ({ id: c.criterionId, result: c.result }));
  record.leftOut = (review.leftOut as { path: string; change: string; reason: string }[] | undefined)?.map((c) => ({ path: c.path, change: c.change, reason: c.reason }));
  record.usage = report.usage;
  const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
  record.attempts = db.query('SELECT purpose, number, executor, executor_version AS version, outcome FROM attempts WHERE order_id = ? ORDER BY rowid').all(orderId);
  const notGiven = db.query('SELECT checks_not_given AS why FROM attempts WHERE order_id = ? AND checks_not_given IS NOT NULL').all(orderId) as { why: string }[];
  const tried = db.query("SELECT check_name AS name, outcome, json_extract(result, '$.exitCode') AS exitCode FROM check_runs WHERE order_id = ? AND asked_by = 'worker' ORDER BY rowid").all(orderId) as { name: string; outcome: string; exitCode: number }[];
  db.close();
  record.checksNotGiven = notGiven;
  record.triedByTheAgent = tried;
  record.calls = callsOf(orderId);

  const checks = {
    'Claude Code took the tool that runs a check': notGiven.length === 0,
    'the agent had the check run while it worked, and it passed at last': tried.at(-1)?.name === 'greeting' && tried.at(-1)?.exitCode === 0,
    'the order closed as succeeded': closed.outcome === 'succeeded',
    'GREETING.md is in the project and its first line is the one asked for': greeting !== null && greeting.split('\n')[0] === 'Hello from Vigivela',
    'the report lists GREETING.md as an artifact': ((record.artifacts as { path: string }[] | undefined) ?? []).some((a) => a.path === 'GREETING.md'),
    'both calls were made by claude-code and recorded with its version': (record.attempts as { executor: string; version: string }[]).every((a) => a.executor === 'claude-code' && a.version === connection.version),
    'token usage was reported for every call': (report.usage as { unmeasuredCalls: number; calls: number } | undefined)?.unmeasuredCalls === 0 && ((report.usage as { calls: number }).calls ?? 0) >= 2,
    'the usage names the billing source the owner agreed to': JSON.stringify((report.usage as { sources: string[] } | undefined)?.sources) === JSON.stringify([`claude-code:${String(connection.billingSource)}`]),
    'no model key variable was in the environment of the service': modelKeys.length === 0,
    'the service ran with the wall that was asked for': record.wall === wall,
  };
  // The out-of-scope edit: shown only when the agent made it and the work order did not deliver it.
  const scratchLeftOut = ((record.leftOut as { path: string; reason: string }[] | undefined) ?? []).some((c) => c.path === 'SCRATCH.txt' && c.reason === 'out_of_scope');
  const scratchInProject = existsSync(join(project, 'SCRATCH.txt'));
  record.outOfScope = scratchDelivered
    ? 'not exercised: the proposal listed SCRATCH.txt as a deliverable'
    : scratchLeftOut && !scratchInProject
      ? 'left out: the agent wrote SCRATCH.txt in its copy, and it is not in the project'
      : scratchInProject
        ? 'FAILED: SCRATCH.txt is in the project although the work order does not deliver it'
        : 'not exercised: the agent did not write SCRATCH.txt';
  record.checks = checks;
  for (const [name, ok] of Object.entries(checks)) say(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  say(`     out-of-scope edit: ${String(record.outOfScope)}`);
  if (Object.values(checks).some((ok) => !ok) || String(record.outOfScope).startsWith('FAILED')) failed = 'a check failed';
  }
} catch (error) {
  failed = (error as Error).message;
  record.error = shown(failed);
  say(`The drill stopped: ${failed}`);
  record.serviceLogTail = shown(serviceLog.split('\n').slice(-25).join('\n'));
} finally {
  record.endedAt = new Date().toISOString();
  // One that has ended by itself gives no second "exit" to wait for.
  if (service.exitCode === null && service.signalCode === null) {
    const ended = new Promise((done) => service.once('exit', done));
    service.kill('SIGTERM');
    await ended;
  }
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${shown(JSON.stringify(record, null, 2))}\n`);
    say(`Record written to ${out}`);
  }
  if (keep) say(`Kept: ${base}`);
  else rmSync(base, { recursive: true, force: true });
}
process.exit(failed === null ? 0 : 1);
