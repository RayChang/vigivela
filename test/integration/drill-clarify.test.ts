// Drill "The clarify gate" (autonomous delivery stage 5, slice 8). When a worker
// asks a question during its work that the project itself could settle (a fact
// about the project, or a choice inside the agreement), the resolver is asked
// first. In `auto` its answer goes to the worker and the work goes on with no
// person, and the answer is reported as an answered question or an assumption;
// in `shadow` the person still answers and the resolver's conclusion is only
// recorded; every other question reaches a person as before.
//
// The scripted executor plays the worker and the resolver: no model, no network.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BlockRecord, OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService } from '../helpers/harness.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, proposal, report, script, setup as baseSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const write = (path: string, content = 'x\n'): { path: string; content: string } => ({ path, content });
const result = (content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write('result.txt', content)] });
const A = [contains('A', 'result.txt', 'alpha')];
const budget = (maxAttempts: number, maxTokens: number | null = null): { maxTokens: number | null; maxAttempts: number } => ({ maxTokens, maxAttempts });
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });

const FILES = { 'docs/totals.txt': 'The totals are kept in data/totals.csv.\n' };
const RESOLVER = 'resolver:scripted:default';
const QUESTION = 'Which file holds the totals?';

type Policy = { gates?: Record<string, string>; limits?: Record<string, unknown>; change?: Record<string, unknown>; admission?: unknown[] };
const CLARIFY: Policy = { gates: { clarify: 'auto' }, limits: { resolutionRuns: 2 } };
const SHADOW: Policy = { gates: { clarify: 'shadow' }, limits: { resolutionRuns: 2 } };

const ask = (category: string | undefined, question = QUESTION): Record<string, unknown> => ({
  respond: 'question',
  question,
  expectedDecision: 'A file path.',
  evidence: ['The request names none.'],
  ...(category === undefined ? {} : { category }),
});
// The worker passes only once a question of it was answered with a file name.
const askingUntilAnswered = (category: string | undefined): Record<string, unknown> => ({ when: { answerContains: 'totals.csv' }, then: result('alpha\n'), else: ask(category) });
// A worker's steps are counted by attempt, so a step that serves every attempt is given several times.
const times = (step: Record<string, unknown>, n = 6): Record<string, unknown>[] => Array.from({ length: n }, () => step);
const answers = (answer: string, assumed = false, more: Record<string, unknown> = {}): Record<string, unknown> => ({ respond: 'answer', answer, assumed, evidence: ['docs/totals.txt names it.'], ...more });

function asking(match: string, category: string | undefined, resolve: unknown[] | undefined): Record<string, unknown> {
  return {
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }],
    execute: times(askingUntilAnswered(category)),
    ...(resolve ? { resolve } : {}),
  };
}

interface Recorded {
  executorScript: Record<string, unknown>;
  requests: () => { purpose: string; request: Record<string, unknown> }[];
  trace: () => string[];
}

// A script whose executor keeps every request it is given and what its tools answered, and where to read them.
async function recording(scenarios: unknown[]): Promise<Recorded> {
  const dir = await makeTempDir('vgv-requests-');
  const file = join(dir, 'requests.jsonl');
  const trace = join(dir, 'trace.jsonl');
  const lines = (path: string): string[] => (existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n') : []);
  return {
    executorScript: { ...script(scenarios), record: file, trace },
    requests: () => lines(file).filter((l) => l !== '').map((line) => JSON.parse(line) as { purpose: string; request: Record<string, unknown> }),
    trace: () => lines(trace).filter((l) => l !== ''),
  };
}

async function setup(executorScript: Record<string, unknown>, rules: Policy | null, env: Record<string, string> = {}): Promise<Drill> {
  const d = await baseSetup(executorScript, FILES, 'project', env);
  if (rules) await acceptPolicy(d, rules);
  return d;
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const eventRows = (d: Drill, orderId: string): { kind: string; actor: string; from_state: string; to_state: string; state_version: number; payload: string | null }[] =>
  queryDb(d.sb, 'SELECT kind, actor, from_state, to_state, state_version, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
const eventKinds = (d: Drill, orderId: string): string[] => eventRows(d, orderId).map((e) => e.kind);
interface Call {
  call_id: string;
  purpose: string;
  number: number;
  subject: string | null;
  executor: string;
  outcome: string | null;
  applied_at: string | null;
  input_digest: string;
}
const roleCalls = (d: Drill, orderId: string): Call[] => queryDb<Call>(d.sb, 'SELECT call_id, purpose, number, subject, executor, outcome, applied_at, input_digest FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
interface Concluded {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  call_id: string | null;
  input_digest: string | null;
  state_version: number | null;
  person_command: string | null;
  agreed: number | null;
}
const concluded = (d: Drill, orderId: string): Concluded[] =>
  queryDb<Concluded>(d.sb, 'SELECT gate, mode, decider, verdict, reason, call_id, input_digest, state_version, person_command, agreed FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId);
const claimStates = (d: Drill, orderId: string): string[] => queryDb<{ status: string }>(d.sb, 'SELECT status FROM claims WHERE order_id = ? ORDER BY rowid', orderId).map((c) => c.status);
const personActs = (events: { kind: string; actor: string }[]): string[] => events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);
const openBlocks = (s: OrderStatus): BlockRecord[] => s.blocks.filter((b) => b.ending === null);

interface Answered {
  questionId: string;
  question: string;
  answer: string;
  answeredBy?: string;
}
// What the worker's last request holds as answered questions.
const workerAnswers = (r: Recorded): Answered[] => {
  const last = r.requests().filter((x) => x.purpose === 'execute').at(-1);
  return (last?.request.answers ?? []) as Answered[];
};

// --- 1. The resolver answers, no person is asked ----------------------------------------

test('auto: a question about the project is answered by the resolver from a project file; the worker is given the answer as the resolver\'s and the order closes with no person', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [answers('data/totals.csv', false, { read: ['docs/totals.txt'], usage: [tokens('resolve-1', 25)] })])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const events = eventRows(d, orderId);
  const kinds = events.map((e) => e.kind);
  assert.deepEqual(kinds.slice(kinds.indexOf('claimed')), ['claimed', 'clarification_requested', 'clarification', 'claimed', 'submitted', 'accepted']);
  const requested = events.find((e) => e.kind === 'clarification_requested');
  assert.deepEqual([requested?.from_state, requested?.to_state], ['running', 'running']);
  assert.equal(requested?.actor, 'scripted');
  const clarified = events.find((e) => e.kind === 'clarification');
  assert.deepEqual([clarified?.from_state, clarified?.to_state, clarified?.actor], ['running', 'queued', RESOLVER]);
  const [call] = roleCalls(d, orderId);
  const block = (await report(d, orderId)).report?.autonomy?.blocks[0];
  assert.deepEqual(JSON.parse(requested?.payload ?? 'null') as unknown, { questionId: (JSON.parse(clarified?.payload ?? 'null') as { questionId: string }).questionId, blockId: block?.blockId, run: 1 });
  assert.equal(claimStates(d, orderId)[0], 'released', 'the attempt that asked let go of its claim');

  // The resolver read a project file itself, and was asked with the question, its evidence and its category.
  assert.ok(r.trace().some((l) => l.includes('read docs/totals.txt: The totals are kept in data/totals.csv.')));
  const asked = r.requests().filter((x) => x.purpose === 'resolve');
  assert.equal(asked.length, 1);
  const request = asked[0]?.request as { question: unknown; block: { kind: string }; reviews: unknown[] };
  assert.deepEqual(request.question, { question: QUESTION, evidence: ['The request names none.'], category: 'fact_about_project' });
  assert.equal(request.block.kind, 'needs_decision');
  assert.deepEqual(request.reviews, []);

  // The worker's next request lists the answer, marked as the resolver's.
  const given = workerAnswers(r);
  assert.equal(given.length, 1);
  assert.deepEqual({ ...given[0], questionId: null }, { questionId: null, question: QUESTION, answer: 'data/totals.csv', answeredBy: RESOLVER });

  // The block was at rung 2 and ended as recovered by the resolver.
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(personActs(rep?.interventions.events ?? []), ['approval']);
  assert.deepEqual(
    rep?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.rung, b.endedBy]),
    [['needs_decision', 'recovered', 2, RESOLVER]],
  );
  assert.deepEqual(
    block?.steps.map((s) => [s.rung, s.what]),
    [
      [2, 'A resolver is asked to answer it (run 1 of 2).'],
      [2, 'The resolver answered from the project.'],
    ],
  );
  assert.equal(call?.subject, block?.blockId);

  // The conclusion is the resolver's, of gate clarify, tied to the call.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.reason, c.call_id === call?.call_id, c.input_digest === call?.input_digest, c.state_version]),
    [['clarify', 'auto', RESOLVER, 'allow', 'The resolver answered the question: data/totals.csv', true, true, null]],
  );
  assert.equal(rep?.autonomy?.decisions.filter((x) => x.gate === 'clarify').length, 1);
  assert.ok(rep?.autonomy?.decisions[0]?.policyDigest);

  // The report lists it as an answered question, not an assumption.
  assert.deepEqual(rep?.autonomy?.resolverAnswers, [
    {
      questionId: given[0]?.questionId,
      question: QUESTION,
      answer: 'data/totals.csv',
      assumed: false,
      evidence: ['docs/totals.txt names it.', 'read docs/totals.txt: The totals are kept in data/totals.csv.'],
      answeredBy: RESOLVER,
      mode: 'auto',
      personAnswer: null,
    },
  ]);
  assert.deepEqual(rep?.autonomy?.assumptions, [], 'an answer the project settles is no assumption');
  assert.equal(rep?.usage.byPhase.resolution.knownTokens, 25);
  // The usage as the command returns it: its keys, the nine phases, and what each phase holds.
  assert.deepEqual(Object.keys(rep?.usage ?? {}).sort(), ['byPhase', 'calls', 'knownTokens', 'models', 'sources', 'totalTokens', 'unmeasuredCalls']);
  assert.deepEqual(Object.keys(rep?.usage.byPhase ?? {}), ['intake', 'execution', 'review', 'retry', 'negotiation', 'evaluation', 'arbitration', 'resolution', 'renewal']);
  assert.deepEqual(Object.keys(rep?.usage.byPhase.resolution ?? {}).sort(), ['calls', 'knownTokens', 'measuredCalls']);
  // What a person reads: the answer on a line of its own, and what the role used.
  const plain = (await runCli(d.sb, d.project, ['report', orderId])).stdout.split('\n');
  assert.ok(plain.includes(`    resolver answered ${given[0]?.questionId}: data/totals.csv`), plain.join('\n'));
  assert.ok(plain.includes('  of which roles: resolution 25 tokens over 1 call(s)'), plain.join('\n'));
  assert.ok(plain.includes('  interventions:  0 correction(s), 0 rework(s), 0 clarification(s), 1 approval(s)'), plain.join('\n'));
});

