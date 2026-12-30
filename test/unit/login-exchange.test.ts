// The exchange of Vigivela's own login of Claude Code, at the lowest level (spec section 5, slice 4a): the repair of the
// files that a service which ended in between leaves, the new place and its check, the comparison of payers, the
// reservation and its lapse, and the refusal while a Claude Code program runs. The files are made-up; nothing here starts a
// program. The planted word is in every login written, and no record or message may hold it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { giveUpOnce, interruptWords, wentOnWords } from '../../src/cli/login.ts';
import { LOGGED_OUT_WORDS, LOGOUT_ASK, logoutInterruptWords, ordersWaitWords } from '../../src/cli/logout.ts';
import { LOGIN_ENDINGS, parseLoginCancelParams } from '../../src/core/protocol.ts';
import { accountFingerprint } from '../../src/core/paths.ts';
import { retryBySignIn } from '../../src/engine/login-retries.ts';
import { Turns } from '../../src/engine/turns.ts';
import type { ClaudeCodeHost } from '../../src/executor/claude-code.ts';
import { DEFAULT_CALL_TIMEOUT_SECONDS } from '../../src/service/executors.ts';
import { LoginExchanger, LogoutRunner, cancelFacts, checkNewLogin, finishExchange, longestCallSeconds, makeNewPlace, newPlaceOf, payerDifferences, repairLoginExchange, type ExchangePoint } from '../../src/service/login.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { listEvents } from '../../src/store/engine.ts';
import { insertExecutorChoice } from '../../src/store/executors.ts';
import { insertEntry, listEntries } from '../../src/store/journal.ts';
import { insertWanted, listExchanges, markRenamed, openExchange } from '../../src/store/login-exchanges.ts';
import { getOrderById } from '../../src/store/orders.ts';
import { seedOrder, seedProject } from '../helpers/waiting-orders.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const PLANTED = 'planted-word-in-the-login';
const now = (): string => '2026-12-21T10:00:00.000Z';
const FORMER = `{"marker":"${PLANTED}-former"}\n`;
const FRESH = `{"marker":"${PLANTED}-new"}\n`;

interface Place {
  base: string;
  loginDir: string;
  newPlace: string;
  db: Database;
}

async function place(): Promise<Place> {
  const base = await makeTempDir('vgv-lgx-');
  const loginDir = join(base, 'vigivela-claude', 'login');
  mkdirSync(join(base, 'vigivela-claude'), { recursive: true, mode: 0o700 });
  return { base, loginDir, newPlace: newPlaceOf(loginDir), db: openDatabase(join(base, 'test.db')) };
}

const writeLoginAt = (dir: string, text: string): void => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, '.credentials.json'), text);
};
const textAt = (dir: string): string | null => (existsSync(join(dir, '.credentials.json')) ? readFileSync(join(dir, '.credentials.json'), 'utf8') : null);

test('the new place lies beside the directory around the login, named after it with -new', async () => {
  const p = await place();
  assert.equal(p.newPlace, join(p.base, 'vigivela-claude-new'));
});

// --- The repair at the start: one function, one test for each state ----------------------------------------

test('repair: former and no login: the former is put back, the new login cleared, the exchange failed', async () => {
  const p = await place();
  writeLoginAt(join(p.newPlace, 'former'), FORMER);
  writeLoginAt(join(p.newPlace, 'login'), FRESH);
  const id = insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'restored');
  assert.equal(textAt(p.loginDir), FORMER);
  assert.equal(existsSync(p.newPlace), false, 'the new login is cleared too');
  assert.deepEqual(listExchanges(p.db).map((e) => [e.exchangeId, e.state]), [[id, 'failed']]);
});

test('repair: former and a login: the former is deleted, and the exchange is recorded as renamed and left open for its retries', async () => {
  const p = await place();
  writeLoginAt(p.loginDir, FRESH);
  writeLoginAt(join(p.newPlace, 'former'), FORMER);
  const id = insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'finished');
  assert.equal(textAt(p.loginDir), FRESH);
  assert.equal(existsSync(p.newPlace), false);
  const [row] = listExchanges(p.db);
  assert.deepEqual([row?.exchangeId, row?.state, row?.endedAt], [id, 'renamed', null]);
  assert.equal(openExchange(p.db)?.exchangeId, id, 'it stays open until its retries close it (finishExchange)');
  assert.equal(finishExchange(p.db, now, () => {}, { onlyRenamed: true })?.exchangeId, id);
  assert.deepEqual(listExchanges(p.db).map((e) => e.state), ['done']);
});

test('repair: a login in the new place and no former: it is cleared and the exchange is recorded as not made', async () => {
  const p = await place();
  writeLoginAt(p.loginDir, FORMER);
  writeLoginAt(join(p.newPlace, 'login'), FRESH);
  insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'cleared');
  assert.equal(textAt(p.loginDir), FORMER, 'the login in force is untouched');
  assert.equal(existsSync(p.newPlace), false);
  assert.deepEqual(listExchanges(p.db).map((e) => e.state), ['failed']);
});

test('repair: nothing in the new place, a login in its own and an exchange not finished: it was made, in both open states', async () => {
  for (const state of ['wanted', 'renamed'] as const) {
    const p = await place();
    writeLoginAt(p.loginDir, FRESH);
    mkdirSync(p.newPlace, { mode: 0o700 });
    const id = insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
    if (state === 'renamed') markRenamed(p.db, id);
    assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'completed');
    assert.equal(textAt(p.loginDir), FRESH);
    assert.deepEqual(listExchanges(p.db).map((e) => e.state), ['renamed'], 'counted as made; its retries are made after the engine has started, and close it');
    finishExchange(p.db, now, () => {}, { onlyRenamed: true });
    assert.deepEqual(listExchanges(p.db).map((e) => e.state), ['done']);
  }
});

test('repair: a first sign-in cut off after its one rename is made too; with no login at all an open exchange has failed', async () => {
  const p = await place();
  writeLoginAt(p.loginDir, FRESH);
  insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'completed');
  const q = await place();
  insertWanted(q.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  assert.equal(repairLoginExchange(q.db, q.loginDir, q.newPlace, now), 'abandoned');
  assert.deepEqual(listExchanges(q.db).map((e) => e.state), ['failed']);
});

