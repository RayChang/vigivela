// Drill "Interruption and billing boundaries" (the PRD's scenario D; plan §3,
// step 3), with the two real adapters, each behind its stand-in.
//
// Billing: the agent has used up its quota while the model API could be used
// on the same machine. The order waits; the model service gets no request, the
// store is not asked for the key, and nothing is spent there. Who pays changes
// only when a person chooses the other executor, and an order that was
// authorized for the agent is not worked by the model on that authorization.
//
// Interruption: the service is killed in the middle of a call of each adapter.
// After the restart there is one artifact and one report, and the call that
// was cut short is on record as a call of unknown size.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import type { ErrorRecord } from '../../src/core/contracts.ts';
import { BILLING, choose, config, doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION, useFakeClaude, type FakeClaude, type FakeScript } from '../helpers/claude.ts';
import { cleanup, isAlive, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { chooseModel, CREDENTIAL, scripted, setupModel, type Scenario } from '../helpers/model.ts';
import { decideOk, inState, pendingKind, report, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const LIMITS = ['--max-attempts', '2', '--max-tokens', '900000'];

const usageOf = (d: Drill, orderId: string): { call_id: string; phase: string; source: string; total_tokens: number | null }[] =>
  queryDb(d.sb, 'SELECT call_id, phase, source, total_tokens FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);
const attemptsOf = (d: Drill, orderId: string): string[] =>
  queryDb<{ purpose: string; number: number; executor: string; outcome: string }>(d.sb, 'SELECT purpose, number, executor, outcome FROM attempts WHERE order_id = ? ORDER BY rowid', orderId).map(
    (a) => `${a.purpose} ${a.number} ${a.executor} ${a.outcome}`,
  );
const count = (d: Drill, table: 'artifacts' | 'reports', orderId: string): number => queryDb<{ n: number }>(d.sb, `SELECT count(*) AS n FROM ${table} WHERE order_id = ?`, orderId)[0]?.n ?? -1;

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// --- Billing ---------------------------------------------------------------------------

const QUOTA = { failure: { status: 429, text: 'usage limit reached; it resets later' } };
const fileOrder = (path: string, description: string): Record<string, unknown> =>
  proposalAnswer({ deliverables: [{ path, description }], criteria: [{ id: 'A', expected: 'It is there', check: 'file_exists', path }] });
const FAREWELL = fileOrder('farewell.txt', 'The farewell.');
const WELCOME = fileOrder('welcome.txt', 'The welcome.');

// The agent: out of quota for everything it is asked.
const AGENT: FakeScript = {
  auth: SUBSCRIPTION,
  scenarios: [
    { match: 'greeting', intake: [QUOTA, QUOTA] },
    { match: 'farewell', intake: [{ answer: FAREWELL }], execute: [QUOTA] },
    { match: 'welcome', intake: [{ answer: WELCOME }], execute: [QUOTA] },
  ],
};
// The agent once its quota is back.
const AGENT_BACK: FakeScript = {
  auth: SUBSCRIPTION,
  scenarios: [{ match: 'farewell', intake: [{ answer: FAREWELL }], execute: [QUOTA, { answer: doneAnswer(), edits: [{ path: 'farewell.txt', content: 'goodbye, from the agent\n' }] }] }],
};
// What the model would answer, if it were asked.
const write = (path: string, content: string) => [{ calls: [{ name: 'write_file', input: { path, content } }] }, { answer: doneAnswer() }];
const MODEL: Scenario[] = [
  { match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: write('greeting.txt', 'hello\n') },
  { match: 'farewell', intake: [{ answer: FAREWELL }], execute: write('farewell.txt', 'goodbye, from the model\n') },
  { match: 'welcome', intake: [{ answer: WELCOME }], execute: write('welcome.txt', 'welcome, from the model\n') },
];

test('the agent has used up its quota: the order waits and says what to do, and the model API, ready on the same machine, is not asked and costs nothing', async () => {
  let fake!: FakeClaude;
  const d = await setupModel(scripted(MODEL), {}, {
    choose: false,
    // The agent calls its model itself, which the wall of this machine does not let a process do.
    wall: 'off',
    prepare: async (sb) => {
      fake = await useFakeClaude(sb, AGENT);
    },
  });
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING, ...LIMITS])).code, 0);
  // The other route is there to be taken: the service knows it, the store holds a key, the model service answers.
  // Codex CLI is listed too, unusable here: the sandbox names a Codex that does not exist.
  assert.deepEqual((await config(d)).connections.map((c) => c.executor), ['claude-code', 'model-api', 'codex-cli']);
  const untouched = (when: string): void => {
    assert.equal(d.model.requests.length, 0, `${when}: the model service got no request`);
    assert.deepEqual(d.store.lookups(), [], `${when}: the store was not asked for the key`);
  };

  // The quota runs out before there is an agreement, and during the work of orders that were authorized for the agent.
  const early = await submit(d, 'Write a greeting file');
  const waited = await until(d, early, 'the wait', inState('waiting_for_executor'));
  const late = await approved(d, 'Write a farewell file');
  const stuck = await until(d, late, 'the wait', inState('waiting_for_executor'));
  const other = await approved(d, 'Write a welcome file');
  const third = await until(d, other, 'the wait', inState('waiting_for_executor'));
  for (const s of [waited, stuck, third]) {
    assert.equal(s.waiting?.cause, 'executor_quota');
    assert.equal(s.waiting?.detail, 'Claude Code reports that its usage limit is reached: usage limit reached; it resets later');
    assert.equal(s.outcome ?? null, null, 'the order is kept, not closed');
    // The next action is a person's, and names the command.
    assert.equal(s.nextAction.actor, 'person');
    assert.equal(s.nextAction.description, `Make Claude Code available again, then vigivela retry ${s.orderId} --at ${s.stateVersion}, or close the order with vigivela fail ${s.orderId} "<reason>" --at ${s.stateVersion} or vigivela cancel ${s.orderId} "<reason>" --at ${s.stateVersion}.`);
    assert.deepEqual(s.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  }
  const shown = (await runCli(d.sb, d.project, ['status', early])).stdout;
  assert.match(shown, /waiting: +executor_quota: Claude Code reports that its usage limit is reached/);
  assert.match(shown, /next action: +person: Make Claude Code available again, then vigivela retry/);
  untouched('with the quota used up');

  // A person's retry while the quota is still used up waits again. Nothing falls back.
  await decideOk(d, 'retry', early, waited.stateVersion);
  const again = await until(d, early, 'the wait after the retry', (s) => s.state === 'waiting_for_executor' && s.stateVersion > waited.stateVersion);
  assert.equal(again.waiting?.cause, 'executor_quota');
  untouched('after a retry');
  for (const orderId of [early, late, other]) {
    assert.deepEqual([...new Set(usageOf(d, orderId).map((u) => u.source))], [`claude-code:${BILLING}`], 'what was used was the agent\'s');
  }

  // Who pays changes when a person says so: they choose the other executor and name the source it shows.
  const unsaid = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', CREDENTIAL, ...LIMITS, '--json']);
  assert.notEqual(unsaid.code, 0);
  assert.equal(unsaid.json<ErrorRecord>().error.message, `Say who pays: the model API is paid for by ${d.billing}. Choose it with that billing source to agree.`);
  assert.equal((await config(d)).executor?.executor, 'claude-code');
  assert.equal(d.model.requests.length, 0, 'asking who would pay costs nothing');
  assert.equal((await chooseModel(d, LIMITS)).code, 0);
  assert.deepEqual([(await config(d)).executor?.executor, (await config(d)).executor?.billingSource], ['model-api', d.billing]);

  // An order that had no agreement yet goes on with the new executor at the person's word, and is authorized for it.
  await decideOk(d, 'retry', early, again.stateVersion);
  const proposed = await until(d, early, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', early, proposed.stateVersion);
  assert.equal((await until(d, early, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(attemptsOf(d, early), ['intake 1 claude-code unavailable', 'intake 2 claude-code unavailable', 'intake 3 model-api result', 'execute 1 model-api result']);
  const grantedFor = (orderId: string): string[] => queryDb<{ executor: string }>(d.sb, 'SELECT executor FROM authorizations WHERE order_id = ? ORDER BY rowid', orderId).map((a) => a.executor);
  assert.deepEqual(grantedFor(early), ['model-api'], 'the approval after the change authorized the executor chosen then');
  assert.deepEqual([grantedFor(late), grantedFor(other)], [['claude-code'], ['claude-code']]);
  assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
  assert.deepEqual((await report(d, early)).report?.usage.sources.sort(), [`claude-code:${BILLING}`, `model-api:${d.billing}`]);

  // An order that was authorized for the agent is not worked by the model on that authorization: it waits where it is.
  const asked = d.model.requests.length;
  const started = fake.prints().length;
  await decideOk(d, 'retry', late, stuck.stateVersion);
  await decideOk(d, 'retry', other, third.stateVersion);
  for (const orderId of [late, other]) {
    const kept = await until(d, orderId, 'the wait for its executor', (s) => s.waiting?.cause === 'executor_not_authorized');
    assert.equal(kept.state, 'queued');
    assert.equal(kept.waiting?.detail, 'The order was authorized for claude-code, and the project is now worked by model-api. An authorization is for one executor, because who pays may differ; the order waits where it is.');
    assert.equal(kept.nextAction.actor, 'person');
    assert.equal(
      kept.nextAction.description,
      `Choose claude-code again (vigivela config): the work goes on as soon as it is chosen. To have model-api do the work instead, cancel this order (vigivela cancel ${orderId} "<reason>" --at ${kept.stateVersion}) and submit the request again.`,
    );
  }
  const told = await runCli(d.sb, d.project, ['wait', late]);
  assert.equal(told.code, 0, told.stderr);
  assert.match(told.stdout, /needs you\n {2}Choose claude-code again/);
  // Looked at again, it is still there: nothing was started for either.
  assert.equal((await status(d, late)).state, 'queued');
  assert.equal(d.model.requests.length, asked);
  assert.equal(fake.prints().length, started);
  assert.equal(existsSync(join(d.project, 'farewell.txt')) || existsSync(join(d.project, 'welcome.txt')), false);

  // The way the next action names works: the order can be cancelled as it stands.
  const waitingOther = await status(d, other);
  await decideOk(d, 'cancel', other, waitingOther.stateVersion, 'To be submitted again for the model API.');
  assert.equal((await until(d, other, 'closure', inState('closed'))).outcome, 'cancelled');

  // With its own executor chosen again, and its quota back, the order goes on by itself.
  await fake.set(AGENT_BACK);
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING, ...LIMITS])).code, 0);
  assert.equal((await until(d, late, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'farewell.txt'), 'utf8'), 'goodbye, from the agent\n');
  assert.deepEqual(attemptsOf(d, late), ['intake 1 claude-code result', 'execute 1 claude-code unavailable', 'execute 2 claude-code result']);
  assert.deepEqual(d.model.requests.filter((seen) => /farewell|welcome/.test(seen.brief)), [], 'the model was never asked about an order authorized for the agent');
});

