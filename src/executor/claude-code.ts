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
import { execFile } from 'node:child_process';
import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, isAbsolute, join } from 'node:path';
import type { Budget, Criterion, UsageEntry, WorkOrder } from '../core/contracts.ts';
import { findProgram, WallRefusal } from '../engine/wall.ts';
import type { ExecutorAdapter, ExecutorChild, ExecutorRequest, ExecutorResponse, ExecutorTools, SpawnOptions } from './adapter.ts';

export const CLAUDE_CODE = 'claude-code';

// The host the agent calls its model at. A wall lets it reach this and nothing else.
export const CLAUDE_CODE_HOSTS: readonly string[] = ['api.anthropic.com'];

// The variable that says where the program keeps its own files, when the
// user moved them. Behind a wall the program gets it besides the few every process gets.
export const CLAUDE_CODE_INHERIT: readonly string[] = ['CLAUDE_CONFIG_DIR'];

// What the agent's process needs from outside a wall to work at all: its
// model's host, its own program, and its login, where the program keeps it.
// The login is named by its path and shown read-only; neither this adapter
// nor the service opens it. Behind a wall the agent cannot renew a login
// that ran out (the host it would ask is not among those it may reach), so
// it can only use it.
export function claudeCodeNeeds(env: NodeJS.ProcessEnv, program: string): Required<Pick<SpawnOptions, 'hosts' | 'read' | 'inherit'>> {
  const own = text(env.CLAUDE_CONFIG_DIR) ?? join(text(env.HOME) ?? homedir(), '.claude');
  let real = program;
  try {
    real = realpathSync(program);
  } catch {
    // Left as named: the wall says that it cannot start it.
  }
  return { hosts: CLAUDE_CODE_HOSTS, read: [real, join(own, '.credentials.json')], inherit: CLAUDE_CODE_INHERIT };
}

// The agent's tools. It reads at intake and edits files during work. It runs
// no commands: where no wall is in force a command would run as the user.
export const CLAUDE_CODE_TOOLS = {
  intake: ['Read', 'Glob', 'Grep'],
  execute: ['Read', 'Glob', 'Grep', 'Edit', 'Write'],
} as const;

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null);
const short = (value: string): string => (value.length > DETAIL_CHARS ? `${value.slice(0, DETAIL_CHARS)}…` : value);
// What a program printed, as it may be repeated in a message: without a key or an address in it.
const masked = (value: string): string =>
  value
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<address>')
    .replace(/\bBearer\s+\S+/g, 'Bearer <key>')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>');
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

// Find the program in the service's environment and ask it what it is and who
// pays. `VIGIVELA_CLAUDE` names the program; without it, `claude` on the PATH.
// `asked` is the environment the program is asked in: the one its calls get,
// which behind a wall holds fewer variables than the service's own. A
// variable can change who pays, so the answer must come from the same ones.
export async function probeClaudeCode(env: NodeJS.ProcessEnv, asked: NodeJS.ProcessEnv = env): Promise<ClaudeCodeHost> {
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
    return { status: 'login_required', program, version, billingSource: null, detail: 'Claude Code is not logged in for the user the service runs as. Log in with "claude" (/login) as that user.' };
  }
  const billingSource = billingSourceOf(status);
  if (billingSource === null) return unavailable(version, 'Claude Code is logged in, but its status does not say how (no "authMethod"), so who pays is not known.');
  return { status: 'ready', program, version, billingSource, detail: null };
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
}

export class ClaudeCodeExecutor implements ExecutorAdapter {
  readonly name = CLAUDE_CODE;
  readonly capabilities: readonly string[] = CAPABILITIES;
  readonly writes = 'work_copy' as const;
  private readonly settings: ClaudeCodeSettings;
  private readonly probe: ClaudeCodeProbe;
  private readonly clock: () => number;
  private readonly env: NodeJS.ProcessEnv;
  private host: { found: ClaudeCodeHost; at: number } | null = null;

