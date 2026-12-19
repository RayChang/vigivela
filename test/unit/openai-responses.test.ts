// OpenAI's Responses API as the service calls it: what is sent, and what of
// an answer may be acted on. Against a stand-in on the loopback.
import { afterEach, beforeEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { INTAKE_SCHEMA, toResponse, WORK_SCHEMA } from '../../src/executor/brief.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { ask, eventsOf, OPENAI_URL, personSays, strictSchema, toolResult, withoutAbsent, type Asked, type ResponsesRequest } from '../../src/executor/openai-responses.ts';
import { startFakeOpenAi, type FakeOpenAi, type OpenAiTurn } from '../helpers/openai.ts';

const KEY = 'made-up-not-a-key-51c9';
const READ = { name: 'read_file', description: 'Read one text file.', parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false } };

let model: FakeOpenAi;
let waits: number[];
beforeEach(() => {
  model = startFakeOpenAi();
  waits = [];
});
afterEach(() => model.stop());

const request = (extra: Partial<ResponsesRequest> = {}): ResponsesRequest => ({
  url: model.url,
  key: KEY,
  credential: 'file:openai',
  model: 'a-model',
  instructions: 'Do the work.',
  input: [personSays('Say hello.')],
  tools: [READ],
  answer: { name: 'work_answer', schema: WORK_SCHEMA },
  effort: 'high',
  ceiling: 64_000,
  ...extra,
});
const send = (extra: Partial<ResponsesRequest> = {}, signal = new AbortController().signal): Promise<Asked> => ask(request(extra), signal, async (ms) => void waits.push(ms));
const answered = (turn: OpenAiTurn): void => model.answerWith(() => turn);

async function turnOf(asked: Promise<Asked>): Promise<Extract<Asked, { kind: 'turn' }>> {
  const got = await asked;
  assert.equal(got.kind, 'turn', JSON.stringify(got));
  return got as Extract<Asked, { kind: 'turn' }>;
}
async function failureOf(asked: Promise<Asked>): Promise<Exclude<Asked, { kind: 'turn' }>> {
  const got = await asked;
  assert.notEqual(got.kind, 'turn', JSON.stringify(got));
  assert.ok(!JSON.stringify(got).includes(KEY), 'no message holds the key');
  return got as Exclude<Asked, { kind: 'turn' }>;
}

// --- What is sent ---

test("a request goes to the provider's address, stores nothing there and carries the key in one header only", async () => {
  assert.equal(OPENAI_URL, 'https://api.openai.com/v1');
  answered({ say: '{"outcome":"done"}' });
  await turnOf(send());
  const seen = model.requests[0];
  assert.ok(seen);
  assert.equal(seen.path, '/v1/responses');
  assert.deepEqual(Object.entries(seen.headers).filter(([, v]) => v.includes(KEY)), [['authorization', `Bearer ${KEY}`]]);
  assert.ok(!JSON.stringify(seen.body).includes(KEY));
  const { input, text, tools, ...rest } = seen.body;
  assert.deepEqual(rest, { model: 'a-model', instructions: 'Do the work.', reasoning: { effort: 'high' }, max_output_tokens: 64_000, store: false, stream: true });
  assert.deepEqual(input, [{ type: 'message', role: 'user', content: 'Say hello.' }]);
  assert.deepEqual(tools, [{ type: 'function', ...READ, strict: true }]);
  assert.deepEqual(text, { format: { type: 'json_schema', name: 'work_answer', strict: true, schema: strictSchema(WORK_SCHEMA) } });
});

test('without a ceiling or a tool the request does not name one', async () => {
  answered({ say: '{}' });
  await turnOf(send({ ceiling: null, tools: [] }));
  const body = model.requests[0]?.body ?? {};
  assert.ok(!('max_output_tokens' in body));
  assert.ok(!('tools' in body));
});

