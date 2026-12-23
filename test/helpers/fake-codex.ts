// Local stand-in for the JSON-lines protocol, not a provider or login.
// The compiled service starts it in its real empty agent wall.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { existsSync, lstatSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
// The Mac wall exposes the selected environment to the launching shell;
// Bun's interpreted fixture does not reliably expose it in process.env
// under that profile. The fixture wrapper verifies it and supplies the
// synthetic path explicitly. The real Codex client receives only CODEX_HOME.
const homeArg = args.indexOf('--fixture-home');
const passedHome = homeArg === -1 ? undefined : args[homeArg + 1];
if (passedHome && process.env.CODEX_HOME !== undefined) assert.equal(process.env.CODEX_HOME, passedHome);
const home = passedHome ?? process.env.CODEX_HOME;
if (args.includes('--version')) {
  console.log('codex-cli 0.179.0');
  process.exit(0);
}
if (args.includes('login') || args.includes('logout')) {
  assert.ok(home && home.includes('vigivela-codex'));
  assert.ok(args.includes('cli_auth_credentials_store="file"'));
  assert.ok(args.includes('forced_login_method="chatgpt"'));
  assert.equal(process.env.OPENAI_API_KEY, undefined);
  if (args.includes('login')) {
    assert.ok(args.includes('--device-auth'));
    const otherMarker = join(home, '..', '..', 'vigivela-claude', 'login', 'synthetic-marker');
    const ownerMarker = join(home, '..', '..', 'home', '.codex', 'private-marker');
    for (const marker of [otherMarker, ownerMarker]) {
      assert.throws(() => readFileSync(marker), 'the sign-in could read a protected marker');
      assert.throws(() => lstatSync(marker), 'the sign-in could stat a protected marker');
    }
    writeFileSync(join(home, 'auth.json'), 'synthetic fixture grant', { mode: 0o600 });
  } else {
    unlinkSync(join(home, 'auth.json'));
  }
  process.exit(0);
}

const send = (value: unknown): void => { console.log(JSON.stringify(value)); };
const frames = console[Symbol.asyncIterator]();
const next = async (): Promise<Record<string, unknown> | null> => {
  for (;;) {
    const result = await frames.next();
    if (result.done) return null;
    if (result.value !== '') return JSON.parse(result.value);
  }
};
const read = async (): Promise<Record<string, unknown>> => {
  const result = await next();
  assert.ok(result);
  return result;
};
const command = async (method: string): Promise<Record<string, unknown>> => {
  const frame = await read();
  assert.equal(frame.method, method);
  return frame;
};
const reply = (request: Record<string, unknown>, result: unknown): void => send({ id: request.id, result });
const threadId = 'fixture-thread';
const turnId = 'fixture-turn';
const initial = await command('initialize');
assert.deepEqual((initial.params as Record<string, unknown>).capabilities, { experimentalApi: true, explicitGatewayOauth: true });
reply(initial, { userAgent: 'codex/0.179.0 fixture' });
await command('initialized');
const account = await command('account/read');
assert.deepEqual(account.params, { refreshToken: false });
if (args.includes('app-server')) {
  assert.ok(home, 'a managed fixture requires CODEX_HOME');
  assert.ok(existsSync(join(home, 'auth.json')), 'the walled fixture cannot see its auth file');
}
const signedIn = home === undefined || existsSync(join(home, 'auth.json'));
reply(account, { account: signedIn ? { type: 'chatgpt', planType: 'plus', email: 'codex-fixture@example.invalid' } : null });
const limits = await command('account/rateLimits/read');
assert.deepEqual(limits.params, { supportsLunaReserve: false, excludeResetCreditDetails: true });
const limited = home !== undefined && existsSync(join(home, 'fixture-quota'));
reply(limits, { ordinaryUsageAllowed: !limited, rateLimits: { planType: 'plus', spendControlReached: false, credits: { hasCredits: false, unlimited: false },
  ...(limited ? { rateLimitReachedType: 'rate_limit_reached', primary: { usedPercent: 100, resetsAt: Math.floor(Date.now() / 1000) + 3600 } } : {}) } });