  // `env` is the service's environment: it says where the program keeps its login.
  constructor(settings: ClaudeCodeSettings, probe: ClaudeCodeProbe, clock: () => number = Date.now, env: NodeJS.ProcessEnv = process.env) {
    this.settings = settings;
    this.probe = probe;
    this.clock = clock;
    this.env = env;
  }

  // The version of the program as last found; "unknown" before it was looked for or when it is not installed.
  get version(): string {
    return this.host?.found.version ?? 'unknown';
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

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    const host = await this.currentHost();
    const unavailable = (reason: Extract<ExecutorResponse, { kind: 'unavailable' }>['reason'], detail: string): ExecutorResponse => ({ kind: 'unavailable', reason, detail, usage: [] });
    if (host.status === 'not_installed') return unavailable('not_installed', host.detail ?? 'Claude Code is not installed.');
    if (host.status === 'login_required') return unavailable('login', host.detail ?? 'Claude Code is not logged in.');
    if (host.status !== 'ready' || host.program === null || host.billingSource === null) return unavailable('other', host.detail ?? 'Claude Code did not answer as expected.');
    if (host.billingSource !== this.settings.billingSource) {
      return unavailable(
        'billing',
        `Claude Code would now be paid for by ${host.billingSource}; this project's executor was chosen with ${this.settings.billingSource}. The agent was not started. Restore that billing source, or choose the executor again to agree to the new one (vigivela config executor ${CLAUDE_CODE}).`,
      );
    }
    const source = `${CLAUDE_CODE}:${host.billingSource}`;
    const intake = request.purpose === 'intake';
    const argv = [
      host.program,
      '-p',
      // No instruction files, hooks, plugins or servers of the machine's user:
      // what the agent knows of the project is what the service selected and
      // what it reads in the project.
      '--safe-mode',
      '--tools',
      (intake ? CLAUDE_CODE_TOOLS.intake : CLAUDE_CODE_TOOLS.execute).join(','),
      // Edits inside its working directory need no question; anything else it
      // would ask about is refused, since nobody is there to answer.
      '--permission-mode',
      'acceptEdits',
      '--permission-prompts',
      'none',
      '--output-format',
      'json',
      '--json-schema',
      JSON.stringify(intake ? INTAKE_SCHEMA : WORK_SCHEMA),
      '--no-session-persistence',
      ...(this.settings.model === null ? [] : ['--model', this.settings.model]),
    ];
    let child: ExecutorChild;
    try {
      child = await tools.spawn(argv, { stdin: intake ? intakePrompt(request) : workPrompt(request), ...claudeCodeNeeds(this.env, host.program) });
    } catch (error) {
      if (error instanceof WallRefusal) return unavailable('confinement', error.message);
      throw error;
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      // A stop that fails leaves the process to the service, which ends it with the call.
      child.stop().catch(() => {});
    }, this.settings.callTimeoutSeconds * 1000);
    let exit;
    try {
      exit = await child.exited;
    } finally {
      clearTimeout(timer);
    }
    if (signal.aborted) return { kind: 'error', message: 'The call was stopped by the service.', retryable: false, usage: [] };
    if (timedOut) {
      return { kind: 'error', message: `Claude Code did not finish within ${this.settings.callTimeoutSeconds} second(s) and was stopped.`, retryable: false, usage: [] };
    }
    return readAnswer(exit, request, source, this.settings.budget);
  }
}

// --- The agent's answer ---------------------------------------------------------------

const count = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null);

// What one call used. Input counts every token the model read: new input and
// what was written to or read from the prompt cache. Null where the program
// reported no usage.
export function usageOf(result: Record<string, unknown>, request: Pick<ExecutorRequest, 'purpose' | 'revision' | 'attempt' | 'priorReview'>, source: string): UsageEntry {
  const usage = isRecord(result.usage) ? result.usage : {};
  const read = [usage.input_tokens, usage.cache_creation_input_tokens, usage.cache_read_input_tokens].map(count);
  const fresh = read[0] ?? null;
  const input = fresh === null ? null : fresh + (read[1] ?? 0) + (read[2] ?? 0);
  const output = count(usage.output_tokens);
  return {
    callId: `${CLAUDE_CODE}:${request.purpose}:r${request.revision}:${request.attempt}`,
    phase: request.purpose === 'intake' ? 'intake' : request.priorReview === null ? 'execution' : 'retry',
    source,
    inputTokens: input,
    outputTokens: output,
    totalTokens: input === null || output === null ? null : input + output,
  };
}

