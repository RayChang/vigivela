import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCodexHome, CODEX_LOGIN_PENDING, privateCodexAuth } from '../../src/executor/codex-login.ts';
import { codexUnusableReason, recoverCodexControls } from '../../src/service/codex-account.ts';
import { codexChoice } from '../../src/cli/codex-choice.ts';
import { isRunning, startChild, stopGroup } from '../../src/executor/process.ts';
import { openDatabase } from '../../src/store/database.ts';
import { openCodexControls, recordCodexControl } from '../../src/store/login-exchanges.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
afterEach(cleanup);
import { CODEX_MINIMUM_VERSION, CodexFailure, CodexProtocol, modelList, passingLimit, payerOf, usageOfTotal, emptyObservation, runTurn } from '../../src/executor/codex-protocol.ts';
import type { AgentChild, AgentTools } from '../../src/executor/agent-tools.ts';
import type { ContextDocument, ExecutorRequest, ExecutorResponse, ExecutorTools } from '../../src/executor/adapter.ts';
import { INTAKE_SCHEMA, JUDGE_COMMANDS_SCHEMA, ROLE_SCHEMAS, WORK_SCHEMA, documentLine } from '../../src/executor/brief.ts';
import { relaxed, strict } from '../../src/executor/codex-schema.ts';
import { CodexExecutor } from '../../src/executor/codex.ts';
import { intakeBrief } from '../../src/executor/model-api.ts';
import { digestOf } from '../../src/core/workspace.ts';

const now = Date.UTC(2026, 11, 21);
const payer = 'subscription:plus';
const epoch = now / 1000;
const limits = { ordinaryUsageAllowed: false, rateLimits: { planType: 'plus', spendControlReached: false, rateLimitReachedType: 'rate_limit_reached', credits: { hasCredits: false, unlimited: false }, primary: { usedPercent: 100, resetsAt: epoch + 3600 }, secondary: { usedPercent: 100, resetsAt: epoch + 7200 } } };
test('only a confirmed included quota can pass and the later exhausted window governs the wait', () => {
  assert.equal(payerOf({ account: { type: 'chatgpt', planType: 'plus', email: 'synthetic@example.invalid' } }), payer);
  assert.throws(() => payerOf({ account: { type: 'apiKey' } }), /managed ChatGPT/);
  assert.deepEqual(passingLimit(limits, payer, now), { until: new Date(now + 7200_000).toISOString() });
  assert.equal(passingLimit({ ...limits, ordinaryUsageAllowed: true }, payer, now), null);
  assert.equal(passingLimit({ ...limits, rateLimits: { ...limits.rateLimits, spendControlReached: true } }, payer, now), null);
  assert.equal(passingLimit(limits, 'subscription:pro', now), null);
  assert.deepEqual(passingLimit({ ...limits, rateLimits: { ...limits.rateLimits, secondary: { usedPercent: 100 } } }, payer, now), { until: null });
  assert.equal(passingLimit({ ...limits, rateLimits: { ...limits.rateLimits, credits: { hasCredits: true, unlimited: false } } }, payer, now), null);
});

test('only cumulative usage is counted, with cache and reasoning included exactly once', () => {
  assert.deepEqual(usageOfTotal({ inputTokens: 12, outputTokens: 5, cachedInputTokens: 3, reasoningOutputTokens: 2, totalTokens: 17 }),
    { inputTokens: 12, outputTokens: 5, totalTokens: 17, cacheReadTokens: 3, cacheWriteTokens: 0 });
  assert.equal(usageOfTotal({ inputTokens: 12, outputTokens: 5, cachedInputTokens: 3, reasoningOutputTokens: 2, totalTokens: 99 }).totalTokens, null);
});

const start = { id: 1, result: { isolatedDynamicTools: true, model: 'fixture', modelProvider: 'openai', approvalPolicy: 'never', thread: { id: 'thread', cliVersion: '0.179.0', ephemeral: true, environments: [] } } };
const turn = { id: 2, result: { turn: { id: 'turn' } } };
const input = { instructions: 'test only', brief: 'private order', schema: {}, payer, model: 'fixture', version: '0.179.0' };
function mock(frames: unknown[]) {
  let calls = 0;
  const sent: unknown[] = [];
  const protocol = new CodexProtocol({ send: async value => { sent.push(value); }, receive: async () => { if (!frames.length) throw new Error('closed'); return frames.shift(); }, closeInput: () => {} });
  const tools: AgentTools = { functions: [], start: async () => { throw new Error('unused'); }, call: async () => { calls++; return { ok: true, value: 'value' }; } };
  return { protocol, tools, sent, calls: () => calls };
}

