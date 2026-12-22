// Drill "The try-out" (setting up a machine, slice 4). The service tries an executor out: one short message to it,
// outside any order, the way a work call would run on this machine now, on the payer the owner agreed to, in an empty
// directory of its own. A try-out that answers can be saved as the machine's default; one that fails changes nothing.
//
// The programs and the model service are stand-ins (test/helpers/fake-claude.ts, test/helpers/model.ts); every key
// is made up; nothing here uses the network, a login or a real model.
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ErrorRecord, MachineSettingsView, TryoutResult, WallLookResult } from '../../src/core/contracts.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { readRuns } from '../../src/store/calls.ts';
import { BILLING, SUBSCRIPTION, useFakeClaude, standInPaths, type FakeClaude, type FakeScript, type Seen } from '../helpers/claude.ts';
import { cleanup, isAlive, makeSandbox, queryDb, startService, waitFor, type Sandbox, type ServiceHandle } from '../helpers/harness.ts';
import { filesHolding, setupModel, type ModelDrill } from '../helpers/model.ts';
import { serviceRpc } from '../helpers/orders.ts';
import { MAC, wallEnv } from '../helpers/wall.ts';

const leftovers: number[] = [];
afterEach(async () => {
  // A failing test must not leave a process behind.
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

// --- What the drills have in common -------------------------------------------------------------------

const PROMPT = 'Reply with the single word: ready';
const READY: FakeScript['scenarios'] = [{ match: 'single word', tryout: [{ text: 'ready' }] }];
// The program tells what it saw as its answer: a walled process can write nowhere a drill reads.
const SEEN: FakeScript['scenarios'] = [{ match: 'single word', tryout: [{ text: '{{seen}}' }] }];

interface Machine {
  sb: Sandbox;
  service: ServiceHandle;
  fake: FakeClaude;
}

// A machine with a service that finds the stand-in program: no project, since a try-out belongs to none.
async function machine(script: FakeScript, options: { wall?: 'off' | 'srt'; env?: Record<string, string> } = {}): Promise<Machine> {
  const sb = await makeSandbox();
  if (options.wall === 'srt') Object.assign(sb.env, wallEnv('srt', standInPaths(sb)));
  else sb.env.VIGIVELA_WALL = 'off';
  Object.assign(sb.env, options.env ?? {});
  const fake = await useFakeClaude(sb, script);
  const service = await startService(sb);
  return { sb, service, fake };
}

type Rpc<T> = { status: number; body: T & ErrorRecord };
const CLAUDE = { executor: 'claude-code', billing: BILLING };
const tryout = (sb: Sandbox, defaultExecutor: Record<string, unknown>, save = false, sender?: { token?: string | null; via?: string | null }): Promise<Rpc<TryoutResult>> =>
  serviceRpc<TryoutResult & ErrorRecord>(sb, 'tryout.run', { requester: 'ann', defaultExecutor, saveAsDefault: save }, sender);
const change = (sb: Sandbox, params: Record<string, unknown>): Promise<Rpc<MachineSettingsView>> => serviceRpc<MachineSettingsView & ErrorRecord>(sb, 'machine.change', { requester: 'ann', ...params });
const show = async (sb: Sandbox): Promise<MachineSettingsView> => (await serviceRpc<MachineSettingsView>(sb, 'machine.show', {})).body;
const look = (sb: Sandbox): Promise<Rpc<WallLookResult>> => serviceRpc<WallLookResult & ErrorRecord>(sb, 'wall.look', {});

interface Row {
  tryout_id: string;
  candidate: string;
  requested_by: string;
  save_as_default: number;
  started_at: string;
  ended_at: string | null;
  process: string | null;
  process_ended_at: string | null;
  outcome: string | null;
  failure_kind: string | null;
  detail: string | null;
  answer: string | null;
  duration_ms: number | null;
  total_tokens: number | null;
}
const tryouts = (sb: Sandbox): Row[] => queryDb<Row>(sb, 'SELECT * FROM tryouts ORDER BY rowid');
const settings = (sb: Sandbox): { setting_id: string; executor: string | null; changed: string; tryout_id: string | null }[] =>
  queryDb(sb, 'SELECT setting_id, executor, changed, tryout_id FROM machine_settings ORDER BY rowid');
const flag = (argv: string[], name: string): string | undefined => argv[argv.indexOf(name) + 1];

// The turns the service held, as it wrote them down at each change (VIGIVELA_TEST_TURNS_FILE, a test-only view): one
// snapshot per line. A try-out is to have ended its turn however it ended: the last line has none open.
const turnsFile = (name: string): string => {
  const file = join(tmpdir(), `vigivela-turns-${process.pid}-${name}`);
  rmSync(file, { force: true });
  return file;
};
async function turnsEnded(file: string): Promise<void> {
  const lines = (): { turns: { kind: string }[]; outside: { renewal: number; look: number } }[] => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);
  await waitFor('every turn to end', async () => {
    const last = lines().at(-1);
    return last !== undefined && last.turns.length === 0 && last.outside.renewal === 0 && last.outside.look === 0 ? true : undefined;
  });
  assert.ok(lines().some((l) => l.turns.some((t) => t.kind === 'try-out')), 'a try-out turn was held');
}

// --- 1. An executor that answers ------------------------------------------------------------------------

test('Claude Code answers: the outcome has the time and the tokens, and the program got no tools, one turn, the prompt on its standard input and an empty read-only directory behind the wall', async () => {
  const turns = turnsFile('answer');
  const m = await machine({ auth: SUBSCRIPTION, scenarios: SEEN }, { wall: 'srt', env: { VIGIVELA_TEST_TURNS_FILE: turns } });
  const answered = await tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 60 }, true);
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const r = answered.body;
  assert.equal(r.outcome, 'answered');
  assert.equal(r.failure, null);
  assert.equal(r.executor, 'claude-code');
  assert.equal(r.billingSource, BILLING);
  assert.equal(typeof r.durationMs, 'number');
  assert.ok(r.durationMs >= 0 && r.durationMs < 60_000);
  // What the stand-in reports a run used (10 + 200 + 3000 read, 40 written).
  assert.deepEqual(r.tokens, { inputTokens: 3210, outputTokens: 40, totalTokens: 3250 });
  assert.equal(r.savedAsDefault, true);

  // What the program saw: its answer is what it saw, as JSON.
  const seen = JSON.parse(r.answer ?? 'null') as Seen & { entries: string[]; writeError: string | null };
  assert.equal(seen.purpose, 'tryout');
  assert.equal(seen.stdin, PROMPT, 'the prompt came on the standard input, and is the one fixed word');
  assert.equal(flag(seen.argv, '--tools'), '', 'no tools');
  assert.equal(flag(seen.argv, '--max-turns'), '1');
  assert.equal(flag(seen.argv, '--setting-sources'), 'user');
  assert.ok(seen.argv.includes('--strict-mcp-config'));
  assert.ok(seen.argv.includes('-p'));
  assert.equal(flag(seen.argv, '--output-format'), 'stream-json');
  assert.ok(seen.argv.includes('--verbose'));
  assert.equal(seen.argv.includes('--json-schema'), false, 'a plain answer, no schema');
  assert.ok(!seen.argv.some((a) => a === PROMPT), 'the prompt is not an argument');
  assert.deepEqual(seen.entries, [], 'an empty directory');
  assert.notEqual(seen.writeError, null, 'which it cannot write in');
  assert.ok(seen.cwd.startsWith(join(m.sb.stateDir, 'work')), `a directory of its own under the state directory: ${seen.cwd}`);
  assert.deepEqual(readdirSync(join(m.sb.stateDir, 'work')), [], 'removed after the try-out');

  // Recorded like any process: the process was on record, and seen to end.
  const [row] = tryouts(m.sb);
  assert.equal(row?.tryout_id, r.tryoutId);
  assert.equal(row?.outcome, 'answered');
  assert.equal(row?.requested_by, 'person:ann');
  assert.equal(row?.save_as_default, 1);
  assert.notEqual(row?.process, null);
  assert.notEqual(row?.process_ended_at, null);
  assert.notEqual(row?.ended_at, null);
  assert.equal(row?.total_tokens, 3250);
  assert.equal(JSON.parse(row?.candidate ?? '{}').executor, 'claude-code');
  assert.equal(queryDb<{ n: number }>(m.sb, 'SELECT count(*) AS n FROM usage_records')[0]?.n, 0, 'counted against no order');
  // What the try-out sent, and what the program did on the way, read through the store's own reader (the audit trail,
  // slice 3): the text is the prompt the program got, by the digest of its whole input, which the program told.
  assert.equal(`sha256:${(seen as Seen & { stdinDigest?: string }).stdinDigest}`, digestOf(PROMPT));
  const store = new Database(m.sb.dbPath, { readonly: true });
  try {
    const kept = readRuns(store, 'tryout', r.tryoutId);
    assert.deepEqual(kept.map((k) => [k.place, k.text, k.sentDigest, k.orderId]), [[1, PROMPT, digestOf(PROMPT), null]]);
    assert.deepEqual(kept[0]?.way?.map((s) => s.kind), ['message', 'tool_call', 'tool_result']);
  } finally {
    store.close();
  }
  assert.equal(queryDb<{ sent_digest: string | null }>(m.sb, 'SELECT sent_digest FROM tryouts WHERE tryout_id = ?', r.tryoutId)[0]?.sent_digest, digestOf(PROMPT));

  // Saved: the machine's default is the candidate, and the show says it was tried.
  const rows = settings(m.sb);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.executor, 'claude-code');
  assert.equal(rows[0]?.tryout_id, r.tryoutId);
  const now = await show(m.sb);
  assert.equal(now.defaultExecutor?.executor, 'claude-code');
  assert.equal(now.defaultExecutor?.callTimeoutSeconds, 60);
  assert.equal(now.defaultExecutor?.tried?.tryoutId, r.tryoutId);
  assert.equal(now.defaultExecutor?.tried?.outcome, 'answered');
  assert.equal(now.defaultExecutor?.tried?.at, row?.ended_at);
  await turnsEnded(turns);
});

