// Drills "A safe change of account" (`vigivela login`, spec section 5, slices 4a to 4c; acceptance 13 to 18). The program is
// the stand-in (test/helpers/fake-claude.ts); the owner is played through a pseudo-terminal. Every login is made up and holds
// a planted word, which no output, log or record may carry.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Database as ReadDatabase } from 'bun:sqlite';
import { LOGGED_OUT_WORDS } from '../../src/cli/logout.ts';
import { accountFingerprint } from '../../src/core/paths.ts';
import { readOrderCalls } from '../../src/store/calls.ts';
import { EXCHANGE_POINTS } from '../../src/service/login.ts';
import { BILLING, choose, config, doneAnswer, markerId, proposalAnswer, setupClaude, SUBSCRIPTION, standInPaths, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { canTalk, cleanup, makeProject, openTerminal, queryDb, runCli, startService, waitFor, type Sandbox, type TerminalSession } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, serviceRpc, status, submit, until } from '../helpers/orders.ts';
import { wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const FORMER_WORD = 'planted-word-of-the-former-login';
const NEW_WORD = 'planted-word-of-the-new-login';
// The address the new login is signed in to in the drill that watches the login's words: only its keyed fingerprint may be kept.
const NEW_ADDRESS = 'planted-new-account@example.invalid';
const PRO = { loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty', subscriptionType: 'pro' };
const TOKENS = { lifetimeMs: 3_600_000 };
const formerText = (word = FORMER_WORD): string => `{"fake":true,"marker":"${word}","freshUntil":null,"ended":false,"auth":${JSON.stringify(SUBSCRIPTION)}}\n`;
const loginDirOf = (sb: Sandbox): string => join(sb.base, 'vigivela-claude', 'login');
const newPlaceOf = (sb: Sandbox): string => join(sb.base, 'vigivela-claude-new');
const credentials = (dir: string): string | null => (existsSync(join(dir, '.credentials.json')) ? readFileSync(join(dir, '.credentials.json'), 'utf8') : null);

function putFormer(sb: Sandbox): void {
  rmSync(loginDirOf(sb), { recursive: true, force: true });
  mkdirSync(loginDirOf(sb), { recursive: true });
  writeFileSync(join(loginDirOf(sb), '.credentials.json'), formerText());
}

// What the login's own directory holds: each entry with its bytes and modification time.
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir).sort()) out[name] = `${readFileSync(join(dir, name), 'utf8')}@${statSync(join(dir, name)).mtimeMs}`;
  return out;
}

const exchanges = (sb: Sandbox): { state: string; who: string; payer: string }[] => queryDb(sb, 'SELECT state, who, payer FROM login_exchanges ORDER BY rowid');

// Every table of the service's database, as text: a planted word may be in none.
function databaseText(sb: Sandbox): string {
  const tables = queryDb<{ name: string }>(sb, "SELECT name FROM sqlite_master WHERE type = 'table'");
  return tables.map((t) => JSON.stringify(queryDb(sb, `SELECT * FROM ${t.name}`))).join('\n');
}

// The entries of one kind in the order they were written, with their payload read.
interface Entry {
  entryId: string;
  actor: string;
  outcome: string;
  caller: { reported?: { program?: string } | null } | null;
  payload: Record<string, unknown> | null;
}
function entriesOf(sb: Sandbox, kind: string): Entry[] {
  return queryDb<{ entry_id: string; actor: string; outcome: string; caller: string | null; payload: string | null }>(sb, 'SELECT entry_id, actor, outcome, caller, payload FROM journal WHERE kind = ? ORDER BY rowid', kind).map((r) => ({
    entryId: r.entry_id,
    actor: r.actor,
    outcome: r.outcome,
    caller: r.caller === null ? null : (JSON.parse(r.caller) as Entry['caller']),
    payload: r.payload === null ? null : (JSON.parse(r.payload) as Record<string, unknown>),
  }));
}
// The facts of an exchange as its row holds them.
interface Row {
  exchange_id: string;
  act_id: string | null;
  payer: string;
  payer_before: string | null;
  fingerprint_before: string | null;
  fingerprint_after: string | null;
  waited: string | null;
  state: string;
}
const rowsOf = (sb: Sandbox): Row[] => queryDb<Row>(sb, 'SELECT exchange_id, act_id, payer, payer_before, fingerprint_before, fingerprint_after, waited, state FROM login_exchanges ORDER BY rowid');
// The stand-in names this address for every login unless a script says another; no record may hold it, only its keyed fingerprint.
const STAND_IN_ADDRESS = 'someone@example.invalid';
const fingerprintOf = (sb: Sandbox, address: string): string | null => accountFingerprint(address, join(sb.stateDir, 'account-key'));

// Every regular file under a directory, as text (the database, its write-ahead log, the log).
function filesUnder(dir: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...filesUnder(path));
    else if (stat.isFile()) out.push({ path, text: readFileSync(path, 'latin1') });
  }
  return out;
}

// `vigivela login`, the agent chosen and the sign-in started.
async function startLogin(sb: Sandbox): Promise<TerminalSession> {
  const t = openTerminal(sb, sb.base, ['login']);
  await t.waitFor('Which coding agent do you sign in to?');
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  return t;
}

// `vigivela logout`, the agent chosen.
async function startLogout(sb: Sandbox): Promise<TerminalSession> {
  const t = openTerminal(sb, sb.base, ['logout']);
  await t.waitFor('Which coding agent do you sign out of?');
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  return t;
}
const signOuts = (d: ClaudeDrill): { configDir?: string }[] => d.fake.calls().filter((c) => (c.kind as string) === 'logout');
const ASK = 'The owner\'s own login is not touched. [y/N] ';

const base = (extra: Partial<FakeScript> = {}): FakeScript => ({ auth: SUBSCRIPTION, scenarios: [], ...extra });

