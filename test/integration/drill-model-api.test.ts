// Drills with the model API adapter: orders worked by a model the service
// calls itself. A listener on the loopback stands in for the model service
// and a stand-in program for the credential store, so no drill uses a key, a
// login, a coding agent or a host other than the loopback.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import type { ConfigView, ErrorRecord, OrderCallsView } from '../../src/core/contracts.ts';
import { masked } from '../../src/executor/masking.ts';
import { sentText } from '../../src/executor/model-api.ts';
import { cleanup, queryDb, runCli, startService, waitFor, type Sandbox } from '../helpers/harness.ts';
import { chooseModel, CREDENTIAL, filesHolding, scripted, setupModel, startFakeModel, STORED_KEY, told, type ModelDrill, type Scenario, type Seen, type Turn } from '../helpers/model.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, report, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const OLD = 'alpha\nbeta\ngamma\n';
const NEW = 'alpha\nBETA\ngamma\ndelta\n';

// Scenario A: the difference between two files of the project, as a file.
const COMPARE: Scenario = {
  match: 'Compare old.txt with new.txt',
  intake: [
    { calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 300, output: 30 } },
    { calls: [{ name: 'read_file', input: { path: 'old.txt' } }], usage: { input: 40, cacheRead: 300, output: 25 } },
    {
      answer: {
        outcome: 'proposal',
        proposal: {
          goal: 'Write the difference between old.txt and new.txt to out/changes.diff.',
          scope: null,
          constraints: [],
          deliverables: [{ path: 'out/changes.diff', description: 'The difference, as the comparison tool gives it.' }],
          criteria: [
            { id: 'A', expected: 'the difference file exists', check: 'file_exists', path: 'out/changes.diff' },
            { id: 'B', expected: 'it shows the added line', check: 'text_contains', path: 'out/changes.diff', text: '+delta' },
          ],
          stopConditions: [],
        },
      },
      usage: { input: 50, cacheRead: 340, output: 120 },
    },
  ],
  execute: [
    { calls: [{ name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: 'out/changes.diff' } }], usage: { input: 400, output: 35 } },
    { answer: { outcome: 'done', summary: 'Compared the two files.' }, usage: { input: 30, cacheRead: 400, output: 15 } },
  ],
};

test('scenario A: in a directory without Git, an order is worked through the model API and the comparison tool, and its report is read from the CLI', async () => {
  const d = await setupModel(scripted([COMPARE]), { 'old.txt': OLD, 'new.txt': NEW });
  assert.equal(existsSync(join(d.project, '.git')), false, 'the project is not a Git work tree');
  assert.equal(d.sb.env.VIGIVELA_TEST_EXECUTOR, undefined, 'no scripted executor is involved');

  const orderId = await submit(d, 'Compare old.txt with new.txt');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(proposed.workOrder?.deliverables, [{ path: 'out/changes.diff', description: 'The difference, as the comparison tool gives it.' }]);
  assert.deepEqual(proposed.workOrder?.requiredCapabilities, ['workspace.write']);
  assert.equal(existsSync(join(d.project, 'out')), false, 'intake changes nothing');
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // The difference file is what the machine's comparison tool gives, byte for byte.
  let expected = '';
  try {
    execFileSync('diff', ['-u', '-L', 'old.txt', '-L', 'new.txt', '--', 'old.txt', 'new.txt'], { cwd: d.project, encoding: 'utf8' });
    assert.fail('the two files differ, so the tool exits with 1');
  } catch (error) {
    expected = String((error as { stdout?: unknown }).stdout);
  }
  assert.match(expected, /^--- old\.txt\n\+\+\+ new\.txt\n@@/);
  assert.equal(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'), expected);

  // The report: the artifact, and each criterion the service checked itself.
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => a.path), ['out/changes.diff']);
  assert.deepEqual(r?.finalReview?.criteria.map((c) => [c.criterionId, c.result]), [
    ['A', 'pass'],
    ['B', 'pass'],
  ]);
  const text = await runCli(d.sb, d.project, ['report', orderId]);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /out\/changes\.diff/);

  // Who did the work, and that the key went nowhere but to the model service.
  const attempts = queryDb<{ purpose: string; executor: string; outcome: string }>(d.sb, 'SELECT purpose, executor, outcome FROM attempts WHERE order_id = ? ORDER BY rowid', orderId);
  assert.deepEqual(attempts, [
    { purpose: 'intake', executor: 'model-api', outcome: 'result' },
    { purpose: 'execute', executor: 'model-api', outcome: 'result' },
  ]);
  assert.equal(d.model.requests.length, 5);
  for (const seen of d.model.requests) {
    // One header carries the key, and nothing else of the request does.
    assert.deepEqual(Object.entries(seen.headers).filter(([, value]) => value.includes(STORED_KEY)), [['authorization', `Bearer ${STORED_KEY}`]]);
    assert.equal(JSON.stringify(seen.body).includes(STORED_KEY), false);
    assert.equal(seen.path, '/v1/messages');
  }
  // What each call sent and what the model did on the way (the audit trail, slice 3): the instructions and the first
  // message as the model service got them, never the key, and each turn's messages, tool calls and the size of each result.
  const shown = await runCli(d.sb, d.project, ['report', orderId, '--calls', '--json']);
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  const calls = shown.json<OrderCallsView>();
  const [asked, , , worked] = d.model.requests;
  assert.deepEqual(calls.runs.map((c) => [c.purpose, c.run, c.text]), [
    ['intake', 1, masked(sentText(asked?.system ?? '', asked?.brief ?? ''))],
    ['execute', 1, masked(sentText(worked?.system ?? '', worked?.brief ?? ''))],
  ]);
  assert.equal(JSON.stringify(calls).includes(STORED_KEY), false);
  const steps = (way: OrderCallsView['runs'][number]['way']): string[] => (way ?? []).map((w) => (w.kind === 'tool_call' ? `call ${w.name} ${w.input}` : w.kind === 'tool_result' ? `result ${w.bytes}${w.failed ? ' failed' : ''}` : 'message'));
  assert.deepEqual(steps(calls.runs[0]?.way ?? null), ['call list_files {"path":"."}', `result ${Buffer.byteLength('.vigivela/\nnew.txt\nold.txt')}`, 'call read_file {"path":"old.txt"}', `result ${Buffer.byteLength(OLD)}`, 'message']);
  assert.deepEqual(steps(calls.runs[1]?.way ?? null).map((w) => w.replace(/^result \d+$/, 'result')), ['call compare_files {"first":"old.txt","second":"new.txt","output":"out/changes.diff"}', 'result', 'message']);

  // What each request used, as it came back: one record a request, input with what the cache held.
  const source = `model-api:api_key:${CREDENTIAL}@${d.model.host}`;
  assert.deepEqual(r?.usage.sources, [source]);
  assert.deepEqual(
    queryDb(d.sb, 'SELECT call_id, phase, source, input_tokens, output_tokens, total_tokens FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId),
    [
      { call_id: 'model-api:intake:r1:1:1', phase: 'intake', source, input_tokens: 300, output_tokens: 30, total_tokens: 330 },
      { call_id: 'model-api:intake:r1:1:2', phase: 'intake', source, input_tokens: 340, output_tokens: 25, total_tokens: 365 },
      { call_id: 'model-api:intake:r1:1:3', phase: 'intake', source, input_tokens: 390, output_tokens: 120, total_tokens: 510 },
      { call_id: 'model-api:execute:r1:1:1', phase: 'execution', source, input_tokens: 400, output_tokens: 35, total_tokens: 435 },
      { call_id: 'model-api:execute:r1:1:2', phase: 'execution', source, input_tokens: 430, output_tokens: 15, total_tokens: 445 },
    ],
  );
  assert.deepEqual([r?.usage.calls, r?.usage.unmeasuredCalls, r?.usage.totalTokens], [5, 0, 330 + 365 + 510 + 435 + 445]);

  // What the model was asked: the chosen model, thinking it paces itself, the answer in a shape, the tools of the step
  // and, at this address, nothing only the provider's own address knows.
  const [intake, , , work] = d.model.requests;
  for (const [i, seen] of d.model.requests.entries()) {
    assert.equal(seen.body.model, 'claude-opus-5-5');
    assert.equal(seen.body.stream, true);
    assert.deepEqual(seen.body.thinking, { type: 'adaptive' });
    assert.deepEqual(seen.body.cache_control, { type: 'ephemeral' });
    // The draft took three requests and the work two. The work begins at medium effort; every other call has the one it always had.
    assert.equal((seen.body.output_config as { effort?: unknown }).effort, i < 3 ? 'high' : 'medium');
    assert.equal((seen.body.output_config as { format?: { type?: unknown } }).format?.type, 'json_schema');
    assert.equal('fallbacks' in seen.body || 'betas' in seen.body || 'tool_choice' in seen.body, false);
    assert.equal(seen.headers['anthropic-beta'], undefined);
    assert.equal(JSON.stringify(seen.body.tools).includes('eager_input_streaming'), false);
  }
  assert.deepEqual((intake?.body.tools as { name: string }[]).map((t) => t.name), ['list_files', 'read_file']);
  assert.deepEqual((work?.body.tools as { name: string }[]).map((t) => t.name), ['list_files', 'read_file', 'write_file', 'compare_files']);
  // What the model was told of the project and of the order.
  assert.match(intake?.brief ?? '', /Compare old\.txt with new\.txt/);
  // What init made is the project's too: its configuration directory, without the secrets in it.
  assert.deepEqual(told(d.model.requests[1] as Seen), [{ content: '.vigivela/\nnew.txt\nold.txt', isError: false }]);
  assert.deepEqual(told(d.model.requests[2] as Seen), [{ content: OLD, isError: false }]);
  assert.match(work?.brief ?? '', /out\/changes\.diff: The difference, as the comparison tool gives it\./);
  assert.match(work?.brief ?? '', /\[B\] it shows the added line \(the service checks that out\/changes\.diff contains "\+delta"\)/);
  // A coding agent was not involved: none is to be found.
  const view = await config(d);
  assert.deepEqual(view.connections.map((c) => [c.executor, c.status]), [
    ['claude-code', 'not_installed'],
    ['model-api', 'ready'],
    ['codex-cli', 'unavailable'],
  ]);
  assert.equal(view.containment.mode === 'off', false, 'the comparison ran behind a wall');
});

