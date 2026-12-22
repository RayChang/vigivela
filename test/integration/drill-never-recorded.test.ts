// Drill "Never recorded" (the audit trail, section 11 of its specification). Distinct words are planted where a value
// must never be copied from: a control token presented to the socket, a key in the project's key file that an act
// names by its reference, and the text of a request. Then none of them may be found where it must not be: the token
// and the key in no file of the state directory (the database, its write-ahead log, the log) and not in the service's
// log; the request's text in no entry of the journal (it stays in the order). Each later slice of the audit trail
// extends this drill with the words of what it records. Slice 4: a value in a variable of the service's environment
// that a credential reference names, which a start records as set and never by its value. Slice 5: the account Claude
// Code's status names, which the service reads only to make a keyed fingerprint of it. Slice 3: a word in a project
// document given to the agent as context and a word in a file the agent reads (what its tool returned), which no file,
// log or record may hold, not even the store of what calls sent and did, read through its reader; and a word and a key
// of a known shape in what the agent says, which are kept in the way of its call only, the key masked. The words of a login
// (its file's marker, the address of the account it is signed in to, and its keyed fingerprint) are watched in
// drill-claude-login-exchange, where the exchanges and sign-outs are driven.
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, JournalView, OrderCallsView } from '../../src/core/contracts.ts';
import { VERSION } from '../../src/core/version.ts';
import { readOrderCalls } from '../../src/store/calls.ts';
import { doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION, useFakeClaude, type FakeScript } from '../helpers/claude.ts';
import { queryDb, runCli, cleanup, startService } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, script, serviceRpc, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const TOKEN_WORD = 'plantedtokenword';
const KEY_WORD = 'plantedkeyword';
const REQUEST_WORD = 'plantedrequestword';
const VARIABLE_WORD = 'plantedvariableword';
const ACCOUNT_WORD = 'plantedaccountword';
const DOCUMENT_WORD = 'planteddocumentword';
const READ_WORD = 'plantedreadword';
const SAID_WORD = 'plantedsaidword';
const SAID_KEY = 'sk-plantedsaidkey0123456789';

// Every regular file under a directory, as text.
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

test('a token presented, a key named by its reference and a request\'s text are kept out of what the journal records', async () => {
  const d = await setup(script([{ match: REQUEST_WORD, intake: [{ respond: 'proposal', proposal: proposal() }] }]), {}, 'project', { VIGIVELA_MODEL_API_URL: 'http://127.0.0.1:9/v1', VIGIVELA_PLANTED_KEY: `${VARIABLE_WORD}-0123456789` });
  // The key lies in the project's key file, which init made; the act names it by its reference only.
  await appendFile(join(d.project, '.vigivela/secrets/keys.env'), `PLANTED=sk-${KEY_WORD}-0123456789\n`);
  const asked = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', 'file:PLANTED', '--json']);
  const billing = asked.json<ErrorRecord>().error.details?.billingSource;
  assert.equal(typeof billing, 'string', asked.stdout);
  const chosen = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', 'file:PLANTED', '--billing', String(billing), '--json']);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  // A token that is not the service's, presented with an act.
  const refused = await serviceRpc<ErrorRecord>(d.sb, 'order.submit', { cwd: d.project, request: 'x', requestId: 'req-t', requester: 'mallory' }, { token: `${TOKEN_WORD}-${'t'.repeat(26)}`, caller: { user: 'mallory', program: 'curl' } });
  assert.equal(refused.body.error.code, 'not_authorized');
  const orderId = await submit(d, `Write the result ${REQUEST_WORD}`);

  const view = await runCli(d.sb, d.project, ['journal', '--json']);
  assert.equal(view.code, 0, view.stderr);
  const entries = view.json<JournalView>().entries;
  const kinds = entries.map((e) => [e.kind, e.outcome]);
  assert.deepEqual(kinds.filter(([k]) => k !== 'project.init' && !k?.startsWith('service.')), [['order.submit', 'done'], ['order.submit', 'refused'], ['config.executor', 'done'], ['config.executor', 'refused']]);
  // What the acts did is recorded by reference.
  const choice = entries.find((e) => e.kind === 'config.executor' && e.outcome === 'done');
  assert.equal((choice?.payload as { credential?: string }).credential, 'file:PLANTED');
  assert.equal(entries.find((e) => e.kind === 'order.submit' && e.outcome === 'done')?.orderId, orderId);
  const rows = JSON.stringify(queryDb(d.sb, 'SELECT * FROM journal'));
  assert.equal(rows.includes(REQUEST_WORD), false, 'the text of a request stays in the order, out of the journal');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM orders WHERE original_request LIKE ?', `%${REQUEST_WORD}%`)[0]?.n, 1);
  // The intake call records the wall it ran behind (the service's own choice here), the version of Vigivela that made it,
  // and no account: this executor names none (the audit trail, slice 5).
  const intake = queryDb<Record<string, unknown>>(d.sb, 'SELECT * FROM attempts WHERE order_id = ?', orderId);
  assert.deepEqual(
    intake.map((r) => [typeof r.walls === 'string' ? JSON.parse(r.walls) : r.walls, r.vigivela_version, r.account_fingerprint]),
    [[[{ purpose: 'call', mode: 'srt', from: 'default' }], VERSION, null]],
  );

  // The project's executor is chosen again with a key in a variable of the service's environment. The next start
  // records that variable as set, and as named by a credential reference; its value is nowhere.
  const byVariable = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', 'env:VIGIVELA_PLANTED_KEY', '--json']);
  const variableBilling = byVariable.json<ErrorRecord>().error.details?.billingSource;
  assert.equal(typeof variableBilling, 'string', byVariable.stdout);
  const variableChosen = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', 'env:VIGIVELA_PLANTED_KEY', '--billing', String(variableBilling), '--json']);
  assert.equal(variableChosen.code, 0, variableChosen.stdout + variableChosen.stderr);
  assert.equal(await d.service.stop(), 0);
  // Claude Code is on the machine too, logged in to an account with a planted word: the next start and the look of
  // `config` ask it who pays, and read its account only to make a fingerprint of it.
  await useFakeClaude(d.sb, { auth: { ...SUBSCRIPTION, email: `${ACCOUNT_WORD}@example.invalid`, orgName: `${ACCOUNT_WORD} Org` }, scenarios: [] });
  d.service = await startService(d.sb);
  const looked = await runCli(d.sb, d.project, ['config', '--json']);
  assert.equal(looked.code, 0, looked.stdout + looked.stderr);
  assert.equal(looked.stdout.includes(ACCOUNT_WORD), false, 'what config shows of Claude Code names no account');
  assert.ok(existsSync(join(d.sb.stateDir, 'account-key')), 'the account was read: the key of its fingerprint was made');
  const starts = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM journal WHERE kind = 'service.start' ORDER BY at, entry_id").map((r) => JSON.parse(r.payload) as { variables: Record<string, unknown>; credentialVariables: Record<string, boolean> });
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[0]?.variables.VIGIVELA_PLANTED_KEY, { kind: 'other', set: true }, 'a variable the start does not know is kept as set');
  assert.deepEqual(starts[1]?.variables.VIGIVELA_PLANTED_KEY, { kind: 'credential', set: true });
  assert.deepEqual(starts[1]?.credentialVariables, { VIGIVELA_PLANTED_KEY: true });
  assert.deepEqual(starts[1]?.variables.VIGIVELA_MODEL_API_URL, { kind: 'address', value: 'http://127.0.0.1:9/v1' });

  // Stopped, so that everything the service wrote is in its files.
  assert.equal(await d.service.stop(), 0);
  const files = filesUnder(d.sb.stateDir);
  assert.ok(files.some((f) => f.path.endsWith('vigivela.db')));
  assert.equal(JSON.stringify(queryDb(d.sb, 'SELECT * FROM journal')).includes(VARIABLE_WORD), false, 'the variable\'s value is in no entry');
  for (const word of [TOKEN_WORD, KEY_WORD, VARIABLE_WORD, ACCOUNT_WORD]) {
    assert.deepEqual(files.filter((f) => f.text.includes(word)).map((f) => f.path), [], `${word} is in no file of the state directory`);
    assert.equal(d.service.log().includes(word), false, `${word} is not in the service's log`);
  }
});

