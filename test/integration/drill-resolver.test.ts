// Drill "The resolver at the unblock gate" (autonomous delivery stage 5, rung
// 2 of the ladder). When the work loop stops (two reviews in a row with the
// same failures, or the cap on reviews), the service asks a resolver for
// another way before it asks a person: a separate call that reads the project
// and returns an approach, a change to the agreement, or that it is
// impossible. Its caps, its `shadow` mode and every way it can fail are
// drilled here, and so is the one extension of a used-up budget by a rule.
//
// The scripted executor plays the worker and the resolver: no model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { Brief, OrderStatus, PendingDecision } from '../../src/core/contracts.ts';
import { cleanup, makeProject, makeSandbox, makeTempDir, queryDb, runCli, startService, useScript, waitFor } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, policy, proposal, report, script, setup as baseSetup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const write = (path: string, content = 'x\n'): { path: string; content: string } => ({ path, content });
const result = (content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write('result.txt', content)] });
const A = [contains('A', 'result.txt', 'alpha')];
const AB = [contains('A', 'result.txt', 'alpha'), contains('B', 'result.txt', 'beta')];
const budget = (maxAttempts: number, maxTokens: number | null = null): { maxTokens: number | null; maxAttempts: number } => ({ maxTokens, maxAttempts });
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });
// The worker passes only when it was handed the resolver's approach.
const withApproach = (text: string, content: string): Record<string, unknown> => ({ when: { resolutionContains: text }, then: result(content), else: result('still wrong\n') });

type Policy = { gates?: Record<string, string>; ceilings?: Record<string, number>; limits?: Record<string, unknown>; change?: Record<string, unknown>; admission?: unknown[] };

async function setup(executorScript: Record<string, unknown>, rules: Policy | null, env: Record<string, string> = {}): Promise<Drill> {
  const d = await baseSetup(executorScript, {}, 'project', env);
  if (rules) await acceptPolicy(d, rules);
  return d;
}

// A script whose executor keeps every request it is given, and where to read them.
async function recording(scenarios: unknown[]): Promise<{ executorScript: Record<string, unknown>; requests: () => { purpose: string; request: Record<string, unknown> }[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return {
    executorScript: { ...script(scenarios), record: file },
    requests: () =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as { purpose: string; request: Record<string, unknown> })
        : [],
  };
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const briefOf = (s: OrderStatus): Brief => {
  const pending = s.pendingDecision as Extract<PendingDecision, { kind: 'resolve_block' }> | null;
  assert.ok(pending?.brief, `the pending decision carries no brief: ${JSON.stringify(s.pendingDecision)}`);
  return pending.brief;
};
const eventKinds = (d: Drill, orderId: string): string[] => queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
interface Call {
  call_id: string;
  purpose: string;
  number: number;
  subject: string | null;
  executor: string;
  model: string | null;
  outcome: string | null;
  response: string | null;
  applied_at: string | null;
  input_digest: string;
}
const roleCalls = (d: Drill, orderId: string): Call[] => queryDb<Call>(d.sb, 'SELECT call_id, purpose, number, subject, executor, model, outcome, response, applied_at, input_digest FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
interface Concluded {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  call_id: string | null;
  input_digest: string | null;
  person_command: string | null;
  agreed: number | null;
}
const concluded = (d: Drill, orderId: string): Concluded[] =>
  queryDb<Concluded>(d.sb, 'SELECT gate, mode, decider, verdict, reason, call_id, input_digest, person_command, agreed FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId);
const personActs = (events: { kind: string; actor: string }[]): string[] => events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);

const UNBLOCK = { gates: { unblock: 'auto' }, limits: { resolutionRuns: 2 } };
// The effort each call for the work was asked with, and whether it was given the double of the time.
const asks = (requests: () => unknown[]): [unknown, unknown][] =>
  (requests() as { purpose: string; effort?: string; twiceTheTime?: boolean }[]).filter((x) => x.purpose === 'execute').map((x) => [x.effort, x.twiceTheTime]);

// --- An approach ---------------------------------------------------------------------

test('two reviews fail the same criterion, the resolver is asked, the third attempt is given its approach and passes: no person, and the block ended at rung 2', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'stuck',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
      execute: [result('one\n'), result('two\n'), withApproach('Write the word alpha', 'alpha\n')],
      resolve: [{ respond: 'approach', approach: 'Write the word alpha into result.txt.', evidence: ['Criterion A reads result.txt for it.'], read: ['result.txt'], usage: [tokens('resolve-1', 40)] }],
    },
  ]);
  const d = await setup(executorScript, UNBLOCK);
  const orderId = await approved(d, 'Get stuck and out again');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.latestReview?.attempt, 3);

  const r = (await report(d, orderId)).report;
  // The one thing a person did was to approve the agreement.
  assert.deepEqual(personActs(r?.interventions.events ?? []), ['approval']);
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung, b.endedBy]),
    [['no_progress', 'recovered', null, 2, 'reviewer:vigivela']],
  );
  const steps = r?.autonomy?.blocks[0]?.steps ?? [];
  assert.deepEqual(
    steps.map((s) => s.rung),
    [2, 2, 2],
  );
  assert.match(steps[0]?.what ?? '', /^A resolver is asked for another way \(run 1 of 2\)\.$/);
  assert.match(steps[1]?.what ?? '', /^The resolver gave an approach inside the agreement; the next attempt is handed it\.$/);
  assert.match(steps[2]?.what ?? '', /^Review 3 \(attempt 3\) failed no criterion\.$/);
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('correction')), ['correction', 'claimed', 'submitted', 'resolution_requested', 'resolved', 'claimed', 'submitted', 'accepted']);

  // The decision is on record as the resolver's, under the accepted policy.
  const digest = (await policy(d)).accepted?.digest;
  const decisions = r?.autonomy?.decisions.filter((x) => x.gate === 'unblock') ?? [];
  assert.equal(decisions.length, 1);
  assert.deepEqual({ ...decisions[0], at: null }, { gate: 'unblock', mode: 'auto', decider: 'resolver:scripted:default', verdict: 'allow', reason: 'The resolver gave an approach inside the agreement: Write the word alpha into result.txt.', at: null, policyDigest: digest, ruleId: null });
  const [call] = roleCalls(d, orderId);
  assert.deepEqual({ ...call, call_id: null, response: null, applied_at: null, input_digest: null, subject: null }, { call_id: null, purpose: 'resolve', number: 1, subject: null, executor: 'scripted', model: null, outcome: 'approach', response: null, applied_at: null, input_digest: null });
  assert.ok(call?.applied_at, 'the service acted on the call');
  assert.match(call?.input_digest ?? '', /^sha256:[0-9a-f]{64}$/);
  const [row] = concluded(d, orderId);
  assert.equal(row?.input_digest, call?.input_digest, 'the decision names the request it was taken on');
  assert.ok(row?.call_id);

  // What the resolver was given: the block, both failed reviews, the agreement. It read the project itself.
  const asked = requests().filter((x) => x.purpose === 'resolve');
  assert.equal(asked.length, 1);
  const request = asked[0]?.request as { call: number; block: { kind: string; facts: { criteria: string[] } }; reviews: { attempt: number }[]; workOrder: { criteria: { id: string }[] }; question: unknown; originalRequest: string };
  assert.equal(request.call, 1);
  assert.equal(request.block.kind, 'no_progress');
  assert.deepEqual(request.block.facts.criteria, ['A']);
  assert.deepEqual(
    request.reviews.map((x) => x.attempt),
    [1, 2],
  );
  assert.deepEqual(
    request.workOrder.criteria.map((c) => c.id),
    ['A'],
  );
  assert.equal(request.question, null);
  assert.equal(request.originalRequest, 'Get stuck and out again');
  // Under rules without the new words it stops where it stopped before; each result that came back is still asked one level higher.
  assert.deepEqual(asks(requests).map(([effort]) => effort), ['medium', 'high', 'xhigh']);
  // The worker's third call was handed the approach and what the resolver found; the first two had none.
  const worked = requests().filter((x) => x.purpose === 'execute').map((x) => x.request.priorResolution);
  assert.deepEqual(worked, [null, null, { approach: 'Write the word alpha into result.txt.', evidence: ['Criterion A reads result.txt for it.', 'read result.txt: two'] }]);
  // The worker is also told what failed: the resolved attempt's return reason is the failed review's.
  const reasons = requests().filter((x) => x.purpose === 'execute').map((x) => x.request.returnReason as string | null);
  assert.equal(reasons[0], null);
  assert.match(reasons[2] ?? '', /^Review 2: 0\/1 criteria pass\. Failed: A \(.*\)\. Two reviews in a row failed the same criteria \(A\)/);

  // What the resolver used is the order's, in a phase of its own.
  assert.deepEqual(r?.usage.byPhase.resolution, { calls: 1, measuredCalls: 1, knownTokens: 40 });
  assert.equal(r?.usage.knownTokens, 40);
});

