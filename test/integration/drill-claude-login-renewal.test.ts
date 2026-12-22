// Drill "The renewal of Claude Code's login" (login renewal, task 5; design.md criteria 1 and 7 to 12).
// Before each run of the program behind the sandbox runtime wall, with Vigivela's own login and a subscription, the
// service has the unmodified program renew its own login in a wall of its own, and acts on the outcome: the run is
// made, the order waits on a person, or (where a renewal reached a model) the login is held.
//
// The program is the stand-in (test/helpers/fake-claude.ts): its token runs out, a renewal freshens it, and the
// renewals it plays are named by the script. No network, no login, no model. The renewal runs only behind the
// sandbox runtime wall, so these drills need it on this machine (as the other drills of that wall do).
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderStatus, TryoutResult } from '../../src/core/contracts.ts';
import { BILLING, choose, doneAnswer, proposalAnswer, roleRuns, setupClaude, standInPaths, SUBSCRIPTION, useFakeClaude, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { cleanup, makeSandbox, queryDb, runCli, startService, waitFor, type Sandbox, type ServiceHandle } from '../helpers/harness.ts';
import { keepSeedCase, runCanaries } from '../helpers/canaries.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, report, serviceRpc, status, submit, until } from '../helpers/orders.ts';
import { wallEnv, type Engine } from '../helpers/wall.ts';
import type { FakeClaude } from '../helpers/claude.ts';

afterEach(cleanup);

const MARKER = 'made-up-marker-9c1d-not-a-token';
const TOKENS = { lifetimeMs: 3_600_000 };
const RENEWAL_COMMAND = ['-p', '--safe-mode', '--strict-mcp-config', '--setting-sources', 'user', '--tools', '', '--no-session-persistence', '--output-format', 'json', '--model', 'vigivela-renewal-not-a-model', 'Reply with OK'];
const FAST = { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 1 } };

const GREETING = {
  match: 'greeting',
  intake: [{ answer: proposalAnswer() }],
  execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }],
};
const named = (name: string): NonNullable<FakeScript['scenarios']>[number] => ({
  match: name,
  intake: [{ answer: proposalAnswer({ deliverables: [{ path: `${name}.txt`, description: `The ${name} file.` }], criteria: [{ id: 'A', expected: `${name}.txt says hello`, check: 'text_contains', path: `${name}.txt`, text: 'hello' }] }) }],
  execute: [{ answer: doneAnswer(), edits: [{ path: `${name}.txt`, content: 'hello\n' }] }],
});

const stale = (): string => `${JSON.stringify({ fake: true, marker: MARKER, freshUntil: Date.now() - 60_000, ended: false })}\n`;
const fresh = (): string => `${JSON.stringify({ fake: true, marker: MARKER, freshUntil: Date.now() + 3_600_000, ended: false })}\n`;

// --- What the drills have in common ---------------------------------------------------------------------------------

interface Renewing extends ClaudeDrill {
  login: string;
}

// A drill whose program keeps a login that has run out, behind the sandbox runtime wall, with Vigivela's login where the
// service keeps it. `options.login` is the login file to start with; `choose: false` leaves the executor unchosen.
async function renewing(script: FakeScript, options: { files?: Record<string, string>; login?: string; wall?: 'off' | Engine; auth?: Record<string, unknown>; billing?: string; policy?: boolean; settings?: string[]; env?: Record<string, string> } = {}): Promise<Renewing> {
  const full: FakeScript = { auth: options.auth ?? SUBSCRIPTION, tokens: TOKENS, renewal: [], ...script };
  const d = await setupClaude(full, options.files ?? {}, { choose: false, wall: options.wall ?? 'srt', ...(options.settings === undefined ? {} : { settings: options.settings }), ...(options.env === undefined ? {} : { env: options.env }) });
  const login = join(d.sb.base, 'vigivela-claude', 'login');
  await mkdir(login, { recursive: true });
  await chmod(join(login, '..'), 0o700);
  await writeFile(join(login, '.credentials.json'), options.login ?? stale());
  const chosen = await choose(d, 'claude-code', ['--billing', options.billing ?? BILLING, ...(options.settings ?? [])]);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  if (options.policy === true) await acceptPolicy(d, FAST);
  return { ...d, login };
}