test('what an agent was sent and did is kept with its call: a word of a document given as context and one of a file it read are in no file, log or record, and what it said is kept in its way alone, a key in it masked', async () => {
  const flow = { match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }] };
  const d = await setupClaude({ auth: SUBSCRIPTION, planted: READ_WORD, said: `${SAID_WORD} ${SAID_KEY}`, scenarios: [flow] } as FakeScript, { 'AGENTS.md': `Write kindly. ${DOCUMENT_WORD}\n` });
  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  // The agent was given the document with each call, and read a file and said its words in each.
  const prints = d.fake.prints();
  assert.equal(prints.length, 2);
  assert.ok(prints.every((p) => p.prompt?.includes(DOCUMENT_WORD)), 'the document was given');

  // What the agent said is kept in the way of each call, its key masked; what it read is kept by its size only.
  const shown = await runCli(d.sb, d.project, ['report', orderId, '--calls', '--json']);
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  const calls = shown.json<OrderCallsView>();
  assert.deepEqual(calls.runs.map((c) => c.way?.[0]), [0, 1].map(() => ({ kind: 'message', text: `I will read the file. ${SAID_WORD} <key>` })));
  // `status` shows none of it.
  const status = await runCli(d.sb, d.project, ['status', orderId, '--json']);
  assert.equal(status.code, 0, status.stderr);
  for (const word of [SAID_WORD, SAID_KEY, DOCUMENT_WORD, READ_WORD]) assert.equal(status.stdout.includes(word), false, `${word} is not in status`);

  // Stopped, so that everything the service wrote is in its files.
  assert.equal(await d.service.stop(), 0);
  const files = filesUnder(d.sb.stateDir);
  assert.ok(files.some((f) => f.path.endsWith('vigivela.db')));
  for (const word of [DOCUMENT_WORD, READ_WORD, SAID_KEY]) {
    assert.deepEqual(files.filter((f) => f.text.includes(word)).map((f) => f.path), [], `${word} is in no file of the state directory`);
  }
  for (const word of [DOCUMENT_WORD, READ_WORD, SAID_WORD, SAID_KEY]) assert.equal(d.service.log().includes(word), false, `${word} is not in the service's log`);
  // The store of texts and ways, read through its own reader (it is compressed): the said word is there, and only it.
  const store = new Database(d.sb.dbPath, { readonly: true });
  try {
    const kept = JSON.stringify(readOrderCalls(store, orderId));
    assert.ok(kept.includes(SAID_WORD), 'what the agent said is kept');
    for (const word of [DOCUMENT_WORD, READ_WORD, SAID_KEY]) assert.equal(kept.includes(word), false, `${word} is not in the store`);
  } finally {
    store.close();
  }
});
