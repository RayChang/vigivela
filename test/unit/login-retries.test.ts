// The orders that go on when the owner has signed in again (spec section 5, "Which orders go on, in both modes"; acceptance
// 13), at the lowest level: which orders qualify, the order "hold lifted, then retries", the shadow record, and the record
// of the exchange closed in the same transaction as the retries.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { ordersWaitingForLogin, retryBySignIn } from '../../src/engine/login-retries.ts';
import { finishExchange } from '../../src/service/login.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { listBlocks } from '../../src/store/blocks.ts';
import { listEvents } from '../../src/store/engine.ts';
import { activeHold, setHold } from '../../src/store/login-holds.ts';
import { insertWanted, listExchanges, markRenamed } from '../../src/store/login-exchanges.ts';
import { getOrderById } from '../../src/store/orders.ts';
import { listSystemDecisions, shadowCounts } from '../../src/store/policy.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';
import { seedOrder, seedProject } from '../helpers/waiting-orders.ts';

afterEach(cleanup);

const NOW = '2026-12-21T10:00:00.000Z';
const now = (): string => NOW;
const WHO = 'person:ray';

async function fresh(): Promise<Database> {
  return openDatabase(join(await makeTempDir('vgv-lgr-'), 'test.db'));
}

// Two projects on Claude Code (a subscription pays), one whose key pays, one on the model API.
function seed(db: Database): { ids: Record<string, string>; project: string } {
  const sub = seedProject(db, '/tmp/sub', 'claude-code', 'subscription:max');
  const sub2 = seedProject(db, '/tmp/sub2', 'claude-code', 'subscription:max');
  const key = seedProject(db, '/tmp/key', 'claude-code', 'api_key:X');
  const api = seedProject(db, '/tmp/api', 'model-api', 'api_key:X');
  const ids = {
    quotaPending: seedOrder(db, sub, { cause: 'quota', resumeAt: '2026-12-21T10:30:00.000Z', shadow: 'allow' }),
    quotaAtBound: seedOrder(db, sub, { cause: 'quota', shadow: 'escalate' }),
    login: seedOrder(db, sub2, { cause: 'login' }),
    hold: seedOrder(db, sub2, { cause: 'billing_hold' }),
    question: seedOrder(db, sub, { cause: 'question' }),
    otherCause: seedOrder(db, sub, { cause: 'not_installed' }),
    quotaOfKey: seedOrder(db, key, { cause: 'quota', passes: false }),
    modelApi: seedOrder(db, api, { cause: 'login' }),
  };
  return { ids, project: sub };
}

test('which orders wait for the sign-in: a login, the hold or the limit of a subscription, in any project on Claude Code, also at a bound', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  const found = ordersWaitingForLogin(db).map((o) => o.orderId);
  assert.deepEqual(new Set(found), new Set([ids.quotaPending, ids.quotaAtBound, ids.login, ids.hold]));
  assert.equal(found.length, 4);
  assert.deepEqual(ordersWaitingForLogin(db).map((o) => o.root).sort(), ['/tmp/sub', '/tmp/sub', '/tmp/sub2', '/tmp/sub2']);
  db.close();
});

test('the hold is lifted first, in the name of the person who signed in, and then each order is retried as that person', async () => {
  const db = await fresh();
  const { ids, project } = seed(db);
  setHold(db, { orderId: ids.login ?? null, attemptId: null, tryoutId: null }, [], '2026-12-21T09:30:00.000Z');
  // The order in which the writes happen, seen by triggers.
  db.run('CREATE TABLE trace (n INTEGER PRIMARY KEY, what TEXT)');
  db.run("CREATE TRIGGER t_lift AFTER INSERT ON login_holds WHEN NEW.kind = 'lift' BEGIN INSERT INTO trace (what) VALUES ('lift'); END");
  db.run("CREATE TRIGGER t_event AFTER INSERT ON order_events WHEN NEW.kind = 'retry' BEGIN INSERT INTO trace (what) VALUES ('retry'); END");
  const result = transaction(db, () => retryBySignIn(db, WHO, NOW));
  assert.equal(result.went.length, 4);
  assert.deepEqual(result.failed, []);
  const trace = db.query<{ what: string }, []>('SELECT what FROM trace ORDER BY n').all().map((r) => r.what);
  assert.deepEqual(trace, ['lift', 'retry', 'retry', 'retry', 'retry']);
  assert.equal(activeHold(db), null);
  assert.equal(JSON.parse(db.query<{ cause: string }, []>("SELECT cause FROM login_holds WHERE kind = 'lift'").get()?.cause ?? '{}').person, WHO);
  for (const id of [ids.quotaPending, ids.quotaAtBound, ids.login, ids.hold] as string[]) {
    const row = getOrderById(db, id);
    assert.deepEqual([row?.state, row?.pendingDecision], ['queued', null], id);
    const [block] = listBlocks(db, id);
    assert.deepEqual([block?.ending, block?.endedBy, block?.command], ['person', WHO, 'retry'], 'the block ends by that person; a pending try of the service falls away with it');
    const retry = listEvents(db, id).filter((e) => e.kind === 'retry');
    assert.deepEqual(retry.map((e) => e.actor), [WHO], 'one retry, so the order is tried once');
    assert.equal(listEvents(db, id).some((e) => e.kind === 'resumed'), false, 'the retry counts toward none of the service caps');
  }
  // What waits for a person for another cause, or is worked by the model API, is as it was.
  for (const id of [ids.question, ids.otherCause, ids.quotaOfKey, ids.modelApi] as string[]) {
    assert.notEqual(getOrderById(db, id)?.state, 'queued', id);
    assert.equal(listBlocks(db, id).every((b) => b.endedAt === null), true, id);
  }
  // In shadow, the retry is recorded as made by a sign-in and is neither agreeing nor disagreeing.
  const rows = [ids.quotaPending, ids.quotaAtBound].flatMap((id) => listSystemDecisions(db, id as string));
  assert.deepEqual(rows.map((d) => [d.personCommand, d.personActor, d.agreed, d.bySignIn]), [['retry', WHO, null, true], ['retry', WHO, null, true]]);
  assert.deepEqual(shadowCounts(db, project), [{ gate: 'resume', decided: 0, agreed: 0, escalated: 0, waiting: 0 }], 'the count of agreement leaves the rows out');
  db.close();
});