test('auto: a default the project does not settle is reported as an assumption', async () => {
  const r = await recording([asking('totals', 'choice_within_agreement', [answers('Use data/totals.csv.', true)])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(
    rep?.autonomy?.resolverAnswers.map((a) => [a.question, a.answer, a.assumed, a.answeredBy, a.mode, a.personAnswer]),
    [[QUESTION, 'Use data/totals.csv.', true, RESOLVER, 'auto', null]],
  );
  assert.deepEqual(rep?.autonomy?.assumptions, [`Asked: ${QUESTION} Assumed: Use data/totals.csv.`]);
  const plain = (await runCli(d.sb, d.project, ['report', orderId])).stdout.split('\n');
  assert.ok(plain.includes(`    assumed: Asked: ${QUESTION} Assumed: Use data/totals.csv.`), plain.join('\n'));
  assert.ok(plain.includes(`    resolver answered ${rep?.autonomy?.resolverAnswers[0]?.questionId} (a default: the project does not settle it): Use data/totals.csv.`), plain.join('\n'));
  assert.deepEqual(
    rep?.autonomy?.blocks[0]?.steps.map((s) => s.what),
    ['A resolver is asked to answer it (run 1 of 2).', 'The resolver took a default the project does not settle; it is reported as an assumption.'],
  );
  assert.equal(workerAnswers(r)[0]?.answeredBy, RESOLVER);
});

test('auto: a change the resolver proposes in place of an answer closes the question with a note and passes the change gate', async () => {
  const widened = proposal({
    deliverables: [
      { path: 'result.txt', description: 'The result.' },
      { path: 'docs/notes.txt', description: 'Notes.' },
    ],
    criteria: [...A, contains('N', 'docs/notes.txt', 'noted')],
    budget: budget(6, 5000),
  });
  const r = await recording([
    {
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 5000) }) }],
      execute: [{ when: { revision: 2 }, then: { respond: 'artifacts', files: [write('result.txt', 'alpha\n'), write('docs/notes.txt', 'noted\n')] }, else: ask('choice_within_agreement') }],
      resolve: [{ respond: 'change', proposal: widened, reason: 'The work needs a notes file beside the result.' }],
    },
  ]);
  const d = await setup(r.executorScript, {
    gates: { clarify: 'auto', change: 'auto' },
    limits: { resolutionRuns: 1 },
    change: { widenWithin: ['docs'], maxWidenings: 1 },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 10_000, maxAttempts: 6 }],
  });
  const orderId = await approved(d, 'Add up the totals');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('clarification_requested')), ['clarification_requested', 'change_admitted', 'claimed', 'submitted', 'accepted']);
  // The change gate recorded its own conclusion; none is recorded at clarify.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict]),
    [['change', 'auto', 'rule', 'allow']],
  );
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(rep?.autonomy?.assumptions, []);
  assert.deepEqual(rep?.autonomy?.resolverAnswers, [], 'a question closed by a change was not answered');
  assert.deepEqual(
    rep?.autonomy?.blocks.map((b) => [b.kind, b.ending]),
    [['needs_decision', 'recovered']],
  );
  assert.match(rep?.autonomy?.blocks[0]?.steps[1]?.what ?? '', /^The resolver proposed a change to the agreement \(deliverables, criteria\): The work needs a notes file beside the result\.$/);
});

// --- 2. Other categories, and where no resolver is asked --------------------------------

test('a question of any other category, an unknown one and none reach a person, and no resolver is asked', async () => {
  const cases: [string, string | undefined][] = [
    ['change_to_agreement', 'change_to_agreement'],
    ['permission_or_cost', 'permission_or_cost'],
    ['other', 'other'],
    ['unknown', 'whatever_suits_me'],
    ['none', undefined],
  ];
  const r = await recording(cases.map(([name, category]) => asking(`case-${name}`, category, [answers('data/totals.csv')])));
  const d = await setup(r.executorScript, CLARIFY);
  for (const [name] of cases) {
    const orderId = await approved(d, `case-${name}`);
    const waiting = await until(d, orderId, `the question (${name})`, pendingKind('answer_question'));
    assert.equal(waiting.nextAction.actor, 'person', name);
    assert.deepEqual(
      openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => s.what)]),
      [['needs_decision', 4, ["A question of this kind is a person's to answer."]]],
      name,
    );
    assert.deepEqual(roleCalls(d, orderId), [], name);
    assert.deepEqual(concluded(d, orderId), [], name);
    await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
    assert.equal((await until(d, orderId, `closure (${name})`, inState('closed'))).outcome, 'succeeded', name);
    assert.deepEqual((await report(d, orderId)).report?.autonomy?.assumptions, [], name);
  }
  assert.deepEqual(
    r.requests().filter((x) => x.purpose === 'resolve'),
    [],
    'no resolver request was made for any of them',
  );
});

