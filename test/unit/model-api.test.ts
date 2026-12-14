// The model API adapter, in its parts that need no model service: where the
// model is called and who pays, the request, and how what comes back is read.
// The conversation itself is drilled through the compiled program
// (test/integration/drill-model-api.test.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import { INTAKE_SCHEMA, WORK_SCHEMA } from '../../src/executor/brief.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { afterFallback, failureOf, inputOf, intakeBrief, masked, MODEL_API_DEFAULT_MODEL, MODEL_API_TOOLS, modelBillingSource, modelEndpoint, requestFor, usageOf } from '../../src/executor/model-api.ts';

type Block = Anthropic.Beta.BetaContentBlock;

test('the model is called at the provider\'s own address unless another is named, and never at one the client would find by itself', () => {
  assert.deepEqual(modelEndpoint({}), { url: 'https://api.anthropic.com', own: true, host: 'api.anthropic.com' });
  // A variable the provider's client reads by itself is not the service's.
  assert.deepEqual(modelEndpoint({ ANTHROPIC_BASE_URL: 'https://elsewhere.example' }), { url: 'https://api.anthropic.com', own: true, host: 'api.anthropic.com' });
  assert.deepEqual(modelEndpoint({ VIGIVELA_MODEL_API_URL: 'https://gateway.example/anthropic/' }), { url: 'https://gateway.example/anthropic', own: false, host: 'gateway.example' });
  assert.deepEqual(modelEndpoint({ VIGIVELA_MODEL_API_URL: 'http://127.0.0.1:8123' }), { url: 'http://127.0.0.1:8123', own: false, host: '127.0.0.1:8123' });
  assert.deepEqual(modelEndpoint({ VIGIVELA_MODEL_API_URL: '  ' }), { url: 'https://api.anthropic.com', own: true, host: 'api.anthropic.com' });
  for (const bad of ['gateway.example', 'ftp://gateway.example', 'https://user:secret@gateway.example', 'https://gateway.example/?key=made-up', 'https://gateway.example/#x']) {
    const endpoint = modelEndpoint({ VIGIVELA_MODEL_API_URL: bad });
    assert.ok('problem' in endpoint, bad);
    assert.equal(endpoint.problem.includes('secret') || endpoint.problem.includes('made-up'), false, 'the address is not repeated');
  }
});

test('who pays is the key at the reference, and where it is sent when that is not the provider', () => {
  assert.equal(modelBillingSource('keychain:team', { own: true, host: 'api.anthropic.com' }), 'api_key:keychain:team');
  assert.equal(modelBillingSource('keychain:team', { own: false, host: 'gateway.example' }), 'api_key:keychain:team@gateway.example');
});

test('a request asks for the chosen model with thinking it paces itself, the answer in the agreed shape and the tools of the step', () => {
  const intake = requestFor(MODEL_API_DEFAULT_MODEL, 'intake', false);
  assert.equal(intake.model, 'claude-opus-5-5');
  assert.deepEqual(intake.thinking, { type: 'adaptive' });
  assert.deepEqual(intake.output_config, { effort: 'high', format: { type: 'json_schema', schema: INTAKE_SCHEMA } });
  assert.deepEqual(intake.cache_control, { type: 'ephemeral' });
  assert.equal(intake.max_tokens, 64_000);
  assert.deepEqual(intake.tools?.map((t) => ('name' in t ? t.name : null)), ['list_files', 'read_file']);
  assert.match(String(intake.system), /intake step/);

  const work = requestFor('claude-sonnet-5-5', 'execute', false);
  assert.equal(work.model, 'claude-sonnet-5-5');
  assert.deepEqual(work.output_config, { effort: 'high', format: { type: 'json_schema', schema: WORK_SCHEMA } });
  assert.deepEqual(work.tools?.map((t) => ('name' in t ? t.name : null)), ['list_files', 'read_file', 'write_file', 'compare_files']);
  assert.deepEqual(MODEL_API_TOOLS, { intake: ['list_files', 'read_file'], execute: ['list_files', 'read_file', 'write_file', 'compare_files'] });
  // Nothing that runs a command, and no tool is forced.
  assert.equal(JSON.stringify(work.tools).match(/bash|shell|command/i), null);
  assert.equal('tool_choice' in work, false);
  assert.match(String(work.system), /You cannot run commands\./);
  // Every tool says exactly which fields it takes.
  for (const tool of work.tools ?? []) {
    assert.ok('input_schema' in tool);
    const schema = tool.input_schema as unknown as { properties: Record<string, unknown>; required: string[]; additionalProperties: boolean };
    assert.equal(schema.additionalProperties, false);
    assert.deepEqual(schema.required, Object.keys(schema.properties));
  }
  // What only the provider's own address knows is sent there and nowhere else.
  for (const request of [intake, work]) {
    assert.equal('betas' in request || 'fallbacks' in request, false);
    assert.equal(JSON.stringify(request).includes('eager_input_streaming'), false);
  }
  const own = requestFor(MODEL_API_DEFAULT_MODEL, 'execute', true);
  assert.deepEqual(own.betas, ['server-side-fallback-2026-07-01']);
  assert.equal(own.fallbacks, 'default');
  assert.deepEqual(own.tools?.map((t) => ('eager_input_streaming' in t ? t.eager_input_streaming : null)), [true, true, true, true]);
  // The same request apart from that.
  const { betas: _betas, fallbacks: _fallbacks, tools: _tools, ...rest } = own;
  const { tools: _plain, ...plain } = work;
  assert.deepEqual(rest, { ...plain, model: MODEL_API_DEFAULT_MODEL });
});

