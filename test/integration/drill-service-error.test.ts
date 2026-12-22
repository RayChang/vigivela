// An error inside the service does not leave an order standing still with nobody told: the step is tried once more, and
// then the order waits for its owner (tasks/2026-12-20-notify-waiting-owner, section 13).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

// A call cut short by an error is an attempt, so the next one takes the next step of the script.
const DRAFTS = { respond: 'proposal', proposal: proposal() };
const WRITES = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'one\n' }] };
const WORK = { match: 'do it', intake: [DRAFTS, DRAFTS, DRAFTS], execute: [WRITES, WRITES, WRITES] };
// The second try comes 0.2 s after the error instead of the product's 5 s (src/core/test-times.ts): the drills wait for
// what follows it, not for the time. The drill of a service stopped before the second try keeps the 5 s.
const SOON = { VIGIVELA_TEST_TIMES: 'second_try_ms=200' };
const faulty = (...faults: string[]): Promise<Drill> => setup(script([WORK]), {}, 'project', { ...SOON, VIGIVELA_TEST_FAULT: faults.join(',') });
const engineErrors = (d: Drill): number => d.service.log().split('\n').filter((l) => l.includes('engine error:')).length;
const stepErrors = (d: Drill, orderId: string): { actor: string; outcome: string; code: string | null; message: string | null; payload: string | null }[] =>
  queryDb(d.sb, "SELECT actor, outcome, code, message, payload FROM journal WHERE order_id = ? AND kind = 'error.step' ORDER BY at, rowid", orderId);
const attempts = (d: Drill, orderId: string): { purpose: string; outcome: string | null; ended_at: string | null }[] =>
  queryDb(d.sb, 'SELECT purpose, outcome, ended_at FROM attempts WHERE order_id = ? ORDER BY started_at, rowid', orderId);

// The order as far as the approval of its revision, which is given.
async function approved(d: Drill): Promise<string> {
  const orderId = await submit(d, 'do it');
  const s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, s.stateVersion);
  return orderId;
}

async function restart(d: Drill, env: Record<string, string | undefined> = {}): Promise<void> {
  await d.service.stop();
  for (const [name, value] of Object.entries(env)) {
    if (value === undefined) delete d.sb.env[name];
    else d.sb.env[name] = value;
  }
  d.service = await startService(d.sb);
}

const CASES = [
  { fault: 'intake_error', start: (d: Drill) => submit(d, 'do it'), step: 'the drafting of the work order', asked: 0 },
  { fault: 'intake_apply_error', start: (d: Drill) => submit(d, 'do it'), step: 'the drafting of the work order', asked: 1 },
  { fault: 'work_error', start: approved, step: 'the work', asked: 3 },
  { fault: 'work_apply_error', start: approved, step: 'the work', asked: 2 },
  { fault: 'review_error', start: approved, step: 'the review of the result', asked: 2 },
];

for (const { fault, start, step, asked } of CASES) {
  test(`${fault}: after the second error in a row the order waits for its owner, and goes on from there once the cause is gone`, async () => {
    const d = await faulty(fault);
    const orderId = await start(d);
    const s = await until(d, orderId, 'the block', inState('blocked'));
    assert.equal(s.waiting?.cause, 'service_error');
    assert.equal(s.waiting?.detail, `An error inside Vigivela stopped ${step} twice (test fault: ${fault}). The service's log has the particulars.`);
    assert.equal(s.nextAction.actor, 'person');
    assert.deepEqual(s.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
    assert.equal(engineErrors(d), 2, d.service.log());
    // The first error is an entry of the service with its stack and its second try; the second, the same error within
    // the hour, is counted with it and not written.
    const [entry, ...more] = stepErrors(d, orderId);
    assert.equal(more.length, 0, JSON.stringify(more));
    assert.deepEqual([entry?.actor, entry?.outcome, entry?.code, entry?.message], ['service', 'failed', 'internal', `test fault: ${fault}`]);
    const followed = JSON.parse(entry?.payload ?? 'null') as { then: string; secondTryAt?: string; stack: string[] };
    assert.equal(followed.then, 'second_try');
    assert.match(followed.secondTryAt ?? '', /^2\d{3}-/);
    assert.ok(followed.stack.length > 0 && followed.stack.every((f) => f.startsWith('at ')), JSON.stringify(followed.stack));
    const made = attempts(d, orderId);
    assert.equal(made.length, asked, JSON.stringify(made));
    assert.ok(made.every((a) => a.ended_at !== null), 'no call is left open');
    assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM claims WHERE order_id = ? AND status = 'active'", orderId)[0]?.n, 0, 'no claim is left');
    // The owner is told by the command that waits for it.
    const told = await runCli(d.sb, d.project, ['wait']);
    assert.equal(told.code, EXIT.ok, told.stderr);
    assert.ok(told.stdout.includes(orderId));

    // Blocked is blocked: a restart with the cause still there changes nothing.
    await restart(d);
    assert.equal((await status(d, orderId)).stateVersion, s.stateVersion);
    await restart(d, { VIGIVELA_TEST_FAULT: undefined });
    await decideOk(d, 'retry', orderId, s.stateVersion);
    if (s.revision === 1 && step === 'the drafting of the work order') {
      const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
      await decideOk(d, 'approve', orderId, proposed.stateVersion);
    }
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    assert.equal((await report(d, orderId)).report?.outcome, 'succeeded');
    assert.equal(engineErrors(d), 0);
  }, 60_000);
}

test('an error around the call of a role leaves no call open, and the retry asks afresh', async () => {
  const draft = proposal({ budget: { maxTokens: 5000, maxAttempts: 3 } });
  const d = await setup(
    script([{ match: 'do it', intake: [{ respond: 'proposal', proposal: draft }, { respond: 'proposal', proposal: draft }], negotiate: [{ respond: 'agree' }, { respond: 'agree' }, { respond: 'agree' }], execute: [WRITES] }]),
    {},
    'project',
    { ...SOON, VIGIVELA_TEST_FAULT: 'role_error' },
  );
  await acceptPolicy(d, { gates: { start: 'auto' }, admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 10_000, maxAttempts: 6 }], limits: { negotiationRounds: 1 } });
  const orderId = await submit(d, 'do it');
  const s = await until(d, orderId, 'the block', inState('blocked'));
  assert.match(s.waiting?.detail ?? '', /^An error inside Vigivela stopped the drafting of the work order twice \(test fault: role_error\)/);
  const calls = queryDb<{ outcome: string | null; ended_at: string | null; applied_at: string | null }>(d.sb, 'SELECT outcome, ended_at, applied_at FROM role_calls WHERE order_id = ?', orderId);
  assert.equal(calls.length, 2);
  assert.ok(calls.every((c) => c.outcome === 'interrupted' && c.ended_at !== null && c.applied_at !== null), JSON.stringify(calls));
  await restart(d, { VIGIVELA_TEST_FAULT: undefined });
  await decideOk(d, 'retry', orderId, s.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal((await report(d, orderId)).report?.usage.unmeasuredCalls, 2, 'what the two calls used is unknown, and said so');
}, 60_000);