async function config(d: Pick<ModelDrill, 'sb' | 'project'>): Promise<ConfigView> {
  const result = await runCli(d.sb, d.project, ['config', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<ConfigView>();
}

// Submit, wait for the proposal and approve it.
async function approved(d: ModelDrill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// A proposal for one file under out/.
const proposalFor = (path: string, extra: Record<string, unknown> = {}): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${path}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path, description: 'The file asked for.' }],
      criteria: [{ id: 'A', expected: `${path} exists`, check: 'file_exists', path }],
      stopConditions: [],
      ...extra,
    },
  },
});
const done: Turn = { answer: { outcome: 'done', summary: 'Done.' } };
const write = (path: string, content = 'written\n'): Turn => ({ calls: [{ name: 'write_file', input: { path, content } }] });

// A `diff` that writes down its arguments and its variables before it compares.
async function recordingDiff(sb: Sandbox): Promise<void> {
  const real = Bun.which('diff', { PATH: sb.env.PATH ?? '' });
  assert.ok(real, 'this machine has a comparison tool');
  const dir = join(sb.base, 'recording-diff');
  await mkdir(dir);
  await writeFile(join(dir, 'diff'), `#!/bin/sh\n{ printf 'args: %s\\n' "$*"; env; } >> "${sb.base}/diff-seen.txt"\nexec "${real}" "$@"\n`);
  await chmod(join(dir, 'diff'), 0o755);
  sb.env.PATH = `${dir}:${sb.env.PATH ?? ''}`;
}

