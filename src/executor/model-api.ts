// The model API adapter: a model the service calls itself, used as an executor.
//
// One call is a conversation the service runs. The service sends the request,
// the model answers with what it wants done (list a directory, read a file,
// write a file, compare two files), the service does it through its own
// checks and sends back what happened, until the model gives its answer in
// the shape both adapters share. The model has no access of its own: every
// read and write is the service's, decided when it is asked for.
//
// The key is named by a reference. It is read from its store when a call
// starts, handed to the provider's client, and is nowhere else: not in a
// record or a message, and not behind a wall. The process a comparison runs
// in gets the wall's own short list of variables and no network.
import Anthropic from '@anthropic-ai/sdk';
import { VERSION as SDK_VERSION } from '@anthropic-ai/sdk/version';
import type { Budget, CallStep, ModelUsage, UsageEnd, UsageEntry } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { normalizeRelativePath } from '../core/workspace.ts';
import { ViewRefusal } from '../engine/projectview.ts';
import { findProgram, WallRefusal } from '../engine/wall.ts';
import type { WorkEffort } from '../core/contracts.ts';
import { callSeconds, rejectedAnswer, takesLonger } from './adapter.ts';
import { claudeTable, claudeWorkEfforts, lighterThan, lookChoices, strongerThan, weakerThanWork, type LookWish } from './looks.ts';
import { maskedError } from './masking.ts';
import { neverConnected, OWN_CONNECTION, pause, type Wait } from './repeats.ts';
import { readModels } from './usage-facts.ts';
import type { CallRecorder, ExecutorAdapter, ExecutorRequest, ExecutorResponse, ExecutorTools, Looks, RunnableChecks, TryoutResponse, TryoutTokens, TryoutTools } from './adapter.ts';
import {
  AnswerError,
  ASKING_FOR_MORE,
  checksSection,
  earlierSection,
  goesOnSection,
  contextSection,
  CHOICES,
  INTAKE_ASKS,
  INTAKE_SCHEMA,
  failureKindIn,
  isRecord,
  keptRequest,
  limitsSection,
  objectionsSection,
  orderSection,
  parserAnswer,
  PROPOSAL_RULES,
  ROLE_SCHEMAS,
  returnedSection,
  RUN_CHECK,
  RUN_CHECK_DESCRIPTION,
  runCheckSchema,
  runnableSection,
  roleBrief,
  roleSystem,
  runResultText,
  section,
  shared,
  text,
  toResponse,
  WORK_SCHEMA,
  bullets,
} from './brief.ts';
import {
  PHASE_OF,
  type ArbiterTools,
  type ArbitrateRequest,
  type ArbitrateResponse,
  type JudgeRequest,
  type JudgeResponse,
  type JudgeTools,
  type NegotiateRequest,
  type NegotiateResponse,
  type ResolveRequest,
  type ResolveResponse,
  type RoleRequest,
  type RoleResponse,
  type RoleTools,
} from './roles.ts';
import { CredentialError, type CredentialReader } from './credentials.ts';
import { PAGE_TOOLS } from './page-tools.ts';

type Message = Anthropic.Beta.BetaMessage;
type ContentBlock = Anthropic.Beta.BetaContentBlock;
type ToolCall = Anthropic.Beta.BetaToolUseBlock;

export const MODEL_API = 'model-api';
export const MODEL_API_DEFAULT_MODEL = 'claude-opus-5-5';
// The models of a second look, by their full names: the API has no word for the newest of a kind.
const LOOK_MODELS = { haiku: 'claude-haiku-5-5', sonnet: 'claude-sonnet-5-6', opus: 'claude-opus-5-6', fable: 'claude-fable-5-2' };
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const DEFAULT_EFFORT: Effort = 'high';

// What the model can ask the service to do at each step.
export const MODEL_API_TOOLS = {
  intake: ['list_files', 'read_file'],
  execute: ['list_files', 'read_file', 'write_file', 'compare_files'],
} as const;

// What a judging role is offered. The evaluator runs commands only where the
// owner's rules let it (`mayRun`); the arbiter has no tool.
export const MODEL_API_ROLE_TOOLS = {
  negotiate: ['list_files', 'read_file'],
  judge: ['list_files', 'read_file', 'run_command'],
  arbitrate: [],
  resolve: ['list_files', 'read_file'],
} as const;

// The most requests one call of a role may make. The arbiter makes one.
export const MAX_ROLE_REQUESTS = 12;
// The same where the evaluator goes through a page, one step in a request.
export const MAX_PAGE_REQUESTS = 100;
const PICTURES = ['image/png', 'image/jpeg', 'image/webp'] as const;

// What a try-out says to the model, and the most it may write: one fixed word and nothing else, as the coding
// agent's is (see TRYOUT_PROMPT in claude-code.ts: the same text, kept here so that the adapters do not import each other).
export const MODEL_API_TRYOUT_PROMPT = 'Reply with the single word: ready';

// The text a call of the model API keeps of what it sent (the audit trail, slice 3): the instructions (the system text,
// where the call has one) and the first message. Never a key or a header, which are not part of either.
export function sentText(system: string | null, first: string): string {
  return `${system === null ? '' : `# Instructions\n\n${system}\n\n`}# First message\n\n${first}`;
}
const TRYOUT_MAX_TOKENS = 64;

const CAPABILITIES = ['workspace.write'] as const;
const PROVIDER_URL = 'https://api.anthropic.com';
// The provider's fallback for a request its model declines: another of its
// models takes the turn over. A beta, sent to the provider's own address only.
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';
// The most one request may write, thinking included. A streamed request can
// ask for this much; a turn that reaches it is a failed call.
const MAX_OUTPUT_TOKENS = 64_000;
// A call that has not answered after this many requests is not going to.
export const MAX_REQUESTS = 50;
// How often one turn of the conversation is sent at most, whatever went wrong before, and the longest the service
// waits between two tries: where the provider names a longer one, the call ends and the order waits in its place.
const TRIES = 3;
const LONGEST_WAIT_MS = 60_000;
const COMPARE_PROGRAM = 'diff';
const COMPARE_TIMEOUT_MS = 60_000;
const DETAIL_CHARS = 600;

const short = (value: string): string => (value.length > DETAIL_CHARS ? `${value.slice(0, DETAIL_CHARS)}…` : value);

// --- Where the model is called, and who pays ------------------------------------------

export type ModelEndpoint = { url: string; own: boolean; host: string } | { problem: string };

// The provider's own address, or the one `VIGIVELA_MODEL_API_URL` names (a
// gateway of the owner's; the stand-in of a test). Variables the provider's
// client would read by itself are not consulted.
export function modelEndpoint(env: NodeJS.ProcessEnv): ModelEndpoint {
  const named = text(env.VIGIVELA_MODEL_API_URL);
  if (named === null) return { url: PROVIDER_URL, own: true, host: new URL(PROVIDER_URL).host };
  let url: URL;
  try {
    url = new URL(named);
  } catch {
    return { problem: 'VIGIVELA_MODEL_API_URL is not an address the service can call.' };
  }
  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username !== '' || url.password !== '' || url.search !== '' || url.hash !== '') {
    return { problem: 'VIGIVELA_MODEL_API_URL must be a plain http or https address, without a user, a query or a fragment.' };
  }
  return { url: `${url.origin}${url.pathname.replace(/\/+$/, '')}`, own: false, host: url.host };
}