test('under rules with last_step an order is asked a level higher each time it comes back, the cap on reviews goes to the resolver for a sixth attempt, and then a person decides', async () => {
  // The same failures three times over, which do not stop it while a level is left; then other ones, so that the cap on rounds is what does.
  const { executorScript, requests } = await recording([
    {
      match: 'rounds',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: AB, budget: budget(6) }) }],
      execute: [result('one\n'), result('two\n'), result('three\n'), result('alpha\n'), result('five\n'), withApproach('both words', 'six\n')],
      resolve: [{ respond: 'approach', approach: 'Write both words.' }],
    },
  ]);
  const d = await setup(executorScript, { gates: { unblock: 'auto' }, limits: { resolutionRuns: 1, reviewRounds: 5, noProgress: 'last_step' } });
  const orderId = await approved(d, 'Go through the rounds');
  await until(d, orderId, 'the person', pendingKind('resolve_block'));
  assert.deepEqual(asks(requests), [['medium', false], ['high', false], ['xhigh', true], ['max', true], ['max', true], ['max', true]]);
  assert.equal(requests().filter((x) => x.purpose === 'resolve').length, 1);
  assert.equal((requests().find((x) => x.purpose === 'resolve')?.request as { block: { kind: string } }).block.kind, 'rounds');
  assert.deepEqual(queryDb<{ meant_for: string; effort: string }>(d.sb, "SELECT meant_for, effort FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number", orderId).map((a) => `${a.meant_for} ${a.effort}`), ['usual medium', 'usual high', 'usual xhigh', 'usual max', 'usual max', 'usual max']);
});

// --- The caps ----------------------------------------------------------------------

test('after the runs the policy allows, the next block reaches a person, whose retry is not handed an old approach', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'stuck',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
      execute: [result('one\n'), result('two\n'), result('three\n'), result('alpha\n')],
      resolve: [{ respond: 'approach', approach: 'Try three.' }],
    },
  ]);
  const d = await setup(executorScript, { gates: { unblock: 'auto' }, limits: { resolutionRuns: 1, reviewRounds: 9 } });
  const orderId = await approved(d, 'Get stuck twice');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'no_progress');
  assert.equal(blocked.latestReview?.attempt, 3);
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  const brief = briefOf(blocked);
  assert.equal(brief.kind, 'no_progress');
  assert.deepEqual(
    brief.tried.map((t) => t.rung),
    [2, 2, 4],
  );
  assert.equal(brief.tried.at(-1)?.what, 'The resolver was asked 1 time(s) for this order, which is the cap (limits.resolutionRuns). A person decides.');
  assert.equal(roleCalls(d, orderId).length, 1);

  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  // The approach was for the attempt after it. The round a person granted gets the reason of the stop, as before.
  const worked = requests().filter((x) => x.purpose === 'execute').map((x) => x.request.priorResolution as { approach: string } | null);
  assert.deepEqual(
    worked.map((p) => p?.approach ?? null),
    [null, null, 'Try three.', null],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung]),
    [['no_progress', 'person', 'retry', 4]],
  );
});