test('the work copy of an attempt that an error stopped is gone when the order waits', async () => {
  const edits = { respond: 'artifacts', files: [], edits: [{ path: 'result.txt', content: 'one\n' }] };
  const d = await setup({ ...script([{ ...WORK, execute: [edits, edits, edits] }]), writes: 'work_copy' }, {}, 'project', { ...SOON, VIGIVELA_TEST_FAULT: 'work_apply_error' });
  const orderId = await approved(d);
  const s = await until(d, orderId, 'the block', inState('blocked'));
  assert.deepEqual(readdirSync(join(d.sb.stateDir, 'work')), []);
  await restart(d, { VIGIVELA_TEST_FAULT: undefined });
  await decideOk(d, 'retry', orderId, s.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'one\n');
}, 60_000);

test('the owner can also close the order that an error stopped, as failed or cancelled', async () => {
  const d = await faulty('work_error');
  for (const [command, outcome] of [['fail', 'failed'], ['cancel', 'cancelled']] as const) {
    const orderId = await approved(d);
    const s = await until(d, orderId, 'the block', inState('blocked'));
    await decideOk(d, command, orderId, s.stateVersion, 'Not now.');
    const r = (await report(d, orderId)).report;
    assert.equal(r?.outcome, outcome);
    // Three calls of the order were begun and the last two never made: what they used is unknown, and said so.
    assert.equal(r?.usage.unmeasuredCalls, 2, JSON.stringify(r?.usage));
  }
}, 60_000);

test('an error that comes once in each step reaches nobody: the step is tried again, and an answer on record is not asked for again', async () => {
  const d = await faulty('intake_apply_error', 'work_apply_error', 'review_error', 'errors_once');
  const orderId = await approved(d);
  // Two second tries are on the way to the closure.
  const closed = await waitFor(
    'closure',
    async () => {
      const s = await status(d, orderId);
      return s.state === 'closed' ? s : undefined;
    },
    30_000,
  );
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(engineErrors(d), 3);
  assert.deepEqual(attempts(d, orderId).map((a) => a.purpose), ['intake', 'execute']);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM order_events WHERE order_id = ? AND kind = 'service_error'", orderId)[0]?.n, 0);
}, 60_000);

