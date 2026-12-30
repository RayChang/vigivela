// The Claude Code adapter: a coding agent that is installed on the machine,
// used as an executor.
//
// One call starts the installed `claude` program once, non-interactively,
// with the request as its standard input, and reads one JSON object from its
// standard output: the agent's answer in a shape the adapter gave it, and what
// the call used. The agent works in a copy of the project (`work_copy`); the
// service brings in what the agreement allows after the call.
//
// What the adapter never does: read, copy or pass on the agent's login. It
// starts the program, which uses its own. Before each call it asks the
// program who pays (`claude auth status`), and does not start the agent when
// that is not the billing source the project's owner chose the executor with.
import { testTimes } from '../core/test-times.ts';
import { execFile } from 'node:child_process';
import { accessSync, constants, existsSync, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { basename, isAbsolute, join } from 'node:path';
import type { Budget, CallStep, UsageEnd, UsageEntry } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { accountFingerprint, accountKeyPathOf, stateDirOf } from '../core/paths.ts';
import { runSeconds } from '../engine/judging.ts';
import { findProgram, WallRefusal } from '../engine/wall.ts';
import type { WorkEffort } from '../core/contracts.ts';
import { callSeconds, parseExecutorResponse, rejectedAnswer, takesLonger } from './adapter.ts';
import type { ChildInput } from './process.ts';
import type { CallRecorder, RejectedAnswer, ExecutorAdapter, ExecutorChild, ExecutorRequest, ExecutorResponse, ExecutorTools, Looks, RenewalAnswer, RenewalReading, RenewRequest, RenewResult, SpawnOptions, TryoutResponse, TryoutTokens, TryoutTools } from './adapter.ts';
import type { UsePage } from './page-tools.ts';
import { answerTo, checkTool, controlOptions, openingLines, pageTools, TOOL_LIMIT_VARIABLE, toolsTaken, type ServedTool } from './claude-control.ts';
import { NO_OWN_LOGIN } from './claude-login.ts';
import { claudeTable, claudeWorkEfforts, lighterThan, lookChoices, strongerThan, weakerThanWork, type LookWish } from './looks.ts';
import { masked, maskedError } from './masking.ts';
import { count as factCount, readModels, type UsageFacts } from './usage-facts.ts';
import {
  AnswerError,
  ASKING_FOR_MORE,
  checksSection,
  earlierSection,
  goesOnSection,
  CLAUDE_TOOL_WORDS,
  commandOutcomesSection,
  commandsSystem,
  contextSection,
  failureKindIn,
  keptRequest,
  CHOICES,
  INTAKE_ASKS,
  INTAKE_SCHEMA,
  isRecord,
  JUDGE_COMMANDS_SCHEMA,
  judgeBrief,
  limitsSection,
  objectionsSection,
  orderSection,
  parserAnswer,
  PROPOSAL_RULES,
  returnedSection,
  runnableSection,
  ROLE_SCHEMAS,
  roleBrief,
  roleSystem,
  section,
  shared,
  outcomesOf,
  text,
  toResponse,
  WORK_SCHEMA,
  bullets,
} from './brief.ts';
import {
  PHASE_OF,
  changedByCorrection,
  parseJudgeCommands,
  parseRoleResponse,
  type ArbiterTools,
  type ArbitrateRequest,
  type ArbitrateResponse,
  type CommandOutcome,
  type JudgeCommand,
  type JudgeRequest,
  type JudgeResponse,
  type JudgeTools,
  type NegotiateRequest,
  type NegotiateResponse,
  type ResolveRequest,
  type ResolveResponse,
  type RoleFailure,
  type RoleRequest,
  type RoleResponse,
  type RoleTools,
} from './roles.ts';

export { INTAKE_SCHEMA, WORK_SCHEMA };

export const CLAUDE_CODE = 'claude-code';

// The host the agent calls its model at. A wall lets it reach this and nothing else.
export const CLAUDE_CODE_HOSTS: readonly string[] = ['api.anthropic.com'];

// The hosts the renewal of the login reaches: the one the program renews at, and the model's, which it must be
// able to reach so that the call ends by itself with "no such model" (trial 4).
export const CLAUDE_CODE_RENEWAL_HOSTS: readonly string[] = ['platform.claude.com', 'api.anthropic.com'];

// The variable that says where the program keeps its login. The service sets it to Vigivela's own login
// directory (claude-login.ts) and never passes its own value on; behind a wall the program gets it besides
// the few every process gets.
export const CLAUDE_CODE_INHERIT: readonly string[] = ['CLAUDE_CONFIG_DIR'];

// The variable that says where the program keeps its temporary files. On a
// Mac it uses /tmp without it, whatever TMPDIR says, and ends at its start
// when it cannot make a directory there.
export const CLAUDE_CODE_TEMP: readonly string[] = ['CLAUDE_CODE_TMPDIR'];

// What the agent's process needs from outside a wall to work at all: its
// model's host, its own program, and its login, where the program keeps it.
// The login is named by its path and shown read-only; neither this adapter
// nor the service opens it. Behind a wall the agent cannot renew a login
// that ran out (the host it would ask is not among those it may reach), so
// it can only use it.
export function claudeCodeNeeds(env: NodeJS.ProcessEnv, program: string): Required<Pick<SpawnOptions, 'hosts' | 'read' | 'inherit' | 'temp'>> {
  const own = text(env.CLAUDE_CONFIG_DIR) ?? join(text(env.HOME) ?? homedir(), '.claude');
  let real = program;
  try {
    real = realpathSync(program);
  } catch {
    // Left as named: the wall says that it cannot start it.
  }
  return { hosts: CLAUDE_CODE_HOSTS, read: [real, join(own, '.credentials.json')], inherit: CLAUDE_CODE_INHERIT, temp: CLAUDE_CODE_TEMP };
}

// The agent's tools. It reads at intake and edits files during work. It runs
// no commands: where no wall is in force a command would run as the user.
export const CLAUDE_CODE_TOOLS = {
  intake: ['Read', 'Glob', 'Grep'],
  execute: ['Read', 'Glob', 'Grep', 'Edit', 'Write'],
} as const;

// What the agent is given for a judging role: the evaluator at negotiation and the resolver read the
// project through the program's own tools, in the read-only view the service gives; the arbiter has
// none, and starts in an empty directory.
export const CLAUDE_CODE_ROLE_TOOLS = {
  negotiate: ['Read', 'Glob', 'Grep'],
  judge: ['Read', 'Glob', 'Grep'],
  resolve: ['Read', 'Glob', 'Grep'],
  arbitrate: [],
} as const;

// What a role's process is started with besides what a work call's is: no settings of the project
// (a worker may have left some in the view), no servers but the service's own (none), and the
// most turns one role call may take (R10: 12 model requests; the program counts turns).
export const CLAUDE_CODE_ROLE_TURNS = 12;
// The same where the evaluator goes through a page, one step in a turn.
export const CLAUDE_CODE_PAGE_TURNS = 100;
// The first run of a judgment only names commands: 6 turns. The run that judges has a role's 12, since it also looks beyond
// the criteria: with 6, two of the first eight live judgments ended at the cap with no answer (2026-12-23).
export const CLAUDE_CODE_COMMANDS_TURNS = 6;
// A correction run (an answer the service could not read, asked for once more): no tools, so few turns.
export const CLAUDE_CODE_CORRECTION_TURNS = 4;
const CORRECTION_LIMIT_MS = 300_000;
const roleOptions = (turns: number): string[] => ['--setting-sources', 'user', '--strict-mcp-config', '--max-turns', String(turns)];
const ROLE_OPTIONS = roleOptions(CLAUDE_CODE_ROLE_TURNS);
// The effort of a call for the work, where one is asked for.
const effortOptions = (tools: { readonly effort?: string }): string[] => (tools.effort === undefined ? [] : ['--effort', tools.effort]);

// What a try-out says to the program, and the most turns it may take: one, with no tools. It asks for one fixed
// word and nothing else: a request for notes, reasoning or an explanation was refused by the program's default
// model as a request for its reasoning (kb/wiki/lessons/subscription-login.md).
export const TRYOUT_PROMPT = 'Reply with the single word: ready';
export const CLAUDE_CODE_TRYOUT_TURNS = 1;

const CAPABILITIES = ['workspace.write'] as const;
const PROBE_TIMEOUT_MS = 15_000;
// A probe made for `prepare` serves the call that follows it.
const PROBE_FRESH_MS = 5_000;
const DETAIL_CHARS = 600;

// --- What is installed, and who pays --------------------------------------------------

export interface ClaudeCodeHost {
  // ready: installed and logged in. unavailable: installed, but it did not answer as expected.
  status: 'ready' | 'not_installed' | 'login_required' | 'unavailable';
  program: string | null;
  version: string | null;
  // Who pays for the agent's model calls, as the program reports it: for
  // example `subscription:max` or `api_key:ANTHROPIC_API_KEY` (the name of
  // where the key comes from, never the key). Null when it is not known.
  billingSource: string | null;
  detail: string | null;
}

export type ClaudeCodeProbe = () => Promise<ClaudeCodeHost>;

interface Ran {
  code: number | null;
  stdout: string;
  stderr: string;
  failed: string | null;
}

function runBriefly(program: string, args: string[], env: NodeJS.ProcessEnv): Promise<Ran> {
  return new Promise((resolve) => {
    execFile(program, args, { cwd: tmpdir(), env, timeout: PROBE_TIMEOUT_MS, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) return resolve({ code: 0, stdout, stderr, failed: null });
      const code = typeof error.code === 'number' ? error.code : null;
      // The cause in a word. The error's own message repeats the command line, with the program's directory.
      const cause = error.killed ? `no answer within ${PROBE_TIMEOUT_MS / 1000} s` : typeof error.code === 'string' ? error.code : 'it could not be run';
      resolve({ code, stdout, stderr, failed: code === null ? cause : null });
    });
  });
}

function isExecutable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export const short = (value: string): string => (value.length > DETAIL_CHARS ? `${value.slice(0, DETAIL_CHARS)}…` : value);
export { masked };
// Names only: a field of the status that could hold more is not carried over.
const label = (value: unknown): string | null => {
  const s = text(value);
  return s !== null && /^[A-Za-z0-9_.-]{1,64}$/.test(s) ? s : null;
};

// Who pays, from the program's own status. Only these fields are read; the
// account's name, address and organization are not.
export function billingSourceOf(status: Record<string, unknown>): string | null {
  const method = label(status.authMethod);
  if (method === null) return null;
  const provider = label(status.apiProvider);
  const via = provider !== null && provider !== 'firstParty' ? `@${provider}` : '';
  if (method === 'claude.ai') return `subscription:${label(status.subscriptionType) ?? 'unknown'}${via}`;
  if (method === 'api_key') return `api_key:${label(status.apiKeySource) ?? 'unknown'}${via}`;
  return `${method}${via}`;
}