// Who pays for the model's calls: the key at the reference. Where the key is
// sent is part of that, so another address than the provider's own is named.
export function modelBillingSource(credential: string, endpoint: { own: boolean; host: string }): string {
  return `api_key:${credential}${endpoint.own ? '' : `@${endpoint.host}`}`;
}

// --- The executor ---------------------------------------------------------------------

export interface ModelApiSettings {
  // The model to ask for; null is MODEL_API_DEFAULT_MODEL.
  model: string | null;
  // The model the owner named for the planning, of which `planner()` makes an adapter.
  planningModel?: string | null;
  // The owner lets a lighter model do clear work: `lighter()` makes its adapter.
  lighterWork?: true;
  // The owner lets a stronger model do large work: `stronger()` makes its adapter.
  strongerWork?: true;
  // Where the key is kept.
  credential: string;
  // The billing source the owner agreed to when they chose the executor.
  billingSource: string;
  // The limits proposed for each order. They are the owner's, not the model's.
  budget: Budget;
  // How long one call may take before the service ends the request under way.
  callTimeoutSeconds: number;
  // The effort of a second look; every other call is made at DEFAULT_EFFORT.
  effort?: Effort;
}

type Unavailable = Extract<ExecutorResponse, { kind: 'unavailable' }>;
// A call that came to no answer. A work call and a role's end this way in the same shape.
type Failed = Extract<ExecutorResponse, { kind: 'unavailable' | 'error' }>;

const failure = (message: string, usage: UsageEntry[], retryable = false): Failed => ({ kind: 'error', message, retryable, usage });

// What a call is run with once the service has seen who pays and read the key.
interface Context {
  client: Anthropic;
  own: boolean;
  source: string;
  mask: (words: string) => string;
  signal: AbortSignal;
  // Why the call is over, once the service stopped it or its time ran out.
  ended: () => string | null;
  // Whether the call's time ran out.
  late: () => boolean;
  // Whether the service stopped the call (which comes first in `ended`).
  halted: () => boolean;
  // The time the call may take, in seconds, and what is left of it.
  limitSeconds: number;
  leftSeconds: () => number;
}

// What differs between the calls the one conversation loop carries.
interface Plan<R> {
  // What names the call's usage records.
  counted: Counted;
  params: Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'messages'>;
  first: string;
  maxRequests: number;
  // The tokens the call may use, or null where nothing limits it.
  tokensLeft: number | null;
  // The usage of a request, told to the service as it comes.
  report: (entry: UsageEntry) => void;
  act: (call: ToolCall, sent: string | undefined) => Promise<Acted>;
  // The final text of the model, read.
  answer: (said: string, usage: UsageEntry[]) => R | Failed;
  // The text the service keeps of what the call sent (`sentText`, each document given as context in place of its path
  // and digest), and where the call is told: the text when the conversation starts, then each turn's steps.
  kept: string;
  record: CallRecorder | undefined;
}

// What a tool call came to: something to tell the model, or the end of the call.
type Acted = { content: string; isError: boolean; picture?: { data: string; type: string } | null } | { end: Unavailable };

export class ModelApiExecutor implements ExecutorAdapter {
  readonly name = MODEL_API;
  readonly capabilities: readonly string[] = CAPABILITIES;
  readonly writes = 'mediated' as const;
  private readonly settings: ModelApiSettings;
  private readonly projectRoot: string;
  private readonly readCredential: CredentialReader;
  private readonly env: NodeJS.ProcessEnv;
  private readonly wait: Wait;

  // `wait` is how the service waits between two tries of a request: a test looks at the waits and does not sleep them.
  constructor(settings: ModelApiSettings, projectRoot: string, readCredential: CredentialReader, env: NodeJS.ProcessEnv = process.env, wait: Wait = pause) {
    this.settings = settings;
    this.projectRoot = projectRoot;
    this.readCredential = readCredential;
    this.env = env;
    this.wait = wait;
  }

  get model(): string {
    return this.settings.model ?? MODEL_API_DEFAULT_MODEL;
  }

  get chosenBudget(): Budget {
    return this.settings.budget;
  }

  get usageSource(): string {
    return `${MODEL_API}:${this.settings.billingSource}`;
  }