test('a try-out that answers and was not asked to save leaves the machine as it was; saving writes a new row that carries the try-out', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  const first = await tryout(m.sb, CLAUDE, false);
  assert.equal(first.body.outcome, 'answered', JSON.stringify(first.body));
  assert.equal(first.body.savedAsDefault, false);
  assert.equal(first.body.answer, 'ready');
  assert.deepEqual(settings(m.sb), []);
  assert.equal((await show(m.sb)).defaultExecutor, null);

  // A directory setting made meanwhile is kept by the row that saves the default.
  await change(m.sb, { wallRead: ['/opt/tools'] });
  const second = await tryout(m.sb, { ...CLAUDE, model: 'a-model', maxAttempts: 2 }, true);
  assert.equal(second.body.outcome, 'answered', JSON.stringify(second.body));
  const rows = settings(m.sb);
  assert.equal(rows.length, 2);
  assert.equal(rows[1]?.tryout_id, second.body.tryoutId);
  assert.equal(rows[1]?.changed, '["default_executor"]');
  const now = await show(m.sb);
  assert.equal(now.defaultExecutor?.model, 'a-model');
  assert.deepEqual(now.wallDirectories?.directories, ['/opt/tools']);
  // A change of the directories alone leaves the default as tried as it was.
  await change(m.sb, { wallRead: [] });
  assert.equal((await show(m.sb)).defaultExecutor?.tried?.tryoutId, second.body.tryoutId);
  assert.equal(tryouts(m.sb).length, 2);
});