// The field of the program's status that names the account it is logged in to: the account's address. Its organization
// ("orgName") is not it: many accounts share one.
const ACCOUNT_FIELD = 'email';

// The keyed fingerprint of the account each host found ready was logged in to (accountFingerprint in core/paths.ts),
// kept beside the host rather than in it: what the probe found is shown with the service's executors, and the
// fingerprint is for the records of the calls alone.
const fingerprints = new WeakMap<ClaudeCodeHost, string>();

// The account's address is read here only to make its fingerprint, and is not kept.
function fingerprintOf(status: Record<string, unknown>, keyPath: string | null): string | null {
  const account = status[ACCOUNT_FIELD];
  if (keyPath === null || typeof account !== 'string' || account === '') return null;
  return accountFingerprint(account, keyPath);
}

// Where the key of the fingerprints is for the service of this environment; null where its state directory is not known.
function accountKeyPathFor(env: NodeJS.ProcessEnv): string | null {
  try {
    return accountKeyPathOf(stateDirOf(env));
  } catch {
    return null;
  }
}

// Find the program in the service's environment and ask it what it is and who
// pays. `VIGIVELA_CLAUDE` names the program; without it, `claude` on the PATH.
// `asked` is the environment the program is asked in: the one its calls get,
// which behind a wall holds fewer variables than the service's own. A
// variable can change who pays, so the answer must come from the same ones.
// `loginAsFile`: the agent will run behind a wall that shows it its login
// only as a file (the Mac wall, which closes the keychain). A program that
// says it is logged in while there is no such file keeps its login where
// the wall closes it, and is not started: behind the wall it would find no
// login and end with a message that misleads the owner.
// `accountKey`: the file of the key the account's fingerprint is made with; by default the one in the state directory of
// `env`, the service's.
export async function probeClaudeCode(env: NodeJS.ProcessEnv, asked: NodeJS.ProcessEnv = env, options: { loginAsFile?: boolean; accountKey?: string | null } = {}): Promise<ClaudeCodeHost> {
  const named = text(env.VIGIVELA_CLAUDE);
  let program: string | null;
  if (named !== null) {
    if (!isAbsolute(named) || !isExecutable(named)) {
      return { status: 'not_installed', program: null, version: null, billingSource: null, detail: 'VIGIVELA_CLAUDE names a path that is not a program the service can start.' };
    }
    program = named;
  } else {
    program = findProgram('claude', env.PATH);
    if (program === null) {
      return { status: 'not_installed', program: null, version: null, billingSource: null, detail: 'Claude Code (the program "claude") is not on the PATH of the service.' };
    }
  }
  const unavailable = (version: string | null, detail: string): ClaudeCodeHost => ({ status: 'unavailable', program, version, billingSource: null, detail });
  // A detail is kept on an order that waits, so it names the program without its directory.
  const name = basename(program);
  const told = await runBriefly(program, ['--version'], asked);
  const version = /^(\d+\.\d+\.\d+[^\s]*)/.exec(told.stdout.trim())?.[1] ?? null;
  if (told.code !== 0 || version === null) return unavailable(null, `"${name} --version" did not answer with a version${told.failed ? ` (${told.failed})` : ''}.`);
  const answer = await runBriefly(program, ['auth', 'status', '--json'], asked);
  let status: unknown;
  try {
    status = JSON.parse(answer.stdout);
  } catch {
    status = null;
  }
  // The answer is not repeated in the message: it holds the account's details.
  if (!isRecord(status)) return unavailable(version, `"${name} auth status --json" did not answer with its status${answer.failed ? ` (${answer.failed})` : ''}.`);
  if (status.loggedIn !== true) {
    return { status: 'login_required', program, version, billingSource: null, detail: "Claude Code is not logged in with Vigivela's own login: it is missing or has ended; run \"vigivela login\" to sign in." };
  }
  if (options.loginAsFile === true && !existsSync(claudeCodeNeeds(env, program).read[1] ?? '')) {
    return {
      status: 'login_required',
      program,
      version,
      billingSource: null,
      detail: "Claude Code is not logged in with Vigivela's own login: it says it is logged in, but Vigivela has no login file for it, and a login in the macOS keychain cannot be reached behind the wall; run \"vigivela login\" to sign in.",
    };
  }
  const billingSource = billingSourceOf(status);
  if (billingSource === null) return unavailable(version, 'Claude Code is logged in, but its status does not say how (no "authMethod"), so who pays is not known.');
  const host: ClaudeCodeHost = { status: 'ready', program, version, billingSource, detail: null };
  const fingerprint = fingerprintOf(status, options.accountKey === undefined ? accountKeyPathFor(env) : options.accountKey);
  if (fingerprint !== null) fingerprints.set(host, fingerprint);
  return host;
}

// The fingerprint of the account a host found ready was logged in to; null where its status named none or there was no key.
export function accountFingerprintOf(host: ClaudeCodeHost): string | null {
  return fingerprints.get(host) ?? null;
}

// What stops a run after a renewal: the failure kind and its words, whether the hold is the cause, and what the
// renewal used (for a try-out's record; an order's usage is the service's to record).
interface Stop {
  reason: 'login' | 'billing';
  detail: string;
  hold: boolean;
  usage: UsageEntry[];
}

const RENEWED_RETRY = `Claude Code's login was refused during the run. Vigivela renewed it, so the call is tried again; if this lasts, the login may have ended: run "vigivela login" to sign in again.`;

const heldWhere = (by: RenewResult['heldBy']): string =>
  by === null ? '' : by.orderId !== null ? ` (set in order ${by.orderId})` : by.tryoutId !== null ? ` (set in try-out ${by.tryoutId})` : by.canaryRunId != null ? ` (set in canary run ${by.canaryRunId})` : '';

// Where the outcome of a renewal means the run is not made: the login has ended, or it is held because a renewal reached a model.
function stopOf(result: RenewResult): Stop | null {
  switch (result.outcome) {
    case 'login_ended':
      return { reason: 'login', detail: NO_OWN_LOGIN, hold: false, usage: [] };
    case 'reached_model':
      return {
        reason: 'billing',
        detail: `A renewal of Claude Code's login reached a model${heldWhere(result.heldBy)}, so the run was not started and the login is held: the renewal is not made again until a person retries.`,
        hold: true,
        usage: result.usage,
      };
    case 'held':
      return { reason: 'billing', detail: `Claude Code's login is held${heldWhere(result.heldBy)}: an earlier renewal of it reached a model, and no renewal is made until a person retries or runs the try-out.`, hold: true, usage: [] };
    default:
      return null;
  }
}

// --- The renewal of the login ---------------------------------------------------------------

// The model name of no provider: the call cannot reach a model, and the program renews its login before it fails.
export const RENEWAL_MODEL = 'vigivela-renewal-not-a-model';
export const RENEWAL_LIMIT_SECONDS = 60;
const RENEWAL_VARIABLE = 'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC';
// The authentication failures in a row after which the login counts as ended, however the status answers.
export const RENEWAL_FAILURES_TO_END = 3;
// What a Mac's wall closes to the renewal besides what it closes to every process: the keychain's services and
// the authorization service, so that no dialog comes up and the login stays a file.
export const RENEWAL_CLOSE_SERVICES: readonly string[] = [
  'com.apple.securityd.*',
  'com.apple.authd',
  'com.apple.security.agent',
  'com.apple.security.agent.login',
  'com.apple.security.authhost',
  'com.apple.security.authtrampoline',
  'com.apple.UNCUserNotification',
  'com.apple.UNCUserNotification.agent',
  'com.apple.CoreAuthentication.*',
  'com.apple.LocalAuthentication.*',
  'com.apple.windowserver*',
];

const quoted = (text: string): string => JSON.stringify(text);

// The filters that close one service to a process: as a global name and as an XPC service name; a name that ends
// in "*" by its prefix. The same as the wall's own (src/engine/sandbox-runtime.ts).
function closedServiceFilters(name: string): string {
  return name.endsWith('*')
    ? `(global-name-prefix ${quoted(name.slice(0, -1))}) (xpc-service-name-prefix ${quoted(name.slice(0, -1))})`
    : `(global-name ${quoted(name)}) (xpc-service-name ${quoted(name)})`;
}

// On a Mac, the profile that the provider's own sign-in runs under: everything is allowed except what would put
// the login in the keychain. The services of the keychain and of authorization are closed, and the last rule
// refuses writes under `Library/Keychains` of the real home, so the login is kept as a file. No limit on the
// network: the owner is there, and this is the provider's own sign-in. `homes`: the home as it is named and as it
// really is.
export function keychainClosedProfile(homes: readonly string[], services: readonly string[]): string {
  const keychains = [...new Set(homes)].map((home) => `(subpath ${quoted(`${home.replace(/\/+$/, '')}/Library/Keychains`)})`);
  return [
    '(version 1)',
    '(allow default)',
    `(deny mach-lookup ${[...new Set(services)].map(closedServiceFilters).join(' ')})`,
    `(deny file-write* file-write-create file-write-unlink file-write-data ${keychains.join(' ')})`,
    '',
  ].join('\n');
}

// The command of the renewal, program first. No tools, no session, no servers, and a model no provider ships.
export function renewalCommand(program: string): string[] {
  return [program, '-p', '--safe-mode', '--strict-mcp-config', '--setting-sources', 'user', '--tools', '', '--no-session-persistence', '--output-format', 'json', '--model', RENEWAL_MODEL, 'Reply with OK'];
}

// What the renewal's one result says, as far as it is a result at all.
function renewalResult(answer: RenewalAnswer): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(answer.stdout);
    return isRecord(parsed) && parsed.type === 'result' ? parsed : null;
  } catch {
    return null;
  }
}

const MODEL_USAGE_TOKENS = ['inputTokens', 'outputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'] as const;

// What the result's `modelUsage` (one entry per model) holds: any token or cost counts, and the tokens are summed.
function modelUsageOf(result: Record<string, unknown>): { any: boolean; input: number; output: number } {
  const per = isRecord(result.modelUsage) ? Object.values(result.modelUsage).filter(isRecord) : [];
  const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0);
  let any = false;
  let input = 0;
  let output = 0;
  for (const entry of per) {
    const tokens = MODEL_USAGE_TOKENS.reduce((sum, key) => sum + num(entry[key]), 0);
    if (tokens > 0 || num(entry.costUSD) > 0) any = true;
    input += num(entry.inputTokens) + num(entry.cacheReadInputTokens) + num(entry.cacheCreationInputTokens);
    output += num(entry.outputTokens);
  }
  return { any, input, output };
}

const spent = (result: Record<string, unknown>): boolean => {
  const usage = isRecord(result.usage) ? result.usage : {};
  const tokens = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens'].some((key) => typeof usage[key] === 'number' && (usage[key] as number) > 0);
  return tokens || (typeof result.total_cost_usd === 'number' && result.total_cost_usd > 0) || modelUsageOf(result).any;
};