  // What an attempt records as the executor's version: the model asked for, and the client that asks.
  get version(): string {
    return `${this.model} (sdk ${SDK_VERSION})`;
  }

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    return this.call(request.projectRoot, signal, (c) => {
      const intake = request.purpose === 'intake';
      const written: string[] = [];
      const checks = !intake && tools.runCheck ? request.runnable : undefined;
      const offered: readonly string[] = intake ? MODEL_API_TOOLS.intake : [...MODEL_API_TOOLS.execute, ...(checks ? [RUN_CHECK] : [])];
      const params = requestFor(this.model, intake ? 'intake' : 'execute', c.own, checks, tools.effort);
      const brief = intake ? intakeBrief : workBrief;
      const plan: Plan<ExecutorResponse> = {
        counted: request,
        params,
        first: brief(request),
        kept: sentText(systemText(params.system), brief(keptRequest(request))),
        record: tools.record,
        maxRequests: MAX_REQUESTS,
        tokensLeft: (intake ? tools.tokensLeft : request.remainingLimits?.tokens) ?? null,
        report: (entry) => tools.reportUsage(entry),
        act: (call, sent) => this.act(call, sent, offered, tools, written),
        answer: (said, usage) => {
          const answer = answerOf(said);
          if (answer === null) return failure(`The model finished without the answer it was asked for${said.trim() === '' ? '.' : `: ${short(said.trim())}`}`, usage);
          try {
            const response = toResponse(answer, request, this.settings.budget, CAPABILITIES);
            return response.kind === 'result' ? { ...response, artifacts: written, usage } : { ...response, usage };
          } catch (error) {
            if (!(error instanceof AnswerError)) throw error;
            return { ...failure(`The model's answer is not in the agreed shape: ${error.message}`, usage), rejectedAnswers: [rejectedAnswer(c.mask(error.message), c.mask(JSON.stringify(answer)))] };
          }
        },
      };
      return this.converse(c, plan);
    }, callSeconds(this.settings.callTimeoutSeconds, tools));
  }

  workEfforts(): Promise<readonly WorkEffort[]> {
    return Promise.resolve(claudeWorkEfforts(this.model));
  }

  // The four judging roles. Each is a call of its own with its own tools, on the
  // route of a work call: the same checks of who pays, the key read at the
  // moment of use, the same conversation, the same time limit. The evaluator's two
  // stop at what the service says is left of the order's tokens, and are not told it.
  negotiate(request: NegotiateRequest, tools: RoleTools, signal: AbortSignal): Promise<NegotiateResponse> {
    return this.play(request, tools, signal, MAX_ROLE_REQUESTS, tools.tokensLeft ?? null) as Promise<NegotiateResponse>;
  }

  judge(request: JudgeRequest, tools: JudgeTools, signal: AbortSignal): Promise<JudgeResponse> {
    return this.play(request, tools, signal, request.page ? MAX_PAGE_REQUESTS : MAX_ROLE_REQUESTS, tools.tokensLeft ?? null, callSeconds(this.settings.callTimeoutSeconds, { twiceTheTime: tools.twiceTheTime === true || takesLonger(this.settings.effort) })) as Promise<JudgeResponse>;
  }

  // The arbiter is asked once and reads and runs nothing.
  arbitrate(request: ArbitrateRequest, tools: ArbiterTools, signal: AbortSignal): Promise<ArbitrateResponse> {
    return this.play(request, tools, signal, 1, null) as Promise<ArbitrateResponse>;
  }

  // The resolver may use what is left of the order's tokens, and no more.
  resolve(request: ResolveRequest, tools: RoleTools, signal: AbortSignal): Promise<ResolveResponse> {
    return this.play(request, tools, signal, MAX_ROLE_REQUESTS, request.remainingTokens) as Promise<ResolveResponse>;
  }

  // One try-out: one request from the service, outside the wall as the calls of this executor are, by the same
  // route as a work call (who pays is checked, the key is read at the moment of use from its reference, and
  // dropped after), with the same short prompt as the coding agent's and a small output limit. No tool, no
  // thinking, no schema: a plain answer. It runs no process.
  async tryout(limitSeconds: number, tools: TryoutTools, signal: AbortSignal): Promise<TryoutResponse> {
    const made = await this.call<TryoutResponse>(
      this.projectRoot,
      signal,
      async (c) => {
        let message: Message;
        tools.record?.sent(sentText(null, MODEL_API_TRYOUT_PROMPT));
        try {
          message = await c.client.beta.messages.stream({ model: this.model, max_tokens: TRYOUT_MAX_TOKENS, messages: [{ role: 'user', content: MODEL_API_TRYOUT_PROMPT }] }, { signal: c.signal }).finalMessage();
        } catch (error) {
          if (c.late()) return tryoutFailed('timeout', c.ended() ?? 'The model did not answer in time.');
          const why = c.ended();
          if (why !== null) return tryoutFailed('error', why);
          if (error instanceof Anthropic.APIError) {
            const found = failureOf(error, this.settings.credential, c.mask);
            return found.kind === 'unavailable' ? tryoutFailed(found.reason, found.detail) : tryoutFailed('error', found.message);
          }
          return tryoutFailed('error', `The model service's answer could not be read (${short(c.mask(error instanceof Error ? error.message : String(error)))}).`);
        }
        const tokens = tokenCountsOf(message);
        if (tools.record !== undefined) for (const step of stepsOfTurn(message.content, new Map(), c.mask)) tools.record.step(step);
        if (message.stop_reason === 'refusal') return tryoutFailed('error', 'The model declined the request.', tokens);
        const said = c.mask(afterFallback(message.content).text.trim());
        if (said === '') return tryoutFailed('error', 'The model gave no answer: its reply was empty.', tokens);
        return { kind: 'answered', answer: said, tokens };
      },
      limitSeconds,
    );
    if (made.kind === 'answered' || made.kind === 'failed') return made;
    return made.kind === 'unavailable' ? tryoutFailed(made.reason, made.detail) : tryoutFailed('error', made.message);
  }

  // The planning is the same key asked for the model the owner named for it.
  planner(): ExecutorAdapter | null {
    const model = this.settings.planningModel;
    return model && model !== this.model ? this.another(model) : null;
  }

  lighter(): Promise<ExecutorAdapter | null> {
    const model = this.settings.lighterWork ? lighterThan([this.model], claudeTable({ mayFable: false, ids: LOOK_MODELS })) : null;
    return Promise.resolve(model === null ? null : this.another(model));
  }

  stronger(): Promise<ExecutorAdapter | null> {
    const model = this.settings.strongerWork ? strongerThan([this.model], claudeTable({ mayFable: true, ids: LOOK_MODELS })) : null;
    return Promise.resolve(model === null ? null : this.another(model));
  }

  private another(model: string): ModelApiExecutor {
    const { planningModel: _planning, lighterWork: _lighter, strongerWork: _stronger, ...settings } = this.settings;
    return new ModelApiExecutor({ ...settings, model }, this.projectRoot, this.readCredential, this.env, this.wait);
  }

  // A second look is the same key asked for another model or more effort. The owner pays by use here, so the tier above is taken wherever there is one.
  async looks(wish: LookWish): Promise<Looks> {
    const table = claudeTable({ mayFable: true, ids: LOOK_MODELS, effort: DEFAULT_EFFORT });
    const work = wish.work.length > 0 ? wish.work : [this.model];
    return {
      list: lookChoices({ ...wish, work }, table).map((choice) => ({
        ...choice,
        adapter: new ModelApiExecutor({ ...this.settings, model: choice.model, ...(choice.effort === null ? {} : { effort: choice.effort as Effort }) }, this.projectRoot, this.readCredential, this.env, this.wait),
      })),
      weaker: (answered) => weakerThanWork(answered, work, table),
    };
  }

  // The answer of a role is returned as the model gave it (see parserAnswer), with the usage of
  // the call, and not validated: the engine's parser of the role does that.
  // The `as` of the four methods above says which role was asked; what the
  // answer is, the parser decides.
  private play(request: RoleRequest, tools: RoleTools | JudgeTools | ArbiterTools, signal: AbortSignal, maxRequests: number, tokensLeft: number | null, limitSeconds?: number): Promise<RoleResponse> {
    return this.call(this.projectRoot, signal, (c) => {
      const offered = roleToolNames(request);
      const params = roleRequestFor(this.model, request, c.own, this.settings.effort);
      const plan: Plan<RoleResponse> = {
        counted: request,
        params,
        first: roleBrief(request),
        kept: sentText(systemText(params.system), roleBrief(keptRequest(request))),
        record: tools.record,
        maxRequests,
        tokensLeft,
        report: (entry) => tools.reportUsage(entry),
        act: (call, sent) => this.actRole(call, sent, offered, tools, c.leftSeconds),
        answer: (said, usage) => {
          const answer = answerOf(said);
          if (answer === null) return failure(`The model finished without the answer it was asked for${said.trim() === '' ? '.' : `: ${short(said.trim())}`}`, usage);
          // Failures are the service's to name: a model that writes one would put an order to wait on a login or a quota it never met.
          const problem = failureKindIn(answer);
          if (problem !== null) return failure(`The model's answer ${problem}`, usage);
          // Unvalidated by design: the shape is the parser's to check. The usage is the service's, whatever the model wrote.
          return { ...parserAnswer(request, answer, CAPABILITIES), usage } as unknown as RoleResponse;
        },
      };
      return this.converse(c, plan);
    }, limitSeconds);
  }

  // One call: who pays is checked, the key is read, and the model is asked until
  // `go` is done, in the time the call may take. Nothing is asked before the
  // owner's agreement on who pays is seen to hold.
  // `limitSeconds` is the time the call may take: the owner's call limit unless a call is held to less (a try-out) or given more (JudgeTools.twiceTheTime).
  private async call<R>(projectRoot: string, signal: AbortSignal, go: (c: Context) => Promise<R | Failed>, limitSeconds: number = this.settings.callTimeoutSeconds): Promise<R | Failed> {
    const unavailable = (reason: Unavailable['reason'], detail: string): Failed => ({ kind: 'unavailable', reason, detail, usage: [] });
    const endpoint = modelEndpoint(this.env);
    if ('problem' in endpoint) return unavailable('other', endpoint.problem);
    const billing = modelBillingSource(this.settings.credential, endpoint);
    if (billing !== this.settings.billingSource) {
      return unavailable(
        'billing',
        `The model API would now be paid for by ${billing}; this project's executor was chosen with ${this.settings.billingSource}. No request was made. Restore that, or choose the executor again to agree to the new one (vigivela config executor ${MODEL_API} --credential ${this.settings.credential} --billing ${billing}).`,
      );
    }
    let key: string;
    try {
      key = await this.readCredential(this.settings.credential, projectRoot);
    } catch (error) {
      if (error instanceof CredentialError) return unavailable('login', error.message);
      throw error;
    }
    const client = makeClient(key, endpoint.url);
    // Whatever the model service or the client says about a failure is kept
    // as words on an order: the key is taken out of them first.
    const mask = (words: string): string => masked(words, key);
    const controller = new AbortController();
    const stop = (): void => controller.abort();
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    let timedOut = false;
    const deadline = Date.now() + limitSeconds * 1000;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, limitSeconds * 1000);
    try {
      return await go({
        client,
        own: endpoint.own,
        source: `${MODEL_API}:${billing}`,
        mask,
        signal: controller.signal,
        ended: () =>
          signal.aborted
            ? 'The call was stopped by the service.'
            : timedOut
              ? `The model did not give its answer within ${limitSeconds} second(s); the request under way was ended.`
              : null,
        late: () => timedOut,
        halted: () => signal.aborted,
        limitSeconds,
        leftSeconds: () => Math.max(0, deadline - Date.now()) / 1000,
      });
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', stop);
    }
  }

  // The conversation: one loop for a work call and a role's. The plan gives
  // what differs: the first message, the tools and what they do, how many
  // requests the call may make, and how its final text is read.
  private async converse<R>(c: Context, plan: Plan<R>): Promise<R | Failed> {
    const { client, own, source, mask, signal, ended, halted, limitSeconds } = c;
    const usage: UsageEntry[] = [];
    const failed = (message: string, retryable = false): Failed => ({ kind: 'error', message, retryable, usage });
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: plan.first }];
    const left = plan.tokensLeft;
    // The conversation starts: what it sends first is kept from here, whatever comes of it (the audit trail, slice 3).
    plan.record?.sent(mask(plan.kept));
    let spent = 0;
    // The requests that count against the most the call may make, and how often the turn at hand was sent.
    let counted = 0;
    let tries = 0;
    for (;;) {
      const over = ended();
      if (over !== null) return failed(over);
      if (counted >= plan.maxRequests) return failed(`The model did not give its answer within ${plan.maxRequests} request${plan.maxRequests === 1 ? '' : 's'}; the call was ended.`);
      if (left !== null && spent >= left) {
        return failed(`The requests of this call have used ${spent} token(s), and ${left} were left of the order's token budget when it started: the call was ended before another request.`);
      }
      const n = counted + 1;
      tries += 1;
      let message: Message;
      let sent: Map<string, string>;
      const began = performance.now();
      try {
        const stream = client.beta.messages.stream({ ...plan.params, messages }, { signal });
        sent = inputsAsSent(stream);
        message = await stream.finalMessage();
      } catch (error) {
        const why = ended();
        if (why !== null) {
          // The request under way was made, and what it used is not known. Its entry is returned and not reported: the service
          // records returned usage only where it is not itself stopping, so a call its own stop ends is recorded once, as cut short.
          usage.push(unmeasured(plan.counted, source, n, halted() ? 'stopped' : 'timed_out', since(began)));
          return failed(why);
        }
        const lost = lossOf(error);
        const told = error instanceof Anthropic.APIError ? failureOf(error, this.settings.credential, mask) : unreadAnswer(tries, short(mask(error instanceof Error ? error.message : String(error))));
        if (lost.sent) {
          // The request may have been paid for, and what it used never arrived: an entry of unknown size, before anything is sent again.
          const entry = unmeasured(plan.counted, source, n, 'no_result', since(began));
          plan.report(entry);
          usage.push(entry);
          counted = n;
          // Asking for this one turn again costs less than a new call, which begins the conversation anew.
          if (lost.again && tries < TRIES && counted < plan.maxRequests) continue;
          return { ...told, usage };
        }
        // Refused, or never sent: nothing was used, so it is in no record and does not count.
        const ms = lost.waitMs ?? (tries === 1 ? 500 : 1000);
        if (!lost.again || tries >= TRIES || ms > LONGEST_WAIT_MS) return { ...told, usage };
        await this.wait(ms, signal);
        if (ended() === null) continue;
        if (halted()) return failed(ended() ?? '');
        return failed(`The model did not give its answer within ${limitSeconds} second(s): the time ran out while the service waited to ask again. ${told.kind === 'error' ? told.message : told.detail}`);
      }
      counted = n;
      tries = 0;
      const entry = usageOf(message, plan.counted, source, n, since(began));
      plan.report(entry);
      usage.push(entry);
      spent += entry.totalTokens ?? 0;
      // What the model said and asked for in this turn, for the way of the call.
      if (plan.record !== undefined) for (const step of stepsOfTurn(message.content, sent, mask)) plan.record.step(step);

      // Why the model stopped, before anything of the turn is read or run: a
      // declined or cut-off turn can end in the middle of a tool's input.
      if (message.stop_reason === 'refusal') {
        const category = message.stop_details?.type === 'refusal' ? message.stop_details.category : null;
        return failed(`The model declined the request${category ? ` (${category})` : ''}. Nothing it asked for in that turn was done.`);
      }
      if (message.stop_reason === 'max_tokens') {
        return failed(`The model's turn was cut off at the output ceiling of ${MAX_OUTPUT_TOKENS} tokens. Nothing it asked for in that turn was done.`);
      }
      if (message.stop_reason === 'model_context_window_exceeded') return failed('The conversation no longer fits the model: the call was ended.');
      const turn = afterFallback(message.content);
      if (message.stop_reason === 'pause_turn') {
        messages.push({ role: 'assistant', content: turn.echo });
        continue;
      }
      if (turn.calls.length === 0) return plan.answer(turn.text, usage);
      const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
      for (const call of turn.calls) {
        const acted = await plan.act(call, sent.get(call.id));
        const why = ended();
        if (why !== null) return failed(why);
        if ('end' in acted) return { ...acted.end, usage };
        plan.record?.step({ kind: 'tool_result', id: call.id, bytes: Buffer.byteLength(acted.content), failed: acted.isError });
        const { picture } = acted;
        const shown = picture && (PICTURES as readonly string[]).includes(picture.type) ? [{ type: 'text' as const, text: acted.content }, { type: 'image' as const, source: { type: 'base64' as const, media_type: picture.type as (typeof PICTURES)[number], data: picture.data } }] : acted.content;
        results.push({ type: 'tool_result', tool_use_id: call.id, content: shown, ...(acted.isError ? { is_error: true } : {}) });
      }
      messages.push({ role: 'assistant', content: turn.echo }, { role: 'user', content: results });
    }
  }

  // Carry out one thing the model asked for. A refusal of the service is told
  // to the model, which can then reach the goal another way inside the agreement.
  private async act(call: ToolCall, sent: string | undefined, offered: readonly string[], tools: ExecutorTools, written: string[]): Promise<Acted> {
    const told = (content: string): Acted => ({ content, isError: false });
    const refused = (content: string): Acted => ({ content, isError: true });
    if (!offered.includes(call.name)) return refused(`There is no tool named "${call.name}" at this step. The tools are: ${offered.join(', ')}.`);
    const input = inputOf(sent);
    if (input === null) return unreadable(sent);
    const field = (name: string): string | null => (typeof input[name] === 'string' ? (input[name] as string) : null);
    try {
      switch (call.name) {
        case 'list_files':
        case 'read_file':
          return (await look(call.name, field('path'), tools)) ?? unreadable(sent);
        case 'write_file': {
          const path = field('path');
          const content = field('content');
          if (path === null || content === null) return unreadable(sent);
          const ref = await tools.publish(path, content);
          if (!written.includes(ref.path)) written.push(ref.path);
          return told(`Written: ${ref.path} (${ref.digest}).`);
        }
        case RUN_CHECK: {
          const name = field('name');
          if (name === null || !tools.runCheck) return unreadable(sent);
          try {
            return told(runResultText(await tools.runCheck(name)));
          } catch (error) {
            // Why it was not run, in words for the agent; a stop is seen by the caller.
            return refused((error as Error).message);
          }
        }
        default: {
          const first = field('first');
          const second = field('second');
          const output = field('output');
          if (first === null || second === null || output === null) return unreadable(sent);
          return await this.compare(first, second, output, tools, written);
        }
      }
    } catch (error) {
      return refusal(error);
    }
  }

  // The same for a role: it reads, lists and, when it may, runs a command. It writes nothing.
  private async actRole(call: ToolCall, sent: string | undefined, offered: readonly string[], tools: RoleTools | JudgeTools | ArbiterTools, leftSeconds: () => number): Promise<Acted> {
    if (!offered.includes(call.name)) return { content: `There is no tool named "${call.name}" at this step. ${offered.length === 0 ? 'There are no tools.' : `The tools are: ${offered.join(', ')}.`}`, isError: true };
    const input = inputOf(sent);
    if (input === null) return unreadable(sent);
    try {
      if (call.name === 'run_command') {
        const run = (tools as JudgeTools).run;
        const argv = input.argv;
        if (!Array.isArray(argv) || !argv.every((a): a is string => typeof a === 'string')) return unreadable(sent);
        const criterionId = input.criterionId;
        const timeout = input.timeoutSeconds;
        if ((criterionId !== undefined && typeof criterionId !== 'string') || (timeout !== undefined && (typeof timeout !== 'number' || !Number.isFinite(timeout)))) return unreadable(sent);
        try {
          const ran = await run(argv, { ...(criterionId === undefined ? {} : { criterionId }), ...(timeout === undefined ? {} : { timeoutSeconds: timeout }), leftSeconds: leftSeconds() });
          return {
            content: runResultText(ran),
            isError: false,
          };
        } catch (error) {
          // The service refuses a command with a reason the evaluator can act on (not allowed, empty, too many); a stop is seen by the caller.
          if (error instanceof Error && !(error instanceof ViewRefusal) && !(error instanceof WallRefusal)) return { content: error.message, isError: true };
          throw error;
        }
      }
      const page = (tools as JudgeTools).page;
      if (page && PAGE_TOOLS.some((t) => t.name === call.name)) {
        const { text, failed, picture } = await page(call.name, input);
        return { content: text, isError: failed, picture };
      }
      const path = typeof input.path === 'string' ? input.path : null;
      return (await look(call.name, path, tools as RoleTools)) ?? unreadable(sent);
    } catch (error) {
      return refusal(error);
    }
  }

  // The comparison: the machine's own tool, started by the service behind
  // the wall, and its output written by the service where the model named.
  private async compare(first: string, second: string, output: string, tools: ExecutorTools, written: string[]): Promise<Acted> {
    const a = normalizeRelativePath(first);
    const b = normalizeRelativePath(second);
    if (a === null || b === null) return { content: 'Give both files as paths inside the project, relative to its root, without "..".', isError: true };
    // What is compared is what the model could read: two text files of the project.
    await tools.read(a);
    await tools.read(b);
    if (findProgram(COMPARE_PROGRAM, this.env.PATH) === null) {
      return { end: { kind: 'unavailable', reason: 'not_installed', detail: `The comparison tool "${COMPARE_PROGRAM}" is not on the PATH of the service.`, usage: [] } };
    }
    const child = await tools.spawn([COMPARE_PROGRAM, '-u', '-L', a, '-L', b, '--', a, b]);
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      child.stop().catch(() => {});
    }, COMPARE_TIMEOUT_MS);
    let exit;
    try {
      exit = await child.exited;
    } finally {
      clearTimeout(timer);
    }
    if (late) return { content: `The comparison did not finish within ${COMPARE_TIMEOUT_MS / 1000} s and was stopped.`, isError: true };
    // 0: no difference. 1: differences. Anything else: the tool could not compare.
    if (exit.code !== 0 && exit.code !== 1) {
      return { content: `The comparison tool could not compare the two files${exit.stderr.trim() ? `: ${short(exit.stderr.trim())}` : '.'}`, isError: true };
    }
    const ref = await tools.publish(output, exit.stdout);
    if (!written.includes(ref.path)) written.push(ref.path);
    const lines = exit.stdout === '' ? 0 : exit.stdout.split('\n').length - (exit.stdout.endsWith('\n') ? 1 : 0);
    return {
      content: exit.code === 0 ? `The two files are the same. An empty difference was written to ${ref.path}.` : `The two files differ. The comparison tool's output (${lines} lines) was written to ${ref.path} (${ref.digest}).`,
      isError: false,
    };
  }
}