const intakeRequest = (objections: ExecutorRequest['objections']): ExecutorRequest => ({
  purpose: 'intake',
  attempt: 1,
  projectId: 'prj_1',
  orderId: 'ord_1',
  revision: 1,
  projectRoot: '/p',
  workspace: '/p',
  workDir: null,
  originalRequest: 'Add a changelog entry for the fix.',
  workOrder: null,
  answers: [],
  context: [],
  checks: [],
  claim: null,
  permittedTools: [],
  remainingLimits: null,
  priorReview: null,
  returnReason: null,
  priorResolution: null,
  objections,
  overriddenStopConditions: [],
});

test('the first message of the model API intake carries the evaluator\'s objections when there are some, and nothing of them when there are none', () => {
  const brief = intakeBrief(
    intakeRequest([
      { field: 'criteria', mustSay: 'Name the file the reviewer must read.' },
      { field: 'scope', mustSay: 'Say what is left out.' },
    ]),
  );
  assert.match(brief, /# Objections of the evaluator to the draft/);
  assert.match(brief, /- criteria: Name the file the reviewer must read\.\n- scope: Say what is left out\./);
  assert.match(brief, /Answer with the whole revised proposal\./);
  assert.doesNotMatch(intakeBrief(intakeRequest([])), /Objections of the evaluator|whole revised proposal/);
});

const text = (said: string): Block => ({ type: 'text', text: said, citations: null }) as Block;
const call = (id: string, name: string, input: unknown): Block => ({ type: 'tool_use', id, name, input }) as Block;
const thinking = (): Block => ({ type: 'thinking', thinking: '', signature: 'sig' }) as Block;
const fallback = (from: string, to: string): Block => ({ type: 'fallback', from: { model: from }, to: { model: to } }) as unknown as Block;

test('a turn is taken whole when no fallback model took it over', () => {
  const content = [thinking(), text('Looking.'), call('a', 'read_file', { path: 'x' }), call('b', 'list_files', { path: '.' })];
  const turn = afterFallback(content);
  assert.deepEqual(turn.echo, content);
  assert.deepEqual(turn.calls.map((c) => c.id), ['a', 'b']);
  assert.equal(turn.text, 'Looking.');
  assert.deepEqual(afterFallback([text('{"outcome":'), text('"done"}')]), { echo: [text('{"outcome":'), text('"done"}')], calls: [], text: '{"outcome":"done"}' });
});

test('where a fallback model took the turn over, nothing the declined model asked for is run or sent back', () => {
  const content = [
    thinking(),
    text('I will write it.'),
    call('declined', 'write_file', { path: 'a.txt', content: 'half' }),
    fallback('claude-opus-5-5', 'claude-opus-5'),
    thinking(),
    call('declined-2', 'write_file', { path: 'b.txt', content: 'half' }),
    fallback('claude-opus-5', 'claude-opus-4-8'),
    thinking(),
    text('Reading first.'),
    call('kept', 'read_file', { path: 'a.txt' }),
  ];
  const turn = afterFallback(content);
  assert.deepEqual(turn.calls.map((c) => c.id), ['kept']);
  assert.equal(turn.text, 'Reading first.');
  // Sent back: the text and the fallback blocks before the last one, in place, and everything from the last one on.
  assert.deepEqual(
    turn.echo.map((b) => (b.type === 'tool_use' ? `tool_use:${b.id}` : b.type)),
    ['text', 'fallback', 'fallback', 'thinking', 'text', 'tool_use:kept'],
  );
  // A turn that ends with the fallback block asked for nothing.
  assert.deepEqual(afterFallback([call('declined', 'write_file', {}), fallback('a', 'b')]).calls, []);
});

const REQUEST = { purpose: 'execute', revision: 2, attempt: 3, priorReview: null } as const;
const usage = (fields: Record<string, unknown>): Anthropic.Beta.BetaMessage['usage'] => fields as unknown as Anthropic.Beta.BetaMessage['usage'];

test('one request is one usage record: input counts new input and what was written to and read from the cache', () => {
  const entry = usageOf({ model: 'claude-opus-5-5', usage: usage({ input_tokens: 40, cache_creation_input_tokens: 300, cache_read_input_tokens: 2000, output_tokens: 25, iterations: null }) }, REQUEST, 'model-api:api_key:keychain:team', 4);
  assert.deepEqual(entry, {
    callId: 'model-api:execute:r2:3:4',
    phase: 'execution',
    source: 'model-api:api_key:keychain:team',
    inputTokens: 2340,
    outputTokens: 25,
    totalTokens: 2365,
  });
  // Counts the provider leaves out are none.
  const bare = usageOf({ model: 'm', usage: usage({ input_tokens: 7, cache_creation_input_tokens: null, cache_read_input_tokens: null, output_tokens: 3 }) }, { ...REQUEST, purpose: 'intake' }, 's', 1);
  assert.deepEqual([bare.callId, bare.phase, bare.inputTokens, bare.totalTokens], ['model-api:intake:r2:3:1', 'intake', 7, 10]);
  const retry = usageOf({ model: 'm', usage: usage({ input_tokens: 1, output_tokens: 1 }) }, { ...REQUEST, priorReview: {} as never }, 's', 1);
  assert.equal(retry.phase, 'retry');
});

test('where a fallback model answered, every attempt the provider reports is counted and the record names the model that answered', () => {
  const iteration = (type: string, input: number, output: number, model?: string): Record<string, unknown> => ({
    type,
    input_tokens: input,
    cache_creation_input_tokens: 10,
    cache_read_input_tokens: 100,
    output_tokens: output,
    ...(model === undefined ? {} : { model }),
  });
  const entry = usageOf(
    {
      model: 'claude-opus-5',
      // The top-level counts are the last attempt's alone: the attempts are what was used.
      usage: usage({ input_tokens: 50, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 70, iterations: [iteration('message', 40, 5), iteration('fallback_message', 50, 70, 'claude-opus-5')] }),
    },
    REQUEST,
    'model-api:api_key:keychain:team',
    1,
  );
  assert.deepEqual([entry.inputTokens, entry.outputTokens, entry.totalTokens], [40 + 110 + 50 + 110, 75, 385]);
  assert.equal(entry.source, 'model-api:api_key:keychain:team (answered by claude-opus-5)');
  // One attempt, reported as a list: the same as without one.
  const single = usageOf({ model: 'claude-opus-5-5', usage: usage({ input_tokens: 40, cache_creation_input_tokens: 10, cache_read_input_tokens: 100, output_tokens: 5, iterations: [iteration('message', 40, 5)] }) }, REQUEST, 's', 1);
  assert.deepEqual([single.totalTokens, single.source], [155, 's']);
});

const KEY = 'made-up-not-a-key';
const mask = (words: string): string => masked(words, KEY);
const failure = (status: number | undefined, type: string, message = 'said the service'): InstanceType<typeof Anthropic.APIError> =>
  Anthropic.APIError.generate(status, { type: 'error', error: { type, message } }, undefined, status === undefined ? undefined : new Headers({ 'request-id': 'req_1' }));

test('a request that got no message is told by the class of the failure: a wait for the key, a wait for quota, a failure that may pass, or one that will not', () => {
  const told = (error: InstanceType<typeof Anthropic.APIError>): string => {
    const response = failureOf(error, 'keychain:team', mask);
    assert.deepEqual(response.usage, []);
    return response.kind === 'unavailable' ? `wait:${response.reason}` : response.retryable ? 'retryable' : 'failed';
  };
  assert.equal(told(failure(401, 'authentication_error')), 'wait:login');
  assert.equal(told(failure(403, 'permission_error')), 'wait:login');
  assert.equal(told(failure(429, 'rate_limit_error')), 'wait:quota');
  assert.equal(told(failure(402, 'billing_error')), 'wait:quota');
  for (const status of [500, 502, 503, 504, 529]) assert.equal(told(failure(status, 'api_error')), 'retryable', String(status));
  assert.equal(told(new Anthropic.APIConnectionError({ message: 'Connection error.' })), 'retryable');
  assert.equal(told(new Anthropic.APIConnectionTimeoutError()), 'retryable');
  for (const status of [400, 404, 409, 413, 422]) assert.equal(told(failure(status, 'invalid_request_error')), 'failed', String(status));
  // An error that arrives inside a stream has no status: its type says what it is.
  const inStream = (type: string): InstanceType<typeof Anthropic.APIError> => new Anthropic.APIError(undefined, { type: 'error', error: { type, message: 'mid-stream' } }, undefined, new Headers());
  assert.equal(told(inStream('overloaded_error')), 'retryable');
  assert.equal(told(inStream('api_error')), 'retryable');
  assert.equal(told(inStream('rate_limit_error')), 'wait:quota');
  assert.equal(told(inStream('authentication_error')), 'wait:login');
  assert.equal(told(inStream('invalid_request_error')), 'failed');

  // The words name the reference and the status, and are cut to a length an order can carry.
  const login = failureOf(failure(401, 'authentication_error', 'invalid x-api-key'), 'keychain:team', mask);
  assert.ok(login.kind === 'unavailable');
  assert.equal(login.detail, 'The model service refused the key at keychain:team: 401 invalid x-api-key (request_id: req_1, type: authentication_error)');
  const quota = failureOf(failure(429, 'rate_limit_error', 'slow down'), 'keychain:team', mask);
  assert.ok(quota.kind === 'unavailable');
  assert.equal(quota.detail, 'The model service takes no more requests for the key at keychain:team now: 429 slow down (request_id: req_1, type: rate_limit_error)');
  const long = failureOf(failure(400, 'invalid_request_error', 'x'.repeat(5000)), 'keychain:team', mask);
  assert.ok(long.kind === 'error' && long.message.length < 800);
});

test('no words kept of a failure hold the key, wherever the model service or a gateway put it', () => {
  assert.equal(masked(`bad key ${KEY} (and again: ${KEY})`, KEY), 'bad key <key> (and again: <key>)');
  assert.equal(masked('Authorization: Bearer some-other-token-123 was refused', KEY), 'Authorization: Bearer <key> was refused');
  assert.equal(masked('the key sk-ant-made-up-0123456789 is revoked', KEY), 'the key <key> is revoked');
  assert.equal(masked(`Bearer ${KEY}`, KEY), 'Bearer <key>');
  const echoed = failureOf(failure(401, 'authentication_error', `the key ${KEY} is not known`), 'keychain:team', mask);
  assert.ok(echoed.kind === 'unavailable');
  assert.equal(echoed.detail.includes(KEY), false);
  assert.match(echoed.detail, /the key <key> is not known/);
});

test('what a tool call asks for is one whole JSON object, read strictly from the text as it was sent', () => {
  assert.deepEqual(inputOf('{"path":"a.txt"}'), { path: 'a.txt' });
  assert.deepEqual(inputOf(' {"path": "a.txt", "content": "say \\"hi\\"\\n"} '), { path: 'a.txt', content: 'say "hi"\n' });
  // A call without input sends no text.
  assert.deepEqual(inputOf(''), {});
  // Stopped in the middle: what a lenient reader would take as an object with less in it.
  for (const cut of ['{"path": "REA', '{"path": "a.txt", "content": "hal', '{"path": "a.txt", "content": "whole", "more": tru', '{"path": "a.txt"', '{']) assert.equal(inputOf(cut), null, cut);
  // Not an object, more than one value, or nothing known of what was sent.
  for (const other of ['[1,2]', '"a.txt"', 'null', '7', '{"path":"a"} trailing', '{"a":1}{"b":2}', 'not json']) assert.equal(inputOf(other), null, other);
  assert.equal(inputOf(undefined), null);
});