test.skipIf(!canTalk)('(14) a sign-in that is broken off, one that fails, one that ends signed in to nothing and one that writes half a login each leave the former login byte for byte, and nothing is exchanged', async () => {
  const d = await setupClaude(base(), {}, { choose: false });
  putFormer(d.sb);
  // A project that agreed to this plan, so that a login of another plan is asked about.
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING])).code, 0);
  const before = snapshot(loginDirOf(d.sb));
  const seen: string[] = [];
  const variants: [string, FakeScript['authLogin'], RegExp][] = [
    ['broken off', { wait: true, marker: NEW_WORD }, /Broken off\. Nothing was changed\./],
    // The Ctrl-C ends the sign-in and the command sees that end before its own signal (a busy machine): still a break-off.
    ['broken off, the end seen first', { interrupted: true, marker: NEW_WORD }, /Broken off\. Nothing was changed\./],
    ['failed', { fail: true, marker: NEW_WORD }, /The sign-in did not finish, so nothing was changed\./],
    ['nothing', { nothing: true, marker: NEW_WORD }, /The sign-in did not finish, so nothing was changed\. The sign-in left no login in the new place\./],
    ['half', { half: true, marker: NEW_WORD }, /The sign-in did not finish, so nothing was changed\. Claude Code says it is not signed in with the new login\./],
    ['Ctrl-C at the question', { marker: NEW_WORD, auth: PRO }, /Nothing was changed: the former login is in force\./],
  ];
  for (const [name, authLogin, said] of variants) {
    await d.fake.set(base({ authLogin }));
    const t = await startLogin(d.sb);
    await t.waitFor('fake claude: open https://example.invalid/oauth/authorize to sign in');
    if (name === 'broken off') t.send('\x03');
    if (name === 'Ctrl-C at the question') {
      await t.waitFor('Exchange the login anyway? [y/N] ', 30_000);
      t.send('\x03');
    }
    await t.waitFor(said);
    const done = await t.end();
    seen.push(done.stdout);
    assert.notEqual(done.code, 0, `${name}: a sign-in that did not finish ends non-zero`);
    assert.deepEqual(snapshot(loginDirOf(d.sb)), before, `${name}: the former login is as it was, byte for byte`);
    assert.equal(existsSync(newPlaceOf(d.sb)), false, `${name}: the new place is cleared`);
  }
  assert.equal(d.fake.logins().length, 6);
  assert.deepEqual(exchanges(d.sb), [], 'no exchange was wanted');
  // Each ending is in its cancel's payload, with what the service knew of the sign-in: the plan in force before, the keyed
  // fingerprint of its account, and (where the check ran) that of the new one. Nothing of a login is in them.
  const cancels = entriesOf(d.sb, 'login.cancel');
  assert.deepEqual(
    cancels.map((e) => e.payload?.ending),
    ['broken_off', 'broken_off', 'sign_in_failed', 'check_failed', 'check_failed', cancels[5]?.payload?.ending],
    'each variant says why it ended',
  );
  assert.ok(['declined', 'broken_off'].includes(String(cancels[5]?.payload?.ending)), 'a Ctrl-C at the question is a no or a break-off, as the terminal delivered it');
  const former = fingerprintOf(d.sb, STAND_IN_ADDRESS);
  assert.notEqual(former, null);
  // The login in force is looked at when the check begins: a sign-in given up before it knows nothing of it.
  const checkRan = [false, false, false, true, true, true];
  cancels.forEach((e, i) => {
    assert.deepEqual([e.payload?.cancelled, e.payload?.agent, e.payload?.waited], [true, 'claude-code', null], JSON.stringify(e.payload));
    assert.deepEqual([e.payload?.payerBefore, e.payload?.fingerprintBefore], checkRan[i] ? [BILLING, former] : [null, null], `variant ${i}: ${JSON.stringify(e.payload)}`);
    assert.equal(e.actor.startsWith('person:'), true);
    assert.equal(e.caller !== null, true, 'the act names its caller');
  });
  // Only the check that passed knows the new account: the stand-in names one address for both logins, so it is the same.
  assert.deepEqual(cancels.map((e) => e.payload?.fingerprintAfter ?? null), [null, null, null, null, null, former]);
  assert.ok(![...seen, d.service.log(), databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)), 'no login word is printed, logged or recorded');
});

test.skipIf(!canTalk)('(15) a service ended between each two steps of the exchange starts with one whole login, the former or the new, the check of its place passes, and the record says what became of it', async () => {
  // An order that waits for the limit of the subscription: the orders that waited are retried once by the exchange, also when
  // the service ended after the renames and before the record closed (the repair at the start, then the retries).
  const atLimit = { failure: { status: 429, text: "You've hit your weekly limit · resets 1am (Asia/Taipei)" } };
  const d = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION }, scenarios: [{ match: 'alpha', intake: Array.from({ length: 20 }, () => atLimit), execute: [] }] }));
  const waiting = await submit(d, 'Do the alpha work');
  await until(d, waiting, 'the refusal', inState('waiting_for_executor'));
  const retries = (): number => queryDb<{ n: number }>(d.sb, "SELECT COUNT(*) AS n FROM order_events WHERE order_id = ? AND kind = 'retry' AND actor LIKE 'person:%'", waiting)[0]?.n ?? 0;
  // Where each point leaves the files: the first two before the new login took its place, the other two after.
  const expected: Record<string, { word: string; repaired: string; state: string; retried: number }> = {
    after_record: { word: FORMER_WORD, repaired: 'cleared', state: 'failed', retried: 0 },
    after_first_rename: { word: FORMER_WORD, repaired: 'restored', state: 'failed', retried: 0 },
    after_second_rename: { word: NEW_WORD, repaired: 'finished', state: 'done', retried: 1 },
    after_delete: { word: NEW_WORD, repaired: 'completed', state: 'done', retried: 2 },
  };
  assert.deepEqual([...EXCHANGE_POINTS], Object.keys(expected), 'every point of the exchange is drilled');
  const logs: string[] = [];
  let n = 0;
  for (const [point, want] of Object.entries(expected)) {
    n += 1;
    putFormer(d.sb);
    await d.service.stop();
    d.sb.env.VIGIVELA_TEST_FAULT = `exchange_${point}`;
    d.service = await startService(d.sb);
    const t = await startLogin(d.sb);
    const ended = await t.end(30_000);
    assert.notEqual(ended.code, 0, `${point}: the command ended with the service`);
    await d.service.exited;
    logs.push(d.service.log());
    assert.match(d.service.log(), new RegExp(`test fault: stopping hard at exchange_${point}`));
    delete d.sb.env.VIGIVELA_TEST_FAULT;
    d.service = await startService(d.sb);
    logs.push(d.service.log());
    assert.match(d.service.log(), new RegExp(`an exchange left unfinished was repaired \\(${want.repaired}\\)`), point);
    const text = credentials(loginDirOf(d.sb));
    assert.ok(text !== null && text.includes(want.word), `${point}: the login in force is the ${want.word === FORMER_WORD ? 'former' : 'new'} one, whole`);
    assert.doesNotThrow(() => JSON.parse(text ?? ''), `${point}: the login is whole`);
    assert.equal(existsSync(newPlaceOf(d.sb)), false, `${point}: the new place is cleared`);
    const shown = (await serviceRpc<{ ok: boolean; present: boolean }>(d.sb, 'login.show', {})).body;
    assert.deepEqual([shown.ok, shown.present], [true, true], `${point}: the check of the place passes`);
    assert.equal(exchanges(d.sb).length, n);
    assert.equal(exchanges(d.sb).at(-1)?.state, want.state, point);
    // The exchange names the act that wanted it, which was written before anything changed and so stands whatever the point.
    const replace = entriesOf(d.sb, 'login.replace').at(-1);
    assert.equal(rowsOf(d.sb).at(-1)?.act_id, replace?.entryId, `${point}: the row names the entry of its replace`);
    assert.deepEqual(Object.keys(replace?.payload ?? {}).sort(), ['agent', 'payer', 'reservation'], `${point}: the act's payload holds no state: it was written before the exchange`);
    // The order that waited was retried once by the start's repair (where the exchange counts as made), and a second start
    // does not retry it again: the record was closed with the retry. Where the exchange failed, nobody retried it.
    await waitFor(`${point}: the retries of the start`, async () => (retries() >= want.retried ? true : undefined));
    await until(d, waiting, `${point}: refused again`, inState('waiting_for_executor'));
    assert.equal(retries(), want.retried, point);
    // A start that finishes an exchange writes one `login.repaired` entry of the service, naming it, and the retries it makes
    // carry that entry as their act (not the person's: that one is one step away through the row).
    const repairs = entriesOf(d.sb, 'login.repaired');
    const finishing = want.retried > 0 && point === 'after_second_rename' ? 1 : point === 'after_delete' ? 2 : 0;
    assert.equal(repairs.length, finishing, `${point}: ${finishing} repair entries so far`);
    if (want.retried > 0) {
      const latest = repairs.at(-1);
      assert.deepEqual([latest?.actor, latest?.payload], ['service', { agent: 'claude-code', exchangeId: rowsOf(d.sb).at(-1)?.exchange_id }], point);
      assert.equal(queryDb<{ act_id: string | null }>(d.sb, "SELECT act_id FROM order_events WHERE order_id = ? AND kind = 'retry' AND actor LIKE 'person:%' ORDER BY event_id DESC LIMIT 1", waiting)[0]?.act_id, latest?.entryId, `${point}: the retries name the repair`);
    }
    await d.service.stop();
    d.service = await startService(d.sb);
    logs.push(d.service.log());
    assert.equal(retries(), want.retried, `${point}: a later start retries nothing again`);
  }
  assert.ok(![...logs, databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)), 'no login word is logged or recorded');
});