// --- The request ------------------------------------------------------------------------

const INTAKE_SYSTEM = `You are the intake step of Vigivela, a service that turns a person's request into a work order, has the work done, and checks the result itself. You are not doing the work now.

You can look at the project with list_files and read_file; paths are relative to the project root. The service carries out each call and tells you when it does not allow one. Read what you need to understand the request and no more: every request you make is paid for by the person.

${INTAKE_ASKS}`;

const WORK_SYSTEM = `You are carrying out one work order for Vigivela, a service that has work done and then checks it itself. You reach the project only through these tools, and the service carries out each call:

- list_files and read_file show the project as it is now. Paths are relative to the project root.
- write_file puts a file into the project at once. The service allows it only under the deliverables of the work order. A write anywhere else is refused and recorded, and you are told why; after several refusals the service ends the call. So do not look for another place to write: if the work cannot be done inside the deliverables, answer with "change".
- compare_files has the service run its comparison tool on two text files of the project and write the tool's output to the path you name, which must lie under the deliverables as well. When the work asks for a difference between files, use it instead of writing the difference yourself: the file then holds the tool's own output.

You cannot run commands of your own. Every request you make is paid for by the person, so read what the work needs and no more.

How your work is taken:

- After your call the service checks every criterion on the files themselves. What you say in your answer satisfies none of them. Where a criterion names a registered check, the service runs it and sends the work back with the result if it fails.
- Decide before you write. If you need something only the person can say, answer with "question". ${CHOICES} If the work cannot be done inside the deliverables, answer with "change" and the work order you need. ${ASKING_FOR_MORE} A file you wrote before such an answer stays written.
- If a stop condition of the work order is met, stop and answer with "stop", repeating the condition word for word.
- Otherwise finish the work and answer with "done" and a short summary of what you changed.`;

