// OpenAI's Responses API, one request at a time: what is sent, and what came
// back that may be acted on. The conversation, the tools' work and the records
// are the caller's.
//
// The provider's client library is not used: one POST and the reading of a
// stream of events is all there is to it, and a library takes settings from
// the environment that the owner did not give to Vigivela.
import { isRecord } from './brief.ts';
import { masked } from './model-api.ts';

export const OPENAI_URL = 'https://api.openai.com/v1';

// How often a request the provider was too busy for is made, all in all, and
// the longest pause it may ask for in between.
const TRIES = 3;
const LONGEST_PAUSE_MS = 30_000;
const DETAIL_CHARS = 600;
// More than any answer holds. What is longer is no answer.
const STREAM_CHARS = 64 * 1024 * 1024;
// What is read of a refusal. Its reason is a few lines.
const REFUSAL_BYTES = 256 * 1024;

type Schema = Record<string, unknown>;

export interface ResponsesTool {
  name: string;
  description: string;
  parameters: Schema;
}

export interface ResponsesRequest {
  // The address, without the last part ("/responses").
  url: string;
  key: string;
  // The reference of the key, for messages.
  credential: string;
  model: string;
  instructions: string;
  // The conversation so far: personSays, then each turn's `echo` and the toolResults.
  input: readonly unknown[];
  tools: readonly ResponsesTool[];
  answer: { name: string; schema: Schema };
  effort: 'low' | 'medium' | 'high';
  // The most the model may write in this turn, its reasoning included; null where the address takes no such limit.
  ceiling: number | null;
}

// What a request used: nothing, so much, or an amount that never arrived.
export type Used = 'none' | 'unknown' | { input: number; output: number; total: number };

export interface ToolCall {
  id: string;
  name: string;
  // The input as the model wrote it. It can be cut off or be no JSON at all: read it strictly.
  sent: string;
}

export type Asked =
  // A turn the provider said is complete. `echo` is sent back as it is in the next request.
  | { kind: 'turn'; echo: unknown[]; calls: ToolCall[]; said: string; model: string | null; tokens: Used }
  | { kind: 'unavailable'; reason: 'login' | 'quota'; detail: string; tokens: Used }
  // `unread`: the answer did not arrive whole, or none came after the request may have been sent. The same request may be made again.
  | { kind: 'failed'; message: string; retryable: boolean; unread: boolean; tokens: Used };

type Failure = Exclude<Asked, { kind: 'turn' }>;

export const personSays = (content: string): unknown => ({ type: 'message', role: 'user', content });

// This interface has no mark for a call that was refused or failed: the words say it.
export const toolResult = (callId: string, content: string, failed: boolean): unknown => ({ type: 'function_call_output', call_id: callId, output: failed ? `Not done: ${content}` : content });

// --- The request ------------------------------------------------------------------------

function bodyOf(request: ResponsesRequest): Record<string, unknown> {
  return {
    model: request.model,
    instructions: request.instructions,
    input: request.input,
    ...(request.tools.length === 0 ? {} : { tools: request.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: strictSchema(t.parameters), strict: true })) }),
    reasoning: { effort: request.effort },
    text: { format: { type: 'json_schema', name: request.answer.name, strict: true, schema: strictSchema(request.answer.schema) } },
    ...(request.ceiling === null ? {} : { max_output_tokens: request.ceiling }),
    // Nothing of the conversation is kept by the provider for later requests: each holds it whole.
    store: false,
    stream: true,
  };
}

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve) => {
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
    if (signal.aborted) done();
  });

// Make one request and read its answer. A provider that says it is busy is
// asked again, a few times; nothing else is, because such a request may have
// been worked on and paid for.
export async function ask(request: ResponsesRequest, signal: AbortSignal, wait: (ms: number, signal: AbortSignal) => Promise<void> = pause): Promise<Asked> {
  const body = JSON.stringify(bodyOf(request));
  const tell = teller(request);
  let headers: Headers;
  try {
    headers = new Headers({ authorization: `Bearer ${request.key}`, 'content-type': 'application/json', accept: 'text/event-stream' });
  } catch {
    return tell.unsendable();
  }
  for (let n = 1; ; n += 1) {
    if (signal.aborted) return tell.ended('none');
    let response: Response;
    try {
      response = await fetch(`${request.url}/responses`, {
        method: 'POST',
        headers,
        body,
        signal,
        // The key is for this address. Where another one is named, nothing is sent there.
        redirect: 'manual',
      });
    } catch (error) {
      if (signal.aborted) return tell.ended('unknown');
      return tell.unreachable(error);
    }
    if (response.ok) return await readTurn(response, request, signal, tell);
    const problem = await problemOf(response);
    if (signal.aborted) return tell.ended('none');
    const refused = tell.refused(response, problem);
    if (n === TRIES || !busy(response.status, refused.code)) return refused.failure;
    const ms = pauseBefore(n, response.headers.get('retry-after'));
    if (ms > LONGEST_PAUSE_MS) return refused.failure;
    await wait(ms, signal);
  }
}

