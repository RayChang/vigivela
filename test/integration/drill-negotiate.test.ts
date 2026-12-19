// Drill "The contract before work" (autonomous delivery stage 5, slice 4).
// Before the `start` gate decides a complete draft, an evaluator reviews it
// (`negotiate`). It agrees, writing how it will judge each criterion only a
// judgment can settle (a procedure) and which ones a person must judge, or it
// objects, and the worker revises inside `limits.negotiationRounds`. Without
// an agreement the system starts nothing by itself. The scripted executor
// plays the worker and the evaluator: no model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WorkOrder } from '../../src/core/contracts.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, policy, proposal, report, script, setup as baseSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const human = (id: string, instructions: string, needsPerson?: true): Record<string, unknown> => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions, ...(needsPerson ? { needsPerson } : {}) } });
const write = (path: string, content = 'x\n'): { path: string; content: string } => ({ path, content });
const result: Record<string, unknown> = { respond: 'artifacts', files: [write('result.txt', 'alpha\n')] };
const budget = { maxTokens: 5000, maxAttempts: 2 };
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });
const draftWith = (criteria: unknown[]): Record<string, unknown> => proposal({ criteria, budget });

const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 10_000, maxAttempts: 6 }];
const rules = (rounds: number, start?: 'shadow' | 'auto'): Record<string, unknown> => ({ ...(start ? { gates: { start } } : {}), ...(start ? { admission: ADMISSION } : {}), limits: { negotiationRounds: rounds } });

async function setup(executorScript: Record<string, unknown>, policyRules: Record<string, unknown> | null, env: Record<string, string> = {}): Promise<Drill> {
  const d = await baseSetup(executorScript, {}, 'project', env);
  if (policyRules) await acceptPolicy(d, policyRules);
  return d;
}

// A script whose executor keeps every request it is given, and where to read them.
async function recording(scenarios: unknown[], more: Record<string, unknown> = {}): Promise<{ executorScript: Record<string, unknown>; requests: () => { purpose: string; request: Record<string, unknown> }[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return {
    executorScript: { ...script(scenarios), record: file, ...more },
    requests: () =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as { purpose: string; request: Record<string, unknown> })
        : [],
  };
}