test.skipIf(!canTalk)('(17, 18) with another plan the owner is asked first and a no leaves the former login in force; no call behind the wall can read the new place meanwhile; a yes makes the exchange; nothing of a login is printed, logged or recorded', async () => {
  const peeks = (sb: Sandbox): string[] => [newPlaceOf(sb), join(newPlaceOf(sb), 'login'), join(newPlaceOf(sb), 'login', '.credentials.json'), `${join(newPlaceOf(sb), 'login')}.lock`];
  const script = (sb: Sandbox): FakeScript => ({
    auth: SUBSCRIPTION,
    tokens: TOKENS,
    authLogin: { marker: NEW_WORD, auth: { ...PRO, email: NEW_ADDRESS } },
    scenarios: [
      {
        match: 'greeting',
        intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'greeting.txt', description: 'The greeting.' }, { path: 'peeked.json', description: 'What it found.' }] }) }],
        execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }], peek: peeks(sb), peekInto: 'peeked.json' }],
      },
    ],
  });
  const d = await setupClaude(base({ tokens: TOKENS }), {}, { wall: 'srt', choose: false });
  putFormer(d.sb);
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING])).code, 0);
  // The wall shows the directory around the enclosing one, as an owner's setting may: the new place is still not shown.
  await d.service.stop();
  Object.assign(d.sb.env, wallEnv('srt', [...standInPaths(d.sb), d.sb.base]));
  d.service = await startService(d.sb);
  await d.fake.set(script(d.sb));
  putFormer(d.sb);
  const before = snapshot(loginDirOf(d.sb));
  const transcripts: string[] = [];

  const t = await startLogin(d.sb);
  const asked = await t.waitFor('Exchange the login anyway? [y/N] ', 30_000);
  assert.ok(asked.includes('subscription:pro'), 'the new payer is named');
  assert.ok(asked.includes(d.project), 'the project that agreed to another payer is named');
  assert.ok(asked.includes('subscription:max'), 'and the payer it agreed to');
  assert.ok(asked.includes('vigivela config executor claude-code --billing'), 'and the command that chooses again');
  assert.equal(credentials(join(newPlaceOf(d.sb), 'login'))?.includes(NEW_WORD), true, 'the new login is held while the owner decides');

  // A walled run meanwhile: nothing of the new place is reachable.
  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', (s) => s.state === 'closed');
  const peeked = JSON.parse(readFileSync(join(d.project, 'peeked.json'), 'utf8')) as Record<string, string[] | string>;
  // A hidden directory shows as empty or missing, and a file in it as an error: never a name or a byte of the new login.
  for (const path of peeks(d.sb)) assert.ok(JSON.stringify(peeked[path]) === '[]' || /^\(E/.test(String(peeked[path])), `${path} could not be read behind the wall: ${JSON.stringify(peeked[path])}`);
  // The two walls hide it differently: bwrap shows an empty directory, the Mac's sandbox-exec a missing one. Both mean "cannot be read".
  const shownNew = peeked[peeks(d.sb)[0] ?? ''];
  assert.ok(JSON.stringify(shownNew) === '[]' || /ENOENT/.test(String(shownNew)), `the new place is shown empty or missing: ${JSON.stringify(shownNew)}`);
  assert.ok(!JSON.stringify(peeked).includes(NEW_WORD), 'no word of the new login was seen');

  t.send('n\n');
  await t.waitFor('Nothing was changed: the former login is in force.');
  transcripts.push((await t.end()).stdout);
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'a no leaves the former login byte for byte');
  assert.equal(existsSync(newPlaceOf(d.sb)), false);
  assert.deepEqual(exchanges(d.sb), []);
  // A declined plan: the check's entry holds the plan offered, and the cancel's the plan before, with the ending and the
  // keyed fingerprints of the two accounts (which differ).
  const [check] = entriesOf(d.sb, 'login.check');
  assert.deepEqual([check?.payload?.payer, check?.payload?.differing], ['subscription:pro', 1]);
  const [declined] = entriesOf(d.sb, 'login.cancel');
  assert.deepEqual(
    [declined?.payload?.ending, declined?.payload?.cancelled, declined?.payload?.payerBefore, declined?.payload?.fingerprintBefore, declined?.payload?.fingerprintAfter, declined?.payload?.waited],
    ['declined', true, BILLING, fingerprintOf(d.sb, STAND_IN_ADDRESS), fingerprintOf(d.sb, NEW_ADDRESS), null],
  );
  assert.notEqual(declined?.payload?.fingerprintBefore, declined?.payload?.fingerprintAfter, 'another account gives another fingerprint');
  // A second prepare while the place is held is refused, and the refusal names the coding agent like every act.
  const holder = await startLogin(d.sb);
  await holder.waitFor('Exchange the login anyway? [y/N] ', 30_000);
  const refusedPrepare = await serviceRpc<{ error: { code: string } }>(d.sb, 'login.prepare', { requester: 'ray' });
  assert.equal(refusedPrepare.body.error.code, 'claim_conflict');
  assert.deepEqual(entriesOf(d.sb, 'login.prepare').filter((e) => e.outcome === 'refused').map((e) => e.payload), [{ agent: 'claude-code' }]);
  holder.send('n\n');
  await holder.waitFor('Nothing was changed: the former login is in force.');
  await holder.end();

  // A yes makes the exchange; the project's orders then wait for billing, as today.
  const again = await startLogin(d.sb);
  await again.waitFor('Exchange the login anyway? [y/N] ', 30_000);
  again.send('y\n');
  await again.waitFor('ok    signed in for Vigivela');
  const finished = await again.end();
  transcripts.push(finished.stdout);
  assert.equal(finished.code, 0);
  assert.ok(credentials(loginDirOf(d.sb))?.includes(NEW_WORD), 'the new login is in force');
  // Who signed in is the person's name the CLI gives, as the other records of a person's act hold it.
  assert.deepEqual(exchanges(d.sb).map((e) => [e.state, e.payer, e.who.startsWith('person:')]), [['done', 'subscription:pro', true]]);
  // The exchange names the act that wanted it, and the plans and the keyed fingerprints of the accounts before and after.
  const [made] = rowsOf(d.sb);
  assert.equal(made?.act_id, entriesOf(d.sb, 'login.replace').at(-1)?.entryId, 'the row names the entry of its replace');
  assert.deepEqual([made?.payer_before, made?.payer], [BILLING, 'subscription:pro']);
  assert.equal(made?.fingerprint_before, fingerprintOf(d.sb, STAND_IN_ADDRESS), 'the fingerprint recorded is the keyed one of the former account, made with the state directory\'s key');
  assert.equal(made?.fingerprint_after, fingerprintOf(d.sb, NEW_ADDRESS), 'and of the new one');
  assert.match(made?.fingerprint_before ?? '', /^[0-9a-f]{64}$/);
  assert.deepEqual(JSON.parse(made?.waited ?? 'null'), { calls: [], ms: 0 }, 'it was made at once');
  const replaced = entriesOf(d.sb, 'login.replace').at(-1);
  assert.equal(replaced?.outcome, 'done');
  assert.equal(replaced?.payload?.payer, 'subscription:pro');
  assert.equal(replaced?.payload?.state, undefined, 'the entry was written before the exchange, so it holds no state');
  assert.ok(entriesOf(d.sb, 'login.exchange').every((e) => e.payload?.state !== 'done' || e.payload?.exchangeId === made?.exchange_id), 'the entry that says it was made names the row');
  assert.ok(entriesOf(d.sb, 'login.exchange').some((e) => e.payload?.state === 'done'));

  const text = [...transcripts, d.service.log(), databaseText(d.sb)].join('\n');
  assert.ok(!text.includes(NEW_WORD) && !text.includes(FORMER_WORD), 'no word of a login is printed, logged or recorded');
  // The account's address is read only to make its fingerprint: it is in no file of the state directory (the database, its
  // write-ahead log, the log and its older files), nor in the service's log as the drill reads it, nor in the store of calls.
  assert.equal(await d.service.stop(), 0);
  for (const address of [STAND_IN_ADDRESS, NEW_ADDRESS]) {
    assert.deepEqual(filesUnder(d.sb.stateDir).filter((f) => f.text.includes(address)).map((f) => f.path), [], `${address} is in no file of the state directory`);
    assert.equal(d.service.log().includes(address), false, `${address} is not in the service's log`);
    assert.ok(![...transcripts].some((t) => t.includes(address)), `${address} is not printed`);
  }
  const store = new ReadDatabase(d.sb.dbPath, { readonly: true });
  try {
    const kept = JSON.stringify(readOrderCalls(store, orderId));
    for (const address of [STAND_IN_ADDRESS, NEW_ADDRESS]) assert.equal(kept.includes(address), false, `${address} is not in the store of calls`);
  } finally {
    store.close();
  }
});

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