test('no brief reaches an unacknowledged thread, and a foreign callback cannot reach the broker', async () => {
  const refused = mock([{ ...start, result: { ...start.result, isolatedDynamicTools: false } }]);
  await assert.rejects(runTurn(refused.protocol, refused.tools, input, emptyObservation()), /isolated thread/);
  assert.equal(refused.sent.length, 1);
  // The thread must be of the version that was started, whichever that is.
  const newer = { ...start, result: { ...start.result, thread: { ...start.result.thread, cliVersion: '0.180.0' } } };
  const other = mock([newer]);
  await assert.rejects(runTurn(other.protocol, other.tools, input, emptyObservation()), /isolated thread/);
  const same = mock([newer, turn, finalAnswer, completed]);
  assert.deepEqual(await runTurn(same.protocol, same.tools, { ...input, version: '0.180.0' }, emptyObservation()), { outcome: 'done' });
  assert.ok(!JSON.stringify(refused.sent).includes('private order'));

  const foreign = mock([start, turn, { id: 'call', method: 'item/tool/call', params: { threadId: 'other', turnId: 'turn', callId: 'id', tool: 'replace_file', arguments: {} } }]);
  await assert.rejects(runTurn(foreign.protocol, foreign.tools, input, emptyObservation()), /unexpected protocol/);
  assert.equal(foreign.calls(), 0);
});

test('a correlated callback received before the turn reply works and only a completed structured answer succeeds', async () => {
  const callback = { id: 'call', method: 'item/tool/call', params: { threadId: 'thread', turnId: 'turn', callId: 'id', tool: 'read_file', arguments: {} } };
  const event = (method: string, extra: unknown) => ({ method, params: { threadId: 'thread', turnId: 'turn', ...(extra as object) } });
  const answer = event('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: '{"outcome":"done"}' } });
  const note = event('item/completed', { item: { type: 'agentMessage', phase: null, text: 'I will read the file.' } });
  const mockTurn = mock([start, callback, turn, note, answer, event('turn/completed', { turn: { id: 'turn', status: 'completed' } })]);
  // The agent's own messages are told as they come, for the way of the call (the audit trail, slice 3).
  const said: string[] = [];
  assert.deepEqual(await runTurn(mockTurn.protocol, mockTurn.tools, input, emptyObservation(), undefined, (text) => void said.push(text)), { outcome: 'done' });
  assert.equal(mockTurn.calls(), 1);
  assert.deepEqual(said, ['I will read the file.', '{"outcome":"done"}']);
  const interrupted = mock([start, turn, answer, event('turn/completed', { turn: { id: 'turn', status: 'failed' } })]);
  await assert.rejects(runTurn(interrupted.protocol, interrupted.tools, input, emptyObservation()), /did not complete/);
  const unexpected = mock([start, turn, { id: 4, method: 'item/commandExecution/requestApproval', params: {} }]);
  await assert.rejects(runTurn(unexpected.protocol, unexpected.tools, input, emptyObservation()), /unexpected protocol/);
});

test('the private Codex home is distinct from both owners and agents and rejects unsafe auth metadata', async () => {
  const base = await makeTempDir('vgv-codex-home-');
  const paths = { stateDir: join(base, 'state'), runtimeDir: join(base, 'run') };
  const owner = join(base, 'owner');
  mkdirSync(owner, { mode: 0o700 });
  const env = { HOME: owner };
  const other = join(base, 'vigivela-claude');
  const allowed = checkCodexHome(env, paths, [other], true);
  assert.ok(allowed.ok);
  assert.equal(allowed.present, false);
  assert.equal(checkCodexHome({ ...env, VIGIVELA_CODEX_LOGIN_DIR: join(owner, '.codex', 'login') }, paths, [other]).ok, false);
  assert.equal(checkCodexHome({ ...env, VIGIVELA_CODEX_LOGIN_DIR: join(other, 'login') }, paths, [other]).ok, false);
  mkdirSync(allowed.dir, { mode: 0o700 });
  const auth = join(allowed.dir, 'auth.json');
  writeFileSync(auth, 'synthetic grant', { mode: 0o600 });
  assert.equal(privateCodexAuth(allowed.dir), true);
  assert.ok(checkCodexHome(env, paths, [other]).ok);
  chmodSync(auth, 0o644);
  assert.equal(checkCodexHome(env, paths, [other]).ok, false);
  chmodSync(auth, 0o600);
  const alias = join(base, 'alias');
  linkSync(auth, alias);
  assert.equal(privateCodexAuth(allowed.dir), false);
  rmSync(alias);
  rmSync(auth);
  symlinkSync(join(owner, 'auth.json'), auth);
  assert.equal(privateCodexAuth(allowed.dir), false);
});

test('a typed turn quota failure is corroborated by the passive same-payer account window', async () => {
  const current = Math.floor(Date.now() / 1000);
  const atLimit = { ...limits, rateLimits: { ...limits.rateLimits, primary: { usedPercent: 100, resetsAt: current + 3600 }, secondary: null } };
  const failed = { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'failed', error: { codexErrorInfo: 'usageLimitExceeded', message: 'synthetic provider error' } } } };
  const fixture = mock([start, turn, failed, { id: 3, result: atLimit }]);
  await assert.rejects(runTurn(fixture.protocol, fixture.tools, input, emptyObservation()), error => {
    const refusal = error as { reason?: string; passes?: { until: string } };
    return refusal.reason === 'quota' && refusal.passes?.until === new Date((current + 3600) * 1000).toISOString();
  });
  assert.deepEqual(fixture.sent.at(-1), { id: 3, method: 'account/rateLimits/read', params: { supportsLunaReserve: false, excludeResetCreditDetails: true } });
  const spend = mock([start, turn, failed, { id: 3, result: { ...atLimit, rateLimits: { ...atLimit.rateLimits, spendControlReached: true } } }]);
  await assert.rejects(runTurn(spend.protocol, spend.tools, input, emptyObservation()), /did not complete/);
});