interface Event {
  kind: string;
  actor: string;
  reason: string | null;
  payload: Record<string, unknown> | null;
}
// The instructions of the human check at `index` in the draft a request carries.
const instructionsAt = (request: Record<string, unknown>, key: 'draft' | 'workOrder', index: number): unknown => (request[key] as { criteria: { check: { instructions?: unknown } }[] }).criteria[index]?.check.instructions;
const events = (d: Drill, orderId: string): Event[] =>
  queryDb<{ kind: string; actor: string; reason: string | null; payload: string | null }>(d.sb, 'SELECT kind, actor, reason, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => ({ ...e, payload: e.payload ? JSON.parse(e.payload) : null }));
const kindsOf = (d: Drill, orderId: string): string[] => events(d, orderId).map((e) => e.kind);
interface Call {
  call_id: string;
  purpose: string;
  number: number;
  revision: number;
  subject: string | null;
  executor: string;
  outcome: string | null;
  applied_at: string | null;
  input_digest: string;
}
const roleCalls = (d: Drill, orderId: string): Call[] => queryDb<Call>(d.sb, 'SELECT call_id, purpose, number, revision, subject, executor, outcome, applied_at, input_digest FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
interface Concluded {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  call_id: string | null;
  input_digest: string | null;
}
const concluded = (d: Drill, orderId: string): Concluded[] => queryDb<Concluded>(d.sb, 'SELECT gate, mode, decider, verdict, reason, call_id, input_digest FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId);
// The criteria of a revision as the agreement holds them.
const criteriaOf = (d: Drill, orderId: string, revision = 1): { id: string; check: Record<string, unknown> }[] => {
  const [row] = queryDb<{ work_order: string }>(d.sb, 'SELECT work_order FROM order_revisions WHERE order_id = ? AND revision = ?', orderId, revision);
  return (JSON.parse(row?.work_order ?? '{}') as WorkOrder).criteria as never;
};
const checkOf = (d: Drill, orderId: string, id: string): Record<string, unknown> | undefined => criteriaOf(d, orderId).find((c) => c.id === id)?.check;

const FIRST = 'Name the file the reviewer must read.';
const H1 = 'Read result.txt and judge whether it is polite.';

// --- 1. Objection, revision, agreement, admission by rule ------------------------------

test('the evaluator objects to the criteria, the worker revises, the evaluator agrees with a procedure, and the rule starts the order with no person', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'negotiate me',
      intake: [
        { respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) },
        { when: { objectionContains: 'Name the file' }, then: { respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at result.txt.')]) }, else: { respond: 'error', message: 'no objection reached the worker', retryable: false } },
      ],
      negotiate: [
        { respond: 'object', objections: [{ field: 'criteria', mustSay: FIRST }], usage: [tokens('neg-1', 10)] },
        { respond: 'agree', procedures: [{ criterionId: 'H', procedure: H1 }], usage: [tokens('neg-2', 20)] },
      ],
      execute: [result],
    },
  ]);
  const d = await setup(executorScript, rules(2, 'auto'));
  const orderId = await submit(d, 'negotiate me');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  // No person decided anything: the rule started the order.
  assert.deepEqual(kindsOf(d, orderId).slice(0, 5), ['intake_started', 'negotiation_requested', 'objections_raised', 'negotiation_requested', 'admitted']);
  assert.equal(kindsOf(d, orderId).includes('approval'), false);

  const [requested1, objected, requested2, admitted] = events(d, orderId).slice(1, 5);
  assert.equal(requested1?.reason, 'The evaluator is asked to review the draft (round 1 of 2).');
  assert.equal(requested1?.actor, 'service');
  assert.equal(objected?.reason, `The evaluator objects (round 1 of 2): criteria: ${FIRST}`);
  assert.equal(objected?.actor, 'evaluator:scripted:default');
  assert.deepEqual(objected?.payload?.objections, [{ field: 'criteria', mustSay: FIRST }]);
  assert.equal(requested2?.reason, 'The evaluator is asked to review the draft (round 2 of 2).');

  // The role calls: two rounds of this revision, both applied.
  const calls = roleCalls(d, orderId);
  assert.deepEqual(
    calls.map((c) => [c.purpose, c.number, c.revision, c.subject, c.executor, c.outcome, c.applied_at !== null]),
    [
      ['negotiate', 1, 1, '1', 'scripted', 'object', true],
      ['negotiate', 2, 1, '1', 'scripted', 'agree', true],
    ],
  );
  assert.equal(objected?.payload?.callId, calls[0]?.call_id);

  // What the evaluator was given, and what the worker was told.
  const negotiated = requests().filter((x) => x.purpose === 'negotiate');
  assert.deepEqual(
    negotiated.map((x) => [x.request.call, x.request.round, x.request.rounds, x.request.originalRequest]),
    [
      [1, 1, 2, 'negotiate me'],
      [2, 2, 2, 'negotiate me'],
    ],
  );
  assert.equal(instructionsAt(negotiated[0]?.request ?? {}, 'draft', 1), 'Look at it.');
  assert.equal(instructionsAt(negotiated[1]?.request ?? {}, 'draft', 1), 'Look at result.txt.', 'the second round reviews the revised draft');
  assert.ok((negotiated[0]?.request['draft'] as Record<string, unknown> | undefined)?.['baseline'], 'the draft comes with its baseline');
  const intakes = requests().filter((x) => x.purpose === 'intake');
  assert.deepEqual(
    intakes.map((x) => x.request.objections),
    [[], [{ field: 'criteria', mustSay: FIRST }]],
  );
  assert.equal(instructionsAt(intakes[1]?.request ?? {}, 'workOrder', 1), 'Look at it.', 'the request holds the draft objected to');

  // The event and the conclusion name the agreement.
  const agreed = ' The evaluator agreed to the contract (round 2 of 2).';
  assert.ok(admitted?.reason?.endsWith(agreed), admitted?.reason ?? '');
  assert.deepEqual(admitted?.payload?.agreement, { callId: calls[1]?.call_id, evaluator: 'evaluator:scripted:default', round: 2 });
  const [conclusion] = concluded(d, orderId);
  assert.deepEqual({ ...conclusion, reason: null }, { gate: 'start', mode: 'auto', decider: 'rule', verdict: 'allow', reason: null, call_id: calls[1]?.call_id, input_digest: calls[1]?.input_digest });
  assert.ok(conclusion?.reason.endsWith(agreed), conclusion?.reason);
  assert.equal(concluded(d, orderId).length, 1);
  assert.match(calls[1]?.input_digest ?? '', /^sha256:[0-9a-f]{64}$/);

  // The agreement in force holds the procedure.
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at result.txt.', procedure: H1 });

  await decideOk(d, 'cancel', orderId, waiting.stateVersion, 'Enough.');
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.usage.byPhase.negotiation, { calls: 2, measuredCalls: 2, knownTokens: 30 });
});

