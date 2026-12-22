import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, linkSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkCodexHome, privateCodexAuth } from '../../src/executor/codex-login.ts';
import { recoverCodexControls } from '../../src/service/codex-account.ts';
import { isRunning, startChild, stopGroup } from '../../src/executor/process.ts';
import { openDatabase } from '../../src/store/database.ts';
import { openCodexControls, recordCodexControl } from '../../src/store/login-exchanges.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
afterEach(cleanup);
import { CodexProtocol, passingLimit, payerOf, usageOfTotal, emptyObservation, runTurn } from '../../src/executor/codex-protocol.ts';
import type { AgentChild, AgentTools } from '../../src/executor/agent-tools.ts';
import type { ContextDocument, ExecutorRequest, ExecutorTools } from '../../src/executor/adapter.ts';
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
const input = { instructions: 'test only', brief: 'private order', schema: {}, payer, model: 'fixture' };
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

test('a Codex call keeps the input of its first turn once its client started, each context document in place of its path and digest', async () => {
  const content = 'Never use tabs. DOCWORD-72\n';
  const doc: ContextDocument = { kind: 'instructions', path: 'AGENTS.md', digest: digestOf(content), content };
  const executor = new CodexExecutor({ billingSource: payer, model: null, budget: { maxTokens: 1000, maxAttempts: 1 }, callTimeoutSeconds: 5 }, async () => ({ argv: ['codex', 'app-server'] }));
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
  const samples: [object, unknown, unknown][] = [
    [INTAKE_SCHEMA, { outcome: 'proposal', proposal }, { outcome: 'proposal', proposal: strictProposal, question: null }],
    [INTAKE_SCHEMA, { outcome: 'question', question }, { outcome: 'question', proposal: null, question }],
    [WORK_SCHEMA, { outcome: 'change', change: { reason: 'r', proposal } }, { outcome: 'change', summary: null, question: null, stop: null, change: { reason: 'r', proposal: strictProposal } }],
    [WORK_SCHEMA, { outcome: 'done', summary: 's' }, { outcome: 'done', summary: 's', question: null, stop: null, change: null }],
  ];
  for (const [schema, sample, asStrict] of samples) assert.deepEqual(relaxed(asStrict, schema), sample);
});