test('startup stops a recorded account-only Codex process before it can touch a replacement grant', async () => {
  const base = await makeTempDir('vgv-codex-control-');
  const db = openDatabase(join(base, 'test.db'));
  const child = startChild(['/bin/sh', '-c', 'exec sleep 20'], { cwd: base, env: {}, duplex: true }, new Date().toISOString());
  try {
    recordCodexControl(db, 'probe', child.record);
    assert.equal(openCodexControls(db).length, 1);
    assert.equal(await recoverCodexControls(db, () => new Date().toISOString()), true);
    assert.equal(isRunning(child.record), false);
    assert.deepEqual(openCodexControls(db), []);
  } finally {
    await stopGroup(child.record, 0);
    child.release();
    db.close();
  }
});

test('native startup accepts skill changes and only disabled remote control', async () => {
  const disabled = { method: 'remoteControl/status/changed', params: { status: 'disabled' } };
  const fixture = mock([disabled, { method: 'skills/changed', params: {} }, start, turn, { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } }]);
  await assert.rejects(runTurn(fixture.protocol, fixture.tools, input, emptyObservation()), /final structured answer/);
  const active = mock([{ ...disabled, params: { status: 'connected' } }, start]);
  await assert.rejects(runTurn(active.protocol, active.tools, input, emptyObservation()), /active remote control/);
  assert.equal(active.sent.length, 1);
});

