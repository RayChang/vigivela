// The journal (slice 1 of the audit trail): every act of a person is one entry, which is never changed or deleted.
// Here, below the service: which methods are acts, the table's refusal of a change, the reading of entries, the
// caller header as it enters, and the bound of a burst of refusals, with times given and no clock waited for.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { agentSession } from '../../src/client/client.ts';
import type { JournalEntry } from '../../src/core/contracts.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { MAX_CALLER_BYTES, parseCallerHeader, READ_METHODS, RPC_METHODS } from '../../src/core/protocol.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { ACT_KINDS, COUNTED_KIND, credentialVariablesNamed, getEntry, insertEntry, JournalKeeper, listEntries, RefusalBound, startVariables, type ServiceError } from '../../src/store/journal.ts';
import { insertExecutorChoice } from '../../src/store/executors.ts';
import { insertMachineSettings } from '../../src/store/machine.ts';
import { insertProject } from '../../src/store/projects.ts';
import type { ProjectId } from '../../src/core/ids.ts';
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
  let now = AT;
  const keeper = new JournalKeeper({ db, now: () => now, log: () => {} });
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
  // The records must have distinct times for a newest-first assertion.
  now = new Date(Date.parse(AT) + 1).toISOString();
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
  // Two entries in one millisecond are read in the order they were written, newest first. An entry ID is random
  // after its time, so it cannot break the tie: here the later entry has the lower ID.
  const same = '2026-12-23T10:00:00.000Z';
  const entry = (entryId: string) => ({ entryId, at: same, kind: 'order.submit', actor: 'person:ann', caller: null, projectId: null, orderId: null, outcome: 'done' as const, code: null, message: null, payload: null });
  transaction(db, () => insertEntry(db, entry('jnl_ZZZZ')));
  transaction(db, () => insertEntry(db, entry('jnl_AAAA')));
  assert.deepEqual(listEntries(db, { since: same }).map((e) => e.entryId), ['jnl_AAAA', 'jnl_ZZZZ']);
  db.close();
});