// --- 2. The cap ------------------------------------------------------------------------

test('at the cap an objection leaves the order to a person: the rule does not admit it, the conclusion says why, and the agreement holds no procedure', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'one round',
      intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
      negotiate: [{ respond: 'object', objections: [{ field: 'criteria', mustSay: FIRST }, { field: 'scope', mustSay: 'Say what is left out.' }] }],
      execute: [result],
    },
  ]);
  const d = await setup(executorScript, rules(1, 'auto'));
  const orderId = await submit(d, 'one round');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  const sentence = `The evaluator still objects after 1 round(s): criteria: ${FIRST}; scope: Say what is left out.`;
  // A person reads the remaining objections in `status`.
  assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
  assert.deepEqual(kindsOf(d, orderId).slice(0, 3), ['intake_started', 'negotiation_requested', 'contract_proposed']);
  assert.equal(kindsOf(d, orderId).includes('objections_raised'), false, 'at the cap there is no further round');
  assert.equal(requests().filter((x) => x.purpose === 'intake').length, 1);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.reason, c.call_id]),
    [['start', 'auto', 'rule', 'escalate', `The evaluator did not agree to the contract: ${sentence}`, null]],
  );

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'the work', pendingKind('judge_criteria'));
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.' });
  assert.equal(roleCalls(d, orderId).length, 1);
});

// --- 3. Marks --------------------------------------------------------------------------

test('a mark the worker set stays and gets no procedure; a mark the evaluator sets is the evaluator\'s; a criterion named in neither list is a person\'s', async () => {
  const d = await setup(
    script([
      {
        match: 'marks',
        intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('W', 'Look at W.', true), human('E', 'Look at E.'), human('P', 'Look at P.'), human('N', 'Look at N.')]) }],
        negotiate: [
          {
            respond: 'agree',
            procedures: [
              { criterionId: 'W', procedure: 'Ignored: the worker marked it.' },
              { criterionId: 'P', procedure: 'Read P.' },
            ],
            needsPerson: [{ criterionId: 'E', reason: 'It is a matter of taste.' }],
          },
        ],
      },
    ]),
    rules(1),
  );
  const orderId = await submit(d, 'marks');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.deepEqual(checkOf(d, orderId, 'W'), { kind: 'human', instructions: 'Look at W.', needsPerson: { by: 'worker', reason: 'The worker said a person must judge it.' } });
  assert.deepEqual(checkOf(d, orderId, 'E'), { kind: 'human', instructions: 'Look at E.', needsPerson: { by: 'evaluator', reason: 'It is a matter of taste.' } });
  assert.deepEqual(checkOf(d, orderId, 'P'), { kind: 'human', instructions: 'Look at P.', procedure: 'Read P.' });
  assert.deepEqual(checkOf(d, orderId, 'N'), { kind: 'human', instructions: 'Look at N.' });
  // The same criteria as `vigivela status --json` returns them: the exact keys of each criterion and of its check.
  const shown = new Map((await status(d, orderId)).workOrder?.criteria.map((c) => [c.id, c]));
  const shownKeys = (id: string): string[] => Object.keys(shown.get(id) ?? {}).sort();
  const shownCheckKeys = (id: string): string[] => Object.keys(shown.get(id)?.check ?? {}).sort();
  for (const id of ['W', 'E', 'P', 'N']) assert.deepEqual(shownKeys(id), ['check', 'expected', 'id'], id);
  assert.deepEqual(shownCheckKeys('W'), ['instructions', 'kind', 'needsPerson']);
  assert.deepEqual(shownCheckKeys('E'), ['instructions', 'kind', 'needsPerson']);
  assert.deepEqual(shownCheckKeys('P'), ['instructions', 'kind', 'procedure']);
  assert.deepEqual(shownCheckKeys('N'), ['instructions', 'kind']);
  for (const id of ['W', 'E']) {
    const check = shown.get(id)?.check;
    assert.deepEqual(Object.keys(check?.kind === 'human' ? (check.needsPerson ?? {}) : {}).sort(), ['by', 'reason'], id);
  }
  assert.deepEqual(checkOf(d, orderId, 'A'), { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'alpha' });
  // What the person who approves reads about each of them.
  const plain = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.ok(
    plain.includes(
      "W: W reads well [a person judges it, by the worker's word: The worker said a person must judge it.]; E: E reads well [a person judges it, by the evaluator's word: It is a matter of taste.]; P: P reads well [the evaluator's procedure: Read P.]; N: N reads well",
    ),
    plain,
  );
});