// --- 2. Why it fails -----------------------------------------------------------------------------------

test('a default set by machine.change alone is "set, not tried"; a later try-out saves another that is tried, and the next change alone is not tried again', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  const set = await change(m.sb, { defaultExecutor: CLAUDE });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.defaultExecutor?.tried, null);
  assert.equal((await show(m.sb)).defaultExecutor?.tried, null);
  assert.equal(settings(m.sb)[0]?.tryout_id, null);

  const saved = await tryout(m.sb, CLAUDE, true);
  assert.equal(saved.body.outcome, 'answered', JSON.stringify(saved.body));
  assert.equal((await show(m.sb)).defaultExecutor?.tried?.tryoutId, saved.body.tryoutId);

  const again = await change(m.sb, { defaultExecutor: { ...CLAUDE, maxAttempts: 5 } });
  assert.equal(again.body.defaultExecutor?.tried, null, 'a default nobody tried');
  assert.equal(settings(m.sb).length, 3);
});

test('the payer is not the one agreed to: it fails as billing, nothing starts, and the former default stays in force', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  await change(m.sb, { defaultExecutor: CLAUDE });
  const before = await show(m.sb);
  // The program now says that an API key pays.
  await m.fake.set({ auth: { loggedIn: true, authMethod: 'api_key', apiKeySource: 'ANTHROPIC_API_KEY' }, scenarios: READY });
  const failed = await tryout(m.sb, CLAUDE, true);
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  assert.equal(failed.body.outcome, 'failed');
  assert.equal(failed.body.failure?.kind, 'billing');
  assert.match(failed.body.failure?.reason ?? '', /api_key:ANTHROPIC_API_KEY/);
  assert.equal(failed.body.savedAsDefault, false);
  assert.equal(m.fake.prints().length, 0, 'the program was not started');
  assert.equal(tryouts(m.sb)[0]?.process, null);
  assert.equal(tryouts(m.sb)[0]?.outcome, 'failed');
  assert.equal(tryouts(m.sb)[0]?.failure_kind, 'billing');
  assert.deepEqual(await show(m.sb), before);
  assert.equal(settings(m.sb).length, 1);
});