// --- Interruption ----------------------------------------------------------------------

const OLD = 'alpha\nbeta\ngamma\n';
const NEW = 'alpha\nBETA\ngamma\ndelta\n';

// What the machine's comparison tool gives for the two files.
function difference(project: string): string {
  try {
    execFileSync('diff', ['-u', '-L', 'old.txt', '-L', 'new.txt', '--', 'old.txt', 'new.txt'], { cwd: project, encoding: 'utf8' });
  } catch (error) {
    return String((error as { stdout?: unknown }).stdout);
  }
  return assert.fail('the two files differ, so the tool exits with 1');
}

const COMPARE: Scenario = {
  match: 'Compare old.txt with new.txt',
  intake: [
    {
      answer: {
        outcome: 'proposal',
        proposal: {
          goal: 'Write the difference between old.txt and new.txt to out/changes.diff.',
          scope: null,
          constraints: [],
          deliverables: [{ path: 'out/changes.diff', description: 'The difference, as the comparison tool gives it.' }],
          criteria: [
            { id: 'A', expected: 'the difference file exists', check: 'file_exists', path: 'out/changes.diff' },
            { id: 'B', expected: 'it shows the added line', check: 'text_contains', path: 'out/changes.diff', text: '+delta' },
          ],
          stopConditions: [],
        },
      },
      usage: { input: 300, output: 100 },
    },
  ],
  // The comparison, and then no answer: the service is killed while it waits for one.
  execute: [{ calls: [{ name: 'compare_files', input: { first: 'old.txt', second: 'new.txt', output: 'out/changes.diff' } }], usage: { input: 400, output: 35 } }, { hang: true }],
};