// What a renewal that reached a model used: the result's `usage`, or where it has none, what `modelUsage` adds up to.
function renewalCounts(result: Record<string, unknown>): Pick<UsageEntry, 'inputTokens' | 'outputTokens' | 'totalTokens'> {
  const own = counts(result);
  if (own.totalTokens !== null && own.totalTokens > 0) return own;
  const per = modelUsageOf(result);
  return per.any ? { inputTokens: per.input, outputTokens: per.output, totalTokens: per.input + per.output } : own;
}

// Anything that shows the call reached a model: exit 0, an answer that is not an error, any usage, any cost.
function reachedModel(answer: RenewalAnswer, result: Record<string, unknown> | null): boolean {
  if (answer.exitCode === 0) return true;
  if (result === null) return false;
  return result.is_error !== true || spent(result);
}

// The unknown-model error, as the program ends the call: exit 1, an error result, 404, no usage and no cost.
export function renewalExpected(answer: RenewalAnswer): boolean {
  if (answer.timedOut || answer.exitCode !== 1) return false;
  const result = renewalResult(answer);
  return result !== null && result.is_error === true && result.api_error_status === 404 && !spent(result);
}

const refusedLogin = (answer: RenewalAnswer, result: Record<string, unknown> | null): boolean => {
  const status = result === null ? null : count(result.api_error_status);
  if (status === 401 || status === 403) return true;
  const words = `${result === null ? '' : (text(result.result) ?? '')} ${answer.stderr}`;
  return status === 400 && /invalid_grant/.test(words);
};

// The outcome of one renewal. Pure: it opens no file and starts nothing. `before` is how many renewals just before
// this one failed with an authentication error in a row.
export function readRenewal(answer: RenewalAnswer, before: number, source: string): RenewalReading {
  const result = renewalResult(answer);
  if (!answer.timedOut && reachedModel(answer, result)) {
    const entry: UsageEntry = { callId: `${CLAUDE_CODE}:renewal:${randomUUID().slice(0, 8)}`, phase: 'renewal', source, ...renewalCounts(result ?? {}), ...(result === null ? { ...NO_FACTS, end: 'no_result' as const } : factsOf(result)) };
    return { outcome: 'reached_model', authFailure: false, usage: [entry] };
  }
  if (renewalExpected(answer)) return { outcome: answer.loginChanged ? 'renewed' : 'current', authFailure: false, usage: [] };
  const authFailure = !answer.timedOut && refusedLogin(answer, result);
  if (answer.loggedIn === false) return { outcome: 'login_ended', authFailure, usage: [] };
  if (authFailure && before + 1 >= RENEWAL_FAILURES_TO_END) return { outcome: 'login_ended', authFailure, usage: [] };
  return { outcome: 'failed', authFailure, usage: [] };
}

// --- The executor -------------------------------------------------------------------

export interface ClaudeCodeSettings {
  // The model to ask for; null leaves the program's own default.
  model: string | null;
  // The billing source the owner saw when they chose the executor.
  billingSource: string;
  // The limits proposed for each order. They are the owner's, not the agent's.
  budget: Budget;
  // How long one call may take before the service stops the agent.
  callTimeoutSeconds: number;
  // The model the owner named for the planning, of which `planner()` makes an adapter.
  planningModel?: string | null;
  // The owner lets a lighter model do clear work: `lighter()` makes its adapter.
  lighterWork?: true;
  // The owner lets a stronger model do large work: `stronger()` makes its adapter.
  strongerWork?: true;
  // Set where the model above is named for a part of the order (a second look, the planning, the work in place of the usual one): it is asked for and no
  // other is taken in its place, with this effort.
  named?: { effort: string | null };
}

// The limit of one call in seconds: the executor's own, or a drill's shorter one (the test time `call_limit_ms`, honored
// only with the stand-in of Claude Code or the scripted executor), so that a drill shows the limit without sitting out
// whole seconds of it. The deadlines of work, role calls and judgment read `callTimeoutSeconds`, so the service applies
// this where it makes the adapter; a try-out is given its limit by the caller (src/service/tryout.ts), which applies it too.
export function callLimitSeconds(seconds: number, env: NodeJS.ProcessEnv): number {
  const ms = testTimes(env).call_limit_ms;
  return ms === undefined ? seconds : Math.min(seconds, ms / 1000);
}

// Without it the program may answer with another model where the one asked for is not to be had.
const NO_OTHER_MODEL = 'CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK';

export class ClaudeCodeExecutor implements ExecutorAdapter {
  readonly name = CLAUDE_CODE;
  readonly capabilities: readonly string[] = CAPABILITIES;
  readonly writes = 'work_copy' as const;
  // Set where the model is named for a part of the order. Every other call has always been on record as `default`, and a project's canary run speaks for
  // the evaluator of that name.
  readonly model?: string;
  private readonly settings: ClaudeCodeSettings;
  private readonly probe: ClaudeCodeProbe;
  private readonly clock: () => number;
  private readonly env: NodeJS.ProcessEnv;
  private host: { found: ClaudeCodeHost; at: number } | null = null;

  // `env` is the service's environment: it says where the program keeps its login.
  constructor(settings: ClaudeCodeSettings, probe: ClaudeCodeProbe, clock: () => number = Date.now, env: NodeJS.ProcessEnv = process.env) {
    this.settings = settings;
    if (settings.named !== undefined && settings.model !== null) this.model = settings.model;
    this.probe = probe;
    this.clock = clock;
    this.env = env;
  }

  // The version of the program as last found; "unknown" before it was looked for or when it is not installed.
  get usageSource(): string {
    return `${CLAUDE_CODE}:${this.settings.billingSource}`;
  }

  get version(): string {
    return this.host?.found.version ?? 'unknown';
  }

  // The keyed fingerprint of the account the program was logged in to when it was last looked at (the audit trail):
  // null before it was looked at, and where its status named no account or no key could be made.
  get accountFingerprint(): string | null {
    return this.host ? accountFingerprintOf(this.host.found) : null;
  }

  async prepare(): Promise<void> {
    this.host = { found: await this.probe(), at: this.clock() };
  }

  private async currentHost(): Promise<ClaudeCodeHost> {
    if (this.host === null || this.clock() - this.host.at > PROBE_FRESH_MS) await this.prepare();
    const host = this.host?.found;
    if (!host) throw new Error('Claude Code was not looked for.');
    // The next call asks again.
    this.host = this.host ? { found: this.host.found, at: Number.NEGATIVE_INFINITY } : null;
    return host;
  }

  // The program that may be started for a call, and the source its usage names; or why none is. Who pays is
  // asked each time (a fresh probe), and the program is not started where it is not who the owner chose.
  private async ready(): Promise<{ program: string; source: string } | Extract<ExecutorResponse, { kind: 'unavailable' }>> {
    const host = await this.currentHost();
    const unavailable = (reason: Extract<ExecutorResponse, { kind: 'unavailable' }>['reason'], detail: string): Extract<ExecutorResponse, { kind: 'unavailable' }> => ({ kind: 'unavailable', reason, detail, usage: [] });
    if (host.status === 'not_installed') return unavailable('not_installed', host.detail ?? 'Claude Code is not installed.');
    if (host.status === 'login_required') return unavailable('login', host.detail ?? 'Claude Code is not logged in.');
    if (host.status !== 'ready' || host.program === null || host.billingSource === null) return unavailable('other', host.detail ?? 'Claude Code did not answer as expected.');
    if (host.billingSource !== this.settings.billingSource) {
      return unavailable(
        'billing',
        `Claude Code would now be paid for by ${host.billingSource}; this project's executor was chosen with ${this.settings.billingSource}. The agent was not started. Restore that billing source, or choose the executor again to agree to the new one (vigivela config executor ${CLAUDE_CODE}).`,
      );
    }
    return { program: host.program, source: `${CLAUDE_CODE}:${host.billingSource}` };
  }

  // --- The renewal of the login, before a run -------------------------------------------

  // The renewal applies only where a subscription pays and the service offers it (a wall of the right kind, a login of Vigivela's own).
  private renewOf(tools: object): ExecutorTools['renew'] | undefined {
    if (!this.settings.billingSource.startsWith('subscription:')) return undefined;
    return (tools as { renew?: ExecutorTools['renew'] }).renew;
  }

  private renewalRequest(program: string, source: string): RenewRequest {
    const needs = claudeCodeNeeds(this.env, program);
    return {
      argv: renewalCommand(program),
      limitSeconds: RENEWAL_LIMIT_SECONDS,
      options: { hosts: CLAUDE_CODE_RENEWAL_HOSTS, read: [needs.read[0] ?? program], inherit: [...CLAUDE_CODE_INHERIT, RENEWAL_VARIABLE], temp: CLAUDE_CODE_TEMP, closeServices: RENEWAL_CLOSE_SERVICES, refuseKeychainWrites: true },
      env: { [RENEWAL_VARIABLE]: '1' },
      statusArgv: [program, 'auth', 'status', '--json'],
      programVersion: this.host?.found.version ?? null,
      expected: renewalExpected,
      read: (answer, before) => readRenewal(answer, before, source),
    };
  }

  // Before a run: renew. A call that must not go on is returned as what stops it; null where the run is made.
  private async renewBefore(renew: ExecutorTools['renew'] | undefined, ready: { program: string; source: string }): Promise<Stop | null> {
    if (renew === undefined) return null;
    const result = await renew(this.renewalRequest(ready.program, ready.source));
    return result === null ? null : stopOf(result);
  }

  // A run that failed as `login`: renew once more. What follows is the renewal's outcome (design § 3).
  private async afterLoginFailure(refused: Extract<ExecutorResponse, { kind: 'unavailable' }>, renew: ExecutorTools['renew'] | undefined, ready: { program: string; source: string }): Promise<{ response: Failed; usage: UsageEntry[] }> {
    if (renew === undefined) return { response: refused, usage: [] };
    const result = await renew(this.renewalRequest(ready.program, ready.source));
    if (result === null || result.outcome === 'current') return { response: refused, usage: [] };
    const stop = stopOf(result);
    if (stop !== null) return { response: { kind: 'unavailable', reason: stop.reason, detail: stop.detail, usage: refused.usage, ...(stop.hold ? { hold: true as const } : {}) }, usage: stop.usage };
    return { response: { kind: 'error', message: RENEWED_RETRY, retryable: true, usage: refused.usage }, usage: [] };
  }

  // The options every call of the program has, a work call's and a role's: the tools it may use and the schema of its answer.
  // A call that asks for no structured answer (a try-out) gives no schema.
  private argvFor(program: string, toolNames: readonly string[], schema: unknown | null, more: readonly string[] = []): string[] {
    return [
      program,
      '-p',
      // No instruction files, hooks, plugins or servers of the machine's user:
      // what the agent knows of the project is what the service selected and
      // what it reads in the project.
      '--safe-mode',
      '--tools',
      toolNames.join(','),
      // Edits inside its working directory need no question; anything else it
      // would ask about is refused, since nobody is there to answer.
      '--permission-mode',
      'acceptEdits',
      '--permission-prompts',
      'none',
      // One JSON object per line; the program requires --verbose for it.
      '--output-format',
      'stream-json',
      '--verbose',
      ...(schema === null ? [] : ['--json-schema', JSON.stringify(schema)]),
      '--no-session-persistence',
      ...(this.settings.model === null ? [] : ['--model', this.settings.model]),
      ...(this.settings.named?.effort ? ['--effort', this.settings.named.effort] : []),
      ...more,
    ];
  }

