// Live drill: PRD scenario A with the real model service.
//
// NOT part of `bun run test`. It calls a model with a key of whoever runs it,
// so it spends that person's money. It uses no coding agent, no scripted
// executor and no stand-in.
//
// The key is read by the service from the key file of the project directory
// that is named, `<project>/.vigivela/secrets/keys.env`. This script never
// opens that file. Run it once to make the place, put the key in, run it
// again:
//
//   bun run build
//   bun scripts/live-model-api.ts --project <dir>      # makes <dir> and the key file, then stops
//   $EDITOR <dir>/.vigivela/secrets/keys.env           # add the line  ANTHROPIC_API_KEY=<the key>
//   bun scripts/live-model-api.ts --project <dir> [--name <NAME>] [--model <model>] [--wall <mode>] [--wall-read <paths>] [--url <address>] [--out <file>]
//
// `--name` is the name of the line in the key file (ANTHROPIC_API_KEY when it
// is left out). `--url` makes the service call another address than the
// provider's own (a gateway); who pays then names that host. Without
// `--wall` the service has its default wall; `--wall-read` lists what the wall
// must show besides the system directories (where socat is installed, when
// that is elsewhere).
//
// The service of the drill keeps its state in a temporary directory, which is
// removed afterwards. The project directory stays, with the key file in it:
// take the key out, or remove the directory, when it is no longer needed.
//
// The drill registers the project, chooses the model API for it (agreeing
// that the key in the key file pays), submits one order from the CLI,
// approves the proposal as a person would, and reads the result back with
// fresh CLI processes: the difference file, the report and what the calls used.
import { Database } from 'bun:sqlite';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'dist', 'vigivela');
const args = process.argv.slice(2);
const option = (name: string): string | undefined => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const projectArg = option('--project');
const name = option('--name') ?? 'ANTHROPIC_API_KEY';
const model = option('--model') ?? null;
const wall = option('--wall') ?? null;
const wallRead = option('--wall-read') ?? null;
const url = option('--url') ?? null;
const out = option('--out') ?? null;

const OLD = 'alpha\nbeta\ngamma\n';
const NEW = 'alpha\nbeta, changed\ngamma\ndelta\n';
const OUTPUT = 'out/changes.diff';
const REQUEST = `Compare old.txt with new.txt using the comparison tool, and deliver its output as the file ${OUTPUT}.`;

if (!existsSync(CLI)) throw new Error(`${CLI} is missing: run "bun run build" first.`);
if (projectArg === undefined) {
  process.stderr.write('Name the project directory whose key file holds the key: --project <dir>. See the top of this script.\n');
  process.exit(2);
}
mkdirSync(resolve(projectArg), { recursive: true });
const project = realpathSync(resolve(projectArg));
const base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-live-')));
const reference = `file:${name}`;

// The environment of the service: this shell's, without the variables of a
// coding-agent session it may have been started from, without anything that
// would turn on a test executor or a stand-in, and without a model key: the
// key is the one the reference names, and no other.
const env: Record<string, string> = {};
const dropped: string[] = [];
for (const [key, value] of Object.entries(process.env)) {
  if (value === undefined) continue;
  if (key.startsWith('CLAUDE') || key.startsWith('VIGIVELA_') || key.startsWith('ANTHROPIC_')) dropped.push(key);
  else env[key] = value;
}
Object.assign(env, {
  VIGIVELA_STATE_DIR: join(base, 'state'),
  VIGIVELA_RUNTIME_DIR: join(base, 'run'),
  VIGIVELA_DASHBOARD: 'off',
  VIGIVELA_NO_AUTOSTART: '1',
  // No Codex: this run does not use it, and a service that finds the program on the PATH copies it at each start.
  VIGIVELA_CODEX: join(base, 'no-codex'),
  ...(wall === null ? {} : { VIGIVELA_WALL: wall }),
  ...(wallRead === null ? {} : { VIGIVELA_WALL_READ: wallRead }),
  ...(url === null ? {} : { VIGIVELA_MODEL_API_URL: url }),
});