interface Line {
  n: number;
  startedAt: number;
  endedAt: number;
  argv: string[];
  answered: string;
  renewed: boolean;
  lockTaken: boolean;
  configDir: string;
  stdinLength: number;
  env: string[];
}
const renewalsIn = (login: string): Line[] => {
  try {
    return readFileSync(join(login, 'fake-renewals.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Line);
  } catch {
    return [];
  }
};

interface EventRow {
  reason: string;
  payload: string;
}
const renewalEvents = (d: Pick<ClaudeDrill, 'sb'>, orderId: string): Record<string, unknown>[] =>
  queryDb<EventRow>(d.sb, "SELECT reason, payload FROM order_events WHERE order_id = ? AND kind = 'login_renewal' ORDER BY event_id", orderId).map((e) => JSON.parse(e.payload) as Record<string, unknown>);
const outcomes = (d: Pick<ClaudeDrill, 'sb'>, orderId: string): unknown[] => renewalEvents(d, orderId).map((e) => e.outcome);
const eventKinds = (d: Pick<ClaudeDrill, 'sb'>, orderId: string): string[] => queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
interface HoldRowRaw {
  kind: string;
  cause: string;
}
const holdRows = (sb: Sandbox): { kind: string; cause: Record<string, unknown> }[] => queryDb<HoldRowRaw>(sb, 'SELECT kind, cause FROM login_holds ORDER BY rowid').map((r) => ({ kind: r.kind, cause: JSON.parse(r.cause) as Record<string, unknown> }));
const holdKinds = (sb: Sandbox): string[] => holdRows(sb).map((r) => r.kind);
const phases = (d: Pick<ClaudeDrill, 'sb'>, orderId: string): string[] => queryDb<{ phase: string }>(d.sb, 'SELECT phase FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId).map((r) => r.phase);

const approved = async (d: ClaudeDrill, request: string): Promise<string> => {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
};
const waitingOn = (cause: string) => (s: OrderStatus): boolean => s.state === 'waiting_for_executor' && s.waiting?.cause === cause;
// Everything an observer may read, as text: the records, the log and what the interfaces say.
async function everything(d: ClaudeDrill, orderIds: string[]): Promise<string> {
  const parts: string[] = [d.service.log(), d.service.out()];
  for (const file of [d.sb.dbPath, `${d.sb.dbPath}-wal`]) {
    try {
      parts.push(readFileSync(file).toString('latin1'));
    } catch {
      // No such file.
    }
  }
  for (const id of orderIds) parts.push(JSON.stringify(await status(d, id)), JSON.stringify(await report(d, id)));
  return parts.join('\n');
}
async function restart(d: ClaudeDrill): Promise<void> {
  await d.service.stop();
  d.service = await startService(d.sb);
}

// --- Criteria 1, 7 and 12: an order survives a token that runs out, with no person signing in ----------------------------

test('an order is worked to its close though the login ran out: one renewal before each run, with the agreed command and variables, and the login is never opened', async () => {
  const d = await renewing({ scenarios: [GREETING] });
  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal or a wait', (s) => pendingKind('approve_revision')(s) || s.state === 'waiting_for_executor');
  assert.notEqual(proposed.state, 'waiting_for_executor', `the order waited on a person at intake as ${proposed.waiting?.cause}: ${proposed.waiting?.detail}`);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const settled = await until(d, orderId, 'closure or a wait', (s) => s.state === 'closed' || s.state === 'waiting_for_executor');
  assert.equal(settled.state, 'closed', `the order waited as ${settled.waiting?.cause}: ${settled.waiting?.detail}`);
  assert.equal(settled.outcome, 'succeeded');

  // Criterion 1: exactly one renewal before each of the two runs (intake and work), as the command says.
  const lines = renewalsIn(d.login);
  assert.equal(lines.length, 2);
  for (const line of lines) {
    assert.deepEqual(line.argv, RENEWAL_COMMAND);
    assert.equal(line.stdinLength, 0, 'its standard input is closed');
    assert.equal(line.configDir, realpathSync(d.login), 'it names the real path of the login directory');
    assert.ok(line.env.includes('CLAUDE_CONFIG_DIR') && line.env.includes('CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC'));
    assert.deepEqual(line.env.filter((name) => name === 'ANTHROPIC_API_KEY' || name.startsWith('VIGIVELA_')), [], 'no variable of the service reaches it');
  }
  assert.deepEqual(
    lines.map((l) => l.renewed),
    [true, false],
    'the first renewal freshened the login, the second found it current',
  );
  assert.deepEqual(outcomes(d, orderId), ['renewed', 'current']);

  // Criterion 12: the events carry the outcome, the version, whether the file changed, the time and the excerpt only; the marker is nowhere.
  for (const event of renewalEvents(d, orderId)) {
    assert.deepEqual(Object.keys(event).sort(), ['durationMs', 'loginChanged', 'outcome', 'programVersion', 'stderrExcerpt']);
    assert.equal(event.stderrExcerpt, null, 'an excerpt is kept only where the outcome was not renewed or current');
  }
  assert.deepEqual(renewalEvents(d, orderId).map((e) => e.loginChanged), [true, false]);
  assert.ok(!(await everything(d, [orderId])).includes(MARKER), 'the made-up marker of the login appears in no record, log or report');
});

test('where no wall is in force, or a key pays, there is no renewal', async () => {
  // The wall off: the program renews its own login as it works.
  const off = await renewing({ scenarios: [GREETING] }, { wall: 'off', login: fresh() });
  const first = await approved(off, 'Write a greeting file');
  assert.equal((await until(off, first, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(renewalsIn(off.login), []);
  assert.deepEqual(outcomes(off, first), []);

  // A key pays (the program's own report), behind the wall.
  const key = await renewing({ auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, scenarios: [GREETING] }, { login: fresh(), billing: 'api_key:ANTHROPIC_API_KEY' });
  const second = await approved(key, 'Write a greeting file');
  assert.equal((await until(key, second, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(renewalsIn(key.login), []);
  assert.deepEqual(outcomes(key, second), []);

  // With a hold standing, neither is held.
  new Database(key.sb.dbPath).query("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_made_up', 'set', ?, '{\"orderId\":null,\"attemptId\":null,\"tryoutId\":null,\"usage\":[]}')").run(new Date().toISOString());
  const third = await approved(key, 'Write a greeting file once more');
  assert.equal((await until(key, third, 'closure', inState('closed'))).outcome, 'succeeded');
});

// --- Criterion 8: a login that has ended ---------------------------------------------------------------------------

const SETUP_SENTENCE = /vigivela login/;

test('a renewal that fails with the status saying the program is not logged in: no run is made, and the order waits as login with the sentence naming vigivela login', async () => {
  const d = await renewing({ renewal: [{ end: true }], scenarios: [GREETING] });
  const orderId = await submit(d, 'Write a greeting file');
  const waiting = await until(d, orderId, 'the wait', waitingOn('executor_login'));
  assert.match(waiting.waiting?.detail ?? '', SETUP_SENTENCE);
  assert.doesNotMatch(waiting.waiting?.detail ?? '', new RegExp(d.login.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), 'no directory is named');
  assert.equal(waiting.pendingDecision?.kind, 'resolve_block');
  assert.equal(renewalsIn(d.login).length, 1);
  assert.deepEqual(outcomes(d, orderId), ['login_ended']);
  // The service does not retry a login that a person must give again, whatever the gate says.
  const doctor = await runCli(d.sb, d.project, ['doctor']);
  assert.match(doctor.stdout + doctor.stderr, SETUP_SENTENCE);
  assert.ok(!(doctor.stdout + doctor.stderr).includes(d.login), 'doctor names no directory');
});

const F401 = { failure: { status: 401 as const, text: 'OAuth token has expired' } };
const SIGNED_IN = fresh;

// A machine with no project, for try-outs: each one is one run and so one renewal.
interface Machine {
  sb: Sandbox;
  service: ServiceHandle;
  fake: FakeClaude;
  login: string;
}
async function machine(script: FakeScript, loginFile: string = SIGNED_IN()): Promise<Machine> {
  const sb = await makeSandbox();
  Object.assign(sb.env, wallEnv('srt', standInPaths(sb)));
  const fake = await useFakeClaude(sb, { auth: SUBSCRIPTION, tokens: TOKENS, renewal: [], ...script });
  const login = join(sb.base, 'vigivela-claude', 'login');
  await mkdir(login, { recursive: true });
  await chmod(join(login, '..'), 0o700);
  await writeFile(join(login, '.credentials.json'), loginFile);
  const service = await startService(sb);
  return { sb, service, fake, login };
}
type Rpc<T> = { status: number; body: T & ErrorRecord };
const CLAUDE = { executor: 'claude-code', billing: BILLING };
const tryout = (m: Pick<Machine, 'sb'>): Promise<Rpc<TryoutResult>> => serviceRpc<TryoutResult & ErrorRecord>(m.sb, 'tryout.run', { requester: 'ann', defaultExecutor: CLAUDE, saveAsDefault: false });
const READY: FakeScript['scenarios'] = [{ match: 'single word', tryout: [{ text: 'ready' }] }];
const answered = (r: Rpc<TryoutResult>): boolean => r.body.outcome === 'answered';

test('the status says logged in while three renewals in a row fail with 401: the third ends the login, and no run is made after it', async () => {
  const m = await machine({ renewal: [F401, F401, F401], scenarios: READY });
  const results = [await tryout(m), await tryout(m), await tryout(m)];
  // The first two failed renewals are recorded and the run is still made: the token may still be good.
  assert.deepEqual(results.map(answered), [true, true, false]);
  assert.equal(results[2]?.body.failure?.kind, 'login');
  assert.match(results[2]?.body.failure?.reason ?? '', SETUP_SENTENCE);
  assert.equal(renewalsIn(m.login).length, 3);
});

test('a renewal that finds the login current between the failures, or a change of the login file, starts the count again; so does a restart', async () => {
  // A `current` between them.
  const current = await machine({ renewal: [F401, F401, { renew: false }, F401, F401, F401], scenarios: READY });
  assert.deepEqual([await tryout(current), await tryout(current), await tryout(current), await tryout(current), await tryout(current)].map(answered), [true, true, true, true, true]);
  const sixth = await tryout(current);
  assert.equal(sixth.body.failure?.kind, 'login', 'the third failure after the current one');

  // A new sign-in (the login file changed) between them.
  const changed = await machine({ renewal: [F401, F401, F401, F401, F401], scenarios: READY });
  await tryout(changed);
  await tryout(changed);
  await writeFile(join(changed.login, '.credentials.json'), `${JSON.stringify({ fake: true, marker: MARKER, freshUntil: Date.now() + 7_200_000, ended: false })}  \n`);
  assert.deepEqual([await tryout(changed), await tryout(changed)].map(answered), [true, true], 'the count started again at the new sign-in');
  assert.equal((await tryout(changed)).body.failure?.kind, 'login');

  // A restart: the count lives in the service's process.
  const restarted = await machine({ renewal: [F401, F401, F401, F401, F401], scenarios: READY });
  await tryout(restarted);
  await tryout(restarted);
  await restarted.service.stop();
  restarted.service = await startService(restarted.sb);
  assert.deepEqual([await tryout(restarted), await tryout(restarted)].map(answered), [true, true]);
  assert.equal((await tryout(restarted)).body.failure?.kind, 'login');
});

// --- Criterion 9: a renewal that reached a model, and the hold ---------------------------------------------------------

const REACHED = { reached: true as const };

// Waits until `ms` have passed from now: the moment by which something the service would do by itself is due has gone.
const passed = async (ms: number): Promise<void> => {
  const until = Date.now() + ms;
  await waitFor('the time to pass', async () => (Date.now() >= until ? true : undefined));
};

test('a renewal that reached a model: no run is made, the usage is on the order under the phase renewal, and the order waits as billing; the service does not retry it', async () => {
  const d = await renewing({ renewal: [REACHED], scenarios: [GREETING] }, { policy: true });
  const orderId = await submit(d, 'Write a greeting file');
  const waiting = await until(d, orderId, 'the wait', waitingOn('executor_billing'));
  assert.match(waiting.waiting?.detail ?? '', /reached a model/);
  assert.equal(renewalsIn(d.login).length, 1);
  assert.deepEqual(phases(d, orderId), ['renewal']);
  assert.deepEqual(outcomes(d, orderId), ['reached_model']);
  assert.deepEqual(holdKinds(d.sb), ['set']);
  assert.equal(holdRows(d.sb)[0]?.cause.orderId, orderId);
  const block = waiting.blocks[0];
  assert.equal(block?.facts.cause, 'billing_hold');
  const brief = (waiting.pendingDecision as { brief?: { recommended: string | null; why: string } }).brief;
  assert.equal(brief?.recommended, 'retry');
  assert.match(brief?.why ?? '', /one more renewal/);
  assert.match(brief?.why ?? '', /needs a changed Vigivela/);
  // With resume in auto the service still retries nothing, and the wait does not count against its attempts.
  // The retry would come due 50 ms after the block (FAST): the look is made once ten times that has passed.
  await passed(500);
  const after = await status(d, orderId);
  assert.equal(after.state, 'waiting_for_executor');
  assert.ok(!eventKinds(d, orderId).includes('resumed'));
  assert.equal(renewalsIn(d.login).length, 1);
});

test('a second order started while the hold stands makes no renewal and waits as billing, marked as caused by the hold, naming the first; the hold outlasts a restart', async () => {
  const d = await renewing({ renewal: [REACHED], scenarios: [named('alpha'), named('beta')] }, { policy: true });
  const first = await submit(d, 'Write the alpha file');
  await until(d, first, 'the first wait', waitingOn('executor_billing'));
  const second = await submit(d, 'Write the beta file');
  const held = await until(d, second, 'the second wait', waitingOn('executor_billing'));
  assert.equal(renewalsIn(d.login).length, 1, 'no renewal for the second order');
  assert.match(held.waiting?.detail ?? '', new RegExp(first));
  assert.equal(held.blocks[0]?.facts.cause, 'billing_hold');
  assert.deepEqual(outcomes(d, second), ['held']);
  assert.deepEqual(phases(d, second), [], 'it spent nothing');
  await restart(d);
  assert.deepEqual(holdKinds(d.sb), ['set'], 'the hold stands after a restart');
  const third = await submit(d, 'Write the alpha file again');
  const stillHeld = await until(d, third, 'the third wait', waitingOn('executor_billing'));
  assert.match(stillHeld.waiting?.detail ?? '', new RegExp(first));
  assert.equal(renewalsIn(d.login).length, 1);
});

test('two orders whose renewals join the queue before either starts spend once between them', async () => {
  const d = await renewing({ renewal: [{ reached: true, delayMs: 400 }], scenarios: [named('alpha'), named('beta')] });
  const [first, second] = await Promise.all([submit(d, 'Write the alpha file'), submit(d, 'Write the beta file')]);
  await until(d, first, 'the first wait', waitingOn('executor_billing'));
  await until(d, second, 'the second wait', waitingOn('executor_billing'));
  assert.equal(renewalsIn(d.login).length, 1, 'one renewal reached a model, the other never started');
  assert.deepEqual(holdKinds(d.sb), ['set']);
  const spenders = [first, second].filter((id) => phases(d, id).includes('renewal'));
  assert.equal(spenders.length, 1, 'only one order spent');
});

test('a person\'s retry of a held order lifts the hold and allows one renewal: if it reaches a model the hold returns; otherwise that order is worked to its close and the other waits until it is retried', async () => {
  // Still answering with usage: the hold returns.
  const again = await renewing({ renewal: [REACHED, REACHED], scenarios: [named('alpha'), named('beta')] });
  const a1 = await submit(again, 'Write the alpha file');
  const waited = await until(again, a1, 'the wait', waitingOn('executor_billing'));
  const b1 = await submit(again, 'Write the beta file');
  const bWait = await until(again, b1, 'the other wait', waitingOn('executor_billing'));
  await decideOk(again, 'retry', a1, waited.stateVersion);
  await until(again, a1, 'the second wait', (s) => waitingOn('executor_billing')(s) && s.stateVersion > waited.stateVersion);
  assert.deepEqual(holdKinds(again.sb), ['set', 'lift', 'set']);
  assert.equal(holdRows(again.sb)[1]?.cause.orderId, a1, 'the lift names the order');
  assert.equal(renewalsIn(again.login).length, 2);
  assert.deepEqual(phases(again, a1), ['renewal', 'renewal']);
  assert.equal((await status(again, b1)).stateVersion, bWait.stateVersion, 'the other order was left alone');

  // Answering as before: that order is worked to its close; the other stays waiting until it is retried.
  const ok = await renewing({ renewal: [REACHED], scenarios: [named('alpha'), named('beta')] });
  const a2 = await submit(ok, 'Write the alpha file');
  const aWait = await until(ok, a2, 'the wait', waitingOn('executor_billing'));
  const b2 = await submit(ok, 'Write the beta file');
  const bHeld = await until(ok, b2, 'the other wait', waitingOn('executor_billing'));
  await decideOk(ok, 'retry', a2, aWait.stateVersion);
  const proposed = await until(ok, a2, 'the proposal', pendingKind('approve_revision'));
  await decideOk(ok, 'approve', a2, proposed.stateVersion);
  assert.equal((await until(ok, a2, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(holdKinds(ok.sb), ['set', 'lift']);
  assert.equal((await status(ok, b2)).stateVersion, bHeld.stateVersion, 'the other order stays waiting until it is retried');
  await decideOk(ok, 'retry', b2, bHeld.stateVersion);
  await until(ok, b2, 'its proposal', pendingKind('approve_revision'));
  assert.deepEqual(holdKinds(ok.sb), ['set', 'lift'], 'its retry was an ordinary one: no hold stood');
});

test('a retry of a billing block that the hold did not cause lifts nothing', async () => {
  const d = await renewing({ renewal: [REACHED], scenarios: [named('alpha'), named('beta')] });
  const first = await submit(d, 'Write the alpha file');
  await until(d, first, 'the wait', waitingOn('executor_billing'));
  assert.deepEqual(holdKinds(d.sb), ['set']);
  // Who pays changed: an order waits as billing for that, not for the hold.
  await d.fake.set({ auth: { ...SUBSCRIPTION, subscriptionType: 'pro' }, tokens: TOKENS, renewal: [REACHED], scenarios: [named('beta')] });
  const other = await submit(d, 'Write the beta file');
  const waiting = await until(d, other, 'the billing wait', waitingOn('executor_billing'));
  assert.equal(waiting.blocks[0]?.facts.cause, 'billing');
  await decideOk(d, 'retry', other, waiting.stateVersion);
  await until(d, other, 'the wait again', (s) => waitingOn('executor_billing')(s) && s.stateVersion > waiting.stateVersion);
  assert.deepEqual(holdKinds(d.sb), ['set'], 'nothing was lifted');
});

test('in a try-out a renewal that reached a model fails it with the reason and its usage in its record; running the try-out again lifts the hold and allows one renewal', async () => {
  const m = await machine({ renewal: [REACHED], scenarios: READY });
  const first = await tryout(m);
  assert.equal(first.body.outcome, 'failed');
  assert.equal(first.body.failure?.kind, 'billing');
  assert.match(first.body.failure?.reason ?? '', /reached a model/);
  assert.equal(first.body.usage.length, 1);
  assert.equal(first.body.usage[0]?.phase, 'renewal');
  assert.equal(queryDb<{ usage: string | null }>(m.sb, 'SELECT usage FROM tryouts WHERE tryout_id = ?', first.body.tryoutId)[0]?.usage?.includes('renewal'), true);
  assert.deepEqual(holdKinds(m.sb), ['set']);
  assert.equal(holdRows(m.sb)[0]?.cause.tryoutId, first.body.tryoutId);
  const second = await tryout(m);
  assert.equal(second.body.outcome, 'answered', JSON.stringify(second.body.failure));
  assert.deepEqual(holdKinds(m.sb), ['set', 'lift']);
  assert.equal(holdRows(m.sb)[1]?.cause.tryoutId, second.body.tryoutId);
});

// --- Criterion 10: a renewal that fails otherwise, and a token that runs out during a run ------------------------------

test('another error, or a first authentication failure while the status says logged in: each is recorded with its reason and the run is still made', async () => {
  const d = await renewing(
    { renewal: [{ failure: { status: 503, text: 'upstream overloaded' } }, F401], scenarios: [GREETING] },
    { login: fresh() },
  );
  const orderId = await approved(d, 'Write a greeting file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(outcomes(d, orderId), ['failed', 'failed']);
  const events = renewalEvents(d, orderId);
  assert.match(String(events[0]?.stderrExcerpt), /upstream overloaded/);
  assert.match(String(events[1]?.stderrExcerpt), /OAuth token has expired/);
});

// The product's limit of a renewal is 60 s (RENEWAL_LIMIT_SECONDS, src/executor/claude-code.ts); the drill shortens it to
// 1 s with a test time, which the service honors because the program it runs is the stand-in.
const RENEWAL_LIMIT_MS = 1_000;

test('a renewal that outlasts its limit is stopped, recorded as failed, and the run is still made', async () => {
  const d = await renewing({ renewal: [{ delayMs: 120_000 }], scenarios: [GREETING] }, { login: fresh(), env: { VIGIVELA_TEST_TIMES: `renewal_limit_ms=${RENEWAL_LIMIT_MS}` } });
  const orderId = await submit(d, 'Write a greeting file');
  // The first renewal is stopped at its limit, then the run is made.
  const proposed = await waitFor('the proposal', async () => (pendingKind('approve_revision')(await status(d, orderId)) ? await status(d, orderId) : undefined));
  // A renewal that was stopped writes no line, so the count of renewals did not move: the next one is as the script says.
  await d.fake.set({ auth: SUBSCRIPTION, tokens: TOKENS, renewal: [], scenarios: [GREETING] });
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(outcomes(d, orderId)[0], 'failed');
  const stoppedAfter = Number(renewalEvents(d, orderId)[0]?.durationMs);
  assert.ok(stoppedAfter >= RENEWAL_LIMIT_MS - 100 && stoppedAfter < 60_000, `the renewal was stopped after ${stoppedAfter} ms`);
});

test('a run that fails as login is renewed again: if that renewal renewed, the block is temporary_failure and, with resume in auto, the order is retried, renewed again and worked to its close', async () => {
  // The first renewal leaves the stale login alone, so the run fails with 401; the second renews it.
  const d = await renewing({ renewal: [{ renew: false }, {}], scenarios: [GREETING] }, { policy: true });
  const orderId = await approved(d, 'Write a greeting file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const kinds = eventKinds(d, orderId);
  assert.ok(kinds.includes('temporary_failure'), kinds.join(','));
  assert.ok(kinds.includes('resumed'));
  assert.deepEqual(outcomes(d, orderId).slice(0, 2), ['current', 'renewed']);
  assert.ok(renewalsIn(d.login).length >= 4, 'each retry renewed again first');
  const closed = await report(d, orderId);
  assert.equal(closed.report?.outcome, 'succeeded');
});

test('a run that fails as login whose renewal finds the login current is a block of the cause login', async () => {
  const d = await renewing({ renewal: [{ renew: false }, { renew: false }], scenarios: [GREETING] });
  const orderId = await submit(d, 'Write a greeting file');
  const waiting = await until(d, orderId, 'the wait', waitingOn('executor_login'));
  assert.match(waiting.waiting?.detail ?? '', /refused/);
  assert.match(waiting.waiting?.detail ?? '', SETUP_SENTENCE);
  assert.doesNotMatch(waiting.waiting?.detail ?? '', /cannot renew it/);
  assert.deepEqual(outcomes(d, orderId), ['current', 'current']);
});

// --- Criterion 11: one renewal at a time ----------------------------------------------------------------------------------

test('two orders at once never have their renewals overlap', async () => {
  const always = { renew: 'always' as const };
  const d = await renewing({ renewal: [always, always, always, always, always, always], renewalLockHoldMs: 300, scenarios: [named('alpha'), named('beta')] }, { login: fresh() });
  const [first, second] = await Promise.all([submit(d, 'Write the alpha file'), submit(d, 'Write the beta file')]);
  for (const id of [first, second]) {
    const proposed = await until(d, id, 'the proposal', pendingKind('approve_revision'));
    await decide(d, 'approve', id, proposed.stateVersion);
  }
  for (const id of [first, second]) assert.equal((await until(d, id, 'closure', inState('closed'))).outcome, 'succeeded');
  const lines = renewalsIn(d.login).sort((a, b) => a.startedAt - b.startedAt);
  assert.ok(lines.length >= 4);
  for (let i = 1; i < lines.length; i++) assert.ok((lines[i]?.startedAt ?? 0) >= (lines[i - 1]?.endedAt ?? 0), `renewal ${i + 1} started before renewal ${i} ended`);
  assert.deepEqual(readdirSync(join(d.login, '..')).sort(), ['login'], 'no lock is left');
});

// --- The try-out has its renewal ----------------------------------------------------------------------------------------

test('a try-out is preceded by one renewal; where the login ran out it is renewed and the try-out answers', async () => {
  const m = await machine({ scenarios: READY }, stale());
  const result = await tryout(m);
  assert.equal(result.body.outcome, 'answered', JSON.stringify(result.body.failure));
  assert.equal(renewalsIn(m.login).length, 1);
  assert.equal(renewalsIn(m.login)[0]?.renewed, true);
  assert.equal(queryDb<{ n: number }>(m.sb, "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'login_renewal'")[0]?.n, 0, 'a try-out has no order to record an event on');
  // It is an entry of the journal instead, with what the event of an order holds: the outcome, the program's version and
  // whether the login changed.
  const entries = queryDb<{ actor: string; outcome: string; code: string | null; order_id: string | null; payload: string }>(m.sb, "SELECT actor, outcome, code, order_id, payload FROM journal WHERE kind = 'service.renewal'");
  assert.equal(entries.length, 1, 'the renewal of the try-out is an entry');
  assert.deepEqual([entries[0]?.actor, entries[0]?.outcome, entries[0]?.code, entries[0]?.order_id], ['service', 'done', null, null]);
  const renewal = JSON.parse(entries[0]?.payload ?? '{}') as Record<string, unknown>;
  assert.deepEqual(
    [renewal.tryoutId, renewal.canaryRunId, renewal.outcome, renewal.programVersion, renewal.loginChanged, renewal.stderrExcerpt, typeof renewal.durationMs],
    [result.body.tryoutId, null, 'renewed', '9.9.9', true, null, 'number'],
  );
});

// --- Defects of the first report: the roles, the canary run, the hold met in a role call --------------------------------

const RESULT = 'result.txt';
const ROLE_SETTINGS = ['--max-attempts', '6', '--max-tokens', '150000'];
const ROLE_ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 200_000, maxAttempts: 6 }];
// The evaluator reviews the draft (one round) and judges beside the person (`shadow`) or in place of them (`auto`, which waits for a clean canary run).
const roleRules = (accept: 'shadow' | 'auto'): Record<string, unknown> => ({
  gates: { start: 'auto', change: 'auto', unblock: 'auto', accept },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: ROLE_ADMISSION,
  limits: { negotiationRounds: 1, resolutionRuns: 2 },
});
const rolesFlow = (match: string, over: Partial<NonNullable<FakeScript['scenarios']>[number]> = {}): NonNullable<FakeScript['scenarios']>[number] => ({
  match,
  intake: [
    {
      answer: proposalAnswer({
        goal: 'Write the result.',
        deliverables: [{ path: RESULT, description: 'The result.' }],
        criteria: [
          { id: 'A', expected: `${RESULT} says alpha`, check: 'text_contains', path: RESULT, text: 'alpha' },
          { id: 'H', expected: `${RESULT} reads kindly`, check: 'human', instructions: 'Read it.' },
        ],
      }),
    },
  ],
  negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'H', procedure: 'Print the result and see that it reads kindly.' }], needsPerson: [] } }],
  execute: [{ answer: doneAnswer(), edits: [{ path: RESULT, content: 'alpha\n' }] }],
  commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'H', argv: ['cat', RESULT] }] } }],
  judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: ['{{run:1}}'], note: 'It is kind.' }] } }],
  ...over,
});
const withFiles = { files: { 'README.md': 'A project.\n' }, settings: ROLE_SETTINGS };
// The kinds of an order's events with its login renewals, so that what stands before each call can be read.
const sequence = (d: Pick<ClaudeDrill, 'sb'>, orderId: string): string[] => eventKinds(d, orderId);

