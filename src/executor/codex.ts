// The private Codex app-server adapter. All project actions go through the
// broker, and the official client's startup is provided by trusted service code.
import type { Budget, UsageEntry, UsagePhase } from '../core/contracts.ts';
import type { AgentChild, AgentSpawnOptions, AgentTools } from './agent-tools.ts';
import type { WorkEffort } from '../core/contracts.ts';
import { callSeconds, takesLonger } from './adapter.ts';
import type { CallRecorder, ExecutorAdapter, ExecutorRequest, ExecutorResponse, ExecutorTools, Looks, TryoutResponse, TryoutTools } from './adapter.ts';
import { CHOICES, INTAKE_ASKS, INTAKE_SCHEMA, OUTPUT_SHOWN, WORK_SCHEMA, ROLE_SCHEMAS, failureKindIn, keptRequest, parserAnswer, roleBrief, roleSystem, toResponse, type RoleToolWords } from './brief.ts';
import { relaxed, strict } from './codex-schema.ts';
import { codexTable, codexWorkEfforts, lighterThan, lookChoices, strongerThan, weakerThanWork, type LookWish, type OfferedModel } from './looks.ts';
import { intakeBrief, workBrief } from './model-api.ts';
import { CodexFailure, CodexFault, CodexProtocol, modelList, checkAccount, emptyObservation, runTurn, type TurnObservation } from './codex-protocol.ts';
import { PHASE_OF, type ArbiterTools, type ArbitrateRequest, type ArbitrateResponse, type JudgeRequest, type JudgeResponse, type JudgeTools, type NegotiateRequest, type NegotiateResponse, type ResolveRequest, type ResolveResponse, type RoleRequest, type RoleResponse, type RoleTools } from './roles.ts';

export const CODEX_CLI = 'codex-cli';
export const CODEX_TOOLS = { intake: ['read_file', 'list_directory'], execute: ['read_file', 'list_directory', 'replace_file'] } as const;
const LOOK = 'Use read_file and list_directory to inspect the project. All paths are project-relative. Reading a file returns its text and digest. You have no native project access.';
const roleWords: RoleToolWords = {
  look: LOOK,
  none: 'You have the evidence in the request and no project tools.',
  judge: {
    run: LOOK + ' Use run_check with the criterion ID and an argument vector to run a permitted check. The service runs it in a separate offline wall against a read-only candidate and returns its run ID and output. ' + OUTPUT_SHOWN,
    noRun: LOOK + ' The owner has not authorized commands, so answer fail if reading alone shows failure and cannot_judge otherwise.',
  },
  commands: 'Use run_check for a criterion when needed, and cite only the run IDs you received.',
};
const CAPABILITIES = ['workspace.write'] as const;
const INTAKE = 'You turn the request into a checkable Vigivela work order. Read what you need. Do not edit files. ' + INTAKE_ASKS + ' ' + LOOK;
const WORK = 'You perform one approved Vigivela work order. ' + LOOK + ' Use replace_file with the digest returned by read_file, or null to create a new file. Only changes inside approved deliverables can be imported. No worker shell is available; run_check, where you have it, has the service run a check of the project by its name. If work requires a changed agreement, answer change. If a stop condition is met, repeat it with outcome stop. If only the person can answer, return question. ' + CHOICES + ' Otherwise return done and summarize the changes.';

export interface CodexSettings {
  billingSource: string;
  model: string | null;
  // The model the owner named for the planning, of which `planner()` makes an adapter.
  planningModel?: string | null;
  // The owner lets a lighter model do clear work: `lighter()` makes its adapter.
  lighterWork?: true;
  // The owner lets a stronger model do large work: `stronger()` makes its adapter.
  strongerWork?: true;
  budget: Budget;
  callTimeoutSeconds: number;
  // Set where the model above is one the owner named for a part of the order, which may be a name the account does not have.
  named?: true;
  // The effort of a second look; null or absent leaves the model's own.
  effort?: string | null;
}

export interface CodexLaunch {
  argv: readonly string[];
  // The version of the client these arguments start.
  version: string;
  options?: AgentSpawnOptions;
  accountFingerprint?: string | null;
  release?: () => void;
}