// What is printed and written leaves out where the directories are: the
// record is kept in a public repository.
const shown = (text: string): string => text.replaceAll(base, '<tmp>').replaceAll(project, '<project>');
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
    await new Promise((done) => setTimeout(done, 2000));
  }
  throw new Error(`Timed out after ${minutes} minute(s) waiting for ${what}; the order is ${String(last.state)}.`);
}

const service = spawn(CLI, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
let serviceLog = '';
service.stderr.on('data', (chunk: Buffer) => (serviceLog += chunk.toString('utf8')));
const ready = new Promise<void>((done, reject) => {
  let stdout = '';
  service.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
    if (stdout.includes('"event":"ready"')) done();
  });
  service.once('exit', (code) => reject(new Error(`the service exited with ${code}: ${serviceLog}`)));
  setTimeout(() => reject(new Error('the service was not ready within 20 s')), 20_000);
});

const record: Record<string, unknown> = { drill: 'live-model-api', startedAt: new Date().toISOString(), request: REQUEST, modelAsked: model, credential: reference };
let failed: string | null = null;
// 2: the key is not in the key file yet; nothing was called.
let exit = 1;
try {
  await ready;
  // `init` makes the key file where there is none, and leaves an existing one as it is.
  const registered = must(['init', '--accept-discovered']);
  const keyFile = (registered.keyFile ?? {}) as Record<string, unknown>;
  record.keyFile = keyFile;
  const billing = `api_key:${reference}${url === null ? '' : `@${new URL(url).host}`}`;
  const chosen = cli(['config', 'executor', 'model-api', '--credential', reference, '--billing', billing, '--max-attempts', '2', '--max-tokens', '400000', '--call-timeout', '600', ...(model ? ['--model', model] : [])]);
  if (chosen.code !== 0) {
    // The service says why the key cannot be read; its message names the file and never a value.
    const message = String((chosen.json.error as Record<string, unknown> | undefined)?.message ?? JSON.stringify(chosen.json));
    say(`The model API was not chosen, and nothing was called: ${message}`);
    say(`Put the key into ${join(project, String(keyFile.path ?? '.vigivela/secrets/keys.env'))} as the line  ${name}=<the key>  and run this again.`);
    record.notRun = shown(message);
    exit = 2;
    throw new Error('the key is not in the key file yet');
  }
  const executor = (chosen.json.executor ?? {}) as Record<string, unknown>;
  record.billingSource = executor.billingSource ?? billing;
  record.limits = executor.budget;
  const config = must(['config']);
  record.wall = (config.containment as Record<string, unknown>).mode;
  record.sessionVariablesRemoved = dropped.length;
  say(`Model API chosen: the key at ${reference}, paid for by ${billing}; wall: ${String(record.wall)}`);

  writeFileSync(join(project, 'old.txt'), OLD);
  writeFileSync(join(project, 'new.txt'), NEW);
  rmSync(join(project, 'out'), { recursive: true, force: true });
  const orderId = String(must(['submit', REQUEST]).orderId);
  say(`Submitted ${orderId}; intake is with the model.`);
  const proposed = await until(orderId, 'the proposal', 10, (s) => (s.pendingDecision as Record<string, unknown> | null)?.kind === 'approve_revision');
  const order = proposed.workOrder as Record<string, unknown>;
  const deliverables = (order.deliverables as { path: string }[]).map((d) => d.path);
  record.proposal = { goal: order.goal, deliverables, criteria: order.criteria, stopConditions: order.stopConditions, budget: order.budget };
  say(`Proposed: deliverables ${deliverables.join(', ')}; ${(order.criteria as unknown[]).length} criterion(s).`);

  must(['approve', orderId, '--at', String(proposed.stateVersion)]);
  say('Approved; the work is with the model.');
  // The comparison tool's own output, to hold the delivered file against.
  const tool = spawnSync('diff', ['-u', '-L', 'old.txt', '-L', 'new.txt', '--', 'old.txt', 'new.txt'], { cwd: project, encoding: 'utf8' });
  const expected = tool.stdout;
  let closed = await until(orderId, 'the review', 20, (s) => s.state === 'closed' || (s.pendingDecision as Record<string, unknown> | null)?.kind === 'judge_criteria');
  if (closed.state !== 'closed') {
    // The model may leave a criterion to a person. The one who runs this
    // drill is that person: it holds the file against the tool's output.
    const pending = closed.pendingDecision as { criteria: string[] };
    const delivered = existsSync(join(project, OUTPUT)) ? readFileSync(join(project, OUTPUT), 'utf8') : null;
    record.judgedByTheOperator = pending.criteria;
    if (delivered !== expected) throw new Error(`Criteria ${pending.criteria.join(', ')} were left to a person, and ${OUTPUT} is not the comparison tool's output.`);
    say(`The model left ${pending.criteria.join(', ')} to a person; ${OUTPUT} is the tool's output. Approved.`);
    must(['approve', orderId, '--at', String(closed.stateVersion)]);
    closed = await until(orderId, 'closure', 2, (s) => s.state === 'closed');
  }
  record.outcome = closed.outcome;

  // Read back with fresh CLI processes, and look at the file itself.
  const report = (must(['report', orderId]).report ?? {}) as Record<string, unknown>;
  const review = (report.finalReview ?? {}) as Record<string, unknown>;
  const delivered = existsSync(join(project, OUTPUT)) ? readFileSync(join(project, OUTPUT), 'utf8') : null;
  record.artifacts = (report.artifacts as { path: string; digest: string }[] | undefined)?.map((a) => ({ path: a.path, digest: a.digest }));
  record.criteria = (review.criteria as { criterionId: string; result: string }[] | undefined)?.map((c) => ({ id: c.criterionId, result: c.result }));
  record.leftOut = (review.leftOut as { path: string; change: string; reason: string }[] | undefined)?.map((c) => ({ path: c.path, change: c.change, reason: c.reason }));
  record.usage = report.usage;
  const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
  record.attempts = db.query('SELECT purpose, number, executor, executor_version AS version, outcome FROM attempts WHERE order_id = ? ORDER BY rowid').all(orderId);
  record.calls = db.query('SELECT phase, source, input_tokens AS input, output_tokens AS output, total_tokens AS total FROM usage_records WHERE order_id = ? ORDER BY rowid').all(orderId);
  db.close();

  const sources = (report.usage as { sources?: string[] } | undefined)?.sources ?? [];
  const checks = {
    'the order closed as succeeded': closed.outcome === 'succeeded',
    [`${OUTPUT} is in the project and is the comparison tool's output, byte for byte`]: tool.status === 1 && delivered !== null && delivered === expected,
    [`the report lists ${OUTPUT} as an artifact`]: ((record.artifacts as { path: string }[] | undefined) ?? []).some((a) => a.path === OUTPUT),
    'every call was made by model-api': (record.attempts as { executor: string }[]).length >= 2 && (record.attempts as { executor: string }[]).every((a) => a.executor === 'model-api'),
    'token usage was reported for every request': (report.usage as { unmeasuredCalls: number; calls: number } | undefined)?.unmeasuredCalls === 0 && ((report.usage as { calls: number }).calls ?? 0) >= 2,
    // The source names the model that answered when the provider's fallback took a turn over.
    'the usage names the billing source the owner agreed to': sources.length > 0 && sources.every((s) => s === `model-api:${billing}` || s.startsWith(`model-api:${billing} (answered by `)),
    'the key file is still in the project, and no copy of it is among what was delivered': existsSync(join(project, '.vigivela/secrets/keys.env')) && !((record.artifacts as { path: string }[] | undefined) ?? []).some((a) => a.path.startsWith('.vigivela/')),
  };
  record.checks = checks;
  for (const [what, ok] of Object.entries(checks)) say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (Object.values(checks).some((ok) => !ok)) failed = 'a check failed';
  else exit = 0;
} catch (error) {
  failed = (error as Error).message;
  record.error = shown(failed);
  if (exit !== 2) {
    say(`The drill stopped: ${failed}`);
    record.serviceLogTail = shown(serviceLog.split('\n').slice(-25).join('\n'));
  }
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
  rmSync(base, { recursive: true, force: true });
}
process.exit(failed === null ? 0 : exit);