const FAILURES: { name: string; script: FakeScript; kind: string; reason: RegExp }[] = [
  { name: 'a login that ran out', script: { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ failure: { status: 401, text: 'OAuth token has expired for ann@example.invalid' } }] }] }, kind: 'login', reason: /login was refused \(401\)/ },
  { name: 'not logged in at all', script: { auth: { loggedIn: false }, scenarios: READY }, kind: 'login', reason: /not logged in/i },
  { name: 'the usage limit', script: { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ failure: { status: 429, text: 'usage limit reached' } }] }] }, kind: 'quota', reason: /usage limit/ },
  { name: 'an error of the program', script: { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ failure: { status: 500, text: 'the service failed' } }] }] }, kind: 'error', reason: /the service failed/ },
  { name: 'output that is not a result at all', script: { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ raw: 'not json at all', exit: 3 }] }] }, kind: 'error', reason: /without the result it was asked for/ },
  { name: 'an answer with nothing in it', script: { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ text: '' }] }] }, kind: 'error', reason: /no answer/ },
  { name: 'a program that is not there', script: { auth: SUBSCRIPTION, scenarios: READY }, kind: 'not_installed', reason: /VIGIVELA_CLAUDE|not installed|program/ },
];
// One service, a try-out of each failure after the other; the program is taken away last.
test('each way a try-out fails: it fails as its kind with the reason, nothing of it is saved, and the former default stays', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  await change(m.sb, { defaultExecutor: CLAUDE });
  const before = await show(m.sb);
  for (const f of FAILURES) {
    if (f.kind === 'not_installed') await m.fake.remove();
    else await m.fake.set(f.script);
    const failed = await tryout(m.sb, CLAUDE, true);
    assert.equal(failed.status, 200, `${f.name}: ${JSON.stringify(failed.body)}`);
    assert.equal(failed.body.outcome, 'failed', `${f.name}: ${JSON.stringify(failed.body)}`);
    assert.equal(failed.body.failure?.kind, f.kind, f.name);
    assert.match(failed.body.failure?.reason ?? '', f.reason, f.name);
    assert.equal(failed.body.savedAsDefault, false, f.name);
    assert.equal(failed.body.tokens === null || typeof failed.body.tokens === 'object', true, f.name);
    // An address in what the program printed is not repeated.
    assert.doesNotMatch(JSON.stringify(failed.body), /ann@example\.invalid/, f.name);
    assert.doesNotMatch(JSON.stringify(tryouts(m.sb)), /ann@example\.invalid/, f.name);
    assert.equal(tryouts(m.sb).at(-1)?.failure_kind, f.kind, f.name);
    assert.equal(tryouts(m.sb).at(-1)?.save_as_default, 1, f.name);
    assert.deepEqual(await show(m.sb), before, f.name);
    assert.equal(settings(m.sb).length, 1, f.name);
  }
  assert.equal(tryouts(m.sb).length, FAILURES.length, 'one try-out for each');
});