test('a question about the project reaches a person with the reason where no resolver may be asked: the gate, no wall, an executor without the role', async () => {
  const cases: [string, Record<string, unknown>, Policy, Record<string, string>, string][] = [
    ['no wall', asking('totals', 'fact_about_project', [answers('data/totals.csv')]), CLARIFY, { VIGIVELA_WALL: 'off' }, "The clarify gate is a person's here: no wall is in force. A person answers."],
    ['gate at person', asking('totals', 'fact_about_project', [answers('data/totals.csv')]), { limits: { resolutionRuns: 2 } }, {}, "The clarify gate is a person's under the accepted policy. A person answers."],
    ['no such role', asking('totals', 'fact_about_project', undefined), CLARIFY, {}, 'The executor chosen for the project (scripted) does not play the resolver. A person answers.'],
  ];
  for (const [name, scenario, rules, env, sentence] of cases) {
    const d = await setup(script([scenario]), rules, env);
    const orderId = await approved(d, 'Add up the totals');
    const waiting = await until(d, orderId, `the question (${name})`, pendingKind('answer_question'));
    assert.deepEqual(
      openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => s.what)]),
      [['needs_decision', 4, [sentence]]],
      name,
    );
    assert.deepEqual(roleCalls(d, orderId), [], name);
    assert.deepEqual(concluded(d, orderId), [], name);
    await cleanup();
  }
});

// --- 3. A question at intake (J23) ------------------------------------------------------

test('a question asked at intake reaches a person whatever its category (J23)', async () => {
  const r = await recording([
    {
      match: 'totals',
      intake: times({ when: { answerContains: 'totals.csv' }, then: { respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6) }) }, else: ask('fact_about_project') }),
      execute: [result('alpha\n')],
      resolve: [answers('data/totals.csv')],
    },
  ]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await submit(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.kind, b.rung, b.step, b.steps.map((s) => s.what)]),
    [['needs_decision', 4, 'intake', ['The question was asked at intake, before an agreement is in force: the resolver is not asked. A person answers.']]],
  );
  assert.deepEqual(roleCalls(d, orderId), []);
  assert.deepEqual(concluded(d, orderId), []);
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(r.requests().filter((x) => x.purpose === 'resolve'), []);
});

// --- 4. The caps ------------------------------------------------------------------------

test('after limits.resolutionRuns runs the next question reaches a person with the cap\'s sentence', async () => {
  const second = 'Which file holds the monthly totals?';
  const third = 'Which file holds the yearly totals?';
  const questions = [ask('fact_about_project'), ask('fact_about_project', second), ask('fact_about_project', third)];
  const r = await recording([
    {
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(8) }) }],
      // Each attempt asks the next question until three were answered.
      execute: [questions[0], questions[1], questions[2], result('alpha\n')],
      resolve: [answers('data/totals.csv'), answers('data/months.csv')],
    },
  ]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the third question', pendingKind('answer_question'));
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.rung, b.steps.map((s) => s.what)]),
    [[4, ['The resolver was asked 2 time(s) for this order, which is the cap (limits.resolutionRuns). A person answers.']]],
  );
  assert.equal(roleCalls(d, orderId).length, 2);
  assert.equal((waiting.pendingDecision as { question?: string } | null)?.question, third);
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'yearly.csv');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    (await report(d, orderId)).report?.autonomy?.resolverAnswers.map((a) => a.question),
    [QUESTION, second],
  );
});

test('blocks and questions count together: after a resolver was asked for a block, the cap of one is used up for a question', async () => {
  const r = await recording([
    {
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(8) }) }],
      execute: [result('one\n'), result('two\n'), ...times(askingUntilAnswered('fact_about_project'))],
      resolve: [{ respond: 'approach', approach: 'Ask where the totals are kept.', evidence: [] }, answers('data/totals.csv')],
    },
  ]);
  const d = await setup(r.executorScript, { gates: { unblock: 'auto', clarify: 'auto' }, limits: { resolutionRuns: 1 } });
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.at(-1)?.what]),
    [
      ['no_progress', 2, 'The resolver gave an approach inside the agreement; the next attempt is handed it.'],
      ['needs_decision', 4, 'The resolver was asked 1 time(s) for this order, which is the cap (limits.resolutionRuns). A person answers.'],
    ],
  );
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.purpose, c.outcome]),
    [['resolve', 'approach']],
  );
});

// --- 5. Every way the resolver can fail --------------------------------------------------

for (const [name, step, outcome, said] of [
  ['it finds it cannot be told', { respond: 'impossible', reason: 'No file says.', options: ['Ask the owner.'] }, 'impossible', /^The resolver could not answer it: No file says\. A person answers\.$/],
  ['it gives an approach, which is not an answer', { respond: 'approach', approach: 'Look harder.' }, 'approach', /^The resolver could not answer it: it gave an approach, which is not an answer\. A person answers\.$/],
  ['it is unavailable', { respond: 'unavailable', reason: 'quota', detail: 'Out of quota.' }, 'unavailable', /^The resolver could not be asked \(quota: Out of quota\.\)\. A person answers\.$/],
  ['it errors', { respond: 'error', message: 'It broke.' }, 'error', /^The resolver gave no usable answer \(It broke\.\)\. A person answers\.$/],
  ['its answer is out of shape', { respond: 'raw', value: { kind: 'answer', answer: 'data/totals.csv' } }, 'invalid_response', /^The resolver gave no usable answer \(.*assumed must be a boolean.*\)\. A person answers\.$/],
  ['it raises', { respond: 'throw', message: 'It raised.' }, 'error', /^The resolver gave no usable answer \(The role failed: It raised\.\)\. A person answers\.$/],
] as [string, Record<string, unknown>, string, RegExp][]) {
  test(`a person answers, and the conclusion is escalate, where ${name}`, async () => {
    const r = await recording([asking('totals', 'fact_about_project', [step])]);
    const d = await setup(r.executorScript, CLARIFY);
    const orderId = await approved(d, 'Add up the totals');
    const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
    assert.equal(waiting.nextAction.actor, 'person');
    const [block] = openBlocks(waiting);
    assert.deepEqual([block?.kind, block?.rung], ['needs_decision', 4]);
    assert.equal(block?.steps[0]?.what, 'A resolver is asked to answer it (run 1 of 2).');
    assert.match(block?.steps.at(-1)?.what ?? '', said);
    const [call] = roleCalls(d, orderId);
    assert.equal(call?.outcome, outcome);
    assert.ok(call?.applied_at);
    const [row] = concluded(d, orderId);
    assert.deepEqual([row?.gate, row?.mode, row?.decider, row?.verdict, row?.state_version], ['clarify', 'auto', RESOLVER, 'escalate', waiting.stateVersion]);
    assert.match(row?.reason ?? '', said);
    assert.equal(row?.call_id, call?.call_id);

    await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    const rep = (await report(d, orderId)).report;
    assert.deepEqual(rep?.autonomy?.assumptions, []);
    assert.deepEqual(rep?.autonomy?.resolverAnswers, []);
    assert.deepEqual(
      rep?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
      [['clarify', 'auto', 'escalate', 'reply', null]],
    );
    // The worker was given the person's answer, not marked as the resolver's.
    const given = workerAnswers(r);
    assert.deepEqual(given.map((a) => [a.answer, a.answeredBy]), [['totals.csv', undefined]]);
  });
}

