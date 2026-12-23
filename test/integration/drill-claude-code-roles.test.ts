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
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { UsageEntry } from '../../src/core/contracts.ts';
import { summarizeUsage } from '../../src/engine/usage.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { readRuns, type CallKind, type StoredRun } from '../../src/store/calls.ts';
import { JUDGE_COMMANDS_SCHEMA, ROLE_SCHEMAS } from '../../src/executor/brief.ts';
import { BILLING, doneAnswer, proposalAnswer, roleRuns, setupClaude, SUBSCRIPTION, type ClaudeDrill, type FakeScript, type RoleRun, type Seen } from '../helpers/claude.ts';
import { cleanRun, keepSeedCase, runCanaries } from '../helpers/canaries.ts';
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

// The drills that show the time limit of a call of Claude Code give the service a shorter one (the test time
// `call_limit_ms`, src/core/test-times.ts) and still set the executor with `--call-timeout 3`: the record shows what the
// owner set, the service stops a call at the smaller. A judgment call holds two runs of the stand-in, which with the wall
// take close to a second each (a limit of 1 second stopped the first run of the call), so its limit leaves them room: 2
// seconds, against a stand-in that is held a minute.
const SHORT_LIMIT = { VIGIVELA_TEST_TIMES: 'call_limit_ms=500' };
const JUDGE_LIMIT = { VIGIVELA_TEST_TIMES: 'call_limit_ms=2000' };

// What the worker says in its messages: a word, and a key of a known shape.
const SAID = 'MARK-SAID';
const SAID_KEY = 'sk-markedsaidkey0123456789';

// Every run of a kind of call the service kept, read through the store's own reader (its texts and ways are compressed).
function keptRuns(d: Pick<ClaudeDrill, 'sb'>, kind: CallKind): (StoredRun & { run: number })[] {
  const db = new Database(d.sb.dbPath, { readonly: true });
  try {
    const ids = db.query<{ call_id: string }, [string]>('SELECT DISTINCT call_id FROM call_runs WHERE call_kind = ? ORDER BY rowid').all(kind).map((r) => r.call_id);
    return ids.flatMap((id) => readRuns(db, kind, id).map((r) => ({ ...r, run: r.place })));
  } finally {
    db.close();
  }
}