test('the model API, killed after the difference file is written and before the result is recorded: one artifact, one report, and the model is not asked again', async () => {
  const d = await setupModel(scripted([COMPARE]), { 'old.txt': OLD, 'new.txt': NEW });
  const orderId = await approved(d, 'Compare old.txt with new.txt');
  // The model has been told that the comparison is written and is asked for its answer.
  await waitFor('the request after the comparison', async () => (d.model.requests.some((seen) => seen.purpose === 'execute' && seen.turn === 1) ? true : undefined));
  const expected = difference(d.project);
  assert.equal(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'), expected);
  assert.equal((await status(d, orderId)).state, 'running');
  const asked = d.model.requests.length;
  await d.service.kill();
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 model-api result', 'execute 1 model-api null'], 'the call is on record as under way');
  assert.equal(count(d, 'reports', orderId), 0);

  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  // The file that was written is the candidate: checked by the service, not written again.
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 model-api result', 'execute 1 model-api recovered']);
  assert.equal(d.model.requests.length, asked, 'the model was not asked again');
  assert.equal(readFileSync(join(d.project, 'out/changes.diff'), 'utf8'), expected);
  assert.deepEqual(queryDb(d.sb, 'SELECT path FROM artifacts WHERE order_id = ?', orderId), [{ path: 'out/changes.diff' }]);
  assert.equal(count(d, 'reports', orderId), 1);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.finalReview?.criteria.map((c) => [c.criterionId, c.result]), [['A', 'pass'], ['B', 'pass']]);

  // What the requests that had returned used is kept. The one under way was made, and nobody knows its size:
  // the order's total is unknown, not a sum that leaves it out.
  assert.deepEqual(usageOf(d, orderId).map((u) => [u.call_id, u.phase, u.total_tokens]), [
    ['model-api:intake:r1:1:1', 'intake', 400],
    ['model-api:execute:r1:1:1', 'execution', 435],
    ['model-api:execute:r1:1:cut-short', 'execution', null],
  ]);
  assert.deepEqual([r?.usage.calls, r?.usage.unmeasuredCalls, r?.usage.totalTokens, r?.usage.knownTokens], [3, 1, null, 835]);
  assert.deepEqual(r?.usage.sources, [`model-api:${d.billing}`]);
});