// --- 4. Failures -----------------------------------------------------------------------

const failures: { name: string; match: string; step: Record<string, unknown>; sentence: RegExp; outcome: string }[] = [
  { name: 'unavailable', match: 'fail unavailable', step: { respond: 'unavailable', reason: 'login', detail: 'not signed in' }, sentence: /^The evaluator could not be asked \(login: not signed in\)\.$/, outcome: 'unavailable' },
  { name: 'an error', match: 'fail error', step: { respond: 'error', message: 'the model fell over', retryable: true }, sentence: /^The evaluator gave no usable answer \(the model fell over\)\.$/, outcome: 'error' },
  { name: 'a call that raises', match: 'fail raise', step: { respond: 'throw', message: 'boom' }, sentence: /^The evaluator gave no usable answer \(The role failed: boom\)\.$/, outcome: 'error' },
  { name: 'an answer out of shape', match: 'fail shape', step: { respond: 'raw', value: { kind: 'agree', procedures: 'nope' } }, sentence: /^The evaluator gave no usable answer \(Executor response: procedures must be an array of at most 64 entries\)\.$/, outcome: 'invalid_response' },
  { name: 'an agreement that names an unknown criterion', match: 'fail unknown', step: { respond: 'agree', procedures: [{ criterionId: 'ZZ', procedure: 'x' }] }, sentence: /^The evaluator gave no usable answer \(Executor response: procedures\[0\]\.criterionId "ZZ" is not a criterion of the request\)\.$/, outcome: 'invalid_response' },
  { name: 'an agreement that names a criterion no judgment settles', match: 'fail tool', step: { respond: 'agree', needsPerson: [{ criterionId: 'A', reason: 'x' }] }, sentence: /^The evaluator gave no usable answer \(Executor response: needsPerson\[0\]\.criterionId "A" is not a criterion of the request\)\.$/, outcome: 'invalid_response' },
  { name: 'an agreement that names a criterion twice', match: 'fail twice', step: { respond: 'agree', procedures: [{ criterionId: 'H', procedure: 'x' }], needsPerson: [{ criterionId: 'H', reason: 'y' }] }, sentence: /^The evaluator gave no usable answer \(Executor response: needsPerson\[0\]\.criterionId "H" is named twice\)\.$/, outcome: 'invalid_response' },
];

test('a role that is unavailable, raises or answers out of shape reaches a person with its sentence, and admits nothing', async () => {
  const d = await setup(
    script(failures.map((f) => ({ match: f.match, intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }], negotiate: [f.step] }))),
    rules(2, 'auto'),
  );
  for (const f of failures) {
    const orderId = await submit(d, f.match);
    const proposed = await until(d, orderId, `${f.name}: the proposal`, pendingKind('approve_revision'));
    const [conclusion] = concluded(d, orderId);
    const prefix = 'The evaluator did not agree to the contract: ';
    assert.ok(conclusion?.reason.startsWith(prefix), `${f.name}: ${conclusion?.reason}`);
    assert.match(conclusion?.reason.slice(prefix.length) ?? '', f.sentence, f.name);
    assert.deepEqual(
      [conclusion?.gate, conclusion?.mode, conclusion?.verdict, conclusion?.call_id],
      ['start', 'auto', 'escalate', null],
      f.name,
    );
    assert.ok(proposed.waiting?.detail.includes(conclusion?.reason.slice(prefix.length) ?? '?'), `${f.name}: ${proposed.waiting?.detail}`);
    assert.equal(kindsOf(d, orderId).includes('admitted'), false, f.name);
    // One call, not retried (J19), and nothing was written into the criteria.
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, f.outcome, true]],
      f.name,
    );
    assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.' }, f.name);
  }
});

