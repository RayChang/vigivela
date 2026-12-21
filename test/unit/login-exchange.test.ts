// The exchange of Vigivela's own login of Claude Code, at the lowest level (spec section 5, slice 4a): the repair of the
// files that a service which ended in between leaves, the new place and its check, the comparison of payers, the
// reservation and its lapse, and the refusal while a Claude Code program runs. The files are made-up; nothing here starts a
// program. The planted word is in every login written, and no record or message may hold it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { interruptWords, wentOnWords } from '../../src/cli/login.ts';
import { Turns } from '../../src/engine/turns.ts';
import type { ClaudeCodeHost } from '../../src/executor/claude-code.ts';
import { LoginExchanger, checkNewLogin, finishExchange, makeNewPlace, newPlaceOf, payerDifferences, repairLoginExchange, type ExchangePoint } from '../../src/service/login.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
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
}

const BOUND_MS = 7_000;

async function rig(probe: Partial<ClaudeCodeHost> = {}, failAt?: (point: ExchangePoint) => void): Promise<Rig> {
  const p = await place();
  const turns = new Turns();
  const timers: { fn: () => void; ms: number }[] = [];
  const points: ExchangePoint[] = [];
  const probed: string[] = [];
  const kicked: string[] = [];
  const exchanger = new LoginExchanger({
    db: p.db,
    now,
    log: () => {},
    loginDir: p.loginDir,
    refused: null,
    turns,
    program: async () => '/bin/claude',
    probe: async (dir) => {
      probed.push(dir);
      return { status: 'ready', program: '/bin/claude', version: '9.9.9', billingSource: 'subscription:max', detail: null, ...probe };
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
  return { p, exchanger, turns, fire: () => timers.find((t) => t.ms === 60_000)?.fn(), fireBound: () => timers.find((t) => t.ms === BOUND_MS)?.fn(), points, probed, kicked };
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
  assert.deepEqual([checked.payer, checked.first, r.probed], ['subscription:max', false, [held.dir]]);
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

test('the ending of the command lists the orders that went on with their projects, those that could not with why, or says that none waited', () => {
  assert.deepEqual(wentOnWords({ orders: [], failed: [] }), ['No order waited for the login.']);
  const lines = wentOnWords({ orders: [{ orderId: 'ord_1', root: '/p/one' }], failed: [{ orderId: 'ord_2', root: '/p/two', reason: 'The order does not wait for a retry.' }] });
  assert.deepEqual(lines, ['1 order(s) that waited for the login went on:', '  ord_1  /p/one', '1 order(s) could not go on:', '  ord_2  /p/two  The order does not wait for a retry.']);
});