test('the model API, killed while the model is asked for a proposal: it is asked again after the restart, and the request that was cut short is on record', async () => {
  let asked = 0;
  const d = await setupModel(
    scripted([
      {
        match: 'a note',
        // The first request for a proposal is never answered.
        intake: () => ((asked += 1) === 1 ? { hang: true } : { answer: proposalAnswer({ deliverables: [{ path: 'note.txt', description: 'The note.' }], criteria: [{ id: 'A', expected: 'It is there', check: 'file_exists', path: 'note.txt' }] }), usage: { input: 200, output: 50 } }),
        execute: [{ calls: [{ name: 'write_file', input: { path: 'note.txt', content: 'noted\n' } }], usage: { input: 100, output: 20 } }, { answer: doneAnswer(), usage: { input: 110, output: 10 } }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write a note');
  await waitFor('the request for a proposal', async () => (d.model.requests.some((seen) => seen.purpose === 'intake') ? true : undefined));
  assert.equal((await status(d, orderId)).state, 'draft');
  await d.service.kill();
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 model-api null']);
  assert.deepEqual(usageOf(d, orderId), [], 'a request that has not returned has reported nothing');

  d.service = await startService(d.sb);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 model-api interrupted', 'intake 2 model-api result']);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'note.txt'), 'utf8'), 'noted\n');
  assert.deepEqual(usageOf(d, orderId).map((u) => [u.call_id, u.phase, u.total_tokens]), [
    ['model-api:intake:r1:1:cut-short', 'intake', null],
    ['model-api:intake:r1:2:1', 'intake', 250],
    ['model-api:execute:r1:1:1', 'execution', 120],
    ['model-api:execute:r1:1:2', 'execution', 120],
  ]);
  // The call found cut short says so, and nothing else about itself.
  assert.deepEqual(
    queryDb(d.sb, "SELECT call_id, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? AND call_id LIKE '%cut-short'", orderId).map((u) => Object.values(u as object)),
    [['model-api:intake:r1:1:cut-short', null, null, null, 'cut_short']],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual([r?.usage.calls, r?.usage.unmeasuredCalls, r?.usage.totalTokens, r?.usage.knownTokens], [4, 1, null, 490]);
  assert.deepEqual(r?.usage.sources, [`model-api:${d.billing}`]);
});

test('Claude Code, killed while the agent is at work on a correction: the agent that was left is stopped, its unfinished work is dropped, and a new attempt delivers the artifact and one report', async () => {
  const d = await setupClaude(
    {
      auth: SUBSCRIPTION,
      scenarios: [
        {
          match: 'greeting',
          intake: [{ answer: proposalAnswer() }],
          execute: [
            // The first call delivers a file the review sends back.
            { answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hi\n' }] },
            // The correction writes half of the work and never answers.
            { wait: true, edits: [{ path: 'greeting.txt', content: 'hel' }, { path: 'notes/half.txt', content: 'unfinished\n' }] },
            // The call after the restart does the work.
            { answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] },
          ],
        },
      ],
    },
    {},
    { settings: ['--max-attempts', '3', '--max-tokens', '900000'] },
  );
  const orderId = await approved(d, 'Write a greeting file');
  const waiting = join(d.fake.dir, 'waiting');
  await waitFor('the agent at work', async () => (existsSync(waiting) ? true : undefined));
  const agent = Number(readFileSync(waiting, 'utf8'));
  await d.service.kill();
  assert.equal(isAlive(agent), true, 'the agent outlives the service that started it');
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 claude-code result', 'execute 1 claude-code result', 'execute 2 claude-code null']);
  // What the first call delivered is in the project; what the second had written is in its copy only.
  assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hi\n');

  d.service = await startService(d.sb);
  await waitFor('the agent that was left to be stopped', async () => (isAlive(agent) ? undefined : true));
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(attemptsOf(d, orderId), ['intake 1 claude-code result', 'execute 1 claude-code result', 'execute 2 claude-code interrupted', 'execute 3 claude-code result']);
  assert.equal(d.fake.prints().filter((c) => c.purpose === 'execute').length, 3);
  // Nothing of the call that was cut short is in the project: such a call leaves no candidate.
  assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
  assert.equal(existsSync(join(d.project, 'notes')), false);
  assert.deepEqual(queryDb(d.sb, 'SELECT DISTINCT path FROM artifacts WHERE order_id = ?', orderId), [{ path: 'greeting.txt' }]);
  assert.equal(count(d, 'reports', orderId), 1);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => a.path), ['greeting.txt']);
  assert.deepEqual([r?.firstDelivery?.passed, r?.finalReview?.passed, r?.finalReview?.total], [0, 1, 1]);

  // The call that was cut short ran a paid agent for a while, and what it used was never reported.
  assert.deepEqual(usageOf(d, orderId).map((u) => [u.call_id, u.phase, u.total_tokens]), [
    ['claude-code:intake:r1:1', 'intake', 3250],
    ['claude-code:execute:r1:1', 'execution', 3250],
    ['claude-code:execute:r1:2:cut-short', 'retry', null],
    ['claude-code:execute:r1:3', 'retry', 3250],
  ]);
  assert.deepEqual([r?.usage.calls, r?.usage.unmeasuredCalls, r?.usage.totalTokens, r?.usage.knownTokens], [4, 1, null, 9750]);
  assert.deepEqual(r?.usage.sources, [`claude-code:${BILLING}`]);
});

// The service stopped in an orderly way (a signal it answers), not killed: the call it ends is not recorded by the call
// itself, so that the next start records it once, as cut short, and no call is counted twice.
const endsOf = (d: Drill, orderId: string): { call_id: string; end_kind: string | null }[] => queryDb(d.sb, 'SELECT call_id, end_kind FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);

test('the model API, the service stopped in an orderly way in the middle of a request: after the restart that call has one record, cut_short, and the request that was stopped left none of its own', async () => {
  let asked = 0;
  const d = await setupModel(
    scripted([
      {
        match: 'a note',
        intake: () => ((asked += 1) === 1 ? { hang: true } : { answer: proposalAnswer({ deliverables: [{ path: 'note.txt', description: 'The note.' }], criteria: [{ id: 'A', expected: 'It is there', check: 'file_exists', path: 'note.txt' }] }), usage: { input: 200, output: 50 } }),
      },
    ]),
  );
  const orderId = await submit(d, 'Write a note');
  await waitFor('the request for a proposal', async () => (d.model.requests.some((seen) => seen.purpose === 'intake') ? true : undefined));
  await d.service.stop();
  assert.deepEqual(endsOf(d, orderId), [], 'the stopped call recorded nothing itself');
  d.service = await startService(d.sb);
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(endsOf(d, orderId), [
    { call_id: 'model-api:intake:r1:1:cut-short', end_kind: 'cut_short' },
    { call_id: 'model-api:intake:r1:2:1', end_kind: 'success' },
  ]);
});

test('Claude Code, the service stopped in an orderly way in the middle of a run: after the restart that call has one record, cut_short, and the run that was stopped left none of its own', async () => {
  const d = await setupClaude(
    { auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }, { answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }] }] },
    {},
    { settings: ['--max-attempts', '3', '--max-tokens', '900000'] },
  );
  const orderId = await approved(d, 'Write a greeting file');
  const waiting = join(d.fake.dir, 'waiting');
  await waitFor('the agent at work', async () => (existsSync(waiting) ? true : undefined));
  const agent = Number(readFileSync(waiting, 'utf8'));
  await d.service.stop();
  assert.deepEqual(endsOf(d, orderId).map((u) => u.call_id), ['claude-code:intake:r1:1'], 'the stopped call recorded nothing itself');
  if (isAlive(agent)) process.kill(agent, 'SIGKILL');
  d.service = await startService(d.sb);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const rows = endsOf(d, orderId);
  assert.deepEqual(rows.filter((u) => u.end_kind === 'cut_short').map((u) => u.call_id), ['claude-code:execute:r1:1:cut-short']);
  assert.equal(rows.some((u) => u.end_kind === 'stopped' || u.end_kind === 'timed_out'), false);
});