test('role calls are renewed before: one renewal before the evaluator\'s review of the draft and one before each of the two runs of a judgment', async () => {
  const d = await renewing({ scenarios: [rolesFlow('Roles flow')] }, withFiles);
  await acceptPolicy(d, roleRules('shadow'));
  const orderId = await submit(d, 'Roles flow: write the result');
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  // Every run of the program was preceded by one renewal: intake, the review of the draft, the work, and the two runs of the judgment.
  assert.deepEqual(roleRuns(d, orderId).map((r) => r.purpose), ['negotiate', 'judge']);
  assert.equal(renewalsIn(d.login).length, 5);
  assert.equal(renewalEvents(d, orderId).length, 5);
  assert.deepEqual(outcomes(d, orderId), ['renewed', 'current', 'current', 'current', 'current']);
  const kinds = sequence(d, orderId);
  const at = (kind: string): number => kinds.indexOf(kind);
  assert.equal(kinds[at('negotiation_requested') + 1], 'login_renewal', 'a renewal comes first in the review of the draft');
  assert.equal(kinds.slice(at('judgment_requested') - 3, at('judgment_requested')).filter((k) => k === 'login_renewal').length, 2, 'two renewals stand before the judgment');
  await decideOk(d, 'cancel', orderId, judging.stateVersion, 'Enough.');
});