const PATH = { type: 'string', description: 'A path relative to the project root, without a leading slash and without "..".' } as const;

function toolsFor(offered: readonly string[], eager: boolean): Anthropic.Beta.BetaTool[] {
  // Input is streamed as the model writes it when the provider's own address
  // is called; another address may not know the field.
  const tool = (name: string, description: string, properties: Record<string, unknown>, optional: readonly string[] = []): Anthropic.Beta.BetaTool => ({
    name,
    description,
    ...(eager ? { eager_input_streaming: true } : {}),
    input_schema: { type: 'object', properties, required: Object.keys(properties).filter((k) => !optional.includes(k)), additionalProperties: false },
  });
  const all = [
    tool('list_files', 'List what one directory of the project holds. Give "." for the project root. A directory is shown with a trailing slash.', { path: PATH }),
    tool('read_file', 'Read one text file of the project.', { path: PATH }),
    tool('write_file', 'Write a text file into the project, replacing what is there. Allowed only under the deliverables of the work order.', {
      path: PATH,
      content: { type: 'string', description: 'The whole content of the file.' },
    }),
    tool('compare_files', "Have the service run its comparison tool on two text files of the project and write the tool's output, a unified difference, to a path under the deliverables.", {
      first: PATH,
      second: PATH,
      output: { type: 'string', description: 'Where the difference is written: a path relative to the project root, under the deliverables.' },
    }),
    tool(
      'run_command',
      'Have the service run a command on the result and tell you the run ID, the exit status, the signal, whether it timed out and the end of its output. Give the program and its arguments, with no shell. The project is read-only for it and there is no network.',
      {
        argv: { type: 'array', items: { type: 'string' }, description: 'The program, then its arguments.' },
        criterionId: { type: 'string', description: 'The criterion the command is for, if one.' },
        timeoutSeconds: { type: 'number', description: 'How long the command may run, in seconds.' },
      },
      ['criterionId', 'timeoutSeconds'],
    ),
  ];
  return all.filter((t) => offered.includes(t.name));
}