test('a request that is not a choice at all is refused as a request, and records no try-out', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  for (const bad of [{ executor: 'none' }, { executor: 'nothing-like-it' }, { ...CLAUDE, credential: 'env:X' }, { executor: 'claude-code' }]) {
    const refused = await tryout(m.sb, bad, true);
    assert.equal(refused.status >= 400, true, JSON.stringify(bad));
    assert.equal(refused.body.error.code === 'invalid_request' || refused.body.error.code === 'executor_unavailable', true);
  }
  const missing = await serviceRpc<ErrorRecord>(m.sb, 'tryout.run', { requester: 'ann' });
  assert.equal(missing.status, 400);
  assert.equal(tryouts(m.sb).length, 0);
  assert.equal(m.fake.prints().length, 0);
});

test('the time limit passes: the process is stopped and recorded as ended, and the try-out fails as timeout', async () => {
  // The candidate is set with 2 seconds; the drill shortens the limit the service applies to 0.5 (the test time `call_limit_ms`).
  const m = await machine({ auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ wait: true }] }] }, { env: { VIGIVELA_TEST_TIMES: 'call_limit_ms=500' } });
  await change(m.sb, { defaultExecutor: CLAUDE });
  const before = await show(m.sb);
  const started = Date.now();
  const failed = await tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 2 }, true);
  assert.equal(failed.body.outcome, 'failed', JSON.stringify(failed.body));
  assert.equal(failed.body.failure?.kind, 'timeout');
  assert.match(failed.body.failure?.reason ?? '', /0\.5 second/);
  assert.ok(Date.now() - started < 15_000);
  const pid = Number(readFileSync(join(m.fake.dir, 'waiting'), 'utf8'));
  await waitFor('the program to have ended', async () => (isAlive(pid) ? undefined : true));
  const [row] = tryouts(m.sb);
  assert.notEqual(row?.process, null);
  assert.notEqual(row?.process_ended_at, null, 'seen to end');
  assert.equal(row?.failure_kind, 'timeout');
  assert.deepEqual(await show(m.sb), before);
  assert.deepEqual(readdirSync(join(m.sb.stateDir, 'work')), []);
});

test('the limit is the candidate\'s call limit, and at most 120 seconds', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  // 1800 s is the default for an order: a try-out is held to 120 s, and says which limit it was given.
  const long = await tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 1800 }, false);
  assert.equal(long.body.limitSeconds, 120, JSON.stringify(long.body));
  const short = await tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 45 }, false);
  assert.equal(short.body.limitSeconds, 45);
  const standard = await tryout(m.sb, CLAUDE, false);
  assert.equal(standard.body.limitSeconds, 120, 'the default of an order is 30 minutes');
  assert.equal(JSON.parse(tryouts(m.sb)[0]?.candidate ?? '{}').callTimeoutSeconds, 1800, 'the candidate is recorded as asked');
});

test('the wall is unavailable: nothing starts, and it fails as confinement with the wall\'s reason', async () => {
  const sb = await makeSandbox();
  // bubblewrap asked for, and no PATH to find it on: the wall is unavailable, whatever this machine has.
  Object.assign(sb.env, { VIGIVELA_WALL: 'bwrap', VIGIVELA_WALL_READ: '', PATH: join(sb.base, 'no-programs') });
  const fake = await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: READY });
  await startService(sb);
  assert.equal((await serviceRpc<{ containment: { mode: string } }>(sb, 'health', {})).body.containment.mode, 'unavailable');
  const failed = await tryout(sb, CLAUDE, true);
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  assert.equal(failed.body.outcome, 'failed');
  assert.equal(failed.body.failure?.kind, 'confinement');
  // The wall's own reason: on a Mac the bubblewrap wall refuses before it looks for a program, since it is built for Linux.
  assert.match(failed.body.failure?.reason ?? '', MAC ? /the bubblewrap wall is built for Linux, and this system is darwin/ : /bwrap is not installed/);
  assert.doesNotMatch(failed.body.failure?.reason ?? '', /VIGIVELA_WALL=off/, 'never a way to turn the wall off');
  assert.equal(fake.prints().length, 0, 'nothing was started');
  assert.equal(settings(sb).length, 0);
  assert.deepEqual(readdirSync(join(sb.stateDir, 'work')), [], 'the empty directory was removed');
});

