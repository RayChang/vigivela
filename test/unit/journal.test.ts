// The journal (slice 1 of the audit trail): every act of a person is one entry, which is never changed or deleted.
// Here, below the service: which methods are acts, the table's refusal of a change, the reading of entries, the
// caller header as it enters, and the bound of a burst of refusals, with times given and no clock waited for.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { VigivelaError } from '../../src/core/errors.ts';
import { MAX_CALLER_BYTES, parseCallerHeader, READ_METHODS, RPC_METHODS } from '../../src/core/protocol.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { ACT_KINDS, COUNTED_KIND, getEntry, JournalKeeper, listEntries, RefusalBound } from '../../src/store/journal.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

async function freshDb(): Promise<Database> {
  return openDatabase(join(await makeTempDir('vgv-journal-'), 'test.db'));
}

const AT = '2026-12-21T09:00:00.000Z';
const CALLER = { reported: { interface: 'cli', user: 'ann', uid: 1000, program: 'vigivela', version: '0.1.0', pid: 4242, terminal: true, ssh: false } };

test('every method that does more than read is a kind of the journal, and no read is', () => {
  const acts = RPC_METHODS.filter((m) => !READ_METHODS.includes(m));
  // project.init reads in its preview and is an act only when it accepts: it is among the acts, named as such.
  assert.ok(acts.includes('project.init'));
  assert.deepEqual([...ACT_KINDS].sort(), [...acts].sort(), 'a method that is neither a read nor a kind of the journal leaves no entry');
  assert.ok(READ_METHODS.includes('journal.show'), 'reading the journal needs no token and leaves no entry');
  assert.equal((ACT_KINDS as readonly string[]).includes(COUNTED_KIND), false);
});

test('an entry is written once and never changed or deleted', async () => {
  const db = await freshDb();
  const keeper = new JournalKeeper({ db, now: () => AT, log: () => {} });
  const act = keeper.open('checks.accept', CALLER);
  act.admitted = true;
  act.requester = 'ann';
  transaction(db, () => act.record(db, { digest: 'sha256:abc' }, { projectId: 'prj_1' }));
  const entry = getEntry(db, act.entryId);
  assert.deepEqual(entry && { ...entry, version: 'x' }, {
    schemaVersion: 1,
    entryId: act.entryId,
    at: AT,
    version: 'x',
    kind: 'checks.accept',
    actor: 'person:ann',
    caller: CALLER,
    projectId: 'prj_1',
    orderId: null,
    outcome: 'done',
    code: null,
    message: null,
    payload: { digest: 'sha256:abc' },
  });
  assert.throws(() => db.run("UPDATE journal SET outcome = 'refused', code = 'x' WHERE entry_id = ?", [act.entryId]), /never changed/);
  assert.throws(() => db.run('DELETE FROM journal WHERE entry_id = ?', [act.entryId]), /never deleted/);
  assert.equal(getEntry(db, act.entryId)?.outcome, 'done');
  db.close();
});

test('a refused act is written after its rollback, in a transaction of its own, with its code and a masked message; one whose entry stands is a second entry naming it', async () => {
  const db = await freshDb();
  const keeper = new JournalKeeper({ db, now: () => AT, log: () => {} });
  // The act's transaction wrote its entry and then failed: both are gone, and the refusal takes the act's ID.
  const stale = keeper.open('order.approve', CALLER);
  stale.admitted = true;
  stale.requester = 'ann';
  stale.orderId = 'ord_1';
  assert.throws(() =>
    transaction(db, () => {
      stale.record(db, { at: 3 }, { projectId: 'prj_1' });
      throw new VigivelaError('stale_state', 'Order ord_1 has moved on; the key sk-plantedkey1234 is not in it.');
    }),
  );
  keeper.refused(stale, new VigivelaError('stale_state', 'Order ord_1 has moved on; the key sk-plantedkey1234 is not in it.'));
  const refused = getEntry(db, stale.entryId);
  assert.deepEqual([refused?.outcome, refused?.code, refused?.actor, refused?.projectId, refused?.orderId], ['refused', 'stale_state', 'person:ann', 'prj_1', 'ord_1']);
  assert.equal(refused?.message?.includes('sk-plantedkey1234'), false, 'the message is masked');
  // A request without the token is named by nobody.
  const stranger = keeper.open('shutdown', null);
  keeper.refused(stranger, new VigivelaError('not_authorized', 'shutdown acts in a person\'s name.'));
  assert.deepEqual([getEntry(db, stranger.entryId)?.actor, getEntry(db, stranger.entryId)?.caller], ['unknown', null]);
  // An act whose entry was written before it took effect, and that then failed: the failure is an entry of its own.
  const look = keeper.open('wall.look', CALLER);
  look.admitted = true;
  transaction(db, () => look.record(db, { before: 'x' }));
  keeper.refused(look, new Error('the helper broke'));
  const entries = listEntries(db).filter((e) => e.kind === 'wall.look');
  assert.deepEqual(
    entries.map((e) => [e.outcome, e.code, e.payload]),
    [
      ['failed', 'internal', { act: look.entryId }],
      ['done', null, { before: 'x' }],
    ],
  );
  db.close();
});