// What every request of a call has in common. `own` says that the provider's
// own address is called, which knows the provider's newest parameters.
export function requestFor(model: string, purpose: 'intake' | 'execute', own: boolean, checks?: RunnableChecks, effort: Effort = DEFAULT_EFFORT): Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'messages'> {
  return {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema: purpose === 'intake' ? INTAKE_SCHEMA : WORK_SCHEMA } },
    // The conversation so far is the same at every request of a call: it is read from the cache.
    cache_control: { type: 'ephemeral' },
    system: purpose === 'intake' ? INTAKE_SYSTEM : WORK_SYSTEM,
    tools: [...toolsFor(MODEL_API_TOOLS[purpose], own), ...(checks ? [{ name: RUN_CHECK, description: RUN_CHECK_DESCRIPTION, ...(own ? { eager_input_streaming: true } : {}), input_schema: runCheckSchema(checks) }] : [])],
    ...(own ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
  };
}

// What every request of a role's call has in common, as a work call's: the
// answer is the model's final text, one JSON object the service reads. No tool
// is forced and the assistant's turn is not begun for it. A role with no tool
// is sent none.
export function roleRequestFor(model: string, request: RoleRequest, own: boolean, effort: Effort = DEFAULT_EFFORT): Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'messages'> {
  const tools: Anthropic.Beta.BetaTool[] = [
    ...toolsFor(roleToolNames(request), own),
    ...(request.purpose === 'judge' && request.page ? PAGE_TOOLS.map((t) => ({ name: t.name, description: t.description, ...(own ? { eager_input_streaming: true } : {}), input_schema: { ...t.inputSchema, type: 'object' as const } })) : []),
  ];
  return {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema: ROLE_SCHEMAS[request.purpose] } },
    cache_control: { type: 'ephemeral' },
    system: roleSystem(request),
    ...(tools.length > 0 ? { tools } : {}),
    ...(own ? { betas: [FALLBACK_BETA], fallbacks: 'default' as const } : {}),
  };
}

// The tools a role's call is offered: the judge's `run_command` only where the request says it may run.
export function roleToolNames(request: RoleRequest): readonly string[] {
  const names: readonly string[] = MODEL_API_ROLE_TOOLS[request.purpose];
  if (request.purpose !== 'judge') return names;
  return request.mayRun ? [...names, ...(request.page ? PAGE_TOOLS.map((t) => t.name) : [])] : names.filter((n) => n !== 'run_command');
}

export { roleBrief };