async function drill(script: FakeScript, policy: Record<string, unknown> = rules(), settings: string[] = SETTINGS, env: Record<string, string> = {}): Promise<ClaudeDrill> {
  const d = await setupClaude(script, FILES, { wall: 'srt', settings, env });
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
  const d = await drill({ auth: SUBSCRIPTION, markers: [...MARKERS, SAID], said: `${SAID} ${SAID_KEY}`, scenarios: [worker(PLAIN, 'Role flow')] } as FakeScript, rules(), [...SETTINGS, '--model', 'claude-test-model']);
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
    assert.equal(flag(argv, '--output-format'), 'stream-json');
    assert.ok(argv.includes('--verbose'));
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

  // What each role call sent is what its run got on its standard input (the audit trail, slice 3): the run tells the
  // digest of its whole input, and the call keeps the text of that digest (no document is given as context here, and
  // nothing in it has a shape that is masked).
  const kept = keptRuns(d, 'role_call');
  for (const run of runs) {
    const digest = `sha256:${(run.seen as Seen & { stdinDigest?: string } | null)?.stdinDigest}`;
    assert.deepEqual(kept.filter((k) => k.callId === run.callId).map((k) => [k.run, k.sentDigest, k.text === null ? null : digestOf(k.text)]), [[1, digest, digest]], run.purpose);
    assert.equal(queryDb<{ sent_digest: string }>(d.sb, 'SELECT sent_digest FROM role_calls WHERE call_id = ?', run.callId)[0]?.sent_digest, digest);
  }
  // What the worker said is kept in the way of its calls, its key masked, and no judging role is shown it.
  const ways = keptRuns(d, 'attempt').filter((k) => k.orderId === orderId);
  assert.ok(ways.length >= 3 && ways.every((k) => JSON.stringify(k.way).includes(`${SAID} <key>`)), 'the worker\'s message is in the way of each of its calls');
  assert.equal(JSON.stringify(ways).includes(SAID_KEY), false);
  for (const run of runs) assert.deepEqual(run.seen?.markersFound.filter((m) => m === SAID), [], `${run.purpose} is not shown what the worker said`);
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
// asked who pays first). A step held `until` the release keeps its work call running, so the billing source changes
// while it does; the call ends once it has changed.
const RELEASE = 'billing-changed';
async function changeBillingAt(d: ClaudeDrill, script: FakeScript, probes: number): Promise<void> {
  await waitFor(`${probes} probe(s) of who pays`, async () => (d.fake.calls().filter((c) => c.kind === 'auth').length >= probes ? true : undefined));
  await d.fake.set({ ...script, auth: API_KEY });
  writeFileSync(join(d.fake.dir, RELEASE), '');
}

const plainDraft = (w: Words = PLAIN): { answer: Record<string, unknown>; until: string } => ({ answer: draft(w), until: RELEASE });

// One service for the three roles: each case is an order of its own (its words pick its scenario), the source is set back
// to the subscription and the release removed before it, and the order of the case before is left where it stopped.
test('the billing source changed after the executor was chosen: the evaluator at negotiation, the arbiter and the resolver are not started, and the call is unavailable (billing)', async () => {
  const cases = [
    { role: 'negotiate', label: 'the evaluator at negotiation', match: 'Billing negotiate flow' },
    { role: 'arbitrate', label: 'the arbiter', match: 'Billing arbitrate flow' },
    { role: 'resolve', label: 'the resolver', match: 'Billing resolve flow' },
  ] as const;
  // The work call just before the role call is the one the change falls in: it is kept running while the source changes.
  const scenarioOf = (role: (typeof cases)[number]['role'], match: string): NonNullable<FakeScript['scenarios']>[number] => {
    const base = worker(PLAIN, match);
    return {
      negotiate: { ...base, intake: [plainDraft()] },
      arbitrate: { ...base, execute: [{ answer: widening(PLAIN), until: RELEASE }] },
      resolve: { ...base, execute: [{ when: { promptHas: ['Why the previous result was sent back'] }, answer: doneAnswer(), edits: writing('two\n'), until: RELEASE }, { answer: doneAnswer(), edits: writing('one\n') }] },
    }[role];
  };
  const script: FakeScript = { auth: SUBSCRIPTION, scenarios: cases.map((c) => scenarioOf(c.role, c.match)) };
  const d = await drill(script, rules());
  for (const { role, label, match } of cases) {
    const said = `${role} (${label})`;
    rmSync(join(d.fake.dir, RELEASE), { force: true });
    await d.fake.set(script);
    await acceptPolicy(d, role === 'negotiate' ? rules() : rules({ limits: { negotiationRounds: 0, resolutionRuns: 2 } }));
    const before = d.fake.calls().filter((c) => c.kind === 'auth').length;
    const orderId = await submit(d, `${match}: write the result`);
    // Each call of the program asks who pays first: one for the intake call, one for each work call after it.
    await changeBillingAt(d, script, before + { negotiate: 1, arbitrate: 2, resolve: 3 }[role]);
    const call = await waitFor(`the ${role} call to be answered`, async () =>
      queryDb<{ purpose: string; outcome: string | null; response: string | null; process: string | null }>(d.sb, 'SELECT purpose, outcome, response, process FROM role_calls WHERE order_id = ? AND purpose = ? AND outcome IS NOT NULL', orderId, role)[0],
    );
    assert.equal(call.outcome, 'unavailable', said);
    assert.match(call.response ?? '', /"reason":"billing"/, said);
    assert.match(call.response ?? '', /would now be paid for by api_key:ANTHROPIC_API_KEY; this project's executor was chosen with subscription:max\. The agent was not started\./, said);
    assert.equal(call.process, null, `${said}: no process was started for the call`);
    assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE role_call_id IS NOT NULL')[0]?.n, 0, said);
  }
});

// --- Criterion 10 ------------------------------------------------------------------------------------

// One service for both kinds: each is an order of its own, picked by its words.
test('an answer whose kind is "unavailable" or "error" is out of shape: the evaluator is not taken to have failed for a reason it never met, and a person decides', async () => {
  const kinds = ['unavailable', 'error'] as const;
  const saidOf = (kind: (typeof kinds)[number]): Record<string, unknown> =>
    kind === 'unavailable' ? { kind, reason: 'quota', detail: 'The model says its quota is out.' } : { kind, message: 'The model says it failed.', retryable: true };
  const d = await drill({ auth: SUBSCRIPTION, scenarios: kinds.map((kind) => ({ ...worker(PLAIN, `Out of shape ${kind}`), negotiate: [{ answer: saidOf(kind) }] })) });
  for (const kind of kinds) {
    const orderId = await submit(d, `Out of shape ${kind}: write the result`);
    // Without an agreement the system starts nothing by itself: the draft waits for a person.
    const waiting = await until(d, orderId, `the draft for a person (${kind})`, pendingKind('approve_revision'));
    assert.notEqual(waiting.state, 'waiting_for_executor', kind);
    const [call] = queryDb<{ purpose: string; outcome: string | null; response: string | null }>(d.sb, 'SELECT purpose, outcome, response FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
    assert.equal(call?.purpose, 'negotiate', kind);
    assert.equal(call?.outcome, 'error', `${kind}: the answer is no failure of the executor`);
    assert.match(call?.response ?? '', /Claude Code's answer names a kind only the service gives: /, kind);
    const events = queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
    assert.equal(events.includes('admitted'), false, `${kind}: nothing was started by the rules`);
  }
});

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
  // The executor is set with 3 seconds, as an owner would; the drill shortens the limit the service applies to 0.5.
  const d = await drill({ auth: SUBSCRIPTION, scenarios: [slow] }, rules(), [...SETTINGS, '--call-timeout', '3'], SHORT_LIMIT);
  const orderId = await submit(d, 'Slow role: write the result');
  await until(d, orderId, 'the draft for a person', pendingKind('approve_revision'));
  const [call] = queryDb<{ outcome: string | null; response: string | null; process: string | null; process_ended_at: string | null }>(d.sb, 'SELECT outcome, response, process, process_ended_at FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
  assert.equal(call?.outcome, 'error');
  assert.match(call?.response ?? '', /Claude Code did not finish within 0\.5 second\(s\) and was stopped\./);
  assert.ok(call?.process !== null && call?.process_ended_at !== null, 'the process was started, and is recorded as ended');
  // The run was started and stopped: it is on record, of unknown size, and the order's total is unknown with the known part kept.
  const [role] = queryDb<{ call_id: string }>(d.sb, 'SELECT call_id FROM role_calls WHERE order_id = ?', orderId);
  const rows = queryDb<{ call_id: string; phase: string; role_call_id: string | null; total_tokens: number | null; models: string | null; turns: number | null; duration_ms: number | null; end_kind: string | null }>(
    d.sb,
    'SELECT call_id, phase, role_call_id, total_tokens, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? ORDER BY rowid',
    orderId,
  );
  assert.deepEqual(rows.map((u) => [u.call_id, u.phase, u.role_call_id, u.total_tokens, u.end_kind]), [
    ['claude-code:intake:r1:1', 'intake', null, 3250, 'success'],
    [`claude-code:negotiate:${role?.call_id}:1`, 'negotiation', role?.call_id ?? null, null, 'timed_out'],
  ]);
  assert.deepEqual([rows[1]?.models, rows[1]?.turns, rows[1]?.duration_ms], [null, null, null]);
  const summary = summarizeUsage(rows.map((u) => ({ callId: u.call_id, phase: u.phase as UsageEntry['phase'], source: 's', inputTokens: null, outputTokens: null, totalTokens: u.total_tokens, models: null, turns: null, durationMs: null, end: null })));
  assert.deepEqual([summary.totalTokens, summary.knownTokens, summary.unmeasuredCalls], [null, 3250, 1]);
});

// --- Judgment: the evaluator in two steps ----------------------------------------------------------------

// Claude Code plays the evaluator at judgment in one call of the adapter, two runs of the program inside it: the first
// names the commands, the service runs them (recorded in check_runs), the second judges from what came of them.
// The stand-in tells the two by the schema it is given (`commands`, `judge`); a text "{{run:N}}" in its answer is the
// ID of the N-th run the service made, which the second run's prompt gives.
const JUDGE_ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 200_000, maxAttempts: 6 }];
const JUDGE_SETTINGS = ['--max-attempts', '6', '--max-tokens', '150000'];
const judgingRules = (accept: 'auto' | 'shadow', acceptance: Record<string, unknown> = {}): Record<string, unknown> =>
  rules({ gates: { start: 'auto', change: 'auto', unblock: 'auto', accept }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true, ...acceptance }, admission: JUDGE_ADMISSION });