// --- 5. Off ----------------------------------------------------------------------------

const offScript = async (extra: Record<string, unknown> = {}) =>
  recording(
    [
      {
        match: 'plain order',
        intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: 'Never used.' }] }],
        execute: [result],
      },
    ],
    extra,
  );
const noNegotiation = (requests: () => { purpose: string }[], d: Drill, orderId: string): void => {
  assert.deepEqual(
    requests().filter((x) => x.purpose === 'negotiate'),
    [],
  );
  assert.deepEqual(roleCalls(d, orderId), []);
  assert.equal(kindsOf(d, orderId).includes('negotiation_requested'), false);
};

test('off: negotiationRounds 0 asks nobody and changes nothing', async () => {
  const { executorScript, requests } = await offScript();
  const d = await setup(executorScript, rules(0, 'auto'));
  const orderId = await submit(d, 'plain order');
  await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  noNegotiation(requests, d, orderId);
  assert.deepEqual(kindsOf(d, orderId).slice(0, 2), ['intake_started', 'admitted']);
  const [conclusion] = concluded(d, orderId);
  assert.equal(conclusion?.verdict, 'allow');
  assert.equal(conclusion?.reason.includes('evaluator'), false);
  assert.equal(conclusion?.call_id, null);
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.' });
});

test('off: with no accepted policy nobody is asked', async () => {
  const { executorScript, requests } = await offScript();
  const d = await setup(executorScript, null);
  const orderId = await submit(d, 'plain order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  noNegotiation(requests, d, orderId);
  assert.equal(proposed.waiting?.detail.includes('evaluator'), false);
  assert.deepEqual(concluded(d, orderId), []);
});

test('off: with no wall in force nobody is asked', async () => {
  const { executorScript, requests } = await offScript();
  const d = await setup(executorScript, rules(2, 'auto'), { VIGIVELA_WALL: 'off' });
  const orderId = await submit(d, 'plain order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  noNegotiation(requests, d, orderId);
  assert.equal(proposed.waiting?.detail.includes('evaluator'), false);
  assert.deepEqual(concluded(d, orderId), []);
});

test('an executor that does not play the evaluator is not called, and the order goes to a person with the sentence', async () => {
  const { executorScript, requests } = await recording([
    { match: 'plain order', intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }], execute: [result] },
  ]);
  const d = await setup(executorScript, rules(2, 'auto'));
  const orderId = await submit(d, 'plain order');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  noNegotiation(requests, d, orderId);
  const sentence = 'The executor chosen for the project (scripted) does not play the evaluator.';
  assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict, c.reason]),
    [['start', 'auto', 'escalate', `The evaluator did not agree to the contract: ${sentence}`]],
  );
  assert.equal(kindsOf(d, orderId).includes('admitted'), false);
});

// --- 6. `start` at person and at shadow with an agreement ----------------------------------

const agreeing = (match: string): unknown => ({
  match,
  intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
  negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: H1 }] }],
  execute: [result],
});

test('with the start gate at person the evaluator\'s agreement is read by the person, who approves; the procedure is in the agreement', async () => {
  const d = await setup(script([agreeing('person start')]), rules(1));
  const orderId = await submit(d, 'person start');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.ok(proposed.waiting?.detail.includes('The evaluator agreed to the contract (round 1 of 1).'), proposed.waiting?.detail);
  assert.deepEqual(concluded(d, orderId), [], 'the gate is a person\'s: nothing is concluded');
  assert.deepEqual(kindsOf(d, orderId).slice(0, 3), ['intake_started', 'negotiation_requested', 'contract_proposed']);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.', procedure: H1 });
});