// Turn what the program wrote into the adapter's response. Anything that is
// not the agreed shape is a failed call with the reason, never a result.
// `budget` is what a proposal is given where no agreement is in force yet.
export function readAnswer(
  exit: { code: number | null; signal: string | null; stdout: string; stderr: string },
  request: ExecutorRequest,
  source: string,
  budget: Budget,
): ExecutorResponse {
  let result: unknown;
  try {
    result = JSON.parse(exit.stdout);
  } catch {
    result = null;
  }
  if (!isRecord(result) || result.type !== 'result') {
    const ended = exit.code === null ? `was ended by ${exit.signal ?? 'a signal'}` : `ended with code ${exit.code}`;
    const said = masked(exit.stderr.trim() || exit.stdout.trim());
    return { kind: 'error', message: `Claude Code ${ended} without the result it was asked for${said ? `: ${short(said)}` : '.'}`, retryable: false, usage: [] };
  }
  const usage = [usageOf(result, request, source)];
  const said = short(masked(text(result.result) ?? (Array.isArray(result.errors) ? result.errors.filter((e) => typeof e === 'string').join(' ') : '')));
  if (result.is_error === true || result.subtype !== 'success') {
    const status = count(result.api_error_status);
    if (status === 429) return { kind: 'unavailable', reason: 'quota', detail: `Claude Code reports that its usage limit is reached${said ? `: ${said}` : '.'}`, usage };
    if (status === 401 || status === 403) return { kind: 'unavailable', reason: 'login', detail: `Claude Code's login was refused (${status})${said ? `: ${said}` : '.'} A login that ran out is renewed by using "claude" once as the user the service runs as; behind a wall the agent cannot renew it.`, usage };
    const what = `Claude Code ended with ${String(result.subtype ?? 'an error')}${status === null ? '' : ` (${status})`}${said ? `: ${said}` : '.'}`;
    return { kind: 'error', message: what, retryable: status !== null && status >= 500, usage };
  }
  const answer = result.structured_output;
  if (!isRecord(answer)) return { kind: 'error', message: 'Claude Code finished without the structured answer it was asked for.', retryable: false, usage };
  try {
    return { ...toResponse(answer, request, budget), usage };
  } catch (error) {
    if (!(error instanceof AnswerError)) throw error;
    return { kind: 'error', message: `Claude Code's answer is not in the agreed shape: ${error.message}`, retryable: false, usage };
  }
}

class AnswerError extends Error {}

