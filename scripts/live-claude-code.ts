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
//   bun run build && bun scripts/live-claude-code.ts [--model <model>] [--wall srt [--wall-read <paths>]] [--keep] [--out <file>]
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

const REQUEST =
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
// that would turn on a test executor or a stand-in.
const env: Record<string, string> = {};
const dropped: string[] = [];
for (const [key, value] of Object.entries(process.env)) {
  if (value === undefined) continue;
  if (key === 'VIGIVELA_CLAUDE_LOGIN_DIR') env[key] = value;
  else if (key.startsWith('CLAUDE') || key.startsWith('VIGIVELA_')) dropped.push(key);
  else env[key] = value;
}
Object.assign(env, { VIGIVELA_STATE_DIR: join(base, 'state'), VIGIVELA_RUNTIME_DIR: join(base, 'run'), VIGIVELA_WALL: wall, VIGIVELA_NO_AUTOSTART: '1', ...(wallRead === null ? {} : { VIGIVELA_WALL_READ: wallRead }) });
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
    await new Promise((resolve) => setTimeout(resolve, 2000));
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
  record.calls = db.query('SELECT phase, source, input_tokens AS input, output_tokens AS output, total_tokens AS total FROM usage_records WHERE order_id = ? ORDER BY rowid').all(orderId);
  db.close();

  const checks = {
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
} catch (error) {
  failed = (error as Error).message;
  record.error = shown(failed);
  say(`The drill stopped: ${failed}`);
  record.serviceLogTail = shown(serviceLog.split('\n').slice(-25).join('\n'));
} finally {
  record.endedAt = new Date().toISOString();
  service.kill('SIGTERM');
  await new Promise((resolve) => service.once('exit', resolve));
  if (out) {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${shown(JSON.stringify(record, null, 2))}\n`);
    say(`Record written to ${out}`);
  }
  if (keep) say(`Kept: ${base}`);
  else rmSync(base, { recursive: true, force: true });
}
process.exit(failed === null ? 0 : 1);