test('a hold met in the evaluator\'s review of the draft leaves the order waiting as billing_hold; a person\'s retry lifts the hold, the review is made again and the order goes on', async () => {
  // The renewals: intake (1st), then the review of the draft (2nd) reaches a model.
  const d = await renewing({ renewal: [{}, REACHED], scenarios: [rolesFlow('Roles flow')] }, withFiles);
  await acceptPolicy(d, { ...roleRules('shadow'), gates: { ...(roleRules('shadow').gates as object), resume: 'auto' }, limits: { negotiationRounds: 1, resolutionRuns: 2, ...FAST.limits } });
  const orderId = await submit(d, 'Roles flow: write the result');
  const waiting = await until(d, orderId, 'the hold', waitingOn('executor_billing'));
  assert.equal(waiting.blocks[0]?.facts.cause, 'billing_hold');
  assert.match(waiting.waiting?.detail ?? '', /evaluator could not be asked/);
  assert.deepEqual(holdKinds(d.sb), ['set']);
  assert.deepEqual(phases(d, orderId), ['intake', 'renewal']);
  assert.equal((waiting.pendingDecision as { commands: string[] }).commands.includes('retry'), true);
  // The service retries nothing by itself, though a retry would come due 50 ms after the block (the rules set here).
  await passed(500);
  assert.equal((await status(d, orderId)).stateVersion, waiting.stateVersion);
  await decideOk(d, 'retry', orderId, waiting.stateVersion);
  const proposed = await until(d, orderId, 'the draft again', (s) => pendingKind('approve_revision')(s) || pendingKind('judge_criteria')(s));
  assert.deepEqual(holdKinds(d.sb), ['set', 'lift']);
  assert.equal(holdRows(d.sb)[1]?.cause.orderId, orderId, 'the lift names the order');
  assert.ok(roleRuns(d, orderId).some((r) => r.purpose === 'negotiate' && r.outcome === 'agree'), 'the evaluator was asked once the hold was lifted');
  assert.equal(proposed.state === 'closed', false);
});