test.skipIf(!canTalk)('(16) the exchange waits for a running call while a start and a look are held, none of the held is ended by its own time limit, and they go on with the new login', async () => {
  const hold = { match: 'alpha file', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] };
  // The held call runs 1.5 s, the limit of a call is 2.5 s (the executor is set with 4 s; the drill shortens it, `call_limit_ms`),
  // and it is held for more than 1 s: held and run together are over the limit. It is held until the running call ends by
  // the limit, 2.5 s after it began, less the time the login command and the second order took to come (a fraction of a second).
  const next = { match: 'beta file', intake: [{ answer: proposalAnswer(), delayMs: 1500 }], execute: [] };
  const d: ClaudeDrill = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION }, scenarios: [hold, next] }), {}, { settings: ['--call-timeout', '4'], env: { VIGIVELA_TEST_TIMES: 'call_limit_ms=2500' } });
  putFormer(d.sb);
  const before = snapshot(loginDirOf(d.sb));
  const orderId = await submit(d, 'Write the alpha file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await waitFor('the call to run', async () => (d.fake.prints().some((c) => c.purpose === 'execute') ? true : undefined));

  const t = await startLogin(d.sb);
  await t.waitFor(`Waiting for attempt of order ${orderId} to end before the login is exchanged.`, 30_000);
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'nothing was changed while it waits');
  assert.ok(credentials(join(newPlaceOf(d.sb), 'login'))?.includes(NEW_WORD), 'the new login is kept while it waits');
  assert.deepEqual(exchanges(d.sb), [], 'a waiting exchange is not recorded');

  // A start and a look meanwhile are held: no program starts, and the look does not answer.
  const calls = d.fake.calls().length;
  const second = await submit(d, 'Write the beta file');
  let looked = false;
  const looking = config(d).then((view) => ((looked = true), view));
  await sleep(300);
  assert.equal(looked, false, 'the look at the login waits');
  assert.equal(d.fake.calls().length, calls, 'no program started during the exchange');

  // The running call ends (by its own limit); the exchange is made; what was held goes on, on the new login.
  await t.waitFor('ok    signed in for Vigivela', 30_000);
  const done = await t.end();
  assert.equal(done.code, 0, done.stdout);
  assert.deepEqual(exchanges(d.sb).map((e) => e.state), ['done']);
  // The row says what it waited for (the call, as the wait named it to the person) and for how long, in milliseconds.
  const waitedFor = JSON.parse(rowsOf(d.sb)[0]?.waited ?? 'null') as { calls: string[]; ms: number };
  assert.deepEqual(waitedFor.calls, [`attempt of order ${orderId}`]);
  assert.ok(Number.isInteger(waitedFor.ms) && waitedFor.ms > 0, `waited ${waitedFor.ms} ms`);
  assert.ok(credentials(loginDirOf(d.sb))?.includes(NEW_WORD), 'the new login is in force');
  const shown = await looking;
  assert.equal(shown.connections[0]?.status, 'ready', 'a look during the exchange never says that no login is there');
  await until(d, second, 'the proposal', pendingKind('approve_revision'));
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'intake').at(-1)?.marker, markerId(NEW_WORD), 'the held call ran on the new login, and its own limit did not end it');
  assert.ok(![done.stdout, d.service.log(), databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)));
});