test('an error where the order already waits changes nothing, and the decision is carried out', async () => {
  // The same place is reached by a decision that arrives before the wait is on record: the workflow comes to the wait
  // with an order that waits no more, and must go on.
  const d = await faulty('wait_error', 'errors_once');
  const orderId = await submit(d, 'do it');
  const s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await waitFor('the error', async () => (engineErrors(d) > 0 ? true : undefined));
  assert.doesNotMatch(d.service.log(), /tried once more/);
  assert.equal((await status(d, orderId)).stateVersion, s.stateVersion);
  await decideOk(d, 'approve', orderId, s.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('a service stopped before the second try stops at once, and the order goes on after the start', async () => {
  // The product's 5 s: the second try is still to come when the service is stopped.
  const d = await setup(script([WORK]), {}, 'project', { VIGIVELA_TEST_FAULT: 'review_error,errors_once' });
  const orderId = await approved(d);
  await waitFor('the first error', async () => (d.service.log().includes('the step is tried once more in 5 s') ? true : undefined));
  const before = Date.now();
  await d.service.stop();
  assert.ok(Date.now() - before < 3_000, 'the second try does not hold the stop up');
  assert.equal(queryDb<{ state: string }>(d.sb, 'SELECT state FROM orders WHERE order_id = ?', orderId)[0]?.state, 'review');
  delete d.sb.env.VIGIVELA_TEST_FAULT;
  d.service = await startService(d.sb);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

const FLAKY = { ...WORK, execute: [{ respond: 'error', message: 'busy', retryable: true }, WRITES, WRITES] };
const RETRIES = { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 1 } };

// The same order, with a start that fails every time and with a start that fails once. The case's name is in every message.
test('a retry the service owes and cannot start is tried once more, and is then the owner\'s; one that fails once is made at the second try', async () => {
  for (const c of [
    { name: 'a start that fails every time', fault: 'resume_error', tries: 2, handedOver: true },
    { name: 'a start that fails once', fault: 'resume_error,errors_once', tries: 1, handedOver: false },
  ]) {
    const d = await setup(script([FLAKY]), {}, 'project', { ...SOON, VIGIVELA_TEST_FAULT: c.fault });
    await acceptPolicy(d, RETRIES);
    const orderId = await approved(d);
    if (c.handedOver) {
      const s = await until(d, orderId, 'the hand-over', (o) => o.state === 'waiting_for_retry' && o.nextAction.actor === 'person');
      const block = s.blocks.find((b) => b.endedAt === null);
      assert.equal(block?.resumeAt, null, c.name);
      assert.match(block?.steps.at(-1)?.what ?? '', /The service could not start the retry because of an error of its own\. A person decides\./, c.name);
      assert.equal(d.service.log().split('the retry could not be started').length - 1, c.tries, c.name);
      assert.equal((await runCli(d.sb, d.project, ['wait', orderId])).code, EXIT.ok, c.name);
      await decideOk(d, 'retry', orderId, s.stateVersion);
    }
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded', c.name);
    assert.equal(d.service.log().split('the retry could not be started').length - 1, c.tries, c.name);
  }
});

test('an order under way whose executor was taken away says so after a restart, and does not claim that somebody works on it', async () => {
  const d = await setup(script([{ ...WORK, execute: [{ respond: 'wait' }, { respond: 'wait' }] }]));
  const orderId = await approved(d);
  await until(d, orderId, 'the work', inState('running'));
  // The scripted executor works every project: without it, this project has none chosen.
  const named = d.sb.env.VIGIVELA_TEST_EXECUTOR;
  await restart(d, { VIGIVELA_TEST_EXECUTOR: undefined });
  const s = await status(d, orderId);
  assert.equal(s.state, 'running');
  assert.equal(s.nextAction.actor, 'person');
  assert.equal(s.nextAction.description, 'Choose an executor (vigivela config). The work goes on as soon as one is chosen.');
  assert.equal((await runCli(d.sb, d.project, ['wait', orderId])).code, EXIT.ok);
  await restart(d, { VIGIVELA_TEST_EXECUTOR: named });
  assert.equal((await status(d, orderId)).nextAction.actor, 'executor');
});

test('an error nobody foresaw in a request is an entry of the service with its stack, beside the person\'s act that it broke off', async () => {
  const d = await setup(script([WORK]), {}, 'project', { VIGIVELA_TEST_FAULT: 'request_error' });
  const sent = await runCli(d.sb, d.project, ['submit', 'do it', '--json']);
  assert.notEqual(sent.code, EXIT.ok, sent.stdout);
  assert.match(sent.stdout + sent.stderr, /Internal service error/);
  assert.match(d.service.log(), /internal error: Error: test fault: request_error/);
  const entries = queryDb<{ entry_id: string; kind: string; actor: string; outcome: string; code: string | null; message: string | null; payload: string | null }>(
    d.sb,
    "SELECT entry_id, kind, actor, outcome, code, message, payload FROM journal WHERE kind IN ('order.submit', 'error.request') ORDER BY at, rowid",
  );
  const act = entries.find((e) => e.kind === 'order.submit');
  const own = entries.find((e) => e.kind === 'error.request');
  assert.deepEqual([act?.actor.startsWith('person:'), act?.outcome, act?.code], [true, 'failed', 'internal']);
  assert.deepEqual([own?.actor, own?.outcome, own?.code, own?.message], ['service', 'failed', 'internal', 'test fault: request_error']);
  const payload = JSON.parse(own?.payload ?? 'null') as { method: string; act: string; stack: string[] };
  assert.equal(payload.method, 'order.submit');
  assert.equal(payload.act, act?.entry_id, 'it names the act');
  assert.ok(payload.stack.length > 0, 'the first frames of the stack are kept');
});