const opening = await next();
if (opening === null) process.exit(0); // passive account check, no turn
assert.equal(opening.method, 'thread/start');
const thread = opening.params as Record<string, unknown>;
assert.equal(thread.ephemeral, true);
assert.equal(thread.isolatedDynamicTools, true);
assert.deepEqual(thread.environments, []);
assert.deepEqual(thread.selectedCapabilityRoots, []);
assert.ok(typeof thread.developerInstructions === 'string');
const tools = (thread.dynamicTools as { name: string; deferLoading: boolean; type: string }[]);
assert.ok(tools.every(tool => tool.type === 'function' && tool.deferLoading === false));
assert.equal(existsSync('source.txt'), false);
reply(opening, { isolatedDynamicTools: true, model: 'fixture-model', modelProvider: 'openai', approvalPolicy: 'never', thread: { id: threadId, ephemeral: true, cliVersion: '0.179.0', environments: [] } });
const start = await command('turn/start');
const params = start.params as { input: { text: string }[]; outputSchema: { properties: Record<string, { enum?: (string | null)[] }> }; environments: unknown };
assert.deepEqual(params.environments, []);
assert.ok(params.input[0]?.text);
const turn = { id: turnId, status: 'inProgress', items: [] };
send({ method: 'turn/started', params: { threadId, turn } }); // may arrive before the reply
reply(start, { turn });