test.skipIf(!canTalk)('(16) logout waits for a running call while a start and a look are held, then signs out; what was held goes on and finds no login', async () => {
  const hold = { match: 'alpha file', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] };
  const next = { match: 'beta file', intake: [{ answer: proposalAnswer() }], execute: [] };
  // The executor is set with 4 s; the drill shortens the limit the service applies to 2.5 s (`call_limit_ms`).
  const d: ClaudeDrill = await setupClaude(base({ tokens: TOKENS, scenarios: [hold, next] }), {}, { choose: false, env: { VIGIVELA_TEST_TIMES: 'call_limit_ms=2500' } });
  putFormer(d.sb);
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING, '--call-timeout', '4'])).code, 0);
  const orderId = await submit(d, 'Write the alpha file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await waitFor('the call to run', async () => (d.fake.prints().some((c) => c.purpose === 'execute') ? true : undefined));

  const t = await startLogout(d.sb);
  await t.waitFor(ASK);
  t.send('y\n');
  await t.waitFor(`Waiting for attempt of order ${orderId} to end before the login is cleared.`, 30_000);
  assert.ok(credentials(loginDirOf(d.sb))?.includes(FORMER_WORD), 'nothing was changed while it waits');
  assert.equal(signOuts(d).length, 0, 'no sign-out while a call runs');

  // A start and a look meanwhile are held: no program starts, and the look does not answer.
  const calls = d.fake.calls().length;
  const second = await submit(d, 'Write the beta file');
  let looked = false;
  const looking = config(d).then((view) => ((looked = true), view));
  await sleep(300);
  assert.equal(looked, false, 'the look at the login waits');
  assert.equal(d.fake.calls().length, calls, 'no program started during the wait');

  // The running call ends by its own limit; the sign-out is made; what was held goes on and finds no login.
  await t.waitFor(`ok    ${LOGGED_OUT_WORDS}`, 30_000);
  assert.equal((await t.end()).code, 0);
  assert.equal(credentials(loginDirOf(d.sb)), null, 'the login is cleared');
  // The poll that answered `done` carries what the sign-out removed (the plan, the keyed fingerprint) and what it waited for, once.
  const settled = entriesOf(d.sb, 'logout.state').filter((e) => e.payload?.state === 'done');
  assert.equal(settled.length, 1);
  const outWaited = settled[0]?.payload?.waited as { calls: string[]; ms: number };
  assert.deepEqual([settled[0]?.payload?.payerBefore, settled[0]?.payload?.fingerprintBefore, outWaited.calls], [BILLING, fingerprintOf(d.sb, STAND_IN_ADDRESS), [`attempt of order ${orderId}`]]);
  assert.ok(outWaited.ms > 0);
  assert.equal(entriesOf(d.sb, 'logout.state').filter((e) => e.payload?.waited !== undefined).length, 1, 'told once');
  assert.equal((await looking).connections[0]?.status, 'login_required', 'the held look says that there is no login');
  await until(d, second, 'the wait for a login', inState('waiting_for_executor'));
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'intake').length, 1, 'the held start ran no program: there was no login');
});

test.skipIf(!canTalk)('(16) breaking the command off while the exchange waits lets the held call start, on the former login, and changes nothing', async () => {
  const hold = { match: 'alpha file', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] };
  const next = { match: 'beta file', intake: [{ answer: proposalAnswer() }], execute: [] };
  const d: ClaudeDrill = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION }, scenarios: [hold, next] }));
  putFormer(d.sb);
  const before = snapshot(loginDirOf(d.sb));
  const orderId = await submit(d, 'Write the alpha file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await waitFor('the call to run', async () => (d.fake.prints().some((c) => c.purpose === 'execute') ? true : undefined));

  const t = await startLogin(d.sb);
  await t.waitFor(`Waiting for attempt of order ${orderId} to end`, 30_000);
  const second = await submit(d, 'Write the beta file');
  await sleep(200);
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'intake').length, 1, 'the second order is held');
  t.send('\x03');
  await t.waitFor('Broken off. Nothing was changed.');
  const ended = await t.end();
  assert.notEqual(ended.code, 0);
  // Broken off while it waited: the cancel's entry says so, with the calls it waited for and for how long, the plan before and
  // the keyed fingerprint of the account, once.
  const [cancel, ...more] = entriesOf(d.sb, 'login.cancel');
  assert.equal(more.length, 0);
  const waitedCancel = cancel?.payload?.waited as { calls: string[]; ms: number } | null;
  assert.deepEqual([cancel?.payload?.ending, cancel?.payload?.payerBefore, waitedCancel?.calls], ['broken_off', BILLING, [`attempt of order ${orderId}`]]);
  assert.ok((waitedCancel?.ms ?? 0) > 0);
  assert.equal(cancel?.payload?.fingerprintBefore, fingerprintOf(d.sb, STAND_IN_ADDRESS));
  await until(d, second, 'the proposal', pendingKind('approve_revision'));
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'intake').at(-1)?.marker, markerId(FORMER_WORD), 'the held call ran on the former login');
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'the former login is as it was');
  assert.equal(existsSync(newPlaceOf(d.sb)), false, 'the new place is cleared');
  assert.deepEqual(exchanges(d.sb), []);
  const running = await status(d, orderId);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'the call is not needed any more');
});