function part(answer: Record<string, unknown>, key: string): Record<string, unknown> {
  const value = answer[key];
  if (!isRecord(value)) throw new AnswerError(`the outcome is "${String(answer.outcome)}" but "${key}" is missing`);
  return value;
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// The check of a criterion as the agent names it, as the service's proposal
// shape. A command is only ever the name of a registered check.
function toCheck(criterion: Record<string, unknown>): unknown {
  switch (criterion.check) {
    case 'file_exists':
      return { kind: 'tool', tool: 'file_exists', path: criterion.path };
    case 'text_contains':
      return { kind: 'tool', tool: 'text_contains', path: criterion.path, text: criterion.text };
    case 'text_absent':
      return { kind: 'tool', tool: 'text_absent', path: criterion.path, text: criterion.text };
    case 'command':
      return { kind: 'command', name: criterion.name };
    case 'human':
      return { kind: 'human', instructions: criterion.instructions };
    default:
      throw new AnswerError(`criterion ${String(criterion.id)} has the unknown check "${String(criterion.check)}"`);
  }
}

// The proposal as the service validates it. What the agent has no say in is
// filled in here: the limits are the owner's, and the capabilities are what
// this adapter can enforce.
function toProposal(proposal: Record<string, unknown>, limits: { budget: Budget; impactStudy: WorkOrder['impactStudy'] }): unknown {
  return {
    goal: proposal.goal,
    scope: proposal.scope ?? null,
    constraints: list(proposal.constraints),
    deliverables: list(proposal.deliverables),
    criteria: list(proposal.criteria).map((c) => {
      if (!isRecord(c)) throw new AnswerError('a criterion is not an object');
      return { id: c.id, expected: c.expected, check: toCheck(c) };
    }),
    requiredCapabilities: [...CAPABILITIES],
    budget: limits.budget,
    stopConditions: list(proposal.stopConditions),
    impactStudy: limits.impactStudy,
  };
}

// The response without its usage. The service validates every field of it
// again (parseExecutorResponse); `as` only says which kind it is meant to be.
function toResponse(answer: Record<string, unknown>, request: ExecutorRequest, budget: Budget): ExecutorResponse {
  const none: UsageEntry[] = [];
  // The limits a proposal carries: those of the agreement in force for a
  // change, and otherwise the ones the owner set for the project.
  const limits = { budget: request.workOrder?.budget ?? budget, impactStudy: request.workOrder?.impactStudy ?? null };
  const outcome = answer.outcome;
  const allowed = request.purpose === 'intake' ? ['proposal', 'question'] : ['done', 'question', 'stop', 'change'];
  if (typeof outcome !== 'string' || !allowed.includes(outcome)) throw new AnswerError(`the outcome "${String(outcome)}" is not one of ${allowed.join(', ')}`);
  switch (outcome) {
    case 'question': {
      const q = part(answer, 'question');
      return {
        kind: 'needsDecision',
        question: q.question,
        evidence: list(q.evidence),
        expectedDecision: text(q.expectedDecision) ?? 'An answer to the question.',
        category: q.category ?? null,
        categoryGiven: null,
        usage: none,
      } as ExecutorResponse;
    }
    case 'stop': {
      const s = part(answer, 'stop');
      return { kind: 'stopConditionMet', condition: s.condition, evidence: list(s.evidence), usage: none } as ExecutorResponse;
    }
    case 'proposal':
      return {
        kind: 'result',
        proposal: toProposal(part(answer, 'proposal'), limits),
        artifacts: [],
        summary: null,
        usage: none,
      } as ExecutorResponse;
    case 'change': {
      const c = part(answer, 'change');
      return {
        kind: 'result',
        proposal: toProposal(part(c, 'proposal'), limits),
        artifacts: [],
        summary: text(c.reason),
        usage: none,
      } as ExecutorResponse;
    }
    default:
      return { kind: 'result', proposal: null, artifacts: [], summary: text(answer.summary), usage: none };
  }
}

// --- What the agent is asked ------------------------------------------------------------

const QUESTION_SCHEMA = {
  type: 'object',
  properties: {
    question: { type: 'string' },
    evidence: { type: 'array', items: { type: 'string' } },
    expectedDecision: { type: 'string' },
    category: { type: 'string', enum: ['fact_about_project', 'choice_within_agreement', 'change_to_agreement', 'permission_or_cost', 'other'] },
  },
  required: ['question', 'evidence', 'expectedDecision', 'category'],
  additionalProperties: false,
} as const;

const PROPOSAL_SCHEMA = {
  type: 'object',
  properties: {
    goal: { type: 'string' },
    scope: { type: ['string', 'null'] },
    constraints: { type: 'array', items: { type: 'string' } },
    deliverables: {
      type: 'array',
      items: { type: 'object', properties: { path: { type: 'string' }, description: { type: 'string' } }, required: ['path', 'description'], additionalProperties: false },
    },
    criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          expected: { type: 'string' },
          check: { type: 'string', enum: ['file_exists', 'text_contains', 'text_absent', 'command', 'human'] },
          path: { type: 'string' },
          text: { type: 'string' },
          name: { type: 'string' },
          instructions: { type: 'string' },
        },
        required: ['id', 'expected', 'check'],
        additionalProperties: false,
      },
    },
    stopConditions: { type: 'array', items: { type: 'string' } },
  },
  required: ['goal', 'scope', 'constraints', 'deliverables', 'criteria', 'stopConditions'],
  additionalProperties: false,
} as const;