// The time the provider names, in seconds or as a date; without one, one second and then two.
function pauseBefore(n: number, named: string | null): number {
  if (named !== null && named.trim() !== '') {
    const ms = /^\d+(\.\d+)?$/.test(named.trim()) ? Number(named) * 1000 : Date.parse(named) - Date.now();
    if (Number.isFinite(ms)) return Math.max(0, ms);
  }
  return n * 1000;
}

// --- What went wrong ----------------------------------------------------------------------

interface Problem {
  code: string | null;
  message: string;
}

// Limits of money: asking again changes nothing.
const SPENT = new Set([
  'insufficient_quota',
  'credit_balance_exhausted',
  'organization_spend_limit_exceeded',
  'project_spend_limit_exceeded',
  'api_key_spend_limit_exceeded',
  'organization_usage_limit_exceeded',
]);
const TOO_FAST = new Set(['rate_limit_exceeded', 'slow_down']);
const PROVIDERS_OWN = new Set(['server_error', 'server_is_overloaded']);
// The provider stopped the conversation itself. Its guide says not to go on with it.
const STOPPED = 'misalignment_policy_violation';

const busy = (status: number, code: string | null): boolean => (status === 429 && !SPENT.has(code ?? '')) || status === 500 || status === 502 || status === 503 || status === 504;

const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

async function problemOf(response: Response): Promise<Problem> {
  try {
    const decoder = new TextDecoder();
    let said = '';
    let bytes = 0;
    for await (const chunk of response.body ?? []) {
      said += decoder.decode(chunk, { stream: true });
      bytes += chunk.length;
      if (bytes > REFUSAL_BYTES) break;
    }
    const parsed: unknown = JSON.parse(said);
    const error = isRecord(parsed) && isRecord(parsed.error) ? parsed.error : {};
    // A limit of money is named by the code, or by the broader type alone.
    const type = str(error.type);
    return { code: str(error.code) ?? (type !== null && SPENT.has(type) ? type : null), message: str(error.message) ?? '' };
  } catch {
    return { code: null, message: '' };
  }
}

