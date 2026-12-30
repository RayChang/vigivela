// The local Codex app-server stdio protocol, as 0.179.0 and later speak it. The service
// never forwards raw provider responses, account identities or error text.
import { isRecord } from './brief.ts';
import { maskedError } from './masking.ts';
import { MAX_LINE_BYTES, type DuplexChannel } from './process.ts';
import type { AgentTools, AgentToolResult } from './agent-tools.ts';
import type { Passing, UsageEnd } from '../core/contracts.ts';
import type { TryoutTokens } from './adapter.ts';
import type { OfferedModel } from './looks.ts';
import { VERSION } from '../core/version.ts';

// The lowest version of Codex that Vigivela works with. Codex updates itself, so no highest one is set: what a call needs of it
// (the isolated thread, the items of a turn, its requests) is checked in each call instead.
export const CODEX_MINIMUM_VERSION = '0.179.0';
// Why this version cannot be used, or null when it can.
export const codexTooOld = (version: string): string | null => Bun.semver.order(version, CODEX_MINIMUM_VERSION) >= 0 ? null
  : `Codex CLI ${version} is too old: Vigivela needs ${CODEX_MINIMUM_VERSION} or later. Update Codex CLI and try again.`;
export const PASSIVE_LIMITS = { supportsLunaReserve: false, excludeResetCreditDetails: true } as const;

type ObjectValue = Record<string, unknown>;
type FailureReason = 'login' | 'billing' | 'quota' | 'confinement' | 'other';

export class CodexFailure extends Error {
  readonly reason: FailureReason;
  readonly passes?: Passing;
  // The model asked for is not to be had.
  notOffered = false;
  constructor(reason: FailureReason, message: string, passes?: Passing) {
    super(message);
    this.reason = reason;
    if (passes) this.passes = passes;
  }
}

// An error whose message Vigivela wrote itself, with any provider text masked and shortened: its words may be kept in a record.
export class CodexFault extends Error {}
const DETAIL_CHARS = 600;
const short = (value: string): string => (value.length > DETAIL_CHARS ? `${value.slice(0, DETAIL_CHARS)}…` : value);
const quoted = (value: unknown): string => short(maskedError(typeof value === 'string' ? value : value === undefined || value === null ? '' : JSON.stringify(value)));
// Names the method a frame carried, never the frame's content: it may hold the model's own words.
function invalid(method?: unknown): never {
  throw new CodexFault('Codex returned an unexpected protocol message' + (typeof method === 'string' ? ` (${quoted(method)}).` : '.'));
}
const object = (value: unknown): ObjectValue => isRecord(value) ? value : invalid();
const identifier = (value: unknown): string => typeof value === 'string' && value.length > 0 && value.length <= 256 ? value : invalid();
const count = (value: unknown): number | null => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
const rpcId = (value: unknown): value is string | number => (typeof value === 'string' && value.length > 0 && value.length <= 256) || (typeof value === 'number' && Number.isSafeInteger(value));

// These notifications carry no request for service authority. A new server
// request is never treated as a notification, even if the method is familiar.
const passiveNotifications = new Set([
  'account/updated', 'account/rateLimits/updated', 'thread/started', 'thread/status/changed',
  'warning', 'deprecationNotice', 'configWarning', 'serverRequest/resolved', 'skills/changed',
]);

// What a turn may tell of. A notification outside both lists is news of a later version: it asks nothing of the service, so
// it is passed over, unless its name says that something acts beside the service's own tools, or changes or ends the thread.
const turnNotifications = new Set([
  'thread/tokenUsage/updated', 'item/started', 'item/completed', 'error', 'model/rerouted', 'turn/started', 'turn/completed',
  'item/agentMessage/delta', 'item/plan/delta', 'item/reasoning/summaryTextDelta',
  'item/reasoning/summaryPartAdded', 'item/reasoning/textDelta', 'turn/plan/updated',
  'turn/moderationMetadata', 'model/safetyBuffering/updated', 'model/verification',
  'modelProvider/authRecoveryStarted', 'modelProvider/authRecoveryCompleted', 'thread/compacted',
]);
const ACTING = /^(item\/(?!agentMessage\/|plan\/|reasoning\/)|(hook|command|process|mcpServer|fs|externalAgentConfig|autoApprovalReview|windowsSandbox)\/|turn\/diff\/|thread\/(environment|realtime|settings|goal|queue)\/|thread\/(closed|deleted|reverted|archived)$)/;