export const INTAKE_SCHEMA = {
  type: 'object',
  properties: { outcome: { type: 'string', enum: ['proposal', 'question'] }, proposal: PROPOSAL_SCHEMA, question: QUESTION_SCHEMA },
  required: ['outcome'],
  additionalProperties: false,
} as const;

export const WORK_SCHEMA = {
  type: 'object',
  properties: {
    outcome: { type: 'string', enum: ['done', 'question', 'stop', 'change'] },
    summary: { type: 'string' },
    question: QUESTION_SCHEMA,
    stop: {
      type: 'object',
      properties: { condition: { type: 'string' }, evidence: { type: 'array', items: { type: 'string' } } },
      required: ['condition', 'evidence'],
      additionalProperties: false,
    },
    change: { type: 'object', properties: { reason: { type: 'string' }, proposal: PROPOSAL_SCHEMA }, required: ['reason', 'proposal'], additionalProperties: false },
  },
  required: ['outcome'],
  additionalProperties: false,
} as const;

const bullets = (items: readonly string[]): string => (items.length === 0 ? '(none)' : items.map((item) => `- ${item}`).join('\n'));

function section(title: string, body: string): string {
  return `# ${title}\n\n${body.trim()}\n`;
}

function describeCheck(criterion: Criterion): string {
  const check = criterion.check;
  if (check.kind === 'human') return `a person judges: ${check.instructions}`;
  if (check.kind === 'command') return `the registered check "${check.name}", which the service runs after your call: ${check.run.join(' ')}`;
  switch (check.tool) {
    case 'file_exists':
      return `the service checks that ${check.path} exists`;
    case 'sha256':
      return `the service checks that ${check.path} has the SHA-256 digest ${check.digest}`;
    case 'text_contains':
      return `the service checks that ${check.path} contains ${JSON.stringify(check.text)}`;
    case 'text_absent':
      return `the service checks that ${check.path} does not contain ${JSON.stringify(check.text)}`;
  }
}

function shared(request: ExecutorRequest): string[] {
  const parts = [section('The request, as the person wrote it', request.originalRequest)];
  if (request.answers.length > 0) {
    parts.push(section('Answers the person gave', request.answers.map((a) => `Question: ${a.question}\nAnswer: ${a.answer}`).join('\n\n')));
  }
  return parts;
}

function contextSection(request: ExecutorRequest): string[] {
  if (request.context.length === 0) return [];
  const documents = request.context.map((d) => `## ${d.path} (${d.kind})\n\n${d.content.trim()}`).join('\n\n');
  return [section('Project documents the service selected for this order', documents)];
}

const PROPOSAL_RULES = `A proposal holds:

- goal: what is true when the work is done, in one or two sentences.
- scope: what is in and what is out, or null.
- constraints: what the work must respect.
- deliverables: the project-relative paths of every file or directory the work creates or changes, each with a short description. Only changes under these paths are brought into the project; a change anywhere else is left out. A directory covers everything under it. Keep them as narrow as the work allows.
- criteria: how the service will check the result. Each has an id (A, B, ...), what is expected, and one check:
  - file_exists (give "path"), text_contains or text_absent (give "path" and "text"): the service runs these on the delivered files.
  - command (give "name"): a registered check from the list below, by its name. You cannot define a command.
  - human (give "instructions"): a person looks. Use it only where nothing above can show it.
  Prefer checks the service can run, and make them ones that fail on the project as it is now and pass only when the work is done.
- stopConditions: conditions under which the work must stop and go back to the person. May be empty.

Paths are relative to the project root, without a leading slash and without "..".`;