test('a call for the work is made at the effort of its step, and the levels of the list never hold ultra', async () => {
  let reads = 0;
  const offered = [{ model: 'gpt-6.2-sol', efforts: ['low', 'high', 'max', 'ultra'], standard: 'low' }];
  const executor = new CodexExecutor({ model: 'gpt-6.2-sol', billingSource: payer, callTimeoutSeconds: 5 } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never, undefined, async () => (reads++, offered));
  assert.deepEqual([await executor.workEfforts([]), await executor.workEfforts([])], [['high', 'max'], ['high', 'max']]);
  assert.equal(reads, 1, 'the list is read once: reading it waits for a call that is under way');
  // The turn of a call for the work is made at its step's effort, with the double of the time at the top.
  const made: unknown[][] = [];
  (executor as unknown as { call(...args: unknown[]): Promise<object> }).call = async (...args) => {
    made.push([args[4], args[5]]);
    return { failure: { kind: 'error', message: 'x', retryable: false }, seen: emptyObservation() };
  };
  await executor.run({ purpose: 'intake', originalRequest: 'x', answers: [], context: [], checks: [], projectId: 'p', orderId: 'o', revision: 1, attempt: 1, workOrder: null, claim: null, permittedTools: [], remainingLimits: null, priorReview: null, returnReason: null, priorResolution: null, objections: [], overriddenStopConditions: [] } as never, { effort: 'max', twiceTheTime: true } as never, new AbortController().signal);
  assert.deepEqual(made, [[2 * (executor as unknown as { settings: { callTimeoutSeconds: number } }).settings.callTimeoutSeconds, 'max']]);
  const unread = new CodexExecutor({ model: null, billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never, undefined, () => Promise.reject(new Error('no list')));
  assert.deepEqual(await unread.workEfforts(['gpt-6.2-sol']), ['medium', 'high', 'xhigh', 'max']);
});

test('a Codex call keeps the input of its first turn once its client started, each context document in place of its path and digest', async () => {
  const content = 'Never use tabs. DOCWORD-72\n';
  const doc: ContextDocument = { kind: 'instructions', path: 'AGENTS.md', digest: digestOf(content), content };
  const executor = new CodexExecutor({ billingSource: payer, model: null, budget: { maxTokens: 1000, maxAttempts: 1 }, callTimeoutSeconds: 5 }, async () => ({ argv: ['codex', 'app-server'], version: '0.179.0' }));
  // A client that starts and then closes at once: the conversation fails, and what the call sent is kept all the same.
  const child: AgentChild = { pid: 0, channel: { send: async () => {}, receive: async () => { throw new Error('closed'); }, closeInput: () => {} }, exited: new Promise(() => {}), stop: async () => {} };
  const agent: AgentTools = { functions: [], start: async () => child, call: async () => ({ ok: true, value: null }) };
  const sent: string[] = [];
  const unused = async (): Promise<never> => { throw new Error('unused'); };
  const tools: ExecutorTools = { agent, publish: unused, reportUsage: () => {}, spawn: unused, read: unused, list: unused, record: { sent: (text) => void sent.push(text), step: () => {} } };
  const request: ExecutorRequest = {
    purpose: 'intake', attempt: 1, projectId: 'prj_1', orderId: 'ord_1', revision: 1, projectRoot: '/p', workspace: '/p', workDir: null,
    originalRequest: 'Add a changelog entry.', workOrder: null, answers: [], context: [doc], checks: [], claim: null, permittedTools: [],
    remainingLimits: null, priorReview: null, returnReason: null, priorResolution: null, objections: [], overriddenStopConditions: [],
  };
  const answer = await executor.run(request, tools, new AbortController().signal);
  assert.equal(answer.kind, 'error');
  assert.ok(intakeBrief(request).includes('DOCWORD-72'), 'the client is given the document');
  assert.deepEqual(sent, [intakeBrief({ ...request, context: [{ ...doc, content: documentLine(doc) }] })]);
  assert.equal(sent[0]?.includes('DOCWORD-72'), false);
});

type Node = Record<string, unknown>;
const GIVEN: [string, object][] = [['intake', INTAKE_SCHEMA], ['work', WORK_SCHEMA], ['judge commands', JUDGE_COMMANDS_SCHEMA], ...Object.entries(ROLE_SCHEMAS)];
const REFUSED = ['allOf', 'not', 'if', 'then', 'else', 'dependentRequired', 'dependentSchemas'];
// Every object closed with every property required, no refused keyword, at every depth.
function strictFaults(node: unknown, at: string, faults: string[]): void {
  if (typeof node !== 'object' || node === null) return;
  const schema = node as Node;
  for (const word of REFUSED) if (word in schema) faults.push(`${at}: ${word}`);
  if (schema.properties !== undefined) {
    const props = schema.properties as Node;
    const required = (schema.required ?? []) as string[];
    for (const key of Object.keys(props)) {
      if (!required.includes(key)) faults.push(`${at}.${key}: not required`);
      strictFaults(props[key], `${at}.${key}`, faults);
    }
    if (schema.additionalProperties !== false) faults.push(`${at}: not closed`);
  }
  if (schema.items !== undefined) strictFaults(schema.items, `${at}[]`, faults);
}
function optionalAcceptingNull(node: unknown, at: string, found: string[]): void {
  if (typeof node !== 'object' || node === null) return;
  const schema = node as Node;
  if (schema.properties !== undefined) {
    const props = schema.properties as Record<string, Node>;
    const required = (schema.required ?? []) as string[];
    for (const [key, value] of Object.entries(props)) {
      const type = value.type;
      if (!required.includes(key) && (type === 'null' || (Array.isArray(type) && type.includes('null')) || (Array.isArray(value.enum) && value.enum.includes(null)))) found.push(`${at}.${key}`);
      optionalAcceptingNull(value, `${at}.${key}`, found);
    }
  }
  if (schema.items !== undefined) optionalAcceptingNull(schema.items, `${at}[]`, found);
}

test('every answer format given to Codex is strict, and no optional property accepts null so the way back loses nothing', () => {
  for (const [name, schema] of GIVEN) {
    const before = JSON.stringify(schema);
    const faults: string[] = [];
    const converted = strict(schema);
    assert.equal(converted.type, 'object');
    strictFaults(converted, name, faults);
    assert.deepEqual(faults, []);
    assert.equal(JSON.stringify(schema), before, `${name}: the input is not changed`);
    const found: string[] = [];
    optionalAcceptingNull(schema, name, found);
    assert.deepEqual(found, [], 'an optional property accepts null, so a null cannot be told from an absent value');
  }
});

test('an answer in strict form, nulls and all, comes back as the sample the original schema describes', () => {
  const criterion = { id: 'A', expected: 'result.txt exists', check: 'file_exists', path: 'result.txt' };
  const proposal = { goal: 'g', scope: null, constraints: [], deliverables: [{ path: 'result.txt', description: 'd' }], criteria: [criterion], stopConditions: [] };
  const question = { question: 'q', evidence: [], expectedDecision: 'e', category: 'other' };
  const strictCriterion = { ...criterion, text: null, name: null, instructions: null, needsPerson: null };
  const strictProposal = { ...proposal, criteria: [strictCriterion] };
  const drafted = { title: 'T', context: null, doNotTouch: ['src/old'] };
  const samples: [object, unknown, unknown][] = [
    [INTAKE_SCHEMA, { outcome: 'proposal', proposal: { ...proposal, ...drafted } }, { outcome: 'proposal', proposal: { ...strictProposal, ...drafted }, question: null }],
    [INTAKE_SCHEMA, { outcome: 'question', question }, { outcome: 'question', proposal: null, question }],
    [WORK_SCHEMA, { outcome: 'change', change: { reason: 'r', proposal } }, { outcome: 'change', summary: null, question: null, stop: null, change: { reason: 'r', proposal: { ...strictProposal, doNotTouch: null } } }],
    [WORK_SCHEMA, { outcome: 'done', summary: 's' }, { outcome: 'done', summary: 's', question: null, stop: null, change: null }],
  ];
  for (const [schema, sample, asStrict] of samples) assert.deepEqual(relaxed(asStrict, schema), sample);
});

const ev = (method: string, extra: unknown) => ({ method, params: { threadId: 'thread', turnId: 'turn', ...(extra as object) } });
const finalAnswer = ev('item/completed', { item: { type: 'agentMessage', phase: 'final_answer', text: '{"outcome":"done"}' } });
const completed = { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'completed' } } };