// --- 6. Shadow ---------------------------------------------------------------------------

test('shadow: the person answers as before; status holds nothing of the resolver\'s answer before that; the worker gets the person\'s answer only', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [answers('data/resolver-totals.csv', true)])]);
  const d = await setup(r.executorScript, SHADOW);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  // The call was made and applied, and the order waits for the person.
  const [call] = roleCalls(d, orderId);
  assert.deepEqual([call?.outcome, call?.applied_at !== null], ['answer', true]);
  assert.equal(waiting.nextAction.actor, 'person');
  // Nothing of the answer is shown before the person replied: not its text, not a piece of its evidence, in any reader.
  const hidden = ['resolver-totals', 'docs/totals.txt names it'];
  const shown = [
    JSON.stringify(waiting),
    (await runCli(d.sb, d.project, ['status', orderId])).stdout,
    (await runCli(d.sb, d.project, ['list', '--json'])).stdout,
    (await runCli(d.sb, d.project, ['list'])).stdout,
  ];
  for (const text of shown) for (const piece of hidden) assert.ok(!text.includes(piece), `before the reply, nothing shows "${piece}"`);
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => [s.rung, s.what])]),
    [
      [
        'needs_decision',
        4,
        [
          [2, 'A resolver is asked beside the person (the clarify gate is in shadow, run 1 of 2). What it concludes is recorded and shown once a person decided.'],
          [4, 'A person answers.'],
        ],
      ],
    ],
  );
  assert.deepEqual(workerAnswers(r), []);
  const [row] = concluded(d, orderId);
  assert.deepEqual([row?.gate, row?.mode, row?.decider, row?.verdict, row?.reason, row?.state_version], ['clarify', 'shadow', RESOLVER, 'allow', 'The resolver answered the question: data/resolver-totals.csv', waiting.stateVersion]);

  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'the person says totals.csv');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(workerAnswers(r).map((a) => [a.answer, a.answeredBy]), [['the person says totals.csv', undefined]]);
  // A person's reply cannot be compared with the answer: the command is written beside the conclusion and no agreement is counted.
  const [after] = concluded(d, orderId);
  assert.deepEqual([after?.person_command, after?.agreed], ['reply', null]);
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(rep?.autonomy?.assumptions, [], 'nothing was assumed: the resolver\'s answer was not given to the worker');
  assert.deepEqual(rep?.autonomy?.resolverAnswers, [
    {
      questionId: rep?.autonomy?.resolverAnswers[0]?.questionId,
      question: QUESTION,
      answer: 'data/resolver-totals.csv',
      assumed: true,
      evidence: ['docs/totals.txt names it.'],
      answeredBy: RESOLVER,
      mode: 'shadow',
      personAnswer: 'the person says totals.csv',
    },
  ]);
  assert.deepEqual(
    rep?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.reason, x.person?.command, x.agreed]),
    [['clarify', 'shadow', 'allow', 'The resolver answered the question: data/resolver-totals.csv', 'reply', null]],
  );
  assert.deepEqual(rep?.autonomy?.decisions.filter((x) => x.gate === 'clarify'), []);
  const plain = (await runCli(d.sb, d.project, ['report', orderId])).stdout.split('\n');
  assert.ok(plain.includes(`    shadow clarify ${rep?.autonomy?.resolverAnswers[0]?.questionId}: the resolver would have answered: data/resolver-totals.csv; a person answered: the person says totals.csv`), plain.join('\n'));
  assert.ok(plain.includes('  interventions:  0 correction(s), 0 rework(s), 1 clarification(s), 1 approval(s)'), plain.join('\n'));
});

test('shadow: where the resolver fails the conclusion is escalate, and the question waits for the person all the same', async () => {
  const r = await recording([asking('totals', 'choice_within_agreement', [{ respond: 'error', message: 'It broke.' }])]);
  const d = await setup(r.executorScript, SHADOW);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  const [row] = concluded(d, orderId);
  assert.deepEqual([row?.mode, row?.verdict, row?.state_version], ['shadow', 'escalate', waiting.stateVersion]);
  assert.ok(!JSON.stringify(waiting).includes('It broke'));
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual((await report(d, orderId)).report?.autonomy?.resolverAnswers, [], 'a conclusion that was a failure lists nothing');
});

test('shadow: a question the resolver closed by proposing a change lists nothing', async () => {
  const widened = proposal({ criteria: [...A, contains('N', 'docs/notes.txt', 'noted')], budget: budget(6) });
  const r = await recording([asking('totals', 'choice_within_agreement', [{ respond: 'change', proposal: widened, reason: 'It needs a notes file.' }])]);
  const d = await setup(r.executorScript, SHADOW);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual((await report(d, orderId)).report?.autonomy?.resolverAnswers, []);
});

test('shadow: an order the person ends with cancel while the question is pending lists no resolver answer, and shows the conclusion with the person\'s choice', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [answers('data/never-shown-marker.csv', true)])]);
  const d = await setup(r.executorScript, SHADOW);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  assert.equal(concluded(d, orderId).length, 1, 'the resolver\'s answer was recorded');
  const offered = waiting.pendingDecision?.kind === 'answer_question' ? waiting.pendingDecision.commands.map(String) : [];
  assert.ok(offered.includes('cancel'), `the question offers cancel: ${offered.join(', ')}`);
  for (const text of [JSON.stringify(waiting), (await runCli(d.sb, d.project, ['status', orderId])).stdout]) assert.ok(!text.includes('never-shown-marker'), 'before the cancel, status shows nothing of the answer');
  await decideOk(d, 'cancel', orderId, waiting.stateVersion, 'Not needed.');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'cancelled');
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(rep?.autonomy?.resolverAnswers, [], 'no reply, so nothing to put beside the answer');
  assert.deepEqual(rep?.autonomy?.assumptions, []);
  assert.deepEqual(
    rep?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
    [['clarify', 'shadow', 'allow', 'cancel', null]],
  );
  const plainRun = await runCli(d.sb, d.project, ['report', orderId]);
  assert.equal(plainRun.code, 0, plainRun.stdout + plainRun.stderr);
  assert.ok(!plainRun.stdout.includes('would have answered'), plainRun.stdout);
  assert.ok(plainRun.stdout.includes('shadow clarify: the rules said the service may decide') && plainRun.stdout.includes('a person chose cancel'), plainRun.stdout);
});

test('an answer longer than 300 characters is kept whole in the report while the conclusion holds its first 300', async () => {
  const long = `data/totals.csv ${'x'.repeat(400)}`;
  for (const [mode, policy] of [['auto', CLARIFY], ['shadow', SHADOW]] as [string, Policy][]) {
    const r = await recording([asking('totals', 'fact_about_project', [answers(long)])]);
    const d = await setup(r.executorScript, policy);
    const orderId = await approved(d, 'Add up the totals');
    if (mode === 'shadow') {
      const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
      await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
    }
    assert.equal((await until(d, orderId, `closure (${mode})`, inState('closed'))).outcome, 'succeeded', mode);
    assert.deepEqual((await report(d, orderId)).report?.autonomy?.resolverAnswers.map((a) => [a.mode, a.answer]), [[mode, long]], mode);
    assert.equal(concluded(d, orderId)[0]?.reason, `The resolver answered the question: ${long.slice(0, 300)}`, mode);
    await cleanup();
  }
});