test('entries are read newest first, and narrowed by project, order and time', async () => {
  const db = await freshDb();
  let at = 0;
  const times = ['2026-12-20T10:00:00.000Z', '2026-12-21T10:00:00.000Z', '2026-12-22T10:00:00.000Z'];
  const keeper = new JournalKeeper({ db, now: () => times[at] ?? AT, log: () => {} });
  const write = (projectId: string | null, orderId: string | null): string => {
    const act = keeper.open('order.submit', null);
    act.admitted = true;
    transaction(db, () => act.record(db, {}, { projectId, orderId }));
    at += 1;
    return act.entryId;
  };
  const a = write('prj_a', 'ord_1');
  const b = write('prj_b', null);
  const c = write('prj_a', 'ord_2');
  assert.deepEqual(listEntries(db).map((e) => e.entryId), [c, b, a]);
  assert.deepEqual(listEntries(db, { projectId: 'prj_a' }).map((e) => e.entryId), [c, a]);
  assert.deepEqual(listEntries(db, { orderId: 'ord_1' }).map((e) => e.entryId), [a]);
  assert.deepEqual(listEntries(db, { since: '2026-12-21T00:00:00.000Z' }).map((e) => e.entryId), [c, b]);
  db.close();
});

test('the caller header is validated where it enters: a field of the wrong kind, a header too long or not JSON is refused, a field it does not know is left out', () => {
  const sent = { user: 'ann', uid: 1000, program: 'vigivela', version: '0.1.0', pid: 4242, terminal: true, ssh: false, extra: 'dropped' };
  assert.deepEqual(parseCallerHeader(JSON.stringify(sent), 'cli'), { interface: 'cli', user: 'ann', uid: 1000, program: 'vigivela', version: '0.1.0', pid: 4242, terminal: true, ssh: false });
  assert.equal(parseCallerHeader(null, 'cli'), null, 'a request without the header has no caller');
  assert.deepEqual(parseCallerHeader('{}', null), { interface: null, user: null, uid: null, program: 'unknown', version: null, pid: null, terminal: null, ssh: null });
  const refused = (raw: string): string => {
    try {
      parseCallerHeader(raw, 'cli');
    } catch (error) {
      assert.ok(error instanceof VigivelaError);
      return error.code;
    }
    return 'accepted';
  };
  assert.equal(refused('not json'), 'invalid_request');
  assert.equal(refused('[1]'), 'invalid_request');
  assert.equal(refused(JSON.stringify({ uid: -1 })), 'invalid_request');
  assert.equal(refused(JSON.stringify({ terminal: 'yes' })), 'invalid_request');
  assert.equal(refused(JSON.stringify({ program: 'a b' })), 'invalid_request');
  assert.equal(refused(JSON.stringify({ user: 'x'.repeat(MAX_CALLER_BYTES) })), 'invalid_request', 'longer than the bound');
});

test('at most 60 refusals a minute are written one by one; the 61st is counted, and the count is one entry once the minute has ended', async () => {
  const db = await freshDb();
  let clock = Date.parse(AT);
  const keeper = new JournalKeeper({ db, now: () => new Date(clock).toISOString(), log: () => {}, clock: () => clock, bound: new RefusalBound(60, 60_000) });
  const refuse = (): void => keeper.refused(keeper.open('order.approve', null), new VigivelaError('not_authorized', 'No token.'));
  for (let i = 0; i < 61; i++) {
    refuse();
    clock += 500;
  }
  const one = (): number => listEntries(db).filter((e) => e.kind === 'order.approve').length;
  const counted = (): { payload: unknown; code: string | null }[] => listEntries(db).filter((e) => e.kind === COUNTED_KIND);
  assert.equal(one(), 60, 'the first 60 are written one by one');
  assert.deepEqual(counted(), [], 'the 61st is counted, not written, while its minute lasts');
  keeper.flush(clock);
  assert.deepEqual(counted(), [], 'the minute has not ended');
  clock = Date.parse(AT) + 60_000;
  // The next refusal, a minute after the first, writes the count of the minute that ended, then itself.
  refuse();
  assert.equal(one(), 61);
  const [entry] = counted();
  assert.equal(entry?.code, 'counted');
  assert.deepEqual((entry?.payload as { count: number; kinds: unknown; codes: unknown }) && { ...(entry?.payload as object), from: 'x', to: 'x' }, {
    count: 1,
    from: 'x',
    to: 'x',
    kinds: { 'order.approve': 1 },
    codes: { not_authorized: 1 },
  });
  // A count left when the service stops is written then.
  for (let i = 0; i < 61; i++) refuse();
  keeper.stop();
  assert.equal(counted().length, 2);
  db.close();
});