test.skipIf(!canTalk)('(16) an order a person cancels while the evaluator\'s start is held runs no evaluator once the exchange is made', async () => {
  // The order A reaches judgment with the evaluator asked; B holds a long call that its own limit ends. A's work runs 2 s
  // (and about a second more behind the wall), within the limit of a call, 5 s (the executor is set with 9; the drill
  // shortens it, `call_limit_ms`), and it ends well before B's limit does, so the exchange is still waited for then.
  const criteria = [
    { id: 'A', expected: 'result.txt says alpha', check: 'text_contains', path: 'result.txt', text: 'alpha' },
    { id: 'H', expected: 'result.txt reads kindly', check: 'human', instructions: 'Look at it.' },
  ];
  const judged = {
    match: 'alpha file',
    intake: [{ answer: proposalAnswer({ goal: 'Write the result.', deliverables: [{ path: 'result.txt', description: 'The result.' }], criteria }) }],
    negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'H', procedure: 'Print result.txt and see that it reads kindly.' }], needsPerson: [] } }],
    execute: [{ answer: doneAnswer(), edits: [{ path: 'result.txt', content: 'alpha\n' }], delayMs: 2000 }],
    commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'H', argv: ['cat', 'result.txt'] }] } }],
    judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: ['{{run:1}}'], note: 'Kind.' }] } }],
  };
  const long = { match: 'beta file', intake: [{ answer: proposalAnswer(), delayMs: 60_000 }], execute: [] };
  // The turns the service held, one snapshot per change (VIGIVELA_TEST_TURNS_FILE, a test-only view).
  const turnsFile = join(tmpdir(), `vigivela-turns-${process.pid}-judge-held`);
  rmSync(turnsFile, { force: true });
  const d: ClaudeDrill = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION }, scenarios: [judged, long] }), {}, { env: { VIGIVELA_TEST_TURNS_FILE: turnsFile, VIGIVELA_TEST_TIMES: 'call_limit_ms=5000' }, settings: ['--max-attempts', '6', '--max-tokens', '150000', '--call-timeout', '9'], wall: 'srt' });
  await acceptPolicy(d, {
    gates: { start: 'auto', change: 'auto', unblock: 'auto', accept: 'shadow' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 200_000, maxAttempts: 6 }],
    change: { widenWithin: ['docs'], maxWidenings: 1, maxRequests: 2, arbiter: true },
    limits: { negotiationRounds: 1, resolutionRuns: 2 },
  });
  putFormer(d.sb);
  // Behind the wall the stand-in cannot write its own log, so the service's records say what ran.
  const running = (orderId: string, purpose: string): boolean => queryDb(d.sb, 'SELECT 1 FROM attempts WHERE order_id = ? AND purpose = ? AND ended_at IS NULL', orderId, purpose).length > 0;
  const alpha = await submit(d, 'Write the alpha file');
  await waitFor('the work of A to run', async () => (running(alpha, 'execute') ? true : undefined));
  const beta = await submit(d, 'Write the beta file');
  await waitFor('the work of B to run', async () => (running(beta, 'intake') ? true : undefined));

  const t = await startLogin(d.sb);
  await t.waitFor('before the login is exchanged.', 30_000);
  // A's work ends while the exchange is wanted: the start of its judge call is held. A person cancels A meanwhile.
  await waitFor('the work of A to end', async () => (queryDb(d.sb, "SELECT 1 FROM attempts WHERE order_id = ? AND purpose = 'execute' AND ended_at IS NOT NULL", alpha).length > 0 ? true : undefined));
  assert.equal(exchanges(d.sb).length, 0, 'the exchange is still waited for when the work of A ended');
  await decideOk(d, 'cancel', alpha, (await status(d, alpha)).stateVersion, 'not needed any more');

  // B ends by its limit, the exchange is made, and what was held goes on.
  await t.waitFor('ok    signed in for Vigivela', 40_000);
  assert.equal((await t.end()).code, 0);
  // A's role calls each hold a turn: the negotiation's, then the held judge call's, which begins once the exchange is made.
  // Once that second turn has begun and ended, the judge call has gone as far as it will.
  const roleTurnsOfA = (): { begun: number; open: boolean } => {
    let begun = 0;
    let open = false;
    const lines = existsSync(turnsFile) ? readFileSync(turnsFile, 'utf8').split('\n').filter(Boolean) : [];
    for (const line of lines) {
      const now = (JSON.parse(line) as { turns: { kind: string; orderId: string | null }[] }).turns.some((t) => t.kind === 'role call' && t.orderId === alpha);
      if (now && !open) begun += 1;
      open = now;
    }
    return { begun, open };
  };
  await waitFor('the held judge call of A to have begun and ended', async () => {
    const seen = roleTurnsOfA();
    return seen.begun >= 2 && !seen.open ? true : undefined;
  });
  assert.deepEqual(queryDb(d.sb, 'SELECT purpose FROM role_calls WHERE order_id = ? ORDER BY rowid', alpha), [{ purpose: 'negotiate' }], 'no evaluator call was made for the order that was cancelled');
  assert.equal((await status(d, alpha)).state, 'closed');
});

test('outside a terminal vigivela login starts nothing, says what it would do and ends non-zero; with --json the same is one JSON object', async () => {
  const d = await setupClaude(base(), {}, { choose: false });
  putFormer(d.sb);
  const before = snapshot(loginDirOf(d.sb));
  const plain = await runCli(d.sb, d.sb.base, ['login']);
  assert.notEqual(plain.code, 0);
  assert.match(plain.stderr, /Outside a terminal, vigivela login starts nothing and changes nothing\./);
  assert.ok(plain.stderr.includes(`CLAUDE_CONFIG_DIR=${join(newPlaceOf(d.sb), 'login')} ${d.fake.program} auth login`), plain.stderr);
  const json = await runCli(d.sb, d.sb.base, ['login', '--json']);
  assert.notEqual(json.code, 0);
  assert.match(json.json<{ error: { message: string } }>().error.message, /starts nothing and changes nothing/);
  assert.equal(d.fake.logins().length, 0);
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before);
  assert.equal(existsSync(newPlaceOf(d.sb)), false);
  // The same for vigivela logout: it starts no sign-out, says what it would do, and changes nothing.
  const out = await runCli(d.sb, d.sb.base, ['logout']);
  assert.notEqual(out.code, 0);
  assert.match(out.stderr, /Outside a terminal, vigivela logout starts nothing and changes nothing\./);
  assert.ok(out.stderr.includes(`CLAUDE_CONFIG_DIR=${loginDirOf(d.sb)} ${d.fake.program} auth logout`), out.stderr);
  const outJson = await runCli(d.sb, d.sb.base, ['logout', '--json']);
  assert.notEqual(outJson.code, 0);
  assert.match(outJson.json<{ error: { message: string } }>().error.message, /starts nothing and changes nothing/);
  assert.equal(signOuts(d).length, 0, 'no sign-out was started');
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'the login is as it was');
});