// --- 7. A restart, and a cancel, during the call ------------------------------------------

test('a resolver call cut short by a restart is counted as a call of unknown size and made again', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }, answers('data/totals.csv', false, { usage: [tokens('resolve-2', 30)] })])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const running = await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  assert.equal(running.nextAction.actor, 'executor');
  await d.service.kill();
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'interrupted', true],
      [2, 'answer', true],
    ],
  );
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(rep?.usage.byPhase.resolution, { calls: 2, measuredCalls: 1, knownTokens: 30 });
  assert.equal(rep?.usage.totalTokens, null);
  assert.deepEqual(rep?.autonomy?.resolverAnswers.map((a) => a.answer), ['data/totals.csv']);
  assert.deepEqual(concluded(d, orderId).map((c) => [c.gate, c.verdict]), [['clarify', 'allow']]);
  // The interrupted call counted for nothing against the cap: one run was used.
  assert.deepEqual(
    rep?.autonomy?.blocks[0]?.steps.map((s) => s.what),
    ['A resolver is asked to answer it (run 1 of 2).', 'The resolver answered from the project.'],
  );
});

test('an order cancelled while the resolver works is closed at once, and what the resolver then returns changes nothing', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const running = await until(d, orderId, 'the resolver call', (s) => s.state === 'running' && roleCalls(d, orderId).length === 1);
  assert.match(running.nextAction.description, /^The resolver \(scripted\) is working out how the order can go on \(started \d\d:\d\d UTC, (just now|\d+ min ago)\)\.$/);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  await until(d, orderId, 'the end of the call', () => roleCalls(d, orderId)[0]?.applied_at !== null);
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['error', true]],
  );
  assert.deepEqual(concluded(d, orderId), []);
  const rep = (await report(d, orderId)).report;
  assert.deepEqual(rep?.autonomy?.assumptions, []);
  assert.deepEqual(
    rep?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command]),
    [['needs_decision', 'person', 'cancel']],
  );
});

// --- Added after the first verification: behaviours the drills above left unasserted -------------

const stepOf = (d: Drill, orderId: string): string | null => queryDb<{ step: string | null }>(d.sb, 'SELECT step FROM orders WHERE order_id = ?', orderId)[0]?.step ?? null;
interface QuestionRow {
  question_id: string;
  text: string;
  answer: string | null;
  answered_by: string | null;
  resolver_answer: string | null;
  resolver_by: string | null;
  resolver_mode: string | null;
}
const questionRows = (d: Drill, orderId: string): QuestionRow[] =>
  queryDb<QuestionRow>(d.sb, 'SELECT question_id, text, answer, answered_by, resolver_answer, resolver_by, resolver_mode FROM questions WHERE order_id = ? ORDER BY rowid', orderId);
const callIsOpen = (d: Drill, orderId: string, n = 1) => (s: OrderStatus): boolean => s.state === 'running' && roleCalls(d, orderId).length === n && roleCalls(d, orderId)[n - 1]?.outcome === null;

// Work on the database of a sandbox whose service is not running, as a crash would have left it.
function onDatabase(d: Drill, change: (db: Database) => void): void {
  const db = new Database(d.sb.dbPath);
  try {
    change(db);
  } finally {
    db.close();
  }
}
// What a crash leaves behind: the call that was under way has its answer on record, and the answer was not applied.
function leaveAnswered(d: Drill, orderId: string, answer: Record<string, unknown>, subject: string | null = null): void {
  onDatabase(d, (db) =>
    db
      .query("UPDATE role_calls SET outcome = ?, ended_at = '2026-12-15T00:00:00.000Z', response = ?, subject = COALESCE(?, subject) WHERE order_id = ? AND applied_at IS NULL")
      .run(String(answer.kind), JSON.stringify(answer), subject, orderId),
  );
}
const restart = async (d: Drill): Promise<void> => {
  await d.service.kill();
  d.service = await startService(d.sb);
};

// --- 8. The token share of the order caps the resolver for a question --------------------

test('the resolver used its share of the order\'s tokens: the next question reaches a person with the share\'s sentence, and no resolver request is made', async () => {
  const second = 'Which file holds the monthly totals?';
  const r = await recording([
    {
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 1000) }) }],
      execute: [ask('fact_about_project'), ask('fact_about_project', second), result('alpha\n')],
      // 20% of 1000 tokens is its share; the one call uses more. A second call is never made.
      resolve: [answers('data/totals.csv', false, { usage: [tokens('resolve-1', 250)] }), answers('data/months.csv')],
    },
  ]);
  const d = await setup(r.executorScript, { gates: { clarify: 'auto' }, limits: { resolutionRuns: 5, resolutionShare: 0.2 } });
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the second question', pendingKind('answer_question'));
  assert.equal((waiting.pendingDecision as { question?: string } | null)?.question, second);
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => s.what)]),
    [['needs_decision', 4, ["The resolver used 250 token(s); its share of the order's 1000 is 200 (limits.resolutionShare 0.2). A person answers."]]],
  );
  assert.equal(roleCalls(d, orderId).length, 1, 'no second run was started');
  assert.equal(r.requests().filter((x) => x.purpose === 'resolve').length, 1, 'no resolver request was made for the second question');
  assert.equal(concluded(d, orderId).length, 1, 'only the first question was concluded on');
  assert.equal(waiting.nextAction.actor, 'person');
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'months.csv');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    (await report(d, orderId)).report?.autonomy?.resolverAnswers.map((a) => a.question),
    [QUESTION],
  );
});

// --- 9. The guards after an answer in `auto` ---------------------------------------------

test('auto: with the grant revoked the answer is recorded, the order is blocked as not authorized and the work does not go on', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
  // Revoking a grant through the service blocks the order at once, so the answer would never reach the guard:
  // the crash is what leaves an answer on record, applied to an order whose grant is gone.
  await d.service.kill();
  leaveAnswered(d, orderId, { kind: 'answer', answer: 'data/totals.csv', assumed: false, evidence: [], usage: [] });
  onDatabase(d, (db) => db.query("UPDATE authorizations SET revoked_at = '2026-12-15T00:00:00.000Z', revoke_reason = 'Withdrawn.' WHERE order_id = ?").run(orderId));
  d.service = await startService(d.sb);
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.deepEqual([blocked.waiting?.cause, blocked.waiting?.detail], ['not_authorized', 'The grant for revision 1 was revoked.']);
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);
  assert.equal(blocked.nextAction.actor, 'person');
  // The answer is on record, as the resolver's; the work did not go on.
  assert.deepEqual(
    questionRows(d, orderId).map((q) => [q.answer, q.answered_by]),
    [['data/totals.csv', RESOLVER]],
  );
  const kinds = eventKinds(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('clarification_requested')), ['clarification_requested', 'not_authorized']);
  const stopped = eventRows(d, orderId).at(-1);
  assert.deepEqual([stopped?.actor, stopped?.from_state, stopped?.to_state], [RESOLVER, 'running', 'blocked']);
  assert.equal(r.requests().filter((x) => x.purpose === 'execute').length, 1, 'no further attempt was made');
  assert.deepEqual(
    blocked.blocks.map((b) => [b.kind, b.ending, b.endedBy, b.steps.map((s) => s.what)]),
    [['needs_decision', 'recovered', RESOLVER, ['A resolver is asked to answer it (run 1 of 2).', 'The resolver answered from the project.']]],
  );
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.reason]),
    [['clarify', 'auto', RESOLVER, 'allow', 'The resolver answered the question: data/totals.csv']],
  );
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['answer', true]],
  );
  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'Grant withdrawn.');
});