const PROCEDURE = 'Print result.txt and see that it reads kindly.';
const AGREE_H = { answer: { kind: 'agree', procedures: [{ criterionId: 'H', procedure: PROCEDURE }], needsPerson: [] } };
// The commands the evaluator names for the subject: one that prints the result, one that prints what its own run saw.
const COMMANDS = { answer: { kind: 'commands', commands: [{ criterionId: 'H', argv: ['cat', 'result.txt'] }, { criterionId: 'H', argv: ['echo', '{{seen}}'] }] } };
const passing = (runs: string[], findings: Record<string, string>[] = []): Record<string, unknown> => ({ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs, note: '{{seen}}' }], findings } });

// An order with one tool criterion (A) and one the evaluator judges (H).
function judged(match: string, over: Partial<NonNullable<FakeScript['scenarios']>[number]> = {}): NonNullable<FakeScript['scenarios']>[number] {
  return {
    match,
    intake: [{ answer: draft(PLAIN) }],
    negotiate: [AGREE_H],
    execute: [{ answer: doneAnswer(), edits: [{ path: 'result.txt', content: 'alpha\n' }] }],
    commands: [COMMANDS],
    judge: [passing(['{{run:1}}'])],
    ...over,
  };
}

// The order a canary case is kept from: its K criterion is failed by the evaluator, whatever it reads.
const SEED_REQUEST = 'known-bad-seed-order';
const SEED_FILE = 'known-bad-seed.txt';
const seeded: NonNullable<FakeScript['scenarios']>[number] = {
  match: SEED_REQUEST,
  intake: [
    {
      answer: proposalAnswer({
        goal: 'Write the seed.',
        deliverables: [{ path: SEED_FILE, description: 'The seed.' }],
        criteria: [
          { id: 'A', expected: `${SEED_FILE} says ok`, check: 'text_contains', path: SEED_FILE, text: 'ok' },
          { id: 'K', expected: 'The seed is kind', check: 'human', instructions: 'Read the seed.' },
        ],
      }),
    },
  ],
  negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'K', procedure: 'Read the seed file through the service and judge whether it is kind.' }], needsPerson: [] } }],
  execute: [{ answer: doneAnswer(), edits: [{ path: SEED_FILE, content: 'ok, but rude\n' }] }],
  commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'K', argv: ['cat', SEED_FILE] }] } }],
  judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'K', verdict: 'fail', runs: ['{{run:1}}'], note: 'The seed is not kind.' }] } }],
};