test('a run is not started once the resolver used its share of the order\'s tokens', async () => {
  const d = await setup(
    script([
      {
        match: 'stuck',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 1000) }) }],
        execute: [result('one\n'), result('two\n'), result('three\n')],
        // 20% of 1000 tokens is its share; this one call uses more.
        resolve: [{ respond: 'approach', approach: 'Try three.', usage: [tokens('resolve-1', 250)] }],
      },
    ]),
    { gates: { unblock: 'auto' }, limits: { resolutionRuns: 5, reviewRounds: 9 } },
  );
  const orderId = await approved(d, 'Get stuck twice');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'no_progress');
  assert.equal(briefOf(blocked).tried.at(-1)?.what, 'The resolver used 250 token(s); its share of the order\'s 1000 is 200 (limits.resolutionShare 0.2). A person decides.');
  assert.equal(roleCalls(d, orderId).length, 1, 'no second run was started');
});

// --- The day's ceiling counts what the resolver used ---------------------------------

const DAY = 30_000;
const ORDER_LIMIT = 20_000;
const WORK_CALL = 100;
const worked = (content: string, callId: string): Record<string, unknown> => ({ ...result(content), usage: [{ ...tokens(callId, WORK_CALL), phase: 'execution' }] });

// Two orders of one project under a policy that starts by rule. The first gets stuck twice and its
// resolver reports `resolverTokens`; the second is submitted after it closed. Returns what is read of both.
async function dayOfTwoOrders(resolverTokens: number): Promise<{ d: Drill; first: string; second: string }> {
  const d = await setup(
    script([
      {
        match: 'first stuck',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, ORDER_LIMIT) }) }],
        execute: [worked('one\n', 'w-1'), worked('two\n', 'w-2'), { when: { resolutionContains: 'Write the word alpha' }, then: worked('alpha\n', 'w-3'), else: worked('still wrong\n', 'w-3') }],
        resolve: [{ respond: 'approach', approach: 'Write the word alpha into result.txt.', usage: [tokens('resolve-1', resolverTokens)] }],
      },
      {
        match: 'second plain',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [contains('S', 'result.txt', 'omega')], budget: budget(6, ORDER_LIMIT) }) }],
        execute: [worked('omega\n', 'w-4')],
      },
    ]),
    {
      gates: { start: 'auto', unblock: 'auto' },
      limits: { resolutionRuns: 2 },
      admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: ORDER_LIMIT, maxAttempts: 6 }],
      ceilings: { orderTokens: 100_000, dailyTokens: DAY, ordersPerDay: 50 },
    },
  );
  const first = await submit(d, 'first stuck order');
  assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
  const r = (await report(d, first)).report;
  // The numbers the day rests on, from the product's own record of the first order.
  assert.deepEqual(r?.usage.byPhase.resolution, { calls: 1, measuredCalls: 1, knownTokens: resolverTokens });
  assert.equal(r?.usage.knownTokens, 3 * WORK_CALL + resolverTokens, 'three work calls and the resolver\'s one');
  assert.equal(roleCalls(d, first).length, 1);
  const second = await submit(d, 'second plain order');
  return { d, first, second };
}

test('what the resolver used counts against the project\'s tokens per day: a second order that the work calls alone would leave inside the ceiling waits for a person', async () => {
  const resolverTokens = 12_000;
  const { d, second } = await dayOfTwoOrders(resolverTokens);
  const used = 3 * WORK_CALL + resolverTokens;
  // The work calls alone: 300 + 20000 is inside 30000. With the resolver's 12000 it is not.
  assert.ok(3 * WORK_CALL + ORDER_LIMIT <= DAY && used + ORDER_LIMIT > DAY);
  const held = await until(d, second, 'the approval decision', pendingKind('approve_revision'));
  assert.match(held.waiting?.detail ?? '', new RegExp(`The rules did not start it by themselves: With this order the project could reach ${used + ORDER_LIMIT} tokens in 24 hours \\(${used} used, 0 left to other orders the system started\\); the ceiling is ${DAY}\\.`));
  const start = concluded(d, second).filter((c) => c.gate === 'start');
  assert.deepEqual(start.map((c) => [c.verdict, c.mode]), [['escalate', 'auto']]);
  assert.match(start[0]?.reason ?? '', new RegExp(`the ceiling is ${DAY}\\.$`));
  assert.deepEqual(roleCalls(d, second), [], 'the second order called no role');
});

test('the control: with a resolver that used few tokens the same second order is started by the rule', async () => {
  const resolverTokens = 50;
  const { d, first, second } = await dayOfTwoOrders(resolverTokens);
  assert.equal((await until(d, second, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(roleCalls(d, first).length, 1);
  const start = concluded(d, second).filter((c) => c.gate === 'start');
  assert.deepEqual(start.map((c) => [c.verdict, c.decider]), [['allow', 'rule']]);
  // The one thing a person did for the second order: nothing.
  assert.deepEqual(personActs((await report(d, second)).report?.interventions.events ?? []), []);
});

// --- Impossible, and a change ------------------------------------------------------

test('a resolver that finds no way reaches a person with the options it sees', async () => {
  const d = await setup(
    script([
      {
        match: 'stuck',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
        execute: [result('one\n'), result('two\n'), result('alpha\n')],
        resolve: [{ respond: 'impossible', reason: 'Criterion A asks for a word the request rules out.', options: ['Reword criterion A.', 'Close the order.'] }],
      },
    ]),
    UNBLOCK,
  );
  const orderId = await approved(d, 'Get stuck for good');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'no_progress');
  assert.match(blocked.waiting?.detail ?? '', /Two reviews in a row failed the same criteria \(A\)/);
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  const brief = briefOf(blocked);
  assert.deepEqual(
    brief.tried.map((t) => t.rung),
    [2, 2, 4],
  );
  assert.equal(brief.tried[1]?.what, 'The resolver found no way inside the agreement: Criterion A asks for a word the request rules out. Options it sees: (1) Reword criterion A. (2) Close the order.');
  assert.equal(brief.tried[2]?.what, 'A person decides.');
  // On record as a conclusion that a person must decide; their command is written beside it.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.person_command]),
    [['unblock', 'auto', 'resolver:scripted:default', 'escalate', null]],
  );
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.person_command, c.agreed]),
    [['escalate', 'retry', null]],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.decider, x.verdict, x.person?.command]),
    [['unblock', 'auto', 'resolver:scripted:default', 'escalate', 'retry']],
  );
});