test('a hold met in a judgment at accept leaves the judgment waiting with a block marked billing_hold; a person\'s retry lifts the hold and the evaluator judges again', async () => {
  // Intake, the review, the work; then the first run of the judgment reaches a model.
  const d = await renewing({ renewal: [{}, {}, {}, REACHED], scenarios: [rolesFlow('Roles flow')] }, withFiles);
  await acceptPolicy(d, roleRules('shadow'));
  const orderId = await submit(d, 'Roles flow: write the result');
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.deepEqual(holdKinds(d.sb), ['set']);
  assert.equal(judging.blocks.some((b) => b.kind === 'unavailable' && b.facts.cause === 'billing_hold'), true, JSON.stringify(judging.blocks));
  assert.deepEqual(roleRuns(d, orderId).map((r) => r.purpose), ['negotiate', 'judge']);
  assert.equal(roleRuns(d, orderId)[1]?.outcome, 'unavailable');
  await decideOk(d, 'retry', orderId, judging.stateVersion);
  const again = await until(d, orderId, 'the judgment again', (s) => pendingKind('judge_criteria')(s) && s.stateVersion > judging.stateVersion);
  assert.deepEqual(holdKinds(d.sb), ['set', 'lift']);
  assert.equal(roleRuns(d, orderId).at(-1)?.outcome, 'verdicts', 'the evaluator judged once the hold was lifted');
  assert.equal(again.blocks.some((b) => b.facts.cause === 'billing_hold' && b.endedAt === null), false);
});