  // Start the program once with `prompt` as its input and wait for it, in the time one call may take.
  // `stopped` says why there is no output to read: the service stopped the call, or it ran out of time.
  //
  // `input` is the text the program is given on its standard input and the copy the service keeps of it (each document
  // given as context in place of its path and digest), with the call's recorder: the run is told to it once the program
  // started, and so is what the agent did, line by line (the audit trail, slice 3).
  private async start(
    spawn: ExecutorTools['spawn'],
    argv: string[],
    input: Input,
    program: string,
    signal: AbortSignal,
    clock: CallClock,
    // The most this run may take, where that is less than the call has left.
    mostMs = Number.POSITIVE_INFINITY,
  ): Promise<({ exit: { code: number | null; signal: string | null; stdout: string; stderr: string } } & Taken) | { stopped: Extract<ExecutorResponse, { kind: 'error' }>; late: boolean } | { refused: Extract<ExecutorResponse, { kind: 'unavailable' }> }> {
    const limitMs = Math.max(0, Math.min(mostMs, clock.left()));
    // Standard output arrives line by line and is not kept as it came: of a stream only the last result and the last
    // refusing limit event are, and the steps of the agent are told to the call's recorder (what it said, the tools it
    // called, and of what a tool returned only its size): what the agent read belongs to no log, record or message.
    let resultLine: string | null = null;
    let eventLine: string | null = null;
    const { record, tools } = input;
    let taken: boolean | null = null;
    // The program's standard input, once it runs, and what is to be written on it until then.
    let open: ChildInput | null = null;
    const waiting: string[] = [];
    const write = (text: string): void => void (open === null ? waiting.push(text) : open.write(text));
    // Steps that came before the run was told (the program writes as soon as it starts).
    const early: CallStep[] = [];
    let told = false;
    const tell = (step: CallStep): void => {
      if (record === undefined) return;
      if (told) record.step(step);
      else early.push(step);
    };
    const onLine = (text: string): void => {
      const wanted = text.includes('"result"') || text.includes('rate_limit_event');
      const did = record !== undefined && (text.includes('"assistant"') || text.includes('"user"'));
      const asks = tools !== undefined && (text.includes('"control_request"') || text.includes('"init"'));
      if (!wanted && !did && !asks) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      if (!isRecord(parsed)) return;
      if (did) for (const step of stepsOfLine(parsed)) tell(step);
      if (tools !== undefined) {
        taken ??= toolsTaken(parsed, tools);
        void answerTo(parsed, tools).then((answer) => { if (answer !== null) write(answer); });
      }
      if (parsed.type === 'result') {
        resultLine = text;
        // The program waits for more on its open input, and there is no more.
        open?.close();
      }
      else if (isRefusingEvent(parsed)) eventLine = text;
    };
    let child: ExecutorChild;
    try {
      const needs = claudeCodeNeeds(this.env, program);
      const set = { ...(this.settings.named ? { [NO_OTHER_MODEL]: '1' } : {}), ...(tools ? { [TOOL_LIMIT_VARIABLE]: String(limitMs) } : {}) };
      child = await spawn(tools ? [...argv, ...controlOptions(tools)] : argv, {
        ...(tools ? { stdin: openingLines(input.text), keepInput: true as const } : { stdin: input.text }),
        onLine,
        ...needs,
        ...(Object.keys(set).length > 0 ? { inherit: [...needs.inherit, ...Object.keys(set)], environment: set } : {}),
      });
      open = child.input ?? null;
      for (const text of waiting.splice(0)) open?.write(text);
      // Its result may have come before its input was known here.
      if (resultLine !== null) open?.close();
    } catch (error) {
      if (error instanceof WallRefusal) return { refused: { kind: 'unavailable', reason: 'confinement', detail: error.message, usage: [] } };
      throw error;
    }
    // The program has its input: the run is kept from here, whatever comes of it.
    if (record !== undefined) {
      record.sent(input.kept);
      told = true;
      for (const step of early.splice(0)) record.step(step);
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // A stop that fails leaves the process to the service, which ends it with the call.
      child.stop().catch(() => {});
    }, limitMs);
    let exit;
    try {
      exit = await child.exited;
    } finally {
      clearTimeout(timer);
    }
    // What a spawn that does not split its output handed over whole.
    if (record !== undefined && exit.stdout !== '') {
      for (const line of exit.stdout.split('\n')) {
        if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
        try {
          const parsed: unknown = JSON.parse(line);
          if (isRecord(parsed)) for (const step of stepsOfLine(parsed)) tell(step);
        } catch {
          // Not a line of the stream.
        }
      }
    }
    if (signal.aborted) return { stopped: { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage: [] }, late: false };
    if (timedOut) {
      return { stopped: { kind: 'error', message: lateWords(clock), retryable: false, usage: [] }, late: true };
    }
    // The kept lines, then what the program handed over whole (a spawn that does not split its output).
    const stdout = [eventLine, resultLine, exit.stdout].filter((part): part is string => part !== null && part !== '').join('\n');
    return { exit: { ...exit, stdout }, taken };
  }

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    const ready = await this.ready();
    if ('kind' in ready) return ready;
    const intake = request.purpose === 'intake';
    const renew = this.renewOf(tools);
    const stop = await this.renewBefore(renew, ready);
    if (stop !== null) return { kind: 'unavailable', reason: stop.reason, detail: stop.detail, usage: [], ...(stop.hold ? { hold: true as const } : {}) };
    const schema = intake ? INTAKE_SCHEMA : WORK_SCHEMA;
    const argv = this.argvFor(ready.program, intake ? CLAUDE_CODE_TOOLS.intake : CLAUDE_CODE_TOOLS.execute, schema, effortOptions(tools));
    // One deadline for the whole call, from the start of its first run.
    const clock = callClock(callSeconds(this.settings.callTimeoutSeconds, tools));
    const prompt = intake ? intakePrompt : workPrompt;
    const spawn: ExecutorTools['spawn'] = (a, o) => tools.spawn(a, o);
    const inputOf = (asked: ExecutorRequest): Input => ({ text: prompt(asked), kept: prompt(keptRequest(asked)), record: tools.record });
    const checks = !intake && request.runnable && tools.runCheck ? { runnable: request.runnable, run: tools.runCheck } : null;
    let started = await this.start(spawn, argv, { ...inputOf(request), ...(checks ? { tools: [checkTool(checks.runnable, checks.run)] } : {}) }, ready.program, signal, clock);
    if (checks && 'exit' in started && started.taken !== true) {
      // The program ended before it began (it does not know the options, say): the work is asked for as it was before there was the tool.
      if (started.taken === null && started.exit.code !== 0 && !started.exit.stdout.includes('"result"')) {
        const { runnable: _runnable, ...plain } = request;
        started = await this.start(spawn, argv, inputOf(plain), ready.program, signal, clock);
      }
      // Where the program ends so without the tool too, something else is wrong.
      if ('exit' in started && started.exit.stdout.includes('"result"')) tools.checksNotGiven?.(`Claude Code ${this.version} did not take the tool that runs the project's checks`);
    }
    if ('refused' in started) return started.refused;
    if ('stopped' in started) return withEntry(started.stopped, unfinished(usageOf({}, request, ready.source), endOfStop(started)));
    const refusal = shapeRefusal(started.exit, request, ready.source, this.settings.budget);
    if (refusal !== null) {
      // An answer whose outcome is not one of the step's has no outcome to keep: it is not corrected, and is kept.
      if (!outcomesOf(request.purpose).includes(String(refusal.answer.outcome))) {
        return { kind: 'error', message: `Claude Code's answer is not in the agreed shape: ${refusal.reason}`, retryable: false, usage: [refusal.entry], rejectedAnswers: [keep(refusal.reason, refusal.answer)] };
      }
      return this.correct(request, tools, signal, ready, renew, schema, refusal, clock);
    }
    const answered = readAnswer(started.exit, request, ready.source, this.settings.budget, this.settings.named !== undefined);
    if (answered.kind === 'unavailable' && answered.reason === 'login') return (await this.afterLoginFailure(answered, renew, ready)).response as ExecutorResponse;
    return answered;
  }

  // One correction run: the program is asked once more, with no tools, for the answer it gave with only what the
  // reason names corrected. The first answer is kept whatever comes of it.
  private async correct(
    request: ExecutorRequest,
    tools: ExecutorTools,
    signal: AbortSignal,
    first: { program: string; source: string },
    renew: ExecutorTools['renew'] | undefined,
    schema: unknown,
    refusal: ShapeRefusal,
    clock: CallClock,
  ): Promise<ExecutorResponse> {
    const kept: RejectedAnswer[] = [keep(refusal.reason, refusal.answer)];
    const withFirst = (response: Failed): ExecutorResponse => ({ ...response, usage: [refusal.entry, ...response.usage], rejectedAnswers: kept });
    if (clock.left() <= 0) return withFirst({ kind: 'error', message: lateWords(clock), retryable: false, usage: [] });
    const ready = await this.ready();
    if ('kind' in ready) return withFirst(ready);
    const stop = await this.renewBefore(renew, ready);
    if (stop !== null) return withFirst({ kind: 'unavailable', reason: stop.reason, detail: stop.detail, usage: [], ...(stop.hold ? { hold: true as const } : {}) });
    const argv = this.argvFor(ready.program, [], schema, [...effortOptions(tools), ...roleOptions(CLAUDE_CODE_CORRECTION_TURNS)]);
    const input = { text: correctionPrompt(request, refusal.answer, refusal.reason), kept: correctionPrompt(keptRequest(request), refusal.answer, refusal.reason), record: tools.record };
    const started = await this.start((a, o) => tools.spawn(a, o), argv, input, ready.program, signal, clock, CORRECTION_LIMIT_MS);
    const correctionId = `${CLAUDE_CODE}:${request.purpose}:r${request.revision}:${request.attempt}:correction`;
    if ('refused' in started) return withFirst(started.refused);
    if ('stopped' in started) return withFirst(withEntry(started.stopped, unfinished({ ...usageOf({}, request, ready.source), callId: correctionId }, endOfStop(started))));
    const result = resultOf(started.exit);
    if ('kind' in result) return withFirst(withEntry(result as Failed, unfinished({ ...usageOf({}, request, ready.source), callId: correctionId }, 'no_result')));
    const entry: UsageEntry = { ...usageOf(result, request, ready.source), callId: correctionId };
    const failed = failedResult(result, [entry], ready.source, started.exit, this.settings.named !== undefined);
    if (failed !== null) {
      if (failed.kind === 'unavailable' && failed.reason === 'login') return withFirst((await this.afterLoginFailure(failed, renew, ready)).response);
      return withFirst(failed);
    }
    const both = [refusal.entry, entry];
    const second = result.structured_output;
    if (!isRecord(second)) return { kind: 'error', message: 'Claude Code finished without the structured answer it was asked for.', retryable: false, usage: both, rejectedAnswers: kept };
    const judged = judgeAnswer(second, request, both, this.settings.budget);
    let reason: string | null = 'reason' in judged ? judged.reason : null;
    if (reason === null && second.outcome !== refusal.answer.outcome) {
      reason = `the corrected answer changed the outcome from "${String(refusal.answer.outcome)}" to "${String(second.outcome)}"`;
    }
    if (reason !== null) {
      return {
        kind: 'error',
        message: `Claude Code's answer is not in the agreed shape after one correction: ${reason}`,
        retryable: false,
        usage: both,
        rejectedAnswers: [...kept, keep(reason, second)],
      };
    }
    return { ...(judged as { response: ExecutorResponse }).response, usage: both, rejectedAnswers: kept };
  }

  // One try-out: one run of the same program, by the same path as a work call (who pays is asked first and the
  // program is not started where it is not who the owner agreed to; then the argument vector and `start`), in print
  // mode with a work call's options, no tools, one turn, only the settings of the user, no servers but the
  // service's own (none), and the prompt on its standard input. A plain answer, no schema.
  async tryout(limitSeconds: number, tools: TryoutTools, signal: AbortSignal): Promise<TryoutResponse> {
    const ready = await this.ready();
    if ('kind' in ready) return failedTryout(ready.reason, ready.detail);
    const renew = this.renewOf(tools);
    const stop = await this.renewBefore(renew, ready);
    if (stop !== null) return failedTryout(stop.reason, stop.detail, null, stop.usage);
    const argv = this.argvFor(ready.program, [], null, roleOptions(CLAUDE_CODE_TRYOUT_TURNS));
    const started = await this.start((a, o) => tools.spawn(a, o), argv, { text: TRYOUT_PROMPT, kept: TRYOUT_PROMPT, record: tools.record }, ready.program, signal, callClock(limitSeconds));
    if ('refused' in started) return failedTryout('confinement', started.refused.detail);
    if ('stopped' in started) {
      return started.late
        ? failedTryout('timeout', `Claude Code did not answer within ${limitSeconds} second(s) and was stopped.`)
        : failedTryout('error', 'The try-out was stopped by the service.');
    }
    const read = readTryout(started.exit);
    if (read.kind === 'failed' && read.failure === 'login') {
      const after = await this.afterLoginFailure({ kind: 'unavailable', reason: 'login', detail: read.detail, usage: [] }, renew, ready);
      const again = after.response;
      if (again.kind === 'error') return failedTryout('error', again.message);
      if (again.kind === 'unavailable') return failedTryout(again.reason === 'billing' ? 'billing' : 'login', again.detail, null, after.usage);
    }
    return read;
  }

  // The judging roles it plays. Each is one run of the same program, started through the role's `spawn`: the
  // evaluator at negotiation and the resolver in the read-only view of the project, with the program's own
  // reading tools; the arbiter in an empty directory, with none. The check of who pays is a work call's.
  negotiate(request: NegotiateRequest, tools: RoleTools, signal: AbortSignal): Promise<NegotiateResponse> {
    return this.play(request, tools, signal, CLAUDE_CODE_ROLE_TOOLS.negotiate) as Promise<NegotiateResponse>;
  }

  // The resolver's share of the order's tokens is checked by the service before the call; the program is
  // not stopped at a number of tokens, and what it used is counted when it ends.
  resolve(request: ResolveRequest, tools: RoleTools, signal: AbortSignal): Promise<ResolveResponse> {
    return this.play(request, tools, signal, CLAUDE_CODE_ROLE_TOOLS.resolve) as Promise<ResolveResponse>;
  }

  arbitrate(request: ArbitrateRequest, tools: ArbiterTools, signal: AbortSignal): Promise<ArbitrateResponse> {
    return this.play(request, tools, signal, CLAUDE_CODE_ROLE_TOOLS.arbitrate) as Promise<ArbitrateResponse>;
  }

  // The evaluator at judgment: two runs of the program in one call, with the service's commands between them.
  // First the program is asked what to run (only where the owner's rules let the evaluator run commands), then the
  // service runs each command through the evaluator's own `run` (behind the wall, read-only, no network, recorded:
  // this adapter never runs one itself), then the program is given what came of them and judges. The time limit
  // covers all of it. The service validates the verdicts and counts a `pass` only for a run of this call.
  async judge(request: JudgeRequest, tools: JudgeTools, signal: AbortSignal): Promise<JudgeResponse> {
    // A look at a top level has twice the time too, also in its trial; no call has more than that.
    const clock = callClock(callSeconds(this.settings.callTimeoutSeconds, { twiceTheTime: tools.twiceTheTime === true || takesLonger(this.settings.named?.effort) }));
    const { left } = clock;
    const usage: UsageEntry[] = [];
    const renew = this.renewOf(tools);
    const report = (entry: UsageEntry): void => {
      usage.push(entry);
      tools.reportUsage(entry);
    };
    const late = (): RoleFailure => ({ kind: 'error', message: lateWords(clock), retryable: false, usage: [...usage] });
    const halted = (): RoleFailure => ({ kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage: [...usage] });
    const spawn: ExecutorTools['spawn'] = (a, o) => tools.spawn(a, o);
    const outcomes: CommandOutcome[] = [];
    let run = 1;
    if (request.mayRun) {
      const first = await this.ready();
      if ('kind' in first) return first;
      const stopFirst = await this.renewBefore(renew, first);
      if (stopFirst !== null) return { kind: 'unavailable', reason: stopFirst.reason, detail: stopFirst.detail, usage: [], ...(stopFirst.hold ? { hold: true as const } : {}) };
      const argv = this.argvFor(first.program, CLAUDE_CODE_ROLE_TOOLS.judge, JUDGE_COMMANDS_SCHEMA, roleOptions(CLAUDE_CODE_COMMANDS_TURNS));
      const started = await this.start(spawn, argv, { text: commandsPrompt(request), kept: commandsPrompt(keptRequest(request)), record: tools.record }, first.program, signal, clock);
      if ('refused' in started) return started.refused;
      if ('stopped' in started) return withEntry(started.stopped, unfinished(roleUsageOf({}, request, first.source, run), endOfStop(started)));
      let named = readCommandsAnswer(started.exit, request, first.source, run, report, this.settings.named !== undefined);
      if ('refused' in named) {
        const again = await this.correctRole(request, tools, signal, renew, JUDGE_COMMANDS_SCHEMA, named, `${run}:correction`, clock, (answer) => {
          parseJudgeCommands(answer, new Set(request.criteria.map((c) => c.criterionId)));
          return null;
        });
        if ('kind' in again) return { ...again, usage: [...usage, ...again.usage.filter((u) => !usage.some((seen) => seen.callId === u.callId))] };
        for (const entry of again.usage) if (!usage.some((seen) => seen.callId === entry.callId)) usage.push(entry);
        named = parseJudgeCommands(again.answer, new Set(request.criteria.map((c) => c.criterionId)));
      }
      if ('kind' in named) {
        if (named.kind === 'unavailable' && named.reason === 'login') return (await this.afterLoginFailure(named, renew, first)).response as JudgeResponse;
        return named;
      }
      for (const command of named) {
        if (signal.aborted) return halted();
        const seconds = Math.floor(left() / 1000);
        if (seconds < 1) return late();
        try {
          // Each command gets the time the call has left at most: a command that outlasts it ends by its own limit.
          const made = await tools.run(command.argv, { criterionId: command.criterionId, timeoutSeconds: Math.min(runSeconds(command.timeoutSeconds), seconds), leftSeconds: seconds });
          outcomes.push({ command, run: made });
        } catch (error) {
          if (signal.aborted) return halted();
          outcomes.push({ command, notRun: error instanceof Error ? error.message : String(error) });
        }
        if (left() <= 0) return late();
      }
      run = 2;
    }
    if (left() <= 0) return late();
    // Who pays is asked again before the second start, as before the first.
    const second = await this.ready();
    if ('kind' in second) return { ...second, usage: [...usage, ...second.usage] };
    const stopSecond = await this.renewBefore(renew, second);
    if (stopSecond !== null) return { kind: 'unavailable', reason: stopSecond.reason, detail: stopSecond.detail, usage: [...usage], ...(stopSecond.hold ? { hold: true as const } : {}) };
    const ask = (asked: JudgeRequest, page?: UsePage): ReturnType<ClaudeCodeExecutor['start']> => {
      const argv = this.argvFor(second.program, CLAUDE_CODE_ROLE_TOOLS.judge, ROLE_SCHEMAS.judge, page ? roleOptions(CLAUDE_CODE_PAGE_TURNS) : ROLE_OPTIONS);
      return this.start(spawn, argv, { text: judgePrompt(asked, outcomes), kept: judgePrompt(keptRequest(asked), outcomes), record: tools.record, ...(page ? { tools: pageTools(page) } : {}) }, second.program, signal, clock);
    };
    let started = await ask(request, request.page ? tools.page : undefined);
    // The program ended before it began, as one does that does not know the options: it is asked without the browser.
    if (request.page && 'exit' in started && started.taken === null && started.exit.code !== 0 && !started.exit.stdout.includes('"result"')) {
      const { page: _page, ...plain } = request;
      started = await ask(plain);
    }
    if ('refused' in started) return { ...started.refused, usage: [...usage] };
    // The first run's entry stays: the stopped run's is added to it, not put in its place.
    if ('stopped' in started) return { ...started.stopped, usage: [...usage, unfinished(roleUsageOf({}, request, second.source, run), endOfStop(started))] };
    const read = readRoleAnswer(started.exit, request, second.source, run, report, this.settings.named !== undefined);
    const answered = ('refused' in read ? await this.roleAgain(request, tools, signal, renew, read, `${run}:correction`, clock) : read) as JudgeResponse;
    // A login refused in the correction run was renewed there.
    if (!('refused' in read) && answered.kind === 'unavailable' && answered.reason === 'login') {
      const after = await this.afterLoginFailure(answered, renew, second);
      return { ...after.response, usage: [...usage, ...after.response.usage.filter((u) => !usage.some((seen) => seen.callId === u.callId))] } as JudgeResponse;
    }
    return { ...answered, usage: [...usage, ...answered.usage.filter((u) => !usage.some((seen) => seen.callId === u.callId))] } as JudgeResponse;
  }

  // Kept, so that what each learned of the program is kept between calls.
  private readonly others = new Map<string, ClaudeCodeExecutor>();

  // The same program asked for a model that is named, for a part of the order.
  private another(model: string): ClaudeCodeExecutor {
    const { planningModel: _planning, lighterWork: _lighter, strongerWork: _stronger, ...settings } = this.settings;
    const made = this.others.get(model) ?? new ClaudeCodeExecutor({ ...settings, model, named: { effort: null } }, this.probe, this.clock, this.env);
    this.others.set(model, made);
    return made;
  }

  planner(): ExecutorAdapter | null {
    const model = this.settings.planningModel;
    return !model || model === this.settings.model ? null : this.another(model);
  }

  lighter(usual: readonly string[]): Promise<ExecutorAdapter | null> {
    const model = this.settings.lighterWork ? lighterThan(this.settings.model === null ? usual : [this.settings.model], claudeTable({ mayFable: false })) : null;
    return Promise.resolve(model === null ? null : this.another(model));
  }

  // The switch is the owner's word for Fable, for the work: the looks are looked up as they are without it.
  stronger(usual: readonly string[]): Promise<ExecutorAdapter | null> {
    const model = this.settings.strongerWork ? strongerThan(this.settings.model === null ? usual : [this.settings.model], claudeTable({ mayFable: true })) : null;
    return Promise.resolve(model === null ? null : this.another(model));
  }

  workEfforts(models: readonly string[]): Promise<readonly WorkEffort[]> {
    return Promise.resolve(claudeWorkEfforts(this.settings.model, models));
  }

  // A second look is the same program asked for another model or more effort: an adapter of its own, with nothing else changed.
  async looks(wish: LookWish): Promise<Looks> {
    const table = claudeTable({ mayFable: !this.settings.billingSource.startsWith('subscription:') });
    const work = wish.work.length > 0 || this.settings.model === null ? wish.work : [this.settings.model];
    return {
      list: lookChoices({ ...wish, work }, table).map((choice) => ({
        ...choice,
        adapter: new ClaudeCodeExecutor({ ...this.settings, model: choice.model, named: { effort: choice.effort } }, this.probe, this.clock, this.env),
      })),
      weaker: (answered) => weakerThanWork(answered, work, table),
    };
  }

  // One role call: one run of the program, whose answer is the structured output, read as the model API's is.
  private async play(request: NegotiateRequest | ResolveRequest | ArbitrateRequest, tools: RoleTools | ArbiterTools, signal: AbortSignal, toolNames: readonly string[]): Promise<RoleResponse> {
    const clock = callClock(this.settings.callTimeoutSeconds);
    const ready = await this.ready();
    if ('kind' in ready) return ready;
    const renew = this.renewOf(tools);
    const stop = await this.renewBefore(renew, ready);
    if (stop !== null) return { kind: 'unavailable', reason: stop.reason, detail: stop.detail, usage: [], ...(stop.hold ? { hold: true as const } : {}) };
    const argv = this.argvFor(ready.program, toolNames, ROLE_SCHEMAS[request.purpose], ROLE_OPTIONS);
    const started = await this.start((a, o) => tools.spawn(a, o), argv, { text: rolePrompt(request), kept: rolePrompt(keptRequest(request)), record: tools.record }, ready.program, signal, clock);
    if ('refused' in started) return started.refused;
    if ('stopped' in started) return withEntry(started.stopped, unfinished(roleUsageOf({}, request, ready.source, 1), endOfStop(started)));
    const answered = readRoleAnswer(started.exit, request, ready.source, 1, (entry) => tools.reportUsage(entry), this.settings.named !== undefined);
    if ('refused' in answered) return this.roleAgain(request, tools, signal, renew, answered, '1:correction', clock);
    if (answered.kind === 'unavailable' && answered.reason === 'login') return (await this.afterLoginFailure(answered, renew, ready)).response as RoleResponse;
    return answered;
  }

  // The role's answer after one correction run, or the failed call it came to. Its usage holds the first run's too.
  private async roleAgain(request: RoleRequest, tools: RoleTools | ArbiterTools, signal: AbortSignal, renew: ExecutorTools['renew'] | undefined, first: RefusedAnswer, run: string, clock: CallClock): Promise<RoleResponse> {
    const read = (answer: Record<string, unknown>): Record<string, unknown> => ({ ...parserAnswer(request, answer, CAPABILITIES), usage: [] });
    const again = await this.correctRole(request, tools, signal, renew, ROLE_SCHEMAS[request.purpose], first, run, clock, (answer) => {
      parseRoleResponse(request, read(answer));
      return changedByCorrection(first.answer, answer);
    });
    if ('kind' in again) return again;
    return { ...read(again.answer), usage: again.usage } as unknown as RoleResponse;
  }

  // One correction run of a role: as a worker's (`correct`), the program is asked once more, with no tools, for the answer it
  // gave with only what the reason names corrected. `problem` throws, or says why, where the second answer is no better. Both
  // answers are in the kept text and way of the call.
  private async correctRole(
    request: RoleRequest,
    tools: RoleTools | ArbiterTools,
    signal: AbortSignal,
    renew: ExecutorTools['renew'] | undefined,
    schema: unknown,
    first: RefusedAnswer,
    run: string,
    clock: CallClock,
    problem: (answer: Record<string, unknown>) => string | null,
  ): Promise<{ answer: Record<string, unknown>; usage: UsageEntry[] } | Failed> {
    const error = (message: string, usage: UsageEntry[]): Failed => ({ kind: 'error', message, retryable: false, usage });
    const late = (): Failed => error(lateWords(clock), [first.entry]);
    if (signal.aborted) return error('The call was stopped by the service.', [first.entry]);
    if (clock.left() <= 0) return late();
    const ready = await this.ready();
    if ('kind' in ready) return { ...ready, usage: [first.entry, ...ready.usage] };
    const stop = await this.renewBefore(renew, ready);
    if (stop !== null) return { kind: 'unavailable', reason: stop.reason, detail: stop.detail, usage: [first.entry], ...(stop.hold ? { hold: true as const } : {}) };
    if (clock.left() <= 0) return late();
    const argv = this.argvFor(ready.program, [], schema, roleOptions(CLAUDE_CODE_CORRECTION_TURNS));
    const text = roleCorrectionPrompt(first.answer, first.refused);
    const started = await this.start((a, o) => tools.spawn(a, o), argv, { text, kept: text, record: tools.record }, ready.program, signal, clock, CORRECTION_LIMIT_MS);
    const named = (entry: UsageEntry): UsageEntry => ({ ...entry, callId: `${CLAUDE_CODE}:${request.purpose}:${request.roleCallId}:${run}` });
    if ('refused' in started) return { ...started.refused, usage: [first.entry] };
    if ('stopped' in started) return { ...started.stopped, usage: [first.entry, named(unfinished(roleUsageOf({}, request, ready.source, 1), endOfStop(started)))] };
    const result = resultOf(started.exit);
    if ('kind' in result) return { ...(result as Failed), usage: [first.entry, named(unfinished(roleUsageOf({}, request, ready.source, 1), 'no_result'))] };
    const entry = named(roleUsageOf(result, request, ready.source, 1));
    tools.reportUsage(entry);
    const usage = [first.entry, entry];
    const failed = failedResult(result, [entry], ready.source, started.exit, this.settings.named !== undefined);
    if (failed !== null) {
      const ended = failed.kind === 'unavailable' && failed.reason === 'login' ? ((await this.afterLoginFailure(failed, renew, ready)).response as Failed) : failed;
      return { ...ended, usage: [first.entry, ...ended.usage] };
    }
    const answer = result.structured_output;
    if (!isRecord(answer)) return error('Claude Code finished without the structured answer it was asked for.', usage);
    let reason = failureKindIn(answer);
    if (reason === null) {
      try {
        reason = problem(answer);
      } catch (thrown) {
        if (!(thrown instanceof VigivelaError)) throw thrown;
        reason = thrown.message;
      }
    }
    return reason === null ? { answer, usage } : error(`Claude Code's answer is not in the agreed shape after one correction: ${reason}`, usage);
  }
}