export function intakeBrief(request: ExecutorRequest): string {
  const parts = [...shared(request)];
  if (request.workOrder?.goal) {
    parts.push(section('The draft so far', `Goal: ${request.workOrder.goal}\nDeliverables:\n${bullets(request.workOrder.deliverables.map((d) => `${d.path}: ${d.description}`))}`));
  }
  parts.push(...goesOnSection(request), ...earlierSection(request), ...objectionsSection(request), section('What a proposal holds', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer in the agreed shape: outcome "proposal" with "proposal", or outcome "question" with "question".');
  return parts.join('\n\n');
}

export function workBrief(request: ExecutorRequest): string {
  const parts = [...orderSection(request), ...runnableSection(request), ...shared(request), ...goesOnSection(request), ...returnedSection(request), ...limitsSection(request)];
  parts.push(section('If you propose a change', PROPOSAL_RULES), checksSection(request), ...contextSection(request));
  parts.push('Give your answer in the agreed shape: outcome "done" with "summary", "question" with "question", "stop" with "stop", or "change" with "change".');
  return parts.join('\n\n');
}

// --- What came back --------------------------------------------------------------------

// The input of each tool call as the model service sent it, by the id of the
// call: the pieces of text of a stream, put together and not yet read.
function inputsAsSent(stream: { on(event: 'streamEvent', listener: (event: Anthropic.Beta.BetaRawMessageStreamEvent) => void): unknown }): Map<string, string> {
  const open = new Map<number, { id: string; text: string }>();
  const sent = new Map<string, string>();
  stream.on('streamEvent', (event) => {
    if (event.type === 'content_block_start') {
      if (event.content_block.type === 'tool_use') open.set(event.index, { id: event.content_block.id, text: '' });
    } else if (event.type === 'content_block_delta') {
      const block = open.get(event.index);
      if (block && event.delta.type === 'input_json_delta') block.text += event.delta.partial_json;
    } else if (event.type === 'content_block_stop') {
      const block = open.get(event.index);
      if (block) sent.set(block.id, block.text);
      open.delete(event.index);
    }
  });
  return sent;
}

// What a tool call asks for, read strictly: one JSON object, whole. A call
// without input sends no text at all.
export function inputOf(sent: string | undefined): Record<string, unknown> | null {
  if (sent === undefined) return null;
  if (sent.trim() === '') return {};
  try {
    const parsed: unknown = JSON.parse(sent);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// A tool call whose input could not be read: the model is told what it sent, and can ask again.
function unreadable(sent: string | undefined): Acted {
  return { content: JSON.stringify({ INVALID_JSON: sent ?? '' }), isError: true };
}

// The two things every conversation of the service lets the model do: list a
// directory and read a file. Null when `path` is not a string.
async function look(name: string, path: string | null, tools: Pick<RoleTools, 'read' | 'list'>): Promise<Acted | null> {
  if (path === null) return null;
  if (name === 'list_files') {
    const listing = await tools.list(path);
    const names = listing.entries.map((e) => (e.kind === 'directory' ? `${e.name}/` : e.kind === 'link' ? `${e.name} (a link)` : e.name));
    if (names.length === 0) return { content: '(the directory is empty)', isError: false };
    return { content: `${names.join('\n')}${listing.more > 0 ? `\n(and ${listing.more} more that are not listed)` : ''}`, isError: false };
  }
  return { content: await tools.read(path), isError: false };
}

// What a tool's failure comes to: a refusal the model is told, the end of the call, or a fault.
function refusal(error: unknown): Acted {
  if (error instanceof ViewRefusal) return { content: error.message, isError: true };
  if (error instanceof WallRefusal) return { end: { kind: 'unavailable', reason: 'confinement', detail: error.message, usage: [] } };
  // A write the service did not allow, with its reason. A call the service ended is seen by the caller.
  if (error instanceof VigivelaError) return { content: error.message, isError: true };
  throw error;
}

// The part of a turn that counts. Where a fallback model took a turn over,
// what the declined model had begun lies before the last "fallback" block:
// none of the tool calls there is run, and of it only text is sent back.
// What one turn of the model did, for the way of its call (the audit trail, slice 3): each text it counts (after the
// last fallback, as `afterFallback` reads a turn) is a message, each tool_use a tool call with its input as the model
// service sent it. Its thinking is not kept. The words are masked of the key here; the service masks them again.
export function stepsOfTurn(content: readonly ContentBlock[], sent: ReadonlyMap<string, string>, mask: (words: string) => string): CallStep[] {
  const counted = content.slice(content.findLastIndex((b) => b.type === 'fallback') + 1);
  const steps: CallStep[] = [];
  for (const block of counted) {
    if (block.type === 'text') steps.push({ kind: 'message', text: mask(block.text) });
    else if (block.type === 'tool_use') steps.push({ kind: 'tool_call', id: block.id, name: block.name, input: mask(sent.get(block.id) ?? JSON.stringify(block.input ?? null)) });
  }
  return steps;
}

// The system text of a request, as text.
function systemText(system: Omit<Anthropic.Beta.MessageCreateParamsNonStreaming, 'messages'>['system']): string | null {
  if (system === undefined) return null;
  return typeof system === 'string' ? system : system.map((b) => b.text).join('\n\n');
}

export function afterFallback(content: readonly ContentBlock[]): { echo: ContentBlock[]; calls: ToolCall[]; text: string } {
  const last = content.findLastIndex((b) => b.type === 'fallback');
  const echo = content.filter((b, i) => i >= last || b.type === 'text' || b.type === 'fallback');
  const counted = content.slice(last + 1);
  return {
    echo,
    calls: counted.filter((b): b is ToolCall => b.type === 'tool_use'),
    text: counted
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join(''),
  };
}

// The answer, when the turn's text is one JSON object.
function answerOf(said: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(said);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// What one request used. Input counts every token the model read: new input
// and what was written to or read from the prompt cache. Where a fallback
// model took the request over, each attempt the provider reports is counted,
// and the source names the model that answered.
// A work call is named by its purpose, the revision and its attempt; a role's call by its purpose and the ID of its role call, which no
// other call has: a canary run's calls are all the first of their revision, so a number would name several of them alike.
type Counted = Pick<ExecutorRequest, 'purpose' | 'revision' | 'attempt' | 'priorReview'> | Pick<RoleRequest, 'purpose' | 'call' | 'roleCallId'>;

// The n-th request of a call, by a name that is the same if it is reported twice.
const callIdOf = (request: Counted, n: number): string =>
  'roleCallId' in request ? `${MODEL_API}:${request.purpose}:${request.roleCallId}:${n}` : `${MODEL_API}:${request.purpose}:r${request.revision}:${request.attempt}:${n}`;
const phaseOf = (request: Counted): UsageEntry['phase'] =>
  'call' in request ? PHASE_OF[request.purpose] : request.purpose === 'intake' ? 'intake' : request.priorReview === null ? 'execution' : 'retry';

// The time a request took, in whole milliseconds.
const since = (began: number): number => Math.max(0, Math.round(performance.now() - began));

// A request that was made and whose size is not known: its answer could not be read, or it was under way when the call ended.
export function unmeasured(request: Counted, source: string, n: number, end: UsageEnd | null = null, durationMs: number | null = null): UsageEntry {
  return { callId: callIdOf(request, n), phase: phaseOf(request), source, inputTokens: null, outputTokens: null, totalTokens: null, models: null, turns: null, durationMs, end };
}

// How a request ended, from the provider's stop reason. A reason this version does not know is other.
function endOfReason(reason: string | null | undefined): UsageEnd {
  switch (reason) {
    case 'end_turn':
    case 'tool_use':
    case 'stop_sequence':
    case 'pause_turn':
      return 'success';
    case 'refusal':
      return 'declined';
    case 'max_tokens':
      return 'max_tokens';
    default:
      return 'other';
  }
}

// The models that ran in one request, each with its counts added up. Each attempt the provider lists counts under the model it
// names; one with no name (a compaction has none) under the model that answered, where no fallback took over, and else the
// list is null, not guessed. Without a list of attempts the answer's own usage is the one attempt. A count that is null stays
// null when added to another.
function modelsOf(message: Pick<Message, 'usage' | 'model'>): ModelUsage[] | null {
  const attempts = message.usage.iterations ?? [];
  const fellBack = attempts.some((i) => i.type === 'fallback_message');
  const listed: Array<{ model: string | null; usage: Pick<Message['usage'], 'input_tokens' | 'cache_creation' | 'cache_creation_input_tokens' | 'cache_read_input_tokens' | 'output_tokens'> }> =
    attempts.length > 0 ? attempts.map((i) => ({ model: 'model' in i && typeof i.model === 'string' ? i.model : null, usage: i })) : [{ model: message.model, usage: message.usage }];
  // long: the cache written for an hour. said: some attempt told it. unsaid: one that wrote to the cache did not.
  const added = new Map<string, { fresh: number | null; output: number | null; read: number | null; write: number | null; long: number; said: boolean; unsaid: boolean }>();
  const plus = (a: number | null, b: number | null | undefined): number | null => (a === null || typeof b !== 'number' ? null : a + b);
  for (const item of listed) {
    let name = item.model;
    if (name === null) {
      if (fellBack) return null;
      name = message.model;
    }
    const u = item.usage;
    const known = added.get(name);
    if (known === undefined) {
      const first = (v: unknown): number | null => (typeof v === 'number' ? v : null);
      added.set(name, { fresh: first(u.input_tokens), output: first(u.output_tokens), read: first(u.cache_read_input_tokens), write: first(u.cache_creation_input_tokens), long: 0, said: false, unsaid: false });
    } else {
      known.fresh = plus(known.fresh, u.input_tokens);
      known.output = plus(known.output, u.output_tokens);
      known.read = plus(known.read, u.cache_read_input_tokens);
      known.write = plus(known.write, u.cache_creation_input_tokens);
    }
    const counted = added.get(name)!;
    const long = u.cache_creation?.ephemeral_1h_input_tokens;
    if (typeof long === 'number') {
      counted.long += long;
      counted.said = true;
    } else if ((u.cache_creation_input_tokens ?? 0) > 0) counted.unsaid = true;
  }
  return readModels([...added].map(([model, n]) => ({ model, freshInputTokens: n.fresh, outputTokens: n.output, cacheReadTokens: n.read, cacheWriteTokens: n.write, cacheWriteLongTokens: n.said && !n.unsaid ? n.long : undefined })));
}

// What one request used, counted as `usageOf` counts it: every token the model read, and what it wrote.
function tokenCountsOf(message: Pick<Message, 'usage'>): { inputTokens: number; outputTokens: number; totalTokens: number } {
  const attempts = message.usage.iterations ?? [];
  const counted = attempts.length > 0 ? attempts : [message.usage];
  let input = 0;
  let output = 0;
  for (const u of counted) {
    input += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
    output += u.output_tokens;
  }
  return { inputTokens: input, outputTokens: output, totalTokens: input + output };
}

function tryoutFailed(failure: Extract<TryoutResponse, { kind: 'failed' }>['failure'], detail: string, tokens: TryoutTokens | null = null): TryoutResponse {
  return { kind: 'failed', failure, detail, tokens };
}

export function usageOf(message: Pick<Message, 'usage' | 'model'> & { stop_reason?: Message['stop_reason'] }, request: Counted, source: string, n: number, durationMs: number | null = null): UsageEntry {
  const attempts = message.usage.iterations ?? [];
  const { inputTokens: input, outputTokens: output } = tokenCountsOf(message);
  const fellBack = attempts.some((i) => i.type === 'fallback_message');
  return {
    callId: callIdOf(request, n),
    phase: phaseOf(request),
    source: fellBack ? `${source} (answered by ${message.model})` : source,
    inputTokens: input,
    outputTokens: output,
    totalTokens: input + output,
    models: modelsOf(message),
    turns: null,
    durationMs,
    end: endOfReason(message.stop_reason),
  };
}

// Words with no key in them: the key of this call wherever it stands, and
// anything else in the shape of one.
export function masked(words: string, key: string): string {
  return words
    .split(key)
    .join('<key>')
    .replace(/\bsk-[A-Za-z0-9_-]{6,}/g, '<key>')
    .replace(/\bBearer\s+(?!<key>)\S+/g, 'Bearer <key>');
}

// The provider's client, with the key and the address the service gives it
// and nothing of its own finding. A key or an address among the service's
// variables is not read once these are given. It would still take extra
// request headers from a variable, which can carry another key, so it is
// made without that variable; its own log and its tracing are off, so that
// nothing of a request reaches the service's log. It sends a request once:
// left to itself it would send one again up to twice and tell nobody, and
// whether a turn is asked for again is for the conversation to decide.
function makeClient(key: string, url: string): Anthropic {
  const headers = process.env.ANTHROPIC_CUSTOM_HEADERS;
  delete process.env.ANTHROPIC_CUSTOM_HEADERS;
  try {
    return new Anthropic({ apiKey: key, baseURL: url, logLevel: 'off', openTelemetry: false, maxRetries: 0, fetchOptions: { ...OWN_CONNECTION } });
  } finally {
    // Put back: the variable is the owner's, for whatever else they start with it.
    if (headers !== undefined) process.env.ANTHROPIC_CUSTOM_HEADERS = headers;
  }
}

// What became of a request that brought no message. `sent`: the service took it, or may have, so it may have been paid for.
// `again`: whether the same request may be made again. `waitMs`: how long the provider asks to wait first, or null.
type Loss = { sent: true; again: boolean } | { sent: false; again: boolean; waitMs: number | null };

// The provider's code for a cap on spending that is reached: asking again fails until the month ends or the cap is raised.
const SPENT = 'enforced_spend_limit_reached';

function lossOf(error: unknown): Loss {
  // Not an answer of the model service: a tool input that could not be read at all, or a stream that broke.
  if (!(error instanceof Anthropic.APIError)) return { sent: true, again: true };
  if (error instanceof Anthropic.APIConnectionError) return neverConnected(error) ? { sent: false, again: true, waitMs: null } : { sent: true, again: true };
  // An error inside the stream, after the request was accepted.
  if (error.status === undefined) return { sent: true, again: error.type === 'overloaded_error' || error.type === 'api_error' || error.type === 'timeout_error' };
  // An answer with an error status, by the provider's own rule (its page on errors, "Retries").
  // Whether one of 500 and above is paid for is not documented; it is taken for a refusal, as the provider's client takes it.
  const said = error.headers?.get('x-should-retry');
  const passing = said === 'true' || (said !== 'false' && (error.status === 408 || error.status === 409 || error.status === 429 || error.status >= 500));
  return { sent: false, again: passing && error.errorCode !== SPENT, waitMs: namedWait(error.headers) };
}

// The wait an answer names, read as the provider's client reads it: in milliseconds, in seconds, or as a date. Null where it names none that lies ahead.
function namedWait(headers: Headers | undefined): number | null {
  const ahead = (ms: number): number | null => (Number.isFinite(ms) && ms > 0 ? ms : null);
  const exact = ahead(Number.parseFloat(headers?.get('retry-after-ms') ?? ''));
  if (exact !== null) return exact;
  const named = headers?.get('retry-after') ?? '';
  const seconds = Number.parseFloat(named);
  return ahead(Number.isNaN(seconds) ? Date.parse(named) - Date.now() : seconds * 1000);
}

// An answer that came and could not be read, after `tries` requests for the same turn.
const unreadAnswer = (tries: number, said: string): Failed => failure(`The model service's answer could not be read${tries === 1 ? '' : `, and the turn was asked for ${tries} times`} (${said}).`, [], true);

// A request the model service did not answer with a message, by the class of
// the client's error: never by its text. The client's words open with the
// status and close with the request's id, which is what a person needs to
// take it up with the provider.
export function failureOf(error: InstanceType<typeof Anthropic.APIError>, credential: string, mask: (words: string) => string): Extract<ExecutorResponse, { kind: 'unavailable' | 'error' }> {
  const said = short(maskedError(mask(error.message)));
  const unavailable = (reason: Unavailable['reason'], detail: string): Unavailable => ({ kind: 'unavailable', reason, detail, usage: [] });
  const failed = (message: string, retryable: boolean): Extract<ExecutorResponse, { kind: 'error' }> => ({ kind: 'error', message, retryable, usage: [] });
  const login = (): Unavailable => unavailable('login', `The model service refused the key at ${credential}: ${said}`);
  const quota = (): Unavailable => unavailable('quota', `The model service takes no more requests for the key at ${credential} now: ${said}`);
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) return login();
  if (error instanceof Anthropic.RateLimitError || error instanceof Anthropic.PaymentRequiredError) return quota();
  // No whole answer, or the model service's own failure: another try may work. Only where no connection was made is it certain that nothing was used.
  if (error instanceof Anthropic.APIConnectionError) {
    return failed(neverConnected(error) ? `The model service could not be reached: ${said}` : `The model service gave no whole answer, and the request may have reached it: ${said}`, true);
  }
  if (error instanceof Anthropic.InternalServerError) return failed(`The model service failed: ${said}`, true);
  // An error that arrives inside a stream has no status: its type says what it is.
  if (error.status === undefined) {
    if (error.type === 'rate_limit_error' || error.type === 'billing_error') return quota();
    if (error.type === 'authentication_error' || error.type === 'permission_error') return login();
    if (error.type === 'overloaded_error' || error.type === 'api_error' || error.type === 'timeout_error') return failed(`The model service failed: ${said}`, true);
  }
  return { ...failed(`The model service rejected the request: ${said}`, false), ...(error instanceof Anthropic.NotFoundError ? { notOffered: true as const } : {}) };
}