test('a redirect is not followed: the key goes to the address the owner agreed to and no other', async () => {
  const other = startFakeOpenAi();
  try {
    answered({ status: 307, headers: { location: `${other.url}/responses` } });
    const got = await failureOf(send());
    assert.equal(got.kind, 'failed');
    assert.equal(other.requests.length, 0);
    assert.equal(model.requests.length, 1);
  } finally {
    await other.stop();
  }
});

// --- A conversation ---

test('a second request holds the whole first turn unchanged and the result of each tool call', async () => {
  model.answerWith((seen) =>
    seen.n === 1
      ? { say: 'I read it first.', phase: 'commentary', calls: [{ name: 'read_file', arguments: '{"path":"a.txt"}' }, { name: 'read_file', arguments: '{"path":"../b"}' }], usage: { input: 70, output: 9 } }
      : { say: '{"outcome":"done","summary":"Hello."}', phase: 'final_answer' },
  );
  const first = await turnOf(send());
  assert.deepEqual(first.calls, [
    { id: 'call_1_0', name: 'read_file', sent: '{"path":"a.txt"}' },
    { id: 'call_1_1', name: 'read_file', sent: '{"path":"../b"}' },
  ]);
  assert.equal(first.said, '', 'a remark on the way is not the answer');
  assert.deepEqual(first.tokens, { input: 70, output: 9, total: 79 });
  assert.equal(first.model, 'a-model');

  const results = [toolResult('call_1_0', 'the text', false), toolResult('call_1_1', 'outside the project', true)];
  const second = await turnOf(send({ input: [personSays('Say hello.'), ...first.echo, ...results] }));
  assert.equal(second.said, '{"outcome":"done","summary":"Hello."}');
  assert.deepEqual(second.calls, []);
  const input = model.requests[1]?.body.input as Record<string, unknown>[];
  assert.deepEqual(
    input.map((i) => i.type),
    ['message', 'reasoning', 'message', 'function_call', 'function_call', 'function_call_output', 'function_call_output'],
  );
  assert.equal(input[1]?.encrypted_content, 'sealed-1');
  assert.equal(input[2]?.phase, 'commentary');
  assert.deepEqual(input.slice(-2), [
    { type: 'function_call_output', call_id: 'call_1_0', output: 'the text' },
    { type: 'function_call_output', call_id: 'call_1_1', output: 'Not done: outside the project' },
  ]);
});

test('a stream is read the same wherever it is cut, also inside a character', async () => {
  const events = [{ type: 'one', text: '你好,世界 🌏' }, { type: 'two' }];
  const sent = new TextEncoder().encode(events.map((e) => `event: ${e.type}\r\ndata: ${JSON.stringify(e)}\r\n\r\n`).join(''));
  // The listener's server joins small pieces again, so the reader is given the pieces itself.
  for (const size of [1, 2, 3, 7, sent.length]) {
    const pieces = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let at = 0; at < sent.length; at += size) controller.enqueue(sent.slice(at, at + size));
        controller.close();
      },
    });
    const read: unknown[] = [];
    for await (const event of eventsOf(pieces)) read.push(event);
    assert.deepEqual(read, events, `in pieces of ${size}`);
  }
});

test('line ends, remarks and events of another kind in a stream change nothing', async () => {
  const item = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'hello' }] };
  const last = JSON.stringify({ type: 'response.completed', response: { status: 'completed', model: 'm', usage: { input_tokens: 1, output_tokens: 2, total_tokens: 3 } } });
  const cut = last.indexOf('"response":');
  answered({
    raw: `: a remark\r\n\r\ndata: {"type":"response.something_new","x":1}\r\n\r\ndata: ${JSON.stringify({ type: 'response.output_item.done', output_index: 0, item })}\r\n\r\ndata: ${last.slice(0, cut)}\r\ndata: ${last.slice(cut)}\r\n\r\ndata: [DONE]\r\n\r\n`,
  });
  const got = await turnOf(send());
  assert.equal(got.said, 'hello');
  assert.deepEqual(got.tokens, { input: 1, output: 2, total: 3 });
});