// --- What the agent did on the way (the audit trail, slice 3) --------------------------------------

// The time one call may take, from its first step to its last run.
interface CallClock {
  seconds: number;
  // What is left of it in milliseconds; none or less once it is over.
  left(): number;
}

function callClock(seconds: number): CallClock {
  const deadline = Date.now() + seconds * 1000;
  return { seconds, left: () => deadline - Date.now() };
}

const lateWords = (clock: CallClock): string => `Claude Code did not finish within ${clock.seconds} second(s) and was stopped.`;

// The input of one run: the text the program is given, the copy the service keeps, and where the run is told.
interface Input {
  text: string;
  kept: string;
  record: CallRecorder | undefined;
  // The tools of the service the agent may use during the run: its standard input then stays open for the answers.
  tools?: readonly ServedTool[];
}

// Whether the program took the tool that runs a check: null where it never said, as when it refused its options and ended.
type Taken = { taken: boolean | null };

// What one line of the program's stream says the agent did: each text of an assistant line is a message of its own, each
// tool_use a tool call with its input as the agent gave it, and each tool_result of a user line the size of what came back
// (its text, or the JSON of its blocks) and whether it failed. Its thinking is not kept, nor the session's line.
export function stepsOfLine(line: Record<string, unknown>): CallStep[] {
  if (line.type !== 'assistant' && line.type !== 'user') return [];
  const message = line.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  const steps: CallStep[] = [];
  for (const block of message.content as unknown[]) {
    if (!isRecord(block)) continue;
    const id = typeof block.id === 'string' ? block.id : typeof block.tool_use_id === 'string' ? block.tool_use_id : '';
    if (line.type === 'assistant' && block.type === 'text' && typeof block.text === 'string') steps.push({ kind: 'message', text: block.text });
    else if (line.type === 'assistant' && block.type === 'tool_use') {
      steps.push({ kind: 'tool_call', id, name: typeof block.name === 'string' ? block.name : '', input: JSON.stringify(block.input ?? null) });
    } else if (line.type === 'user' && block.type === 'tool_result') {
      const content = block.content;
      const bytes = content === undefined ? 0 : Buffer.byteLength(typeof content === 'string' ? content : JSON.stringify(content));
      steps.push({ kind: 'tool_result', id, bytes, failed: block.is_error === true });
    }
  }
  return steps;
}