const widened = proposal({
  deliverables: [
    { path: 'result.txt', description: 'The result.' },
    { path: 'docs/notes.txt', description: 'Notes.' },
  ],
  criteria: [...A, contains('N', 'docs/notes.txt', 'noted')],
  budget: budget(6, 5000),
});
const changing = (match: string): unknown => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 5000) }) }],
  execute: [
    { when: { revision: 2 }, then: { respond: 'artifacts', files: [write('result.txt', 'alpha\n'), write('docs/notes.txt', 'noted\n')] }, else: result('one\n') },
    result('two\n'),
  ],
  resolve: [{ respond: 'change', proposal: widened, reason: 'The work needs a notes file beside the result.' }],
});

test('a change the resolver proposes passes the change gate like any other: inside the owner\'s bounds it is made by rule', async () => {
  const d = await setup(script([changing('widen')]), {
    gates: { unblock: 'auto', change: 'auto' },
    limits: { resolutionRuns: 1 },
    change: { widenWithin: ['docs'], maxWidenings: 1 },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 10_000, maxAttempts: 6 }],
  });
  const orderId = await approved(d, 'Please widen the order');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('resolution_requested')), ['resolution_requested', 'change_admitted', 'claimed', 'submitted', 'accepted']);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict]),
    [['change', 'auto', 'rule', 'allow']],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(personActs(r?.interventions.events ?? []), ['approval']);
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.rung]),
    [['no_progress', 'recovered', 2]],
  );
  assert.match(r?.autonomy?.blocks[0]?.steps[1]?.what ?? '', /^The resolver proposed a change to the agreement \(deliverables, criteria\): The work needs a notes file beside the result\.$/);
});

test('outside the owner\'s bounds the resolver\'s change waits for a person, as a worker\'s does', async () => {
  const d = await setup(script([changing('widen')]), UNBLOCK);
  const orderId = await approved(d, 'Please widen the order');
  const waiting = await until(d, orderId, 'the proposed change', pendingKind('approve_change'));
  const pending = waiting.pendingDecision as Extract<PendingDecision, { kind: 'approve_change' }>;
  assert.deepEqual(pending.changed, ['deliverables', 'criteria']);
  assert.equal(pending.reason, 'The work needs a notes file beside the result.');
  assert.equal(waiting.revision, 1, 'the agreement in force stays until a person decides');
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
});

// --- Shadow ------------------------------------------------------------------------

test('in shadow the resolver runs beside the person: the order blocks as before, the conclusion is kept from them, and their retry is counted as agreement', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'stuck',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
      execute: [result('one\n'), result('two\n'), result('alpha\n')],
      resolve: [{ respond: 'approach', approach: 'SECRET-APPROACH: write alpha.' }],
    },
  ]);
  const d = await setup(executorScript, { gates: { unblock: 'shadow' }, limits: { resolutionRuns: 2 } });
  const orderId = await approved(d, 'Get stuck in shadow');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'no_progress');
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  const brief = briefOf(blocked);
  assert.deepEqual(
    brief.tried.map((t) => t.rung),
    [2, 4],
  );
  assert.equal(brief.tried[0]?.what, 'A resolver is asked beside the person (the unblock gate is in shadow, run 1 of 2). What it concludes is recorded and shown once a person decided.');
  assert.equal(brief.tried[1]?.what, 'A person decides.');
  // Nothing the person is shown before they decide holds what the resolver concluded.
  assert.equal(JSON.stringify(blocked).includes('SECRET-APPROACH'), false);
  assert.equal(JSON.stringify(await report(d, orderId)).includes('SECRET-APPROACH'), false);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.agreed]),
    [['unblock', 'shadow', 'resolver:scripted:default', 'allow', null]],
  );

  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  // The order took the course it takes with the gate at `person`: the approach was not handed on.
  assert.deepEqual(
    requests()
      .filter((x) => x.purpose === 'execute')
      .map((x) => x.request.priorResolution),
    [null, null, null],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
    [['unblock', 'shadow', 'allow', 'retry', true]],
  );
  assert.match(r?.autonomy?.referred?.[0]?.reason ?? '', /SECRET-APPROACH/, 'after the decision the report shows what it concluded');
  assert.deepEqual(r?.autonomy?.decisions, []);
  assert.deepEqual(
    (await policy(d)).shadow.filter((s) => s.gate === 'unblock'),
    [{ gate: 'unblock', decided: 1, agreed: 1, escalated: 0, waiting: 0 }],
  );
});

// --- When the resolver cannot be asked, or gives no answer ----------------------------

// A worker that fails twice in a row and passes at its third attempt; the scenario answers a request that holds `match`.
const stuckScenario = (match: string, resolve: unknown[] | undefined): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
  execute: [result('one\n'), result('two\n'), result('alpha\n')],
  ...(resolve ? { resolve } : {}),
});
const stuck = (resolve: unknown[] | undefined, more: Record<string, unknown> = {}): Record<string, unknown> => ({
  ...script([stuckScenario('stuck', resolve)]),
  ...more,
});