test('the parts of a turn are put in the order the provider gives them, not the one they arrive in', async () => {
  const call = (n: number): Record<string, unknown> => ({ type: 'response.output_item.done', output_index: n, item: { type: 'function_call', call_id: `c${n}`, name: 'read_file', arguments: '{}', status: 'completed' } });
  const events = [call(2), { type: 'response.output_item.done', output_index: 0, item: { type: 'reasoning', encrypted_content: 'sealed' } }, call(1), { type: 'response.completed', response: { status: 'completed' } }];
  answered({ raw: events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') });
  const got = await turnOf(send());
  assert.deepEqual(got.calls.map((c) => c.id), ['c1', 'c2']);
  assert.deepEqual(got.echo.map((i) => (i as { type: string }).type), ['reasoning', 'function_call', 'function_call']);
});

test('the input of a tool call is handed on as the model wrote it, readable or not', async () => {
  answered({ calls: [{ name: 'read_file', arguments: '{"path": "REA' }] });
  assert.equal((await turnOf(send())).calls[0]?.sent, '{"path": "REA');
});

// --- A turn that may not be acted on ---

const calls = [{ name: 'write_file', arguments: '{"path":"a","content":"half"}' }];

test('a turn that was cut off, filtered or declined gives no tool call, and what it used is counted', async () => {
  for (const [turn, words] of [
    [{ cut: 'max_output_tokens', calls }, /cut off at the output ceiling of 64000 tokens/],
    [{ cut: 'content_filter', calls }, /filter/],
    [{ cut: 'something_new', calls }, /something_new/],
    [{ refuse: 'I cannot help with that.', calls }, /declined the request: I cannot help with that\./],
  ] as const) {
    answered(turn as OpenAiTurn);
    const got = await failureOf(send());
    assert.ok(got.kind === 'failed' && !got.retryable && !got.unread, JSON.stringify(got));
    assert.match(got.message, words);
    assert.deepEqual(got.tokens, { input: 100, output: 20, total: 120 });
  }
});

test('a stream that ends before the provider said the turn is complete gives nothing but an unread answer of unknown size', async () => {
  const broken: OpenAiTurn[] = [
    { stop: 'quietly', calls },
    { stop: 'hard', calls },
    { raw: '' },
    { raw: 'data: {"type":"response.comp\n\n' },
    { raw: 'data: {"type":"response.completed"}\n\n' },
    // A last event without the empty line that ends it has not arrived.
    { raw: 'data: {"type":"response.completed","response":{"status":"completed"}}\n' },
    { raw: 'data: {"type":"response.output_item.done","item":{"type":"function_call","name":"write_file","arguments":"{}"}}\n\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n' },
  ];
  for (const turn of broken) {
    answered(turn);
    const got = await failureOf(send());
    assert.ok(got.kind === 'failed' && got.unread && got.retryable, `${JSON.stringify(turn)} → ${JSON.stringify(got)}`);
    assert.equal(got.tokens, 'unknown');
    // A failure of fetch() itself must not pass for a stream that broke.
    if ('stop' in turn && turn.stop === 'hard') assert.match(got.message, /did not arrive whole/);
  }
  assert.equal(model.requests.length, broken.length, 'such a request was paid for: it is not made again without a word');
});

test('a tool call marked as not finished is not handed on, even in a turn said to be complete', async () => {
  answered({ calls: [{ name: 'write_file', arguments: '{}', status: 'incomplete' }] });
  const got = await failureOf(send());
  assert.ok(got.kind === 'failed' && got.unread);
});

test('a finished turn without a count is a turn of unknown size', async () => {
  answered({ say: '{}', usage: null });
  assert.equal((await turnOf(send())).tokens, 'unknown');
  // Half a count is none.
  for (const usage of [{}, { input_tokens: 5 }, { input_tokens: 5, output_tokens: -1 }, { input_tokens: '5', output_tokens: 1 }]) {
    answered({ raw: `data: ${JSON.stringify({ type: 'response.completed', response: { status: 'completed', usage } })}\n\n` });
    assert.equal((await turnOf(send())).tokens, 'unknown', JSON.stringify(usage));
  }
});

test('a request the caller ends is dropped at once, and what it used is not known', async () => {
  answered({ hang: true });
  const controller = new AbortController();
  const asked = send({}, controller.signal);
  while (model.requests.length === 0) await Bun.sleep(5);
  controller.abort();
  const got = await failureOf(asked);
  assert.ok(got.kind === 'failed' && !got.retryable);
  assert.equal(got.tokens, 'unknown');
  for (const until = Date.now() + 5000; model.dropped() === 0 && Date.now() < until; ) await Bun.sleep(5);
  assert.equal(model.dropped(), 1);

  answered({ status: 401, stuck: true });
  const second = new AbortController();
  const refused = send({}, second.signal);
  while (model.requests.length === 1) await Bun.sleep(5);
  second.abort();
  const stopped = await failureOf(refused);
  assert.ok(stopped.kind === 'failed' && !stopped.retryable, 'ended while a refusal was read: the key was not judged');

  const before = model.requests.length;
  assert.equal((await failureOf(send({}, controller.signal))).tokens, 'none');
  assert.equal(model.requests.length, before, 'ended before it began: no request is made');
});

// --- What the provider refuses ---

const refusal = (status: number, code: string | null, type = 'invalid_request_error', headers: Record<string, string> = {}): OpenAiTurn => ({ status, headers, body: { error: { message: `Said with ${KEY} and sk-proj-abcdefgh in it.`, type, param: null, code } } });

test('what went wrong is told by status and code, and a refused request used nothing', async () => {
  for (const [status, code, kind] of [
    [401, 'invalid_api_key', 'login'],
    [403, 'unsupported_country_region_territory', 'login'],
    [403, 'misalignment_policy_violation', 'failed'],
    [429, 'credit_balance_exhausted', 'quota'],
    [429, 'insufficient_quota', 'quota'],
    [429, 'api_key_spend_limit_exceeded', 'quota'],
    [402, null, 'quota'],
    [400, 'context_length_exceeded', 'failed'],
    [404, 'model_not_found', 'failed'],
  ] as const) {
    model.requests.length = 0;
    answered(refusal(status, code));
    const got = await failureOf(send());
    assert.equal(got.kind === 'unavailable' ? got.reason : got.kind, kind, `${status} ${code}`);
    if (got.kind === 'failed') assert.equal(got.retryable, false);
    assert.equal(got.tokens, 'none');
    assert.equal(model.requests.length, 1, `${status} ${code} is not asked again`);
    const words = got.kind === 'unavailable' ? got.detail : got.message;
    assert.match(words, /Said with <key> and <key> in it\./);
    assert.match(words, new RegExp(`${status}.*req_1`));
    if (kind === 'login' || kind === 'quota') assert.match(words, /file:openai/);
  }
});

test('a busy provider is asked again twice, after the time it names', async () => {
  for (const [turn, kind, waited] of [
    [refusal(429, 'rate_limit_exceeded', 'rate_limit_error', { 'retry-after': '3' }), 'quota', [3000, 3000]],
    [refusal(503, 'server_is_overloaded', 'service_unavailable_error'), 'failed', [1000, 2000]],
    [{ status: 500, body: 'not json' } as OpenAiTurn, 'failed', [1000, 2000]],
    // Longer than a call should stand still for.
    [refusal(429, 'slow_down', 'rate_limit_error', { 'retry-after': '3600' }), 'quota', []],
  ] as const) {
    model.requests.length = 0;
    waits = [];
    answered(turn);
    const got = await failureOf(send());
    assert.equal(got.kind === 'unavailable' ? got.reason : got.kind, kind);
    if (got.kind === 'failed') assert.ok(got.retryable);
    assert.equal(got.tokens, 'none');
    assert.deepEqual(waits, [...waited]);
    assert.equal(model.requests.length, waited.length + 1);
  }
  model.requests.length = 0;
  model.answerWith((seen) => (seen.n === 1 ? refusal(503, null) : { say: 'hello' }));
  assert.equal((await turnOf(send())).said, 'hello');
});

test('a failure told inside the stream is told apart the same way, and its size is not known', async () => {
  for (const as of ['response.failed', 'error'] as const) {
    for (const [code, kind, retryable] of [
      ['server_error', 'failed', true],
      ['rate_limit_exceeded', 'quota', null],
      ['insufficient_quota', 'quota', null],
      ['invalid_prompt', 'failed', false],
    ] as const) {
      model.requests.length = 0;
      answered({ break: { code, message: `Broke with ${KEY}.` }, as });
      const got = await failureOf(send());
      assert.equal(got.kind === 'unavailable' ? got.reason : got.kind, kind, `${as} ${code}`);
      if (got.kind === 'failed') assert.deepEqual([got.retryable, got.unread], [retryable, false]);
      assert.equal(got.tokens, 'unknown');
      assert.equal(model.requests.length, 1);
    }
  }
});

test('a limit of money named by its type alone is not asked about again', async () => {
  answered(refusal(429, null, 'insufficient_quota'));
  const got = await failureOf(send());
  assert.ok(got.kind === 'unavailable' && got.reason === 'quota');
  assert.equal(model.requests.length, 1);
});

test('a key that no request can carry is a matter of the key: nothing is sent, and it is not told', async () => {
  for (const key of ['two\nlines-of-a-key', 'ключ-from-elsewhere']) {
    const got = await send({ key });
    assert.ok(got.kind === 'unavailable' && got.reason === 'login', JSON.stringify(got));
    assert.equal(got.tokens, 'none');
    assert.match(got.detail, /file:openai/);
    for (const part of [key, ...key.split('\n')]) assert.ok(!got.detail.includes(part));
  }
  assert.equal(model.requests.length, 0);
});

test('of the text of a refusal only the beginning is read', async () => {
  let sent = 0;
  const endless = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch: () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            sent += 1;
            controller.enqueue(new Uint8Array(64 * 1024).fill(120));
            await Bun.sleep(1);
          },
        }),
        { status: 400 },
      ),
  });
  try {
    const got = await failureOf(send({ url: `http://127.0.0.1:${endless.port}` }));
    assert.ok(got.kind === 'failed' && !got.retryable);
    assert.ok(sent < 1000, `${sent} pieces were sent`);
  } finally {
    await endless.stop(true);
  }
});