test('the informational notifications of Codex 0.179.0 during a turn do not fail it, and a reroute is held to the named model', async () => {
  const notes = [
    ev('turn/moderationMetadata', { metadata: { flagged: false } }), ev('model/safetyBuffering/updated', {}), ev('model/verification', {}),
    ev('modelProvider/authRecoveryStarted', {}), ev('modelProvider/authRecoveryCompleted', {}), ev('thread/compacted', {}),
  ];
  for (const note of notes) {
    const fixture = mock([start, turn, note, finalAnswer, completed]);
    assert.deepEqual(await runTurn(fixture.protocol, fixture.tools, input, emptyObservation()), { outcome: 'done' }, String(note.method));
  }
  // A notification bound to another thread or turn is still refused.
  const foreign = mock([start, turn, { method: 'thread/compacted', params: { threadId: 'other', turnId: 'turn' } }]);
  await assert.rejects(runTurn(foreign.protocol, foreign.tools, input, emptyObservation()), /unexpected protocol/);
  const reroute = ev('model/rerouted', { fromModel: 'fixture', toModel: 'other-model', reason: 'highRiskCyberActivity' });
  const named = mock([start, turn, reroute, finalAnswer, completed]);
  await assert.rejects(runTurn(named.protocol, named.tools, input, emptyObservation()), error => error instanceof CodexFailure && error.reason === 'billing');
  const open = mock([{ ...start, result: { ...start.result, model: 'fixture' } }, turn, reroute, finalAnswer, completed]);
  const seen = emptyObservation();
  await runTurn(open.protocol, open.tools, { ...input, model: null }, seen);
  assert.equal(seen.model, 'other-model');
});

test('a notification no version before had is passed over at every step of a turn, unless it tells of an action', async () => {
  const news = [{ method: 'account/newsletter/changed', params: {} }, ev('turn/weather/updated', { sky: 'blue' }), { method: 'thread/colour/changed', params: { threadId: 'other' } }, ev('item/agentMessage/mood', {})];
  const fixture = mock([news[0], start, news[1], turn, ...news, finalAnswer, completed, ...news]);
  assert.deepEqual(await runTurn(fixture.protocol, fixture.tools, input, emptyObservation()), { outcome: 'done' });
  const ended = mock([news[0]]);
  await assert.rejects(ended.protocol.finish(), /closed/, 'only the end of the output stops it here');
  for (const method of ['item/surprise', 'item/commandExecution/outputDelta', 'hook/started', 'command/exec/outputDelta', 'process/outputDelta', 'mcpServer/startupStatus/updated', 'fs/changed', 'thread/environment/connected', 'thread/settings/updated', 'thread/goal/updated', 'thread/queue/changed', 'thread/archived']) {
    const acting = mock([start, turn, ev(method, {}), finalAnswer, completed]);
    await assert.rejects(runTurn(acting.protocol, acting.tools, input, emptyObservation()), /unexpected protocol/, method);
    const before = mock([ev(method, {}), start]);
    await assert.rejects(runTurn(before.protocol, before.tools, input, emptyObservation()), /unexpected protocol/, method);
  }
  // A request asks the service for something: an unknown one is refused, whatever its name.
  const asking = mock([start, turn, { ...ev('account/newsletter/subscribe', {}), id: 'x' }, finalAnswer, completed]);
  await assert.rejects(runTurn(asking.protocol, asking.tools, input, emptyObservation()), /unexpected protocol/);
});