// --- The agent's answer ---------------------------------------------------------------

// A refused answer as it is kept: the JSON the agent gave, masked, then cut.
const keep = (reason: string, answer: Record<string, unknown>): RejectedAnswer => rejectedAnswer(masked(reason), masked(JSON.stringify(answer)));

// The adapter's conversion of a structured answer, then the service's own parser on it: the answer, or why it is refused.
function judgeAnswer(answer: Record<string, unknown>, request: ExecutorRequest, usage: UsageEntry[], budget: Budget): { response: ExecutorResponse } | { reason: string } {
  try {
    const response = { ...toResponse(answer, request, budget, CAPABILITIES), usage };
    parseExecutorResponse(response);
    return { response };
  } catch (error) {
    if (error instanceof AnswerError || (error instanceof VigivelaError && error.code === 'invalid_executor_response')) return { reason: error.message };
    throw error;
  }
}

interface ShapeRefusal {
  answer: Record<string, unknown>;
  reason: string;
  entry: UsageEntry;
}

// Where a run ended with a result that succeeded and a structured answer that the service cannot read: that answer,
// why, and what the run used. Null for every other end of a run, and for an answer that can be read.
function shapeRefusal(exit: Exit, request: ExecutorRequest, source: string, budget: Budget): ShapeRefusal | null {
  const result = resultOf(exit);
  if ('kind' in result) return null;
  const entry = usageOf(result, request, source);
  if (failedResult(result, [entry], source, exit) !== null) return null;
  const answer = result.structured_output;
  if (!isRecord(answer)) return null;
  const judged = judgeAnswer(answer, request, [entry], budget);
  return 'reason' in judged ? { answer, reason: judged.reason, entry } : null;
}