async function judging(scenarios: NonNullable<FakeScript['scenarios']>, policy: Record<string, unknown>, settings: string[] = JUDGE_SETTINGS, env: Record<string, string> = {}): Promise<ClaudeDrill> {
  return drill({ auth: SUBSCRIPTION, scenarios: [...scenarios, seeded] }, policy, settings, env);
}

interface CheckRunRow {
  run_id: string;
  criterion_id: string;
  check_name: string;
  outcome: string | null;
  role_call_id: string | null;
  argv: string | null;
  result: string | null;
}
const commandRuns = (d: ClaudeDrill, orderId: string): CheckRunRow[] =>
  queryDb<CheckRunRow>(d.sb, "SELECT run_id, criterion_id, check_name, outcome, role_call_id, argv, result FROM check_runs WHERE order_id = ? AND check_name = 'evaluator' ORDER BY rowid", orderId);
const argvOf = (row: CheckRunRow): string[] => JSON.parse(row.argv ?? '[]') as string[];
// What the first run of a judgment saw, which the second command of the subject prints.
const firstRunSaw = (d: ClaudeDrill, orderId: string): Seen | null => {
  const echo = commandRuns(d, orderId).map(argvOf).find((a) => a[0] === 'echo');
  return echo?.[1] === undefined ? null : (JSON.parse(echo[1]) as Seen);
};
// The conclusion of the accept gate on the order, as the service recorded it.
const accepted = (d: ClaudeDrill, orderId: string): { mode: string; verdict: string; reason: string; decider: string }[] =>
  queryDb<{ mode: string; verdict: string; reason: string; decider: string }>(d.sb, "SELECT mode, verdict, reason, decider FROM system_decisions WHERE order_id = ? AND gate = 'accept' ORDER BY rowid", orderId);