test('auto: with the limits used up by the answer itself the answer is recorded, the order is blocked at the limits and the work does not go on', async () => {
  const r = await recording([
    {
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(6, 1000) }) }],
      execute: times(askingUntilAnswered('fact_about_project')),
      // The resolver's own usage takes the order's whole token limit; its share is only checked before a call.
      resolve: [answers('data/totals.csv', false, { usage: [tokens('resolve-1', 1000)] })],
    },
  ]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const blocked = await until(d, orderId, 'the limits block', inState('blocked'));
  assert.deepEqual([blocked.waiting?.cause, blocked.waiting?.detail], ['limit_reached', 'The question was answered. The token budget of 1000 is used up (1000 tokens recorded).']);
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);
  assert.deepEqual(
    questionRows(d, orderId).map((q) => [q.answer, q.answered_by]),
    [['data/totals.csv', RESOLVER]],
  );
  const stopped = eventRows(d, orderId).at(-1);
  assert.deepEqual([stopped?.kind, stopped?.actor, stopped?.from_state, stopped?.to_state], ['limit_reached', RESOLVER, 'running', 'blocked']);
  assert.equal(eventKinds(d, orderId).includes('clarification'), false, 'the order was not queued again');
  assert.equal(r.requests().filter((x) => x.purpose === 'execute').length, 1, 'no further attempt was made');
  assert.deepEqual(
    blocked.blocks.map((b) => [b.kind, b.rung, b.ending, b.endedBy]),
    [
      ['needs_decision', 2, 'recovered', RESOLVER],
      ['limits', 4, null, null],
    ],
  );
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.reason]),
    [['clarify', 'auto', RESOLVER, 'allow', 'The resolver answered the question: data/totals.csv']],
  );
  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'Out of tokens.');
});

// --- 10. The gate is read again when the answer is applied ---------------------------------

const POLICY_AT_PERSON = async (d: Drill): Promise<void> => {
  await acceptPolicy(d, { limits: { resolutionRuns: 2 } });
};
const NO_WALL = (d: Drill): void => {
  d.sb.env.VIGIVELA_WALL = 'off';
};
const CLARIFY_CASES = [
  ['the owner accepted a policy that leaves the clarify gate at person', POLICY_AT_PERSON, () => undefined, "The clarify gate is a person's under the accepted policy. A person answers."],
  ['the wall is gone', async () => undefined, NO_WALL, "The clarify gate is a person's here: no wall is in force. A person answers."],
] as [string, (d: Drill) => Promise<void>, (d: Drill) => void, string][];

for (const [name, meanwhile, environment, sentence] of CLARIFY_CASES) {
  test(`a call cut short is not made again where the clarify gate is a person's now: ${name}, so the question is a person's, no conclusion is recorded and there is no answer to show`, async () => {
    const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }, answers('MARK-data/totals.csv', false, { evidence: ['MARK-EVIDENCE'] })])]);
    const d = await setup(r.executorScript, CLARIFY);
    const orderId = await approved(d, 'Add up the totals');
    await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
    await meanwhile(d);
    await d.service.kill();
    environment(d);
    d.service = await startService(d.sb);
    const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
    assert.equal(waiting.nextAction.actor, 'person');
    assert.deepEqual(
      openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => [s.rung, s.what])]),
      [
        [
          'needs_decision',
          4,
          [
            [2, 'A resolver is asked to answer it (run 1 of 2).'],
            [4, sentence],
          ],
        ],
      ],
    );
    // The call the restart cut short stays on record; no second call is made.
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, 'interrupted', true]],
    );
    assert.equal(r.requests().filter((x) => x.purpose === 'resolve').length, 1, 'the resolver was asked once, before the restart');
    // Nothing is concluded, and there is no answer to be kept with the question or shown.
    assert.deepEqual(concluded(d, orderId), []);
    assert.deepEqual(
      questionRows(d, orderId).map((q) => [q.answer, q.answered_by, q.resolver_answer, q.resolver_by, q.resolver_mode]),
      [[null, null, null, null, null]],
    );
    assert.equal(workerAnswers(r).length, 0);
    assert.equal((waiting.pendingDecision as { question?: string } | null)?.question, QUESTION);
    for (const text of [JSON.stringify(waiting), JSON.stringify(eventRows(d, orderId)), JSON.stringify(await report(d, orderId)), (await runCli(d.sb, d.project, ['list', '--json'])).stdout]) {
      assert.ok(!text.includes('MARK-'), 'nothing of the answer is shown');
    }
    await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    assert.deepEqual(workerAnswers(r).map((a) => [a.answer, a.answeredBy]), [['totals.csv', undefined]]);
    const rep = (await report(d, orderId)).report;
    assert.deepEqual([rep?.autonomy?.resolverAnswers, rep?.autonomy?.assumptions], [[], []]);
    assert.ok(!JSON.stringify(rep).includes('MARK-'));
  });

  // J29 behaviour 4: the guard after an answer stays. An answer a crash left on record, not applied, is applied
  // under the rules of the restart: the one state a test writes to the database of its own stopped service.
  test(`the gate is read again when an answer left unapplied by a crash is applied: ${name}, so the answer is not given to the worker and nothing of it is shown`, async () => {
    const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
    const d = await setup(r.executorScript, CLARIFY);
    const orderId = await approved(d, 'Add up the totals');
    await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
    await meanwhile(d);
    await d.service.kill();
    leaveAnswered(d, orderId, { kind: 'answer', answer: 'MARK-data/totals.csv', assumed: false, evidence: ['MARK-EVIDENCE'], usage: [] });
    environment(d);
    d.service = await startService(d.sb);
    const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
    assert.equal(waiting.nextAction.actor, 'person');
    assert.deepEqual(
      openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => [s.rung, s.what])]),
      [
        [
          'needs_decision',
          4,
          [
            [2, 'A resolver is asked to answer it (run 1 of 2).'],
            [4, sentence],
          ],
        ],
      ],
    );
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, 'answer', true]],
    );
    assert.deepEqual(concluded(d, orderId), []);
    assert.deepEqual(
      questionRows(d, orderId).map((q) => [q.answer, q.answered_by, q.resolver_answer, q.resolver_by, q.resolver_mode]),
      [[null, null, null, null, null]],
    );
    assert.equal(workerAnswers(r).length, 0);
    for (const text of [JSON.stringify(waiting), JSON.stringify(eventRows(d, orderId)), JSON.stringify(await report(d, orderId)), (await runCli(d.sb, d.project, ['list', '--json'])).stdout]) {
      assert.ok(!text.includes('MARK-'), 'nothing of the answer is shown');
    }
    await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    assert.deepEqual(workerAnswers(r).map((a) => [a.answer, a.answeredBy]), [['totals.csv', undefined]]);
  });
}

// --- 11. A change that alters nothing of the agreement ------------------------------------