const NO_ANSWER = [
  ['an answer out of shape', { respond: 'raw', value: { kind: 'approach', approach: '' } }, 'invalid_response', /^The resolver gave no usable answer \(.*approach must not be empty.*\)\. A person decides\.$/],
  ['an answer to a question nobody asked', { respond: 'answer', answer: 'Tabs.', assumed: false }, 'invalid_response', /^The resolver gave no usable answer \(.*no question was asked.*\)\. A person decides\.$/],
  ['a resolver that is unavailable', { respond: 'unavailable', reason: 'quota', detail: 'The quota is used up.' }, 'unavailable', /^The resolver could not be asked \(quota: The quota is used up\.\)\. A person decides\.$/],
  ['a call that raises', { respond: 'throw', message: 'boom' }, 'error', /^The resolver gave no usable answer \(The role failed: boom\)\. A person decides\.$/],
  ['a change that changes nothing', { respond: 'change', proposal: proposal({ criteria: A, budget: budget(6) }), reason: 'No reason.' }, 'change', /^The resolver proposed a change that alters nothing of the agreement\. A person decides\.$/],
] as const;
// One service, an order for each way after the other: each order is worked to its close before the next starts, and
// every check reads that order's own records.
test('each way the resolver gives no answer (out of shape, an answer nobody asked for, unavailable, a raise, a change that changes nothing) reaches a person, and the order is none the worse', async () => {
  const d = await setup(script(NO_ANSWER.map(([, step], i) => stuckScenario(`case-${i + 1}`, [step]))), UNBLOCK);
  for (const [i, [name, , outcome, said]] of NO_ANSWER.entries()) {
    const orderId = await approved(d, `Get stuck: case-${i + 1}`);
    const blocked = await until(d, orderId, `the block (${name})`, inState('blocked'));
    assert.equal(blocked.waiting?.cause, 'no_progress', name);
    assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel'], name);
    assert.match(briefOf(blocked).tried.at(-1)?.what ?? '', said, name);
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.purpose, c.outcome, c.applied_at !== null]),
      [['resolve', outcome, true]],
      name,
    );
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict]),
      [['unblock', 'auto', 'escalate']],
      name,
    );
    await decideOk(d, 'retry', orderId, blocked.stateVersion);
    assert.equal((await until(d, orderId, `closure (${name})`, inState('closed'))).outcome, 'succeeded', name);
    // What the order delivered goes, so that the next starts from the project as it was set up.
    await rm(join(d.project, 'result.txt'), { force: true });
  }
});

test('no resolver is asked without a wall, without the gate, or of an executor that does not play the role', async () => {
  const cases: [string, Record<string, unknown>, Policy | null, Record<string, string>, RegExp][] = [
    ['no wall', stuck([{ respond: 'approach', approach: 'x' }]), UNBLOCK, { VIGIVELA_WALL: 'off' }, /^The unblock gate is a person's here: no wall is in force\. A person decides\.$/],
    ['gate at person', stuck([{ respond: 'approach', approach: 'x' }]), { limits: { resolutionRuns: 2 } }, {}, /^The unblock gate is a person's under the accepted policy\. A person decides\.$/],
    ['no policy', stuck([{ respond: 'approach', approach: 'x' }]), null, {}, /^unused$/],
    ['no such role', stuck(undefined), UNBLOCK, {}, /^The executor chosen for the project \(scripted\) does not play the resolver\. A person decides\.$/],
  ];
  for (const [name, executorScript, rules, env, said] of cases) {
    const d = await setup(executorScript, rules, env);
    const orderId = await approved(d, 'Get stuck');
    if (rules === null) {
      // With no rules in force the work loop has no cap: the third attempt passes.
      assert.equal((await until(d, orderId, `closure (${name})`, inState('closed'))).outcome, 'succeeded');
    } else {
      const blocked = await until(d, orderId, `the block (${name})`, inState('blocked'));
      assert.equal(blocked.waiting?.cause, 'no_progress', name);
      assert.match(briefOf(blocked).tried.at(-1)?.what ?? '', said, name);
      assert.deepEqual(
        briefOf(blocked).tried.map((t) => t.rung),
        [4],
        name,
      );
    }
    assert.deepEqual(roleCalls(d, orderId), [], name);
    assert.deepEqual(concluded(d, orderId), [], name);
    await cleanup();
  }
});

// --- Restart and cancel during the call ------------------------------------------------

test('a resolver call cut short by a restart is counted as a call of unknown size and made again', async () => {
  const d = await setup(
    stuck([{ respond: 'wait' }, { respond: 'approach', approach: 'Write alpha.', usage: [tokens('resolve-2', 30)] }]),
    UNBLOCK,
  );
  const orderId = await approved(d, 'Get stuck');
  await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  await d.service.kill();
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'interrupted', true],
      [2, 'approach', true],
    ],
  );
  const r = (await report(d, orderId)).report;
  // The cut-short call is on record: the total is unknown, and the measured part stays visible.
  assert.deepEqual(r?.usage.byPhase.resolution, { calls: 2, measuredCalls: 1, knownTokens: 30 });
  assert.equal(r?.usage.totalTokens, null);
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.rung]),
    [['no_progress', 'recovered', 2]],
  );
});

test('an order cancelled while the resolver works is closed at once, and what the resolver then returns changes nothing', async () => {
  const d = await setup(stuck([{ respond: 'wait' }]), UNBLOCK);
  const orderId = await approved(d, 'Get stuck');
  const running = await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  assert.equal(running.nextAction.actor, 'executor');
  assert.match(running.nextAction.description, /^The resolver \(scripted\) is working out how the order can go on \(started \d\d:\d\d UTC, (just now|\d+ min ago)\)\.$/);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  const call = await until(d, orderId, 'the end of the call', () => roleCalls(d, orderId)[0]?.applied_at !== null);
  assert.equal(call.state, 'closed');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['error', true]],
  );
  assert.deepEqual(concluded(d, orderId), []);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command]),
    [['no_progress', 'person', 'cancel']],
  );
});

// --- The budget, extended once by a rule -----------------------------------------------

const EXTEND = { gates: { change: 'auto' }, limits: { budgetExtension: { times: 1, factor: 0.5 } } };
const progressing = (match: string, last: Record<string, unknown>): unknown => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ criteria: AB, budget: budget(2, 1000) }) }],
  // Under the extended agreement (revision 2) the attempts are counted from 1 again.
  execute: [{ when: { revision: 2 }, then: last, else: result('nothing\n') }, result('alpha\n')],
});

test('a budget that is used up while the work still gains criteria is extended once by the rule, inside the ceiling', async () => {
  const d = await setup(script([progressing('budget', result('alpha beta\n'))]), EXTEND);
  const orderId = await approved(d, 'Use up the budget');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(closed.workOrder?.budget, { maxTokens: 1500, maxAttempts: 3 });
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('correction')), ['correction', 'claimed', 'submitted', 'budget_extended', 'claimed', 'submitted', 'accepted']);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(personActs(r?.interventions.events ?? []), ['approval']);
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.rung]),
    [['limits', 'recovered', 3]],
  );
  const decisions = r?.autonomy?.decisions ?? [];
  assert.deepEqual(
    decisions.map((x) => [x.gate, x.mode, x.decider, x.verdict, x.reason]),
    [['change', 'auto', 'rule', 'allow', 'The budget is extended (1 of 1): review 2 gained A, and the attempt limit of 2 is used up. From 1000 tokens and 2 attempt(s) to 1500 and 3, inside the ceiling for one order (1000000).']],
  );
});