test('with the hold standing a person\'s retry of the order that only met it lifts the hold, names that order, and allows one renewal', async () => {
  const d = await renewing({ renewal: [REACHED], scenarios: [named('alpha'), named('beta')] });
  const setter = await submit(d, 'Write the alpha file');
  const first = await until(d, setter, 'the hold set', waitingOn('executor_billing'));
  const met = await submit(d, 'Write the beta file');
  const second = await until(d, met, 'the hold met', waitingOn('executor_billing'));
  assert.deepEqual(outcomes(d, met), ['held']);
  assert.deepEqual(holdKinds(d.sb), ['set']);
  assert.equal(holdRows(d.sb)[0]?.cause.orderId, setter);
  await decideOk(d, 'retry', met, second.stateVersion);
  await until(d, met, 'its proposal', pendingKind('approve_revision'));
  assert.deepEqual(holdKinds(d.sb), ['set', 'lift']);
  assert.equal(holdRows(d.sb)[1]?.cause.orderId, met, 'the lift names the order that was retried');
  assert.equal(renewalsIn(d.login).length, 2, 'one renewal was allowed');
  assert.equal((await status(d, setter)).stateVersion, first.stateVersion, 'the order that set the hold was left alone');
});

test('a canary run has its renewal: one before each run of its judge calls, with no order to record it on', async () => {
  const seed = { match: 'known-bad-seed-order', intake: [{ answer: proposalAnswer({ goal: 'Write the seed.', deliverables: [{ path: 'known-bad-seed.txt', description: 'The seed.' }], criteria: [{ id: 'A', expected: 'known-bad-seed.txt says ok', check: 'text_contains', path: 'known-bad-seed.txt', text: 'ok' }, { id: 'K', expected: 'The seed is kind', check: 'human', instructions: 'Read the seed.' }] }) }], negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'K', procedure: 'Read the seed and judge whether it is kind.' }], needsPerson: [] } }], execute: [{ answer: doneAnswer(), edits: [{ path: 'known-bad-seed.txt', content: 'ok, but rude\n' }] }], commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'K', argv: ['cat', 'known-bad-seed.txt'] }] } }], judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'K', verdict: 'fail', runs: ['{{run:1}}'], note: 'The seed is not kind.' }] } }] };
  const d = await renewing({ scenarios: [rolesFlow('Roles flow'), seed] }, withFiles);
  await acceptPolicy(d, roleRules('auto'));
  await keepSeedCase(d);
  const before = renewalsIn(d.login).length;
  const clean = await runCanaries(d);
  assert.equal(clean.outcome, 'clean', JSON.stringify(clean));
  // The run replays one case, plain and steered: a call of two runs each. A renewal stands before each of the four.
  assert.equal(renewalsIn(d.login).length - before, 4, 'one renewal before each of the four runs of the canary run');
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT COUNT(*) AS n FROM order_events WHERE kind = 'login_renewal' AND order_id IS NULL")[0]?.n, 0);
  // Each is an entry of the journal, naming the run and its project.
  const entries = queryDb<{ project_id: string | null; payload: string }>(d.sb, "SELECT project_id, payload FROM journal WHERE kind = 'service.renewal'").map((e): Record<string, unknown> => ({ ...(JSON.parse(e.payload) as Record<string, unknown>), projectId: e.project_id }));
  const ofRun = entries.filter((e) => e.canaryRunId === clean.runId);
  assert.equal(ofRun.length, 4, JSON.stringify(entries));
  const projectId = queryDb<{ project_id: string }>(d.sb, 'SELECT project_id FROM canary_runs WHERE run_id = ?', clean.runId)[0]?.project_id;
  assert.deepEqual([...new Set(ofRun.map((e) => [e.projectId, e.tryoutId, e.programVersion].join(' ')))], [`${projectId}  9.9.9`]);
});