function passive(frame: ObjectValue): boolean {
  if (Object.hasOwn(frame, 'id') || typeof frame.method !== 'string') return false;
  if (frame.method === 'remoteControl/status/changed') {
    if (object(frame.params).status !== 'disabled') throw new CodexFailure('confinement', 'Codex reported active remote control.');
    return true;
  }
  return passiveNotifications.has(frame.method) || (!turnNotifications.has(frame.method) && !ACTING.test(frame.method));
}

export class CodexProtocol {
  private nextId = 0;
  private pending: ObjectValue[] = [];
  private pendingBytes = 0;

  private readonly channel: DuplexChannel;
  constructor(channel: DuplexChannel) { this.channel = channel; }

  async initialize(): Promise<void> {
    const answer = await this.request('initialize', { clientInfo: { name: 'vigivela', version: VERSION }, capabilities: { experimentalApi: true, explicitGatewayOauth: true } });
    if (typeof answer.userAgent !== 'string') invalid();
    await this.channel.send({ method: 'initialized' });
  }

  async request(method: string, params: unknown, duringTurn = false): Promise<ObjectValue> {
    const id = ++this.nextId;
    await this.channel.send({ id, method, params });
    for (;;) {
      const frame = object(await this.channel.receive());
      if (frame.id === id && !Object.hasOwn(frame, 'method')) {
        if (Object.hasOwn(frame, 'error')) {
          const said = isRecord(frame.error) ? quoted(frame.error.message) : '';
          throw new CodexFault(`The Codex server refused the protocol request ${quoted(method)}${said ? `: ${said}` : '.'}`);
        }
        return object(frame.result);
      }
      if (passive(frame)) continue;
      if (!duringTurn || typeof frame.method !== 'string') invalid(frame.method);
      // turn/started and even a tool request can precede the turn/start reply.
      // Buffer these until the acknowledged thread and turn are known.
      const bytes = Buffer.byteLength(JSON.stringify(frame));
      this.pendingBytes += bytes;
      if (this.pendingBytes > MAX_LINE_BYTES || this.pending.length >= 1024) invalid();
      this.pending.push(frame);
    }
  }

  async receive(): Promise<ObjectValue> {
    const frame = this.pending.shift();
    if (frame) {
      this.pendingBytes -= Buffer.byteLength(JSON.stringify(frame));
      return frame;
    }
    return object(await this.channel.receive());
  }

  async finish(): Promise<void> {
    // The transport has ended successfully. Only already queued passive
    // notifications can follow the completed turn, never another action.
    for (;;) {
      let frame: ObjectValue;
      try { frame = await this.receive(); }
      catch (error) {
        if (error instanceof Error && error.message === 'The agent output is closed.') return;
        throw error;
      }
      if (!passive(frame)) invalid();
    }
  }

  reply(id: string | number, result: AgentToolResult): Promise<void> {
    const text = result.ok ? JSON.stringify(result.value) : result.error;
    if (text === undefined || Buffer.byteLength(text) > MAX_LINE_BYTES / 2) {
      return this.channel.send({ id, result: { success: false, contentItems: [{ type: 'inputText', text: 'The tool result exceeds its limit.' }] } });
    }
    const picture = result.ok ? result.picture : undefined;
    const fits = picture !== undefined && picture.data.length <= MAX_LINE_BYTES / 2;
    return this.channel.send({ id, result: { success: result.ok, contentItems: [{ type: 'inputText', text }, ...(fits ? [{ type: 'inputImage', imageUrl: `data:${picture.type};base64,${picture.data}` }] : [])] } });
  }
}