test('with the start gate in shadow the person approves, the conclusion is recorded with the agreement and compared with their decision', async () => {
  const d = await setup(script([agreeing('shadow start')]), rules(1, 'shadow'));
  const orderId = await submit(d, 'shadow start');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  // The person always sees the negotiation; the conclusion itself is kept from them until they decided.
  assert.ok(proposed.waiting?.detail.includes('The evaluator agreed to the contract (round 1 of 1).'), proposed.waiting?.detail);
  assert.equal(JSON.stringify(proposed).includes('Admission rule anywhere'), false);
  const [call] = roleCalls(d, orderId);
  const [conclusion] = concluded(d, orderId);
  assert.deepEqual(
    [conclusion?.gate, conclusion?.mode, conclusion?.decider, conclusion?.verdict, conclusion?.call_id, conclusion?.input_digest],
    ['start', 'shadow', 'rule', 'allow', call?.call_id, call?.input_digest],
  );
  assert.ok(conclusion?.reason.endsWith(' The evaluator agreed to the contract (round 1 of 1).'), conclusion?.reason);
  assert.equal(kindsOf(d, orderId).includes('admitted'), false);

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.', procedure: H1 });
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  await decideOk(d, 'cancel', orderId, waiting.stateVersion, 'Enough.');
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
    [['start', 'shadow', 'allow', 'approve', true]],
  );
  assert.deepEqual(
    (await policy(d)).shadow.filter((s) => s.gate === 'start'),
    [{ gate: 'start', decided: 1, agreed: 1, escalated: 0, waiting: 0 }],
  );
});

// --- 6b. `start` at person and at shadow with no agreement ------------------------------------

for (const mode of ['shadow', 'person'] as const) {
  test(`with the start gate at ${mode} an evaluator that still objects at the cap leaves the order to the person with the objection, and after approve the work runs`, async () => {
    const match = `no agreement at ${mode}`;
    const d = await setup(
      script([
        {
          match,
          intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
          negotiate: [{ respond: 'object', objections: [{ field: 'criteria', mustSay: FIRST }] }],
          execute: [result],
        },
      ]),
      rules(1, mode === 'shadow' ? 'shadow' : undefined),
    );
    const orderId = await submit(d, match);
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    const sentence = `The evaluator did not agree to the contract: The evaluator still objects after 1 round(s): criteria: ${FIRST}`;
    assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
    // The rules did not decide anything here: the person is not told they declined to.
    assert.equal(proposed.waiting?.detail.includes('The rules did not start it by themselves'), false, proposed.waiting?.detail);
    assert.deepEqual(kindsOf(d, orderId).slice(0, 3), ['intake_started', 'negotiation_requested', 'contract_proposed']);
    assert.equal(kindsOf(d, orderId).includes('admitted'), false);
    assert.equal(proposed.pendingDecision?.kind, 'approve_revision');
    if (mode === 'shadow') {
      assert.deepEqual(
        concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.call_id]),
        [['start', 'shadow', 'rule', 'escalate', null]],
      );
      assert.ok(concluded(d, orderId)[0]?.reason.includes(sentence), concluded(d, orderId)[0]?.reason);
    } else {
      assert.deepEqual(concluded(d, orderId), [], 'the gate is a person\'s: nothing is concluded');
    }

    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    await until(d, orderId, 'the work', pendingKind('judge_criteria'));
    assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.' }, 'the agreement holds no procedure');
  });
}

// --- 7. A restart and a cancel during the call -----------------------------------------------

test('a call cut short by a restart is counted as a call of unknown size and made again; the second is applied', async () => {
  const d = await setup(
    script([
      {
        match: 'restart',
        intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
        negotiate: [{ respond: 'wait' }, { respond: 'agree', procedures: [{ criterionId: 'H', procedure: H1 }], usage: [tokens('neg-2', 30)] }],
        execute: [result],
      },
    ]),
    rules(1),
  );
  const orderId = await submit(d, 'restart');
  await until(d, orderId, 'the evaluator\'s call', () => roleCalls(d, orderId).length === 1);
  await d.service.kill();
  d.service = await startService(d.sb);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'interrupted', true],
      [2, 'agree', true],
    ],
  );
  assert.ok(proposed.waiting?.detail.includes('The evaluator agreed to the contract (round 1 of 1).'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.deepEqual(checkOf(d, orderId, 'H'), { kind: 'human', instructions: 'Look at it.', procedure: H1 });
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  await decideOk(d, 'cancel', orderId, waiting.stateVersion, 'Enough.');
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  // The cut-short call is on record: the total is unknown, and the measured part stays visible.
  assert.deepEqual(r?.usage.byPhase.negotiation, { calls: 2, measuredCalls: 1, knownTokens: 30 });
  assert.equal(r?.usage.totalTokens, null);
  // Its record says how it ended, and nothing else about itself.
  assert.deepEqual(
    queryDb(d.sb, "SELECT models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? AND call_id LIKE '%cut-short'", orderId),
    [{ models: null, turns: null, duration_ms: null, end_kind: 'cut_short' }],
  );
});