test('a provider that cannot be reached used nothing', async () => {
  const url = model.url;
  await model.stop();
  const got = await failureOf(send({ url }));
  assert.ok(got.kind === 'failed' && got.retryable);
  assert.match(got.message, /could not be reached/);
  assert.equal(got.tokens, 'none');
});

test('a connection dropped after the request was received and before any answer may have been paid for', async () => {
  answered({ stop: 'silent' });
  const got = await failureOf(send());
  assert.ok(got.kind === 'failed' && got.retryable && got.unread, JSON.stringify(got));
  assert.doesNotMatch(got.message, /could not be reached/);
  assert.match(got.message, /may have reached/);
  assert.equal(got.tokens, 'unknown');
});

// --- The shape of the answer ---

type Node = { type?: unknown; properties?: Record<string, Node>; required?: string[]; items?: Node; enum?: unknown[]; additionalProperties?: unknown };

test("both answer schemas take the provider's strict form: every property required, and null where it was optional", () => {
  const look = (strict: Node, plain: Node, optional: boolean, path: string): void => {
    assert.equal(Array.isArray(strict.type) && strict.type.includes('null'), optional || (Array.isArray(plain.type) && plain.type.includes('null')), path);
    if (strict.enum) assert.equal(strict.enum.includes(null), optional, path);
    if (strict.properties) {
      assert.deepEqual(strict.required, Object.keys(strict.properties), path);
      assert.equal(strict.additionalProperties, false, path);
      for (const [name, child] of Object.entries(strict.properties)) look(child, plain.properties?.[name] ?? {}, !plain.required?.includes(name), `${path}.${name}`);
    }
    if (strict.items) look(strict.items, plain.items ?? {}, false, `${path}[]`);
  };
  for (const schema of [INTAKE_SCHEMA, WORK_SCHEMA]) {
    const before = JSON.stringify(schema);
    look(strictSchema(schema) as Node, schema as unknown as Node, false, '$');
    assert.equal(JSON.stringify(schema), before, 'the shared schema is left as it was');
  }
});

