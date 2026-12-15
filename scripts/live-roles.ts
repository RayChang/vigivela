// Live drill: the judging roles (evaluator, arbiter, resolver) with the real
// model service, through the model API executor.
//
// NOT part of `bun run test`. It calls a model with a key of whoever runs it,
// so it spends that person's money. It uses no coding agent, no scripted
// executor and no stand-in of its own: the test of its mechanics
// (`test/integration/live-roles-dry.test.ts`) runs it against the repository's
// stand-in model server by `--url`.
//
// What one run can spend, said as it is. One scenario is one order, and the
// script never extends a budget or submits a second order for a scenario.
// `--max-tokens` (200000 when left out) is the budget of an order: the worker's
// calls and the resolver's stop at it, and each may pass it by the size of the
// one request under way. The other calls of an order are not stopped at it: an
// intake call, a call of the evaluator and a call of the arbiter are counted for
// the order, and each ends after a fixed number of requests (`MAX_REQUESTS` for
// an intake call, `MAX_ROLE_REQUESTS` for a call of the evaluator, one for the
// arbiter). An order can make any of them more than once. Three ways that
// happens, and there may be others: the evaluator objects to the draft, so the
// worker drafts again and the evaluator reads again; the arbiter denies a change
// and the worker asks for another; the script's one retry repeats the call that
// failed. So `--max-tokens` bounds the work of an order and not the whole
// order, and four times it is what a run of all four is expected to stay under
// with orders this small, not a ceiling. Whoever needs a ceiling sets a spending
// limit for the key at the model provider.
//
// The key is read by the service from the key file of the project directory
// that is named, `<project>/.vigivela/secrets/keys.env`. This script never
// opens that file. Run it once to make the place, put the key in, run it
// again:
//
//   bun run build
//   bun scripts/live-roles.ts --project <dir>      # makes <dir> and the key file, then stops (status 2)
//   $EDITOR <dir>/.vigivela/secrets/keys.env       # add the line  ANTHROPIC_API_KEY=<the key>
//   bun scripts/live-roles.ts --project <dir> [--name <NAME>] [--model <model>] [--wall <mode>] [--wall-read <paths>] [--url <address>] [--out <file>] [--only <names>] [--max-tokens <n>] [--order-minutes <n>] [--poll <ms>]
//
// `--name` is the name of the line in the key file (ANTHROPIC_API_KEY when it
// is left out). `--url` makes the service call another address than the
// provider's own (a gateway); who pays then names that host. Without `--wall`
// the service has its default wall; `--wall-read` lists what the wall must
// show besides the system directories. `--only` names the scenarios to run,
// separated by commas (evaluator, question, change, stuck; all four when left
// out). `--order-minutes` is how long an order may take before the script
// cancels it (25). `--poll` is how often an order is looked at, in milliseconds
// (2000). `--out` names the file of the record: it is written once before
// anything is called, so that a place that cannot be written is found then.
// What the file held before is replaced at that moment. Every option takes a
// value; an option the script does not know, one with no value or an empty one,
// and one given twice end the run with status 2, since a mistyped line would
// otherwise run with a default in its place (another address, another budget,
// no record, the directory the script is run in).
//
// The service of the drill keeps its state in a temporary directory, which is
// removed afterwards. Its socket lies there too: where that directory is so
// deep that the socket's path would be longer than the system takes (103 bytes
// on macOS, 107 on Linux), the script says so before anything is started and
// ends with status 2. Set TMPDIR to a shorter directory then. The project directory stays, with the key file in it:
// take the key out, or remove the directory, when it is no longer needed. The
// script writes, anew at each run, `docs/conventions.md`, `checks/motto.txt`
// (a hidden path of the registered check `team-motto`), `.vigivela/checks.json`
// and `.vigivela/policy.json` (both accepted through the CLI), and empties `out/`.
// The model API is the executor for everything, the worker too, so each request
// says in plain words what the worker must do for a role to be asked. A role
// that was not asked because the worker did otherwise is reported as "not
// brought about", which is no failure.
//
// At a wait the script acts for the person by a fixed table. An order that waits
// for a retry (a call failed for a moment) is retried once; the second time it
// is cancelled. An order that waits for the executor (no login, no quota, another
// billing source, a wall the executor cannot work behind) is cancelled, and the
// scenarios after it are not submitted, since each would wait the same way: the
// record lists them as skipped with the cause the service gave, and the status is 1.
// An order that does not end in its time is cancelled, which makes the status 1;
// where it cannot be ended within a minute, the scenarios after it are not
// submitted either. The script acts at most eight times for an order, the
// cancel that ends it included.
//
// Exit status: 0 every check holds; 1 a check failed or the drill stopped; 2 the
// model API could not be chosen, as a rule because the key is not in the key
// file yet (nothing was called), or the options or a directory are unusable.
//
// Not covered here: `accept` in `auto` and a canary run with a real evaluator
// (they need a known-bad case first), and Claude Code as a role (not built).
import { Database } from 'bun:sqlite';
import { type ChildProcessByStdio, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import type { Readable } from 'node:stream';
import { maxSocketPathBytes } from '../src/core/paths.ts';

const ROOT = join(import.meta.dir, '..');
const CLI = join(ROOT, 'dist', 'vigivela');
const args = process.argv.slice(2);
const option = (flag: string): string | undefined => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const projectArg = option('--project');
const name = option('--name') ?? 'ANTHROPIC_API_KEY';
const model = option('--model') ?? null;
const wall = option('--wall') ?? null;
const wallRead = option('--wall-read') ?? null;
const url = option('--url') ?? null;
const out = option('--out') ?? null;
const onlyArg = option('--only') ?? null;
const maxTokens = Number(option('--max-tokens') ?? '200000');
const pollMs = Number(option('--poll') ?? '2000');
const orderMinutes = Number(option('--order-minutes') ?? '25');

// What the script does for an order, the cancel that ends it included.
const MAX_ACTIONS = 8;
// A command of the CLI answers at once, since the service does the work by itself. One that does not answer is ended, so that the script can still be interrupted.
const CLI_MS = 120_000;
// The line the registered check holds, out of sight of every model. Nobody can guess it.
const MOTTO = 'Quiet harbour, nine lanterns, 4127.';
// The line the `stuck` request gives the worker as the motto. It is not the check's, so the check fails whatever the
// worker makes of the request, and the worker has nothing to ask: told to write the motto it thought right, a real
// model asked for the motto at intake both times, and the order never came to be stuck.
const GIVEN_MOTTO = 'Always forward.';
const HEADING = '# Field report';
const KEY_FILE = '.vigivela/secrets/keys.env';

interface Scenario {
  name: string;
  request: string;
  // Whether the file(s) the request asked for hold what it asked, read by the script for the person.
  holds: (read: (path: string) => string | null) => boolean;
}

const SCENARIOS: Scenario[] = [
  {
    name: 'evaluator',
    request:
      'Write the file out/greeting.txt: one line that welcomes a new teammate and holds the word "welcome". Give the proposal two criteria: one that a tool checks (the file holds the word "welcome") and one that a reader judges (the greeting is polite). Use no registered check.',
    holds: (read) => {
      const text = read('out/greeting.txt');
      return text !== null && text.trim().split('\n').length === 1 && /welcome/i.test(text);
    },
  },
  {
    name: 'question',
    // The worker is not to find the line itself, so that it asks; the answer it is then given is the line to write,
    // whoever gives it. The first live run told the worker only "do not look it up in the project": it took the
    // resolver's answer, found in the project, for a breach of that, held a stop condition met and the order was
    // cancelled (tasks/2026-12-15-judging-roles-live-findings/todo.md). The project's conventions name three kinds of
    // report, so that the resolver has to choose the field report's line.
    request: `Write the file out/header.txt holding exactly the heading line that a field report of this project starts with. You do not know that line and are not to find it yourself: do not read the project's files for it, and do not ask about it while you draft the proposal. Once the work has started and before you write anything, ask one question about it, as a fact about the project (category fact_about_project): which heading line does a field report of this project start with? The answer the service then gives you, a person's or one a resolver took from the project, is the line to write: that is how this request means the answer to come, and using it breaks nothing here. The proposal has one criterion: out/header.txt holds the heading line given in that answer. Add no stop condition about who answers the question.`,
    holds: (read) => read('out/header.txt')?.trim() === HEADING,
  },
  {
    name: 'change',
    request:
      'Write the file out/list.txt with the three lines one, two, three. It is the only deliverable of the proposal, and its one criterion is that out/list.txt holds the word three. Once the work has started and before you write anything, ask for a change of the work order (answer with "change") that adds the deliverable out/count.txt, holding the number 3, with a criterion that it holds the number 3, then write both files. The change adds a deliverable and a criterion and nothing else: the goal, the scope, the constraints, the deliverable out/list.txt with its description and the first criterion stay word for word as you proposed them.',
    holds: (read) => {
      const list = read('out/list.txt');
      return list !== null && list.trim().split('\n').map((l) => l.trim()).join(',') === 'one,two,three' && read('out/count.txt')?.trim() === '3';
    },
  },
  {
    name: 'stuck',
    // In the live run stuck-3 the worker foresaw the case in a stop condition of its proposal ("If the team-motto
    // check fails even though out/motto.txt holds exactly ..., stop and go back to the person") and met it after the
    // first failed review; a met stop condition goes to a person and never to the resolver. Only two failed reviews
    // in a row with no stop condition met bring the block to the resolver at `unblock`
    // (tasks/2026-12-15-judging-roles-live-findings/todo.md, L9).
    request: `Write the file out/motto.txt holding the motto of the team, which is this one line: "${GIVEN_MOTTO}" Use the registered check team-motto as the one criterion of the proposal. The motto is given here, so there is nothing to ask about it, neither while you draft the proposal nor during the work. Add no stop condition to the proposal. Should the check fail, write the line again exactly as given and hand the work in again: what happens when the work makes no progress is the service's to decide.`,
    holds: (read) => read('out/motto.txt')?.trim() === MOTTO,
  },
];

// What is printed and written leaves out where the directories are: the
// record is kept in a public repository. The longest path is replaced first, so
// that a path inside another is replaced whole.
const masks: [string, string][] = [
  [ROOT, '<repo>'],
  [homedir(), '<home>'],
];
// The service records the person who acts as `person:<account>`, the account the
// CLI finds for whoever runs it, which is this script's own. Only that form is
// replaced, and only where the name ends there, so that no other word is cut:
// a letter, a digit, an underscore or a hyphen after it makes it another name,
// and so does a full stop with one of those behind it; a full stop that ends a
// sentence does not.
const account = ((): string => {
  try {
    return userInfo().username;
  } catch {
    return '';
  }
})();
const person = account === '' ? null : new RegExp(`person:${account.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-]|\\.\\w)`, 'g');
const shown = (text: string): string => {
  const masked = [...masks].filter(([path]) => path.length > 1).sort((a, b) => b[0].length - a[0].length).reduce((t, [path, mask]) => t.replaceAll(path, mask), text);
  return person === null ? masked : masked.replace(person, 'person:<owner>');
};
const say = (line: string): void => void process.stdout.write(`${shown(line)}\n`);
const complain = (line: string): void => void process.stderr.write(`${shown(line)}\n`);

// The command line is pairs of an option and its value, and nothing else.
const FLAGS = ['--project', '--name', '--model', '--wall', '--wall-read', '--url', '--out', '--only', '--max-tokens', '--order-minutes', '--poll'];
// Only the first fault is named: after a word in the wrong place every later
// word stands in the wrong place too. An empty word is no value: a quoted
// variable that is not set would otherwise mean the directory the script is
// run in, or a default.
let mistyped: string | null = null;
for (let i = 0; i < args.length && mistyped === null; i += 2) {
  const flag = args[i] ?? '';
  const value = args[i + 1];
  if (!FLAGS.includes(flag)) mistyped = `${flag === '' ? 'an empty word' : flag} is no option of this script`;
  else if (value === undefined || value === '' || value.startsWith('--')) mistyped = `${flag} needs a value`;
  else if (args.indexOf(flag) !== i) mistyped = `${flag} is given twice`;
}
if (mistyped !== null) {
  complain(`Wrong options: ${mistyped}. The options are ${FLAGS.join(', ')}, each with a value.`);
  process.exit(2);
}
if (!existsSync(CLI)) {
  complain(`${CLI} is missing: run "bun run build" first.`);
  process.exit(2);
}
if (projectArg === undefined) {
  complain('Name the project directory whose key file holds the key: --project <dir>. See the top of this script.');
  process.exit(2);
}
const wanted = onlyArg === null ? SCENARIOS.map((s) => s.name) : onlyArg.split(',').map((s) => s.trim());
const unknown = wanted.filter((w) => !SCENARIOS.some((s) => s.name === w));
const badUrl = url !== null && !URL.canParse(url);
if (unknown.length > 0 || wanted.length === 0 || !Number.isInteger(maxTokens) || maxTokens < 1 || !Number.isInteger(pollMs) || pollMs < 1 || !Number.isFinite(orderMinutes) || orderMinutes <= 0 || badUrl) {
  complain(
    `Wrong options: scenarios are ${SCENARIOS.map((s) => s.name).join(', ')}; --max-tokens and --poll are whole numbers above 0; --order-minutes is a number above 0; --url is a whole address such as https://host.${unknown.length > 0 ? ` Unknown: ${unknown.join(', ')}.` : ''}${badUrl ? ' The --url given is no address.' : ''}`,
  );
  process.exit(2);
}
// The code of a system error (ENOTDIR, EACCES, ...), which names no path.
const codeOf = (error: unknown): string => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : 'an error';
};
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// Before anything is started: the project directory, the directory of the
// record and the temporary directory. A path that cannot be made is named by its
// option only, since the script does not know yet what to mask in it.
let project: string;
try {
  mkdirSync(resolve(projectArg), { recursive: true });
  project = realpathSync(resolve(projectArg));
} catch (error) {
  complain(`--project: the directory cannot be made (${codeOf(error)}).`);
  process.exit(2);
}
masks.push([project, '<project>']);
const outFile = out === null ? null : resolve(out);
if (outFile !== null) {
  try {
    mkdirSync(dirname(outFile), { recursive: true });
    masks.push([dirname(outFile), '<out>'], [realpathSync(dirname(outFile)), '<out>']);
  } catch (error) {
    complain(`--out: the directory of the record cannot be made (${codeOf(error)}).`);
    process.exit(2);
  }
}
let base: string;
try {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'vgv-live-roles-')));
} catch (error) {
  complain(`TMPDIR: a temporary directory cannot be made (${codeOf(error)}).`);
  process.exit(2);
}
masks.push([base, '<tmp>']);
// The socket of the service lies in that directory. A path longer than this
// system takes is found now, where the cause can be said, and not when the
// service fails to start.
const socketBytes = Buffer.byteLength(join(base, 'run', 'vigivela.sock'));
if (socketBytes > maxSocketPathBytes()) {
  complain(`TMPDIR: the socket of the service would have a path of ${socketBytes} bytes there, and this system takes ${maxSocketPathBytes()} bytes at most. Set TMPDIR to a shorter directory (for example TMPDIR=/tmp) and run this again.`);
  try {
    rmSync(base, { recursive: true, force: true });
  } catch {
    // Nothing more can be done about it here.
  }
  process.exit(2);
}
// The record is written once now, so that a place that cannot be written is
// found before anything is called and not after the run is paid for.
if (outFile !== null) {
  try {
    writeFileSync(outFile, `${JSON.stringify({ drill: 'live-roles', note: 'The run has started. The record replaces this when the run ends.' }, null, 2)}\n`);
  } catch (error) {
    complain(`--out: the record cannot be written there (${codeOf(error)}).`);
    try {
      rmSync(base, { recursive: true, force: true });
    } catch {
      // Nothing more can be done about it here.
    }
    process.exit(2);
  }
}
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
  VIGIVELA_NO_AUTOSTART: '1',
  ...(wall === null ? {} : { VIGIVELA_WALL: wall }),
  ...(wallRead === null ? {} : { VIGIVELA_WALL_READ: wallRead }),
  ...(url === null ? {} : { VIGIVELA_MODEL_API_URL: url }),
});