// Only the personal included-subscription modes currently have an agreed
// payer policy. Other auth or spend-based plans are unusable until qualified.
const supportedPlans = new Set(['plus', 'pro', 'prolite', 'promax']);
export function payerOf(raw: unknown): string {
  const reply = object(raw);
  if (!isRecord(reply.account) || reply.account.type !== 'chatgpt') throw new CodexFailure('login', 'Codex needs a managed ChatGPT login.');
  const plan = reply.account.planType;
  if (typeof plan !== 'string' || !supportedPlans.has(plan)) throw new CodexFailure('billing', 'The Codex subscription payer is not supported.');
  return 'subscription:' + plan;
}

function limitSnapshot(raw: ObjectValue): ObjectValue {
  return isRecord(raw.rateLimitsByLimitId) && isRecord(raw.rateLimitsByLimitId.codex) ? raw.rateLimitsByLimitId.codex : object(raw.rateLimits);
}

// A structured, confirmed passing limit. The longest exhausted window governs
// availability. Invalid or missing time is left for the engine's bounded wait.
export function passingLimit(raw: unknown, payer: string, now: number): Passing | null {
  const reply = object(raw);
  const limits = limitSnapshot(reply);
  if (reply.ordinaryUsageAllowed !== false || limits.rateLimitReachedType !== 'rate_limit_reached' ||
      limits.spendControlReached !== false || 'subscription:' + limits.planType !== payer) return null;
  const credits = limits.credits;
  if (!isRecord(credits) || credits.hasCredits !== false || credits.unlimited !== false) return null;
  const exceeded = [limits.primary, limits.secondary].filter((window): window is ObjectValue => isRecord(window) && typeof window.usedPercent === 'number' && Number.isFinite(window.usedPercent) && window.usedPercent >= 100);
  if (exceeded.length === 0) return null;
  const resets = exceeded.map(window => count(window.resetsAt));
  if (resets.some(reset => reset === null || reset * 1000 <= now || reset * 1000 > now + 8 * 86400_000)) return { until: null };
  return { until: new Date(Math.max(...resets as number[]) * 1000).toISOString() };
}

export async function checkAccount(protocol: CodexProtocol, expectedPayer?: string): Promise<string> {
  const payer = payerOf(await protocol.request('account/read', { refreshToken: false }));
  if (expectedPayer !== undefined && payer !== expectedPayer) throw new CodexFailure('billing', 'Codex would be paid for by a different subscription.');
  const reply = await protocol.request('account/rateLimits/read', PASSIVE_LIMITS);
  const limits = limitSnapshot(reply);
  if ('subscription:' + limits.planType !== payer || limits.spendControlReached !== false ||
      !isRecord(limits.credits) || limits.credits.hasCredits !== false || limits.credits.unlimited !== false) {
    throw new CodexFailure('billing', 'Codex could not confirm included subscription usage without additional credits.');
  }
  if (reply.ordinaryUsageAllowed !== true) {
    const passes = passingLimit(reply, payer, Date.now());
    if (passes) throw new CodexFailure('quota', 'The included Codex subscription is at its usage limit.', passes);
    throw new CodexFailure('other', 'Codex could not confirm available included subscription usage.');
  }
  return payer;
}

// The models the account can ask for, with the efforts of each, as the client lists them. A page that is not understood ends the list.
// `hidden`: with those the client does not offer by itself but takes when they are named.
export async function modelList(protocol: CodexProtocol, hidden = false): Promise<OfferedModel[]> {
  const found: OfferedModel[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page++) {
    const reply = await protocol.request('model/list', { limit: 100, ...(hidden ? { includeHidden: true } : {}), ...(cursor === null ? {} : { cursor }) });
    for (const entry of Array.isArray(reply.data) ? reply.data : []) {
      if (!isRecord(entry) || typeof entry.model !== 'string' || (entry.hidden === true && !hidden)) continue;
      const efforts = (Array.isArray(entry.supportedReasoningEfforts) ? entry.supportedReasoningEfforts : []).flatMap((e) => (isRecord(e) && typeof e.reasoningEffort === 'string' ? [e.reasoningEffort] : []));
      found.push({ model: entry.model, efforts, standard: typeof entry.defaultReasoningEffort === 'string' ? entry.defaultReasoningEffort : null });
    }
    if (typeof reply.nextCursor !== 'string' || reply.nextCursor === '') break;
    cursor = reply.nextCursor;
  }
  return found;
}