test('one order that cannot be retried does not keep the others back, and says why with nothing of a login', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  // Its block stands but the order no longer waits for a retry.
  db.run('UPDATE orders SET pending_decision = NULL WHERE order_id = ?', [ids.login as string]);
  const result = transaction(db, () => retryBySignIn(db, WHO, NOW));
  assert.equal(result.went.length, 3);
  assert.deepEqual(result.failed.map((f) => f.orderId), [ids.login]);
  assert.match(result.failed[0]?.reason ?? '', /does not wait for a retry/);
  assert.equal(listBlocks(db, ids.login as string)[0]?.endedAt, null, 'what the failed one wrote was taken back');
  db.close();
});

test('the record is closed with the retries in one transaction, and a later start retries nothing again', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  const id = insertWanted(db, { who: WHO, payer: 'subscription:max', at: NOW });
  // A record still `wanted` is not finished at a start.
  assert.equal(finishExchange(db, now, () => {}, { onlyRenamed: true }), null);
  markRenamed(db, id);
  const closed = finishExchange(db, now, () => {}, { onlyRenamed: true });
  assert.equal(closed?.went.length, 4);
  assert.deepEqual(listExchanges(db).map((e) => [e.state, e.endedAt]), [['done', NOW]]);
  assert.equal(finishExchange(db, now, () => {}, { onlyRenamed: true }), null);
  assert.equal(listEvents(db, ids.login as string).filter((e) => e.kind === 'retry').length, 1);
  db.close();
});

test('where the record cannot be closed, the retries are taken back with it: the next start retries them', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  const id = insertWanted(db, { who: WHO, payer: 'subscription:max', at: NOW });
  markRenamed(db, id);
  db.run("CREATE TRIGGER t_no_done BEFORE UPDATE ON login_exchanges WHEN NEW.state = 'done' BEGIN SELECT RAISE(ABORT, 'no'); END");
  assert.throws(() => finishExchange(db, now, () => {}, { onlyRenamed: true }), /no/);
  assert.deepEqual(listExchanges(db).map((e) => e.state), ['renamed']);
  assert.equal(getOrderById(db, ids.login as string)?.state, 'waiting_for_executor');
  assert.equal(listEvents(db, ids.login as string).filter((e) => e.kind === 'retry').length, 0);
  db.run('DROP TRIGGER t_no_done');
  assert.equal(finishExchange(db, now, () => {}, { onlyRenamed: true })?.went.length, 4);
  db.close();
});

test('the retries and the closing of the record are one transaction: a commit that fails after both takes both back', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  const id = insertWanted(db, { who: WHO, payer: 'subscription:max', at: NOW });
  markRenamed(db, id);
  // A foreign key checked only at the commit, broken by every retry event: no savepoint of an order can absorb it.
  db.run('CREATE TABLE par (id INTEGER PRIMARY KEY)');
  db.run('CREATE TABLE chd (pid INTEGER REFERENCES par(id) DEFERRABLE INITIALLY DEFERRED)');
  db.run("CREATE TRIGGER t_late AFTER INSERT ON order_events WHEN NEW.kind = 'retry' BEGIN INSERT INTO chd (pid) VALUES (999); END");
  assert.throws(() => finishExchange(db, now, () => {}, { onlyRenamed: true }), /FOREIGN KEY/);
  assert.deepEqual(listExchanges(db).map((e) => e.state), ['renamed'], 'the record is not closed apart from the retries');
  for (const order of [ids.quotaPending, ids.quotaAtBound, ids.login, ids.hold] as string[]) assert.notEqual(getOrderById(db, order)?.state, 'queued', order);
  db.close();
});

test('the retry events of a request carry its interface; those of a start carry none', async () => {
  const db = await fresh();
  const { ids } = seed(db);
  const id = insertWanted(db, { who: WHO, payer: 'subscription:max', at: NOW });
  markRenamed(db, id);
  finishExchange(db, now, () => {}, { via: 'cli' });
  assert.equal(listEvents(db, ids.login as string).find((e) => e.kind === 'retry')?.interface, 'cli');
  const db2 = await fresh();
  const seeded = seed(db2);
  markRenamed(db2, insertWanted(db2, { who: WHO, payer: 'subscription:max', at: NOW }));
  finishExchange(db2, now, () => {}, { onlyRenamed: true });
  assert.equal(listEvents(db2, seeded.ids.login as string).find((e) => e.kind === 'retry')?.interface, null);
  db.close();
  db2.close();
});