test('where the owner turned the wall off, the program is started without one, as a work call is', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY }, { wall: 'off' });
  const answered = await tryout(m.sb, CLAUDE, false);
  assert.equal(answered.body.outcome, 'answered', JSON.stringify(answered.body));
  assert.equal(m.fake.prints().length, 1);
  assert.equal(m.fake.prints()[0]?.prompt, PROMPT);
});

// --- 3. The model API ---------------------------------------------------------------------------------

const KEY = 'sk-made-up-tryout-key-31d9';

function modelDrill(answer: (seen: import('../helpers/model.ts').Seen) => import('../helpers/model.ts').Turn): Promise<ModelDrill> {
  return setupModel(answer, {}, { choose: false, env: { MADE_UP_TRYOUT_KEY: KEY } });
}

test('the model API answers: one request from the service with the key read at the moment of use, the same short prompt and a small output limit', async () => {
  const d = await modelDrill(() => ({ say: 'ready', usage: { input: 12, output: 3 } }));
  const credential = 'env:MADE_UP_TRYOUT_KEY';
  const billing = `api_key:${credential}@${d.model.host}`;
  const answered = await tryout(d.sb, { executor: 'model-api', credential, billing }, true);
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  assert.equal(answered.body.outcome, 'answered');
  assert.equal(answered.body.answer, 'ready');
  assert.deepEqual(answered.body.tokens, { inputTokens: 12, outputTokens: 3, totalTokens: 15 });
  assert.equal(answered.body.billingSource, billing);
  assert.equal(d.model.requests.length, 1, 'one request');
  const [seen] = d.model.requests;
  assert.equal(seen?.brief, PROMPT);
  assert.deepEqual(seen?.tools, []);
  assert.equal(typeof seen?.body.max_tokens, 'number');
  assert.ok((seen?.body.max_tokens as number) <= 64, 'a small output limit');
  assert.equal(seen?.body.thinking, undefined);
  assert.equal(seen?.headers.authorization, `Bearer ${KEY}`, 'the key was sent to the address the owner agreed to');
  // It runs no process, and wrote no directory.
  assert.equal(tryouts(d.sb)[0]?.process, null);
  // Saved with its reference, never its value.
  const now = await show(d.sb);
  assert.equal(now.defaultExecutor?.credential, credential);
  assert.equal(now.defaultExecutor?.tried?.outcome, 'answered');
  assert.deepEqual(filesHolding(d.sb, KEY), []);
  assert.equal(d.service.log().includes(KEY), false);
});

test('the model API: a key that cannot be read, or that the service refuses, fails as login, and the made-up key appears nowhere', async () => {
  const d = await modelDrill((seen) => ({ fail: { status: 401, type: 'authentication_error', message: `invalid credentials ${seen.headers.authorization} (key ${(seen.headers.authorization ?? '').replace('Bearer ', '')}) for ann@example.invalid` } }));
  await change(d.sb, { defaultExecutor: { executor: 'model-api', credential: 'env:MADE_UP_TRYOUT_KEY', billing: `api_key:env:MADE_UP_TRYOUT_KEY@${d.model.host}` } });
  const before = await show(d.sb);
  const answers: string[] = [];

  // The reference leads to nothing.
  const missing = await tryout(d.sb, { executor: 'model-api', credential: 'env:NOT_SET_ANYWHERE', billing: `api_key:env:NOT_SET_ANYWHERE@${d.model.host}` }, true);
  assert.equal(missing.status, 200, JSON.stringify(missing.body));
  assert.equal(missing.body.outcome, 'failed');
  assert.equal(missing.body.failure?.kind, 'login');
  assert.equal(d.model.requests.length, 0, 'no request without a key');
  answers.push(JSON.stringify(missing.body));

  // The key is read and sent; the service refuses it and says so with the key in its words.
  const refused = await tryout(d.sb, { executor: 'model-api', credential: 'env:MADE_UP_TRYOUT_KEY', billing: `api_key:env:MADE_UP_TRYOUT_KEY@${d.model.host}` }, true);
  assert.equal(refused.body.outcome, 'failed', JSON.stringify(refused.body));
  assert.equal(refused.body.failure?.kind, 'login');
  assert.equal(d.model.requests.length, 1);
  assert.equal(d.model.requests[0]?.headers.authorization, `Bearer ${KEY}`);
  assert.doesNotMatch(refused.body.failure?.reason ?? '', /ann@example\.invalid/);
  answers.push(JSON.stringify(refused.body));

  assert.deepEqual(await show(d.sb), before);
  answers.push(JSON.stringify(await show(d.sb)));
  assert.equal(tryouts(d.sb).length, 2);
  assert.equal(settings(d.sb).length, 1, 'the former default stays');
  for (const answer of answers) assert.equal(answer.includes(KEY), false, 'an answer');
  assert.equal(d.service.log().includes(KEY), false, 'the log');
  assert.equal(readFileSync(d.sb.dbPath).includes(KEY), false, 'the database');
  assert.deepEqual(filesHolding(d.sb, KEY), [], 'no file');
});