type Start = () => Promise<CodexLaunch>;
// What a call's record says of the client and the account behind it, each null where it cannot be told.
export interface CodexFacts { version: string | null; fingerprint: string | null }
type Failed = Extract<ExecutorResponse, { kind: 'unavailable' | 'error' }>;
type CallResult = { answer: Record<string, unknown>; seen: TurnObservation } | { failure: Failed; seen: TurnObservation };

// The client opens a thread for any name and fails only at the turn, in words of the provider's: whether the account has the
// model is asked of its list first. A list that says nothing refuses nothing.
async function checkOffered(protocol: CodexProtocol, model: string): Promise<void> {
  const list = await modelList(protocol, true);
  if (list.length === 0 || list.some((m) => m.model === model)) return;
  const failure = new CodexFailure('other', `The account's list of models does not have ${model}.`);
  failure.notOffered = true;
  throw failure;
}

export class CodexExecutor implements ExecutorAdapter {
  readonly name = CODEX_CLI;
  readonly agentTools = true;
  // A call holds Vigivela's login of Codex until it ends (CodexAccount.launch).
  readonly oneCall = true;
  readonly writes = 'work_copy';
  readonly capabilities = CAPABILITIES;
  readonly chosenBudget: Budget;
  readonly model?: string;
  readonly usageSource: string;

  private readonly settings: CodexSettings;
  private readonly launch: Start;
  private readonly look: (() => Promise<CodexFacts>) | undefined;
  private readonly offered: (() => Promise<OfferedModel[]>) | undefined;
  private known: OfferedModel[] = [];
  private facts: CodexFacts = { version: null, fingerprint: null };
  // `offered` asks for the models the account has.
  constructor(settings: CodexSettings, launch: Start, look?: () => Promise<CodexFacts>, offered?: () => Promise<OfferedModel[]>) {
    this.offered = offered;
    this.settings = settings;
    this.launch = launch;
    this.look = look;
    this.chosenBudget = settings.budget;
    if (settings.model !== null) this.model = settings.model;
    this.usageSource = CODEX_CLI + ':' + settings.billingSource;
  }

  // The version of the program as last found; "unknown" before it was looked for or when it cannot be used.
  get version(): string { return this.facts.version ?? 'unknown'; }
  get accountFingerprint(): string | null { return this.facts.fingerprint; }

  async prepare(): Promise<void> {
    this.facts = { version: null, fingerprint: null };
    if (this.look) this.facts = await this.look();
  }

  // `kept` is the copy of the first turn's input the service keeps (each document given as context in place of its path
  // and digest), told to `record` once the client started; the agent's own messages follow as the way of the call, and
  // the broker tells it of each callback (the audit trail, slice 3).
  private async call(agent: AgentTools | undefined, input: { instructions: string; brief: string; schema: object }, kept: { text: string; record: CallRecorder | undefined }, signal: AbortSignal, seconds = this.settings.callTimeoutSeconds, effort = this.settings.effort ?? null): Promise<CallResult> {
    const seen = emptyObservation();
    let child: AgentChild | null = null;
    let release: (() => void) | undefined;
    let timedOut = false;
    const cancellation = new AbortController();
    const interrupt = (): void => {
      cancellation.abort();
      if (child) void child.stop();
    };
    const timer = setTimeout(() => { timedOut = true; interrupt(); }, seconds * 1000);
    signal.addEventListener('abort', interrupt, { once: true });
    try {
      if (!agent) throw new CodexFailure('confinement', 'Codex needs the service-owned tool interface.');
      if (signal.aborted) throw new Error('stopped');
      const launch = await this.launch();
      release = launch.release;
      this.facts = { version: launch.version, fingerprint: launch.accountFingerprint ?? null };
      if (signal.aborted || timedOut) throw new Error('stopped');
      child = await agent.start(launch.argv, launch.options);
      kept.record?.sent(kept.text);
      if (signal.aborted || timedOut) throw new Error('stopped');
      const active = child;
      // A model callback may be waiting for a separate evaluator command.
      // Abort the call promptly so the engine can also stop that command.
      const stopped = new Promise<never>((_, reject) => {
        if (cancellation.signal.aborted) reject(new Error('stopped'));
        else cancellation.signal.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
      });
      const conversation = async (): Promise<Record<string, unknown>> => {
        const protocol = new CodexProtocol(active.channel);
        await protocol.initialize();
        await checkAccount(protocol, this.settings.billingSource);
        if (this.settings.named && this.settings.model !== null) await checkOffered(protocol, this.settings.model);
        if (cancellation.signal.aborted) throw new Error('stopped');
        const said = kept.record === undefined ? undefined : (text: string): void => kept.record?.step({ kind: 'message', text });
        const answer = await runTurn(protocol, agent, { ...input, schema: strict(input.schema), model: this.settings.model, effort, payer: this.settings.billingSource, version: launch.version }, seen, cancellation.signal, said);
        active.channel.closeInput();
        const exit = await active.exited;
        if (exit.code !== 0 || cancellation.signal.aborted) throw new Error('An incomplete Codex process.');
        await protocol.finish();
        return relaxed(answer, input.schema) as Record<string, unknown>;
      };
      const answer = await Promise.race([conversation(), stopped]);
      return { answer, seen };
    } catch (error) {
      seen.end = signal.aborted ? 'stopped' : timedOut ? 'timed_out' : 'error';
      const failure: Failed = error instanceof CodexFailure && !timedOut && !signal.aborted
        ? { kind: 'unavailable', reason: error.reason, detail: error.message, ...(error.passes ? { passes: error.passes } : {}), ...(error.notOffered ? { notOffered: true as const } : {}), usage: [] }
        : { kind: 'error', message: signal.aborted ? 'The Codex call was stopped.' : timedOut ? 'The Codex call timed out.' : error instanceof CodexFault ? error.message : 'Codex did not return a verified result.', retryable: false, usage: [] };
      return { failure, seen };
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', interrupt);
      try { if (child) await child.stop(); } finally { release?.(); }
    }
  }