test('repair: nothing to repair changes nothing; a finished exchange is never changed again', async () => {
  const p = await place();
  writeLoginAt(p.loginDir, FORMER);
  assert.equal(repairLoginExchange(p.db, p.loginDir, p.newPlace, now), 'nothing');
  assert.equal(textAt(p.loginDir), FORMER);
  const id = insertWanted(p.db, { who: 'person:ray', payer: 'subscription:max', at: now() });
  repairLoginExchange(p.db, p.loginDir, p.newPlace, now);
  finishExchange(p.db, now, () => {}, { onlyRenamed: true });
  assert.equal(openExchange(p.db), undefined);
  assert.throws(() => p.db.run("UPDATE login_exchanges SET state = 'failed' WHERE exchange_id = ?", [id]), /kept as it was/);
  assert.throws(() => p.db.run('DELETE FROM login_exchanges'), /kept/);
  assert.equal(JSON.stringify(listExchanges(p.db)).includes(PLANTED), false, 'no login is in a record');
});

// --- The new place and its check ----------------------------------------------------------------------------

test('the new place is made anew, private, and what an earlier sign-in left there is gone; another file system is refused before any sign-in', async () => {
  const p = await place();
  writeLoginAt(join(p.newPlace, 'login'), FRESH);
  const made = makeNewPlace(p.loginDir);
  assert.ok(made.ok);
  assert.equal(made.ok && made.dir, join(p.newPlace, 'login'));
  assert.deepEqual(readdirSync(p.newPlace), []);
  assert.equal(readdirSync(p.newPlace).length, 0);
  const refused = makeNewPlace(p.loginDir, { deviceOf: (path) => (path === p.newPlace ? 1 : 2) });
  assert.equal(refused.ok, false);
  assert.equal(existsSync(p.newPlace), false, 'a refused place is not left behind');
  assert.ok(!(refused.ok === false && refused.reason.includes(p.base)), 'the reason names no directory');
});

test('the check of the new place: a real login directory with its file, and nothing else but the program\'s lock', async () => {
  const p = await place();
  assert.ok(makeNewPlace(p.loginDir).ok);
  assert.equal(checkNewLogin(p.newPlace).ok, false, 'no login yet');
  writeLoginAt(join(p.newPlace, 'login'), FRESH);
  assert.equal(checkNewLogin(p.newPlace).ok, true);
  mkdirSync(join(p.newPlace, 'login.lock'));
  assert.equal(checkNewLogin(p.newPlace).ok, true, 'the program\'s lock is allowed');
  writeFileSync(join(p.newPlace, 'stranger'), 'x');
  assert.equal(checkNewLogin(p.newPlace).ok, false);
  writeFileSync(join(p.newPlace, 'stranger'), PLANTED);
  const said = checkNewLogin(p.newPlace);
  assert.equal(JSON.stringify(said).includes(PLANTED), false);
  const q = await place();
  assert.ok(makeNewPlace(q.loginDir).ok);
  mkdirSync(join(q.newPlace, 'login'));
  assert.equal(checkNewLogin(q.newPlace).ok, false, 'a directory with no login file is refused');
  writeFileSync(join(q.base, 'elsewhere'), FRESH);
  symlinkSync(join(q.base, 'elsewhere'), join(q.newPlace, 'login', '.credentials.json'));
  assert.equal(checkNewLogin(q.newPlace).ok, false, 'a link is no login file');
  chmodSync(q.newPlace, 0o755);
  assert.equal(checkNewLogin(q.newPlace).ok, false, 'a place that is not private is refused');
});

// --- Who pays -------------------------------------------------------------------------------------------------

test('the payer is compared whole with each Claude Code project\'s agreed payer and with the machine\'s default', () => {
  const projects = [
    { projectId: 'prj_a', root: '/a', executor: 'claude-code', billingSource: 'subscription:max' },
    { projectId: 'prj_b', root: '/b', executor: 'claude-code', billingSource: 'subscription:pro' },
    { projectId: 'prj_c', root: '/c', executor: 'model-api', billingSource: 'api_key:X' },
    { projectId: 'prj_d', root: '/d', executor: 'claude-code', billingSource: 'subscription:max@bedrock' },
  ];
  assert.deepEqual(payerDifferences('subscription:max', [], null), []);
  assert.deepEqual(
    payerDifferences('subscription:max', projects, { executor: 'claude-code', billingSource: 'subscription:max' }).map((d) => [d.kind, d.root, d.agreed]),
    [['project', '/b', 'subscription:pro'], ['project', '/d', 'subscription:max@bedrock']],
    'the whole payer is compared; a project of another executor is not asked',
  );
  assert.deepEqual(payerDifferences('subscription:pro', [], { executor: 'claude-code', billingSource: 'subscription:max' }).map((d) => [d.kind, d.agreed]), [['machine', 'subscription:max']]);
  assert.deepEqual(payerDifferences('subscription:pro', [], { executor: 'model-api', billingSource: 'api_key:X' }), [], 'a default of the model API is not a plan');
});

// --- The reservation ------------------------------------------------------------------------------------------

interface Rig {
  p: Place;
  exchanger: LoginExchanger;
  turns: Turns;
  fire: () => void;
  // Fires the timer of the bound on a wanted exchange.
  fireBound: () => void;
  points: ExchangePoint[];
  probed: string[];
  kicked: string[];
  keyPath: string;
  // The fake clock goes on by this many milliseconds.
  tick: (ms: number) => void;
}

const BOUND_MS = 7_000;

// The accounts the stand-in program is signed in to, named by an address that no record may hold; the fake clock the
// exchanger's times come from (the exchange's wait is counted in it).
interface Accounts {
  // The address the login in force is signed in to, and the plan it pays by.
  inForce?: { address: string; plan: string };
  // The address the new login is signed in to.
  fresh?: string;
}
const ADDRESS_A = 'former-person@example.invalid';
const ADDRESS_B = 'other-person@example.invalid';

async function rig(probe: Partial<ClaudeCodeHost> = {}, failAt?: (point: ExchangePoint) => void, accounts: Accounts = {}): Promise<Rig> {
  const p = await place();
  const turns = new Turns();
  const keyPath = join(p.base, 'account-key');
  const addresses = new WeakMap<ClaudeCodeHost, string>();
  let clock = Date.parse('2026-12-21T10:00:00.000Z');
  const timers: { fn: () => void; ms: number }[] = [];
  const points: ExchangePoint[] = [];
  const probed: string[] = [];
  const kicked: string[] = [];
  const exchanger = new LoginExchanger({
    db: p.db,
    now: () => new Date(clock).toISOString(),
    log: () => {},
    loginDir: p.loginDir,
    refused: null,
    turns,
    program: async () => '/bin/claude',
    probe: async (dir) => {
      probed.push(dir);
      const inForce = dir === p.loginDir;
      const host: ClaudeCodeHost = { status: 'ready', program: '/bin/claude', version: '9.9.9', billingSource: inForce && accounts.inForce !== undefined ? accounts.inForce.plan : 'subscription:max', detail: null, ...probe };
      const address = inForce ? accounts.inForce?.address : accounts.fresh;
      if (address !== undefined) addresses.set(host, address);
      return host;
    },
    fingerprintOf: (host) => {
      const address = addresses.get(host);
      return address === undefined ? null : accountFingerprint(address, keyPath);
    },
    kick: (id) => kicked.push(id),
    lapseMs: 60_000,
    boundMs: () => BOUND_MS,
    schedule: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return () => {
        const at = timers.indexOf(timer);
        if (at >= 0) timers.splice(at, 1);
      };
    },
    fault: (point) => {
      points.push(point);
      failAt?.(point);
    },
  });
  return { p, exchanger, turns, fire: () => timers.find((t) => t.ms === 60_000)?.fn(), fireBound: () => timers.find((t) => t.ms === BOUND_MS)?.fn(), points, probed, kicked, keyPath, tick: (ms) => void (clock += ms) };
}