test('the model API: the payer is the key at the reference and the address called, and another one fails as billing before any request', async () => {
  const d = await modelDrill(() => ({ say: 'ready' }));
  const failed = await tryout(d.sb, { executor: 'model-api', credential: 'env:MADE_UP_TRYOUT_KEY', billing: 'api_key:env:MADE_UP_TRYOUT_KEY@api.anthropic.com' }, true);
  assert.equal(failed.body.outcome, 'failed', JSON.stringify(failed.body));
  assert.equal(failed.body.failure?.kind, 'billing');
  assert.equal(d.model.requests.length, 0);
});

test('the model API: a request that does not answer within the limit fails as timeout, and ends the request', async () => {
  const d = await modelDrill(() => ({ hang: true }));
  const failed = await tryout(d.sb, { executor: 'model-api', credential: 'env:MADE_UP_TRYOUT_KEY', billing: `api_key:env:MADE_UP_TRYOUT_KEY@${d.model.host}`, callTimeoutSeconds: 1 }, true);
  assert.equal(failed.body.outcome, 'failed', JSON.stringify(failed.body));
  assert.equal(failed.body.failure?.kind, 'timeout');
  await waitFor('the request to be dropped', async () => (d.model.dropped() >= 1 ? true : undefined));
  assert.equal(settings(d.sb).length, 0);
});

// --- 4. Who may, and what a crash leaves ---------------------------------------------------------------

test('without the control token it is refused, and nothing is recorded or started', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: READY });
  for (const sender of [{ token: null }, { token: 'not-the-token' }]) {
    const refused = await tryout(m.sb, CLAUDE, true, sender);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'not_authorized');
  }
  const unnamed = await tryout(m.sb, CLAUDE, true, { via: null });
  assert.equal(unnamed.status, 400);
  assert.deepEqual(tryouts(m.sb), []);
  assert.deepEqual(settings(m.sb), []);
  assert.equal(m.fake.calls().filter((c) => c.kind === 'print').length, 0);
  assert.match(m.service.log(), /refused tryout\.run/);
});