test('the models of the account are read page by page without the hidden ones, a look is made with one of them and its effort, and one that is not to be had says so', async () => {
  const entry = (model: string, more: object = {}): object => ({ model, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'medium' }, { reasoningEffort: 'high' }], defaultReasoningEffort: 'medium', ...more });
  const lists = mock([{ id: 1, result: { data: [entry('gpt-6.1-terra'), entry('gpt-6-inner', { hidden: true })], nextCursor: 'p2' } }, { id: 2, result: { data: [entry('gpt-6.2-sol')], nextCursor: null } }]);
  const offered = await modelList(lists.protocol);
  assert.deepEqual(offered.map((o) => [o.model, o.efforts, o.standard]), [['gpt-6.1-terra', ['medium', 'high'], 'medium'], ['gpt-6.2-sol', ['medium', 'high'], 'medium']]);
  assert.deepEqual(lists.sent.map((s) => (s as { params: object }).params), [{ limit: 100 }, { limit: 100, cursor: 'p2' }]);

  const executor = new CodexExecutor({ model: null, billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never, async () => ({ version: '0.180.0', fingerprint: 'f' }), async () => offered);
  await executor.prepare();
  const looks = await executor.looks({ work: ['gpt-6.1-terra'], named: null });
  assert.deepEqual(looks.list.map((l) => l.adapter.version), ['0.180.0', '0.180.0', '0.180.0'], 'a look that is refused before its call is recorded with the version too');
  assert.deepEqual(looks.list.map((l) => [l.step, l.adapter.model, l.effort]), [['above', 'gpt-6.2-sol', null], ['more_effort', 'gpt-6.1-terra', 'high'], ['same', 'gpt-6.1-terra', null]]);

  // The planning's model is the same client asked for it, and none where the owner named none.
  assert.equal(executor.planner(), null);
  assert.equal(new CodexExecutor({ model: 'gpt-6.2-sol', planningModel: 'gpt-6.2-sol', billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never).planner(), null, 'the model that does the work plans as well');
  const planner = new CodexExecutor({ model: null, planningModel: 'gpt-6.2-sol', billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never).planner();
  assert.deepEqual([planner?.model, planner?.planner?.()], ['gpt-6.2-sol', null]);
  // The one for clear work is a tier below, from the list of the account, which is read once.
  let read = 0;
  const three = ['gpt-6-luna', 'gpt-6.1-terra', 'gpt-6.2-sol'].map((model) => ({ ...offered[0]!, model }));
  const usual = new CodexExecutor({ model: null, lighterWork: true, billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never, async () => ({ version: '0.180.0', fingerprint: 'f' }), async () => { read += 1; return three; });
  const lighter = await usual.lighter(['gpt-6.2-sol']);
  assert.deepEqual([lighter?.model, (await lighter?.lighter?.(['gpt-6.2-sol'])) ?? null, await usual.lighter([]), await executor.lighter(['gpt-6.2-sol']), read], ['gpt-6.1-terra', null, null, null, 1]);
  // The stronger one is a tier above, from the same list.
  const allowed = new CodexExecutor({ model: null, strongerWork: true, billingSource: payer } as ConstructorParameters<typeof CodexExecutor>[0], (() => Promise.reject(new Error('unused'))) as never, async () => ({ version: '0.180.0', fingerprint: 'f' }), async () => three);
  const stronger = await allowed.stronger(['gpt-6.1-terra']);
  assert.deepEqual([stronger?.model, (await stronger?.stronger?.(['gpt-6.1-terra'])) ?? null, await allowed.stronger(['gpt-6.2-sol']), await allowed.stronger([]), await usual.stronger(['gpt-6.1-terra'])], ['gpt-6.2-sol', null, null, null, null]);

  const effort = mock([start, turn, finalAnswer, completed]);
  await runTurn(effort.protocol, effort.tools, { ...input, effort: 'high' }, emptyObservation());
  assert.equal((effort.sent[1] as { params: { effort?: string } }).params.effort, 'high');
  const other = mock([{ ...start, result: { ...start.result, model: 'gpt-other' } }]);
  await assert.rejects(runTurn(other.protocol, other.tools, input, emptyObservation()), (error) => error instanceof CodexFailure && error.notOffered);
});

test('a failure keeps its reason, masked and shortened, and never the content of a frame', async () => {
  const secret = 'Bearer abcdefSECRET123';
  const failed = { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'failed', error: { codexErrorInfo: 'badRequest', message: `The request was refused ${secret} ${'x'.repeat(2000)}` } } } };
  const fixture = mock([start, turn, failed]);
  await assert.rejects(runTurn(fixture.protocol, fixture.tools, input, emptyObservation()), (error: Error) => {
    assert.match(error.message, /did not complete its turn/);
    assert.match(error.message, /The request was refused/);
    assert.match(error.message, /badRequest/);
    assert.ok(!error.message.includes('abcdefSECRET123'));
    assert.ok(error.message.length < 900);
    return true;
  });
  const told = mock([{ id: 1, error: { message: 'refresh token rt_Zk3vQ9xLm2Tn7Wb4Hs8Yc1Jd6Rf5Pg0Ka was revoked' } }]);
  await assert.rejects(runTurn(told.protocol, told.tools, input, emptyObservation()), /refresh token <key> was revoked/, 'a token that no word names');
  const refused = mock([{ id: 1, error: { message: 'model not available' } }]);
  await assert.rejects(runTurn(refused.protocol, refused.tools, input, emptyObservation()), /thread\/start.*model not available/);
  const odd = mock([start, turn, { method: 'item/surprise', params: { threadId: 'thread', turnId: 'turn', words: 'MODELWORDS' } }]);
  await assert.rejects(runTurn(odd.protocol, odd.tools, input, emptyObservation()), (error: Error) => /item\/surprise/.test(error.message) && !error.message.includes('MODELWORDS'));
});