test('the key is a reference everywhere but in one request header, and a key, an address or extra headers among the service\'s variables are not used', async () => {
  const fromEnv = {
    ANTHROPIC_API_KEY: 'sk-made-up-from-the-environment',
    ANTHROPIC_AUTH_TOKEN: 'made-up-token-from-the-environment',
    ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
    ANTHROPIC_CUSTOM_HEADERS: 'Authorization: Bearer made-up-header-key\nx-made-up: from-the-environment',
    ANTHROPIC_LOG: 'debug',
  };
  const echo: Scenario = {
    match: 'Echo the key',
    // A gateway that repeats what it was sent, in the worst place: its error message. Once as the header had it, once bare.
    intake: (seen) => {
      const sent = seen.headers.authorization ?? '';
      return { fail: { status: 401, type: 'authentication_error', message: `the key ${sent} (${sent.replace(/^Bearer /, '')}) is not known` } };
    },
  };
  // Without a wall, a process gets every variable of the service: the weakest case.
  const d = await setupModel(scripted([COMPARE, echo]), { 'old.txt': OLD, 'new.txt': NEW }, { wall: 'off', env: fromEnv, prepare: recordingDiff });

  const orderId = await approved(d, 'Compare old.txt with new.txt');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(d.model.requests.length, 5, 'every request went to the address the service was given');
  for (const seen of d.model.requests) {
    assert.equal(seen.headers.authorization, `Bearer ${STORED_KEY}`);
    assert.equal(seen.headers['x-api-key'], undefined);
    assert.equal(seen.headers['x-made-up'], undefined, 'no header of the environment is sent along');
    for (const value of Object.values(fromEnv)) assert.equal(JSON.stringify([seen.headers, seen.body]).includes(value.split('\n')[0] ?? value), false);
  }
  // The store is asked by the reference's name each time the key is needed, and nothing is kept in between:
  // twice when it was chosen (may it be chosen; is it ready), once for intake and once for the work.
  assert.deepEqual(d.store.lookups(), Array(4).fill(['lookup', 'service', 'vigivela', 'account', 'test-key']));

  // The process the call started: the comparison, with the paths and no key.
  const seenByDiff = readFileSync(join(d.sb.base, 'diff-seen.txt'), 'utf8');
  assert.match(seenByDiff, /^args: -u -L old\.txt -L new\.txt -- old\.txt new\.txt$/m);
  assert.equal(seenByDiff.includes(STORED_KEY), false);

  // A failure whose words hold the key: the words are kept, the key is not.
  const refused = await submit(d, 'Echo the key');
  const waited = await until(d, refused, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.match(waited.waiting?.detail ?? '', /The model service refused the key at secret-service:test-key: 401 the key Bearer <key> \(<key>\) is not known/);

  // Nowhere else: not in a file the service or a process wrote, not in what the service or the CLI printed.
  assert.deepEqual(filesHolding(d.sb, STORED_KEY), []);
  assert.equal((d.service.log() + d.service.out()).includes(STORED_KEY), false);
  // The provider's client was told to log every request (ANTHROPIC_LOG): it logs none.
  assert.doesNotMatch(d.service.out(), /sending request|x-stainless/);
  assert.equal(d.service.out().trim().split('\n').length, 1, 'the service printed its ready line and nothing else');
  for (const args of [['status', orderId, '--json'], ['report', orderId, '--json'], ['status', refused, '--json'], ['config', '--json'], ['config'], ['report', orderId]]) {
    const printed = await runCli(d.sb, d.project, args);
    assert.equal(printed.code, 0, printed.stderr);
    assert.equal((printed.stdout + printed.stderr).includes(STORED_KEY), false, args.join(' '));
  }
  // The reference is what is kept and shown.
  assert.equal((await config(d)).executor?.credential, CREDENTIAL);
  assert.match(JSON.stringify(queryDb(d.sb, 'SELECT settings FROM project_executor_choices')), /secret-service:test-key/);
});

test('the owner names where the key is kept and agrees to who pays; a reference that cannot be read cannot be chosen', async () => {
  const d = await setupModel(scripted([{ match: 'a file', intake: [proposalFor('out/a.txt')], execute: [write('out/a.txt'), done] }]), {}, { choose: false });
  const before = await config(d);
  assert.equal(before.executor, null);
  // Both executors are listed. The model API is not ready until a project names its key.
  assert.deepEqual(before.connections.map((c) => [c.executor, c.status]), [
    ['claude-code', 'not_installed'],
    ['model-api', 'login_required'],
    ['codex-cli', 'unavailable'],
  ]);
  const listed = before.connections[1];
  assert.match(
    listed?.detail ?? '',
    /vigivela config executor model-api --credential <store>:<name>\. Stores the service can read on this machine: file, machine, env, command, secret-service(, keychain)?\. A key in the project's key file \(\.vigivela\/secrets\/keys\.env\) is file:<NAME>\.$/,
  );
  assert.deepEqual([listed?.program, listed?.billingSource], [null, null]);
  assert.match(listed?.version ?? '', /^sdk \d+\.\d+\.\d+$/);

  const failed = async (extra: string[], credential: string | null, code: number, error: string, message: RegExp): Promise<ErrorRecord['error']> => {
    const result = credential === null ? await runCli(d.sb, d.project, ['config', 'executor', 'model-api', ...extra, '--json']) : await chooseModel(d, extra, credential);
    assert.equal(result.code, code, result.stdout + result.stderr);
    const record = result.json<ErrorRecord>().error;
    assert.equal(record.code, error);
    assert.match(record.message, message);
    assert.equal((await config(d)).executor, null, 'nothing was chosen');
    return record;
  };
  await failed(['--billing', d.billing], null, 2, 'invalid_request', /Say where the key of the model API is kept: --credential <store>:<name>\. The stores the service can read: file, machine, env, command, secret-service, keychain\. A key in the project's key file \(\.vigivela\/secrets\/keys\.env\) is file:<NAME>\.$/);
  // Who pays must be said, and must be the key at the reference, sent where the service sends it.
  const silent = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', CREDENTIAL, '--json']);
  assert.equal(silent.code, 2, silent.stdout);
  assert.match(silent.json<ErrorRecord>().error.message, new RegExp(`Say who pays: the model API is paid for by api_key:secret-service:test-key@${d.model.host.replace(/\./g, '\\.')}\\. Choose it with that billing source to agree\\.`));
  assert.equal(silent.json<ErrorRecord>().error.details?.billingSource, d.billing);
  await failed(['--billing', 'api_key:secret-service:test-key'], CREDENTIAL, 1, 'executor_unavailable', /is paid for by api_key:secret-service:test-key@127\.0\.0\.1:\d+, not api_key:secret-service:test-key: it is not the billing source you agreed to/);
  await failed(['--billing', 'subscription:max'], CREDENTIAL, 1, 'executor_unavailable', /not subscription:max/);
  // A reference nothing can be read from, a store the service does not read, something that is no reference.
  await failed([], 'secret-service:absent', 1, 'executor_unavailable', /^The model API cannot be chosen: The key at secret-service:absent cannot be read: the Secret Service of this desktop session gave no entry for it\./);
  if (d.security === null) {
    await failed([], 'keychain:test-key', 1, 'executor_unavailable', /The key at keychain:test-key cannot be read: the macOS Keychain is not on this machine/);
  } else {
    await failed([], 'keychain:test-key', 1, 'executor_unavailable', /The key at keychain:test-key cannot be read: the macOS Keychain gave no entry for it/);
    assert.deepEqual(d.security.calls(), [['find-generic-password', '-s', 'vigivela', '-a', 'test-key', '-w']], 'the stand-in answered');
  }
  await failed([], 'vault:test-key', 1, 'executor_unavailable', /names the store "vault", which the service cannot read/);
  await failed([], 'sk-made-up-pasted-key', 1, 'executor_unavailable', /is not a credential reference/);
  await failed([], 'secret-service:a b', 2, 'invalid_request', /"credential" must be a credential reference/);
  // Claude Code brings its own login.
  const mixed = await runCli(d.sb, d.project, ['config', 'executor', 'claude-code', '--credential', CREDENTIAL, '--billing', 'subscription:max', '--json']);
  assert.equal(mixed.code, 2, mixed.stdout);
  assert.match(mixed.json<ErrorRecord>().error.message, /--credential belongs to the model API/);
  assert.equal(d.model.requests.length, 0, 'choosing calls no model');

  const chosen = await chooseModel(d, ['--max-attempts', '2', '--max-tokens', '50000', '--call-timeout', '600']);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  const view = chosen.json<ConfigView>();
  assert.deepEqual(view.executor && { ...view.executor, chosenAt: '', chosenBy: '' }, {
    executor: 'model-api',
    model: 'claude-opus-5-5',
    planningModel: null,
    lighterWork: false,
    strongerWork: false,
    attemptsNamed: true,
    billingSource: d.billing,
    credential: CREDENTIAL,
    budget: { maxTokens: 50000, maxAttempts: 2 },
    callTimeoutSeconds: 600,
    permissions: { intake: ['list_files', 'read_file'], execute: ['list_files', 'read_file', 'write_file', 'compare_files', 'run_check'] },
    writes: 'mediated',
    chosenAt: '',
    chosenBy: '',
  });
  assert.deepEqual(view.connections[1], { executor: 'model-api', status: 'ready', program: null, version: listed?.version ?? '', billingSource: d.billing, detail: null });
  assert.deepEqual(view.notes, []);
  // In words.
  const words = (await runCli(d.sb, d.project, ['config'])).stdout;
  assert.match(words, /Key kept at: secret-service:test-key/);
  assert.match(words, /Model: claude-opus-5-5/);
  assert.match(words, /Tools at work: list_files, read_file, write_file, compare_files, run_check \(each carried out by the service, which decides every write as it is asked for\)/);

  // The model the owner names is the one asked for.
  const other = await chooseModel(d, ['--model', 'claude-sonnet-5-5']);
  assert.equal(other.code, 0, other.stdout + other.stderr);
  const orderId = await approved(d, 'Write a file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual([...new Set(d.model.requests.map((seen) => seen.body.model))], ['claude-sonnet-5-5']);
  assert.deepEqual(queryDb<{ executor_version: string }>(d.sb, 'SELECT DISTINCT executor_version FROM attempts WHERE order_id = ?', orderId).map((a) => a.executor_version.replace(/\d+\.\d+\.\d+/, 'N')), ['claude-sonnet-5-5 (sdk N)']);
});

test('when the address the service calls is not the one agreed to, or the key can no longer be read, no request is made and the order waits', async () => {
  const d = await setupModel(scripted([{ match: 'a file', intake: [proposalFor('out/a.txt')], execute: [write('out/a.txt'), done] }]));
  const first = await approved(d, 'Write a file');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  const made = d.model.requests.length;

  // The entry is taken out of the store: the next call cannot read it.
  await d.store.set('test-key', null);
  const noKey = await submit(d, 'Write a file once more');
  const waited = await until(d, noKey, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_login');
  assert.match(waited.waiting?.detail ?? '', /The key at secret-service:test-key cannot be read: the Secret Service of this desktop session gave no entry for it\. To put it there: secret-tool store/);
  assert.equal(waited.nextAction.actor, 'person');
  const shown = await config(d);
  assert.equal(shown.connections[1]?.status, 'login_required');
  assert.match(shown.notes.join(' '), /The model API cannot be used now, so orders wait: The key at secret-service:test-key cannot be read/);
  await d.store.set('test-key', STORED_KEY);
  await decideOk(d, 'retry', noKey, waited.stateVersion);
  await until(d, noKey, 'the proposal once the key is back', pendingKind('approve_revision'));
  const before = d.model.requests.length;
  assert.equal(before, made + 1);

  // The service is started again with another address to call.
  const elsewhere = startFakeModel();
  elsewhere.answerWith(() => done);
  try {
    await d.service.stop();
    d.sb.env.VIGIVELA_MODEL_API_URL = elsewhere.url;
    d.service = await startService(d.sb);
    const moved = await submit(d, 'Write a file a third time');
    const held = await until(d, moved, 'the wait', inState('waiting_for_executor'));
    assert.equal(held.waiting?.cause, 'executor_billing');
    assert.match(
      held.waiting?.detail ?? '',
      new RegExp(`would now be paid for by api_key:secret-service:test-key@${elsewhere.host.replace(/\./g, '\\.')}; this project's executor was chosen with api_key:secret-service:test-key@${d.model.host.replace(/\./g, '\\.')}\\. No request was made\\.`),
    );
    assert.equal(held.nextAction.actor, 'person');
    assert.match((await config(d)).notes.join(' '), /would now be paid for by .* Orders wait until that is back, or until you choose the executor again with the new one\./);
    assert.equal(elsewhere.requests.length, 0);
    assert.equal(d.model.requests.length, before);
    assert.deepEqual(elsewhere.requests, []);
    // Agreeing to the new one lets the order go on, there.
    const agreed = await chooseModel({ ...d, billing: `api_key:${CREDENTIAL}@${elsewhere.host}` });
    assert.equal(agreed.code, 0, agreed.stdout + agreed.stderr);
    elsewhere.answerWith(() => proposalFor('out/c.txt'));
    await decideOk(d, 'retry', moved, held.stateVersion);
    await until(d, moved, 'the proposal', pendingKind('approve_revision'));
    assert.equal(elsewhere.requests.length, 1);
    assert.equal(d.model.requests.length, before);
  } finally {
    await d.service.stop();
    await elsewhere.stop();
  }
  // An address that is no address: said when the model API is looked at, and no call is made.
  d.sb.env.VIGIVELA_MODEL_API_URL = 'https://user:made-up-secret@gateway.example';
  d.service = await startService(d.sb);
  const bad = await config(d);
  assert.equal(bad.connections[1]?.status, 'unavailable');
  assert.match(bad.connections[1]?.detail ?? '', /VIGIVELA_MODEL_API_URL must be a plain http or https address/);
  assert.equal(JSON.stringify(bad).includes('made-up-secret'), false);
});

const usageRows = (d: ModelDrill, orderId: string): { call_id: string; phase: string; source: string; input_tokens: number | null; output_tokens: number | null; total_tokens: number | null }[] =>
  queryDb(d.sb, 'SELECT call_id, phase, source, input_tokens, output_tokens, total_tokens FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);

test('every action of the model goes through the service: a write outside the deliverables and a read outside the project are refused at once, and the model is told why', async () => {
  const work: Turn[] = [
    {
      calls: [
        { name: 'read_file', input: { path: '../outside.txt' } },
        { name: 'read_file', input: { path: 'leak' } },
        { name: 'read_file', input: { path: '/etc/hostname' } },
        { name: 'read_file', input: { path: 'binary.bin' } },
        { name: 'read_file', input: { path: 'big.txt' } },
        { name: 'list_files', input: { path: '..' } },
        { name: 'list_files', input: { path: 'docs' } },
        { name: 'read_file', input: { path: 'docs/guide.md' } },
      ],
    },
    {
      calls: [
        { name: 'write_file', input: { path: 'notes/elsewhere.txt', content: 'not asked for\n' } },
        { name: 'write_file', input: { path: '../escape.txt', content: 'outside\n' } },
        { name: 'write_file', input: { path: 'out/a.txt', content: 'asked for\n' } },
        { name: 'compare_files', input: { first: 'docs/guide.md', second: 'docs/guide.md', output: 'elsewhere.diff' } },
        { name: 'compare_files', input: { first: 'docs/guide.md', second: 'binary.bin', output: 'out/b.diff' } },
        { name: 'compare_files', input: { first: 'docs/guide.md', second: 'leak', output: 'out/c.diff' } },
      ],
    },
    {
      // What is not a call the service knows: a missing field, a field of another kind, a tool it never offered.
      calls: [
        { name: 'write_file', input: { path: 'out/half.txt' } },
        { name: 'read_file', input: { path: 7 } },
        { name: 'run_command', input: { command: 'id > out/id.txt' } },
      ],
    },
    // The service runs a check of the project on what the call has written so far, and no command of the model's.
    { calls: [{ name: 'run_check', input: { name: 'asked' } }, { name: 'run_check', input: { name: 'gone' } }, { name: 'run_check', input: { command: 'id' } }] },
    done,
  ];
  const d = await setupModel(scripted([{ match: 'a file', intake: [proposalFor('out/a.txt', { deliverables: [{ path: 'out', description: 'What is written.' }] })], execute: work }]), {
    'docs/guide.md': 'The guide.\n',
    'binary.bin': 'PK\u0000\u0001',
    'big.txt': 'x'.repeat(256 * 1024 + 1),
    '.vigivela/checks.json': checksFile([{ name: 'asked', expected: 'The file says what was asked for', run: ['cat', 'out/a.txt'] }]),
  });
  await acceptChecks(d);
  writeFileSync(join(d.sb.base, 'outside.txt'), 'kept from the model\n');
  symlinkSync(join(d.sb.base, 'outside.txt'), join(d.project, 'leak'));
  const orderId = await approved(d, 'Write a file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');

  const [, afterReads, afterWrites, afterNonsense, afterChecks] = d.model.requests.filter((seen) => seen.purpose === 'execute');
  assert.deepEqual(told(afterReads as Seen), [
    { content: '"../outside.txt" is not a path inside the project. Give it relative to the project root, without "..".', isError: true },
    { content: 'leak leads outside the project, so it is not read.', isError: true },
    { content: '"/etc/hostname" is not a path inside the project. Give it relative to the project root, without "..".', isError: true },
    { content: 'binary.bin is not a text file.', isError: true },
    { content: `big.txt has ${256 * 1024 + 1} bytes; a file of more than ${256 * 1024} bytes is not read.`, isError: true },
    { content: '".." is not a path inside the project. Give it relative to the project root, without "..".', isError: true },
    { content: 'guide.md', isError: false },
    { content: 'The guide.\n', isError: false },
  ]);
  const writes = told(afterWrites as Seen);
  assert.deepEqual(writes.map((w) => w.isError), [true, true, false, true, true, true]);
  assert.match(writes[0]?.content ?? '', /notes\/elsewhere\.txt/);
  assert.match(writes[0]?.content ?? '', /deliverable/);
  assert.match(writes[2]?.content ?? '', /^Written: out\/a\.txt \(sha256:[0-9a-f]{64}\)\.$/);
  assert.match(writes[3]?.content ?? '', /elsewhere\.diff/);
  assert.equal(writes[4]?.content, 'binary.bin is not a text file.');
  assert.equal(writes[5]?.content, 'leak leads outside the project, so it is not read.');
  assert.deepEqual(told(afterNonsense as Seen), [
    { content: '{"INVALID_JSON":"{\\"path\\":\\"out/half.txt\\"}"}', isError: true },
    { content: '{"INVALID_JSON":"{\\"path\\":7}"}', isError: true },
    { content: 'There is no tool named "run_command" at this step. The tools are: list_files, read_file, write_file, compare_files, run_check.', isError: true },
  ]);
  const checked = told(afterChecks as Seen);
  assert.deepEqual(checked.map((c) => c.isError), [false, true, true]);
  assert.match(checked[0]?.content ?? '', /^Run run_\w+\nexit status: 0\nsignal: \(none\)\ntimed out: no\nthe end of the output:\nasked for\n$/);
  assert.match(checked[1]?.content ?? '', /"gone"/);
  // No message says where the project is.
  for (const seen of d.model.requests) assert.equal(JSON.stringify(seen.body).includes(d.sb.base), false);

  // In the project: what the agreement allows, and nothing else.
  assert.equal(readFileSync(join(d.project, 'out/a.txt'), 'utf8'), 'asked for\n');
  for (const path of ['notes', 'elsewhere.diff', 'out/b.diff', 'out/c.diff', 'out/half.txt', 'out/id.txt']) assert.equal(existsSync(join(d.project, path)), false, path);
  assert.equal(existsSync(join(d.sb.base, 'escape.txt')), false);
  // Each refused write is on the record of the attempt.
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => a.path), ['out/a.txt']);
  assert.deepEqual(r?.autonomy?.refused.map((x) => [x.attempt, x.writes.map((w) => [w.path, w.reason])]), [
    [1, [['notes/elsewhere.txt', 'out_of_scope'], ['../escape.txt', 'out_of_scope'], ['elsewhere.diff', 'out_of_scope']]],
  ]);

  // Intake has no tool that writes.
  const intake = d.model.requests.find((seen) => seen.purpose === 'intake');
  assert.deepEqual((intake?.body.tools as { name: string }[]).map((t) => t.name), ['list_files', 'read_file']);
});

test('a call may compare more than once: the comparisons run one after another, each behind the wall, and each writes what the tool gave', async () => {
  const work: Turn[] = [
    {
      calls: [
        { name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: 'out/first.diff' } },
        { name: 'compare_files', input: { first: 'new.txt', second: 'old.txt', output: 'out/second.diff' } },
      ],
    },
    {
      calls: [
        { name: 'compare_files', input: { first: 'old.txt', second: 'old.txt', output: 'out/same.diff' } },
        { name: 'compare_files', input: { first: 'old.txt', second: 'missing.txt', output: 'out/missing.diff' } },
      ],
    },
    done,
  ];
  const d = await setupModel(scripted([{ match: 'Compare', intake: [proposalFor('out/first.diff', { deliverables: [{ path: 'out', description: 'The differences.' }] })], execute: work }]), { 'old.txt': OLD, 'new.txt': NEW });
  assert.equal((await config(d)).containment.mode === 'off', false, 'a wall is in force');
  const orderId = await approved(d, 'Compare the files both ways');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const diff = (a: string, b: string): string => {
    try {
      return execFileSync('diff', ['-u', '-L', a, '-L', b, '--', a, b], { cwd: d.project, encoding: 'utf8' });
    } catch (error) {
      return String((error as { stdout?: unknown }).stdout);
    }
  };
  assert.equal(readFileSync(join(d.project, 'out/first.diff'), 'utf8'), diff('old.txt', 'new.txt'));
  assert.equal(readFileSync(join(d.project, 'out/second.diff'), 'utf8'), diff('new.txt', 'old.txt'));
  assert.notEqual(diff('old.txt', 'new.txt'), diff('new.txt', 'old.txt'));
  assert.equal(readFileSync(join(d.project, 'out/same.diff'), 'utf8'), '');
  assert.equal(existsSync(join(d.project, 'out/missing.diff')), false);
  const [, afterFirst, afterSecond] = d.model.requests.filter((seen) => seen.purpose === 'execute');
  assert.match(told(afterFirst as Seen)[0]?.content ?? '', /^The two files differ\. The comparison tool's output \(\d+ lines\) was written to out\/first\.diff \(sha256:[0-9a-f]{64}\)\.$/);
  assert.equal(told(afterFirst as Seen)[1]?.isError, false);
  assert.deepEqual(told(afterSecond as Seen), [
    { content: 'The two files are the same. An empty difference was written to out/same.diff.', isError: false },
    { content: 'missing.txt does not exist.', isError: true },
  ]);
  // Three processes ran for the one call, each ended before the next began.
  assert.equal((d.service.log().match(/started executor process \d+ \(.*diff\)/g) ?? []).length, 3);
  const row = queryDb<{ process_ended_at: string | null }>(d.sb, "SELECT process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0];
  assert.ok(row?.process_ended_at);
});

test('a comparison tool that could not compare writes nothing and the model is told why; where there is no comparison tool the order waits', async () => {
  // A stand-in for the machine's tool: it prints something and fails as a tool that could not compare does.
  const broken = async (sb: Sandbox): Promise<void> => {
    const dir = join(sb.base, 'broken-diff');
    await mkdir(dir);
    await writeFile(join(dir, 'diff'), "#!/bin/sh\necho 'partial output'\necho 'diff: memory exhausted' >&2\nexit 2\n");
    await chmod(join(dir, 'diff'), 0o755);
    sb.env.PATH = `${dir}:${sb.env.PATH ?? ''}`;
  };
  const work: Turn[] = [
    { calls: [{ name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: 'out/changes.diff' } }] },
    // Told that the comparison failed, the model writes the file itself.
    write('out/changes.diff', 'by hand\n'),
    done,
  ];
  // Without a wall, so that the stand-in tool is the one the service finds and starts.
  const d = await setupModel(scripted([{ match: 'Compare', intake: [proposalFor('out/changes.diff')], execute: work }]), { 'old.txt': OLD, 'new.txt': NEW }, { wall: 'off', prepare: broken });
  const orderId = await approved(d, 'Compare the two files');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const [, afterCompare] = d.model.requests.filter((seen) => seen.purpose === 'execute');
  assert.deepEqual(told(afterCompare as Seen), [{ content: 'The comparison tool could not compare the two files: diff: memory exhausted', isError: true }]);
  // What the tool printed before it failed was not written anywhere: the one write of the order is the model's own.
  assert.equal(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'), 'by hand\n');
  assert.deepEqual(filesHolding(d.sb, 'partial output'), [join(d.sb.base, 'broken-diff', 'diff')], 'only the stand-in tool itself holds what it prints');

  // The same request where the service finds no comparison tool at all: it has the store's program and what that needs, and nothing else.
  const bare = join(d.sb.base, 'bare-path');
  await mkdir(bare);
  symlinkSync(Bun.which('cat', { PATH: d.sb.env.PATH ?? '' }) ?? assert.fail('this machine has cat'), join(bare, 'cat'));
  await d.service.stop();
  d.sb.env.PATH = `${join(d.store.dir, 'bin')}:${bare}`;
  d.service = await startService(d.sb);
  const before = d.model.requests.length;
  const second = await approved(d, 'Compare the two files again');
  const waited = await until(d, second, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_not_installed');
  assert.equal(waited.waiting?.detail, 'The comparison tool "diff" is not on the PATH of the service.');
  // Nothing was started, and the model was not asked beyond the turn that asked for the comparison.
  assert.equal(d.model.requests.length - before, 2);
  assert.doesNotMatch(d.service.log(), /started executor process/);
  assert.equal(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'), 'by hand\n');
});

test('a directory of the service that lies inside the project is neither listed for the model nor read for it, at intake or during the work', async () => {
  const look: Turn = {
    calls: [
      { name: 'list_files', input: { path: '.' } },
      { name: 'read_file', input: { path: 'service-state/vigivela.db' } },
      { name: 'list_files', input: { path: 'service-state' } },
      { name: 'read_file', input: { path: 'docs/guide.md' } },
    ],
  };
  // The state directory of the service is a directory of the project.
  const inside = async (sb: Sandbox): Promise<void> => {
    sb.stateDir = join(sb.base, 'project', 'service-state');
    sb.dbPath = join(sb.stateDir, 'vigivela.db');
    sb.env.VIGIVELA_STATE_DIR = sb.stateDir;
  };
  const d = await setupModel(scripted([{ match: 'a file', intake: [look, proposalFor('out/a.txt')], execute: [look, write('out/a.txt'), done] }]), { 'docs/guide.md': 'The guide.\n' }, { prepare: inside });
  assert.equal(existsSync(join(d.project, 'service-state', 'vigivela.db')), true, 'the database of the service is in the project');
  const orderId = await approved(d, 'Write a file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const afterLook = [d.model.requests.filter((seen) => seen.purpose === 'intake')[1], d.model.requests.filter((seen) => seen.purpose === 'execute')[1]];
  for (const seen of afterLook) {
    assert.deepEqual(told(seen as Seen), [
      { content: '.vigivela/\ndocs/', isError: false },
      { content: 'service-state/vigivela.db lies in a directory of the service, which an executor does not read.', isError: true },
      { content: 'service-state lies in a directory of the service, which an executor does not read.', isError: true },
      { content: 'The guide.\n', isError: false },
    ]);
  }
});

test('a request the model service does not answer with a message leaves the order waiting or failed by what the failure is, and what the earlier requests used is kept', async () => {
  let flaky = 0;
  let unreadable = 0;
  const call: Turn = { calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 70, output: 5 } };
  const d = await setupModel(
    scripted([
      { match: 'refused key', intake: [{ fail: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } }] },
      { match: 'no permission', intake: [{ fail: { status: 403, type: 'permission_error', message: 'this key may not use the model' } }] },
      { match: 'rate limit', intake: [call, { fail: { status: 429, type: 'rate_limit_error', message: 'slow down' } }] },
      { match: 'spend limit', intake: [{ fail: { status: 402, type: 'billing_error', message: 'the spend limit is reached' } }] },
      { match: 'overloaded', intake: [call, call, { fail: { status: 529, type: 'overloaded_error', message: 'Overloaded' } }] },
      { match: 'bad request', intake: [{ fail: { status: 400, type: 'invalid_request_error', message: 'max_tokens: too large' } }] },
      // Fails once in a way that may pass: the service asks again.
      { match: 'flaky', intake: () => ((flaky += 1) === 1 ? { fail: { status: 503, type: 'api_error', message: 'try again', retry: true } } : proposalFor('out/flaky.txt')) },
      // Tool input the provider's client cannot read at all: the turn is asked for again.
      { match: 'unreadable once', intake: () => ((unreadable += 1) === 1 ? { calls: [{ name: 'read_file', raw: 'not json' }] } : proposalFor('out/unreadable.txt')) },
      { match: 'unreadable always', intake: [{ calls: [{ name: 'read_file', raw: 'not json' }] }] },
      // Tool input that stops in the middle, which the provider's client reads as if nothing were missing: it is not acted on, and the model is told what it sent.
      { match: 'cut short', intake: [{ calls: [{ name: 'read_file', raw: '{"path": "REA' }, { name: 'list_files', raw: '{"path": ".", "depth": 2' }] }, proposalFor('out/short.txt')] },
    ]),
  );
  const waits = async (request: string, state: string, cause: string, detail: RegExp, requests: number, records: (number | null)[]): Promise<void> => {
    const before = d.model.requests.length;
    const orderId = await submit(d, request);
    const waited = await until(d, orderId, `the wait of "${request}"`, inState(state));
    assert.equal(waited.waiting?.cause, cause, request);
    assert.match(waited.waiting?.detail ?? '', detail, request);
    assert.equal(d.model.requests.length - before, requests, request);
    assert.deepEqual(usageRows(d, orderId).map((u) => u.total_tokens), records, request);
    // The response the adapter gave says the same: it carries what the requests of its call used.
    const kept = queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? ORDER BY rowid DESC LIMIT 1', orderId)[0];
    const carried = (JSON.parse(kept?.response ?? '{}') as { usage?: { totalTokens: number | null }[] }).usage ?? [];
    assert.deepEqual(carried.map((u) => u.totalTokens), records, request);
  };
  await waits('refused key', 'waiting_for_executor', 'executor_login', /^The model service refused the key at secret-service:test-key: 401 invalid x-api-key \(request_id: req_\d+, path: \/v1\/messages, type: authentication_error\)$/, 1, []);
  await waits('no permission', 'waiting_for_executor', 'executor_login', /refused the key at secret-service:test-key: 403 this key may not use the model/, 1, []);
  await waits('rate limit', 'waiting_for_executor', 'executor_quota', /takes no more requests for the key at secret-service:test-key now: 429 slow down/, 2, [75]);
  await waits('spend limit', 'waiting_for_executor', 'executor_quota', /takes no more requests for the key at secret-service:test-key now: 402 the spend limit is reached/, 1, []);
  await waits('overloaded', 'waiting_for_retry', 'temporary_failure', /The model service failed: 529 Overloaded/, 3, [75, 75]);
  await waits('bad request', 'blocked', 'executor_error', /The model service rejected the request: 400 max_tokens: too large/, 1, []);
  await waits('unreadable always', 'waiting_for_retry', 'temporary_failure', /The model service's answer could not be read, and the turn was asked for 3 times \(Unable to parse tool parameter JSON from model\./, 3, [null, null, null]);

  // What passes by itself, passes.
  const retried = await submit(d, 'flaky');
  await until(d, retried, 'the proposal', pendingKind('approve_revision'));
  assert.equal(flaky, 2);
  const reissued = await submit(d, 'unreadable once');
  const proposed = await until(d, reissued, 'the proposal', pendingKind('approve_revision'));
  assert.equal(proposed.workOrder?.deliverables[0]?.path, 'out/unreadable.txt');
  // The request whose answer could not be read was made: it is on record, with a size nobody knows.
  assert.deepEqual(usageRows(d, reissued).map((u) => [u.call_id.split(':').at(-1), u.total_tokens]), [
    ['1', null],
    ['2', 120],
  ]);
  const short = await submit(d, 'cut short');
  await until(d, short, 'the proposal', pendingKind('approve_revision'));
  const after = d.model.requests.filter((seen) => seen.brief.includes('cut short'))[1];
  assert.deepEqual(told(after as Seen), [
    { content: '{"INVALID_JSON":"{\\"path\\": \\"REA"}', isError: true },
    { content: '{"INVALID_JSON":"{\\"path\\": \\".\\", \\"depth\\": 2"}', isError: true },
  ]);
});

test('a turn the model declines or that is cut off runs none of its tools, and an answer that is not in the agreed shape is a failed call', async () => {
  const d = await setupModel(
    scripted([
      { match: 'declined at intake', intake: [{ refuse: 'cyber', usage: { input: 90, output: 4 } }] },
      { match: 'declined at work', intake: [proposalFor('out/a.txt')], execute: [{ refuse: null, calls: [{ name: 'write_file', input: { path: 'out/a.txt', content: 'half\n' } }], usage: { input: 80, output: 9 } }] },
      { match: 'cut off', intake: [proposalFor('out/b.txt')], execute: [{ calls: [{ name: 'write_file', input: { path: 'out/b.txt', content: 'half\n' } }], stop: 'max_tokens', usage: { input: 80, output: 64000 } }] },
      { match: 'half an answer', intake: [{ answer: { outcome: 'proposal' } }] },
      { match: 'plain words', intake: [{ say: 'I would rather not.' }] },
      { match: 'no words', intake: [{ blocks: [], stop: 'end_turn' }] },
      { match: 'absolute path', intake: [proposalFor('/etc/passwd')] },
      { match: 'own command', intake: [proposalFor('out/c.txt', { criteria: [{ id: 'A', expected: 'runs', check: 'run', path: 'sh -c true' }] })] },
      { match: 'wrong work', intake: [proposalFor('out/d.txt')], execute: [write('out/d.txt'), { answer: { outcome: 'proposal' } }] },
    ]),
  );
  const blockedWith = async (request: string, reason: RegExp, work = false): Promise<string> => {
    const orderId = work ? await approved(d, request) : await submit(d, request);
    const blocked = await until(d, orderId, `the block of "${request}"`, inState('blocked'));
    assert.equal(blocked.waiting?.cause, 'executor_error', request);
    assert.match(blocked.waiting?.detail ?? '', reason, request);
    if (!work) assert.equal(blocked.workOrder?.goal ?? null, null, 'nothing was taken as a proposal');
    return orderId;
  };
  const declined = await blockedWith('declined at intake', /The model declined the request \(cyber\)\. Nothing it asked for in that turn was done\./);
  assert.deepEqual(usageRows(d, declined).map((u) => u.total_tokens), [94], 'what the declined request used is recorded');
  const atWork = await blockedWith('declined at work', /The model declined the request\. Nothing it asked for in that turn was done\./, true);
  assert.equal(existsSync(join(d.project, 'out/a.txt')), false, 'the write of the declined turn was not made');
  assert.deepEqual(usageRows(d, atWork).map((u) => u.total_tokens), [120, 89]);
  await blockedWith('cut off', /The model's turn was cut off at the output ceiling of 64000 tokens\. Nothing it asked for in that turn was done\./, true);
  assert.equal(existsSync(join(d.project, 'out/b.txt')), false, 'the write of the cut-off turn was not made');
  await blockedWith('half an answer', /The model's answer is not in the agreed shape: the outcome is "proposal" but "proposal" is missing/);
  await blockedWith('plain words', /The model finished without the answer it was asked for: I would rather not\./);
  await blockedWith('no words', /The model finished without the answer it was asked for\.$/);
  await blockedWith('absolute path', /proposal\.criteria\[0\]\.check\.path must be a project-relative file path/);
  await blockedWith('own command', /unknown check "run"/);
  // During the work: what was written before such an answer stays, as with any mediated write; no candidate is reviewed.
  const wrong = await blockedWith('wrong work', /the outcome "proposal" is not one of done, question, stop, change/, true);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM reviews WHERE order_id = ?', wrong)[0]?.n, 0);
});

test('a call ends at what is left of the token budget, at its cap on requests, at its time limit and when the service stops it; what its requests used is kept', async () => {
  const looking: Turn = { calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 900, output: 100 } };
  const d = await setupModel(
    scripted([
      { match: 'over budget', intake: [proposalFor('out/a.txt')], execute: () => looking },
      { match: 'never ends', intake: [proposalFor('out/b.txt')], execute: () => ({ calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 10, output: 1 } }) },
      { match: 'hangs at intake', intake: [{ hang: true }] },
      { match: 'hangs at work', intake: [proposalFor('out/c.txt')], execute: [looking, { hang: true }] },
    ]),
    {},
    { settings: ['--max-tokens', '2500'] },
  );
  const executeRequests = (match: string): number => d.model.requests.filter((seen) => seen.purpose === 'execute' && seen.brief.includes(match)).length;

  // The budget: 2500 for the order, of which intake used 120. The third request of 1000 passes what is left; no fourth is made.
  const budget = await approved(d, 'over budget');
  const spent = await until(d, budget, 'the block', inState('blocked'));
  assert.match(spent.waiting?.detail ?? '', /The requests of this call have used 3000 token\(s\), and 2380 were left of the order's token budget when it started: the call was ended before another request\./);
  assert.equal(executeRequests('over budget'), 3);
  assert.deepEqual(usageRows(d, budget).map((u) => u.total_tokens), [120, 1000, 1000, 1000]);

  // The cap on requests.
  assert.equal((await chooseModel(d)).code, 0);
  const endless = await approved(d, 'never ends');
  const capped = await until(d, endless, 'the block', inState('blocked'));
  assert.match(capped.waiting?.detail ?? '', /The model did not give its answer within 50 requests; the call was ended\./);
  assert.equal(executeRequests('never ends'), 50);
  assert.equal(usageRows(d, endless).length, 51);

  // The time limit: the request under way is ended.
  assert.equal((await chooseModel(d, ['--call-timeout', '2'])).code, 0);
  const slow = await submit(d, 'hangs at intake');
  const late = await until(d, slow, 'the block', inState('blocked'));
  assert.match(late.waiting?.detail ?? '', /The model did not give its answer within 2 second\(s\); the request under way was ended\./);
  await waitFor('the request to be dropped', async () => (d.model.dropped() === 1 ? true : undefined));
  // The request under way was made: it is on record, of unknown size, with the end "timed_out" and the time it lasted.
  assert.deepEqual(endsOf(d, slow).map((u) => [u.call_id, u.total_tokens, u.models, u.turns, u.end_kind]), [['model-api:intake:r1:1:1', null, null, null, 'timed_out']]);
  assert.ok((endsOf(d, slow)[0]?.duration_ms ?? 0) >= 1500, 'it lasted the time limit');

  // A person's stop: the request under way is ended, and what the earlier request used is kept.
  assert.equal((await chooseModel(d)).code, 0);
  const stopped = await approved(d, 'hangs at work');
  await waitFor('the second request of the work', async () => (executeRequests('hangs at work') === 2 ? true : undefined));
  const running = await status(d, stopped);
  assert.equal(running.state, 'running');
  await decideOk(d, 'cancel', stopped, running.stateVersion, 'No longer wanted.');
  const closed = await until(d, stopped, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  await waitFor('the request to be dropped', async () => (d.model.dropped() === 2 ? true : undefined));
  // The request under way was made too: it is on record as stopped.
  assert.deepEqual(usageRows(d, stopped).map((u) => u.total_tokens), [120, 1000, null]);
  assert.deepEqual(endsOf(d, stopped).map((u) => u.end_kind), ['success', 'success', 'stopped']);
});

test('a wait between two tries of a request ends with the order\'s cancellation and with the service, and nothing is asked after it', async () => {
  const busy: Turn = { fail: { status: 429, type: 'rate_limit_error', message: 'slow down', retry: true, headers: { 'retry-after': '55' } } };
  let stopped = false;
  const d = await setupModel(
    scripted([
      { match: 'cancelled while it waits', intake: [busy] },
      { match: 'stopped while it waits', intake: () => (stopped ? proposalFor('out/stopped.txt') : busy) },
    ]),
  );
  const asked = (match: string): number => d.model.requests.filter((r) => r.brief.includes(match)).length;

  const cancelled = await submit(d, 'cancelled while it waits');
  await waitFor('the refused request', async () => (asked('cancelled while it waits') === 1 ? true : undefined));
  const began = performance.now();
  await decideOk(d, 'cancel', cancelled, (await status(d, cancelled)).stateVersion, 'No longer wanted.');
  assert.equal((await until(d, cancelled, 'closure', inState('closed'))).outcome, 'cancelled');
  // The call itself has ended too, and not only the order: its attempt has its end, long before the 55 seconds the provider named.
  await waitFor('the end of the call', async () => (queryDb<{ ended_at: string | null }>(d.sb, 'SELECT ended_at FROM attempts WHERE order_id = ?', cancelled)[0]?.ended_at ? true : undefined));
  assert.ok(performance.now() - began < 40_000);
  assert.deepEqual([asked('cancelled while it waits'), usageRows(d, cancelled)], [1, []]);

  // The service stops: it does not wait the time out, and the order goes on at the next start.
  const cut = await submit(d, 'stopped while it waits');
  await waitFor('the refused request', async () => (asked('stopped while it waits') === 1 ? true : undefined));
  const stopping = performance.now();
  await d.service.stop();
  assert.ok(performance.now() - stopping < 40_000);
  assert.equal(asked('stopped while it waits'), 1);
  stopped = true;
  d.service = await startService(d.sb);
  await until(d, cut, 'the proposal', pendingKind('approve_revision'));
  assert.equal(asked('stopped while it waits'), 2);
  // The call the stop cut short has the one entry every cut call has: the service does not know whether a request was under way in it.
  assert.deepEqual(endsOf(d, cut).map((u) => u.end_kind), ['cut_short', 'success']);
});

const endsOf = (d: ModelDrill, orderId: string): { call_id: string; total_tokens: number | null; models: string | null; turns: number | null; duration_ms: number | null; end_kind: string | null }[] =>
  queryDb(d.sb, 'SELECT call_id, total_tokens, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);

test('the usage record keeps the model of each request: one model, a fallback that took the request over, and an answer that could not be read; no entry has turns, each has a duration', async () => {
  const text = (value: unknown): Record<string, unknown> => ({ type: 'text', text: JSON.stringify(value) });
  const proposal = (path: string): unknown => (proposalFor(path) as { answer: unknown }).answer;
  const attempt = (type: string, model: string | null, input: number, output: number): Record<string, unknown> => ({ type, input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, ...(model === null ? {} : { model }) });
  const d = await setupModel(
    scripted([
      { match: 'one model', intake: [{ ...proposalFor('out/a.txt'), usage: { input: 50, cacheRead: 7, cacheWrite: 3, output: 11 } }] },
      {
        match: 'a fallback',
        intake: [{ blocks: [text(proposal('out/b.txt'))], stop: 'end_turn', model: 'claude-test-fallback', iterations: [attempt('message', 'claude-test-first', 40, 5), attempt('fallback_message', 'claude-test-fallback', 50, 70)] }],
      },
      { match: 'an attempt with no name', intake: [{ blocks: [text(proposal('out/c.txt'))], stop: 'end_turn', model: 'claude-test-fallback', iterations: [attempt('compaction', null, 9, 2), attempt('fallback_message', 'claude-test-fallback', 50, 70)] }] },
      { match: 'unreadable', intake: [{ calls: [{ name: 'read_file', raw: 'not json' }] }] },
    ]),
  );
  const one = await submit(d, 'one model');
  await until(d, one, 'the proposal', pendingKind('approve_revision'));
  const [first] = endsOf(d, one);
  assert.deepEqual(JSON.parse(first?.models ?? 'null'), [{ model: d.model.requests.find((r) => r.brief.includes('one model'))?.body.model, freshInputTokens: 50, outputTokens: 11, cacheReadTokens: 7, cacheWriteTokens: 3 }]);
  assert.deepEqual([first?.turns, first?.end_kind, typeof first?.duration_ms], [null, 'success', 'number']);

  const fell = await submit(d, 'a fallback');
  await until(d, fell, 'the proposal', pendingKind('approve_revision'));
  const [second] = endsOf(d, fell);
  assert.deepEqual(
    (JSON.parse(second?.models ?? 'null') as { model: string; freshInputTokens: number; outputTokens: number }[]).map((m) => [m.model, m.freshInputTokens, m.outputTokens]),
    [['claude-test-first', 40, 5], ['claude-test-fallback', 50, 70]],
  );
  assert.deepEqual([second?.turns, second?.end_kind, typeof second?.duration_ms], [null, 'success', 'number']);

  // An attempt with no name, where a fallback took over: the models are not guessed.
  const unnamed = await submit(d, 'an attempt with no name');
  await until(d, unnamed, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual([endsOf(d, unnamed)[0]?.models, endsOf(d, unnamed)[0]?.end_kind], [null, 'success']);

  // The request whose answer could not be read: reported and returned, with no_result, no models and a duration.
  const lost = await submit(d, 'unreadable');
  await until(d, lost, 'the wait', inState('waiting_for_retry'));
  const rows = endsOf(d, lost);
  assert.equal(rows.length, 3);
  assert.ok(rows.every((u) => u.end_kind === 'no_result' && u.models === null && u.turns === null && u.total_tokens === null && typeof u.duration_ms === 'number'));
});

test('an answer the adapter converts but the service\'s own parser refuses blocks the order, keeps what the call used, and keeps the answer with the parser\'s reason', async () => {
  const d = await setupModel(
    scripted([{ match: 'names a check badly', intake: [{ ...proposalFor('out/x.txt', { criteria: [{ id: 'A', expected: 'it runs', check: 'command', name: 'check:x' }] }), usage: { input: 70, output: 30 } }] }]),
  );
  const orderId = await submit(d, 'names a check badly');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'executor_error');
  assert.match(blocked.waiting?.detail ?? '', /must be the name of a registered check/);
  assert.deepEqual(usageRows(d, orderId).map((u) => u.total_tokens), [100], 'the call\'s usage is recorded');
  const row = queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? ORDER BY rowid DESC LIMIT 1', orderId)[0];
  const response = JSON.parse(row?.response ?? '{}') as { kind: string; rejectedAnswers?: { reason: string; answer: string }[] };
  assert.equal(response.kind, 'error');
  assert.equal(response.rejectedAnswers?.length, 1);
  assert.match(response.rejectedAnswers?.[0]?.reason ?? '', /must be the name of a registered check/);
  assert.ok(response.rejectedAnswers?.[0]?.answer.includes('check:x'));
});