// The failures of a request, in words that hold no key.
function teller(request: ResponsesRequest) {
  const short = (words: string): string => {
    const clean = masked(words, request.key);
    return clean.length > DETAIL_CHARS ? `${clean.slice(0, DETAIL_CHARS)}…` : clean;
  };
  const failed = (message: string, retryable: boolean, tokens: Used, unread = false): Failure => ({ kind: 'failed', message, retryable, unread, tokens });
  const login = (said: string, tokens: Used): Failure => ({ kind: 'unavailable', reason: 'login', detail: `The model service refused the key at ${request.credential}: ${said}`, tokens });
  const quota = (said: string, tokens: Used): Failure => ({ kind: 'unavailable', reason: 'quota', detail: `The model service takes no more requests for the key at ${request.credential} now: ${said}`, tokens });
  return {
    short,
    failed,
    ended: (tokens: Used): Failure => failed('The request was ended by the service.', false, tokens),
    unsendable: (): Failure => ({ kind: 'unavailable', reason: 'login', detail: `The key at ${request.credential} cannot be used: it holds a character that no request can carry, such as the end of a line.`, tokens: 'none' }),
    unread: (why: string): Failure => failed(`The model service's answer did not arrive whole: ${short(why)}`, true, 'unknown', true),
    // No answer at all. Only where no connection was made is it certain that nothing was used; any other
    // failure of the request may have come after it was sent, and is told like an answer that did not arrive.
    unreachable: (error: unknown): Failure => {
      const code = isRecord(error) || error instanceof Error ? str((error as { code?: unknown }).code) : null;
      const never = code !== null && ['ConnectionRefused', 'ECONNREFUSED', 'ENOTFOUND', 'FailedToOpenSocket'].includes(code);
      const detail = short(error instanceof Error ? error.message : String(error));
      if (never) return failed(`The model service could not be reached: ${detail}`, true, 'none');
      return failed(`The model service gave no answer, and the request may have reached it: ${detail}`, true, 'unknown', true);
    },
    // An answer with a status that is no success: the request was not worked on.
    refused: (response: Response, problem: Problem): { code: string | null; failure: Failure } => {
      const { status } = response;
      const id = response.headers.get('x-request-id');
      const said = short([`${status}${problem.code === null ? '' : ` ${problem.code}`}`, ...(id === null ? [] : [`(request ${id})`]), problem.message].filter(Boolean).join(' '));
      const failure = (): Failure => {
        if (status >= 300 && status < 400) return failed(`The model service sent the request on to another address, which is not followed: ${said}`, false, 'none');
        if (status === 401 || (status === 403 && problem.code !== STOPPED)) return login(said, 'none');
        if (status === 402 || status === 429) return quota(said, 'none');
        if (status === 408 || status === 409 || status >= 500) return failed(`The model service failed: ${said}`, true, 'none');
        if (problem.code === 'context_length_exceeded') return failed(`The conversation no longer fits the model: ${said}`, false, 'none');
        return failed(`The model service rejected the request: ${said}`, false, 'none');
      };
      return { code: problem.code, failure: failure() };
    },
    // A failure told inside the stream has no status, and work was done before it.
    broke: (problem: Problem, id: string | null): Failure => {
      const said = short([problem.code, ...(id === null ? [] : [`(request ${id})`]), problem.message].filter(Boolean).join(' '));
      if (problem.code !== null && (SPENT.has(problem.code) || TOO_FAST.has(problem.code))) return quota(said, 'unknown');
      if (problem.code !== null && PROVIDERS_OWN.has(problem.code)) return failed(`The model service failed: ${said}`, true, 'unknown');
      return failed(`The model service ended the turn: ${said}`, false, 'unknown');
    },
  };
}

// --- What came back ------------------------------------------------------------------------

class Unreadable extends Error {}

// The events of a stream, each the JSON object of its "data" lines. An event
// counts when the empty line after it has come: what is left at the end of a
// stream is a piece of one.
export async function* eventsOf(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, unknown>> {
  const decoder = new TextDecoder();
  let rest = '';
  let data: string[] = [];
  let length = 0;
  for await (const chunk of body) {
    const piece = decoder.decode(chunk, { stream: true });
    length += piece.length;
    if (length > STREAM_CHARS) throw new Unreadable('it is longer than any answer');
    const lines = (rest + piece).split('\n');
    rest = lines.pop() ?? '';
    for (const raw of lines) {
      const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
      if (line.startsWith('data:')) data.push(line.slice(line.startsWith('data: ') ? 6 : 5));
      if (line !== '' || data.length === 0) continue;
      const text = data.join('\n');
      data = [];
      if (text === '[DONE]') continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new Unreadable('an event in it is no JSON');
      }
      if (isRecord(parsed)) yield parsed;
    }
  }
}

function usedOf(usage: unknown): Used {
  if (!isRecord(usage)) return 'unknown';
  const count = (value: unknown): number | null => (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null);
  // The input holds what was read from the provider's cache; the output holds the reasoning.
  const [input, output, total] = [count(usage.input_tokens), count(usage.output_tokens), count(usage.total_tokens)];
  return input === null || output === null ? 'unknown' : { input, output, total: total ?? input + output };
}

// What a complete turn holds, or a refusal in it.
function contentOf(items: readonly Record<string, unknown>[]): { calls: ToolCall[]; said: string; refusal: string | null } {
  const calls: ToolCall[] = [];
  let said = '';
  let refusal: string | null = null;
  for (const item of items) {
    if (item.type === 'function_call') {
      const [id, name] = [str(item.call_id), str(item.name)];
      if (id === null || name === null || typeof item.arguments !== 'string') throw new Unreadable('a tool call in it lacks its id, its name or its input');
      if (item.status !== undefined && item.status !== 'completed') throw new Unreadable('a tool call in it is not finished');
      calls.push({ id, name, sent: item.arguments });
    } else if (item.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content as unknown[]) {
        if (!isRecord(part)) continue;
        if (part.type === 'refusal') refusal = str(part.refusal) ?? 'no reason given';
        // A remark on the way to the answer is marked as one.
        if (part.type === 'output_text' && typeof part.text === 'string' && item.phase !== 'commentary') said += part.text;
      }
    }
  }
  return { calls, said, refusal };
}