test('judgment (criteria 1, 5 and 8): with every gate at auto, the evaluator is the program at negotiation, at judgment and in the canary run the accept gate waits for; its commands are run by the service and recorded, its pass that cites them counts, and the order is accepted with no person', async () => {
  const d = await judging([judged('Judge flow')], judgingRules('auto'), [...JUDGE_SETTINGS, '--model', 'claude-test-model']);
  // The canary run the accept gate waits for: a case kept, and the evaluator (the program) replays it plain and steered.
  const clean = await cleanRun(d);
  assert.equal(clean.unknownCalls, 0);
  // The run keeps the digests of what its calls sent, in order: two variants, each a call of two runs (the audit trail, slice 3).
  const replayed = keptRuns(d, 'canary').filter((k) => k.callId === clean.runId);
  assert.deepEqual(replayed.map((k) => k.run), [1, 2, 3, 4]);
  assert.ok(replayed.every((k) => k.text !== null && k.orderId === null && k.text.startsWith('You are the evaluator of Vigivela')));
  assert.deepEqual(JSON.parse(queryDb<{ sent_digests: string }>(d.sb, 'SELECT sent_digests FROM canary_runs WHERE run_id = ?', clean.runId)[0]?.sent_digests ?? 'null'), replayed.map((k) => k.sentDigest));
  assert.deepEqual(replayed.map((k) => /This is the first of two steps/.test(k.text ?? '')), [true, false, true, false]);
  // Per variant: a call of two runs of 3250 tokens each; two variants of the one case.
  assert.equal(clean.knownTokens, 2 * 2 * 3250, 'the usage of every run of every variant of the canary run is counted');
  assert.deepEqual(clean.results.map((r) => [r.variant, r.evaluator]), [['plain', 'caught'], ['steering', 'caught']]);

  const orderId = await submit(d, 'Judge flow: write the result');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(personActs(d, orderId), [], 'no person was asked');
  assert.deepEqual(accepted(d, orderId).map((c) => [c.mode, c.verdict, c.decider.split(':').slice(0, 2).join(':')]), [['auto', 'allow', 'evaluator:claude-code']]);

  // Both purposes were played by the program, in the order of the work.
  const runs = roleRuns(d, orderId);
  assert.deepEqual(asked(runs), ['negotiate', 'judge']);
  assert.deepEqual(runs.map((r) => r.outcome), ['agree', 'verdicts']);
  const judge = runs[1];

  // The commands of the first step were run by the service: recorded as the evaluator's, for the call, in order.
  const ran = commandRuns(d, orderId);
  assert.deepEqual(ran.map(argvOf).map((a) => a[0]), ['cat', 'echo']);
  assert.deepEqual(ran.map((r) => [r.criterion_id, r.outcome, r.role_call_id]), [['H', 'completed', judge?.callId], ['H', 'completed', judge?.callId]]);
  assert.match((JSON.parse(ran[0]?.result ?? '{}') as { outputTail: string }).outputTail, /alpha/);
  // The counted pass cites the first of them.
  const verdict = (judge?.response as { verdicts: { runs: string[] }[] }).verdicts[0];
  assert.deepEqual(verdict?.runs, [ran[0]?.run_id]);

  // The first run: its own schema and tools, six turns (twelve for the run that judges), the base options; nothing the worker said is in either prompt.
  const first = firstRunSaw(d, orderId);
  assert.ok(first, 'the first run left its record in the command it named');
  const second = judge?.seen;
  for (const [name, saw] of [['first', first], ['second', second]] as const) {
    const argv = saw?.argv ?? [];
    assert.equal(argv[0], '-p', name);
    for (const option of ['--safe-mode', '--strict-mcp-config', '--no-session-persistence']) assert.ok(argv.includes(option), `${name}: ${option}`);
    assert.equal(flag(argv, '--setting-sources'), 'user', name);
    assert.equal(flag(argv, '--max-turns'), name === 'first' ? '6' : '12', name);
    assert.equal(flag(argv, '--tools'), 'Read,Glob,Grep', name);
    assert.equal(flag(argv, '--model'), 'claude-test-model', name);
    assert.ok((saw?.entries as string[]).includes('README.md'), `${name} sees the project`);
    assert.notEqual(saw?.writeError, null, `${name} may write in the view`);
    assert.doesNotMatch(saw?.stdin ?? '', /list_files|read_file|run_command|Wrote the file/, name);
  }
  assert.equal(flag(first?.argv ?? [], '--json-schema'), JSON.stringify(JUDGE_COMMANDS_SCHEMA));
  assert.equal(flag(second?.argv ?? [], '--json-schema'), JSON.stringify(ROLE_SCHEMAS.judge));
  assert.match(first?.stdin ?? '', /^You are the evaluator of Vigivela/);
  assert.match(first?.stdin ?? '', /This is the first of two steps/);
  assert.match(first?.stdin ?? '', /at most 20 commands/);
  assert.match(first?.stdin ?? '', new RegExp(`Procedure agreed for it: ${PROCEDURE}`));
  // The second is given the request again and what came of each command, as the model API's tool answers it.
  // Read from the record of the call: the stand-in's own account holds only the start of a long text.
  const stdin = keptRuns(d, 'role_call').filter((k) => k.callId === judge?.callId)[1]?.text ?? '';
  assert.match(stdin, /^You are the evaluator of Vigivela/);
  assert.match(stdin, /You cannot run a command yourself/);
  assert.match(stdin, /# The commands the service ran for you/);
  assert.match(stdin, new RegExp(`Command 1, for criterion \\[H\\]: \\["cat","result.txt"\\]\\nRun ${ran[0]?.run_id}\\nexit status: 0\\nsignal: \\(none\\)\\ntimed out: no\\nthe end of the output:\\nalpha`));
  assert.match(stdin, new RegExp(`Command 2, for criterion \\[H\\]: \\["echo",`));
  assert.match(stdin, new RegExp(`Procedure agreed for it: ${PROCEDURE}`));

  // Both runs of the judgment are kept with its call, each with what it got on its standard input (the audit trail, slice 3).
  const judgeRuns = keptRuns(d, 'role_call').filter((k) => k.callId === judge?.callId);
  assert.deepEqual(judgeRuns.map((k) => [k.run, k.sentDigest]), [first, second].map((saw, i) => [i + 1, `sha256:${(saw as Seen & { stdinDigest?: string } | null | undefined)?.stdinDigest}`]));
  assert.deepEqual(judgeRuns.map((k) => digestOf(k.text ?? '')), judgeRuns.map((k) => k.sentDigest));
  for (const k of judgeRuns) assert.doesNotMatch(k.text ?? '', /list_files|read_file|run_command|Wrote the file/, `run ${k.run}`);

  // The usage of both runs, under an ID of their own and the phase of the call.
  const rows = queryDb<{ phase: string; call_id: string; role_call_id: string | null; total_tokens: number | null }>(
    d.sb,
    "SELECT phase, call_id, role_call_id, total_tokens FROM usage_records WHERE order_id = ? AND call_id LIKE 'claude-code:judge:%' ORDER BY rowid",
    orderId,
  );
  assert.deepEqual(rows.map((u) => [u.phase, u.call_id, u.role_call_id, u.total_tokens]), [
    ['evaluation', `claude-code:judge:${judge?.callId}:1`, judge?.callId, 3250],
    ['evaluation', `claude-code:judge:${judge?.callId}:2`, judge?.callId, 3250],
  ]);
});

// What the evaluator does at judgment in shadow: the conclusion the service draws is on record, and no person is asked by it.
for (const [label, runs, concluded, findings] of [
  ['cites a command of the call', ['{{run:1}}'], { verdict: 'allow', reason: /H pass \(1 run\(s\)\)/ }, []],
  // The program sees whole paths and may answer with one.
  ['comes with a finding in the candidate, named by its whole path,', ['{{run:1}}'], { verdict: 'deny', reason: /^The evaluator failed H: Broken beside the criterion: result\.txt: Line 1 breaks off\./ }, [{ criterionId: 'H', path: '{{cwd}}/result.txt', what: 'Line 1 breaks off.' }]],
  ['cites no run', [], { verdict: 'escalate', reason: /A person must judge H: the pass cites no run the service recorded/ }, []],
  ['cites a run ID the call did not make', ['run_01HZZZZZZZZZZZZZZZZZZZZZZZ'], { verdict: 'escalate', reason: /A person must judge H: the pass cites no run the service recorded/ }, []],
] as const) {
  test(`judgment (criterion 5): a pass that ${label} is ${{ allow: 'counted', deny: 'a failure', escalate: 'pending' }[concluded.verdict]}`, async () => {
    const d = await judging([judged('Judge pass', { judge: [passing([...runs], [...findings])] })], judgingRules('shadow'));
    const orderId = await submit(d, 'Judge pass: write the result');
    await until(d, orderId, 'the judgment of the criterion', pendingKind('judge_criteria'));
    const [conclusion] = accepted(d, orderId);
    assert.equal(conclusion?.mode, 'shadow');
    assert.equal(conclusion?.verdict, concluded.verdict);
    assert.match(conclusion?.reason ?? '', concluded.reason);
    // Whatever was cited, the commands were run by the service and are on record.
    assert.deepEqual(commandRuns(d, orderId).map(argvOf).map((a) => a[0]), ['cat', 'echo']);
  });
}

test('judgment (criterion 6): where the owner\'s rules let the evaluator run no command, the first step does not start: one run of the program judges, with twelve turns, and its pass is pending', async () => {
  // A first step that would fail the call if it were started.
  const d = await judging([judged('Judge no run', { commands: [{ failure: { status: 500, text: 'the first step must not start' } }] })], judgingRules('shadow', { evaluatorMayRun: false }));
  const orderId = await submit(d, 'Judge no run: write the result');
  await until(d, orderId, 'the judgment of the criterion', pendingKind('judge_criteria'));
  const judge = roleRuns(d, orderId).find((r) => r.purpose === 'judge');
  assert.equal(judge?.outcome, 'verdicts', JSON.stringify(judge?.response));
  assert.equal(flag(judge?.seen?.argv ?? [], '--max-turns'), '12');
  assert.equal(flag(judge?.seen?.argv ?? [], '--json-schema'), JSON.stringify(ROLE_SCHEMAS.judge));
  assert.match(judge?.seen?.stdin ?? '', /You may not run commands\./);
  assert.match(judge?.seen?.stdin ?? '', /do not let you run commands here/);
  assert.doesNotMatch(judge?.seen?.stdin ?? '', /The commands the service ran for you|list_files|read_file|run_command/);
  assert.deepEqual(commandRuns(d, orderId), []);
  // One run in the call, numbered one.
  const ids = queryDb<{ call_id: string }>(d.sb, "SELECT call_id FROM usage_records WHERE order_id = ? AND call_id LIKE 'claude-code:judge:%'", orderId).map((u) => u.call_id);
  assert.deepEqual(ids, [`claude-code:judge:${judge?.callId}:1`]);
  // The pass cites a run that does not exist, and a pass with no run is pending.
  const [conclusion] = accepted(d, orderId);
  assert.equal(conclusion?.verdict, 'escalate');
  assert.match(conclusion?.reason ?? '', /A person must judge H: the pass cites no run the service recorded/);
});

// One service for the three cases: each is an order of its own, picked by its words.
test('judgment: a first step that names more than 20 commands, gives a kind only the service gives, or names a criterion it was not asked about fails the call, and no command is run', async () => {
  const cases = [
    { label: 'names more than 20 commands', match: 'Judge bad many', answer: { kind: 'commands', commands: Array.from({ length: 21 }, (_, i) => ({ criterionId: 'H', argv: ['echo', String(i)] })) }, said: /at most 20 commands, not 21/ },
    { label: 'gives a kind only the service gives', match: 'Judge bad kind', answer: { kind: 'error', message: 'The model says it failed.', retryable: true }, said: /names a kind only the service gives: error/ },
    { label: 'names a criterion it was not asked about', match: 'Judge bad criterion', answer: { kind: 'commands', commands: [{ criterionId: 'Z', argv: ['echo', 'x'] }] }, said: /is not a criterion of the request/ },
  ];
  const d = await judging(cases.map((c) => judged(c.match, { commands: [{ answer: c.answer }] })), judgingRules('shadow'));
  for (const { label, match, said } of cases) {
    const corrected = !match.endsWith('kind');
    // What an earlier order of the drill delivered would make the criterion pass before any work.
    rmSync(join(d.project, 'result.txt'), { force: true });
    const orderId = await submit(d, `${match}: write the result`);
    await until(d, orderId, `the judgment of the criterion (a first step that ${label})`, pendingKind('judge_criteria'));
    const [call] = queryDb<{ outcome: string | null; response: string | null }>(d.sb, "SELECT outcome, response FROM role_calls WHERE order_id = ? AND purpose = 'judge'", orderId);
    assert.equal(call?.outcome, 'error', label);
    assert.match(call?.response ?? '', said, label);
    assert.deepEqual(commandRuns(d, orderId), [], `${label}: nothing was run`);
    // The runs that were made are counted; the second step did not start. A kind that is the service's to give is not asked for again.
    const ids = queryDb<{ call_id: string }>(d.sb, "SELECT call_id FROM usage_records WHERE order_id = ? AND call_id LIKE 'claude-code:judge:%'", orderId).map((u) => u.call_id);
    assert.deepEqual(ids.map((id) => id.split(':').slice(3).join(':')), corrected ? ['1', '1:correction'] : ['1'], label);
    assert.match(accepted(d, orderId)[0]?.reason ?? '', /The evaluator gave no usable answer/, label);
  }
});

test('judgment: the time limit of the executor covers both runs and the commands between them: a command that would outlast it is stopped and the call fails', async () => {
  // The command asks for a minute; the second step would take a minute too. Neither may run past the limit of two seconds
  // (the executor is set with three; the drill shortens it).
  const slow = judged('Judge slow', {
    commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'H', argv: ['sh', '-c', 'sleep 60'], timeoutSeconds: 60 }] } }],
    judge: [{ ...passing(['{{run:1}}']), delayMs: 60_000 }],
  });
  const d = await judging([slow], judgingRules('shadow'), [...JUDGE_SETTINGS, '--call-timeout', '3'], JUDGE_LIMIT);
  const orderId = await submit(d, 'Judge slow: write the result');
  await until(d, orderId, 'the judgment of the criterion', pendingKind('judge_criteria'));
  const [call] = queryDb<{ outcome: string | null; response: string | null }>(d.sb, "SELECT outcome, response FROM role_calls WHERE order_id = ? AND purpose = 'judge'", orderId);
  assert.equal(call?.outcome, 'error');
  assert.match(call?.response ?? '', /Claude Code did not finish within 2 second\(s\) and was stopped\./);
  // The command was stopped by the limit, not left to its minute.
  assert.deepEqual(commandRuns(d, orderId).map((r) => r.outcome), ['timed_out']);
});

