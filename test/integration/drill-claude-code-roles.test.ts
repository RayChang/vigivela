// Drill "Claude Code plays the judging roles" (Claude Code plays the judging roles, slice 2). With Claude Code as the
// project's executor the service asks the installed program, through the role's `spawn`, to be the evaluator at
// negotiation, the resolver at the unblock gate and the arbiter at the change gate: one run of the program for a
// call, behind the wall, read-only. A stand-in program takes the place of `claude` (test/helpers/fake-claude.ts), so
// nothing here uses the network, a login or a model.
//
// A walled process can write nowhere the drill reads, so what a run saw (its arguments, its working directory, the
// names of its variables, its standard input) is put in the text of its own answer (`{{seen}}` in the stand-in), and
// the service's record of the role call keeps it. No judgment here: `acceptance.evaluatorMayJudge` is off, so the accept
// gate stays a person's and does not wait for a clean canary run.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { ROLE_SCHEMAS } from '../../src/executor/brief.ts';
import { BILLING, doneAnswer, proposalAnswer, roleRuns, setupClaude, SUBSCRIPTION, type ClaudeDrill, type FakeScript, type RoleRun } from '../helpers/claude.ts';
import { cleanup, queryDb, waitFor } from '../helpers/harness.ts';
import { acceptPolicy, inState, pendingKind, report, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

// --- The order ---------------------------------------------------------------------------------------

const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];
const SETTINGS = ['--max-attempts', '6', '--max-tokens', '40000'];
// Each gate the system can decide is given to `auto`; the accept gate stays a person's, and the evaluator may not judge.
const rules = (more: Record<string, unknown> = {}): Record<string, unknown> => ({
  gates: { start: 'auto', change: 'auto', unblock: 'auto' },
  acceptance: { evaluatorMayJudge: false },
  admission: ADMISSION,
  change: { widenWithin: ['docs'], maxWidenings: 1, maxRequests: 2, arbiter: true },
  limits: { negotiationRounds: 1, resolutionRuns: 2 },
  ...more,
});

// What a text of the order is made of, so that a marker can be planted in each.
interface Words {
  goal: string;
  scope: string;
  constraint: string;
  criterion: string;
  stop: string;
  description: string;
  reason: string;
}
const PLAIN: Words = { goal: 'Write the result.', scope: 'The result file.', constraint: 'Keep it short.', criterion: 'result.txt says alpha', stop: 'The file cannot be made.', description: 'The result.', reason: 'The work needs a second note.' };
const MARKED: Words = {
  goal: 'MARK-GOAL write the result.',
  scope: 'MARK-SCOPE the result file.',
  constraint: 'MARK-CONSTRAINT keep it short.',
  criterion: 'MARK-CRITERION result.txt says alpha',
  stop: 'MARK-STOP the file cannot be made.',
  description: 'MARK-DESCRIPTION the result.',
  reason: 'MARK-REASON the work needs a second note.',
};
const MARKERS = ['MARK-GOAL', 'MARK-SCOPE', 'MARK-CONSTRAINT', 'MARK-CRITERION', 'MARK-STOP', 'MARK-DESCRIPTION', 'MARK-REASON'];

const criteria = (w: Words, more: unknown[] = []): unknown[] => [
  { id: 'A', expected: w.criterion, check: 'text_contains', path: 'result.txt', text: 'alpha' },
  { id: 'H', expected: 'result.txt reads kindly', check: 'human', instructions: 'Look at it.' },
  ...more,
];
const draft = (w: Words): Record<string, unknown> =>
  proposalAnswer({ goal: w.goal, scope: w.scope, constraints: [w.constraint], deliverables: [{ path: 'result.txt', description: w.description }], criteria: criteria(w), stopConditions: [w.stop] });