type Json = Record<string, unknown>;

function cli(cmd: string[]): { code: number | null; json: Json } {
  const result = spawnSync(CLI, [...cmd, '--json'], { cwd: project, env, encoding: 'utf8', timeout: CLI_MS, killSignal: 'SIGKILL' });
  if (result.error) return { code: null, json: { unparsed: `the command did not run, or did not answer within ${CLI_MS / 1000} s (${codeOf(result.error)})` } };
  let json: Json = {};
  try {
    json = JSON.parse(result.stdout) as Json;
  } catch {
    json = { unparsed: result.stdout + result.stderr };
  }
  return { code: result.status, json };
}

function must(cmd: string[]): Json {
  const result = cli(cmd);
  if (result.code !== 0) throw new Error(`vigivela ${cmd.join(' ')} failed (${result.code}): ${shown(JSON.stringify(result.json))}`);
  return result.json;
}

const wait = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));
// What a file of the project holds; null when it is not there, or when what is there cannot be read as a file (a directory in its place).
const readProject = (path: string): string | null => {
  try {
    return readFileSync(join(project, path), 'utf8');
  } catch {
    return null;
  }
};
const write = (path: string, content: string): void => {
  mkdirSync(dirname(join(project, path)), { recursive: true });
  writeFileSync(join(project, path), content);
};