// What the program is given for a correction run: why the previous answer was not read, the answer, and the same
// help with the shape that the first run had. It has no tools and does no other work.
export function correctionPrompt(request: ExecutorRequest, answer: Record<string, unknown>, reason: string): string {
  const outcome = String(answer.outcome);
  const parts = [
    `The service could not read your previous answer for this ${request.purpose === 'intake' ? 'intake' : 'work'} step.`,
    section('Why it was refused', reason),
    section('Your previous answer', JSON.stringify(answer, null, 2)),
    'Give the same answer again as the structured output, with only what the reason names corrected.',
    `Keep the outcome "${outcome}".`,
    'You have no tools; do no other work.',
  ];
  if (outcome === 'proposal' || outcome === 'change') parts.push(section('What a proposal holds', PROPOSAL_RULES), checksSection(request));
  return parts.join('\n\n');
}

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

// --- What a result says of the run, apart from its counts ----------------------------------------

const NO_FACTS: UsageFacts = { models: null, turns: null, durationMs: null, end: null };

// How the run ended, from the result: a subtype that names a limit or an error, then the mark of an error (so a
// "success" marked as one is an error), then "success", then other. The program's own text is never kept.
function endOf(result: Record<string, unknown>): UsageEnd {
  switch (result.subtype) {
    case 'error_max_turns':
      return 'max_turns';
    case 'error_max_budget_usd':
      return 'max_budget';
    case 'error_max_structured_output_retries':
      return 'schema_retries';
    case 'error_during_execution':
      return 'error';
    default:
      if (result.is_error === true) return 'error';
      return result.subtype === 'success' ? 'success' : 'other';
  }
}

// The models, turns, duration and end that the result reports. `modelUsage` has one key per model, in the order the
// program wrote them; absent or not an object it says nothing (null), and `{}` says that no model ran.
function factsOf(result: Record<string, unknown>): UsageFacts {
  const per = result.modelUsage;
  const usage = isRecord(result.usage) ? result.usage : {};
  // How long the cache was written for is told for the whole call: it is a model's only where the call had one.
  const long = isRecord(per) && Object.keys(per).length === 1 && isRecord(usage.cache_creation) ? usage.cache_creation.ephemeral_1h_input_tokens : undefined;
  const models = isRecord(per)
    ? readModels(
        Object.entries(per).map(([model, use]) => (isRecord(use) ? { model, freshInputTokens: use.inputTokens, outputTokens: use.outputTokens, cacheReadTokens: use.cacheReadInputTokens, cacheWriteTokens: use.cacheCreationInputTokens, cacheWriteLongTokens: long, costUsd: use.costUSD } : null)),
      )
    : null;
  return { models, turns: factCount(result.num_turns), durationMs: factCount(result.duration_ms), end: endOf(result) };
}

// A run that was started and has no result to read: the entry it would have had, of unknown size, with how it ended.
// It travels in the usage the call returns and never by the usage callback.
const unfinished = (entry: UsageEntry, end: UsageEnd): UsageEntry => ({ ...entry, ...NO_FACTS, inputTokens: null, outputTokens: null, totalTokens: null, end });
const endOfStop = (started: { late: boolean }): 'timed_out' | 'stopped' => (started.late ? 'timed_out' : 'stopped');
// The failed call with one entry more in its usage.
const withEntry = <T extends { usage: UsageEntry[] }>(failed: T, entry: UsageEntry): T => ({ ...failed, usage: [...failed.usage, entry] });

// What one run used. Input counts every token the model read: new input and
// what was written to or read from the prompt cache. Null where the program
// reported no usage.
function counts(result: Record<string, unknown>): Pick<UsageEntry, 'inputTokens' | 'outputTokens' | 'totalTokens'> {
  const usage = isRecord(result.usage) ? result.usage : {};
  const read = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens].map(count);
  const fresh = read[0] ?? null;
  const input = fresh === null ? null : fresh + (read[1] ?? 0) + (read[2] ?? 0);
  const output = count(usage.output_tokens);
  return { inputTokens: input, outputTokens: output, totalTokens: input === null || output === null ? null : input + output };
}

const noTokens = (tokens: TryoutTokens): TryoutTokens | null => (tokens.inputTokens === null && tokens.outputTokens === null ? null : tokens);

// A try-out that did not come to an answer, in a word and in words. Whatever the program printed was masked where it was read.
function failedTryout(failure: Extract<TryoutResponse, { kind: 'failed' }>['failure'], detail: string, tokens: TryoutTokens | null = null, usage: UsageEntry[] = []): TryoutResponse {
  return { kind: 'failed', failure, detail, tokens, ...(usage.length > 0 ? { usage } : {}) };
}

// What the program wrote as its one result, as a try-out's outcome: the text it answered with and what the run used, or why there is none.
function readTryout(exit: Exit): TryoutResponse {
  const result = resultOf(exit);
  if ('kind' in result) return failedTryout('error', (result as Failed).kind === 'error' ? (result as Extract<Failed, { kind: 'error' }>).message : (result as Extract<Failed, { kind: 'unavailable' }>).detail);
  const tokens = counts(result);
  const failed = failedResult(result, [], null);
  if (failed !== null) return failedTryout(failed.kind === 'unavailable' ? failed.reason : 'error', failed.kind === 'unavailable' ? failed.detail : failed.message, noTokens(tokens));
  const said = text(result.result);
  if (said === null) return failedTryout('error', 'Claude Code gave no answer: its result was empty.', noTokens(tokens));
  return { kind: 'answered', answer: masked(said), tokens };
}

// What one work call used.
export function usageOf(result: Record<string, unknown>, request: Pick<ExecutorRequest, 'purpose' | 'revision' | 'attempt' | 'priorReview'>, source: string): UsageEntry {
  return {
    callId: `${CLAUDE_CODE}:${request.purpose}:r${request.revision}:${request.attempt}`,
    phase: request.purpose === 'intake' ? 'intake' : request.priorReview === null ? 'execution' : 'retry',
    source,
    ...counts(result),
    ...factsOf(result),
  };
}

// What one run of a role used. The ID holds the role call, which no other call has (a canary run's calls are
// all the first of their revision), and the number of the run within the call. The service names the phase
// from the purpose, as it does for the model API's roles.
export function roleUsageOf(result: Record<string, unknown>, request: Pick<RoleRequest, 'purpose' | 'roleCallId'>, source: string, run: number): UsageEntry {
  return { callId: `${CLAUDE_CODE}:${request.purpose}:${request.roleCallId}:${run}`, phase: PHASE_OF[request.purpose], source, ...counts(result), ...factsOf(result) };
}

type Exit = { code: number | null; signal: string | null; stdout: string; stderr: string };
type Failed = Extract<ExecutorResponse, { kind: 'unavailable' | 'error' }>;

// The lines of what the program wrote on standard output, as far as they are kept.
const linesOf = (exit: Exit): string[] => exit.stdout.split('\n').filter((l) => l.trim() !== '');

// What the program wrote as its result (the last line of type "result" of its stream, or its one answer), or the failed
// call that its not having written one is. How it ended and the end of its standard error are said; no line of
// standard output is.
function resultOf(exit: Exit): Record<string, unknown> | Failed {
  let result: Record<string, unknown> | null = null;
  try {
    const whole: unknown = JSON.parse(exit.stdout);
    if (isRecord(whole) && whole.type === 'result') result = whole;
  } catch {
    // Not one object: a stream, read by lines.
  }
  if (result === null) {
    for (const text of linesOf(exit)) {
      try {
        const parsed: unknown = JSON.parse(text);
        if (isRecord(parsed) && parsed.type === 'result') result = parsed;
      } catch {
        // A line that is not JSON is skipped.
      }
    }
  }
  if (result === null) {
    const ended = exit.code === null ? `was ended by ${exit.signal ?? 'a signal'}` : `ended with code ${exit.code}`;
    const said = maskedError(exit.stderr.trim());
    const tail = said.length > DETAIL_CHARS ? `…${said.slice(-DETAIL_CHARS)}` : said;
    return { kind: 'error', message: `Claude Code ${ended} without the result it was asked for${tail ? `: ${tail}` : '.'}`, retryable: false, usage: [] };
  }
  return result;
}

// An event of the stream that says a limit refused the call.
function isRefusingEvent(event: Record<string, unknown>): boolean {
  return event.type === 'rate_limit_event' && isRecord(event.rate_limit_info) && event.rate_limit_info.status === 'rejected';
}

// What a subscription's refusal at its limit says about the time it passes: `{ until }` (null where it is not known),
// or null where it does not pass by itself (the account must buy credits). The time is the last refusing event's
// `resetsAt`, seconds since 1970; it is not judged here. A missing, odd or cut-off event gives no time and never fails.
function limitPasses(exit: Exit | null): { until: string | null } | null {
  const event = refusingEvent(exit);
  if (event === null) return { until: null };
  if (asksForCredits(event)) return null;
  const at = (event.rate_limit_info as Record<string, unknown>).resetsAt;
  if (typeof at !== 'number' || !Number.isFinite(at)) return { until: null };
  const date = new Date(at * 1000);
  // A year beyond four digits has no plain ISO form: not a time of a limit.
  return { until: Number.isNaN(date.getTime()) || date.getUTCFullYear() > 9999 ? null : date.toISOString() };
}

// Whether a refusing event says that the account must buy credits for the call.
const asksForCredits = (event: Record<string, unknown>): boolean => (event.rate_limit_info as Record<string, unknown>).errorCode === 'credits_required' || event.errorCode === 'credits_required';

// The last event of the stream that says a limit refused the call, or null.
function refusingEvent(exit: Exit | null): Record<string, unknown> | null {
  let event: Record<string, unknown> | null = null;
  for (const text of exit === null ? [] : linesOf(exit)) {
    if (!text.includes('rate_limit_event')) continue;
    try {
      const parsed: unknown = JSON.parse(text);
      if (isRecord(parsed) && isRefusingEvent(parsed)) event = parsed;
    } catch {
      // Cut off: skipped.
    }
  }
  return event;
}