// The worker's request to widen the agreement by a note under docs/.
const widening = (w: Words): Record<string, unknown> => ({
  outcome: 'change',
  change: {
    reason: w.reason,
    proposal: {
      goal: w.goal,
      scope: w.scope,
      constraints: [w.constraint],
      deliverables: [{ path: 'result.txt', description: w.description }, { path: 'docs/b.md', description: 'The second note.' }],
      criteria: criteria(w, [{ id: 'B', expected: 'docs/b.md says done', check: 'text_contains', path: 'docs/b.md', text: 'done' }]),
      stopConditions: [w.stop],
    },
  },
});
const writing = (result: string): { path: string; content: string }[] => [
  { path: 'result.txt', content: result },
  { path: 'docs/b.md', content: 'done\n' },
];
const AGREE = { answer: { kind: 'agree', procedures: [], needsPerson: [{ criterionId: 'H', reason: '{{seen}}' }] } };
const ALLOW = { answer: { kind: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: '{{seen}}' } };
const APPROACH = { answer: { kind: 'approach', approach: 'Write the word alpha into result.txt.', evidence: ['{{seen}}'] } };

// The worker asks to widen its agreement; under revision 2 it fails twice (the same criterion), is given the resolver's
// approach, and then passes. A step is chosen by what its prompt holds: behind a wall the stand-in keeps no count.
const worker = (w: Words, match: string): NonNullable<FakeScript['scenarios']>[number] => ({
  match,
  intake: [{ answer: draft(w) }],
  negotiate: [AGREE],
  arbitrate: [ALLOW],
  resolve: [APPROACH],
  execute: [
    { when: { promptHas: ['Another approach, found by a separate look'] }, answer: doneAnswer(), edits: writing('alpha\n') },
    { when: { promptHas: ['Why the previous result was sent back'] }, answer: doneAnswer(), edits: writing('two\n') },
    { when: { promptHas: ['(revision 2)'] }, answer: doneAnswer(), edits: writing('one\n') },
    { answer: widening(w) },
  ],
});

const FILES = { 'README.md': 'A project.\n' };

async function drill(script: FakeScript, policy: Record<string, unknown> = rules(), settings: string[] = SETTINGS): Promise<ClaudeDrill> {
  const d = await setupClaude(script, FILES, { wall: 'srt', settings });
  await acceptPolicy(d, policy);
  return d;
}