test('while a try-out\'s process runs wall.look is refused; a service killed then leaves no process after the next start, and the try-out is ended as failed; the next start finds the program\'s new version, and a look that finds the wall changed says what changed', async () => {
  const script: FakeScript = { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ wait: true }] }] };
  const m = await machine(script);
  const pending = tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 100 }, true).catch(() => null);
  await waitFor('the program to wait', async () => (existsSync(join(m.fake.dir, 'waiting')) ? true : undefined));
  const pid = Number(readFileSync(join(m.fake.dir, 'waiting'), 'utf8'));
  leftovers.push(pid);
  const open = tryouts(m.sb)[0];
  assert.notEqual(open?.process, null, 'the process is on record while it runs');
  assert.equal(open?.process_ended_at, null);
  assert.equal(open?.ended_at, null);

  const refused = await look(m.sb);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'claim_conflict');
  assert.match(refused.body.error.message, /try again when the running work ends/i);

  await m.service.kill();
  await pending;
  assert.equal(isAlive(pid), true, 'the crash left the process running');
  // Meanwhile the program was updated, and the wall's directories are no longer named by the service's environment.
  await m.fake.set({ ...script, version: '9.9.10' });
  delete m.sb.env.VIGIVELA_WALL_READ;
  const next = await startService(m.sb);
  assert.equal(isAlive(pid), false, 'the next start stopped it');
  assert.match(next.log(), /stopped leftover executor process \d+ of try-out/);
  const [row] = tryouts(m.sb);
  assert.notEqual(row?.process_ended_at, null);
  assert.notEqual(row?.ended_at, null);
  assert.equal(row?.outcome, 'failed');
  assert.equal(row?.failure_kind, 'error');
  assert.match(row?.detail ?? '', /service stopped/);
  assert.equal(settings(m.sb).length, 0, 'a try-out cut short saves nothing');
  // The wall may be looked for again now.
  assert.equal((await look(m.sb)).status, 200);

  // The start found the program at another version than the last one seen: an entry with before and after.
  const told = (kind: string): { entryId: string; payload: Record<string, unknown> }[] =>
    queryDb<{ entry_id: string; payload: string }>(m.sb, 'SELECT entry_id, payload FROM journal WHERE kind = ? ORDER BY at, rowid', kind).map((r) => ({ entryId: r.entry_id, payload: JSON.parse(r.payload) as Record<string, unknown> }));
  const starts = told('service.start');
  assert.equal(starts.length, 2);
  const programs = (start: { payload: Record<string, unknown> } | undefined): unknown => (start?.payload.programs as { executor: string; version: string | null }[]).find((p) => p.executor === 'claude-code')?.version;
  assert.deepEqual([programs(starts[0]), programs(starts[1])], ['9.9.9', '9.9.10']);
  assert.deepEqual(told('service.program').map((e) => e.payload), [{ executor: 'claude-code', before: { program: m.fake.program, version: '9.9.9' }, after: { program: m.fake.program, version: '9.9.10' }, start: starts[1]?.entryId }]);
  // A person names a directory of the wall in the machine's settings and asks for a look: the look finds the wall changed.
  assert.equal((await change(m.sb, { wallRead: [m.sb.base] })).status, 200);
  const looked = await look(m.sb);
  assert.equal(looked.status, 200, JSON.stringify(looked.body));
  const act = queryDb<{ entry_id: string }>(m.sb, "SELECT entry_id FROM journal WHERE kind = 'wall.look' AND outcome = 'done' ORDER BY at DESC, rowid DESC")[0];
  const changed = told('service.wall').filter((e) => e.payload.act !== undefined);
  assert.equal(changed.length, 1, 'the look before it changed nothing, and left no entry');
  const wall = (readFrom: string, directories: string[]): Record<string, unknown> => ({ mode: 'off', detail: looked.body.wall.containment.detail, readFrom, directories });
  assert.deepEqual(changed[0]?.payload, { act: act?.entry_id, before: wall('none', []), after: wall('machine', [m.sb.base]) });
});

test('a service that is stopped while a try-out runs ends it as failed and stops its process, without waiting for the time limit', async () => {
  const turns = turnsFile('stopped');
  const m = await machine({ auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ wait: true }] }] }, { env: { VIGIVELA_TEST_TURNS_FILE: turns } });
  const pending = tryout(m.sb, { ...CLAUDE, callTimeoutSeconds: 100 }, true).catch(() => null);
  await waitFor('the program to wait', async () => (existsSync(join(m.fake.dir, 'waiting')) ? true : undefined));
  const pid = Number(readFileSync(join(m.fake.dir, 'waiting'), 'utf8'));
  leftovers.push(pid);
  const started = Date.now();
  await m.service.stop();
  await pending;
  assert.ok(Date.now() - started < 20_000);
  assert.equal(isAlive(pid), false);
  const [row] = tryouts(m.sb);
  assert.equal(row?.outcome, 'failed');
  assert.notEqual(row?.process_ended_at, null);
  await turnsEnded(turns);
});