  private usage(seen: TurnObservation, callId: string, phase: UsagePhase): UsageEntry[] {
    if (!seen.began) return [];
    const { inputTokens, outputTokens, totalTokens, cacheReadTokens, cacheWriteTokens } = seen.usage;
    const fresh = inputTokens === null || cacheReadTokens === null || cacheWriteTokens === null ? null : inputTokens - cacheReadTokens - cacheWriteTokens;
    return [{
      callId, phase, source: this.usageSource, inputTokens, outputTokens, totalTokens,
      models: seen.model === null ? null : [{ model: seen.model, freshInputTokens: fresh, outputTokens, cacheReadTokens, cacheWriteTokens }],
      turns: 1, durationMs: seen.durationMs, end: seen.end,
    }];
  }

  async run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse> {
    const intake = request.purpose === 'intake';
    const brief = intake ? intakeBrief : workBrief;
    const result = await this.call(tools.agent, { instructions: intake ? INTAKE : WORK, brief: brief(request), schema: intake ? INTAKE_SCHEMA : WORK_SCHEMA }, { text: brief(keptRequest(request)), record: tools.record }, signal, callSeconds(this.settings.callTimeoutSeconds, tools), tools.effort);
    const usage = this.usage(result.seen, CODEX_CLI + ':' + request.purpose + ':r' + request.revision + ':' + request.attempt, intake ? 'intake' : request.priorReview === null ? 'execution' : 'retry');
    if ('failure' in result) return { ...result.failure, usage };
    try {
      return { ...toResponse(result.answer, request, this.settings.budget, this.capabilities), usage };
    } catch {
      return { kind: 'error', message: 'Codex returned an invalid work-order answer.', retryable: false, usage };
    }
  }

  private async role(request: RoleRequest, tools: RoleTools | ArbiterTools, signal: AbortSignal, seconds?: number): Promise<RoleResponse> {
    const result = await this.call(tools.agent, { instructions: roleSystem(request, roleWords), brief: roleBrief(request, roleWords), schema: ROLE_SCHEMAS[request.purpose] }, { text: roleBrief(keptRequest(request), roleWords), record: tools.record }, signal, seconds);
    const usage = this.usage(result.seen, CODEX_CLI + ':' + request.purpose + ':' + request.roleCallId, PHASE_OF[request.purpose]);
    if ('failure' in result) return { ...result.failure, usage };
    if (failureKindIn(result.answer)) return { kind: 'error', message: 'Codex returned an invalid role answer.', retryable: false, usage };
    return { ...parserAnswer(request, result.answer, this.capabilities), usage } as RoleResponse;
  }

