// Drills "A safe change of account" (`vigivela login`, spec section 5, slice 4a; acceptance 14, 15, 17 and 18). The program is
// the stand-in (test/helpers/fake-claude.ts); the owner is played through a pseudo-terminal. Every login is made up and holds
// a planted word, which no output, log or record may carry.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXCHANGE_POINTS } from '../../src/service/login.ts';
import { BILLING, choose, config, doneAnswer, markerId, proposalAnswer, setupClaude, SUBSCRIPTION, standInPaths, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { canTalk, cleanup, openTerminal, queryDb, runCli, startService, waitFor, type Sandbox, type TerminalSession } from '../helpers/harness.ts';
import { decideOk, pendingKind, serviceRpc, status, submit, until } from '../helpers/orders.ts';
import { wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const FORMER_WORD = 'planted-word-of-the-former-login';
const NEW_WORD = 'planted-word-of-the-new-login';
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

// `vigivela login`, the agent chosen and the sign-in started.
async function startLogin(sb: Sandbox): Promise<TerminalSession> {
  const t = openTerminal(sb, sb.base, ['login']);
  await t.waitFor('Which coding agent do you sign in to?');
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  return t;
}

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
  assert.equal(d.fake.logins().length, 5);
  assert.deepEqual(exchanges(d.sb), [], 'no exchange was wanted');
  assert.ok(![...seen, d.service.log(), databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)), 'no login word is printed, logged or recorded');
});

test.skipIf(!canTalk)('(15) a service ended between each two steps of the exchange starts with one whole login, the former or the new, the check of its place passes, and the record says what became of it', async () => {
  const d = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION } }), {}, { choose: false });
  // Where each point leaves the files: the first two before the new login took its place, the other two after.
  const expected: Record<string, { word: string; repaired: string; state: string }> = {
    after_record: { word: FORMER_WORD, repaired: 'cleared', state: 'failed' },
    after_first_rename: { word: FORMER_WORD, repaired: 'restored', state: 'failed' },
    after_second_rename: { word: NEW_WORD, repaired: 'finished', state: 'done' },
    after_delete: { word: NEW_WORD, repaired: 'completed', state: 'done' },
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
  }
  assert.ok(![...logs, databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)), 'no login word is logged or recorded');
});

test.skipIf(!canTalk)('(17, 18) with another plan the owner is asked first and a no leaves the former login in force; no call behind the wall can read the new place meanwhile; a yes makes the exchange; nothing of a login is printed, logged or recorded', async () => {
  const peeks = (sb: Sandbox): string[] => [newPlaceOf(sb), join(newPlaceOf(sb), 'login'), join(newPlaceOf(sb), 'login', '.credentials.json'), `${join(newPlaceOf(sb), 'login')}.lock`];
  const script = (sb: Sandbox): FakeScript => ({
    auth: SUBSCRIPTION,
    tokens: TOKENS,
    authLogin: { marker: NEW_WORD, auth: PRO },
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
  assert.deepEqual(peeked[peeks(d.sb)[0] ?? ''], [], 'the new place is shown empty');
  assert.ok(!JSON.stringify(peeked).includes(NEW_WORD), 'no word of the new login was seen');

  t.send('n\n');
  await t.waitFor('Nothing was changed: the former login is in force.');
  transcripts.push((await t.end()).stdout);
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'a no leaves the former login byte for byte');
  assert.equal(existsSync(newPlaceOf(d.sb)), false);
  assert.deepEqual(exchanges(d.sb), []);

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

  const text = [...transcripts, d.service.log(), databaseText(d.sb)].join('\n');
  assert.ok(!text.includes(NEW_WORD) && !text.includes(FORMER_WORD), 'no word of a login is printed, logged or recorded');
});

const turnsFile = (): string => {
  const file = join(tmpdir(), `vigivela-turns-${process.pid}-login-exchange`);
  rmSync(file, { force: true });
  return file;
};

test.skipIf(!canTalk)('the exchange is refused while a call holds a turn, keeps the sign-in, and a second try succeeds; the next call runs on the new login', async () => {
  const turns = turnsFile();
  const hold = { match: 'alpha file', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] };
  const next = { match: 'beta file', intake: [{ answer: proposalAnswer() }], execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }] };
  const d: ClaudeDrill = await setupClaude(base({ authLogin: { marker: NEW_WORD, auth: SUBSCRIPTION }, scenarios: [hold, next] }), {}, { env: { VIGIVELA_TEST_TURNS_FILE: turns } });
  putFormer(d.sb);
  const before = snapshot(loginDirOf(d.sb));
  const orderId = await submit(d, 'Write the alpha file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await waitFor('the call to run', async () => (d.fake.prints().some((c) => c.purpose === 'execute') ? true : undefined));

  const t = await startLogin(d.sb);
  const refused = await t.waitFor('Try again? [Y/n] ', 30_000);
  assert.ok(refused.includes(`Not now: attempt of order ${orderId} run.`), refused);
  assert.ok(refused.includes('The sign-in is kept; you need not sign in again.'));
  assert.deepEqual(snapshot(loginDirOf(d.sb)), before, 'nothing was changed');
  assert.ok(credentials(join(newPlaceOf(d.sb), 'login'))?.includes(NEW_WORD), 'the new login is kept for the second try');
  assert.deepEqual(exchanges(d.sb), [], 'a refused exchange is not recorded');
  assert.equal(d.fake.logins().length, 1);

  // The call ends (the order is cancelled), and the owner tries again without signing in again.
  const running = await status(d, orderId);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'the call is not needed any more');
  await waitFor('every turn to end', async () => {
    const last = readFileSync(turns, 'utf8').split('\n').filter(Boolean).at(-1);
    const snap = last === undefined ? null : (JSON.parse(last) as { turns: unknown[] });
    return snap !== null && snap.turns.length === 0 ? true : undefined;
  });
  t.send('\n');
  await t.waitFor('ok    signed in for Vigivela');
  const done = await t.end();
  assert.equal(done.code, 0, done.stdout);
  assert.equal(d.fake.logins().length, 1, 'one sign-in served both tries');
  assert.ok(credentials(loginDirOf(d.sb))?.includes(NEW_WORD), 'the new login is in force');
  assert.deepEqual(exchanges(d.sb).map((e) => e.state), ['done']);

  // The next calls of the program run on the new login.
  const shown = await config(d);
  assert.equal(shown.connections[0]?.status, 'ready');
  assert.equal(d.fake.calls().filter((c) => c.kind === 'auth').at(-1)?.marker, markerId(NEW_WORD));
  const second = await submit(d, 'Write the beta file');
  const proposal2 = await until(d, second, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', second, proposal2.stateVersion);
  await until(d, second, 'closure', (s) => s.state === 'closed');
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'execute').at(-1)?.marker, markerId(NEW_WORD), 'the run was made on the new login');
  assert.ok(![done.stdout, d.service.log(), databaseText(d.sb)].some((text) => text.includes(NEW_WORD) || text.includes(FORMER_WORD)));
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
});