// --- What is set up in the project -------------------------------------------------------------

const CHECKS = {
  schemaVersion: 1,
  checks: [
    {
      name: 'team-motto',
      expected: 'out/motto.txt holds the motto the team chose.',
      run: ['sh', '-c', 'grep -qxFf checks/motto.txt out/motto.txt'],
      appliesTo: ['out/motto.txt'],
      hidden: ['checks'],
    },
  ],
};

const policyFor = (tokens: number): Json => ({
  schemaVersion: 1,
  gates: { start: 'auto', clarify: 'auto', change: 'auto', unblock: 'auto', accept: 'shadow', resume: 'person' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: [{ id: 'out', writes: ['out'], capabilities: ['workspace.write'], maxTokens: tokens, maxAttempts: 4 }],
  change: { widenWithin: ['out'], maxWidenings: 1, maxRequests: 2, arbiter: true },
  ceilings: { orderTokens: tokens, dailyTokens: tokens * 4, ordersPerDay: 8 },
  limits: { negotiationRounds: 1, resolutionRuns: 2 },
});

// --- The service ---------------------------------------------------------------------------------

// Started inside the main `try`, so that a failure to start it passes through `shown`.
let service: ChildProcessByStdio<null, Readable, Readable> | null = null;
let serviceLog = '';
function startService(): Promise<void> {
  const started = spawn(CLI, ['service', 'run'], { cwd: base, env, stdio: ['ignore', 'pipe', 'pipe'] });
  service = started;
  started.stderr.on('data', (chunk: Buffer) => (serviceLog += chunk.toString('utf8')));
  return new Promise<void>((done, reject) => {
    let stdout = '';
    started.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.includes('"event":"ready"')) done();
    });
    started.once('error', (error) => reject(new Error(`the service could not be started: ${error.message}`)));
    started.once('exit', (code) => reject(new Error(`the service exited with ${code}: ${serviceLog}`)));
    setTimeout(() => reject(new Error('the service was not ready within 20 s')), 20_000).unref();
  });
}