test('the caller header is validated where it enters: a field of the wrong kind, a header too long or not JSON is refused, a field it does not know is left out', () => {
  const sent = { user: 'ann', uid: 1000, program: 'vigivela', version: '0.1.0', pid: 4242, terminal: true, ssh: false, extra: 'dropped' };
  assert.deepEqual(parseCallerHeader(JSON.stringify(sent), 'cli'), { interface: 'cli', user: 'ann', uid: 1000, program: 'vigivela', version: '0.1.0', pid: 4242, terminal: true, ssh: false });
  assert.equal(parseCallerHeader(null, 'cli'), null, 'a request without the header has no caller');
  assert.deepEqual(parseCallerHeader('{}', null), { interface: null, user: null, uid: null, program: 'unknown', version: null, pid: null, terminal: null, ssh: null });
  assert.deepEqual(parseCallerHeader(JSON.stringify({ agent: 'claude-code', session: 'ses_1' }), 'cli')?.agent, 'claude-code');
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

// --- The service's own errors (slice 6a) ------------------------------------------------------

test('an error of the service is an entry of the service, failed, with its code, its message and the first frames of its stack, masked', async () => {
  const db = await freshDb();
  const keeper = new JournalKeeper({ db, now: () => AT, log: () => {} });
  const key = `sk-${'a1b2c3d4'.repeat(3)}`;
  const error = Object.assign(new Error(`no space left for someone@example.com with ${key}`), { code: 'ENOSPC' });
  keeper.failed({ kind: 'error.notice', place: 'notice: order ord_1', error, orderId: 'ord_1', payload: { noticeId: 3 } });
  const [entry] = listEntries(db);
  assert.deepEqual(entry && { ...entry, entryId: 'x', version: 'x', payload: 'x' }, {
    schemaVersion: 1,
    entryId: 'x',
    at: AT,
    version: 'x',
    kind: 'error.notice',
    actor: 'service',
    caller: null,
    projectId: null,
    orderId: 'ord_1',
    outcome: 'failed',
    code: 'ENOSPC',
    message: 'no space left for <address> with <key>',
    payload: 'x',
  });
  const payload = entry?.payload as { place: string; noticeId: number; stack: string[] };
  assert.equal(payload.place, 'notice: order ord_1');
  assert.equal(payload.noticeId, 3);
  assert.ok(payload.stack.length > 0 && payload.stack.length <= 6, JSON.stringify(payload.stack));
  assert.ok(payload.stack.every((frame) => frame.startsWith('at ')), JSON.stringify(payload.stack));
  // A sentence has no stack and takes the code it is given; a VigivelaError keeps its own.
  keeper.failed({ kind: 'error.notice', place: 'p2', error: 'The owner was not told.', code: 'timed_out' });
  keeper.failed({ kind: 'error.request', place: 'p3', error: new VigivelaError('stale_state', 'moved on') });
  const byCode = new Map(listEntries(db).map((e) => [e.code, (e.payload as { stack: unknown[] }).stack.length]));
  assert.equal(byCode.get('timed_out'), 0);
  assert.ok((byCode.get('stale_state') ?? 0) > 0);
  // A frame can name a path that holds a secret: each frame is masked as the message is.
  const framed = Object.assign(new Error('a frame names the key'), { code: 'EFRAME' });
  framed.stack = `Error: a frame names the key\n    at read (/tmp/${key}/file.ts:1:1)\n    at run (/tmp/plain.ts:2:2)`;
  keeper.failed({ kind: 'error.notice', place: 'p4', error: framed });
  const frames = (listEntries(db).find((e) => e.code === 'EFRAME')?.payload as { stack: string[] }).stack;
  assert.equal(frames.length, 2, JSON.stringify(frames));
  assert.deepEqual(frames.map((frame) => frame.includes(key)), [false, false], JSON.stringify(frames));
  keeper.stop();
  db.close();
});

test('the same error a hundred times in an hour leaves two entries: the first, and one with the count once the hour has ended', async () => {
  const db = await freshDb();
  let clock = Date.parse(AT);
  const keeper = new JournalKeeper({ db, now: () => new Date(clock).toISOString(), log: () => {}, clock: () => clock });
  const same: ServiceError = { kind: 'error.retry_not_armed', place: 'retry: block blk_1', error: new Error('disk I/O error\n  more'), orderId: 'ord_1' };
  for (let i = 0; i < 100; i++) {
    keeper.failed({ ...same, error: new Error(`disk I/O error\nat try ${i}`) });
    clock += 30_000;
  }
  const of = (place: string): JournalEntry[] => listEntries(db).filter((e) => (e.payload as { place?: string }).place === place);
  assert.equal(of(same.place).length, 1, 'the first is written; the 99 after it in the hour are counted');
  // Another place, or another first line, is an error of its own.
  keeper.failed({ ...same, place: 'retry: block blk_2' });
  keeper.failed({ ...same, error: new Error('database is locked') });
  assert.equal(of('retry: block blk_2').length, 1);
  assert.equal(of(same.place).length, 2);
  // Within the hour of the first, nothing more; once it has ended, the count is written, even without another error.
  clock = Date.parse(AT) + 3_599_999;
  keeper.flushRepeats(clock);
  assert.equal(of(same.place).length, 2);
  clock = Date.parse(AT) + 3_600_000;
  keeper.flushRepeats(clock);
  const written = of(same.place).filter((e) => (e.payload as { repeats?: unknown }).repeats !== undefined);
  assert.equal(written.length, 1);
  assert.deepEqual({ ...((written[0]?.payload as { repeats: object }).repeats), from: 'x', to: 'x' }, { count: 99, from: 'x', to: 'x' });
  assert.equal(of(same.place).filter((e) => e.message?.startsWith('disk I/O error')).length, 2, 'a hundred in an hour leave two entries');
  keeper.stop();
  db.close();
});

test('the hour is settable; an error that comes again after it is written with the count since; what is counted is written when the service stops', async () => {
  const db = await freshDb();
  let clock = Date.parse(AT);
  const keeper = new JournalKeeper({ db, now: () => new Date(clock).toISOString(), log: () => {}, clock: () => clock, repeatWindowMs: 1000 });
  const error: ServiceError = { kind: 'error.notice', place: 'notices: look', error: new Error('database is locked') };
  const repeats = (): unknown[] => listEntries(db).reverse().map((e) => (e.payload as { repeats?: { count: number } }).repeats?.count ?? null);
  keeper.failed(error);
  clock += 10;
  keeper.failed(error);
  keeper.failed(error);
  clock += 1000;
  // The window has ended: this one is written, with the two counted before it.
  keeper.failed(error);
  assert.deepEqual(repeats(), [null, 2]);
  clock += 10;
  keeper.failed(error);
  keeper.stop();
  assert.deepEqual(repeats(), [null, 2, 1]);
  // Nothing after the stop.
  keeper.failed(error);
  assert.equal(listEntries(db).length, 3);
  db.close();
});

test('writing an error never throws into the path that met it: inside an open transaction it leaves that transaction as it was, and where the journal cannot be written the log says so', async () => {
  const db = await freshDb();
  const lines: string[] = [];
  const keeper = new JournalKeeper({ db, now: () => AT, log: (m) => lines.push(m) });
  db.run('CREATE TABLE beside (n INTEGER)');
  transaction(db, () => {
    db.run('INSERT INTO beside VALUES (1)');
    keeper.failed({ kind: 'error.usage_repeated', place: 'usage: a', error: 'counts differ', code: 'usage_repeated' });
    // An entry that cannot be written (its payload is not JSON) is undone alone.
    keeper.failed({ kind: 'error.usage_repeated', place: 'usage: b', error: 'counts differ', code: 'usage_repeated', payload: { n: 10n } });
    db.run('INSERT INTO beside VALUES (2)');
  });
  assert.deepEqual(db.query<{ n: number }, []>('SELECT n FROM beside ORDER BY n').all().map((r) => r.n), [1, 2]);
  assert.deepEqual(listEntries(db).map((e) => (e.payload as { place: string }).place), ['usage: a']);
  assert.equal(lines.length, 1);
  assert.match(lines[0] ?? '', /^journal: an error of the service \(error\.usage_repeated\) could not be written: /);
  db.close();
  assert.doesNotThrow(() => keeper.failed({ kind: 'error.notice', place: 'after close', error: new Error('x') }));
  assert.equal(lines.length, 2);
  // Not even a log that throws makes it throw.
  const deaf = new JournalKeeper({ db, now: () => AT, log: () => { throw new Error('stderr is gone'); } });
  assert.doesNotThrow(() => deaf.failed({ kind: 'error.notice', place: 'deaf', error: new Error('x') }));
});

test('a start keeps a variable by its value only where it is a path, a mode or an address (without its user part); one a credential reference names, and one it does not know, only as set', async () => {
  const env = {
    PATH: '/usr/bin',
    VIGIVELA_STATE_DIR: '/s/state',
    VIGIVELA_WALL: 'off',
    VIGIVELA_WALL_READ: '/opt/a:/opt/b',
    VIGIVELA_MODEL_API_URL: 'https://ann:secretpassword@models.example/v1',
    VIGIVELA_TEST_TIMES: 'notice_look_ms=100',
    // A path by its name, but named by a credential reference: never by its value.
    VIGIVELA_CLAUDE: 'plantedpathword',
    VIGIVELA_PLANTED: 'plantedvalueword',
    VIGIVELA_SOMETHING_NEW: 'unknownvalueword',
    OTHER_KEY: 'otherkeyword',
  };
  const seen = startVariables(env, ['VIGIVELA_PLANTED', 'VIGIVELA_CLAUDE', 'OTHER_KEY', 'MISSING_KEY']);
  assert.deepEqual(seen.variables, {
    VIGIVELA_STATE_DIR: { kind: 'path', value: '/s/state' },
    VIGIVELA_WALL: { kind: 'mode', value: 'off' },
    VIGIVELA_WALL_READ: { kind: 'path', value: '/opt/a:/opt/b' },
    VIGIVELA_MODEL_API_URL: { kind: 'address', value: 'https://<user>@models.example/v1' },
    VIGIVELA_TEST_TIMES: { kind: 'mode', value: 'notice_look_ms=100' },
    VIGIVELA_CLAUDE: { kind: 'credential', set: true },
    VIGIVELA_PLANTED: { kind: 'credential', set: true },
    VIGIVELA_SOMETHING_NEW: { kind: 'other', set: true },
  });
  assert.deepEqual(seen.credentialVariables, { MISSING_KEY: false, OTHER_KEY: true, VIGIVELA_CLAUDE: true, VIGIVELA_PLANTED: true });
  for (const word of ['ann', 'secretpassword', 'plantedpathword', 'plantedvalueword', 'unknownvalueword', 'otherkeyword']) assert.equal(JSON.stringify(seen).includes(word), false, word);
  // An address that is not one is kept only as set.
  assert.deepEqual(startVariables({ VIGIVELA_MODEL_API_URL: 'not an address' }, []).variables, { VIGIVELA_MODEL_API_URL: { kind: 'address', set: true } });

  // The references on record: the executors projects chose and the machine's default, `env:` ones only.
  const db = await freshDb();
  const settings = (credential: string): { model: null; billingSource: string; credential: string; budget: { maxTokens: null; maxAttempts: number }; callTimeoutSeconds: number } => ({ model: null, billingSource: 'api_key:x', credential, budget: { maxTokens: null, maxAttempts: 1 }, callTimeoutSeconds: 60 });
  insertProject(db, 'prj_1' as ProjectId, '/p', AT);
  insertExecutorChoice(db, { choiceId: 'ch_1', projectId: 'prj_1', executor: 'model-api', settings: settings('env:VIGIVELA_PLANTED'), chosenBy: 'person:ann', chosenAt: AT });
  insertExecutorChoice(db, { choiceId: 'ch_2', projectId: 'prj_1', executor: 'model-api', settings: settings('file:TEAM'), chosenBy: 'person:ann', chosenAt: AT });
  insertMachineSettings(db, { settingId: 'ms_1', executor: 'model-api', settings: settings('env:OTHER_KEY'), wallRead: null, notify: null, dashboard: null, changed: ['default_executor'], changedBy: 'person:ann', changedAt: AT, tryoutId: null, language: null });
  assert.deepEqual(credentialVariablesNamed(db), ['OTHER_KEY', 'VIGIVELA_PLANTED']);
  db.close();
});

test('an entry of the service that is not an error is written with the actor service; where it cannot be written the log says so and nothing throws; the stop is written after what was counted, and nothing after it', async () => {
  const db = await freshDb();
  const lines: string[] = [];
  let ms = Date.parse(AT);
  // Each entry is written a millisecond after the one before, so that their order is that of their times.
  let tick = 0;
  const keeper = new JournalKeeper({ db, now: () => new Date(Date.parse(AT) + ++tick).toISOString(), log: (m) => lines.push(m), clock: () => ms, repeatWindowMs: 1000 });
  keeper.noted({ kind: 'service.renewal', payload: { tryoutId: 'try_1', outcome: 'renewed' } });
  keeper.noted({ kind: 'service.renewal', outcome: 'failed', code: 'login_ended', projectId: 'prj_1', payload: { canaryRunId: 'cnr_1', outcome: 'login_ended' } });
  const written = listEntries(db);
  assert.deepEqual(written.map((e) => [e.kind, e.actor, e.caller, e.outcome, e.code, e.projectId]).sort(), [
    ['service.renewal', 'service', null, 'done', null, null],
    ['service.renewal', 'service', null, 'failed', 'login_ended', 'prj_1'],
  ]);
  // An error counted is written before the stop; nothing is written after it.
  keeper.failed({ kind: 'error.notice', place: 'n', error: new Error('x') });
  ms += 1;
  keeper.failed({ kind: 'error.notice', place: 'n', error: new Error('x') });
  ms += 1;
  keeper.stop({ kind: 'service.stop', payload: { start: 'jnl_s', by: 'signal', signal: 'SIGTERM' } });
  keeper.noted({ kind: 'service.renewal', payload: { after: 'stop' } });
  const kinds = listEntries(db).map((e) => [e.kind, (e.payload as { repeats?: unknown }).repeats !== undefined]);
  assert.deepEqual(kinds.slice(0, 2), [['service.stop', false], ['error.notice', true]], 'the stop is the last entry, after the count');
  assert.equal(listEntries(db).length, 5);
  db.close();
  const other = new JournalKeeper({ db, now: () => AT, log: (m) => lines.push(m) });
  assert.doesNotThrow(() => other.noted({ kind: 'service.renewal', payload: {} }));
  assert.match(lines.at(-1) ?? '', /^journal: an entry of the service \(service\.renewal\) could not be written: /);
  assert.doesNotThrow(() => other.stop({ kind: 'service.stop', payload: {} }));
  assert.match(lines.at(-1) ?? '', /^journal: an entry of the service \(service\.stop\) could not be written: /);
});

test('a command says in which session of a coding agent it was started, and nothing where there is none', () => {
  assert.deepEqual(agentSession({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: '01-ab' }), { agent: 'claude-code', session: '01-ab' });
  assert.deepEqual(agentSession({ CODEX_THREAD_ID: '02-cd' }), { agent: 'codex-cli', session: '02-cd' });
  // An ID the service would refuse is left out: no command fails for it.
  assert.deepEqual(agentSession({ CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'not an id' }), { agent: 'claude-code' });
  assert.deepEqual(agentSession({ PATH: '/bin' }), {});
});