// Acceptance 19: `vigivela logout` asks first, clears Vigivela's login only, leaves the owner's own login byte for byte, and what
// is ordered afterwards waits for a login.
test.skipIf(!canTalk)('(19) logout: a no changes nothing; a yes clears Vigivela\'s login through the program\'s own sign-out, leaves a separate own login byte for byte, and the next order waits for a login', async () => {
  const alpha = { match: 'alpha', intake: [{ answer: proposalAnswer() }], execute: [] };
  const d: ClaudeDrill = await setupClaude(base({ tokens: TOKENS, scenarios: [alpha] }), {}, { choose: false });
  putFormer(d.sb);
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING])).code, 0);
  // The owner's own login of the program: another directory, which no step of Vigivela may touch.
  const own = join(d.sb.base, 'owner-claude');
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, '.credentials.json'), formerText('planted-word-of-the-owners-own-login'));
  const ownBefore = snapshot(own);
  const before = snapshot(loginDirOf(d.sb));
  const open = await submit(d, 'Do the alpha work');
  await until(d, open, 'the proposal', pendingKind('approve_revision'));
  const transcripts: string[] = [];

  // A no changes nothing, and names the open order that would wait.
  const no = await startLogout(d.sb);
  const asked = await no.waitFor(ASK);
  assert.ok(asked.includes(open) && asked.includes(d.project), 'the open order and its project are named');
  no.send('n\n');
  await no.waitFor('Nothing was changed: the login is in force.');
  const refused = await no.end();
  transcripts.push(refused.stdout);
  assert.notEqual(refused.code, 0);
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'a no leaves the login byte for byte');
  assert.equal(signOuts(d).length, 0, 'no sign-out was started');
  const [declinedOut] = entriesOf(d.sb, 'logout.cancel');
  assert.deepEqual([declinedOut?.payload?.cancelled, declinedOut?.payload?.payerBefore, declinedOut?.payload?.fingerprintBefore, declinedOut?.payload?.waited], [true, BILLING, fingerprintOf(d.sb, STAND_IN_ADDRESS), { calls: [], ms: 0 }]);

  // A yes clears Vigivela's login only.
  const yes = await startLogout(d.sb);
  await yes.waitFor(ASK);
  yes.send('y\n');
  await yes.waitFor(`ok    ${LOGGED_OUT_WORDS}`, 30_000);
  const done = await yes.end();
  transcripts.push(done.stdout);
  assert.equal(done.code, 0, done.stdout);
  assert.equal(credentials(loginDirOf(d.sb)), null, "Vigivela's login is cleared");
  assert.deepEqual(snapshot(own), ownBefore, "the owner's own login is byte for byte the same");
  assert.deepEqual(signOuts(d).map((c) => c.configDir), [loginDirOf(d.sb)], "the program's own sign-out ran once, against Vigivela's login directory only");

  // The next order meets no login and waits for one.
  const next = await submit(d, 'Do the beta work');
  const waiting = await until(d, next, 'the wait for a login', inState('waiting_for_executor'));
  assert.match(waiting.waiting?.detail ?? '', /vigivela login/);
  assert.ok(![...transcripts, d.service.log(), databaseText(d.sb)].some((text) => text.includes(FORMER_WORD) || text.includes('someone@example.invalid')), 'no word of the login and no account is printed, logged or recorded');
});