test('auto: a change that alters nothing of the agreement reaches a person with the sentence of that case, and the conclusion is escalate', async () => {
  const same = proposal({ criteria: A, budget: budget(6) });
  const r = await recording([asking('totals', 'choice_within_agreement', [{ respond: 'change', proposal: same, reason: 'MARK-REASON: nothing changes.' }])]);
  const d = await setup(r.executorScript, CLARIFY);
  const orderId = await approved(d, 'Add up the totals');
  const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
  const sentence = 'The resolver proposed a change that alters nothing of the agreement. A person answers.';
  assert.equal(waiting.nextAction.actor, 'person');
  assert.deepEqual(
    openBlocks(waiting).map((b) => [b.kind, b.rung, b.steps.map((s) => [s.rung, s.what])]),
    [
      [
        'needs_decision',
        4,
        [
          [2, 'A resolver is asked to answer it (run 1 of 2).'],
          [4, sentence],
        ],
      ],
    ],
  );
  const [call] = roleCalls(d, orderId);
  assert.deepEqual([call?.outcome, call?.applied_at !== null], ['change', true]);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.reason, c.call_id === call?.call_id, c.state_version]),
    [['clarify', 'auto', RESOLVER, 'escalate', sentence, true, waiting.stateVersion]],
  );
  // No change was proposed, admitted or denied, and the question is still open for a person.
  const kinds = eventKinds(d, orderId);
  for (const kind of ['change_proposed', 'change_admitted', 'change_denied', 'arbitration_requested']) assert.equal(kinds.includes(kind), false, kind);
  assert.deepEqual(
    questionRows(d, orderId).map((q) => [q.answer, q.answered_by]),
    [[null, null]],
  );
  assert.equal(waiting.revision, 1);
  await decideOk(d, 'reply', orderId, waiting.stateVersion, 'totals.csv');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual([closed.outcome, closed.revision], ['succeeded', 1]);
  assert.deepEqual(workerAnswers(r).map((a) => [a.answer, a.answeredBy]), [['totals.csv', undefined]]);
  assert.deepEqual((await report(d, orderId)).report?.autonomy?.resolverAnswers, []);
});

// --- 12. The order's step while the resolver is asked ------------------------------------

for (const [mode, rules] of [
  ['auto', CLARIFY],
  ['shadow', SHADOW],
] as [string, Policy][]) {
  test(`${mode}: while the resolver is asked the order is running at step resolve, as the clarification_requested transition left it`, async () => {
    const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
    const d = await setup(r.executorScript, rules);
    const orderId = await approved(d, 'Add up the totals');
    // The step is read as soon as the transition is on record: it is the transition that sets it.
    const asked = await until(d, orderId, 'the request to the resolver', () => eventKinds(d, orderId).includes('clarification_requested'));
    assert.equal(stepOf(d, orderId), 'resolve');
    assert.equal(asked.state, 'running');
    const running = await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
    assert.equal(stepOf(d, orderId), 'resolve');
    assert.equal(running.pendingDecision, null);
    const last = eventRows(d, orderId).at(-1);
    assert.deepEqual([last?.kind, last?.from_state, last?.to_state, last?.state_version], ['clarification_requested', 'running', 'running', running.stateVersion]);
    // The step leaves `resolve` only when the call is applied: nothing else moved the order meanwhile.
    assert.equal(openBlocks(running).length, 1);
    await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'cancelled');
  });
}

// --- 13. A question that is a person's is recorded as it was before this slice ----------------

test('a question that is a person\'s is recorded as before: the event, the pending decision and the waiting cause, exactly', async () => {
  const cases: [string, string | undefined, Policy | null][] = [
    ['category other', 'other', CLARIFY],
    ['no category', undefined, CLARIFY],
    ['a fact about the project, the clarify gate at person', 'fact_about_project', null],
  ];
  for (const [name, category, rules] of cases) {
    const d = await setup(script([asking('totals', category, [answers('data/totals.csv')])]), rules);
    const orderId = await approved(d, 'Add up the totals');
    const waiting = await until(d, orderId, `the question (${name})`, pendingKind('answer_question'));
    const [asked] = queryDb<{ question_id: string }>(d.sb, 'SELECT question_id FROM questions WHERE order_id = ?', orderId);
    const questionId = asked?.question_id ?? '';
    assert.match(questionId, /^qst_/, name);
    const event = queryDb<{ kind: string; actor: string; reason: string | null; from_state: string; to_state: string; state_version: number; payload: string | null }>(
      d.sb,
      "SELECT kind, actor, reason, from_state, to_state, state_version, payload FROM order_events WHERE order_id = ? AND kind = 'question_asked'",
      orderId,
    );
    assert.deepEqual(
      event.map((e) => [e.kind, e.actor, e.reason, e.from_state, e.to_state, e.state_version, JSON.parse(e.payload ?? 'null') as unknown]),
      [['question_asked', 'scripted', null, 'running', 'waiting_for_person', waiting.stateVersion, { questionId }]],
      name,
    );
    assert.equal(eventKinds(d, orderId).includes('clarification_requested'), false, name);
    // The brief the status adds to a pending decision comes from the block; the decision itself is the record.
    const { brief, ...decision } = (waiting.pendingDecision ?? {}) as { brief?: { options: { command: string }[] } } & Record<string, unknown>;
    assert.deepEqual(decision, { kind: 'answer_question', questionId, question: QUESTION, expectedDecision: 'A file path.', commands: ['reply', 'cancel'] }, name);
    assert.deepEqual(brief?.options.map((o) => o.command), ['reply', 'cancel'], name);
    assert.deepEqual(waiting.waiting, { cause: 'question_pending', detail: QUESTION }, name);
    assert.equal(waiting.state, 'waiting_for_person', name);
    assert.equal(stepOf(d, orderId), 'execute', name);
    assert.deepEqual(roleCalls(d, orderId), [], name);
    await cleanup();
  }
});

// --- 14. An answer that arrives late changes nothing ------------------------------------------

test('shadow: a person cannot reply while the resolver\'s call is under way, and the refused reply changes nothing', async () => {
  const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
  const d = await setup(r.executorScript, SHADOW);
  const orderId = await approved(d, 'Add up the totals');
  const running = await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
  // No question is put to the person until the resolver's call is applied: there is nothing to reply to.
  assert.equal(running.pendingDecision, null);
  const refused = await decide(d, 'reply', orderId, running.stateVersion, 'totals.csv');
  assert.notEqual(refused.code, 0);
  assert.match(refused.stdout + refused.stderr, /decision_not_pending/);
  const after = await status(d, orderId);
  assert.deepEqual([after.state, after.stateVersion, after.pendingDecision], ['running', running.stateVersion, null]);
  assert.deepEqual(
    questionRows(d, orderId).map((q) => [q.answer, q.answered_by]),
    [[null, null]],
  );
  assert.equal(personActs(eventRows(d, orderId)).includes('clarification'), false);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'cancelled');
});