  async negotiate(request: NegotiateRequest, tools: RoleTools, signal: AbortSignal): Promise<NegotiateResponse> {
    return await this.role(request, tools, signal) as NegotiateResponse;
  }
  async judge(request: JudgeRequest, tools: JudgeTools, signal: AbortSignal): Promise<JudgeResponse> {
    return await this.role(request, tools, signal, callSeconds(this.settings.callTimeoutSeconds, { twiceTheTime: tools.twiceTheTime === true || takesLonger(this.settings.effort) })) as JudgeResponse;
  }
  async arbitrate(request: ArbitrateRequest, tools: ArbiterTools, signal: AbortSignal): Promise<ArbitrateResponse> {
    return await this.role(request, tools, signal) as ArbitrateResponse;
  }
  async resolve(request: ResolveRequest, tools: RoleTools, signal: AbortSignal): Promise<ResolveResponse> {
    return await this.role(request, tools, signal) as ResolveResponse;
  }

  // The planning is the same client asked for the model the owner named for it.
  planner(): ExecutorAdapter | null {
    const model = this.settings.planningModel;
    return model && model !== this.settings.model ? this.another(model, this.settings.effort ?? null, true) : null;
  }

  async lighter(usual: readonly string[]): Promise<ExecutorAdapter | null> {
    if (!this.settings.lighterWork) return null;
    // A list that cannot be read names no model.
    const model = lighterThan(this.settings.model === null ? usual : [this.settings.model], codexTable(await this.models()));
    return model === null ? null : this.another(model, null, true);
  }

  async stronger(usual: readonly string[]): Promise<ExecutorAdapter | null> {
    if (!this.settings.strongerWork) return null;
    const model = strongerThan(this.settings.model === null ? usual : [this.settings.model], codexTable(await this.models()));
    return model === null ? null : this.another(model, null, true);
  }

  async workEfforts(models: readonly string[]): Promise<readonly WorkEffort[]> {
    // A list that cannot be read refuses no level.
    return codexWorkEfforts(this.settings.model, models, await this.models());
  }

  // Kept once it was read: asking for it waits for a call that is under way, and a review is not to wait for that of
  // another order.
  private async models(): Promise<OfferedModel[]> {
    if (this.known.length === 0) this.known = (await this.offered?.().catch(() => [])) ?? [];
    return this.known;
  }

  // A second look is the same client asked for another model or more effort, from the list of the account. Only the included
  // subscription is used, whatever the model (`checkAccount`).
  async looks(wish: LookWish): Promise<Looks> {
    const table = codexTable((await this.offered?.()) ?? []);
    const work = wish.work.length > 0 || this.settings.model === null ? wish.work : [this.settings.model];
    return {
      list: lookChoices({ ...wish, work }, table).map((choice) => ({
        ...choice,
        adapter: this.another(choice.model, choice.effort),
      })),
      weaker: (answered) => weakerThanWork(answered, work, table),
    };
  }

  // The same client for another model or effort, with what is known of it now: a look can be recorded before it is prepared.
  private another(model: string | null, effort: string | null, named = false): CodexExecutor {
    const { planningModel: _planning, lighterWork: _lighter, strongerWork: _stronger, ...settings } = this.settings;
    const made = new CodexExecutor({ ...settings, model, effort, ...(named ? { named } : {}) }, this.launch, this.look, this.offered);
    made.facts = this.facts;
    made.known = this.known;
    return made;
  }

  async tryout(limitSeconds: number, tools: TryoutTools, signal: AbortSignal): Promise<TryoutResponse> {
    const result = await this.call(tools.agent, { instructions: 'Return a JSON object whose answer is ready.', brief: 'Reply with ready.', schema: { type: 'object', properties: { answer: { type: 'string', enum: ['ready'] } }, required: ['answer'], additionalProperties: false } }, { text: 'Reply with ready.', record: tools.record }, signal, limitSeconds);
    const { inputTokens, outputTokens, totalTokens } = result.seen.usage;
    const tokens = { inputTokens, outputTokens, totalTokens };
    if ('failure' in result) return { kind: 'failed', failure: result.seen.end === 'timed_out' ? 'timeout' : result.failure.kind === 'error' ? 'error' : result.failure.reason, detail: result.failure.kind === 'error' ? result.failure.message : result.failure.detail, tokens: result.seen.began ? tokens : null };
    if (result.answer.answer !== 'ready') return { kind: 'failed', failure: 'error', detail: 'Codex returned an invalid try-out answer.', tokens };
    return { kind: 'answered', answer: 'ready', tokens };
  }
}