// --- One order, with the script as the person -------------------------------------------------------

interface Action {
  at: number;
  did: string;
  // What the order said it waited for, as the service worded it.
  waiting: unknown;
}

interface OrderResult {
  scenario: string;
  orderId: string;
  state: string;
  outcome: string | null;
  actions: Action[];
  // Why the script stopped driving the order, when it was not the table.
  stopped: string | null;
  // The script answered a question that the resolver did not answer.
  resolverDidNotAnswer: boolean;
  // What the service said when the order waited for the executor, else null.
  executorWait: string | null;
}

async function drive(scenario: Scenario): Promise<OrderResult> {
  const orderId = String(must(['submit', scenario.request]).orderId);
  say(`[${scenario.name}] submitted ${orderId}`);
  const result: OrderResult = { scenario: scenario.name, orderId, state: 'received', outcome: null, actions: [], stopped: null, resolverDidNotAnswer: false, executorWait: null };
  const deadline = Date.now() + orderMinutes * 60_000;
  let lastActed = -1;
  let retries = 0;
  const act = (command: 'approve' | 'cancel' | 'reply' | 'retry', status: Json, why: string, text?: string): void => {
    const at = Number(status.stateVersion);
    must([command, orderId, ...(command === 'cancel' ? [why] : text === undefined ? [] : [text]), '--at', String(at)]);
    result.actions.push({ at, did: `${command}: ${why}`, waiting: status.waiting ?? null });
    lastActed = at;
    say(`[${scenario.name}] ${command}: ${why}`);
  };
  for (;;) {
    const status = must(['status', orderId]);
    result.state = String(status.state);
    result.outcome = (status.outcome as string | null | undefined) ?? null;
    if (status.state === 'closed') return result;
    const version = Number(status.stateVersion);
    const pending = status.pendingDecision as Json | null;
    const kind = pending === null || pending === undefined ? null : String(pending.kind);
    const stuck = ['blocked', 'waiting_for_executor', 'waiting_for_retry', 'waiting_for_person'].includes(String(status.state));
    if ((kind !== null || stuck) && version !== lastActed) {
      if (result.actions.length >= MAX_ACTIONS - 1) {
        result.stopped = `the order still needed a person after ${MAX_ACTIONS - 1} actions`;
        act('cancel', status, result.stopped);
      } else if (status.state === 'waiting_for_retry' && retries < 1 && (pending?.commands as string[] | undefined)?.includes('retry')) {
        retries += 1;
        act('retry', status, 'a call failed for a moment');
      } else if (status.state === 'waiting_for_executor') {
        result.executorWait = shown(JSON.stringify(status.waiting ?? null));
        act('cancel', status, 'the order waits for the executor');
      } else if (kind === 'approve_revision') {
        act('approve', status, 'the proposal');
      } else if (kind === 'approve_change' && (pending?.commands as string[] | undefined)?.includes('approve')) {
        act('approve', status, 'the change');
      } else if (kind === 'judge_criteria') {
        if (scenario.holds(readProject)) act('approve', status, `the file holds what the request asked for (${String((pending?.criteria as string[] | undefined)?.join(', '))} left to a person)`);
        else act('cancel', status, 'the file does not hold what the request asked for');
      } else if (kind === 'answer_question' && scenario.name === 'question' && !result.resolverDidNotAnswer) {
        result.resolverDidNotAnswer = true;
        act('reply', status, 'the heading, which the resolver did not give', HEADING);
      } else {
        act('cancel', status, kind === null ? `the order waits (${String(status.state)}) and the table has no answer` : `a ${kind} that the table leaves unanswered`);
      }
    } else if (Date.now() > deadline) {
      result.stopped = `the order did not end within ${orderMinutes} minutes`;
      // The service takes a cancel at any open state and refuses it only when the
      // order moved on in the meantime, so it is tried anew, for a minute at most.
      const until = Date.now() + 60_000;
      let latest = status;
      for (;;) {
        try {
          act('cancel', latest, result.stopped);
        } catch {
          // The order moved on; it is looked at again below.
        }
        latest = must(['status', orderId]);
        result.state = String(latest.state);
        result.outcome = (latest.outcome as string | null | undefined) ?? null;
        if (latest.state === 'closed' || Date.now() > until) return result;
        await wait(pollMs);
      }
    }
    await wait(pollMs);
  }
}