for (const [mode, rules] of [
  ['auto', CLARIFY],
  ['shadow', SHADOW],
] as [string, Policy][]) {
  test(`${mode}: an answer to a question the order has moved past arrives late and is marked applied, and nothing of it reaches the question, the order, the block or the report`, async () => {
    const second = 'Which file holds the monthly totals?';
    const settled = (): Record<string, unknown> => ({
      match: 'totals',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: budget(8) }) }],
      execute: [ask('fact_about_project'), ask('fact_about_project', second), result('alpha\n')],
      resolve: [answers('data/totals.csv'), { respond: 'wait' }, answers('data/months.csv')],
    });
    const r = await recording([settled()]);
    const d = await setup(r.executorScript, { ...rules, limits: { resolutionRuns: 5 } });
    const orderId = await approved(d, 'Add up the totals');
    if (mode === 'shadow') {
      // The person replies to the first question; the resolver's answer to it was only recorded.
      const first = await until(d, orderId, 'the first question', pendingKind('answer_question'));
      await decideOk(d, 'reply', orderId, first.stateVersion, 'the person says totals.csv');
    }
    const running = await until(d, orderId, 'the second call', callIsOpen(d, orderId, 2));
    const [earlier] = running.blocks;
    assert.equal(running.blocks.length, 2);
    assert.equal(earlier?.ending !== null, true, 'the first question is settled');
    // The service goes down with the second call under way; what is left on record is an answer
    // to the first question, as a crash would leave it.
    await d.service.kill();
    leaveAnswered(d, orderId, { kind: 'answer', answer: 'STALE-ANSWER data/totals.csv', assumed: true, evidence: ['STALE-EVIDENCE'], usage: [] }, earlier?.blockId ?? null);
    d.service = await startService(d.sb);
    if (mode === 'shadow') {
      const waiting = await until(d, orderId, 'the second question', (s) => pendingKind('answer_question')(s) && roleCalls(d, orderId).length === 3);
      assert.equal((waiting.pendingDecision as { question?: string } | null)?.question, second);
      await decideOk(d, 'reply', orderId, waiting.stateVersion, 'the person says months.csv');
    }
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');

    // The call: marked applied with nothing concluded on it; the next call was made for the second question.
    const calls = roleCalls(d, orderId);
    assert.deepEqual(
      calls.map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [
        [1, 'answer', true],
        [2, 'answer', true],
        [3, 'answer', true],
      ],
    );
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.call_id, c.verdict, c.mode]),
      [
        [calls[0]?.call_id, 'allow', mode],
        [calls[2]?.call_id, 'allow', mode],
      ],
    );
    // The question: each holds the answer that was meant for it.
    assert.deepEqual(
      questionRows(d, orderId).map((q) => [q.text, q.resolver_answer, q.resolver_mode, q.answered_by === null ? null : q.answered_by.startsWith('person:') ? 'person' : q.answered_by]),
      [
        [QUESTION, 'data/totals.csv', mode, mode === 'auto' ? RESOLVER : 'person'],
        [second, 'data/months.csv', mode, mode === 'auto' ? RESOLVER : 'person'],
      ],
    );
    assert.deepEqual(
      questionRows(d, orderId).map((q) => q.answer),
      mode === 'auto' ? ['data/totals.csv', 'data/months.csv'] : ['the person says totals.csv', 'the person says months.csv'],
    );
    // The order: each answer made one clarification, and the stale one made none.
    assert.equal(eventKinds(d, orderId).filter((k) => k === 'clarification').length, 2);
    assert.deepEqual(
      workerAnswers(r).map((a) => a.answer),
      mode === 'auto' ? ['data/totals.csv', 'data/months.csv'] : ['the person says totals.csv', 'the person says months.csv'],
    );
    // The blocks: one for each question, each ended by whoever answered it.
    const rep = (await report(d, orderId)).report;
    assert.deepEqual(
      rep?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.endedBy === RESOLVER ? RESOLVER : 'person']),
      mode === 'auto'
        ? [
            ['needs_decision', 'recovered', RESOLVER],
            ['needs_decision', 'recovered', RESOLVER],
          ]
        : [
            ['needs_decision', 'person', 'person'],
            ['needs_decision', 'person', 'person'],
          ],
    );
    // The report: the two answers of the resolver as it gave them, and nothing of the late one.
    assert.deepEqual(
      rep?.autonomy?.resolverAnswers.map((a) => [a.question, a.answer, a.assumed, a.mode, a.personAnswer]),
      mode === 'auto'
        ? [
            [QUESTION, 'data/totals.csv', false, 'auto', null],
            [second, 'data/months.csv', false, 'auto', null],
          ]
        : [
            [QUESTION, 'data/totals.csv', false, 'shadow', 'the person says totals.csv'],
            [second, 'data/months.csv', false, 'shadow', 'the person says months.csv'],
          ],
    );
    assert.deepEqual(rep?.autonomy?.assumptions, []);
    for (const [what, text] of [
      ['the report', JSON.stringify(await report(d, orderId))],
      ['the events', JSON.stringify(eventRows(d, orderId))],
      ['the status', JSON.stringify(await status(d, orderId))],
      ['the conclusions', JSON.stringify(concluded(d, orderId))],
      ['the questions', JSON.stringify(questionRows(d, orderId))],
    ] as [string, string][]) {
      assert.ok(!text.includes('STALE-'), `${what} holds nothing of the late answer`);
    }
  });
}

for (const [mode, rules] of [
  ['auto', CLARIFY],
  ['shadow', SHADOW],
] as [string, Policy][]) {
  test(`${mode}: what the resolver returns after the order was cancelled changes nothing: the question stays open, the order stays closed, no conclusion and no answer in the report`, async () => {
    const r = await recording([asking('totals', 'fact_about_project', [{ respond: 'wait' }])]);
    const d = await setup(r.executorScript, rules);
    const orderId = await approved(d, 'Add up the totals');
    const running = await until(d, orderId, 'the resolver call', callIsOpen(d, orderId));
    await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    await until(d, orderId, 'the end of the call', () => roleCalls(d, orderId)[0]?.applied_at !== null);
    // The order: closed by the cancel, at the version the cancel made, and no later transition.
    const after = await status(d, orderId);
    assert.deepEqual([after.state, after.outcome, after.stateVersion, after.pendingDecision, after.waiting], ['closed', 'cancelled', closed.stateVersion, null, null]);
    const kinds = eventKinds(d, orderId);
    assert.deepEqual(kinds.slice(kinds.indexOf('clarification_requested')), ['clarification_requested', 'cancelled']);
    // The question: asked, never answered.
    assert.deepEqual(
      questionRows(d, orderId).map((q) => [q.text, q.answer, q.answered_by, q.resolver_answer, q.resolver_mode]),
      [[QUESTION, null, null, null, null]],
    );
    // The block: the person's cancel ended it; what the resolver returned wrote no step.
    assert.deepEqual(
      after.blocks.map((b) => [b.kind, b.rung, b.ending, b.command, b.steps.map((s) => [s.rung, s.what])]),
      [
        [
          'needs_decision',
          4,
          'person',
          'cancel',
          [
            [2, mode === 'auto' ? 'A resolver is asked to answer it (run 1 of 2).' : 'A resolver is asked beside the person (the clarify gate is in shadow, run 1 of 2). What it concludes is recorded and shown once a person decided.'],
            [4, 'A person chose cancel.'],
          ],
        ],
      ],
    );
    // The call: ended and marked applied, with nothing concluded on it.
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
      [['error', true]],
    );
    assert.deepEqual(concluded(d, orderId), []);
    // The report.
    const rep = (await report(d, orderId)).report;
    assert.deepEqual([rep?.autonomy?.resolverAnswers, rep?.autonomy?.assumptions, rep?.autonomy?.decisions, rep?.autonomy?.referred], [[], [], [], []]);
  });
}

// --- 10a. The report counts what people did ---------------------------------------------

test('auto: an answer of the resolver is no intervention of a person; in shadow the person\'s reply is one', async () => {
  const run = async (mode: 'auto' | 'shadow'): Promise<{ clarifications: number; kinds: string[] }> => {
    const r = await recording([asking('totals', 'fact_about_project', [answers('data/totals.csv')])]);
    const d = await setup(r.executorScript, mode === 'auto' ? CLARIFY : SHADOW);
    const orderId = await approved(d, 'Add up the totals');
    if (mode === 'shadow') {
      const waiting = await until(d, orderId, 'the question', pendingKind('answer_question'));
      await decideOk(d, 'reply', orderId, waiting.stateVersion, 'the person says totals.csv');
    }
    assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
    const i = (await report(d, orderId)).report?.interventions;
    return { clarifications: i?.clarifications ?? -1, kinds: (i?.events ?? []).filter((e) => e.kind === 'clarification').map((e) => e.actor) };
  };
  assert.deepEqual(await run('auto'), { clarifications: 0, kinds: [] });
  const shadow = await run('shadow');
  assert.equal(shadow.clarifications, 1);
  assert.ok(shadow.kinds.length === 1 && shadow.kinds[0]?.startsWith('person:'));
});