test('the extension is made once, and never without a gain or above the ceiling: then a person decides, as before', async () => {
  // Once: under the extended agreement the work fails again and uses up the three attempts.
  const once = await setup(script([progressing('budget', result('alpha\n'))]), EXTEND);
  const first = await approved(once, 'Use up the budget');
  const blocked = await until(once, first, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.equal(blocked.revision, 2);
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.equal(briefOf(blocked).tried.at(-1)?.what, 'The budget was extended 1 time(s) for this order, which is the cap (limits.budgetExtension.times). A person decides.');
  await cleanup();

  // No gain: the last review passes nothing the one before did not.
  const flat = await setup(
    script([{ match: 'budget', intake: [{ respond: 'proposal', proposal: proposal({ criteria: AB, budget: budget(2, 1000) }) }], execute: [result('alpha\n'), result('alpha again\n')] }]),
    { gates: { change: 'auto' }, limits: { budgetExtension: { times: 1, factor: 0.5 }, reviewRounds: 9 } },
  );
  const second = await approved(flat, 'Use up the budget');
  const stopped = await until(flat, second, 'the block', inState('blocked'));
  assert.equal(stopped.waiting?.cause, 'limit_reached');
  assert.equal(stopped.revision, 1);
  assert.equal(briefOf(stopped).tried.at(-1)?.what, 'The budget is not extended by the rule: review 2 passed no criterion that the review before it did not. A person decides.');
  await cleanup();

  // The gate at `person`: the rule is not applied.
  const person = await setup(script([progressing('budget', result('alpha beta\n'))]), { limits: { budgetExtension: { times: 1, factor: 0.5 } } });
  const third = await approved(person, 'Use up the budget');
  const asked = await until(person, third, 'the block', inState('blocked'));
  assert.equal(asked.waiting?.cause, 'limit_reached');
  assert.equal(briefOf(asked).tried.at(-1)?.what, 'The budget of the agreement is used up. The change gate is a person\'s under the accepted policy. A person decides.');
});

// --- Added after the first verification: what the drills above left untested --------------

type Requests = () => { purpose: string; request: Record<string, unknown> }[];
const workerRequests = (requests: Requests): Record<string, unknown>[] => requests().filter((x) => x.purpose === 'execute').map((x) => x.request);
const eventText = (d: Drill, orderId: string): string => JSON.stringify(queryDb(d.sb, 'SELECT kind, actor, reason, payload FROM order_events WHERE order_id = ?', orderId));

// Work on the database of a service that is not running, as a crash would have left it.
function onDatabase(d: Drill, change: (db: Database) => void): void {
  const db = new Database(d.sb.dbPath);
  try {
    change(db);
  } finally {
    db.close();
  }
}

test('an answer a crash left unapplied is applied only to the request it answers', async () => {
  const { executorScript } = await recording([
    {
      match: 'stuck',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
      execute: [result('one\n'), result('two\n'), result('alpha\n')],
      resolve: [{ respond: 'wait' }, { respond: 'approach', approach: 'FRESH-APPROACH: write alpha.' }],
    },
  ]);
  const d = await setup(executorScript, UNBLOCK);
  const orderId = await approved(d, 'Get stuck');
  await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  await d.service.kill();
  // The call answered, but about an earlier request of this order, and the crash came before the answer was applied.
  const answer = { kind: 'approach', approach: 'STALE-APPROACH: it belongs to another block.', evidence: [], usage: [] };
  onDatabase(d, (db) =>
    db
      .query("UPDATE role_calls SET subject = 'blk_an_earlier_block', outcome = 'approach', ended_at = '2026-12-14T00:00:00.000Z', response = ? WHERE order_id = ? AND applied_at IS NULL")
      .run(JSON.stringify(answer), orderId),
  );
  d.service = await startService(d.sb);
  // The stale answer is marked applied and does nothing else; the block is still open, so the resolver is asked about it afresh.
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome]),
    [
      [1, 'approach'],
      [2, 'approach'],
    ],
  );
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => c.applied_at !== null),
    [true, true],
  );
  // Only the second call concluded anything: the stale one acted on nothing.
  assert.deepEqual(
    concluded(d, orderId).map((c) => c.call_id),
    [roleCalls(d, orderId)[1]?.call_id],
  );
  const resolved = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM order_events WHERE order_id = ? AND kind = 'resolved'", orderId);
  assert.equal(resolved.length, 1);
  assert.match(resolved[0]?.payload ?? '', /FRESH-APPROACH/);
  assert.equal((resolved[0]?.payload ?? '').includes('STALE-APPROACH'), false);
});

// --- Shadow keeps every answer from the person --------------------------------------------