test('a rerouted model that is not a short string is refused and the recorded model stays, and another turn is refused', async () => {
  for (const toModel of [5, null, { name: 'x' }, '', 'm'.repeat(257)]) {
    const fixture = mock([start, turn, ev('model/rerouted', { fromModel: 'fixture', toModel, reason: 'highRiskCyberActivity' }), finalAnswer, completed]);
    const seen = emptyObservation();
    await assert.rejects(runTurn(fixture.protocol, fixture.tools, { ...input, model: null }, seen), /unexpected protocol/, String(toModel).slice(0, 12));
    assert.equal(seen.model, 'fixture');
  }
  const longest = mock([start, turn, ev('model/rerouted', { fromModel: 'fixture', toModel: 'm'.repeat(256), reason: 'x' }), finalAnswer, completed]);
  const seen = emptyObservation();
  await runTurn(longest.protocol, longest.tools, { ...input, model: null }, seen);
  assert.equal(seen.model, 'm'.repeat(256));
  const otherTurn = mock([start, turn, { method: 'thread/compacted', params: { threadId: 'thread', turnId: 'other' } }, finalAnswer, completed]);
  await assert.rejects(runTurn(otherTurn.protocol, otherTurn.tools, input, emptyObservation()), /unexpected protocol/);
});

// What a Codex call's own record says when it fails: the executor is driven with a stand-in client whose frames are given in order.
const account = [
  { id: 1, result: { userAgent: 'codex' } },
  { id: 2, result: { account: { type: 'chatgpt', planType: 'plus' } } },
  { id: 3, result: { ordinaryUsageAllowed: true, rateLimits: { planType: 'plus', spendControlReached: false, credits: { hasCredits: false, unlimited: false } } } },
  { ...start, id: 4 }, { ...turn, id: 5 },
];
interface Driven { frames?: unknown[]; launchFails?: Error; seconds?: number; abortAfterMs?: number; planningModel?: string }
async function failureOf(how: Driven): Promise<string> {
  const answer = await answerOf(how);
  assert.equal(answer.kind, 'error');
  return (answer as { message: string }).message;
}
async function answerOf(how: Driven): Promise<ExecutorResponse> {
  const frames = [...(how.frames ?? [])];
  const usual = new CodexExecutor({ billingSource: payer, model: null, planningModel: how.planningModel ?? null, budget: { maxTokens: 1000, maxAttempts: 1 }, callTimeoutSeconds: how.seconds ?? 5 }, async () => {
    if (how.launchFails) throw how.launchFails;
    return { argv: ['codex', 'app-server'], version: '0.179.0' };
  });
  const child: AgentChild = {
    pid: 0, exited: new Promise(() => {}), stop: async () => {},
    channel: { send: async () => {}, receive: () => { const next = frames.shift(); return next === undefined ? new Promise(() => {}) : next instanceof Error ? Promise.reject(next) : Promise.resolve(next); }, closeInput: () => {} },
  };
  const agent: AgentTools = { functions: [], start: async () => child, call: async () => ({ ok: true, value: null }) };
  const unused = async (): Promise<never> => { throw new Error('unused'); };
  const tools: ExecutorTools = { agent, publish: unused, reportUsage: () => {}, spawn: unused, read: unused, list: unused };
  const request: ExecutorRequest = {
    purpose: 'intake', attempt: 1, projectId: 'prj_1', orderId: 'ord_1', revision: 1, projectRoot: '/p', workspace: '/p', workDir: null,
    originalRequest: 'Add a changelog entry.', workOrder: null, answers: [], context: [], checks: [], claim: null, permittedTools: [],
    remainingLimits: null, priorReview: null, returnReason: null, priorResolution: null, objections: [], overriddenStopConditions: [],
  };
  const stop = new AbortController();
  if (how.abortAfterMs !== undefined) setTimeout(() => stop.abort(), how.abortAfterMs);
  return (usual.planner() ?? usual).run(request, tools, stop.signal);
}

test('a model named for the planning is looked up in the list of the account before a thread is opened, since the client opens one for any name', async () => {
  const listed = (...models: object[]): unknown[] => [...account.slice(0, 3), { id: 4, result: { data: models } }];
  const missing = await answerOf({ planningModel: 'gpt-none', frames: listed({ model: 'gpt-6.2-sol' }) });
  assert.deepEqual([missing.kind, (missing as { notOffered?: boolean }).notOffered, (missing as { detail?: string }).detail], ['unavailable', true, "The account's list of models does not have gpt-none."]);
  // One the client does not offer by itself is taken, and a list that says nothing refuses nothing: the thread is what fails here.
  for (const frames of [listed({ model: 'gpt-kept', hidden: true }), listed()]) {
    assert.match(await failureOf({ planningModel: 'gpt-kept', frames: [...frames, { id: 5, error: { message: 'no thread' } }] }), /thread\/start.*no thread/);
  }
});