export interface TurnInput {
  instructions: string;
  brief: string;
  schema: object;
  model: string | null;
  // Null or absent leaves the model's own.
  effort?: string | null;
  payer: string;
  // The version of the client that was started; the thread must be of it.
  version: string;
}

export interface TurnUsage extends TryoutTokens {
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}

export function usageOfTotal(raw: unknown): TurnUsage {
  const unknown: TurnUsage = { inputTokens: null, outputTokens: null, totalTokens: null, cacheReadTokens: null, cacheWriteTokens: null };
  if (!isRecord(raw)) return unknown;
  const input = count(raw.inputTokens);
  const output = count(raw.outputTokens);
  const total = count(raw.totalTokens);
  const read = count(raw.cachedInputTokens);
  const write = raw.cacheWriteInputTokens === undefined ? 0 : count(raw.cacheWriteInputTokens);
  const reasoning = count(raw.reasoningOutputTokens);
  if (input === null || output === null || total === null || read === null || write === null || reasoning === null ||
      read + write > input || reasoning > output || input + output !== total) return unknown;
  return { inputTokens: input, outputTokens: output, totalTokens: total, cacheReadTokens: read, cacheWriteTokens: write };
}

export interface TurnObservation {
  began: boolean;
  model: string | null;
  usage: TurnUsage;
  end: UsageEnd;
  durationMs: number | null;
}

export const emptyObservation = (): TurnObservation => ({ began: false, model: null, usage: usageOfTotal(null), end: 'no_result', durationMs: null });

const allowedItems = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'dynamicToolCall', 'contextCompaction']);