async function readTurn(response: Response, request: ResponsesRequest, signal: AbortSignal, tell: ReturnType<typeof teller>): Promise<Asked> {
  const arrived: { at: number; item: Record<string, unknown> }[] = [];
  try {
    if (response.body === null) return tell.unread('it is empty');
    for await (const event of eventsOf(response.body)) {
      if (event.type === 'response.output_item.done') {
        if (isRecord(event.item)) arrived.push({ at: typeof event.output_index === 'number' ? event.output_index : arrived.length, item: event.item });
        continue;
      }
      const id = response.headers.get('x-request-id');
      if (event.type === 'error') return tell.broke({ code: str(event.code), message: str(event.message) ?? '' }, id);
      if (event.type !== 'response.completed' && event.type !== 'response.incomplete' && event.type !== 'response.failed') continue;
      if (!isRecord(event.response)) return tell.unread('its last event is empty');
      const last = event.response;
      if (event.type === 'response.failed') {
        const error = isRecord(last.error) ? last.error : {};
        return tell.broke({ code: str(error.code), message: str(error.message) ?? '' }, id);
      }
      const tokens = usedOf(last.usage);
      if (event.type === 'response.incomplete') {
        const reason = isRecord(last.incomplete_details) ? str(last.incomplete_details.reason) : null;
        const why =
          reason === 'max_output_tokens'
            ? `was cut off at the output ceiling${request.ceiling === null ? '' : ` of ${request.ceiling} tokens`}`
            : reason === 'content_filter'
              ? "was stopped by the provider's filter"
              : `was not finished (${tell.short(reason ?? 'no reason given')})`;
        return tell.failed(`The model's turn ${why}. Nothing it asked for in that turn was done.`, false, tokens);
      }
      // Their order is the provider's: what the model thought goes back before the call it led to.
      const items = arrived.sort((a, b) => a.at - b.at).map((a) => a.item);
      const { calls, said, refusal } = contentOf(items);
      if (refusal !== null) return tell.failed(`The model declined the request: ${tell.short(refusal)} Nothing it asked for in that turn was done.`, false, tokens);
      return { kind: 'turn', echo: items, calls, said, model: str(last.model), tokens };
    }
    if (signal.aborted) return tell.ended('unknown');
    return tell.unread('it stopped before the turn was complete');
  } catch (error) {
    if (signal.aborted) return tell.ended('unknown');
    return tell.unread(error instanceof Error ? error.message : String(error));
  }
}

// --- The shape of the answer -----------------------------------------------------------------

const properties = (schema: Schema): [string, Schema][] => Object.entries(isRecord(schema.properties) ? schema.properties : {}).map(([name, child]) => [name, isRecord(child) ? child : {}]);
const requires = (schema: Schema, name: string): boolean => Array.isArray(schema.required) && schema.required.includes(name);

// A schema in the form the provider holds a model to: every property of an
// object is required, and one that may be left out allows null instead.
export function strictSchema(schema: Schema, optional = false): Schema {
  const out: Schema = { ...schema };
  if (isRecord(schema.properties)) {
    out.properties = Object.fromEntries(properties(schema).map(([name, child]) => [name, strictSchema(child, !requires(schema, name))]));
    out.required = Object.keys(schema.properties);
    out.additionalProperties = false;
  }
  if (isRecord(schema.items)) out.items = strictSchema(schema.items);
  if (optional) {
    const types: unknown[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    out.type = types.includes('null') ? types : [...types, 'null'];
    if (Array.isArray(schema.enum) && !schema.enum.includes(null)) out.enum = [...schema.enum, null];
  }
  return out;
}

// An answer in that form as the schema it was made from has it: a null that
// stands for a property left out is taken out. Anything else stays as it came.
export function withoutAbsent(value: unknown, schema: Schema): unknown {
  if (Array.isArray(value)) return isRecord(schema.items) ? value.map((v) => withoutAbsent(v, schema.items as Schema)) : value;
  if (!isRecord(value)) return value;
  const known = new Map(properties(schema));
  return Object.fromEntries(
    Object.entries(value)
      .filter(([name, v]) => v !== null || !known.has(name) || requires(schema, name))
      .map(([name, v]) => [name, withoutAbsent(v, known.get(name) ?? {})]),
  );
}