const signedIn = (_r: Rig, dir: string): void => writeLoginAt(dir, FRESH);

test('a reservation lapses after its time without a question, and clears the new place; a question keeps it', async () => {
  const r = await rig();
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  assert.deepEqual(r.exchanger.exchange(held.reservation), { schemaVersion: 1, state: 'holds' });
  r.fire();
  assert.equal(existsSync(r.p.newPlace), false, 'the new place is cleared');
  const ended = r.exchanger.exchange(held.reservation);
  assert.equal(ended.state, 'ended');
  assert.match(ended.state === 'ended' ? ended.reason : '', /lapsed/);
  await assert.rejects(r.exchanger.check(held.reservation), (e: { code?: string }) => e.code === 'claim_obsolete');
  // The place may be reserved again.
  assert.ok((await r.exchanger.prepare()).reservation !== held.reservation);
});

test('a second prepare while one is held gets claim_conflict, and cancel clears the place and frees it', async () => {
  const r = await rig();
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  await assert.rejects(r.exchanger.prepare(), (e: { code?: string }) => e.code === 'claim_conflict');
  assert.equal(r.exchanger.cancel(held.reservation).cancelled, true);
  assert.equal(existsSync(r.p.newPlace), false);
  assert.equal(r.exchanger.cancel(held.reservation).cancelled, false, 'asking twice is safe');
  await r.exchanger.prepare();
});

test('the exchange waits while any Claude Code program runs, is made in the step in which the last ends, and the held starts then go on', async () => {
  const r = await rig();
  writeLoginAt(r.p.loginDir, FORMER);
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  const checked = await r.exchanger.check(held.reservation);
  assert.deepEqual([checked.payer, checked.first, r.probed], ['subscription:max', false, [r.p.loginDir, held.dir]], 'the login in force is looked at once for the record, and the new place for the check');
  const turn = await r.turns.begin('attempt', 'ord_1', 'ord_1');
  assert.deepEqual(r.exchanger.replace(held.reservation, checked.payer, 'ray'), { schemaVersion: 1, state: 'wanted' });
  assert.deepEqual(r.exchanger.exchange(held.reservation), { schemaVersion: 1, state: 'waits', running: ['attempt of order ord_1'] });
  assert.equal(textAt(r.p.loginDir), FORMER, 'nothing was changed yet');
  assert.equal(textAt(join(r.p.newPlace, 'login')), FRESH, 'the new login is kept');
  assert.equal(listExchanges(r.p.db).length, 0, 'a waiting exchange is not recorded');
  // A start meanwhile is held.
  let started = false;
  const next = r.turns.begin('attempt', 'ord_2', 'ord_2').then((t) => ((started = true), t));
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(started, false);
  // A renewal that began inside the turn outlives it, and still keeps the exchange waiting.
  const renewal = await turn.run(async () => r.turns.outside('renewal'));
  turn.end();
  assert.equal(textAt(r.p.loginDir), FORMER, 'a renewal still runs');
  assert.deepEqual(r.exchanger.exchange(held.reservation), { schemaVersion: 1, state: 'waits', running: ['a renewal of the login'] });
  renewal.end();
  assert.equal(textAt(r.p.loginDir), FRESH, 'made in the step in which the last one ended');
  assert.equal(existsSync(r.p.newPlace), false);
  assert.deepEqual(r.exchanger.exchange(held.reservation), { schemaVersion: 1, state: 'done', orders: [], failed: [] });
  assert.equal(started, false, 'the held start waits for the next step, after the renames');
  (await next).end();
  assert.equal(started, true);
  assert.deepEqual(r.points, ['after_record', 'after_first_rename', 'after_second_rename', 'after_delete']);
  const [row] = listExchanges(r.p.db);
  assert.deepEqual([row?.who, row?.payer, row?.state], ['person:ray', 'subscription:max', 'done']);
});

test('a wanted exchange waits as long as the longest call may take, and some calls are given twice the time', async () => {
  const { db } = await place();
  assert.equal(longestCallSeconds(db), 2 * DEFAULT_CALL_TIMEOUT_SECONDS);
  insertExecutorChoice(db, { choiceId: 'exc_long', projectId: seedProject(db, '/p', 'claude-code', 'subscription:max'), executor: 'claude-code', settings: { model: null, billingSource: 'subscription:max', budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 5000 }, chosenBy: 'person:x', chosenAt: '2026-12-21T10:00:00.000Z' });
  assert.equal(longestCallSeconds(db), 10_000);
});

test('a wanted exchange ends as a break-off at the bound, at a cancel and at a lapse: the new place is cleared and the held starts go on', async () => {
  for (const how of ['bound', 'cancel', 'lapse'] as const) {
    const r = await rig();
    writeLoginAt(r.p.loginDir, FORMER);
    const held = await r.exchanger.prepare();
    signedIn(r, held.dir);
    const checked = await r.exchanger.check(held.reservation);
    const turn = await r.turns.begin('role call', 'ord_1', 'ord_1');
    r.exchanger.replace(held.reservation, checked.payer, 'ray');
    const next = r.turns.begin('attempt', 'ord_2', 'ord_2');
    const look = r.turns.counted('look', async () => 'looked');
    if (how === 'bound') r.fireBound();
    else if (how === 'cancel') assert.equal(r.exchanger.cancel(held.reservation).cancelled, true);
    else r.fire();
    assert.equal(textAt(r.p.loginDir), FORMER, how);
    assert.equal(existsSync(r.p.newPlace), false, how);
    const state = r.exchanger.exchange(held.reservation);
    assert.equal(state.state, 'ended', how);
    if (how === 'bound') assert.match(state.state === 'ended' ? state.reason : '', /still running after 7 seconds/);
    (await next).end();
    assert.equal(await look, 'looked', how);
    assert.equal(listExchanges(r.p.db).length, 0, how);
    turn.end();
    assert.equal(r.turns.isWanted(), false, how);
    assert.equal(r.fireBound(), undefined, 'no timer of the bound is left running');
  }
});