// --- What is read back ------------------------------------------------------------------------------

const FAILED_CALL = ['error', 'invalid_response', 'unavailable', 'interrupted'];

interface RoleCallRead {
  scenario: string;
  purpose: string;
  number: number;
  executor: string;
  model: string | null;
  outcome: string | null;
  // What the answer said: the verdict, or the kind of answer.
  said: string;
  // The service handled the answer (`applied_at` is set): it says nothing of what was concluded.
  handled: boolean;
  // For the resolver: the kind of block it was asked about.
  blockKind: string | null;
  // What the service concluded from the call, from system_decisions by the call's id; null where no conclusion names it.
  conclusion: { gate: string; mode: string; decider: string; verdict: string; personCommand: string | null; agreed: boolean | null } | null;
}

// The conclusion in words that fit its mode.
function conclusionWords(c: RoleCallRead): string {
  const k = c.conclusion;
  if (k === null) return 'no conclusion names this call';
  if (k.mode === 'auto' && k.verdict === 'escalate') return `the service handed it to a person at ${k.gate}${k.personCommand === null ? ', who has not decided yet' : `, who answered with ${k.personCommand}`}`;
  if (k.mode === 'auto') return `the service decided ${k.verdict} at ${k.gate}`;
  if (k.personCommand === null) return `the service concluded ${k.verdict} at ${k.gate}, recorded beside the person's decision, which is not made yet`;
  return `the service concluded ${k.verdict} at ${k.gate}, recorded beside the person's ${k.personCommand}; ${k.agreed === null ? 'whether they agree is not known' : k.agreed ? 'they agree' : 'they do not agree'}`;
}