function checksSection(request: ExecutorRequest): string {
  const lines = request.checks.map((c) => `- ${c.name}: ${c.expected}${c.appliesTo.length > 0 ? ` (applies to ${c.appliesTo.join(', ')})` : ''}`);
  return section('Registered checks you may name', lines.length === 0 ? 'None are registered for this project.' : lines.join('\n'));
}

export function intakePrompt(request: ExecutorRequest): string {
  const parts = [
    `You are the intake step of Vigivela, a service that turns a person's request into a work order, has the work done, and checks the result itself. You are not doing the work now, and you cannot change files. The current directory is the project; read what you need to understand the request.

Answer with a work order proposal. Answer with one question instead only when the request cannot become a checkable work order without something only the person can say. Do not ask what you can find in the project.`,
    ...shared(request),
  ];
  if (request.workOrder?.goal) {
    parts.push(section('The draft so far', `Goal: ${request.workOrder.goal}\nDeliverables:\n${bullets(request.workOrder.deliverables.map((d) => `${d.path}: ${d.description}`))}`));
  }
  parts.push(section('What a proposal holds', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer as the structured output: outcome "proposal" with "proposal", or outcome "question" with "question".');
  return parts.join('\n\n');
}

export function workPrompt(request: ExecutorRequest): string {
  const order = request.workOrder;
  const parts = [
    `You are carrying out one work order for Vigivela, a service that has work done and then checks it itself. The current directory is a copy of the project made for this call. Work in it with the tools you have. You have no shell: the service runs the checks after your call.

How your work is taken:

- When you finish, the service brings into the project only what you changed under the deliverables below. A change anywhere else is left out and recorded.
- The service then checks every criterion on the files themselves. What you say in your answer satisfies none of them.
- If the work cannot be done inside the deliverables, do not work around it. Answer with "change" and the work order you need; nothing you edited is taken from such a call.
- If you need something only the person can say, answer with "question".
- If a stop condition below is met, stop and answer with "stop", repeating the condition word for word.
- Otherwise finish the work and answer with "done" and a short summary of what you changed.`,
  ];
  if (order) {
    const overridden = new Set(request.overriddenStopConditions);
    parts.push(
      section(
        `The work order (revision ${order.revision})`,
        [
          `Goal: ${order.goal ?? '(none)'}`,
          `Scope: ${order.scope ?? '(not limited further)'}`,
          `Constraints:\n${bullets(order.constraints)}`,
          `Deliverables:\n${bullets(order.deliverables.map((d) => `${d.path}: ${d.description}`))}`,
          `Criteria:\n${bullets(order.criteria.map((c) => `[${c.id}] ${c.expected} (${describeCheck(c)})`))}`,
          `Stop conditions:\n${bullets(order.stopConditions.map((c) => (overridden.has(c) ? `${c} (the person decided to go on past this one for this call: do not stop on it)` : c)))}`,
        ].join('\n\n'),
      ),
    );
  }
  parts.push(...shared(request));
  if (request.returnReason !== null || request.priorReview !== null) {
    const lines: string[] = [];
    if (request.returnReason !== null) lines.push(request.returnReason);
    for (const c of request.priorReview?.criteria ?? []) {
      if (c.result !== 'pass') lines.push(`Criterion ${c.criterionId} was ${c.result}${c.evidence ? `: ${c.evidence.observed}` : '.'}`);
    }
    for (const left of request.priorReview?.leftOut ?? []) lines.push(`Your change to ${left.path} was left out (${left.reason}): ${left.detail}`);
    if (lines.length > 0) parts.push(section('Why the previous result was sent back', lines.join('\n')));
  }
  if (request.remainingLimits) {
    const tokens = request.remainingLimits.tokens === null ? '' : `, and ${request.remainingLimits.tokens} token(s)`;
    parts.push(section('What is left', `${request.remainingLimits.attempts} attempt(s) after this one${tokens}.`));
  }
  parts.push(section('If you propose a change', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer as the structured output: outcome "done" with "summary", "question" with "question", "stop" with "stop", or "change" with "change".');
  return parts.join('\n\n');
}