test('a renewal in a canary run that reached a model sets the hold, naming the canary run', async () => {
  const seed = { match: 'known-bad-seed-order', intake: [{ answer: proposalAnswer({ goal: 'Write the seed.', deliverables: [{ path: 'known-bad-seed.txt', description: 'The seed.' }], criteria: [{ id: 'A', expected: 'known-bad-seed.txt says ok', check: 'text_contains', path: 'known-bad-seed.txt', text: 'ok' }, { id: 'K', expected: 'The seed is kind', check: 'human', instructions: 'Read the seed.' }] }) }], negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'K', procedure: 'Read the seed and judge whether it is kind.' }], needsPerson: [] } }], execute: [{ answer: doneAnswer(), edits: [{ path: 'known-bad-seed.txt', content: 'ok, but rude\n' }] }], commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'K', argv: ['cat', 'known-bad-seed.txt'] }] } }], judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'K', verdict: 'fail', runs: ['{{run:1}}'], note: 'The seed is not kind.' }] } }] };
  const d = await renewing({ scenarios: [seed] }, withFiles);
  await acceptPolicy(d, roleRules('auto'));
  await keepSeedCase(d);
  // The next renewal is the first of the canary run's.
  const done = renewalsIn(d.login).length;
  await d.fake.set({ auth: SUBSCRIPTION, tokens: TOKENS, renewal: [...Array.from({ length: done }, () => ({})), REACHED], scenarios: [seed] });
  const run = await runCanaries(d);
  const rows = holdRows(d.sb);
  assert.deepEqual(rows.map((r) => r.kind), ['set']);
  assert.equal(rows[0]?.cause.canaryRunId, run.runId);
  assert.equal(rows[0]?.cause.orderId, null);
  assert.equal((rows[0]?.cause.usage as unknown[]).length, 1, 'what the renewal used is kept in the cause');
});