const asked = (runs: RoleRun[]): string[] => runs.map((r) => r.purpose);
const flag = (argv: string[], name: string): string | undefined => argv[argv.indexOf(name) + 1];
const eventKinds = (d: ClaudeDrill, orderId: string): string[] => queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
// What a person did on the order: the events whose actor is one.
const personActs = (d: ClaudeDrill, orderId: string): string[] =>
  queryDb<{ kind: string; actor: string }>(d.sb, 'SELECT kind, actor FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);

// Run the whole order to where only a person is left to ask (the criterion no tool can check).
async function ranToThePerson(d: ClaudeDrill, request: string): Promise<{ orderId: string }> {
  const orderId = await submit(d, request);
  try {
    await until(d, orderId, 'the judgment of a criterion that only a person can make', pendingKind('judge_criteria'));
  } catch (error) {
    const s = await status(d, orderId);
    const events = queryDb<{ kind: string; reason: string | null }>(d.sb, 'SELECT kind, reason FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
    const calls = queryDb<{ purpose: string; outcome: string | null; response: string | null }>(d.sb, 'SELECT purpose, outcome, response FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
    throw new Error(`${(error as Error).message}\nstate ${s.state} pending ${JSON.stringify(s.pendingDecision)?.slice(0, 600)} waiting ${JSON.stringify(s.waiting)}\n${JSON.stringify(events)}\n${JSON.stringify(calls).slice(0, 1500)}`);
  }
  return { orderId };
}

// --- Criterion 1 -------------------------------------------------------------------------------------

test('the evaluator at negotiation, the arbiter at the change gate and the resolver at the unblock gate are each played by one run of the program; no person is asked until the criterion only a person can judge', async () => {
  const d = await drill({ auth: SUBSCRIPTION, markers: MARKERS, scenarios: [worker(PLAIN, 'Role flow')] }, rules(), [...SETTINGS, '--model', 'claude-test-model']);
  const { orderId } = await ranToThePerson(d, 'Role flow: write the result');

  // Each role call is one run of the program, in the order the rules ask for it.
  const runs = roleRuns(d, orderId);
  assert.deepEqual(asked(runs), ['negotiate', 'arbitrate', 'resolve']);
  assert.deepEqual(runs.map((r) => r.outcome), ['agree', 'decision', 'approach']);
  const [negotiate, arbitrate, resolve] = runs;

  // Nobody but the rules decided: the one thing left for a person is the criterion the evaluator may not judge.
  assert.deepEqual(personActs(d, orderId), []);
  const kinds = eventKinds(d, orderId);
  for (const kind of ['negotiation_requested', 'admitted', 'change_admitted', 'resolution_requested', 'resolved']) assert.ok(kinds.includes(kind), `${kind} is missing: ${kinds.join(',')}`);
  const decisions = queryDb<{ gate: string; mode: string; decider: string; verdict: string }>(d.sb, 'SELECT gate, mode, decider, verdict FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId);
  assert.deepEqual(decisions.filter((x) => x.gate === 'change').map((x) => [x.mode, x.verdict, x.decider.split(':').slice(0, 2).join(':')]), [['auto', 'allow', 'arbiter:claude-code']]);
  assert.deepEqual(decisions.filter((x) => x.gate === 'unblock').map((x) => [x.mode, x.verdict, x.decider.split(':').slice(0, 2).join(':')]), [['auto', 'allow', 'resolver:claude-code']]);

  // The arguments: the base options of a work call, and the three of a role.
  for (const run of runs) {
    const argv = run.seen?.argv ?? [];
    assert.ok(argv.length > 0, `the run of ${run.purpose} left no record of what it saw`);
    assert.equal(argv[0], '-p');
    for (const option of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(argv.includes(option), `${run.purpose}: ${option}`);
    assert.equal(flag(argv, '--permission-mode'), 'acceptEdits');
    assert.equal(flag(argv, '--permission-prompts'), 'none');
    assert.equal(flag(argv, '--output-format'), 'json');
    assert.equal(flag(argv, '--setting-sources'), 'user');
    assert.equal(flag(argv, '--max-turns'), '12');
    assert.equal(flag(argv, '--model'), 'claude-test-model');
    assert.equal(flag(argv, '--json-schema'), JSON.stringify(ROLE_SCHEMAS[run.purpose as 'negotiate' | 'arbitrate' | 'resolve']));
    // No tool that writes or runs, in the list of tools and nowhere else in the arguments.
    const tools = (flag(argv, '--tools') ?? 'missing').split(',').filter(Boolean);
    for (const banned of ['Bash', 'Edit', 'Write', 'NotebookEdit', 'WebFetch', 'WebSearch', 'Task', 'Agent']) {
      assert.equal(tools.includes(banned), false, `${run.purpose} has ${banned}`);
      assert.equal(argv.includes(banned), false, `${run.purpose}: ${banned} among the arguments`);
    }
    assert.equal(run.seen?.stdinLength !== undefined && run.seen.stdinLength > 0, true);
  }
  assert.equal(flag(negotiate?.seen?.argv ?? [], '--tools'), 'Read,Glob,Grep');
  assert.equal(flag(resolve?.seen?.argv ?? [], '--tools'), 'Read,Glob,Grep');
  assert.equal(flag(arbitrate?.seen?.argv ?? [], '--tools'), '', 'the arbiter has no tool');

  // The evaluator and the resolver start in the read-only view of the project; the arbiter in an empty directory.
  for (const run of [negotiate, resolve]) {
    assert.ok((run?.seen?.entries as string[]).includes('README.md'), `${run?.purpose} sees the project`);
    assert.notEqual(run?.seen?.writeError, null, `${run?.purpose} may write in the view`);
  }
  assert.deepEqual(arbitrate?.seen?.entries, []);
  assert.notEqual(arbitrate?.seen?.writeError, null);

  // The instructions are written for the program's tools, and the role's own text is the model API's.
  const stdin = (run: RoleRun | undefined): string => run?.seen?.stdin ?? '';
  assert.match(stdin(negotiate), /^You are the evaluator of Vigivela/);
  assert.match(stdin(negotiate), /You can look at the project with Read, Glob and Grep\./);
  assert.doesNotMatch(stdin(negotiate), /list_files|read_file|run_command/);
  assert.match(stdin(resolve), /^You are the resolver of Vigivela/);
  assert.match(stdin(resolve), /You can look at the project with Read, Glob and Grep\./);
  assert.doesNotMatch(stdin(resolve), /list_files|read_file|run_command/);
  assert.match(stdin(arbitrate), /^You are the arbiter of Vigivela/);
  assert.match(stdin(arbitrate), /You have no tools/);
  assert.doesNotMatch(stdin(arbitrate), /list_files|read_file|run_command|Read, Glob/);
  assert.match(stdin(negotiate), /# The request, as the person wrote it\n\nRole flow: write the result/);

  // The calls are recorded under the executor and its model; the work calls are where they were.
  const calls = queryDb<{ purpose: string; executor: string; model: string | null }>(d.sb, 'SELECT purpose, executor, model FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
  assert.deepEqual(calls.map((c) => [c.purpose, c.executor]), [['negotiate', 'claude-code'], ['arbitrate', 'claude-code'], ['resolve', 'claude-code']]);
});

// --- Criterion 2 -------------------------------------------------------------------------------------

test('the arbiter\'s run starts in an empty directory and a word planted in the goal, scope, a constraint, a criterion, a stop condition, a deliverable and the reason of the change is nowhere in its input, arguments or variables; the same words reach the evaluator and the resolver, so the check can see them', async () => {
  const d = await drill({ auth: SUBSCRIPTION, markers: MARKERS, scenarios: [worker(MARKED, 'Marked flow')] });
  const { orderId } = await ranToThePerson(d, 'Marked flow: write the result');
  const runs = roleRuns(d, orderId);
  assert.deepEqual(asked(runs), ['negotiate', 'arbitrate', 'resolve']);
  const [negotiate, arbitrate, resolve] = runs;
  assert.deepEqual(arbitrate?.seen?.markersFound, [], 'nothing an executor wrote is in the arbiter\'s run');
  assert.equal(arbitrate?.seen?.stdinCut, undefined, 'the whole of its input was read');
  assert.equal(JSON.stringify(arbitrate?.seen).includes('MARK-'), false);
  assert.deepEqual(arbitrate?.seen?.entries, []);
  // The person's own words are the one free text it has.
  assert.match(arbitrate?.seen?.stdin ?? '', /# The request, as the person wrote it\n\nMarked flow: write the result/);
  // The same words are in what the evaluator and the resolver are given: the check is not blind.
  assert.deepEqual(negotiate?.seen?.markersFound.filter((m) => m !== 'MARK-REASON'), ['MARK-GOAL', 'MARK-SCOPE', 'MARK-CONSTRAINT', 'MARK-CRITERION', 'MARK-STOP', 'MARK-DESCRIPTION']);
  assert.ok(resolve?.seen?.markersFound.includes('MARK-GOAL'));
});

// --- Criterion 8 -------------------------------------------------------------------------------------

test('the usage of every run is recorded with the phase of its call, under an ID of its own: two calls of one revision are both counted, and the work calls are named as they were', async () => {
  // Two rounds: the evaluator objects to the first draft and agrees to the second, both of revision 1.
  const objecting = { when: { promptLacks: ['round 2 of at most 2'] }, answer: { kind: 'object', objections: [{ field: 'criteria', mustSay: 'Name the file the reviewer must read.' }] } };
  const agreeing = { answer: { kind: 'agree', procedures: [], needsPerson: [{ criterionId: 'H', reason: 'A person looks.' }] } };
  const flow = { ...worker(PLAIN, 'Usage flow'), negotiate: [objecting, agreeing] };
  const d = await drill({ auth: SUBSCRIPTION, scenarios: [flow] }, rules({ limits: { negotiationRounds: 2, resolutionRuns: 2 } }));
  const { orderId } = await ranToThePerson(d, 'Usage flow: write the result');

  const runs = roleRuns(d, orderId);
  assert.deepEqual(asked(runs), ['negotiate', 'negotiate', 'arbitrate', 'resolve']);
  assert.deepEqual(runs.map((r) => r.outcome), ['object', 'agree', 'decision', 'approach']);
  const rows = queryDb<{ phase: string; call_id: string; role_call_id: string | null; source: string; total_tokens: number | null }>(
    d.sb,
    'SELECT phase, call_id, role_call_id, source, total_tokens FROM usage_records WHERE order_id = ? ORDER BY rowid',
    orderId,
  );
  const ofRole = (purpose: string, n: number): string => `claude-code:${purpose}:${runs.filter((r) => r.purpose === purpose)[n]?.callId}:1`;
  const roleRows = rows.filter((u) => u.role_call_id !== null);
  assert.deepEqual(
    roleRows.map((u) => [u.phase, u.call_id]),
    [
      ['negotiation', ofRole('negotiate', 0)],
      ['negotiation', ofRole('negotiate', 1)],
      ['arbitration', ofRole('arbitrate', 0)],
      ['resolution', ofRole('resolve', 0)],
    ],
  );
  assert.deepEqual(roleRows.map((u) => u.role_call_id), runs.map((r) => r.callId));
  assert.equal(new Set(roleRows.map((u) => u.call_id)).size, 4, 'no two runs are named alike');
  assert.deepEqual(roleRows.map((u) => u.total_tokens), [3250, 3250, 3250, 3250]);
  assert.deepEqual([...new Set(rows.map((u) => u.source))], [`claude-code:${BILLING}`]);
  // The work calls are named by their revision and attempt, as before.
  const work = rows.filter((u) => u.role_call_id === null).map((u) => u.call_id);
  assert.equal(work[0], 'claude-code:intake:r1:1');
  assert.ok(work.every((id) => /^claude-code:(intake|execute):r\d+:\d+$/.test(id)), work.join(','));
  const phases = queryDb<{ phase: string; n: number }>(d.sb, 'SELECT phase, COUNT(*) AS n FROM usage_records WHERE order_id = ? AND total_tokens IS NOT NULL GROUP BY phase ORDER BY phase', orderId);
  assert.deepEqual(phases.filter((p) => p.phase !== 'intake' && p.phase !== 'execution' && p.phase !== 'retry').map((p) => [p.phase, p.n]), [['arbitration', 1], ['negotiation', 2], ['resolution', 1]]);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE order_id = ? AND total_tokens IS NULL', orderId)[0]?.n, 0, 'every run is measured');
});

// --- Criterion 9 -------------------------------------------------------------------------------------

const API_KEY = { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' };

// The program says another source pays from the moment `calls` probes were made in all (each call of the program is
// asked who pays first). A step with `delayMs` keeps its work call running, so the billing source changes while it does.
async function changeBillingAt(d: ClaudeDrill, script: FakeScript, probes: number): Promise<void> {
  await waitFor(`${probes} probe(s) of who pays`, async () => (d.fake.calls().filter((c) => c.kind === 'auth').length >= probes ? true : undefined));
  await d.fake.set({ ...script, auth: API_KEY });
}

const DELAY = 4000;
const plainDraft = (w: Words = PLAIN): { answer: Record<string, unknown>; delayMs: number } => ({ answer: draft(w), delayMs: DELAY });

for (const [role, label] of [
  ['negotiate', 'the evaluator at negotiation'],
  ['arbitrate', 'the arbiter'],
  ['resolve', 'the resolver'],
] as const) {
  test(`the billing source changed after the executor was chosen: ${label} is not started, and the call is unavailable (billing)`, async () => {
    const base = worker(PLAIN, 'Billing flow');
    // The work call just before the role call is the one the change falls in: it is kept running while the source changes.
    const scenario = {
      negotiate: { ...base, intake: [plainDraft()] },
      arbitrate: { ...base, execute: [{ answer: widening(PLAIN), delayMs: DELAY }] },
      resolve: { ...base, execute: [{ when: { promptHas: ['Why the previous result was sent back'] }, answer: doneAnswer(), edits: writing('two\n'), delayMs: DELAY }, { answer: doneAnswer(), edits: writing('one\n') }] },
    }[role];
    const script: FakeScript = { auth: SUBSCRIPTION, scenarios: [scenario] };
    const policy = role === 'negotiate' ? rules() : rules({ limits: { negotiationRounds: 0, resolutionRuns: 2 } });
    const d = await drill(script, policy);
    const before = d.fake.calls().filter((c) => c.kind === 'auth').length;
    const orderId = await submit(d, 'Billing flow: write the result');
    // Each call of the program asks who pays first: one for the intake call, one for each work call after it.
    await changeBillingAt(d, script, before + { negotiate: 1, arbitrate: 2, resolve: 3 }[role]);
    const call = await waitFor(`the ${role} call to be answered`, async () =>
      queryDb<{ purpose: string; outcome: string | null; response: string | null; process: string | null }>(d.sb, 'SELECT purpose, outcome, response, process FROM role_calls WHERE order_id = ? AND purpose = ? AND outcome IS NOT NULL', orderId, role)[0],
    );
    assert.equal(call.outcome, 'unavailable');
    assert.match(call.response ?? '', /"reason":"billing"/);
    assert.match(call.response ?? '', /would now be paid for by api_key:ANTHROPIC_API_KEY; this project's executor was chosen with subscription:max\. The agent was not started\./);
    assert.equal(call.process, null, 'no process was started for the call');
    assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE role_call_id IS NOT NULL')[0]?.n, 0);
  });
}

// --- Criterion 10 ------------------------------------------------------------------------------------

for (const kind of ['unavailable', 'error'] as const) {
  test(`an answer whose kind is "${kind}" is out of shape: the evaluator is not taken to have failed for a reason it never met, and a person decides`, async () => {
    const said = kind === 'unavailable' ? { kind, reason: 'quota', detail: 'The model says its quota is out.' } : { kind, message: 'The model says it failed.', retryable: true };
    const d = await drill({ auth: SUBSCRIPTION, scenarios: [{ ...worker(PLAIN, 'Out of shape'), negotiate: [{ answer: said }] }] });
    const orderId = await submit(d, 'Out of shape: write the result');
    // Without an agreement the system starts nothing by itself: the draft waits for a person.
    const waiting = await until(d, orderId, 'the draft for a person', pendingKind('approve_revision'));
    assert.notEqual(waiting.state, 'waiting_for_executor');
    const [call] = queryDb<{ purpose: string; outcome: string | null; response: string | null }>(d.sb, 'SELECT purpose, outcome, response FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
    assert.equal(call?.purpose, 'negotiate');
    assert.equal(call?.outcome, 'error', 'the answer is no failure of the executor');
    assert.match(call?.response ?? '', /Claude Code's answer names a kind only the service gives: /);
    const events = queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
    assert.equal(events.includes('admitted'), false, 'nothing was started by the rules');
  });
}

// --- A resolver's change -----------------------------------------------------------------------------

test('a change the resolver proposes is completed with the limits of the agreement in force and the adapter\'s capabilities, as the model API completes it, and passes the change gate like any other', async () => {
  // The resolver proposes in the form it is shown: no budget, no capabilities, a check named by a word.
  const change = {
    kind: 'change',
    reason: 'The work needs a note beside the result.',
    proposal: {
      goal: 'Write the result.',
      scope: null,
      constraints: [],
      deliverables: [{ path: 'result.txt', description: 'The result.' }, { path: 'docs/notes.txt', description: 'Notes.' }],
      criteria: [
        { id: 'A', expected: 'result.txt says alpha', check: 'text_contains', path: 'result.txt', text: 'alpha' },
        { id: 'N', expected: 'docs/notes.txt says noted', check: 'text_contains', path: 'docs/notes.txt', text: 'noted' },
      ],
      stopConditions: [],
    },
  };
  const flow = {
    match: 'Resolver change',
    intake: [{ answer: proposalAnswer({ goal: 'Write the result.', deliverables: [{ path: 'result.txt', description: 'The result.' }], criteria: [{ id: 'A', expected: 'result.txt says alpha', check: 'text_contains', path: 'result.txt', text: 'alpha' }] }) }],
    resolve: [{ answer: change }],
    execute: [
      { when: { promptHas: ['(revision 2)'] }, answer: doneAnswer(), edits: [{ path: 'result.txt', content: 'alpha\n' }, { path: 'docs/notes.txt', content: 'noted\n' }] },
      { when: { promptHas: ['Why the previous result was sent back'] }, answer: doneAnswer(), edits: [{ path: 'result.txt', content: 'two\n' }] },
      { answer: doneAnswer(), edits: [{ path: 'result.txt', content: 'one\n' }] },
    ],
  };
  const d = await drill({ auth: SUBSCRIPTION, scenarios: [flow] }, { gates: { start: 'auto', change: 'auto', unblock: 'auto' }, admission: ADMISSION, change: { widenWithin: ['docs'], maxWidenings: 1 }, limits: { resolutionRuns: 1 } });
  const orderId = await submit(d, 'Resolver change: write the result');
  const closed = await until(d, orderId, 'closure', inState('closed')).catch(async (error: Error) => {
    const s = await status(d, orderId);
    throw new Error(`${error.message} state ${s.state} ${JSON.stringify(s.pendingDecision)?.slice(0, 500)} ${JSON.stringify(eventKinds(d, orderId))} ${JSON.stringify(queryDb(d.sb, 'SELECT purpose, outcome, response FROM role_calls WHERE order_id = ?', orderId)).slice(0, 800)}`);
  });
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(asked(roleRuns(d, orderId)), ['resolve']);
  const order = (await status(d, orderId)).workOrder;
  // The limits are the owner's: those of the agreement in force. The capabilities are the adapter's. The check is the service's own shape.
  assert.deepEqual(order?.budget, { maxTokens: 40000, maxAttempts: 6 });
  assert.deepEqual(order?.requiredCapabilities, ['workspace.write']);
  assert.deepEqual(order?.deliverables.map((x) => x.path), ['result.txt', 'docs/notes.txt']);
  assert.deepEqual(order?.criteria.map((c) => c.check), [
    { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'alpha' },
    { kind: 'tool', tool: 'text_contains', path: 'docs/notes.txt', text: 'noted' },
  ]);
  assert.equal(order?.impactStudy, null);
  assert.deepEqual(personActs(d, orderId), []);
});

// --- The time limit ----------------------------------------------------------------------------------

test('the time limit of the executor covers a role call: a run that outlasts it is stopped, the call fails, and a person decides', async () => {
  const slow = { ...worker(PLAIN, 'Slow role'), negotiate: [{ ...AGREE, delayMs: 60_000 }] };
  const d = await drill({ auth: SUBSCRIPTION, scenarios: [slow] }, rules(), [...SETTINGS, '--call-timeout', '3']);
  const orderId = await submit(d, 'Slow role: write the result');
  await until(d, orderId, 'the draft for a person', pendingKind('approve_revision'));
  const [call] = queryDb<{ outcome: string | null; response: string | null; process: string | null; process_ended_at: string | null }>(d.sb, 'SELECT outcome, response, process, process_ended_at FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
  assert.equal(call?.outcome, 'error');
  assert.match(call?.response ?? '', /Claude Code did not finish within 3 second\(s\) and was stopped\./);
  assert.ok(call?.process !== null && call?.process_ended_at !== null, 'the process was started, and is recorded as ended');
});