// Acceptance 13: after `vigivela login` the orders that waited for the limit of the subscription or for a login go on, in every
// project on Claude Code, each once; what waits for a person for another cause, or is not worked by Claude Code, stays; the hold
// is lifted; and in `shadow` the retry is recorded as made by a sign-in and is not counted as agreeing with the rules.
test.skipIf(!canTalk)('(13) after login the orders that waited for the limit or a login go on once each in every project, the others stay, the hold is lifted, and a retry in shadow is recorded as made by a sign-in', async () => {
  const atLimit = { failure: { status: 429, text: "You've hit your weekly limit · resets 1am (Asia/Taipei)" } };
  const question = { answer: { outcome: 'question', question: { question: 'In which language?', evidence: ['The request names none.'], expectedDecision: 'A language.', category: 'choice_within_agreement' } } };
  const draft = { answer: proposalAnswer() };
  const refusing = (): FakeScript => ({
    auth: SUBSCRIPTION,
    authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION },
    scenarios: [
      { match: 'alpha', intake: [atLimit] },
      { match: 'golf', intake: [atLimit] },
      { match: 'bravo', intake: [atLimit] },
      { match: 'charlie', intake: [atLimit] },
      { match: 'delta', intake: [question] },
    ],
  });
  const working = (): FakeScript => ({
    ...refusing(),
    scenarios: [...['alpha', 'golf', 'bravo', 'charlie', 'echo', 'foxtrot'].map((match) => ({ match, intake: [draft] })), { match: 'delta', intake: [question] }],
  });
  const d = await setupClaude(refusing(), {}, { wall: 'srt' });
  putFormer(d.sb);
  const addProject = async (name: string): Promise<{ sb: Sandbox; project: string }> => {
    const project = await makeProject(d.sb, name);
    const init = await runCli(d.sb, project, ['init', '--accept-discovered', '--json']);
    assert.equal(init.code, 0, init.stdout + init.stderr);
    assert.equal((await choose({ sb: d.sb, project }, 'claude-code', ['--billing', BILLING])).code, 0);
    return { sb: d.sb, project };
  };
  const one = { sb: d.sb, project: d.project };
  const two = await addProject('project-two');
  const three = await addProject('project-three');
  const four = await addProject('project-four');
  // Project one: the service tries again by itself (a try is pending). Project two: the rules are in shadow. Project three: no
  // rules, so a person's retry. Project four: its executor is taken away later.
  await acceptPolicy(one, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 600 } });
  await acceptPolicy(two, { gates: { resume: 'shadow' } });

  const alpha = await submit(one, 'Do the alpha work');
  const golf = await submit(one, 'Do the golf work');
  const delta = await submit(one, 'Do the delta work');
  const bravo = await submit(two, 'Do the bravo work');
  const charlie = await submit(three, 'Do the charlie work');
  await until(one, alpha, 'a pending try', inState('waiting_for_executor'));
  await until(one, golf, 'a pending try', inState('waiting_for_executor'));
  await until(one, delta, 'the question', pendingKind('answer_question'));
  await until(two, bravo, 'the wait', inState('waiting_for_executor'));
  await until(three, charlie, 'the wait', inState('waiting_for_executor'));
  // The agent's login ends: orders submitted now wait for a login.
  writeFileSync(join(loginDirOf(d.sb), '.credentials.json'), `{"fake":true,"marker":"${FORMER_WORD}","freshUntil":null,"ended":false,"auth":{"loggedIn":false}}\n`);
  const echo = await submit(one, 'Do the echo work');
  const foxtrot = await submit(four, 'Do the foxtrot work');
  await until(one, echo, 'the wait for a login', inState('waiting_for_executor'));
  await until(four, foxtrot, 'the wait for a login', inState('waiting_for_executor'));
  assert.equal((await choose(four, 'none')).code, 0, 'the executor of project four is taken away: its order is not Claude Code');

  // While the service is stopped: golf is at a bound (the service's own try withdrawn, a person's retry left), and a hold stands.
  await d.service.stop();
  const db = new Database(d.sb.dbPath);
  db.query('UPDATE blocks SET resume_at = NULL, wait_version = NULL, rung = 4 WHERE order_id = ? AND ended_at IS NULL').run(golf);
  db.query("INSERT INTO login_holds (hold_id, kind, at, cause) VALUES ('hld_drill', 'set', ?, ?)").run(new Date().toISOString(), JSON.stringify({ orderId: null, attemptId: null, tryoutId: null, usage: [] }));
  db.close();
  d.service = await startService(d.sb);
  await d.fake.set(working());
  const waiting = [alpha, golf, bravo, charlie, echo];
  const staying = [delta, foxtrot];
  const retries = (id: string): number => queryDb<{ n: number }>(d.sb, "SELECT COUNT(*) AS n FROM order_events WHERE order_id = ? AND kind = 'retry' AND actor LIKE 'person:%'", id)[0]?.n ?? 0;
  // Behind the wall the stand-in notes no calls, so the attempts of the order are counted.
  const intakeCalls = (id: string): number => queryDb<{ n: number }>(d.sb, "SELECT COUNT(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'intake'", id)[0]?.n ?? 0;
  const alphaCalls = intakeCalls(alpha);
  const before = Object.fromEntries([...waiting, ...staying].map((id) => [id, retries(id)]));

  const t = await startLogin(d.sb);
  await t.waitFor('ok    signed in for Vigivela', 60_000);
  const done = await t.end();
  assert.equal(done.code, 0, done.stdout);
  // The command's ending lists the orders that went on, with their projects, and not the others.
  for (const [id, project] of [[alpha, one], [golf, one], [bravo, two], [charlie, three], [echo, one]] as const) {
    assert.ok(done.stdout.includes(id) && done.stdout.includes(project.project), `${id} is listed with its project`);
  }
  for (const id of staying) assert.ok(!done.stdout.includes(id), `${id} is not listed`);

  // Each went on once, and the pending try of the service fell away: alpha was tried once more, not twice.
  for (const [id, project] of [[alpha, one], [golf, one], [bravo, two], [charlie, three], [echo, one]] as const) {
    await until(project, id, `${id} went on`, pendingKind('approve_revision'));
    assert.equal(retries(id), (before[id] ?? 0) + 1, `${id} was retried once`);
    assert.equal(queryDb<{ n: number }>(d.sb, "SELECT COUNT(*) AS n FROM order_events WHERE order_id = ? AND kind = 'resumed'", id)[0]?.n, 0, `${id}: the service's own try did not follow`);
  }
  assert.equal(intakeCalls(alpha) - alphaCalls, 1, 'the order whose try was pending is tried once');
  // The others stayed.
  assert.equal(retries(delta), before[delta]);
  assert.equal((await status(one, delta)).pendingDecision?.kind, 'answer_question');
  assert.equal(retries(foxtrot), before[foxtrot]);
  assert.equal((await status(four, foxtrot)).state, 'waiting_for_executor');
  // The hold was lifted in the name of the person who signed in.
  const holds = queryDb<{ kind: string; cause: string }>(d.sb, 'SELECT kind, cause FROM login_holds ORDER BY rowid');
  assert.deepEqual(holds.map((h) => h.kind), ['set', 'lift']);
  assert.ok((JSON.parse(holds[1]?.cause ?? '{}') as { person?: string }).person?.startsWith('person:'));
  // In shadow the retry is recorded as made by a sign-in; it is neither agreeing nor disagreeing with the rules.
  const decisions = queryDb<{ gate: string; mode: string; person_command: string | null; agreed: number | null; by_sign_in: number | null }>(d.sb, 'SELECT gate, mode, person_command, agreed, by_sign_in FROM system_decisions WHERE order_id = ?', bravo);
  assert.deepEqual(decisions.map((x) => [x.gate, x.mode, x.person_command, x.agreed, x.by_sign_in]), [['resume', 'shadow', 'retry', null, 1]]);
  assert.deepEqual(exchanges(d.sb).map((e) => e.state), ['done']);
  // Each order let go on has a `retry` event whose act is the entry of the replace, with the interface it came through; the
  // exchange's row names the same entry.
  const replace = entriesOf(d.sb, 'login.replace').at(-1);
  assert.equal(rowsOf(d.sb)[0]?.act_id, replace?.entryId);
  for (const id of waiting) {
    const events = queryDb<{ act_id: string | null; interface: string | null }>(d.sb, "SELECT act_id, interface FROM order_events WHERE order_id = ? AND kind = 'retry' AND actor LIKE 'person:%' ORDER BY event_id DESC LIMIT 1", id);
    assert.deepEqual([events[0]?.act_id, events[0]?.interface], [replace?.entryId, 'cli'], `${id}: its retry names the replace`);
  }
  for (const id of staying) assert.equal(queryDb(d.sb, "SELECT 1 FROM order_events WHERE order_id = ? AND act_id = ?", id, replace?.entryId ?? '').length, 0, `${id}: nothing of the exchange is on an order it did not let go on`);
  assert.ok(![done.stdout, d.service.log(), databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)));
});