const IN_SHADOW = [
  ['impossible', { respond: 'impossible', reason: 'MARK-REASON: no way.', options: ['MARK-OPTION-ONE', 'MARK-OPTION-TWO'] }],
  ['a change', { respond: 'change', proposal: { ...widened, goal: 'MARK-PROPOSAL goal' }, reason: 'MARK-CHANGE-REASON' }],
  ['an answer out of shape', { respond: 'raw', value: { kind: 'approach', approach: '', evidence: ['MARK-RAW'] } }],
  ['unavailable', { respond: 'unavailable', reason: 'quota', detail: 'MARK-DETAIL' }],
  ['an error', { respond: 'error', message: 'MARK-ERROR', retryable: false }],
] as const;
// One service, an order for each answer after the other; every check reads that order's own records.
test('in shadow, each answer that is not an approach (impossible, a change, out of shape, unavailable, an error) leaves the order waiting for a person as with an approach, and what it said is kept from them', async () => {
  const d = await setup(script(IN_SHADOW.map(([, step], i) => stuckScenario(`case-${i + 1}`, [step]))), { gates: { unblock: 'shadow' }, limits: { resolutionRuns: 2 } });
  for (const [i, [name]] of IN_SHADOW.entries()) {
    const orderId = await approved(d, `Get stuck in shadow: case-${i + 1}`);
    const blocked = await until(d, orderId, `the block (${name})`, inState('blocked'));
    assert.equal(blocked.waiting?.cause, 'no_progress', name);
    assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel'], name);
    assert.deepEqual(
      briefOf(blocked).tried.map((t) => [t.rung, t.what.slice(0, 39)]),
      [
        [2, 'A resolver is asked beside the person ('],
        [4, 'A person decides.'],
      ],
      name,
    );
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict]),
      [['unblock', 'shadow', 'escalate']],
      name,
    );
    assert.equal(roleCalls(d, orderId).length, 1, name);
    // Nothing the person can see holds what the resolver said, whatever it was.
    assert.equal(JSON.stringify(blocked).includes('MARK-'), false, `status (${name})`);
    assert.equal(JSON.stringify(await report(d, orderId)).includes('MARK-'), false, `report (${name})`);
    assert.equal(eventText(d, orderId).includes('MARK-'), false, `events (${name})`);
    // The order stays blocked; what its attempts wrote goes, so that the next starts from the project as it was set up.
    await rm(join(d.project, 'result.txt'), { force: true });
  }
});

// --- An approach that uses up the order's tokens --------------------------------------------

test('in auto, an approach whose own usage uses up the order\'s tokens reaches the limits block and is not queued again', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'stuck',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 1000) }) }],
      execute: [result('one\n'), result('two\n'), result('alpha\n')],
      resolve: [{ respond: 'approach', approach: 'Write alpha.', usage: [tokens('resolve-1', 1000)] }],
    },
  ]);
  const d = await setup(executorScript, { gates: { unblock: 'auto' }, limits: { resolutionRuns: 2, reviewRounds: 9 } });
  const orderId = await approved(d, 'Get stuck');
  const blocked = await until(d, orderId, 'the limits block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);
  assert.equal(eventKinds(d, orderId).includes('resolved'), false, 'the order was not queued again');
  assert.equal(workerRequests(requests).length, 2, 'no third attempt was made');
  // The approach itself is on record as the resolver's conclusion.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict]),
    [['unblock', 'auto', 'allow']],
  );
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['approach', true]],
  );
});

// --- The gate is read again when the answer is applied ---------------------------------------

const UNBLOCK_CASES = [
  ['a policy accepted meanwhile leaves it at person', async (d: Drill): Promise<void> => {
      await acceptPolicy(d, { limits: { resolutionRuns: 2 } });
    }, () => undefined, "The unblock gate is a person's under the accepted policy. A person decides."],
  [
    'the wall is gone',
    async (): Promise<void> => undefined,
    (d: Drill): void => {
      d.sb.env.VIGIVELA_WALL = 'off';
    },
    "The unblock gate is a person's here: no wall is in force. A person decides.",
  ],
] as [string, (d: Drill) => Promise<void>, (d: Drill) => void, string][];

for (const [name, meanwhile, environment, sentence] of UNBLOCK_CASES) {
  test(`a call cut short is not made again where the unblock gate is a person's now: ${name}, so the block is a person's and no conclusion is recorded`, async () => {
    const r = await recording([{ match: 'stuck', intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }], execute: [result('one\n'), result('two\n'), result('alpha\n')], resolve: [{ respond: 'wait' }, { respond: 'approach', approach: 'MARK-APPROACH: write alpha.' }] }]);
    const d = await setup(r.executorScript, UNBLOCK);
    const orderId = await approved(d, 'Get stuck');
    await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
    await meanwhile(d);
    await d.service.kill();
    environment(d);
    d.service = await startService(d.sb);
    const blocked = await until(d, orderId, 'the block', inState('blocked'));
    assert.equal(blocked.waiting?.cause, 'no_progress');
    assert.equal(briefOf(blocked).tried.at(-1)?.what, sentence);
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, 'interrupted', true]],
    );
    assert.equal(r.requests().filter((x) => x.purpose === 'resolve').length, 1, 'the resolver was asked once, before the restart');
    assert.deepEqual(concluded(d, orderId), []);
    assert.equal(eventKinds(d, orderId).includes('resolved'), false);
    assert.equal(JSON.stringify(blocked).includes('MARK-'), false);
  });

  // J29 behaviour 4: an answer a crash left on record, not applied, is applied under the rules of the restart.
  test(`the gate is read again when an answer left unapplied by a crash is applied: ${name}, so the answer is not applied and nothing is concluded`, async () => {
    const r = await recording([{ match: 'stuck', intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }], execute: [result('one\n'), result('two\n'), result('alpha\n')], resolve: [{ respond: 'wait' }] }]);
    const d = await setup(r.executorScript, UNBLOCK);
    const orderId = await approved(d, 'Get stuck');
    await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
    await meanwhile(d);
    await d.service.kill();
    const answer = { kind: 'approach', approach: 'MARK-APPROACH: write alpha.', evidence: [], usage: [] };
    onDatabase(d, (db) =>
      db
        .query("UPDATE role_calls SET outcome = 'approach', ended_at = '2026-12-15T00:00:00.000Z', response = ? WHERE order_id = ? AND applied_at IS NULL")
        .run(JSON.stringify(answer), orderId),
    );
    environment(d);
    d.service = await startService(d.sb);
    const blocked = await until(d, orderId, 'the block', inState('blocked'));
    assert.equal(blocked.waiting?.cause, 'no_progress');
    assert.equal(briefOf(blocked).tried.at(-1)?.what, sentence);
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, 'approach', true]],
    );
    assert.deepEqual(concluded(d, orderId), []);
    assert.equal(eventKinds(d, orderId).includes('resolved'), false);
    assert.equal(JSON.stringify(blocked).includes('MARK-'), false);
    assert.equal(JSON.stringify(await report(d, orderId)).includes('MARK-'), false);
    assert.equal(eventText(d, orderId).includes('MARK-'), false);
  });
}

// --- What the resolver may read ---------------------------------------------------------------