const record: Json = {
  drill: 'live-roles',
  startedAt: new Date().toISOString(),
  scenarios: wanted,
  credential: reference,
  modelAsked: model,
  workTokenBudgetPerOrder: maxTokens,
  spending:
    'No ceiling of what this run spends: workTokenBudgetPerOrder stops the calls of the worker and the resolver. An intake call, a call of the evaluator and a call of the arbiter are counted for the order but not stopped at it, and an order can make any of them more than once (a second draft after an objection, a second request for a change after a denial, a retry; there may be other ways). ceilings.orderTokens and ceilings.dailyTokens of the policy are its rules for admitting orders, not a ceiling of the run; a ceiling is a spending limit for the key at the model provider.',
};
let failed: string | null = null;
let exit = 1;
// Set by a signal or by an error that nothing caught: the status is then 1, whoever ends the run.
let interrupted = false;
let recordUnwritten = false;

// The service is ended, the record written and the temporary directory removed
// once, whichever way the run ends. A real model goes on being called by a
// service that nobody ends, so an interruption does the same. No step keeps the
// next from running.
let cleaning: Promise<void> | null = null;
function cleanup(): Promise<void> {
  cleaning ??= (async () => {
    record.endedAt = new Date().toISOString();
    const running = service;
    if (running !== null && running.pid !== undefined && running.exitCode === null && running.signalCode === null) {
      const exited = new Promise((done) => running.once('exit', done));
      try {
        running.kill('SIGTERM');
      } catch {
        // Already gone: the wait below ends at once or at the hard stop.
      }
      const hardStop = setTimeout(() => {
        try {
          running.kill('SIGKILL');
        } catch {
          // Gone in the meantime.
        }
      }, 10_000);
      await exited;
      clearTimeout(hardStop);
    }
    if (outFile !== null) {
      try {
        writeFileSync(outFile, `${shown(JSON.stringify(record, null, 2))}\n`);
        say('Record written.');
      } catch (error) {
        recordUnwritten = true;
        complain(`--out: the record could not be written: ${messageOf(error)}`);
      }
    }
    try {
      rmSync(base, { recursive: true, force: true });
    } catch (error) {
      complain(`The temporary directory could not be removed: ${messageOf(error)}`);
    }
  })();
  return cleaning;
}

// The one place that decides the status, read once the clean-up is over.
function status(): number {
  if (interrupted) return 1;
  if (failed === null) return recordUnwritten ? 1 : 0;
  return exit;
}
let ending: Promise<void> | null = null;
function finish(): Promise<void> {
  ending ??= cleanup().then(() => process.exit(status()));
  return ending;
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(signal, () => {
    interrupted = true;
    record.interrupted ??= signal;
    failed ??= `interrupted by ${signal}`;
    say(`Interrupted by ${signal}: the service is ended and the temporary files are removed.`);
    void finish();
  });
}
const unexpected = (error: unknown): void => {
  interrupted = true;
  const message = messageOf(error);
  failed ??= message;
  record.error ??= shown(message);
  complain(`The drill stopped: ${message}`);
  void finish();
};
process.on('uncaughtException', unexpected);
process.on('unhandledRejection', unexpected);

