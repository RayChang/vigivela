// The control token. A request that acts in a person's name (submit, decide,
// accept, observe, stop) is taken only from an interface that can read the
// token of the running service. Anything else that reaches the socket can
// read, and nothing more; what is refused takes no effect, and is an entry of
// the journal that names nobody and never the token presented.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { DecisionResult, ErrorRecord, OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, queryDb, runCli, startService } from '../helpers/harness.ts';
import { checksFile, controlToken, decide, inState, pendingKind, proposal, script, serviceRpc, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const SCRIPT = script([
  {
    match: 'result',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
  },
]);

function tokenPath(d: Drill): string {
  return join(d.sb.stateDir, 'control-token');
}

// Every row a person's request could have written.
function recorded(d: Drill): Record<string, number> {
  const count = (table: string): number => queryDb<{ n: number }>(d.sb, `SELECT count(*) AS n FROM ${table}`)[0]?.n ?? -1;
  return {
    orders: count('orders'),
    events: count('order_events'),
    requests: count('client_requests'),
    authorizations: count('authorizations'),
    checkSets: count('project_check_sets'),
    observations: count('observations'),
    sources: count('project_source_sets'),
  };
}

async function waitingForApproval(d: Drill): Promise<{ orderId: string; at: number }> {
  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  return { orderId, at: proposed.stateVersion };
}

test('the service writes a new token for each run, readable by its owner only, and removes it when it stops', async () => {
  const d = await setup(SCRIPT);
  const first = controlToken(d.sb);
  assert.match(first ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.equal(statSync(tokenPath(d)).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(d.sb.stateDir).filter((name) => name.startsWith('control-token')), ['control-token'], 'no temporary file is left');
  assert.equal(d.service.log().includes(first ?? 'none'), false, 'the log does not carry the token');

  assert.equal(await d.service.stop(), 0);
  assert.equal(existsSync(tokenPath(d)), false);

  d.service = await startService(d.sb);
  const second = controlToken(d.sb);
  assert.match(second ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(second, first);

  // The token of the earlier run opens nothing.
  const { orderId, at } = await waitingForApproval(d);
  const stale = await serviceRpc<ErrorRecord>(d.sb, 'order.approve', { cwd: d.project, orderId, at, requestId: 'req-stale', requester: 'someone', text: null }, { token: first });
  assert.equal(stale.status, 403);
  assert.equal(stale.body.error.code, 'not_authorized');
});

test('without the token a request made for a person is refused and changes nothing; the refusal is an entry of the journal without the token; reading needs none', async () => {
  const d = await setup(SCRIPT, { '.vigivela/checks.json': checksFile([]) });
  const { orderId, at } = await waitingForApproval(d);
  const before = recorded(d);
  const token = controlToken(d.sb) ?? '';
  const decision = { cwd: d.project, orderId, at, requestId: 'req-none', requester: 'worker', text: 'x' };
  const checks = (await serviceRpc<{ file: { digest: string } }>(d.sb, 'checks.show', { cwd: d.project }, { token: null, via: null })).body;

  const attempts: [string, unknown][] = [
    ['order.approve', decision],
    ['order.reply', decision],
    ['order.return', decision],
    ['order.cancel', decision],
    ['order.retry', decision],
    ['order.fail', decision],
    ['order.revoke', decision],
    ['order.submit', { cwd: d.project, request: 'Write another result', requestId: 'req-sub', requester: 'worker' }],
    ['checks.accept', { cwd: d.project, digest: checks.file.digest, requester: 'worker' }],
    ['order.observe', { cwd: d.project, orderId, kind: 'missed_defect', reviewId: null, criterionId: null, value: null, note: 'n', requestId: 'req-obs', requester: 'worker' }],
    ['project.init', { cwd: d.project, path: null, mode: 'accept', add: [], exclude: [] }],
    ['shutdown', {}],
  ];
  for (const sender of [{ token: null }, { token: 'x'.repeat(43) }, { token: `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}` }, { token: '' }]) {
    for (const [method, params] of attempts) {
      const refused = await serviceRpc<ErrorRecord>(d.sb, method, params, sender);
      assert.equal(refused.status, 403, `${method} with ${JSON.stringify(sender)}`);
      assert.equal(refused.body.error.code, 'not_authorized', method);
      assert.deepEqual(refused.body.error.details, { tokenPath: tokenPath(d) }, 'the refusal names the file, not the value');
      assert.equal(JSON.stringify(refused.body).includes(token), false);
    }
  }
  // An unreadable body is not looked at before the caller is admitted.
  assert.equal((await serviceRpc<ErrorRecord>(d.sb, 'order.approve', 'not an object', { token: null })).body.error.code, 'not_authorized');

  assert.deepEqual(recorded(d), before, 'nothing was changed');
  // Each refusal is an entry: the method tried, the code, nobody as the actor, and never the value presented.
  const refusals = queryDb<{ kind: string; actor: string; outcome: string; code: string }>(d.sb, "SELECT kind, actor, outcome, code FROM journal WHERE outcome <> 'done' ORDER BY entry_id");
  assert.equal(refusals.length, 4 * attempts.length + 1);
  assert.deepEqual([...new Set(refusals.map((r) => `${r.actor} ${r.outcome} ${r.code}`))], ['unknown refused not_authorized']);
  assert.deepEqual([...new Set(refusals.map((r) => r.kind))].sort(), attempts.map(([method]) => method).sort());
  const journalText = JSON.stringify(queryDb(d.sb, 'SELECT * FROM journal'));
  assert.equal(journalText.includes(token), false, 'no entry carries the token');
  assert.equal(journalText.includes('x'.repeat(43)), false, 'no entry carries the token presented');
  const still = await status(d, orderId);
  assert.equal(still.stateVersion, at);
  assert.equal(still.pendingDecision?.kind, 'approve_revision');
  const log = d.service.log();
  assert.match(log, /refused order\.approve: the control token was missing or wrong/);
  assert.match(log, /refused shutdown: the control token was missing or wrong/);
  assert.equal(log.includes(token), false, 'the log does not carry the token');

  // Reading is open to whatever reaches the socket.
  for (const [method, params] of [
    ['health', {}],
    ['order.status', { cwd: d.project, orderId }],
    ['order.list', { cwd: d.project }],
    ['order.report', { cwd: d.project, orderId }],
    ['checks.show', { cwd: d.project }],
    ['project.init', { cwd: d.project, path: null, mode: 'preview', add: [], exclude: [] }],
  ] as [string, unknown][]) {
    assert.equal((await serviceRpc<unknown>(d.sb, method, params, { token: null, via: null })).status, 200, method);
  }
  assert.deepEqual(recorded(d), before);

  // With the token, an interface has to say which one it is.
  for (const via of [null, 'executor', '']) {
    const unnamed = await serviceRpc<ErrorRecord>(d.sb, 'order.approve', decision, { via });
    assert.equal(unnamed.status, 400, String(via));
    assert.equal(unnamed.body.error.code, 'invalid_request');
  }
  assert.deepEqual(recorded(d), before);
  assert.match(d.service.log(), /refused order\.approve: no known interface was named/);
});

test('a decision records the interface it came through, on the events it wrote and on no other', async () => {
  const d = await setup(SCRIPT);
  const { orderId, at } = await waitingForApproval(d);
  const approved = await decide(d, 'approve', orderId, at);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
  await until(d, orderId, 'closure', inState('closed'));
  const events = queryDb<{ kind: string; actor: string; interface: string | null }>(d.sb, 'SELECT kind, actor, interface FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
  const byPerson = events.filter((e) => e.actor.startsWith('person:'));
  assert.ok(byPerson.length >= 1, JSON.stringify(events));
  assert.deepEqual([...new Set(byPerson.map((e) => e.interface))], ['cli']);
  assert.deepEqual([...new Set(events.filter((e) => !e.actor.startsWith('person:')).map((e) => e.interface))], [null]);

  // A second interface is recorded under its own name.
  const second = await submit(d, 'Write the result again');
  const proposed = await until(d, second, 'approval', pendingKind('approve_revision'));
  const cancelled = await serviceRpc<DecisionResult>(d.sb, 'order.cancel', { cwd: d.project, orderId: second, at: proposed.stateVersion, requestId: 'req-plugin', requester: 'someone', text: 'not needed' }, { via: 'plugin' });
  assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
  assert.deepEqual(
    queryDb<{ interface: string | null }>(d.sb, "SELECT interface FROM order_events WHERE order_id = ? AND kind = 'cancelled'", second),
    [{ interface: 'plugin' }],
  );
});

test('the CLI of a process that cannot read the token decides nothing', async () => {
  if (process.getuid?.() === 0) return; // every file is readable to root
  const d = await setup(SCRIPT);
  const { orderId, at } = await waitingForApproval(d);
  const before = recorded(d);
  chmodSync(tokenPath(d), 0o000);
  try {
    const refused = await decide(d, 'approve', orderId, at);
    assert.equal(refused.code, 1, refused.stdout + refused.stderr);
    assert.equal(refused.json<ErrorRecord>().error.code, 'not_authorized');
    const submitted = await runCli(d.sb, d.project, ['submit', 'Write the result twice', '--json']);
    assert.equal(submitted.code, 1);
    assert.equal(submitted.json<ErrorRecord>().error.code, 'not_authorized');
    // It can still read.
    const seen = await runCli(d.sb, d.project, ['status', orderId, '--json']);
    assert.equal(seen.code, 0);
    assert.equal(seen.json<OrderStatus>().stateVersion, at);
    assert.deepEqual(recorded(d), before);
  } finally {
    chmodSync(tokenPath(d), 0o600);
  }
  // With the token readable again, the same decision goes through.
  const approved = await decide(d, 'approve', orderId, at);
  assert.equal(approved.code, 0, approved.stdout + approved.stderr);
});