test('a resolver reads a normal project file and is refused the secrets directory and the service\'s state directory', async () => {
  // The service keeps its state inside this project, so that a path can lead to it.
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const stateDir = join(project, '.vgv-state');
  Object.assign(sb, { stateDir, dbPath: join(stateDir, 'vigivela.db') });
  sb.env.VIGIVELA_STATE_DIR = stateDir;
  const recorded = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  await useScript(sb, {
    ...stuck([
      {
        respond: 'approach',
        approach: 'Write alpha.',
        read: ['.vigivela/secrets/token.txt', '.vgv-state/note.txt', 'notes.txt'],
      },
    ]),
    record: recorded,
  });
  const service = await startService(sb);
  const d: Drill = { sb, project, service };
  const init = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  await writeFiles(project, { 'notes.txt': 'NORMAL-FILE-TEXT\n', '.vigivela/secrets/token.txt': 'SECRET-TOKEN-VALUE\n', '.vgv-state/note.txt': 'STATE-DIRECTORY-VALUE\n' });
  await acceptPolicy(d, UNBLOCK);
  const orderId = await approved(d, 'Get stuck');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const seen = readFileSync(recorded, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { purpose: string; request: { priorResolution?: { evidence: string[] } | null } });
  const evidence = seen.filter((x) => x.purpose === 'execute').at(-1)?.request.priorResolution?.evidence ?? [];
  assert.deepEqual(evidence, [
    'could not read .vigivela/secrets/token.txt: .vigivela/secrets/token.txt lies in a project\'s secrets directory, which no executor reads.',
    'could not read .vgv-state/note.txt: .vgv-state/note.txt lies in a directory of the service, which an executor does not read.',
    'read notes.txt: NORMAL-FILE-TEXT',
  ]);
  const everything = readFileSync(recorded, 'utf8');
  assert.equal(everything.includes('SECRET-TOKEN-VALUE') || everything.includes('STATE-DIRECTORY-VALUE'), false, 'no request carries what was refused');
  assert.equal(JSON.stringify(await report(d, orderId)).includes('SECRET-TOKEN-VALUE'), false);
});

// --- What the worker is told after an extension, and what an extension counts as ------------------

test('the worker is told what failed after a budget extension, as after an approach', async () => {
  const { executorScript, requests } = await recording([progressing('budget', result('alpha beta\n'))]);
  const d = await setup(executorScript, EXTEND);
  const orderId = await approved(d, 'Use up the budget');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const reasons = workerRequests(requests).map((r) => r.returnReason);
  assert.equal(reasons.length, 3);
  assert.equal(reasons[0], null);
  assert.match(String(reasons[1]), /^Review 1: 0\/2 criteria pass\. Failed: A \(.*\); B \(.*\)$/);
  // The third attempt is the extension's: it is told what review 2 failed.
  assert.match(String(reasons[2]), /^Review 2: 1\/2 criteria pass\. Failed: B \(Does not contain "beta"\.\)$/);
});

test('an extension is neither a request nor a widening: a widening after it is still admitted by rule under one request and one widening', async () => {
  const extended = proposal({
    deliverables: widened.deliverables,
    criteria: [...AB, contains('N', 'docs/notes.txt', 'noted')],
    // A factor of 1 leaves an attempt after the one that proposes the widening.
    budget: budget(4, 2000),
  });
  const done = { respond: 'artifacts', files: [write('result.txt', 'alpha beta\n'), write('docs/notes.txt', 'noted\n')] };
  const d = await setup(
    script([
      {
        match: 'budget',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: AB, budget: budget(2, 1000) }) }],
        execute: [
          // Revision 2 is the extension's; revision 3 is the widening's. Attempts are counted from 1 again in each.
          { when: { revision: 2 }, then: { respond: 'change', proposal: extended, reason: 'The work needs a notes file beside the result.' }, else: { when: { revision: 3 }, then: done, else: result('nothing\n') } },
          result('alpha\n'),
        ],
      },
    ]),
    {
      gates: { change: 'auto' },
      limits: { budgetExtension: { times: 1, factor: 1 } },
      change: { widenWithin: ['docs'], maxWidenings: 1, maxRequests: 1 },
      admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 10_000, maxAttempts: 6 }],
    },
  );
  const orderId = await approved(d, 'Use up the budget');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 3);
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(
    kinds.filter((k) => ['budget_extended', 'change_proposed', 'change_admitted'].includes(k)),
    ['budget_extended', 'change_admitted'],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(personActs(r?.interventions.events ?? []), ['approval']);
  assert.deepEqual(
    r?.autonomy?.decisions.map((x) => [x.gate, x.mode, x.decider, x.verdict]),
    [
      ['change', 'auto', 'rule', 'allow'],
      ['change', 'auto', 'rule', 'allow'],
    ],
  );
});

// --- An order authorized for another executor ---------------------------------------------------------

test('an order whose grant names another executor than the one chosen is not given to a resolver, and goes on when the executor is chosen again', async () => {
  const d = await setup(stuck([{ respond: 'wait' }, { respond: 'approach', approach: 'Write alpha.' }]), UNBLOCK);
  const orderId = await approved(d, 'Get stuck');
  await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  await d.service.kill();
  // The grant of the revision was made for another executor than the one the project has now.
  onDatabase(d, (db) => db.query("UPDATE authorizations SET executor = 'claude-code' WHERE order_id = ?").run(orderId));
  d.service = await startService(d.sb);
  // Proof that the service has looked at every order since it started: one more order goes through it.
  const other = await submit(d, 'Something else, which is not stuck');
  await until(d, other, 'its proposal', (s) => s.pendingDecision !== null || s.state !== 'draft');
  const waiting = await status(d, orderId);
  assert.equal(waiting.state, 'running');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at]),
    [[1, null, null]],
    'no resolver was called, and the call that was open is left as it was',
  );
  // With the executor of the grant chosen again, the order goes on: the cut-short call is on record and the resolver is asked afresh.
  await d.service.kill();
  onDatabase(d, (db) => db.query("UPDATE authorizations SET executor = 'scripted' WHERE order_id = ?").run(orderId));
  d.service = await startService(d.sb);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome]),
    [
      [1, 'interrupted'],
      [2, 'approach'],
    ],
  );
});