test('the record of a failed Codex call keeps a reason Vigivela wrote, masked, never a stack, and the fixed words for a stop and a timeout', async () => {
  const secret = 'Bearer abcdefSECRET123';
  const failed = { method: 'turn/completed', params: { threadId: 'thread', turn: { id: 'turn', status: 'failed', error: { codexErrorInfo: 'badRequest', message: `The request was refused ${secret}` } } } };
  const reason = await failureOf({ frames: [...account, failed] });
  assert.match(reason, /did not complete its turn/);
  assert.match(reason, /The request was refused/);
  assert.match(reason, /badRequest/);
  assert.ok(!reason.includes('abcdefSECRET123'));

  const refused = await failureOf({ frames: [...account.slice(0, 3), { id: 4, error: { message: 'model not available' } }] });
  assert.match(refused, /thread\/start.*model not available/);

  const stack = new Error('boom in /srv/private/launcher.ts');
  const foreign = await failureOf({ launchFails: stack });
  assert.equal(foreign, 'Codex did not return a verified result.');
  // A foreign error raised inside the conversation (the client's output breaks) is no different.
  assert.equal(await failureOf({ frames: [new Error('pipe broke at /srv/private/channel.ts:9')] }), 'Codex did not return a verified result.');

  assert.equal(await failureOf({ abortAfterMs: 30 }), 'The Codex call was stopped.');
  assert.equal(await failureOf({ seconds: 0.05 }), 'The Codex call timed out.');
});

test('the reason Codex cannot be used names the cause, and the release gate is named only while it is closed', () => {
  const ready = { home: { ok: true as const, dir: '/state/vigivela-codex/login', enclosing: '/state/vigivela-codex', present: true }, recovered: true, blocked: false, walled: true, stopping: false, closed: false,
    policy: { kind: 'native' as const, program: '/staged/codex', version: CODEX_MINIMUM_VERSION, read: [], release() {} }, unprepared: null };
  assert.equal(codexUnusableReason(ready), null);
  const notFound = 'Codex CLI (the program "codex") is not on the PATH of the service.';
  assert.equal(codexUnusableReason({ ...ready, policy: null, unprepared: notFound }), notFound, 'a failed preparation is told as itself');
  assert.equal(codexUnusableReason({ ...ready, closed: true, policy: null, unprepared: CODEX_LOGIN_PENDING, home: { ok: false, reason: 'The Codex login needs a private enclosing directory.' } }), CODEX_LOGIN_PENDING, 'a closed gate comes first');
  assert.equal(codexUnusableReason({ ...ready, home: { ok: false, reason: 'The Codex login place changed.' } }), 'The Codex login place changed.');
  assert.equal(codexUnusableReason({ ...ready, walled: false, policy: null, unprepared: notFound }), 'Codex requires the sandbox runtime wall.');
  assert.match(codexUnusableReason({ ...ready, blocked: true }) ?? '', /control process could not be stopped/);
  assert.match(codexUnusableReason({ ...ready, stopping: true }) ?? '', /stopping/);
  assert.match(codexUnusableReason({ ...ready, policy: { ...ready.policy, version: '0.1.0' } }) ?? '', /0\.1\.0 is too old/);
});

test('the choice of Codex says "not available in this version" for a closed gate only, and otherwise why it cannot be used now', () => {
  const show = (ok: boolean, reason: string | null) => ({ schemaVersion: 1 as const, ok, dir: null, reason, present: false, program: null, walled: true });
  assert.deepEqual(codexChoice(show(true, null)), { usable: true, lines: ['Codex CLI'], refusal: null });
  for (const closed of [null, show(false, CODEX_LOGIN_PENDING)]) {
    const choice = codexChoice(closed);
    assert.equal(choice.usable, false);
    assert.deepEqual(choice.lines, ['Codex CLI     not available in this version of Vigivela']);
    assert.equal(choice.refusal, 'Codex CLI is not available in this version of Vigivela.');
  }
  const reason = 'Codex CLI (the program "codex") is not on the PATH of the service.';
  const blocked = codexChoice(show(false, reason));
  assert.equal(blocked.usable, false);
  assert.equal(blocked.lines[0], 'Codex CLI     cannot be used now');
  assert.ok(blocked.lines[1]?.includes(reason));
  assert.ok(blocked.refusal?.includes(reason));
});

test('a picture of a tool goes to the client beside the text, unless it is too large for a frame', async () => {
  const sent: { result: { contentItems: unknown[] } }[] = [];
  const protocol = new CodexProtocol({ send: async (value) => void sent.push(value as (typeof sent)[number]), receive: async () => assert.fail('nothing is awaited'), closeInput: () => {} });
  await protocol.reply(1, { ok: true, value: 'taken', picture: { data: 'AAAA', type: 'image/png' } });
  await protocol.reply(2, { ok: true, value: 'taken', picture: { data: 'A'.repeat(3 * 1024 * 1024), type: 'image/png' } });
  assert.deepEqual(sent.map((s) => s.result.contentItems), [[{ type: 'inputText', text: '"taken"' }, { type: 'inputImage', imageUrl: 'data:image/png;base64,AAAA' }], [{ type: 'inputText', text: '"taken"' }]]);
});