// The provider's rule for strict structured output: the first fault found, as words, or null.
const REFUSED = ['allOf', 'not', 'if', 'then', 'else', 'dependentRequired', 'dependentSchemas'];
function strictFault(node: unknown, root = false): string | null {
  if (typeof node !== 'object' || node === null || Array.isArray(node)) return null;
  const schema = node as Record<string, unknown>;
  if (root && schema.type !== 'object') return 'the root must be an object';
  for (const word of REFUSED) if (word in schema) return `'${word}' is not permitted`;
  const properties = schema.properties as Record<string, unknown> | undefined;
  if (properties !== undefined) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    for (const key of Object.keys(properties)) {
      if (!required.includes(key)) return `'required' is required to be supplied and to be an array including every key in properties. Missing '${key}'.`;
    }
    if (schema.additionalProperties !== false) return "'additionalProperties' is required to be supplied and to be false.";
    for (const value of Object.values(properties)) {
      const fault = strictFault(value);
      if (fault) return fault;
    }
  }
  return schema.items === undefined ? null : strictFault(schema.items);
}
// Strict output holds every key the schema names: null where the branch has no value.
function filled(value: unknown, node: unknown): unknown {
  if (typeof node !== 'object' || node === null) return value;
  const schema = node as Record<string, unknown>;
  if (Array.isArray(value)) return value.map(item => filled(item, schema.items));
  if (typeof value !== 'object' || value === null || typeof schema.properties !== 'object' || schema.properties === null) return value;
  const properties = schema.properties as Record<string, unknown>;
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  for (const key of Object.keys(properties)) out[key] = key in out ? filled(out[key], properties[key]) : null;
  return out;
}
const fault = strictFault(params.outputSchema, true);
if (fault) {
  const message = `Invalid schema for response_format 'codex_output_schema': In context=(), ${fault}`;
  send({ method: 'error', params: { threadId, turnId, willRetry: false, error: { message, codexErrorInfo: 'other' } } });
  send({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'failed', error: { message, codexErrorInfo: 'other' } } } });
  for (;;) {
    const tail = await frames.next();
    if (tail.done) break;
  }
  process.exit(0);
}
let nextId = 0;
async function tool(name: string, args: unknown, expected: boolean, callId = name): Promise<unknown> {
  const id = 'server-' + ++nextId;
  send({ method: 'item/tool/call', id, params: { threadId, turnId, callId, tool: name, arguments: args } });
  const response = await read();
  assert.equal(response.id, id);
  const result = response.result as { success: boolean; contentItems: { text: string }[] };
  assert.equal(result.success, expected);
  return expected ? JSON.parse(result.contentItems[0]!.text) : result.contentItems[0]!.text;
}
let answer: unknown;
const fields = params.outputSchema.properties;
if (fields.outcome?.enum?.includes('proposal')) {
  assert.deepEqual(tools.map(fn => fn.name), ['read_file', 'list_directory']);
  const result = await tool('read_file', { path: 'source.txt' }, true) as { content: string };
  assert.equal(result.content, 'source');
  answer = { outcome: 'proposal', proposal: {
    goal: 'Write the requested file.', scope: null, constraints: [], deliverables: [{ path: 'result.txt', description: 'The result.' }],
    criteria: [{ id: 'A', expected: 'result.txt exists', check: 'file_exists', path: 'result.txt' }, { id: 'H', expected: 'The result says written.', check: 'human', instructions: 'Read the result.' }],
    stopConditions: [],
  } };
} else if (fields.outcome?.enum?.includes('done')) {
  assert.deepEqual(tools.map(fn => fn.name), ['read_file', 'list_directory', 'replace_file']);
  const edit = { path: 'result.txt', content: 'written', expectedDigest: null };
  await tool('replace_file', edit, true, 'edit');
  await tool('replace_file', edit, true, 'edit');
  await tool('replace_file', { ...edit, content: 'wrong' }, false, 'edit');
  await tool('replace_file', { path: '../outside.txt', content: 'wrong', expectedDigest: null }, false, 'escape');
  assert.equal(existsSync('result.txt'), false);
  answer = { outcome: 'done', summary: 'Wrote the result.' };
} else if (fields.kind?.enum?.includes('agree')) {
  assert.deepEqual(tools.map(fn => fn.name), ['read_file', 'list_directory']);
  answer = { kind: 'agree', procedures: [{ criterionId: 'H', procedure: 'Read the result.' }], needsPerson: [], objections: [] };
} else if (fields.kind?.enum?.includes('verdicts')) {
  assert.deepEqual(tools.map(fn => fn.name), ['read_file', 'list_directory', 'run_check']);
  await tool('run_check', { criterionId: 'unknown', argv: ['/bin/cat', 'result.txt'] }, false, 'unknown');
  const checked = await tool('run_check', { criterionId: 'H', argv: ['/bin/cat', 'result.txt'] }, true) as { runId: string; outputTail: string };
  assert.match(checked.outputTail, /written/);
  answer = { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: [checked.runId], note: 'The result says written.' }], findings: [] };
} else if (fields.answer) {
  assert.equal(tools.length, 0);
  answer = { answer: 'ready' };
} else {
  throw new Error('Unexpected fixture role.');
}

const usage = { inputTokens: 12, cachedInputTokens: 3, outputTokens: 5, reasoningOutputTokens: 2, totalTokens: 17 };
// Codex 0.179.0 sends this live during a turn, before the answer.
send({ method: 'turn/moderationMetadata', params: { threadId, turnId, metadata: { flagged: false } } });
send({ method: 'thread/tokenUsage/updated', params: { threadId, turnId, tokenUsage: { total: usage, last: usage } } });
send({ method: 'item/completed', params: { threadId, turnId, completedAtMs: 1, item: { type: 'agentMessage', id: 'answer', text: JSON.stringify(filled(answer, params.outputSchema)), phase: 'final_answer' } } });
send({ method: 'turn/completed', params: { threadId, turn: { ...turn, status: 'completed', durationMs: 1 } } });
for (;;) {
  const tail = await frames.next();
  if (tail.done) break;
  assert.equal(tail.value, '');
}