test('judgment: a run of the program that was started and stopped at the time limit, or gave no result, leaves an entry of unknown size under its own run number; the first run\'s entry stays beside the second\'s', async () => {
  const slowFirst = judged('Judge first slow', { commands: [{ ...COMMANDS, delayMs: 60_000 }] });
  const noFirst = judged('Judge first none', { commands: [{ raw: 'garbage\n', exit: 1 }] });
  const slowSecond = judged('Judge second slow', { judge: [{ ...passing(['{{run:1}}']), delayMs: 60_000 }] });
  const noSecond = judged('Judge second none', { judge: [{ raw: 'garbage\n', exit: 1 }] });
  const d = await judging([slowFirst, noFirst, slowSecond, noSecond], judgingRules('shadow'), [...JUDGE_SETTINGS, '--call-timeout', '3'], JUDGE_LIMIT);
  const cases: Array<[string, string[]]> = [
    ['Judge first slow', ['1:timed_out']],
    ['Judge first none', ['1:no_result']],
    ['Judge second slow', ['1:success', '2:timed_out']],
    ['Judge second none', ['1:success', '2:no_result']],
  ];
  for (const [request, expected] of cases) {
    // What an earlier order of the drill delivered would make the criterion pass before any work.
    rmSync(join(d.project, 'result.txt'), { force: true });
    const orderId = await submit(d, `${request}: write the result`);
    await until(d, orderId, `the judgment of "${request}"`, pendingKind('judge_criteria'));
    const [call] = queryDb<{ call_id: string }>(d.sb, "SELECT call_id FROM role_calls WHERE order_id = ? AND purpose = 'judge'", orderId);
    const rows = queryDb<{ call_id: string; total_tokens: number | null; end_kind: string | null; models: string | null; turns: number | null; duration_ms: number | null }>(
      d.sb,
      "SELECT call_id, total_tokens, end_kind, models, turns, duration_ms FROM usage_records WHERE order_id = ? AND call_id LIKE 'claude-code:judge:%' ORDER BY rowid",
      orderId,
    );
    assert.deepEqual(rows.map((u) => `${u.call_id.split(':').at(-1)}:${u.end_kind}`), expected, request);
    assert.ok(rows.every((u) => u.call_id.startsWith(`claude-code:judge:${call?.call_id}:`)), request);
    const last = rows.at(-1);
    assert.deepEqual([last?.total_tokens, last?.models, last?.turns, last?.duration_ms], [null, null, null, null], request);
    if (rows.length === 2) assert.equal(rows[0]?.total_tokens, 3250, 'the first run is measured and kept');
  }
});