// J29: where the rules no longer ask for the review, a call a restart cut short is not made again.
for (const [name, meanwhile, environment, sentence] of [
  ['no wall is in force', async (): Promise<void> => undefined, (d: Drill): void => void (d.sb.env.VIGIVELA_WALL = 'off'), 'No wall is in force, so the evaluator was not asked to review the draft.'],
  [
    'the owner accepted rules that ask for no review',
    async (d: Drill): Promise<void> => {
      await acceptPolicy(d, rules(0));
    },
    (): void => undefined,
    'The rules in force ask for no review of the draft, so the evaluator was not asked.',
  ],
] as [string, (d: Drill) => Promise<void>, (d: Drill) => void, string][]) {
  test(`a call cut short is not made again where the rules ask for no review now: ${name}, so no second call is made and a person approves the draft and reads why`, async () => {
    const { executorScript, requests } = await recording([
      {
        match: 'restart',
        intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
        negotiate: [{ respond: 'wait' }, { respond: 'agree', procedures: [{ criterionId: 'H', procedure: H1 }], usage: [tokens('neg-2', 30)] }],
        execute: [result],
      },
    ]);
    const d = await setup(executorScript, rules(1));
    const orderId = await submit(d, 'restart');
    await until(d, orderId, 'the evaluator\'s call', () => roleCalls(d, orderId).length === 1);
    await meanwhile(d);
    await d.service.kill();
    environment(d);
    d.service = await startService(d.sb);
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
    assert.equal(proposed.waiting?.detail.includes('does not play the evaluator'), false, proposed.waiting?.detail);
    assert.deepEqual(
      roleCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, 'interrupted', true]],
    );
    assert.equal(requests().filter((x) => x.purpose === 'negotiate').length, 1, 'the evaluator was asked once, before the restart');
    assert.equal(kindsOf(d, orderId).includes('admitted'), false);
    await decideOk(d, 'cancel', orderId, proposed.stateVersion, 'Enough.');
    await until(d, orderId, 'closure', inState('closed'));
  });
}

test('an order cancelled while the evaluator works is closed at once, and what the evaluator then returns changes nothing', async () => {
  const d = await setup(
    script([
      {
        match: 'cancel',
        intake: [{ respond: 'proposal', proposal: draftWith([contains('A', 'result.txt', 'alpha'), human('H', 'Look at it.')]) }],
        negotiate: [{ respond: 'wait' }],
      },
    ]),
    rules(1, 'auto'),
  );
  const orderId = await submit(d, 'cancel');
  const running = await until(d, orderId, 'the evaluator\'s call', (s) => s.state === 'draft' && roleCalls(d, orderId).length === 1);
  assert.match(running.nextAction.description, /^The evaluator \(scripted\) is reviewing the draft before work starts \(started \d\d:\d\d UTC, (just now|\d+ min ago)\)\.$/);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  await until(d, orderId, 'the end of the call', () => roleCalls(d, orderId)[0]?.applied_at !== null);
  assert.deepEqual(
    roleCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['error', true]],
  );
  assert.deepEqual(concluded(d, orderId), []);
  assert.equal(kindsOf(d, orderId).includes('admitted'), false);
  assert.equal(kindsOf(d, orderId).includes('contract_proposed'), false);
});

// --- 8. A change during work -------------------------------------------------------------------
// The function that keeps a procedure and a mark across a change, and drops the
// procedure of a criterion the change alters, is drilled as a unit:
// test/unit/negotiation.test.ts ("a change during work keeps the procedure ...").