test('a payer other than the one checked is refused, an unchecked login is refused, a first sign-in leaves out the first rename', async () => {
  const r = await rig();
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  assert.throws(() => r.exchanger.replace(held.reservation, 'subscription:max', 'ray'), (e: { code?: string }) => e.code === 'invalid_request');
  const checked = await r.exchanger.check(held.reservation);
  assert.equal(checked.first, true);
  assert.throws(() => r.exchanger.replace(held.reservation, 'subscription:pro', 'ray'), (e: { code?: string }) => e.code === 'invalid_request');
  assert.equal(existsSync(r.p.loginDir), false);
  r.exchanger.replace(held.reservation, checked.payer, null);
  assert.equal(textAt(r.p.loginDir), FRESH);
  assert.equal(listExchanges(r.p.db)[0]?.who, 'person:unknown');
});

test('a login the program says is not signed in, or a place with no login file, fails the check, and nothing of a login is in the message', async () => {
  const r = await rig({ status: 'login_required', billingSource: null, detail: 'x' });
  const held = await r.exchanger.prepare();
  await assert.rejects(r.exchanger.check(held.reservation), (e: { code?: string }) => e.code === 'executor_unavailable');
  writeLoginAt(held.dir, FRESH);
  try {
    await r.exchanger.check(held.reservation);
    assert.fail('the program said it was not signed in');
  } catch (error) {
    assert.equal((error as Error).message.includes(PLANTED), false);
    assert.match((error as Error).message, /not signed in/);
  }
});

test('a step that fails says which login is in force: the former before the second rename, the new one after both', async () => {
  for (const [point, word, said] of [
    ['after_first_rename', FORMER, /former login is in force/],
    ['after_second_rename', FRESH, /new login is in force/],
    ['after_delete', FRESH, /new login is in force/],
  ] as const) {
    const r = await rig({}, (p) => {
      if (p === point) throw Object.assign(new Error('x'), { code: 'EIO' });
    });
    writeLoginAt(r.p.loginDir, FORMER);
    const held = await r.exchanger.prepare();
    signedIn(r, held.dir);
    const checked = await r.exchanger.check(held.reservation);
    assert.throws(() => r.exchanger.replace(held.reservation, checked.payer, 'ray'), (e: Error) => said.test(e.message), point);
    assert.equal(textAt(r.p.loginDir), word, point);
    assert.equal(r.exchanger.exchange(held.reservation).state, word === FRESH ? 'done' : 'ended', point);
  }
});

test('the exchange retries the orders that waited, as the person who signed in, closes its record with them, and says which went on', async () => {
  const r = await rig();
  const project = seedProject(r.p.db, '/tmp/p', 'claude-code', 'subscription:max');
  const waiting = seedOrder(r.p.db, project, { cause: 'login' });
  const other = seedOrder(r.p.db, project, { cause: 'question' });
  writeLoginAt(r.p.loginDir, FORMER);
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  const checked = await r.exchanger.check(held.reservation);
  r.exchanger.replace(held.reservation, checked.payer, 'ray');
  assert.deepEqual(r.exchanger.exchange(held.reservation), { schemaVersion: 1, state: 'done', orders: [{ orderId: waiting, projectId: project, root: '/tmp/p' }], failed: [] });
  assert.deepEqual(r.kicked, [waiting]);
  assert.equal(getOrderById(r.p.db, waiting)?.state, 'queued');
  assert.equal(getOrderById(r.p.db, other)?.state, 'waiting_for_person');
  assert.deepEqual(listExchanges(r.p.db).map((e) => [e.who, e.state]), [['person:ray', 'done']]);
});

test('what a Ctrl-C prints is true of where the command was: a cancel before the exchange, none after it is asked for', () => {
  assert.match(interruptWords('preparing'), /Nothing was changed\. A reservation, if one was made, lapses by itself/);
  assert.equal(interruptWords('held'), 'Broken off. Nothing was changed.');
  const after = interruptWords('exchanging');
  assert.doesNotMatch(after, /Nothing was changed/);
  assert.match(after, /goes on in the service/);
});

test('a reservation is given up once: whoever asks second (a Ctrl-C seen after the sign-in ended) waits for that request to be answered', async () => {
  const turn = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  let reservation: string | null = 'res_1';
  const take = (): string | null => {
    const id = reservation;
    reservation = null;
    return id;
  };
  const sent: [string, string][] = [];
  let answer: (() => void) | undefined;
  const giveUp = giveUpOnce<string>(take, (id, ending) => {
    sent.push([id, ending]);
    return new Promise<void>((resolve) => {
      answer = resolve;
    });
  });
  let firstDone = false;
  let secondDone = false;
  const first = giveUp('sign_in_failed').then(() => {
    firstDone = true;
  });
  const second = giveUp('broken_off').then(() => {
    secondDone = true;
  });
  for (let i = 0; i < 5; i += 1) await turn();
  assert.deepEqual(sent, [['res_1', 'sign_in_failed']], 'one request, from whoever asked first');
  assert.equal(firstDone, false, 'the first waits for its answer');
  assert.equal(secondDone, false, 'the second waits for the first one\'s answer too, and says nothing before it');
  answer?.();
  await Promise.all([first, second]);
  assert.equal(secondDone, true);
  // A request that fails is let go, by both; with nothing held nothing is asked.
  reservation = 'res_2';
  const failing = giveUpOnce<string>(take, () => Promise.reject(new Error('the service did not answer')));
  await Promise.all([failing('broken_off'), failing('broken_off')]);
  assert.equal(reservation, null);
  let asked = false;
  await giveUpOnce<string>(() => null, async () => {
    asked = true;
  })('broken_off');
  assert.equal(asked, false);
});

test('the ending of the command lists the orders that went on with their projects, those that could not with why, or says that none waited', () => {
  assert.deepEqual(wentOnWords({ orders: [], failed: [] }), ['No order waited for the login.']);
  const lines = wentOnWords({ orders: [{ orderId: 'ord_1', root: '/p/one' }], failed: [{ orderId: 'ord_2', root: '/p/two', reason: 'The order does not wait for a retry.' }] });
  assert.deepEqual(lines, ['1 order(s) that waited for the login went on:', '  ord_1  /p/one', '1 order(s) could not go on:', '  ord_2  /p/two  The order does not wait for a retry.']);
});

// --- `vigivela logout` (slice 5) -------------------------------------------------------------------------------