test('a choice that may be left out allows null among its values', () => {
  const choice = { type: 'string', enum: ['a', 'b'] };
  assert.deepEqual(strictSchema({ type: 'object', properties: { must: choice, may: choice }, required: ['must'] }), {
    type: 'object',
    properties: { must: choice, may: { type: ['string', 'null'], enum: ['a', 'b', null] } },
    required: ['must', 'may'],
    additionalProperties: false,
  });
});

test('a pattern stays beside the null of a text that may be left out', () => {
  const name = { type: 'string', pattern: '^[a-z]*$' };
  assert.deepEqual(strictSchema({ type: 'object', properties: { name }, required: [] }).properties, { name: { type: ['string', 'null'], pattern: '^[a-z]*$' } });
  assert.match(JSON.stringify(strictSchema(INTAKE_SCHEMA)), /"name":\{"type":\["string","null"\],"pattern":"/);
});

test('an answer in the strict form reads back as the answer the other adapters give', () => {
  const criterion = { id: 'A', expected: 'It is there.', check: 'file_exists', path: 'a.txt' };
  const proposal = { goal: 'G', scope: null, constraints: [], deliverables: [{ path: 'a.txt', description: 'A.' }], criteria: [criterion], stopConditions: [] };
  const strict = { outcome: 'proposal', question: null, proposal: { ...proposal, criteria: [{ ...criterion, text: null, name: null, instructions: null }] } };
  const plain = withoutAbsent(strict, INTAKE_SCHEMA);
  assert.deepEqual(plain, { outcome: 'proposal', proposal }, 'a null that the shared schema asks for stays (scope)');
  const intake = { purpose: 'intake', workOrder: null } as unknown as ExecutorRequest;
  const budget = { maxAttempts: 1 } as never;
  assert.deepEqual(toResponse(plain as Record<string, unknown>, intake, budget, []), toResponse({ outcome: 'proposal', proposal }, intake, budget, []));
  // What is not in the agreed shape is handed on as it came, for the reader that refuses it.
  assert.deepEqual(withoutAbsent({ outcome: null, proposal: 'text', extra: null }, INTAKE_SCHEMA), { outcome: null, proposal: 'text', extra: null });
  assert.equal(withoutAbsent('text', INTAKE_SCHEMA), 'text');
});

// What a client does with a connection depends on the head of the answer, so the head is read from the wire.
async function headOf(path: string): Promise<string> {
  const { hostname, port } = new URL(model.url);
  const body = '{"model":"a-model"}';
  const net = await import('node:net');
  return new Promise((resolve, reject) => {
    let text = '';
    const socket = net.connect({ host: hostname, port: Number(port) }, () => socket.write(`POST ${path} HTTP/1.1\r\nhost: ${hostname}\r\ncontent-type: application/json\r\ncontent-length: ${body.length}\r\n\r\n${body}`));
    socket.on('data', (chunk) => {
      text += chunk.toString('latin1');
      const end = text.indexOf('\r\n\r\n');
      if (end >= 0) {
        socket.destroy();
        resolve(text.slice(0, end));
      }
    });
    socket.on('error', reject);
    socket.on('close', () => reject(new Error(`closed before a head: ${text}`)));
  });
}

test('every answer of the stand-in tells the client that the connection closes', async () => {
  for (const turn of [{ say: 'Hello.' }, { status: 429, body: { error: { message: 'Busy.' } } }, { status: 500, headers: { connection: 'keep-alive' } }] as OpenAiTurn[]) {
    answered(turn);
    const head = await headOf('/v1/responses');
    const lines = head.split('\r\n').slice(1).map((l) => l.toLowerCase());
    assert.deepEqual(lines.filter((l) => l.startsWith('connection:')), ['connection: close'], `${JSON.stringify(turn)}: ${head}`);
  }
});