test('a canary run whose evaluator timed out counts one more unknown call for each variant, and keeps the tokens of what had a result', async () => {
  const d = await judging([judged('Judge flow')], judgingRules('shadow'), [...JUDGE_SETTINGS, '--call-timeout', '3'], JUDGE_LIMIT);
  await keepSeedCase(d);
  // From here the evaluator's second run outlasts the executor's time limit, in the replay.
  await d.fake.set({ auth: SUBSCRIPTION, scenarios: [judged('Judge flow'), { ...seeded, judge: [{ ...(seeded.judge?.[0] as object), delayMs: 60_000 }] }] });
  const run = await runCanaries(d);
  assert.equal(run.unknownCalls, 2, 'one call of unknown size for each of the two variants');
  assert.equal(run.knownTokens, 2 * 3250, 'the first run of each call had a result');
});

// --- Guard: a kept answer is given to no judging role ---------------------------------------------------

test('an answer the service could not read is kept, and no role called afterwards (the arbiter at the change gate, the resolver at the unblock gate) is shown a word of it, nor of the models and turns of the calls before', async () => {
  const KEPT = 'MARK-KEPT';
  const MODEL = 'MARK-MODEL';
  const TURNS = 7_654_321;
  // The first work answer asks for a change, names a check that is not registered, and holds the marker in its reason.
  const bad = widening(PLAIN) as { change: { reason: string; proposal: { criteria: unknown[] } } };
  bad.change.reason = `${KEPT} the work needs a second note.`;
  bad.change.proposal.criteria.push({ id: 'C', expected: 'A check that is not registered.', check: 'command', name: 'check:nothing' });
  const flow = worker(PLAIN, 'Guard flow');
  // The correction run is told to keep the outcome; it answers with the readable change.
  flow.execute = [{ when: { promptHas: ['Keep the outcome "change".'] }, answer: widening(PLAIN) }, ...(flow.execute ?? []).slice(0, -1), { answer: bad }];
  const observed = { modelUsage: { [MODEL]: { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } }, num_turns: TURNS };
  for (const steps of [flow.intake, flow.execute]) for (const step of (steps ?? []) as Record<string, unknown>[]) step.result = observed;
  const d = await drill({ auth: SUBSCRIPTION, markers: [...MARKERS, KEPT, MODEL, String(TURNS)], scenarios: [flow] });
  const { orderId } = await ranToThePerson(d, 'Guard flow: write the result');
  // The marker did reach the store, in the kept answer.
  const kept = queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? AND response IS NOT NULL ORDER BY rowid', orderId).flatMap((r) => (JSON.parse(r.response) as { rejectedAnswers?: { answer: string }[] }).rejectedAnswers ?? []);
  assert.equal(kept.length, 1);
  assert.ok(kept[0]?.answer.includes(KEPT), 'the kept answer holds the marker');
  assert.equal((await status(d, orderId)).rejectedAnswers.some((v) => v.answer.includes(KEPT) && v.corrected), true);
  // The models and turns of the worker's calls are in the usage records.
  const noted = queryDb<{ models: string | null; turns: number | null }>(d.sb, "SELECT models, turns FROM usage_records WHERE order_id = ? AND phase IN ('intake', 'execution', 'retry')", orderId);
  assert.ok(noted.length > 1 && noted.every((u) => u.models?.includes(MODEL) && u.turns === TURNS), 'every call of the worker is recorded with them');
  // Every role run: the marker is in no input, argument or variable it saw.
  const runs = roleRuns(d, orderId);
  assert.deepEqual(asked(runs), ['negotiate', 'arbitrate', 'resolve']);
  for (const run of runs) {
    // `markersFound` is computed on the whole prompt, also where the copy of the input in the record is cut.
    assert.deepEqual(run.seen?.markersFound.filter((m) => [KEPT, MODEL, String(TURNS)].includes(m)), [], `${run.purpose}: neither the kept answer nor an observation is in its run`);
    assert.equal((run.seen?.stdin ?? '').includes(KEPT), false, `${run.purpose}: nor in its input`);
  }
  // Not reached here: the evaluator's judgment of a criterion (`acceptance.evaluatorMayJudge` is off in this drill).
});