test('the words of logout: what a Ctrl-C prints is true of where it was, the orders that will wait are named, and the end names only what is cleared and what is not', () => {
  assert.equal(logoutInterruptWords('held'), 'Broken off. Nothing was changed.');
  assert.equal(logoutInterruptWords('waiting'), 'Broken off. Nothing was changed.');
  assert.doesNotMatch(logoutInterruptWords('signing'), /Nothing was changed/);
  assert.match(logoutInterruptWords('signing'), /goes on in the service/);
  assert.deepEqual(ordersWaitWords([]), ['No open order is worked by Claude Code on a subscription.']);
  assert.deepEqual(ordersWaitWords([{ orderId: 'ord_1', root: '/p/one' }]), ['1 open order(s) will wait for a login until "vigivela login" is run:', '  ord_1  /p/one']);
  assert.equal(LOGGED_OUT_WORDS, "Vigivela's login for Claude Code is cleared. The owner's own login is untouched.");
  assert.match(LOGOUT_ASK, /The owner's own login is not touched\. \[y\/N\] $/);
});

interface LogoutRig {
  p: Place;
  runner: LogoutRunner;
  turns: Turns;
  fire: () => void;
  fireBound: () => void;
  signed: { program: string; dir: string }[];
  // Ends the sign-out that is under way, with this result.
  finish: (ok: boolean) => Promise<void>;
}

async function logoutRig(): Promise<LogoutRig> {
  const p = await place();
  const turns = new Turns();
  const timers: { fn: () => void; ms: number }[] = [];
  const signed: { program: string; dir: string }[] = [];
  let finish: (ok: boolean) => void = () => {};
  const runner = new LogoutRunner({
    db: p.db,
    log: () => {},
    loginDir: p.loginDir,
    refused: null,
    turns,
    program: async () => '/bin/claude',
    signOut: (program, dir) => {
      signed.push({ program, dir });
      return new Promise<boolean>((done) => {
        finish = done;
      });
    },
    lapseMs: 60_000,
    boundMs: () => BOUND_MS,
    schedule: (fn, ms) => {
      const timer = { fn, ms };
      timers.push(timer);
      return () => {
        const at = timers.indexOf(timer);
        if (at >= 0) timers.splice(at, 1);
      };
    },
  });
  return { p, runner, turns, fire: () => timers.find((t) => t.ms === 60_000)?.fn(), fireBound: () => timers.find((t) => t.ms === BOUND_MS)?.fn(), signed, finish: async (ok) => {
      finish(ok);
      await Promise.resolve();
      await Promise.resolve();
    } };
}

test('logout names the open orders of the projects on a subscription, and only those', async () => {
  const r = await logoutRig();
  const sub = seedProject(r.p.db, '/p/sub', 'claude-code', 'subscription:max');
  const key = seedProject(r.p.db, '/p/key', 'claude-code', 'api_key:env');
  const api = seedProject(r.p.db, '/p/api', 'model-api', 'api_key:x');
  const waiting = seedOrder(r.p.db, sub, { cause: 'login' });
  const working = seedOrder(r.p.db, sub, { cause: 'question' });
  seedOrder(r.p.db, key, { cause: 'login' });
  seedOrder(r.p.db, api, { cause: 'login' });
  const held = await r.runner.prepare();
  assert.deepEqual(held.orders.map((o) => o.orderId).sort(), [waiting, working].sort());
  assert.ok(held.orders.every((o) => o.root === '/p/sub'));
  assert.equal(held.program, '/bin/claude');
});

test('logout signs out in the step in which the last program ends, holds the starts until the sign-out has ended, and signs out against the login directory only', async () => {
  const r = await logoutRig();
  const held = await r.runner.prepare();
  await assert.rejects(r.runner.prepare(), (e: { code?: string }) => e.code === 'claim_conflict');
  const turn = await r.turns.begin('attempt', 'ord_1', 'ord_1');
  assert.deepEqual(r.runner.run(held.reservation), { schemaVersion: 1, state: 'wanted' });
  assert.deepEqual(r.runner.state(held.reservation), { schemaVersion: 1, state: 'waits', running: ['attempt of order ord_1'] });
  assert.deepEqual(r.signed, [], 'nothing is signed out while a program runs');
  let started = false;
  const next = r.turns.begin('attempt', 'ord_2', 'ord_2').then((t) => ((started = true), t));
  turn.end();
  assert.deepEqual(r.signed, [{ program: '/bin/claude', dir: r.p.loginDir }], 'made in the step in which the last one ended, against the login directory');
  assert.deepEqual(r.runner.state(held.reservation), { schemaVersion: 1, state: 'waits', running: [] });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(started, false, 'no start begins while the sign-out runs');
  assert.equal(r.runner.cancel(held.reservation).cancelled, false, 'a sign-out under way cannot be given up');
  r.fire();
  r.fireBound();
  assert.equal(r.runner.state(held.reservation).state, 'waits', 'neither the lapse nor the bound ends it');
  await r.finish(true);
  assert.deepEqual(r.runner.state(held.reservation), { schemaVersion: 1, state: 'done' });
  (await next).end();
  assert.equal(started, true, 'the held start goes on after it');
  assert.equal(r.turns.isWanted(), false);
});

test('logout at once where nothing runs, and a sign-out that did not finish ends with a reason and lets the held go on', async () => {
  const r = await logoutRig();
  const held = await r.runner.prepare();
  r.runner.run(held.reservation);
  assert.equal(r.signed.length, 1);
  await r.finish(false);
  const state = r.runner.state(held.reservation);
  assert.equal(state.state, 'ended');
  assert.match(state.state === 'ended' ? state.reason : '', /did not finish/);
  assert.equal(r.turns.isWanted(), false);
  await r.turns.within('attempt', 'ord_1', 'ord_1', async () => undefined);
});

test('a wanted logout ends at the bound, at a cancel and at a lapse with nothing signed out, and the held starts go on', async () => {
  for (const how of ['bound', 'cancel', 'lapse'] as const) {
    const r = await logoutRig();
    const held = await r.runner.prepare();
    const turn = await r.turns.begin('role call', 'ord_1', 'ord_1');
    r.runner.run(held.reservation);
    const next = r.turns.begin('attempt', 'ord_2', 'ord_2');
    const look = r.turns.counted('look', async () => 'looked');
    if (how === 'bound') r.fireBound();
    else if (how === 'cancel') assert.equal(r.runner.cancel(held.reservation).cancelled, true);
    else r.fire();
    const state = r.runner.state(held.reservation);
    assert.equal(state.state, 'ended', how);
    if (how === 'bound') assert.match(state.state === 'ended' ? state.reason : '', /still running after 7 seconds/);
    (await next).end();
    assert.equal(await look, 'looked', how);
    turn.end();
    assert.deepEqual(r.signed, [], `${how}: nothing was signed out`);
    assert.equal(r.turns.isWanted(), false, how);
    assert.equal(r.fireBound(), undefined, 'no timer of the bound is left running');
  }
});

test('one reservation at a time across login and logout: each refuses while the other holds, with claim_conflict, and the first one\'s holds are not freed', async () => {
  const p = await place();
  const turns = new Turns();
  const common = { db: p.db, log: () => {}, loginDir: p.loginDir, refused: null, turns, program: async () => '/bin/claude', lapseMs: 60_000, boundMs: () => BOUND_MS, schedule: () => () => {} };
  let exchanger: LoginExchanger | undefined;
  let runner: LogoutRunner | undefined;
  exchanger = new LoginExchanger({ ...common, now, probe: async () => ({ status: 'ready', program: '/bin/claude', version: '9.9.9', billingSource: 'subscription:max', detail: null }), otherHeld: () => runner?.isHeld() === true });
  runner = new LogoutRunner({ ...common, signOut: () => new Promise<boolean>(() => {}), otherHeld: () => exchanger?.isHeld() === true });
  // A login holds: a logout is refused in the words of a second login.
  const login = await exchanger.prepare();
  await assert.rejects(runner.prepare(), (e: { code?: string; message?: string }) => e.code === 'claim_conflict' && /Another "vigivela login" holds the new place\. Wait for it to end, or break it off\./.test(e.message ?? ''));
  assert.equal(exchanger.cancel(login.reservation).cancelled, true);
  // A logout holds, also while it waits for a program: a login is refused, and the logout's holds stay.
  const turn = await turns.begin('attempt', 'ord_1', 'ord_1');
  const out = await runner.prepare();
  runner.run(out.reservation);
  await assert.rejects(exchanger.prepare(), (e: { code?: string; message?: string }) => e.code === 'claim_conflict' && /Another "vigivela logout" holds the sign-out\. Wait for it to end, or break it off\./.test(e.message ?? ''));
  assert.equal(turns.isWanted(), true, 'the logout still holds the starts');
  assert.equal(runner.cancel(out.reservation).cancelled, true);
  turn.end();
  // Once it has ended the other may be reserved.
  const again = await exchanger.prepare();
  assert.equal(exchanger.cancel(again.reservation).cancelled, true);
  // A logout holds from its first step: while it still asks where the program is, a login is refused.
  let found: (program: string) => void = () => {};
  const slow = new LogoutRunner({ ...common, program: () => new Promise<string>((resolve) => (found = resolve)), signOut: () => new Promise<boolean>(() => {}), otherHeld: () => exchanger?.isHeld() === true });
  runner = slow;
  const asking = slow.prepare();
  await assert.rejects(exchanger.prepare(), (e: { code?: string }) => e.code === 'claim_conflict', 'a login is refused while the logout looks for the program');
  found('/bin/claude');
  assert.equal(slow.cancel((await asking).reservation).cancelled, true);
});

test('an interrupted Codex exchange repairs and retries only its own agent even with a Claude exchange open', async () => {
  const p = await place();
  const codexDir = join(p.base, 'vigivela-codex', 'login');
  const codexNew = newPlaceOf(codexDir);
  mkdirSync(codexDir, { recursive: true, mode: 0o700 });
  mkdirSync(join(codexNew, 'former'), { recursive: true, mode: 0o700 });
  writeFileSync(join(codexDir, 'auth.json'), 'synthetic new grant', { mode: 0o600 });
  writeFileSync(join(codexNew, 'former', 'auth.json'), 'synthetic former grant', { mode: 0o600 });
  const claude = insertWanted(p.db, { who: 'person:owner', payer: 'subscription:max', at: now() });
  const codex = insertWanted(p.db, { agent: 'codex-cli', who: 'person:owner', payer: 'subscription:plus', at: now() });
  const claudeProject = seedProject(p.db, '/p/claude', 'claude-code', 'subscription:max');
  const codexProject = seedProject(p.db, '/p/codex', 'codex-cli', 'subscription:plus');
  const claudeOrder = seedOrder(p.db, claudeProject, { cause: 'login' });
  const codexOrder = seedOrder(p.db, codexProject, { cause: 'quota' });
  assert.equal(repairLoginExchange(p.db, codexDir, codexNew, now, 'codex-cli'), 'finished');
  const outcome = finishExchange(p.db, now, () => {}, { agent: 'codex-cli', onlyRenamed: true });
  assert.equal(outcome?.exchangeId, codex);
  assert.deepEqual(outcome?.went.map(row => row.orderId), [codexOrder]);
  assert.equal(getOrderById(p.db, claudeOrder)?.state, 'waiting_for_executor');
  assert.equal(openExchange(p.db)?.exchangeId, claude);
  assert.equal(openExchange(p.db, 'codex-cli'), undefined);
  assert.equal(existsSync(codexNew), false);
});

// --- The audit trail, slice 4: what an exchange, a broken-off sign-in and a sign-out leave ------------------------

// The entry of the act that wanted an exchange, as the service writes it before the exchange is made.
function writeAct(db: Database, kind = 'login.replace'): string {
  const entryId = `jnl_act_${kind.replace('.', '_')}_${Math.random().toString(36).slice(2, 8)}`;
  transaction(db, () => insertEntry(db, { entryId, at: now(), kind, actor: 'person:ray', caller: null, projectId: null, orderId: null, outcome: 'done', code: null, message: null, payload: { agent: 'claude-code' } }));
  return entryId;
}

test('an exchange keeps its act, the plans before and after and the keyed fingerprints with its row, and what it waited for; no address is in it', async () => {
  const r = await rig({}, undefined, { inForce: { address: ADDRESS_A, plan: 'subscription:pro' }, fresh: ADDRESS_B });
  writeLoginAt(r.p.loginDir, FORMER);
  const act = writeAct(r.p.db);
  const held = await r.exchanger.prepare();
  signedIn(r, held.dir);
  const checked = await r.exchanger.check(held.reservation);
  const turn = await r.turns.begin('attempt', 'ord_1', 'ord_1');
  r.exchanger.replace(held.reservation, checked.payer, 'ray', { actId: act, via: 'cli' });
  r.tick(1500);
  turn.end();
  const [row] = listExchanges(r.p.db);
  assert.deepEqual([row?.actId, row?.payerBefore, row?.payer, row?.state], [act, 'subscription:pro', 'subscription:max', 'done']);
  assert.equal(row?.fingerprintBefore, accountFingerprint(ADDRESS_A, r.keyPath));
  assert.equal(row?.fingerprintAfter, accountFingerprint(ADDRESS_B, r.keyPath));
  assert.notEqual(row?.fingerprintBefore, row?.fingerprintAfter, 'another account gives another fingerprint');
  assert.deepEqual(row?.waited, { calls: ['attempt of order ord_1'], ms: 1500 }, 'the calls waited for, and for how long, in the fake clock');
  assert.deepEqual(r.exchanger.takeFacts(held.reservation, 'poll'), { exchangeId: row?.exchangeId }, 'its entries name the row and nothing else');
  const stored = JSON.stringify(r.p.db.query('SELECT * FROM login_exchanges').all());
  assert.ok(!stored.includes(ADDRESS_A) && !stored.includes(ADDRESS_B) && !stored.includes(PLANTED), 'no address and no word of a login is in the row');
});

test('one account gives one fingerprint before and after; an exchange made at once did not wait; a login in force that cannot be looked at leaves the facts before empty', async () => {
  const same = await rig({}, undefined, { inForce: { address: ADDRESS_A, plan: 'subscription:max' }, fresh: ADDRESS_A });
  writeLoginAt(same.p.loginDir, FORMER);
  const held = await same.exchanger.prepare();
  signedIn(same, held.dir);
  same.exchanger.replace(held.reservation, (await same.exchanger.check(held.reservation)).payer, 'ray');
  const [row] = listExchanges(same.p.db);
  assert.equal(row?.fingerprintBefore, row?.fingerprintAfter);
  assert.notEqual(row?.fingerprintBefore, null);
  assert.deepEqual(row?.waited, { calls: [], ms: 0 });
  // No login in force (a first sign-in): nothing is looked at, and nothing is known before.
  const first = await rig({}, undefined, { fresh: ADDRESS_B });
  const heldFirst = await first.exchanger.prepare();
  signedIn(first, heldFirst.dir);
  first.exchanger.replace(heldFirst.reservation, (await first.exchanger.check(heldFirst.reservation)).payer, 'ray');
  assert.deepEqual(first.probed, [heldFirst.dir], 'only the new place was looked at');
  const [firstRow] = listExchanges(first.p.db);
  assert.deepEqual([firstRow?.payerBefore, firstRow?.fingerprintBefore, firstRow?.actId], [null, null, null]);
  assert.equal(firstRow?.fingerprintAfter, accountFingerprint(ADDRESS_B, first.keyPath));
});

test('login.cancel takes an ending of its own list and no other, and an old client that sends none is still taken', () => {
  for (const ending of LOGIN_ENDINGS) assert.equal(parseLoginCancelParams({ reservation: 'lgr_1', ending }).ending, ending);
  assert.deepEqual([...LOGIN_ENDINGS], ['broken_off', 'sign_in_failed', 'check_failed', 'declined', 'replace_failed', 'no_program']);
  assert.equal(parseLoginCancelParams({ reservation: 'lgr_1', agent: 'codex-cli' }).ending, undefined);
  for (const bad of ['gave_up', '', 7, null]) assert.throws(() => parseLoginCancelParams({ reservation: 'lgr_1', ending: bad }), (e: { code?: string }) => e.code === 'invalid_request');
});

test('a cancel keeps the command\'s word as its ending, and the service\'s own ending beside it where the service ended the sign-in first', () => {
  const facts = { payerBefore: 'subscription:max', fingerprintBefore: null, fingerprintAfter: null, waited: { calls: [], ms: 5 } };
  assert.deepEqual(cancelFacts('broken_off', facts), { ending: 'broken_off', ...facts }, 'a cancel the service had not ended');
  assert.deepEqual(cancelFacts('broken_off', { ...facts, ending: 'lapsed' }), { ending: 'broken_off', ...facts, serviceEnding: 'lapsed' }, 'neither word is lost');
  assert.deepEqual(cancelFacts(null, {}), { ending: null }, 'an older command, facts already reported');
});

test('a sign-in that ends without a row hands its facts to the act that ends it, once: the cancel, or the poll where the service ended it itself', async () => {
  const accounts: Accounts = { inForce: { address: ADDRESS_A, plan: 'subscription:pro' }, fresh: ADDRESS_B };
  // Declined after the check: the facts stand on the reservation, and the cancel takes them.
  const declined = await rig({}, undefined, accounts);
  writeLoginAt(declined.p.loginDir, FORMER);
  const held = await declined.exchanger.prepare();
  signedIn(declined, held.dir);
  await declined.exchanger.check(held.reservation);
  assert.equal(declined.exchanger.cancel(held.reservation).cancelled, true);
  const facts = declined.exchanger.takeFacts(held.reservation, 'cancel');
  assert.deepEqual(facts, { payerBefore: 'subscription:pro', fingerprintBefore: accountFingerprint(ADDRESS_A, declined.keyPath), fingerprintAfter: accountFingerprint(ADDRESS_B, declined.keyPath), waited: null });
  assert.deepEqual(declined.exchanger.takeFacts(held.reservation, 'cancel'), {}, 'once only');
  // A heartbeat poll that answers `ended` after the cancel carries none.
  assert.deepEqual(declined.exchanger.takeFacts(held.reservation, 'poll'), {});

  // Broken off before any check: only what was known, nothing invented.
  const early = await rig({}, undefined, accounts);
  const heldEarly = await early.exchanger.prepare();
  early.exchanger.cancel(heldEarly.reservation);
  assert.deepEqual(early.exchanger.takeFacts(heldEarly.reservation, 'cancel'), { payerBefore: null, fingerprintBefore: null, fingerprintAfter: null, waited: null });

  // Broken off while the exchange waits: the calls waited for and how long.
  const waiting = await rig({}, undefined, accounts);
  writeLoginAt(waiting.p.loginDir, FORMER);
  const heldWait = await waiting.exchanger.prepare();
  signedIn(waiting, heldWait.dir);
  const checked = await waiting.exchanger.check(heldWait.reservation);
  const turn = await waiting.turns.begin('role call', 'ord_1', 'ord_1');
  waiting.exchanger.replace(heldWait.reservation, checked.payer, 'ray');
  waiting.tick(2500);
  assert.equal(waiting.exchanger.cancel(heldWait.reservation).cancelled, true);
  assert.deepEqual((waiting.exchanger.takeFacts(heldWait.reservation, 'cancel') as { waited: unknown }).waited, { calls: ['role call of order ord_1'], ms: 2500 });
  turn.end();

  // The bound and the lapse end it through the service's own `ended`: the poll carries the facts and says which.
  for (const [how, ending] of [['bound', 'wait_bound'], ['lapse', 'lapsed']] as const) {
    const r = await rig({}, undefined, accounts);
    writeLoginAt(r.p.loginDir, FORMER);
    const h = await r.exchanger.prepare();
    signedIn(r, h.dir);
    const c = await r.exchanger.check(h.reservation);
    const t = await r.turns.begin('role call', 'ord_1', 'ord_1');
    if (how === 'bound') r.exchanger.replace(h.reservation, c.payer, 'ray');
    r.tick(7000);
    if (how === 'bound') r.fireBound();
    else r.fire();
    const polled = r.exchanger.takeFacts(h.reservation, 'poll') as Record<string, unknown>;
    assert.equal(polled.ending, ending, how);
    assert.equal(polled.payerBefore, 'subscription:pro', how);
    assert.equal(polled.fingerprintAfter, accountFingerprint(ADDRESS_B, r.keyPath), how);
    assert.deepEqual(polled.waited, how === 'bound' ? { calls: ['role call of order ord_1'], ms: 7000 } : null, how);
    assert.deepEqual(r.exchanger.takeFacts(h.reservation, 'poll'), {}, `${how}: once only`);
    t.end();
  }
});

test('the retries of a sign-in carry the act that let them go on and its interface; the start that finishes an interrupted exchange writes login.repaired first, and its retries name it', async () => {
  const p = await place();
  const project = seedProject(p.db, '/tmp/p', 'claude-code', 'subscription:max');
  const first = seedOrder(p.db, project, { cause: 'login' });
  const act = writeAct(p.db);
  const went = transaction(p.db, () => retryBySignIn(p.db, 'person:ray', now(), () => {}, { actId: act, via: 'cli' }));
  assert.deepEqual(went.went.map((o) => o.orderId), [first]);
  const retried = listEvents(p.db, first).find((e) => e.kind === 'retry');
  assert.deepEqual([retried?.actId, retried?.interface], [act, 'cli'], 'the act is the entry of the replace');

  // The start: an exchange left made, finished by the service, with no person's request.
  const q = await place();
  const projectQ = seedProject(q.db, '/tmp/q', 'claude-code', 'subscription:max');
  const orderQ = seedOrder(q.db, projectQ, { cause: 'login' });
  const person = writeAct(q.db);
  const id = insertWanted(q.db, { who: 'person:ray', payer: 'subscription:max', at: now(), actId: person });
  markRenamed(q.db, id);
  const closed = finishExchange(q.db, now, () => {}, { onlyRenamed: true, repair: true });
  assert.equal(closed?.exchangeId, id);
  const repaired = listEntries(q.db).filter((e) => e.kind === 'login.repaired');
  assert.equal(repaired.length, 1);
  assert.deepEqual([repaired[0]?.actor, repaired[0]?.outcome, repaired[0]?.payload], ['service', 'done', { agent: 'claude-code', exchangeId: id }]);
  const retry = listEvents(q.db, orderQ).find((e) => e.kind === 'retry');
  assert.equal(retry?.actId, repaired[0]?.entryId, 'the retries name the repair, and the person is one step away through the row');
  assert.equal(listExchanges(q.db)[0]?.actId, person);
  // Nothing to finish: no entry.
  assert.equal(finishExchange(q.db, now, () => {}, { onlyRenamed: true, repair: true }), null);
  assert.equal(listEntries(q.db).filter((e) => e.kind === 'login.repaired').length, 1);
});

test('a sign-out keeps the plan and the fingerprint of the login it removes and what it waited for, and hands them to the act that ends it, once', async () => {
  const mk = async (): Promise<{ r: LogoutRig; keyPath: string }> => {
    const p = await place();
    const turns = new Turns();
    const keyPath = join(p.base, 'account-key');
    const timers: { fn: () => void; ms: number }[] = [];
    const hosts = new WeakMap<ClaudeCodeHost, string>();
    let clock = Date.parse('2026-12-21T10:00:00.000Z');
    let finish: (ok: boolean) => void = () => {};
    const runner = new LogoutRunner({
      db: p.db, log: () => {}, loginDir: p.loginDir, refused: null, turns, program: async () => '/bin/claude',
      now: () => new Date(clock).toISOString(),
      probe: async () => {
        const host: ClaudeCodeHost = { status: 'ready', program: '/bin/claude', version: '9.9.9', billingSource: 'subscription:pro', detail: null };
        hosts.set(host, ADDRESS_A);
        return host;
      },
      fingerprintOf: (host) => (hosts.has(host) ? accountFingerprint(ADDRESS_A, keyPath) : null),
      signOut: () => new Promise<boolean>((done) => { finish = done; }),
      lapseMs: 60_000, boundMs: () => BOUND_MS,
      schedule: (fn, ms) => { const t = { fn, ms }; timers.push(t); return () => { const at = timers.indexOf(t); if (at >= 0) timers.splice(at, 1); }; },
    });
    writeLoginAt(p.loginDir, FORMER);
    const r: LogoutRig = { p, runner, turns, fire: () => timers.find((t) => t.ms === 60_000)?.fn(), fireBound: () => timers.find((t) => t.ms === BOUND_MS)?.fn(), signed: [], finish: async (ok) => { finish(ok); await Promise.resolve(); await Promise.resolve(); } };
    (r as LogoutRig & { tick: (ms: number) => void }).tick = (ms) => void (clock += ms);
    return { r, keyPath };
  };
  // Broken off while it waits.
  const a = await mk();
  const heldA = await a.r.runner.prepare();
  const turn = await a.r.turns.begin('attempt', 'ord_1', 'ord_1');
  a.r.runner.run(heldA.reservation);
  (a.r as LogoutRig & { tick: (ms: number) => void }).tick(900);
  assert.equal(a.r.runner.cancel(heldA.reservation).cancelled, true);
  assert.deepEqual(a.r.runner.takeFacts(heldA.reservation, 'cancel'), { payerBefore: 'subscription:pro', fingerprintBefore: accountFingerprint(ADDRESS_A, a.keyPath), waited: { calls: ['attempt of order ord_1'], ms: 900 } });
  assert.deepEqual(a.r.runner.takeFacts(heldA.reservation, 'poll'), {}, 'a poll after the cancel carries none');
  turn.end();
  // Made: the poll that answers `done` carries them, once.
  const b = await mk();
  const heldB = await b.r.runner.prepare();
  b.r.runner.run(heldB.reservation);
  await b.r.finish(true);
  assert.equal(b.r.runner.state(heldB.reservation).state, 'done');
  const facts = b.r.runner.takeFacts(heldB.reservation, 'poll') as Record<string, unknown>;
  assert.deepEqual([facts.payerBefore, facts.fingerprintBefore, facts.waited], ['subscription:pro', accountFingerprint(ADDRESS_A, b.keyPath), { calls: [], ms: 0 }]);
  assert.deepEqual(b.r.runner.takeFacts(heldB.reservation, 'poll'), {});
  assert.ok(!JSON.stringify(facts).includes(ADDRESS_A));
});