// Fresh isolated thread, acknowledged before any order data is sent.
// `said` is told each message of the agent's own as it completes, for the way of the call (the audit trail, slice 3).
export async function runTurn(protocol: CodexProtocol, tools: AgentTools, input: TurnInput, seen: TurnObservation, signal?: AbortSignal, said?: (text: string) => void): Promise<ObjectValue> {
  const started = await protocol.request('thread/start', {
    ...(input.model === null ? {} : { model: input.model }),
    modelProvider: 'openai', approvalPolicy: 'never', sandbox: 'read-only',
    baseInstructions: input.instructions, developerInstructions: input.instructions,
    ephemeral: true, isolatedDynamicTools: true, environments: [], selectedCapabilityRoots: [],
    allowProviderModelFallback: false, useSearchMcp: false,
    dynamicTools: tools.functions.map(fn => ({ ...fn, type: 'function', deferLoading: false })),
  });
  const thread = object(started.thread);
  if (started.isolatedDynamicTools !== true || thread.ephemeral !== true || thread.cliVersion !== input.version ||
      started.modelProvider !== 'openai' || started.approvalPolicy !== 'never' ||
      !Array.isArray(thread.environments) || thread.environments.length !== 0) {
    throw new CodexFailure('confinement', 'Codex did not acknowledge the required isolated thread.');
  }
  if (typeof started.model !== 'string' || started.model.length === 0 || started.model.length > 200 || (input.model !== null && input.model !== started.model)) {
    const failure = new CodexFailure('billing', 'Codex did not confirm the requested model.');
    failure.notOffered = input.model !== null;
    throw failure;
  }
  seen.model = started.model;
  const threadId = identifier(thread.id);
  // From this point a provider call might have occurred, even if the reply is lost.
  seen.began = true;
  const reply = await protocol.request('turn/start', {
    threadId, environments: [], input: [{ type: 'text', text: input.brief }], outputSchema: input.schema,
    approvalPolicy: 'never', ...(input.effort ? { effort: input.effort } : {}),
  }, true);
  const turn = object(reply.turn);
  const turnId = identifier(turn.id);
  let final: string | null = null;
  let fallback: string | null = null;
  let fatalError = false;
  for (;;) {
    if (signal?.aborted) throw new Error('stopped');
    const frame = await protocol.receive();
    if (signal?.aborted) throw new Error('stopped');
    const method = frame.method;
    if (typeof method !== 'string') invalid();
    if (Object.hasOwn(frame, 'id')) {
      if (method !== 'item/tool/call' || !rpcId(frame.id)) invalid(method);
      const params = object(frame.params);
      if (params.threadId !== threadId || params.turnId !== turnId ||
          (params.namespace !== null && params.namespace !== undefined)) invalid(method);
      if (final !== null) invalid(method);
      fallback = null;
      const result = await tools.call({ id: identifier(params.callId), name: identifier(params.tool), arguments: params.arguments });
      if (signal?.aborted) throw new Error('stopped');
      await protocol.reply(frame.id, result);
      continue;
    }
    if (passive(frame)) continue;
    const params = object(frame.params);
    if (params.threadId !== threadId) invalid(method);
    if (method === 'turn/started' || method === 'turn/completed') {
      const eventTurn = object(params.turn);
      if (eventTurn.id !== turnId) invalid(method);
      if (method === 'turn/started') continue;
      seen.durationMs = count(eventTurn.durationMs);
      if (eventTurn.status !== 'completed' || eventTurn.error != null || fatalError) {
        seen.end = eventTurn.status === 'interrupted' ? 'stopped' : 'error';
        const failure = isRecord(eventTurn.error) ? eventTurn.error.codexErrorInfo : null;
        if (failure === 'usageLimitExceeded' || failure === 'rateLimitExceeded') {
          const limits = await protocol.request('account/rateLimits/read', PASSIVE_LIMITS);
          const passes = passingLimit(limits, input.payer, Date.now());
          if (passes) throw new CodexFailure('quota', 'The included Codex subscription is at its usage limit.', passes);
        }
        if (failure === 'unauthorized') throw new CodexFailure('login', 'Codex reported that the login is unavailable.');
        const error = isRecord(eventTurn.error) ? eventTurn.error : {};
        const why = [quoted(error.message), quoted(error.codexErrorInfo)].filter(part => part !== '');
        throw new CodexFault(`Codex did not complete its turn (${quoted(eventTurn.status)})${why.length > 0 ? `: ${why.join(' / ')}` : '.'}`);
      }
      const answer = final ?? fallback;
      if (answer === null) throw new CodexFault('Codex did not return a final structured answer.');
      let parsed: unknown;
      try { parsed = JSON.parse(answer); } catch { throw new CodexFault('Codex did not return a valid structured answer.'); }
      seen.end = 'success';
      return object(parsed);
    }
    if (params.turnId !== turnId) invalid(method);
    if (method === 'thread/tokenUsage/updated') {
      seen.usage = usageOfTotal(object(params.tokenUsage).total);
    } else if (method === 'item/started' || method === 'item/completed') {
      const item = object(params.item);
      if (typeof item.type !== 'string' || !allowedItems.has(item.type)) throw new CodexFailure('confinement', 'Codex reported an undeclared tool or activity.');
      if (method === 'item/completed' && item.type === 'agentMessage') {
        if (typeof item.text !== 'string' || Buffer.byteLength(item.text) > MAX_LINE_BYTES / 2) invalid(method);
        said?.(item.text);
        if (item.phase === 'final_answer') { if (final !== null) invalid(method); final = item.text; }
        else if (item.phase === null || item.phase === undefined) fallback = item.text;
      }
    } else if (method === 'error') {
      if (params.willRetry !== true) fatalError = true;
    } else if (method === 'model/rerouted') {
      const to = identifier(params.toModel);
      if (input.model !== null && to !== input.model) throw new CodexFailure('billing', 'Codex moved the turn to a model other than the requested one.');
      seen.model = to;
    } else if (!turnNotifications.has(method)) invalid(method);
  }
}