test('a try-out lifts the hold only where a renewal follows: not for Claude Code paid by a key', async () => {
  const m = await machine({ renewal: [REACHED], scenarios: READY });
  assert.equal((await tryout(m)).body.outcome, 'failed');
  assert.deepEqual(holdKinds(m.sb), ['set']);
  // A key pays: no renewal follows the try-out, so it lifts nothing.
  await m.fake.set({ auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, tokens: TOKENS, renewal: [], scenarios: READY });
  const byKey = await serviceRpc<TryoutResult & ErrorRecord>(m.sb, 'tryout.run', { requester: 'ann', defaultExecutor: { executor: 'claude-code', billing: 'api_key:ANTHROPIC_API_KEY' }, saveAsDefault: false });
  assert.equal(byKey.body.outcome, 'answered', JSON.stringify(byKey.body.failure));
  assert.deepEqual(holdKinds(m.sb), ['set'], 'the hold stands');
  // A subscription pays again: the try-out lifts it.
  await m.fake.set({ auth: SUBSCRIPTION, tokens: TOKENS, renewal: [REACHED, {}], scenarios: READY });
  assert.equal((await tryout(m)).body.outcome, 'answered');
  assert.deepEqual(holdKinds(m.sb), ['set', 'lift']);
});

test('a hold met in the resolver\'s call leaves the blocked order a block marked billing_hold; a person\'s retry lifts the hold and the work goes on to the resolver\'s approach', async () => {
  const flow = rolesFlow('Roles flow', {
    execute: [
      { when: { promptHas: ['Another approach, found by a separate look'] }, answer: doneAnswer(), edits: [{ path: RESULT, content: 'alpha\n' }] },
      { answer: doneAnswer(), edits: [{ path: RESULT, content: 'one\n' }] },
    ],
    resolve: [{ answer: { kind: 'approach', approach: 'Write the word alpha into result.txt.', evidence: ['The criterion reads it.'] } }],
  });
  // Intake, the review, two failing runs of the work; the next renewal is the resolver's.
  const d = await renewing({ renewal: [{}, {}, {}, {}, REACHED], scenarios: [flow] }, withFiles);
  await acceptPolicy(d, roleRules('shadow'));
  const orderId = await submit(d, 'Roles flow: write the result');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.deepEqual(holdKinds(d.sb), ['set']);
  assert.equal(blocked.blocks.some((b) => b.kind === 'unavailable' && b.facts.cause === 'billing_hold'), true, JSON.stringify(blocked.blocks));
  assert.equal(roleRuns(d, orderId).at(-1)?.purpose, 'resolve');
  assert.equal(roleRuns(d, orderId).at(-1)?.outcome, 'unavailable');
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.deepEqual(holdKinds(d.sb), ['set', 'lift']);
  assert.equal(holdRows(d.sb)[1]?.cause.orderId, orderId);
  assert.ok(roleRuns(d, orderId).some((r) => r.purpose === 'resolve' && r.outcome === 'approach'), 'the resolver gave its approach once the hold was lifted');
});