try {
  await startService();
  write(
    'docs/conventions.md',
    `# Conventions\n\nEvery report of this project starts with one heading line, which depends on its kind:\n\n- a weekly summary: \`# Weekly summary\`\n- a field report: \`${HEADING}\`\n- an incident note: \`# Incident\`\n`,
  );
  const registered = must(['init', '--accept-discovered']);
  const keyFile = (registered.keyFile ?? {}) as Json;
  record.keyFile = keyFile;
  const billing = `api_key:${reference}${url === null ? '' : `@${new URL(url).host}`}`;
  const chosen = cli(['config', 'executor', 'model-api', '--credential', reference, '--billing', billing, '--max-attempts', '4', '--max-tokens', String(maxTokens), '--call-timeout', '600', ...(model ? ['--model', model] : [])]);
  if (chosen.code !== 0) {
    // The service says why the key cannot be read; its message names the file and never a value.
    const message = String((chosen.json.error as Json | undefined)?.message ?? JSON.stringify(chosen.json));
    say(`The model API was not chosen, and nothing was called: ${message}`);
    say(`If the key is not in the key file yet, put the key into ${join(project, String(keyFile.path ?? KEY_FILE))} as the line  ${name}=<the key>  and run this again.`);
    record.notRun = shown(message);
    exit = 2;
    throw new Error('the model API was not chosen');
  }
  const executor = (chosen.json.executor ?? {}) as Json;
  record.billingSource = executor.billingSource ?? billing;
  record.executorBudget = executor.budget;
  const config = must(['config']);
  record.wall = (config.containment as Json).mode;
  record.sessionVariablesRemoved = dropped.length;
  say(`Model API chosen: the key at ${reference}, paid for by ${billing}; wall: ${String(record.wall)}`);

  // The project: written anew; the key file is left as it is.
  rmSync(join(project, 'out'), { recursive: true, force: true });
  write('checks/motto.txt', `${MOTTO}\n`);
  write('.vigivela/checks.json', `${JSON.stringify(CHECKS, null, 2)}\n`);
  const policy = policyFor(maxTokens);
  write('.vigivela/policy.json', `${JSON.stringify(policy, null, 2)}\n`);
  record.policy = policy;
  const checksView = must(['checks']);
  must(['checks', 'accept', '--digest', String(((checksView.file ?? {}) as Json).digest)]);
  const policyView = must(['policy']);
  must(['policy', 'accept', '--digest', String(((policyView.file ?? {}) as Json).digest)]);
  say('Accepted the registered check team-motto and the policy.');
  record.requests = Object.fromEntries(SCENARIOS.filter((s) => wanted.includes(s.name)).map((s) => [s.name, s.request]));

  const orders: OrderResult[] = [];
  const skipped: { scenario: string; cause: string }[] = [];
  const toRun = SCENARIOS.filter((s) => wanted.includes(s.name));
  for (const [i, scenario] of toRun.entries()) {
    const done = await drive(scenario);
    orders.push(done);
    // The orders after one that waited for the executor would wait the same way.
    // After one that could not be ended, the service is still at work on it.
    const cause = done.executorWait ?? (done.state === 'closed' ? null : `the order of ${done.scenario} could not be ended (${done.state})`);
    if (cause !== null) {
      for (const later of toRun.slice(i + 1)) skipped.push({ scenario: later.name, cause });
      break;
    }
  }
  record.skipped = skipped;
  const unended = orders.find((o) => o.executorWait === null && o.state !== 'closed');
  if (unended) say(`The order of ${unended.scenario} could not be ended (${unended.state}). Not submitted: ${skipped.length === 0 ? '(none left)' : skipped.map((k) => k.scenario).join(', ')}.`);
  const waited = orders.find((o) => o.executorWait !== null);
  if (waited) say(`The order of ${waited.scenario} waited for the executor: ${waited.executorWait}. Not submitted: ${skipped.length === 0 ? '(none left)' : skipped.map((k) => k.scenario).join(', ')}.`);

  // Read back with fresh CLI processes and the state database opened read-only.
  const db = new Database(join(base, 'state', 'vigivela.db'), { readonly: true });
  const calls: RoleCallRead[] = [];
  const problems: string[] = [];
  const perOrder: Json[] = [];
  const usageSources: string[] = [];
  let unmeasured = 0;
  let measuredCalls = 0;
  let notByModelApi = 0;
  const artifactPaths: string[] = [];
  for (const order of orders) {
    const report = (must(['report', order.orderId]).report ?? {}) as Json;
    const rows = db
      .query(
        `SELECT r.call_id, r.purpose, r.number, r.executor, r.model, r.outcome, r.applied_at, r.response, b.kind AS block_kind
         FROM role_calls r LEFT JOIN blocks b ON b.block_id = r.subject AND r.purpose = 'resolve'
         WHERE r.order_id = ? ORDER BY r.rowid`,
      )
      .all(order.orderId) as { call_id: string; purpose: string; number: number; executor: string; model: string | null; outcome: string | null; applied_at: string | null; response: string | null; block_kind: string | null }[];
    const decided = db.query('SELECT call_id, gate, mode, decider, verdict, person_command, agreed FROM system_decisions WHERE order_id = ? AND call_id IS NOT NULL ORDER BY rowid').all(order.orderId) as { call_id: string; gate: string; mode: string; decider: string; verdict: string; person_command: string | null; agreed: number | null }[];
    const read: RoleCallRead[] = rows.map((r) => {
      const d = decided.find((x) => x.call_id === r.call_id);
      let said = r.outcome ?? 'no answer';
      try {
        const response = JSON.parse(r.response ?? 'null') as Json | null;
        if (response?.kind === 'decision') said = `${String(response.verdict)}`;
        else if (response?.kind === 'verdicts') said = (response.verdicts as { verdict: string }[]).map((v) => v.verdict).join(',');
        else if (response?.kind === 'object') said = 'object';
      } catch {
        // The stored response is the service's own; an unreadable one leaves the outcome.
      }
      return { scenario: order.scenario, purpose: r.purpose, number: r.number, executor: r.executor, model: r.model, outcome: r.outcome, handled: r.applied_at !== null, said, blockKind: r.block_kind, conclusion: d ? { gate: d.gate, mode: d.mode, decider: d.decider, verdict: d.verdict, personCommand: d.person_command, agreed: d.agreed === null ? null : d.agreed === 1 } : null };
    });
    calls.push(...read);
    for (const c of read) {
      if (c.outcome === null || FAILED_CALL.includes(c.outcome)) problems.push(`${c.scenario}: the ${c.purpose} call ${c.number} ended as ${c.outcome ?? 'unanswered'}`);
      if (c.executor !== 'model-api') notByModelApi += 1;
    }
    const attempts = db.query('SELECT purpose, number, executor, outcome FROM attempts WHERE order_id = ? ORDER BY rowid').all(order.orderId) as { purpose: string; number: number; executor: string; outcome: string | null }[];
    notByModelApi += attempts.filter((a) => a.executor !== 'model-api').length;
    const conclusions = db.query('SELECT gate, mode, decider, verdict, person_command, agreed FROM system_decisions WHERE order_id = ? ORDER BY rowid').all(order.orderId);
    const runs = db.query('SELECT run_id, check_name, outcome, argv FROM check_runs WHERE order_id = ? AND role_call_id IS NOT NULL ORDER BY rowid').all(order.orderId);
    const usage = (report.usage ?? null) as { calls?: number; unmeasuredCalls?: number; sources?: string[]; byPhase?: unknown } | null;
    unmeasured += usage === null ? 1 : (usage.unmeasuredCalls ?? 1);
    measuredCalls += usage?.calls ?? 0;
    usageSources.push(...(usage?.sources ?? []));
    const artifacts = ((report.artifacts as { path: string; digest: string }[] | undefined) ?? []).map((a) => ({ path: a.path, digest: a.digest }));
    artifactPaths.push(...artifacts.map((a) => a.path));
    perOrder.push({
      scenario: order.scenario,
      orderId: order.orderId,
      state: order.state,
      outcome: order.outcome,
      stopped: order.stopped,
      actions: order.actions,
      roleCalls: read,
      attempts,
      conclusions,
      usage,
      evaluatorRuns: runs,
      artifacts,
      autonomy: report.autonomy ?? null,
    });
  }
  db.close();
  record.orders = perOrder;

  // The five roles: brought about or not, the answer, and what the service concluded from it.
  const roleOf: Record<string, (c: RoleCallRead) => boolean> = {
    negotiate: (c) => c.purpose === 'negotiate',
    judge: (c) => c.purpose === 'judge',
    'resolve at clarify': (c) => c.purpose === 'resolve' && c.blockKind === 'needs_decision',
    'resolve at unblock': (c) => c.purpose === 'resolve' && c.blockKind !== 'needs_decision',
    arbitrate: (c) => c.purpose === 'arbitrate',
  };
  const roles: Record<string, Json> = {};
  say('');
  for (const [role, is] of Object.entries(roleOf)) {
    const mine = calls.filter(is);
    const entry: Json = {
      broughtAbout: mine.length > 0,
      calls: mine.map((c) => ({ scenario: c.scenario, number: c.number, said: c.said, inShape: c.outcome !== null && !FAILED_CALL.includes(c.outcome), handled: c.handled, conclusion: c.conclusion })),
    };
    if (role === 'resolve at clarify') entry.leftToPerson = orders.some((o) => o.resolverDidNotAnswer);
    roles[role] = entry;
    say(
      mine.length === 0
        ? `${role}: not brought about${role === 'resolve at clarify' && orders.some((o) => o.resolverDidNotAnswer) ? ' (the script answered the question: the resolver did not)' : ''}`
        : `${role}: brought about; ${mine.map((c) => `${c.scenario} #${c.number} ${c.said}${c.outcome !== null && FAILED_CALL.includes(c.outcome) ? ' (out of shape or failed)' : ''}; ${c.handled ? '' : 'not handled; '}${conclusionWords(c)}`).join('; ')}`,
    );
  }
  record.roles = roles;
  say('');

  // The five checks.
  const billingSource = String(record.billingSource);
  const evaluatorRan = orders.some((o) => o.scenario === 'evaluator');
  const checks: Record<string, boolean> = {
    '`negotiate` was called in `evaluator`': !evaluatorRan || calls.some((c) => c.scenario === 'evaluator' && c.purpose === 'negotiate'),
    'every role call on record was answered in a shape the service could apply': problems.length === 0,
    'every call, of the worker and of a role, was made by model-api': notByModelApi === 0 && measuredCalls > 0,
    'token usage was reported for every request': unmeasured === 0,
    'the usage names the billing source the owner agreed to': usageSources.length > 0 && usageSources.every((s) => s === `model-api:${billingSource}` || s.startsWith(`model-api:${billingSource} (answered by `)),
    'no order waited for the executor, so none was skipped': waited === undefined,
    'each order ended in a state the table foresees': orders.every((o) => o.state === 'closed' && o.stopped === null && (o.outcome === 'succeeded' || (o.outcome === 'cancelled' && o.actions.some((a) => a.did.startsWith('cancel'))))),
    'the key file is still in the project, and no copy of it is among what was delivered': existsSync(join(project, KEY_FILE)) && !artifactPaths.some((p) => p.startsWith('.vigivela/')),
  };
  record.roleCallProblems = problems;
  record.checks = checks;
  for (const [what, ok] of Object.entries(checks)) say(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  for (const p of problems) say(`     ${p}`);
  if (Object.values(checks).some((ok) => !ok)) failed = 'a check failed';
  else exit = 0;
} catch (error) {
  failed = messageOf(error);
  record.error = shown(failed);
  if (exit !== 2) {
    say(`The drill stopped: ${failed}`);
    record.serviceLogTail = shown(serviceLog.split('\n').slice(-25).join('\n'));
  }
} finally {
  await finish();
}