// The program's own words where the model it was asked for is not to be had: not known to it or the plan, or its own share of the plan used up.
export const modelNotOffered = (said: string): boolean =>
  /\bissue with the selected model\b|\bClaude (?:Haiku|Sonnet|Opus|Fable)\b[^.]* not available\b|\bhit your (?:Haiku|Sonnet|Opus|Fable)\b[^.]*\blimit\b/i.test(said);

// The failed call a result that says it failed is, with what the run used; null for a result that succeeded.
// `source` is who pays, as the usage names it (null for a try-out, which nothing waits on): the limit of a subscription
// passes by itself, and the spending limit of a key may need its owner. `named`: the call asked for a model that the owner
// named for a part of the order alone, or lets do one. Where such a model asks for credits it is not to be had, whatever
// words come with it; the usual model stays what it is.
function failedResult(result: Record<string, unknown>, usage: UsageEntry[], source: string | null, exit: Exit | null = null, named = false): Failed | null {
  if (result.is_error !== true && result.subtype === 'success') return null;
  const said = short(maskedError(text(result.result) ?? (Array.isArray(result.errors) ? result.errors.filter((e) => typeof e === 'string').join(' ') : '')));
  const status = count(result.api_error_status);
  const event = named ? refusingEvent(exit) : null;
  const missing = modelNotOffered(said) || (event !== null && asksForCredits(event)) ? { notOffered: true as const } : {};
  if (status === 429) {
    const passes = source?.startsWith(`${CLAUDE_CODE}:subscription:`) ? limitPasses(exit) : null;
    return { kind: 'unavailable', reason: 'quota', detail: `Claude Code reports that its usage limit is reached${said ? `: ${said}` : '.'}`, usage, ...(passes === null ? {} : { passes }), ...missing };
  }
  if (status === 401 || status === 403) return { kind: 'unavailable', reason: 'login', detail: `Claude Code's login was refused (${status})${said ? `: ${said}` : '.'} Vigivela has the program renew its login before each run behind a wall; a login that is still refused has ended: run "vigivela login" to sign in again.`, usage };
  const what = `Claude Code ended with ${String(result.subtype ?? 'an error')}${status === null ? '' : ` (${status})`}${said ? `: ${said}` : '.'}`;
  return { kind: 'error', message: what, retryable: status !== null && status >= 500, usage, ...missing };
}

// Turn what the program wrote into the adapter's response. Anything that is
// not the agreed shape is a failed call with the reason, never a result.
// `budget` is what a proposal is given where no agreement is in force yet.
export function readAnswer(exit: Exit, request: ExecutorRequest, source: string, budget: Budget, named = false): ExecutorResponse {
  const result = resultOf(exit);
  if ('kind' in result) return withEntry(result as Failed, unfinished(usageOf({}, request, source), 'no_result'));
  const usage = [usageOf(result, request, source)];
  const failed = failedResult(result, usage, source, exit, named);
  if (failed !== null) return failed;
  const answer = result.structured_output;
  if (!isRecord(answer)) return { kind: 'error', message: 'Claude Code finished without the structured answer it was asked for.', retryable: false, usage };
  try {
    return { ...toResponse(answer, request, budget, CAPABILITIES), usage };
  } catch (error) {
    if (!(error instanceof AnswerError)) throw error;
    return { kind: 'error', message: `Claude Code's answer is not in the agreed shape: ${error.message}`, retryable: false, usage };
  }
}

// The same for a role's run: the structured output is one JSON object, which goes to the service's parser
// as the model API's answer does (the same step), with the usage of the run, which is the service's to
// name whatever the agent wrote. `report` tells the service the usage as soon as it is known.
export function readRoleAnswer(exit: Exit, request: RoleRequest, source: string, run: number, report: (entry: UsageEntry) => void, named = false): RoleResponse | RefusedAnswer {
  const result = resultOf(exit);
  // A run that ended with no result leaves its entry in the usage the call returns, and is not reported: the service
  // records returned usage only where it is not itself stopping.
  if ('kind' in result) return withEntry(result as Failed, unfinished(roleUsageOf({}, request, source, run), 'no_result'));
  const entry = roleUsageOf(result, request, source, run);
  report(entry);
  const usage = [entry];
  const failed = failedResult(result, usage, source, exit, named);
  if (failed !== null) return failed;
  const answer = result.structured_output;
  if (!isRecord(answer)) return { kind: 'error', message: 'Claude Code finished without the structured answer it was asked for.', retryable: false, usage };
  // Failures are the service's to name: an agent that writes one would put an order to wait on a login or a quota it never met.
  const problem = failureKindIn(answer);
  if (problem !== null) return { kind: 'error', message: `Claude Code's answer ${problem}`, retryable: false, usage };
  // The parser's word on the shape is asked here only to have the answer corrected; the service reads it again.
  const said = { ...parserAnswer(request, answer, CAPABILITIES), usage };
  const refused = refusalOf(() => parseRoleResponse(request, said));
  return refused === null ? (said as unknown as RoleResponse) : { refused, answer, entry };
}

// The same for the first run of a judgment: the commands the evaluator named, or the failed call that its not having
// named any is. The usage is the service's to name, as for any run of a role. An answer out of shape (a kind only the
// service gives, more than 20 commands, a criterion that was not asked about) fails the call.
export function readCommandsAnswer(exit: Exit, request: JudgeRequest, source: string, run: number, report: (entry: UsageEntry) => void, named = false): JudgeCommand[] | Failed | RefusedAnswer {
  const result = resultOf(exit);
  if ('kind' in result) return withEntry(result as Failed, unfinished(roleUsageOf({}, request, source, run), 'no_result'));
  const entry = roleUsageOf(result, request, source, run);
  report(entry);
  const usage = [entry];
  const failed = failedResult(result, usage, source, exit, named);
  if (failed !== null) return failed;
  const answer = result.structured_output;
  if (!isRecord(answer)) return { kind: 'error', message: 'Claude Code finished without the structured answer it was asked for.', retryable: false, usage };
  const problem = failureKindIn(answer);
  if (problem !== null) return { kind: 'error', message: `Claude Code's answer ${problem}`, retryable: false, usage };
  let commands: JudgeCommand[] = [];
  const refused = refusalOf(() => (commands = parseJudgeCommands(answer, new Set(request.criteria.map((c) => c.criterionId)))));
  return refused === null ? commands : { refused, answer, entry };
}

// A role's answer that the service cannot read: why, the answer as the agent gave it, and what its run used.
export interface RefusedAnswer {
  refused: string;
  answer: Record<string, unknown>;
  entry: UsageEntry;
}

// Why the service's parser refuses an answer, or null where it reads it.
function refusalOf(read: () => unknown): string | null {
  try {
    read();
    return null;
  } catch (error) {
    if (!(error instanceof VigivelaError)) throw error;
    return error.message;
  }
}

// What the program is given for a role's correction run. It has no tools and nothing of the project: it decides nothing anew.
export function roleCorrectionPrompt(answer: Record<string, unknown>, reason: string): string {
  return [
    'The service could not read your previous answer for this step.',
    section('Why it was refused', reason),
    section('Your previous answer', JSON.stringify(answer, null, 2)),
    'Give the same answer again as the structured output, with only what the reason names corrected. Keep its kind, every verdict and every finding. Where the reason says that a criterion has no verdict, give it "cannot_judge" and say in the note that the first answer left it out.',
    'You have no tools; do no other work.',
  ].join('\n\n');
}

export function intakePrompt(request: ExecutorRequest): string {
  const parts = [
    `You are the intake step of Vigivela, a service that turns a person's request into a work order, has the work done, and checks the result itself. You are not doing the work now, and you cannot change files. The current directory is the project; read what you need to understand the request.

${INTAKE_ASKS}`,
    ...shared(request),
  ];
  if (request.workOrder?.goal) {
    parts.push(section('The draft so far', `Goal: ${request.workOrder.goal}\nDeliverables:\n${bullets(request.workOrder.deliverables.map((d) => `${d.path}: ${d.description}`))}`));
  }
  parts.push(...goesOnSection(request), ...earlierSection(request), ...objectionsSection(request), section('What a proposal holds', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer as the structured output: outcome "proposal" with "proposal", or outcome "question" with "question".');
  return parts.join('\n\n');
}

export function workPrompt(request: ExecutorRequest): string {
  const parts = [
    `You are carrying out one work order for Vigivela, a service that has work done and then checks it itself. The current directory is a copy of the project made for this call. Work in it with the tools you have. You have no shell: the service runs the checks${request.runnable ? ', when you ask for one and again after your call' : ' after your call'}.

How your work is taken:

- When you finish, the service brings into the project only what you changed under the deliverables below. A change anywhere else is left out and recorded.
- The service then checks every criterion on the files themselves. What you say in your answer satisfies none of them.
- If the work cannot be done inside the deliverables, do not work around it. Answer with "change" and the work order you need; nothing you edited is taken from such a call. ${ASKING_FOR_MORE}
- If you need something only the person can say, answer with "question". ${CHOICES}
- If a stop condition below is met, stop and answer with "stop", repeating the condition word for word.
- Otherwise finish the work and answer with "done" and a short summary of what you changed.`,
  ];
  parts.push(...orderSection(request), ...runnableSection(request), ...shared(request), ...goesOnSection(request), ...returnedSection(request), ...limitsSection(request));
  parts.push(section('If you propose a change', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer as the structured output: outcome "done" with "summary", "question" with "question", "stop" with "stop", or "change" with "change".');
  return parts.join('\n\n');
}

// What a judging role is given on its standard input: the instructions of the role, written for the program's own tools
// (what the role is and must do is the model API's text; only the sentences about tools differ), and its request, field
// by field. The arbiter's holds nothing but its request: no field of it carries text an executor wrote (R2).
export function rolePrompt(request: NegotiateRequest | ResolveRequest | ArbitrateRequest): string {
  return [roleSystem(request, CLAUDE_TOOL_WORDS), roleBrief(request), 'Give your answer as the structured output, in the shape described above.'].join('\n\n');
}

// What the evaluator is given in the first step of a judgment: the instructions for naming commands, and the request
// as the model API's evaluator is given it (nothing the worker said, R3).
export function commandsPrompt(request: JudgeRequest): string {
  const named = 'You name the commands in your answer; the service runs them, and you judge in a second step.';
  return [commandsSystem(CLAUDE_TOOL_WORDS, request.page === true), judgeBrief(request, named), 'Give your answer as the structured output, in the shape described above.'].join('\n\n');
}

// The second step: the evaluator's instructions with only the sentences about tools written for the program, the
// request, and what came of each command (where commands may be run).
export function judgePrompt(request: JudgeRequest, outcomes: readonly CommandOutcome[]): string {
  return [roleSystem(request, CLAUDE_TOOL_WORDS), roleBrief(request, CLAUDE_TOOL_WORDS), ...(request.mayRun ? [commandOutcomesSection(outcomes)] : []), 'Give your answer as the structured output, in the shape described above.'].join('\n\n');
}
