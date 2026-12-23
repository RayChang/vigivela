import { afterEach, test } from 'bun:test';
import { accountFingerprint } from '../../src/core/paths.ts';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { acceptPolicy, decideOk, inState, pendingKind, serviceRpc, setup, submit, until } from '../helpers/orders.ts';
import { canTalk, cleanup, makeSandbox, makeTempDir, openTerminal, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import type { LoginShowResult } from '../../src/core/protocol.ts';
import { shellQuote } from '../../src/engine/sandbox-runtime.ts';
import { wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

test('the Codex protocol fixture proposes and completes an approved copy edit and evaluator check through the real service', async () => {
  const fixtureDir = await makeTempDir('vgv-codex-fixture-');
  const fixture = join(fixtureDir, 'fake-codex.ts');
  copyFileSync(join(import.meta.dir, '../helpers/fake-codex.ts'), fixture);
  const d = await setup({ codexFixture: [process.execPath, fixture] }, { 'source.txt': 'source' }, 'project', wallEnv('srt'));
  await acceptPolicy(d, {
    gates: { start: 'auto', accept: 'shadow' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
    limits: { negotiationRounds: 1 },
  });
  const id = await submit(d, 'Write the requested Codex result.');
  const proposal = await until(d, id, 'fixture proposal', pendingKind('approve_revision')).catch(error => {
    const attempts = queryDb(d.sb, 'SELECT response FROM attempts WHERE order_id = ?', id);
    throw new Error(String(error) + '\n' + d.service.log() + '\n' + JSON.stringify(attempts));
  });
  await decideOk(d, 'approve', id, proposal.stateVersion);
  await until(d, id, 'fixture judgment', pendingKind('judge_criteria'));
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'written');
  assert.equal(existsSync(join(d.project, 'outside.txt')), false);
  const checks = queryDb<{ outcome: string }>(d.sb, 'SELECT outcome FROM check_runs WHERE order_id = ? AND role_call_id IS NOT NULL', id);
  assert.deepEqual(checks, [{ outcome: 'completed' }]);
  const attempts = queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? AND purpose = \'execute\'', id);
  const response = JSON.parse(attempts[0]!.response);
  assert.equal(response.usage.length, 1);
  assert.equal(response.usage[0].totalTokens, 17);
  assert.equal(response.usage[0].models[0].freshInputTokens, 9);
});

test.skipIf(!canTalk)('Codex login, quota wait, replacement and logout use only its own grant and retry its waiting order', async () => {
  const fixtureDir = await makeTempDir('vgv-codex-account-');
  const fixture = join(fixtureDir, 'fake-codex.ts');
  const program = join(fixtureDir, 'codex');
  copyFileSync(join(import.meta.dir, '../helpers/fake-codex.ts'), fixture);
  writeFileSync(program, `#!/bin/sh\ntest -n "\${CODEX_HOME:-}" || exit 97\nexec ${shellQuote(process.execPath)} ${shellQuote(fixture)} --fixture-home "$CODEX_HOME" "$@"\n`, { mode: 0o700 });
  const d = await setup({ codexFixture: [process.execPath, fixture], codexLoginProgram: program }, { 'source.txt': 'source' }, 'project', wallEnv('srt'));
  const own = join(d.sb.base, 'vigivela-codex', 'login');
  const other = join(d.sb.base, 'vigivela-claude', 'login');
  mkdirSync(other, { recursive: true, mode: 0o700 });
  const otherMarker = join(other, 'synthetic-marker');
  writeFileSync(otherMarker, 'other agent');
  const ownerHome = join(d.sb.base, 'home', '.codex');
  mkdirSync(ownerHome, { recursive: true, mode: 0o700 });
  const ownerMarker = join(ownerHome, 'private-marker');
  writeFileSync(ownerMarker, 'owner marker', { mode: 0o600 });
  const before = (await serviceRpc<LoginShowResult>(d.sb, 'login.show', { agent: 'codex-cli' })).body;
  assert.equal(before.ok, true);
  assert.equal(before.present, false);
  assert.equal(before.dir, own);
  async function signIn(): Promise<void> {
    const t = openTerminal(d.sb, d.project, ['login']);
    await t.waitFor('Choose (no default): ');
    t.send('2\n');
    const ended = await t.end(30_000);
    assert.equal(ended.code, 0, ended.stdout + ended.stderr + d.service.log());
    assert.equal(existsSync(join(own, 'auth.json')), true);
  }
  await signIn();
  const choose = await runCli(d.sb, d.project, ['config', 'executor', 'codex-cli', '--billing', 'subscription:plus', '--model', 'fixture-model', '--json']);
  assert.equal(choose.code, 0, choose.stdout + choose.stderr);
  writeFileSync(join(own, 'fixture-quota'), 'blocked');
  const orderId = await submit(d, 'Wait for the Codex subscription.');
  await until(d, orderId, 'Codex quota refusal', inState('waiting_for_executor')).catch(error => {
    throw new Error(String(error) + '\n' + d.service.log() + '\n' + JSON.stringify(queryDb(d.sb, 'SELECT response FROM attempts WHERE order_id = ?', orderId)));
  });
  const attempts = queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ?', orderId);
  assert.equal(JSON.parse(attempts[0]!.response).reason, 'quota');
  assert.equal(typeof JSON.parse(attempts[0]!.response).passes.until, 'string');
  await signIn();
  await until(d, orderId, 'the retried Codex proposal', pendingKind('approve_revision'));
  const rows = queryDb<{ agent: string; state: string; payer: string }>(d.sb, 'SELECT agent, state, payer FROM login_exchanges ORDER BY rowid');
  assert.deepEqual(rows, [
    { agent: 'codex-cli', state: 'done', payer: 'subscription:plus' },
    { agent: 'codex-cli', state: 'done', payer: 'subscription:plus' },
  ]);
  // The plans and the keyed fingerprints of the accounts, and the act of each exchange. The first had no login before; the
  // second found the same account, so its fingerprint is the same before and after. The orders that waited were let go on by
  // the entry of the second replace.
  const facts = queryDb<{ act_id: string | null; payer_before: string | null; fingerprint_before: string | null; fingerprint_after: string | null; waited: string | null }>(d.sb, 'SELECT act_id, payer_before, fingerprint_before, fingerprint_after, waited FROM login_exchanges ORDER BY rowid');
  const replaces = queryDb<{ entry_id: string }>(d.sb, "SELECT entry_id FROM journal WHERE kind = 'login.replace' ORDER BY rowid").map(entry => entry.entry_id);
  const account = accountFingerprint('codex-fixture@example.invalid', join(d.sb.stateDir, 'account-key'));
  assert.match(account ?? '', /^[0-9a-f]{64}$/);
  assert.deepEqual(facts.map(f => [f.act_id, f.payer_before, f.fingerprint_before, f.fingerprint_after]), [
    [replaces[0], null, null, account],
    [replaces[1], 'subscription:plus', account, account],
  ]);
  assert.ok(facts.every(f => (JSON.parse(f.waited ?? 'null') as { ms: number }).ms === 0));
  assert.deepEqual(queryDb<{ act_id: string | null }>(d.sb, "SELECT act_id FROM order_events WHERE order_id = ? AND kind = 'retry' AND actor LIKE 'person:%' ORDER BY event_id DESC LIMIT 1", orderId), [{ act_id: replaces[1] }]);
  const logout = openTerminal(d.sb, d.project, ['logout']);
  await logout.waitFor('Choose (no default): ');
  logout.send('2\n');
  await logout.waitFor('Clear Vigivela’s Codex CLI login?');
  logout.send('y\n');
  const end = await logout.end(30_000);
  assert.equal(end.code, 0, end.stdout + end.stderr);
  assert.equal(existsSync(join(own, 'auth.json')), false);
  assert.equal(readFileSync(otherMarker, 'utf8'), 'other agent');
  assert.equal(readFileSync(ownerMarker, 'utf8'), 'owner marker');
  const fingerprints = queryDb<{ account_fingerprint: string | null }>(d.sb, 'SELECT account_fingerprint FROM attempts WHERE order_id = ? ORDER BY rowid', orderId);
  assert.ok(fingerprints.length >= 2);
  assert.match(fingerprints[0]!.account_fingerprint ?? '', /^[0-9a-f]{64}$/);
  assert.ok(fingerprints.every(row => row.account_fingerprint === fingerprints[0]!.account_fingerprint));
  const journal = queryDb<{ kind: string; payload: string }>(d.sb, "SELECT kind, payload FROM journal WHERE outcome = 'done' AND (kind LIKE 'login.%' OR kind LIKE 'logout.%')");
  assert.ok(journal.some(entry => entry.kind === 'login.replace'));
  assert.ok(journal.some(entry => entry.kind === 'logout.run'));
  // The sign-out's `done` carries the plan and the keyed fingerprint of the login it removed.
  const removed = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM journal WHERE kind = 'logout.state' ORDER BY rowid").map(entry => JSON.parse(entry.payload) as Record<string, unknown>).find(payload => payload.state === 'done');
  assert.deepEqual([removed?.payerBefore, removed?.fingerprintBefore], ['subscription:plus', account]);
  assert.ok(journal.every(entry => JSON.parse(entry.payload).agent === 'codex-cli'));
  assert.ok(journal.every(entry => !entry.payload.includes('codex-fixture@example.invalid')));
});

test.skipIf(!canTalk)('a service whose Codex takes long to answer its version check listens and works all the same, and stops at once with nothing left of the check', async () => {
  const sb = await makeSandbox();
  const program = join(sb.base, 'slow-codex');
  await writeFile(program, '#!/bin/sh\nsleep 285\n', { mode: 0o755 });
  Object.assign(sb.env, wallEnv('srt'), { VIGIVELA_CODEX: program });
  // startService waits until the service answers; the check would run for 285 s.
  const service = await startService(sb);
  const running = (): boolean => spawnSync('pgrep', ['-f', '^sleep 285$']).status === 0;
  await waitFor('the version check to run', async () => (running() ? true : undefined));
  assert.equal((await serviceRpc(sb, 'machine.show', {})).status, 200);
  const stopped = await runCli(sb, sb.base, ['service', 'stop']);
  assert.equal(stopped.code, 0, stopped.stderr);
  await waitFor('the service to end', async () => (/service stopped/.test(service.log()) ? true : undefined));
  assert.equal(running(), false, 'the version check outlived the service');
  assert.doesNotMatch(service.log(), /could not be removed|could not be prepared/);
});
