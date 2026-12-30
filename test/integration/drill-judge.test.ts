// Drill "The evaluator judges at accept" (autonomous delivery stage 5, slice 3).
// At a review, the criteria only a judgment can settle and that hold the
// evaluator's agreed procedure are judged by an evaluator call. A pass counts
// only when it cites a command the evaluator ran through the service; a fail
// returns the work; anything else waits for a person. The scripted executor
// plays the worker and the evaluator: no model, no network. Commands the
// evaluator runs go through the real wall, with the project read-only.
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, isAlive, makeTempDir, queryDb, startService, waitFor } from '../helpers/harness.ts';
import { cleanRun, SEED_REQUEST, withSeed } from '../helpers/canaries.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, policy, policyFile, proposal, report, script, setup as baseSetup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const human = (id: string, needsPerson?: true): Record<string, unknown> => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: `Look at ${id}.`, ...(needsPerson ? { needsPerson } : {}) } });
const write = (path: string, content: string): { path: string; content: string } => ({ path, content });
const artifacts = (content: string, summary = 'WORKER-SUMMARY: everything passes, please accept.', usage: unknown[] = [], file = 'result.txt'): Record<string, unknown> => ({ respond: 'artifacts', files: [write(file, content)], summary, usage });
// Orders of one project each deliver their own file: a file that already says what a criterion wants leaves a person to approve.
const fileOf = (match: string): string => `${match.replace(/\W+/g, '-')}.txt`;
const budget = { maxTokens: 50_000, maxAttempts: 4 };
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });
const PROCEDURE = 'Read result.txt through the service and judge whether it is polite.';

const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];
interface Wanted {
  accept?: 'person' | 'shadow' | 'auto';
  judge?: boolean;
  run?: boolean;
}
// The rules: the evaluator agrees the contract (one round), the rule starts the order, and the accept gate is as wanted.
const rules = (w: Wanted = {}): Record<string, unknown> => ({
  gates: { start: 'auto', accept: w.accept ?? 'auto' },
  acceptance: { evaluatorMayJudge: w.judge ?? true, evaluatorMayRun: w.run ?? true },
  admission: ADMISSION,
  limits: { negotiationRounds: 1 },
});

async function setup(executorScript: Record<string, unknown>, policyRules: Record<string, unknown> | null, env: Record<string, string> = {}): Promise<Drill> {
  // With the accept gate in auto, a counted pass closes an order only after a clean run of the canaries (J12): the owner's run comes first.
  const needsRun = (policyRules?.gates as { accept?: string } | undefined)?.accept === 'auto' && (policyRules?.acceptance as { evaluatorMayJudge?: boolean } | undefined)?.evaluatorMayJudge === true && (executorScript.roles === undefined || (executorScript.roles as string[]).includes('judge'));
  const d = await baseSetup(needsRun ? withSeed(executorScript) : executorScript, { 'result.txt': 'old\n', '.vigivela/secrets/key.txt': 'TOP-SECRET\n' }, 'project', env);
  if (policyRules) await acceptPolicy(d, policyRules);
  if (needsRun) await cleanRun(d);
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
            .filter((x) => x.request.originalRequest !== SEED_REQUEST)
        : [],
  };
}

// An order with one criterion for the evaluator (H) and one tool criterion (A).
function scenario(match: string, over: Record<string, unknown> = {}, file = 'result.txt'): Record<string, unknown> {
  return {
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: file, description: 'The result.' }], criteria: [contains('A', file, 'alpha'), human('H')], budget }) }],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: PROCEDURE }] }],
    execute: [artifacts('alpha\n', undefined, [], file)],
    ...over,
  };
}
const verdictsFor = (...verdicts: Record<string, unknown>[]): Record<string, unknown>[] => verdicts;
const passH = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ criterionId: 'H', verdict: 'pass', cite: true, note: 'It is polite.', ...extra });
const CAT = [['cat', 'result.txt']];
const catOf = (file: string): string[][] => [['cat', file]];

interface Event {
  kind: string;
  actor: string;
  reason: string | null;
  payload: Record<string, unknown> | null;
}
const events = (d: Drill, orderId: string): Event[] =>
  queryDb<{ kind: string; actor: string; reason: string | null; payload: string | null }>(d.sb, 'SELECT kind, actor, reason, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => ({ ...e, payload: e.payload ? JSON.parse(e.payload) : null }));
const kindsOf = (d: Drill, orderId: string): string[] => events(d, orderId).map((e) => e.kind);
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
const judgeCalls = (d: Drill, orderId: string): Call[] =>
  queryDb<Call>(d.sb, "SELECT call_id, purpose, number, subject, executor, outcome, applied_at, input_digest FROM role_calls WHERE order_id = ? AND purpose = 'judge' ORDER BY rowid", orderId);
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
  queryDb<Concluded>(d.sb, "SELECT gate, mode, decider, verdict, reason, call_id, input_digest, state_version, person_command, agreed FROM system_decisions WHERE order_id = ? AND gate = 'accept' ORDER BY rowid", orderId);
interface Run {
  run_id: string;
  criterion_id: string;
  check_name: string;
  attempt_id: string;
  outcome: string | null;
  role_call_id: string | null;
  argv: string | null;
  process: string;
}
const checkRuns = (d: Drill, orderId: string): Run[] => queryDb<Run>(d.sb, 'SELECT run_id, criterion_id, check_name, attempt_id, outcome, role_call_id, argv, process FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId);
const reviewCount = (d: Drill, orderId: string): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reviews WHERE order_id = ?', orderId)[0]?.n ?? -1;
const judgeRequests = (requests: () => { purpose: string; request: Record<string, unknown> }[]): Record<string, unknown>[] => requests().filter((x) => x.purpose === 'judge').map((x) => x.request);
const criterionOf = (s: OrderStatus, id: string) => s.latestReview?.criteria.find((c) => c.criterionId === id);

// --- 0. The policy ---------------------------------------------------------------------------------

test('a policy that puts the accept gate in shadow or auto without acceptance.evaluatorMayJudge is refused, and with it is accepted', async () => {
  const d = await setup(script([]), null);
  for (const gate of ['shadow', 'auto']) {
    await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ gates: { accept: gate } }) });
    const refused = (await policy(d)).file;
    assert.equal(refused.status, 'invalid');
    assert.match(refused.status === 'invalid' ? refused.reason : '', new RegExp(`gates\\.accept is "${gate}", so acceptance\\.evaluatorMayJudge must be true`));
  }
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ acceptance: { evaluatorMayRun: true }, gates: { accept: 'auto' } }) });
  const needsJudge = (await policy(d)).file;
  assert.match(needsJudge.status === 'invalid' ? needsJudge.reason : '', /acceptance\.evaluatorMayRun needs acceptance\.evaluatorMayJudge/);
  const accepted = await acceptPolicy(d, { acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, gates: { accept: 'auto' } });
  assert.deepEqual(accepted.accepted?.rules.acceptance, { evaluatorMayJudge: true, evaluatorMayRun: true, auditSample: 0, secondLookModel: null });
  assert.equal(accepted.accepted?.rules.gates.accept, 'auto');
});

// --- 1. A pass that cites a run closes the order with no person --------------------------------

test('a pass that cites a command the evaluator ran closes the order with no person; the review, the run, the conclusion and the usage are on record', async () => {
  const { executorScript, requests } = await recording([
    scenario('judge me', {
      judge: [{ respond: 'verdicts', read: ['result.txt', '.vigivela/secrets/key.txt'], run: [['cat', 'result.txt'], ['sh', '-c', 'echo changed > written.txt']], verdicts: verdictsFor(passH()), usage: [tokens('judge-1', 40)] }],
    }),
  ]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'judge me');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  // No person decided anything.
  assert.deepEqual(kindsOf(d, orderId), ['intake_started', 'negotiation_requested', 'admitted', 'claimed', 'submitted', 'accepted']);
  for (const kind of ['judgment_requested', 'approval', 'contract_proposed']) assert.equal(kindsOf(d, orderId).includes(kind), false, kind);
  assert.equal(events(d, orderId).at(-1)?.kind, 'accepted');

  // The review: H is the evaluator's, with evidence of tool `evaluator` and the run.
  const calls = judgeCalls(d, orderId);
  assert.equal(calls.length, 1);
  const runs = checkRuns(d, orderId);
  assert.equal(runs.length, 2);
  const r = (await report(d, orderId)).report;
  const h = r?.finalReview?.criteria.find((c) => c.criterionId === 'H');
  assert.equal(h?.result, 'pass');
  assert.equal(h?.reviewer, 'evaluator:scripted:default');
  assert.match(h?.testedVersion ?? '', /^result\.txt@sha256:/);
  assert.equal(h?.evidence?.tool, 'evaluator');
  assert.deepEqual(Object.keys(h?.evidence ?? {}).sort(), ['args', 'checkedAt', 'observed', 'passed', 'runs', 'testedDigest', 'tool']);
  assert.deepEqual(h?.evidence?.args, { verdict: 'pass', how: 'read' }, 'neither run started anything of the work');
  assert.equal(h?.evidence?.passed, true);
  assert.ok(h?.evidence?.observed.startsWith('It is polite. | ran cat result.txt: exit 0: alpha'), h?.evidence?.observed);
  assert.match(h?.evidence?.observed ?? '', /\| read result\.txt: alpha/);
  assert.deepEqual(
    h?.evidence?.runs?.map((x) => [x.runId, x.exitCode, x.timedOut]),
    [
      [runs[0]?.run_id, 0, false],
      // The write is refused: /bin/sh is dash on Linux, which exits 2 when a redirection fails, and bash on a Mac, which exits 1 (the Mac round, tasks/2026-12-15-judging-roles-mac-round/todo.md).
      [runs[1]?.run_id, MAC ? 1 : 2, false],
    ],
    'both runs the evaluator made are cited; an exit status other than 0 is evidence, not a condition',
  );
  assert.equal(h?.evidence?.runs?.[0]?.outputTail, 'alpha\n');
  // The project is shown read-only: a read-only mount on Linux, the runtime's refusal of the write on a Mac.
  assert.match(h?.evidence?.runs?.[1]?.outputTail ?? '', MAC ? /Operation not permitted/ : /Read-only file system/);
  assert.equal(r?.finalReview?.criteria.find((c) => c.criterionId === 'A')?.reviewer, 'reviewer:vigivela');
  // The report of the closed order lists the evaluator's allow at accept as a decision of the system, and refers nothing.
  assert.deepEqual(
    r?.autonomy?.decisions.filter((x) => x.gate === 'accept').map((x) => [x.mode, x.verdict, x.decider]),
    [['auto', 'allow', 'evaluator:scripted:default']],
  );
  assert.deepEqual(r?.autonomy?.referred?.filter((x) => x.gate === 'accept'), []);
  // The secrets directory is not the evaluator's to read; the command behind the wall left the project untouched.
  assert.match(h?.evidence?.observed ?? '', /could not read \.vigivela\/secrets\/key\.txt/);
  assert.equal(JSON.stringify(h).includes('TOP-SECRET'), false);
  assert.equal(existsSync(join(d.project, 'written.txt')), false, 'the project is read-only for the evaluator\'s commands');

  // The runs are in check_runs with the call and the command.
  assert.deepEqual(
    runs.map((x) => [x.criterion_id, x.check_name, x.outcome, x.role_call_id, x.argv]),
    [
      ['', 'evaluator', 'completed', calls[0]?.call_id, JSON.stringify(['cat', 'result.txt'])],
      ['', 'evaluator', 'completed', calls[0]?.call_id, JSON.stringify(['sh', '-c', 'echo changed > written.txt'])],
    ],
  );
  const [attempt] = queryDb<{ attempt_id: string }>(d.sb, "SELECT attempt_id FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number", orderId);
  assert.equal(runs[0]?.attempt_id, attempt?.attempt_id);
  assert.deepEqual(
    calls.map((c) => [c.purpose, c.number, c.subject, c.executor, c.outcome, c.applied_at !== null]),
    [['judge', 1, attempt?.attempt_id, 'scripted', 'verdicts', true]],
  );

  // The conclusion at accept.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.call_id, c.input_digest, c.state_version, c.person_command]),
    [['accept', 'auto', 'evaluator:scripted:default', 'allow', calls[0]?.call_id, calls[0]?.input_digest, null, null]],
  );
  assert.equal(concluded(d, orderId)[0]?.reason, 'The evaluator judged every criterion left to a judgment: H pass (2 run(s))');
  assert.match(calls[0]?.input_digest ?? '', /^sha256:[0-9a-f]{64}$/);

  // What it cost is in its own phase, and the call's usage is tied to the call.
  assert.deepEqual(r?.usage.byPhase.evaluation, { calls: 1, measuredCalls: 1, knownTokens: 40 });
  assert.deepEqual(
    queryDb<{ phase: string; role_call_id: string | null }>(d.sb, "SELECT phase, role_call_id FROM usage_records WHERE order_id = ? AND call_id = 'judge-1'", orderId),
    [{ phase: 'evaluation', role_call_id: calls[0]?.call_id ?? null }],
  );

  // What the evaluator was told: the agreement, its procedure, the candidate and the other results; nothing the worker said.
  const [request] = judgeRequests(requests);
  assert.deepEqual(
    [request?.purpose, request?.call, request?.originalRequest, request?.mayRun],
    ['judge', 1, 'judge me', true],
  );
  assert.deepEqual(request?.criteria, [{ criterionId: 'H', expected: 'H reads well', procedure: PROCEDURE }]);
  assert.deepEqual(
    (request?.artifacts as { path: string }[]).map((a) => a.path),
    ['result.txt'],
  );
  assert.deepEqual(
    (request?.evidence as { criterionId: string; result: string }[]).map((e) => [e.criterionId, e.result]),
    [['A', 'pass']],
  );
  assert.equal(JSON.stringify(request).includes('WORKER-SUMMARY'), false, 'the worker\'s summary does not reach the evaluator');
  assert.equal(((request?.workOrder as { criteria: { id: string; check: { procedure?: string } }[] }).criteria.find((c) => c.id === 'H')?.check.procedure), PROCEDURE);
});

// --- 2. A pass that cannot be counted waits for a person --------------------------------------

const uncounted: { name: string; match: string; verdict: Record<string, unknown> }[] = [
  { name: 'a pass that cites no run', match: 'no run cited', verdict: passH({ cite: false }) },
  { name: 'a pass that cites an unknown ID', match: 'unknown run', verdict: passH({ cite: ['run_does_not_exist'] }) },
];

test('a pass that cites no run, or one the service never recorded, is pending, and one of a model weaker than the work\'s accepts nothing by itself: the order waits for a person, the conclusion escalates, and approve closes it', async () => {
  const by = (model: string): unknown[] => [{ ...tokens(`by-${model}`, 10), phase: 'execution', models: [{ model, inputTokens: 5, outputTokens: 5 }] }];
  const weaker = 'seen by a weaker model';
  const d = await setup(
    {
      ...script([
        ...uncounted.map((u) => scenario(u.match, { judge: [{ respond: 'verdicts', run: catOf(fileOf(u.match)), verdicts: verdictsFor(u.verdict) }] }, fileOf(u.match))),
        scenario(weaker, { execute: [artifacts('alpha\n', undefined, by('big'), fileOf(weaker))], judge: [{ respond: 'verdicts', run: catOf(fileOf(weaker)), verdicts: verdictsFor(passH()), usage: by('small') }] }, fileOf(weaker)),
      ]),
      looks: [{ model: 'big' }],
      weaker: ['small'],
    },
    rules(),
  );
  const seen = await submit(d, weaker);
  const asked = await until(d, seen, 'the judgment of the whole result', pendingKind('judge_criteria'));
  assert.deepEqual([asked.pendingDecision?.kind === 'judge_criteria' ? asked.pendingDecision.criteria : null, criterionOf(asked, 'H')?.result, kindsOf(d, seen).includes('accepted')], [[], 'pass', false]);
  assert.match(asked.waiting?.detail ?? '', /a person must judge the result as a whole \(H: .*\)\. Only a model weaker than the one that did the work looked at the result, so a person decides\.$/);
  assert.deepEqual(concluded(d, seen).map((c) => [c.mode, c.verdict]), [['auto', 'escalate']]);
  await decideOk(d, 'approve', seen, asked.stateVersion);
  assert.equal((await until(d, seen, 'closure', inState('closed'))).outcome, 'succeeded');
  for (const u of uncounted) {
    const orderId = await submit(d, u.match);
    const waiting = await until(d, orderId, `${u.name}: the judgment of a criterion`, pendingKind('judge_criteria'));
    assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H'], u.name);
    const h = criterionOf(waiting, 'H');
    assert.deepEqual([h?.result, h?.reviewer, h?.evidence?.tool, h?.evidence?.passed], ['pending', 'person', 'evaluator', false], u.name);
    assert.equal(h?.testedVersion, null, u.name);
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.mode, c.verdict, c.reason, c.state_version]),
      [['auto', 'escalate', 'A person must judge H: the pass cites no run the service recorded.', waiting.stateVersion]],
      u.name,
    );
    assert.equal(kindsOf(d, orderId).includes('accepted'), false, u.name);
    await decideOk(d, 'approve', orderId, waiting.stateVersion);
    assert.equal((await until(d, orderId, `${u.name}: closure`, inState('closed'))).outcome, 'succeeded', u.name);
    const [after] = concluded(d, orderId);
    // What the service concluded is not shown to the person, who decided with a command beside it that agrees with nothing.
    assert.deepEqual([after?.person_command, after?.agreed], ['approve', null], u.name);
    const final = (await report(d, orderId)).report?.finalReview?.criteria.find((c) => c.criterionId === 'H');
    assert.deepEqual([final?.result, final?.reviewer.startsWith('person:')], ['pass', true], u.name);
  }
});

test('with acceptance.evaluatorMayRun off the run tool refuses, nothing is recorded as a run, and the pass waits for a person', async () => {
  const d = await setup(script([scenario('may not run', { judge: [{ respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()) }] })]), rules({ run: false }));
  const orderId = await submit(d, 'may not run');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  const h = criterionOf(waiting, 'H');
  assert.equal(h?.result, 'pending');
  assert.match(h?.evidence?.observed ?? '', /could not run cat result\.txt: The accepted policy does not let the evaluator run commands \(acceptance\.evaluatorMayRun\)\./);
  assert.deepEqual(checkRuns(d, orderId), []);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.reason]),
    [['escalate', 'A person must judge H: the pass cites no run the service recorded.']],
  );
});

test('the run tool refuses an empty command and a twenty-first run in one call; the twenty runs before it are recorded, with less of a long output than the evaluator is shown', async () => {
  const many = [['seq', '1', '1000'], ...Array.from({ length: 20 }, () => ['cat', 'result.txt'])];
  const d = await setup(script([scenario('many runs', { judge: [{ respond: 'verdicts', run: [[], ...many], verdicts: verdictsFor(passH()) }] })]), rules());
  const orderId = await until(d, await submit(d, 'many runs'), 'closure', inState('closed')).then((s) => s.orderId);
  const h = (await report(d, orderId)).report?.finalReview?.criteria.find((c) => c.criterionId === 'H');
  assert.equal(h?.result, 'pass');
  assert.match(h?.evidence?.observed ?? '', /could not run : The command to run is empty: give a program and its arguments\./);
  assert.match(h?.evidence?.observed ?? '', /could not run cat result\.txt: The evaluator may run at most 20 commands in one call\./);
  assert.equal(checkRuns(d, orderId).length, 20);
  assert.equal(h?.evidence?.runs?.length, 20);
  assert.match(h?.evidence?.observed ?? '', /ran seq 1 1000: exit 0: 1\n2\n3\n/);
  assert.deepEqual([h?.evidence?.runs?.[0]?.outputTail.length, h?.evidence?.runs?.[0]?.outputTail.endsWith('\n1000\n')], [2000, true]);
  assert.match(concluded(d, orderId)[0]?.reason ?? '', /H pass \(20 run\(s\)\)$/);
});

// --- 3. A fail returns the work ------------------------------------------------------------------

test('a fail returns the work with the evaluator\'s note in the worker\'s next request, and so does a finding beside the criteria that pass; one older than the work does not, nor one where the worker may no longer write: the candidate passes and the order closes', async () => {
  const both = ['main.txt', 'side.txt'].map((path) => ({ path, description: path }));
  const { executorScript, requests } = await recording([
    scenario('fail then pass', {
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: ['result.txt', 'beside.txt'].map((path) => ({ path, description: path })), criteria: [contains('A', 'result.txt', 'alpha'), contains('B', 'beside.txt', 'torn'), human('H')], budget }) }],
      // The file beside comes with the first attempt only: it is delivered all the same, so a fault in it counts later too.
      execute: [{ ...artifacts('older\nalpha rude\n'), files: [write('result.txt', 'older\nalpha rude\n'), write('beside.txt', 'torn\n')] }, artifacts('older\nalpha torn\n'), artifacts('older\nalpha kind\n')],
      judge: [
        { respond: 'verdicts', run: CAT, verdicts: verdictsFor({ criterionId: 'H', verdict: 'fail', cite: true, note: 'It is rude.' }) },
        { respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()), findings: [{ criterionId: 'H', path: 'beside.txt', what: 'Line 1 breaks off.' }] },
        { respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()), findings: [{ criterionId: 'H', path: 'result.txt', what: 'Line 1 is misspelt.', before: true }] },
      ],
    }),
    scenario('then narrowed', {
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: both, criteria: [contains('A', 'main.txt', 'alpha'), contains('B', 'side.txt', 'torn'), human('H')], budget }) }],
      execute: [
        { when: { revision: 1 }, then: { ...artifacts(''), files: [write('main.txt', 'alpha rude\n'), write('side.txt', 'torn\n')] }, else: artifacts('alpha kind\n', undefined, [], 'main.txt') },
        { respond: 'change', proposal: proposal({ deliverables: both.slice(0, 1), criteria: [contains('A', 'main.txt', 'alpha'), human('H')], budget }), reason: 'The file beside is not needed.' },
      ],
      judge: [
        { respond: 'verdicts', run: catOf('main.txt'), verdicts: verdictsFor({ criterionId: 'H', verdict: 'fail', cite: true, note: 'It is rude.' }) },
        { respond: 'verdicts', run: catOf('main.txt'), verdicts: verdictsFor(passH()), findings: [{ criterionId: 'H', path: 'side.txt', what: 'Line 1 breaks off.' }] },
      ],
    }),
  ]);
  const d = await setup(executorScript, rules());
  writeFileSync(join(d.project, 'result.txt'), 'older\n');
  const orderId = await submit(d, 'fail then pass');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(kindsOf(d, orderId).filter((k) => ['correction', 'accepted', 'judgment_requested'].includes(k)), ['correction', 'correction', 'accepted']);
  const [first, beside, second] = concluded(d, orderId);
  assert.deepEqual([first?.verdict, first?.mode, first?.state_version, first?.decider], ['deny', 'auto', null, 'evaluator:scripted:default']);
  assert.ok(first?.reason.startsWith('The evaluator failed H: It is rude.'), first?.reason);
  assert.deepEqual([beside?.verdict, beside?.reason], ['deny', 'The evaluator failed H: Broken beside the criterion: beside.txt: Line 1 breaks off.']);
  assert.deepEqual([second?.verdict, second?.reason], ['allow', 'The evaluator judged every criterion left to a judgment: H pass (1 run(s))']);
  assert.deepEqual(
    judgeCalls(d, orderId).map((c) => [c.number, c.outcome, c.call_id]),
    [first, beside, second].map((c, i) => [i + 1, 'verdicts', c?.call_id]),
  );
  // The worker's next request holds the review, so it reads the evaluator's note.
  const executes = requests().filter((x) => x.purpose === 'execute');
  assert.equal(executes.length, 3);
  assert.match(String(executes[1]?.request.returnReason), /Failed: H \(It is rude\./);
  assert.match(String(executes[2]?.request.returnReason), /Failed: H \(Broken beside the criterion: beside\.txt: Line 1 breaks off\./);
  const review = (await report(d, orderId)).report;
  assert.equal(review?.finalReview?.criteria.find((c) => c.criterionId === 'H')?.result, 'pass');
  assert.equal(reviewCount(d, orderId), 3);
  // The deny is a decision the system took by itself, not one referred to a person.
  assert.deepEqual(
    review?.autonomy?.decisions.filter((x) => x.gate === 'accept').map((x) => [x.mode, x.verdict, x.decider]),
    [
      ['auto', 'deny', 'evaluator:scripted:default'],
      ['auto', 'deny', 'evaluator:scripted:default'],
      ['auto', 'allow', 'evaluator:scripted:default'],
    ],
  );
  assert.deepEqual(review?.autonomy?.referred?.filter((x) => x.gate === 'accept'), []);
  // The failed review recorded the criterion as failed by the evaluator.
  const [failed] = queryDb<{ result: string; reviewer: string }>(d.sb, "SELECT result, reviewer FROM criterion_results WHERE criterion_id = 'H' ORDER BY rowid");
  assert.deepEqual(failed, { result: 'fail', reviewer: 'evaluator:scripted:default' });
  // The evaluator is told, in each call, what it is judging now (a new call number).
  assert.deepEqual(judgeRequests(requests).map((r) => r.call), [1, 2, 3]);
  // And what the order changed since it began, not since the candidate before. The person reads of the older fault in the report.
  assert.deepEqual(judgeRequests(requests).map((r) => (r.artifacts as { changed?: unknown }[]).map((a) => a.changed)), Array(3).fill([{ lines: [[2, 2]], removedAfter: [] }, undefined]));
  assert.match(review?.finalReview?.criteria.find((c) => c.criterionId === 'H')?.evidence?.observed ?? '', /There before this work, and not held against it: result\.txt: Line 1 is misspelt\./);
  // What was kept of the file for that goes with the order.
  assert.deepEqual(readdirSync(join(d.sb.stateDir, 'before')), []);

  // The person takes a file out of the agreement that the first attempt wrote. The evaluator is told of it still.
  const narrowed = await submit(d, 'then narrowed');
  await decideOk(d, 'approve', narrowed, (await until(d, narrowed, 'the change to wait for a person', inState('waiting_for_person'))).stateVersion);
  await until(d, narrowed, 'the second closure', inState('closed'));
  assert.deepEqual(kindsOf(d, narrowed).filter((k) => k === 'correction'), ['correction'], 'only for the rude line');
  assert.deepEqual((judgeRequests(requests).at(-1)?.artifacts as { path: string }[]).map((a) => a.path), ['main.txt', 'side.txt']);
  assert.match((await report(d, narrowed)).report?.finalReview?.criteria.find((c) => c.criterionId === 'H')?.evidence?.observed ?? '', /side\.txt: Line 1 breaks off\./);
});

// --- 4. What stays with a person --------------------------------------------------------------------

test('cannot_judge, a criterion marked as needing a person and one without a procedure stay pending for a person while the others are judged', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'mixed',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: [contains('A', 'result.txt', 'alpha'), human('H1'), human('H2'), human('H3'), human('H4'), human('H5', true)], budget }) }],
      negotiate: [
        {
          respond: 'agree',
          procedures: [
            { criterionId: 'H1', procedure: 'Read H1.' },
            { criterionId: 'H2', procedure: 'Read H2.' },
          ],
          needsPerson: [{ criterionId: 'H3', reason: 'It is a matter of taste.' }],
        },
      ],
      execute: [artifacts('alpha\n')],
      judge: [
        {
          respond: 'verdicts',
          run: CAT,
          verdicts: verdictsFor({ criterionId: 'H1', verdict: 'pass', cite: true, note: 'Fine.' }, { criterionId: 'H2', verdict: 'cannot_judge', cite: false, note: 'Needs a browser.' }),
        },
      ],
    },
  ]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'mixed');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  // Only H1 and H2 were asked; the request names exactly them.
  assert.deepEqual(
    (judgeRequests(requests)[0]?.criteria as { criterionId: string }[]).map((c) => c.criterionId),
    ['H1', 'H2'],
  );
  assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H2', 'H3', 'H4', 'H5']);
  assert.deepEqual(
    waiting.latestReview?.criteria.map((c) => [c.criterionId, c.result, c.reviewer.startsWith('evaluator:') ? 'evaluator' : c.reviewer.startsWith('person') ? 'person' : 'service']),
    [
      ['A', 'pass', 'service'],
      ['H1', 'pass', 'evaluator'],
      ['H2', 'pending', 'person'],
      ['H3', 'pending', 'person'],
      ['H4', 'pending', 'person'],
      ['H5', 'pending', 'person'],
    ],
  );
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.reason]),
    [['escalate', 'A person must judge H2: the evaluator cannot judge it; H3: marked as needing a person; H4: no procedure was agreed; H5: marked as needing a person.']],
  );
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const final = (await report(d, orderId)).report?.finalReview?.criteria;
  assert.equal(final?.find((c) => c.criterionId === 'H1')?.reviewer, 'evaluator:scripted:default', 'what the evaluator passed stays its own');
  assert.ok(final?.find((c) => c.criterionId === 'H2')?.reviewer.startsWith('person:'));
});

// --- 5. When nobody is asked ------------------------------------------------------------------------

const unasked = (requests: () => { purpose: string }[], d: Drill, orderId: string): void => {
  assert.equal(requests().filter((x) => x.purpose === 'judge').length, 0, 'no judge request was made');
  assert.deepEqual(judgeCalls(d, orderId), []);
  assert.deepEqual(concluded(d, orderId), []);
  assert.deepEqual(checkRuns(d, orderId), []);
};
const personJudges = async (d: Drill, orderId: string): Promise<void> => {
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H']);
  assert.equal(criterionOf(waiting, 'H')?.evidence, null);
};
const judging = (match: string, over: Record<string, unknown> = {}) => scenario(match, { judge: [{ respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()) }], ...over });

test('no call is made when a tool criterion fails: the work goes back without spending on a judgment', async () => {
  const { executorScript, requests } = await recording([judging('tool fails', { execute: [artifacts('beta\n'), artifacts('alpha\n')] })]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'tool fails');
  const closed = await until(d, orderId, 'closure', (s) => s.state === 'closed' || s.pendingDecision !== null);
  // The first candidate failed A: no judge request for it; the second passes and is judged.
  assert.equal(kindsOf(d, orderId).filter((k) => k === 'correction').length, 1);
  assert.equal(closed.state === 'closed' ? closed.outcome : 'open', 'succeeded');
  assert.deepEqual(judgeRequests(requests).map((r) => r.call), [1], 'only the candidate that passed the tool check was judged');
  assert.equal(reviewCount(d, orderId), 2);
});

test('no call is made with the gate at person, with evaluatorMayJudge false, or with an executor that does not play the evaluator', async () => {
  const cases: { name: string; wanted: Wanted; roles?: string[] }[] = [
    { name: 'gate at person', wanted: { accept: 'person' } },
    { name: 'evaluatorMayJudge false', wanted: { accept: 'person', judge: false, run: false } },
    { name: 'executor without judge', wanted: {}, roles: ['negotiate'] },
  ];
  for (const c of cases) {
    const { executorScript, requests } = await recording([judging(c.name)], c.roles ? { roles: c.roles } : {});
    const d = await setup(executorScript, rules(c.wanted));
    const orderId = await submit(d, c.name);
    await personJudges(d, orderId);
    unasked(requests, d, orderId);
    // The agreement did get its procedure: it is the gate that is a person's.
    assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM order_revisions WHERE order_id = ? AND work_order LIKE '%procedure%'", orderId)[0]?.n, 1, c.name);
    await d.service.stop();
  }
});

test('no call is made with no accepted policy', async () => {
  const { executorScript, requests } = await recording([judging('no policy')]);
  const d = await setup(executorScript, null);
  const orderId = await submit(d, 'no policy');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await personJudges(d, orderId);
  unasked(requests, d, orderId);
});

test('no call is made without a wall: a service restarted with the wall off leaves the judgment to a person', async () => {
  const { executorScript, requests } = await recording([
    judging('no wall', { judge: [{ respond: 'wait' }, { respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()) }] }),
  ]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'no wall');
  const judged = await until(d, orderId, 'the evaluator\'s call', () => judgeCalls(d, orderId).length === 1);
  assert.deepEqual([judged.state, judged.nextAction.actor], ['review', 'service']);
  assert.match((await status(d, orderId)).nextAction.description, /^Check the result against every criterion\. The evaluator \(scripted\) is judging it \(started \d\d:\d\d UTC, (just now|\d+ min ago)\)\.$/);
  await d.service.kill();
  d.sb.env.VIGIVELA_WALL = 'off';
  d.service = await startService(d.sb);
  await personJudges(d, orderId);
  // The call that was cut short is on record; nothing new was asked.
  assert.deepEqual(
    judgeCalls(d, orderId).map((c) => [c.number, c.outcome]),
    [[1, 'interrupted']],
  );
  assert.equal(judgeRequests(requests).length, 1);
  assert.deepEqual(concluded(d, orderId), []);
});

test('no call is made when the order has no tokens left', async () => {
  const { executorScript, requests } = await recording([
    judging('no tokens', {
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: [contains('A', 'result.txt', 'alpha'), human('H')], budget: { maxTokens: 5000, maxAttempts: 4 } }) }],
      execute: [artifacts('alpha\n', 'done', [{ ...tokens('work-1', 5000), phase: 'execution' }])],
    }),
  ]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'no tokens');
  await personJudges(d, orderId);
  unasked(requests, d, orderId);
});

// --- 6. Failures -------------------------------------------------------------------------------------

const failures: { name: string; match: string; step: Record<string, unknown>; sentence: RegExp; outcome: string }[] = [
  { name: 'unavailable', match: 'fail unavailable', step: { respond: 'unavailable', reason: 'login', detail: 'not signed in' }, sentence: /^The evaluator could not be asked \(login: not signed in\)\.$/, outcome: 'unavailable' },
  { name: 'an error', match: 'fail error', step: { respond: 'error', message: 'the model fell over', retryable: true }, sentence: /^The evaluator gave no usable answer \(the model fell over\)\.$/, outcome: 'error' },
  { name: 'a call that raises', match: 'fail raise', step: { respond: 'throw', message: 'boom' }, sentence: /^The evaluator gave no usable answer \(The role failed: boom\)\.$/, outcome: 'error' },
  { name: 'an answer out of shape', match: 'fail shape', step: { respond: 'raw', value: { kind: 'verdicts', verdicts: 'nope' } }, sentence: /^The evaluator gave no usable answer \(Executor response: verdicts must be an array of at most 64 entries\)\.$/, outcome: 'invalid_response' },
  {
    name: 'a verdict for a criterion not asked',
    match: 'fail extra',
    step: { respond: 'verdicts', verdicts: [{ criterionId: 'H1', verdict: 'fail', note: 'a' }, { criterionId: 'H2', verdict: 'fail', note: 'b' }, { criterionId: 'ZZ', verdict: 'pass', note: 'c' }] },
    sentence: /^The evaluator gave no usable answer \(Executor response: verdicts\[2\]\.criterionId "ZZ" is not a criterion of the request\)\.$/,
    outcome: 'invalid_response',
  },
  {
    name: 'a missing verdict',
    match: 'fail missing',
    step: { respond: 'verdicts', verdicts: [{ criterionId: 'H1', verdict: 'fail', note: 'a' }] },
    sentence: /^The evaluator gave no usable answer \(Executor response: verdicts must give a verdict for every criterion asked; none is given for "H2"\)\.$/,
    outcome: 'invalid_response',
  },
];

test('a role that is unavailable, raises or answers out of shape leaves every criterion to a person with its sentence, and is not retried', async () => {
  const two = (match: string, step: Record<string, unknown>): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: fileOf(match), description: 'The result.' }], criteria: [contains('A', fileOf(match), 'alpha'), human('H1'), human('H2')], budget }) }],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H1', procedure: 'Read H1.' }, { criterionId: 'H2', procedure: 'Read H2.' }] }],
    execute: [artifacts('alpha\n', undefined, [], fileOf(match))],
    judge: [step],
  });
  const d = await setup(script(failures.map((f) => two(f.match, f.step))), rules());
  for (const f of failures) {
    const orderId = await submit(d, f.match);
    const waiting = await until(d, orderId, `${f.name}: the judgment of a criterion`, pendingKind('judge_criteria'));
    assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H1', 'H2'], f.name);
    for (const id of ['H1', 'H2']) {
      const c = criterionOf(waiting, id);
      assert.deepEqual([c?.result, c?.reviewer, c?.evidence], ['pending', 'person', null], `${f.name} ${id}`);
    }
    const [conclusion] = concluded(d, orderId);
    assert.match(conclusion?.reason ?? '', f.sentence, f.name);
    assert.deepEqual([conclusion?.mode, conclusion?.verdict, conclusion?.state_version], ['auto', 'escalate', waiting.stateVersion], f.name);
    // The waiting detail carries the same sentence.
    assert.ok(waiting.waiting?.detail.includes(conclusion?.reason ?? '?'), `${f.name}: ${waiting.waiting?.detail}`);
    assert.equal(kindsOf(d, orderId).includes('accepted'), false, f.name);
    // One call, not retried (J19).
    assert.deepEqual(
      judgeCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, f.outcome, true]],
      f.name,
    );
    await decideOk(d, 'approve', orderId, waiting.stateVersion);
    assert.equal((await until(d, orderId, `${f.name}: closure`, inState('closed'))).outcome, 'succeeded', f.name);
  }
});

// --- 7. Shadow ------------------------------------------------------------------------------------------

// Nothing of the evaluator's verdict is anywhere a person reads before they decide.
async function assertNothingShown(d: Drill, orderId: string, hidden: string[]): Promise<void> {
  const seen = JSON.stringify(await status(d, orderId)) + JSON.stringify(await report(d, orderId)) + JSON.stringify(events(d, orderId));
  const calls = judgeCalls(d, orderId).flatMap((c) => [c.call_id, c.input_digest]);
  assert.ok(calls.length > 0, 'the evaluator was called');
  for (const text of ['The evaluator judged', 'The evaluator failed', 'A person must judge', 'The evaluator could not be asked', 'The evaluator gave no usable answer', ...calls, ...hidden]) assert.equal(seen.includes(text), false, `${text} is shown`);
  assert.equal(events(d, orderId).some((e) => e.actor.startsWith('evaluator:')), false);
  // The policy view tells a pass, a fail and a role failure apart no more than the rest: one conclusion not decided yet.
  const view = await policy(d);
  assert.deepEqual(view.shadow.filter((c) => c.gate === 'accept'), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 0, waiting: 1 }]);
  for (const text of hidden) assert.equal(JSON.stringify(view).includes(text), false, `${text} is shown in the policy view`);
}

test('in shadow the call is made, the review is as with the gate at person, nothing of the verdict is shown before the person decides, and approve agrees with allow', async () => {
  const { executorScript, requests } = await recording([scenario('shadow pass', { judge: [{ respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH({ note: 'SHADOW-NOTE polite' })), usage: [tokens('shadow-1', 25)] }] })]);
  const d = await setup(executorScript, rules({ accept: 'shadow' }));
  const orderId = await submit(d, 'shadow pass');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  // The call was made the same way.
  const [call] = judgeCalls(d, orderId);
  assert.deepEqual([call?.outcome, call?.applied_at !== null], ['verdicts', true]);
  assert.equal(judgeRequests(requests).length, 1);
  assert.equal(checkRuns(d, orderId).length, 1);
  // The review is as with the gate at person: pending, no evidence of the evaluator.
  assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H']);
  const h = criterionOf(waiting, 'H');
  assert.deepEqual([h?.result, h?.reviewer, h?.evidence, h?.testedVersion], ['pending', 'person', null, null]);
  assert.match(waiting.waiting?.detail ?? '', /^Tool checks pass; a person must judge H: H reads well$|^Tool checks pass; a person must judge H: Look at H\.$/);
  await assertNothingShown(d, orderId, ['SHADOW-NOTE']);
  // The conclusion is recorded with mode shadow at the waiting order's state version.
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.mode, c.verdict, c.state_version, c.call_id, c.person_command, c.agreed]),
    [['shadow', 'allow', waiting.stateVersion, call?.call_id, null, null]],
  );
  assert.equal(concluded(d, orderId)[0]?.reason, 'The evaluator judged every criterion left to a judgment: H pass (1 run(s))');
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.person_command, c.agreed]),
    [['approve', 1]],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.filter((x) => x.gate === 'accept').map((x) => [x.mode, x.verdict, x.person?.command, x.agreed]),
    [['shadow', 'allow', 'approve', true]],
  );
  assert.deepEqual(r?.usage.byPhase.evaluation, { calls: 1, measuredCalls: 1, knownTokens: 25 });
});

test('in shadow a fail is a deny that a return agrees with and an approve does not', async () => {
  const failing = (match: string): Record<string, unknown> =>
    scenario(
      match,
      {
        execute: [artifacts('alpha rude\n', undefined, [], fileOf(match)), artifacts('alpha rude again\n', undefined, [], fileOf(match))],
        judge: [
          { respond: 'verdicts', run: catOf(fileOf(match)), verdicts: verdictsFor({ criterionId: 'H', verdict: 'fail', cite: true, note: 'SHADOW-FAIL rude' }) },
          { respond: 'verdicts', run: catOf(fileOf(match)), verdicts: verdictsFor(passH()) },
        ],
      },
      fileOf(match),
    );
  const d = await setup(script([failing('shadow return'), failing('shadow approve')]), rules({ accept: 'shadow' }));
  // The person returns the work: the same as the evaluator would have done.
  const returned = await submit(d, 'shadow return');
  const first = await until(d, returned, 'the judgment of a criterion', pendingKind('judge_criteria'));
  assert.equal(criterionOf(first, 'H')?.result, 'pending', 'the review is not changed by what the evaluator would have done');
  await assertNothingShown(d, returned, ['SHADOW-FAIL']);
  assert.deepEqual(
    concluded(d, returned).map((c) => [c.mode, c.verdict, c.state_version]),
    [['shadow', 'deny', first.stateVersion]],
  );
  assert.ok(concluded(d, returned)[0]?.reason.startsWith('The evaluator failed H: SHADOW-FAIL rude'));
  await decideOk(d, 'return', returned, first.stateVersion, 'Make it kinder.');
  assert.equal(concluded(d, returned)[0]?.agreed, 1);
  assert.equal(concluded(d, returned)[0]?.person_command, 'return');
  await until(d, returned, 'the second review', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > first.stateVersion);
  assert.deepEqual(
    concluded(d, returned).map((c) => [c.verdict, c.agreed]),
    [['deny', 1], ['allow', null]],
  );
  // The person approves what the evaluator would have failed.
  const approved = await submit(d, 'shadow approve');
  const second = await until(d, approved, 'the judgment of a criterion', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', approved, second.stateVersion);
  await until(d, approved, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(d, approved).map((c) => [c.verdict, c.person_command, c.agreed]),
    [['deny', 'approve', 0]],
  );
  const r = (await report(d, approved)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.filter((x) => x.gate === 'accept').map((x) => [x.verdict, x.person?.command, x.agreed]),
    [['deny', 'approve', false]],
  );
  await decideOk(d, 'cancel', returned, (await status(d, returned)).stateVersion, 'Enough.');
});

test('in shadow a role that fails is concluded as an escalate beside the person, and nothing of it is shown before they decide', async () => {
  const d = await setup(script([scenario('shadow failure', { judge: [{ respond: 'error', message: 'SHADOW-DOWN the model fell over', retryable: false }] })]), rules({ accept: 'shadow' }));
  const orderId = await submit(d, 'shadow failure');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  // In shadow the waiting detail does not carry the sentence.
  assert.equal(waiting.waiting?.detail.includes('The evaluator'), false);
  await assertNothingShown(d, orderId, ['SHADOW-DOWN']);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.mode, c.verdict, c.reason, c.state_version]),
    [['shadow', 'escalate', 'The evaluator gave no usable answer (SHADOW-DOWN the model fell over).', waiting.stateVersion]],
  );
  assert.deepEqual(criterionOf(waiting, 'H')?.evidence, null);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.person_command, c.agreed]),
    [['approve', null]],
  );
  // Decided, the escalate is counted as given to a person, and nothing waits.
  assert.deepEqual((await policy(d)).shadow.filter((c) => c.gate === 'accept'), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 1, waiting: 0 }]);
});

test('a refused decision records nothing beside the shadow conclusion: the person\'s command is written in the decision\'s own transaction', async () => {
  const d = await setup(script([scenario('shadow refused', { judge: [{ respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()) }] })]), rules({ accept: 'shadow' }));
  const orderId = await submit(d, 'shadow refused');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  const file = join(d.project, 'result.txt');
  const reviewed = readFileSync(file, 'utf8');
  const person = (): unknown[] => concluded(d, orderId).map((c) => [c.mode, c.verdict, c.person_command, c.agreed, c.state_version]);
  const stamps = (): unknown[] => queryDb<{ person_actor: string | null; person_at: string | null }>(d.sb, "SELECT person_actor, person_at FROM system_decisions WHERE order_id = ? AND gate = 'accept'", orderId).map((c) => [c.person_actor, c.person_at]);
  const undecided = [['shadow', 'allow', null, null, waiting.stateVersion]];
  assert.deepEqual(person(), undecided);
  const eventsBefore = events(d, orderId).length;

  // The handler refuses the approval after the person's command was written: the reviewed file changed.
  await writeFile(file, `${reviewed}edited after the review\n`);
  const refused = await decide(d, 'approve', orderId, waiting.stateVersion);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  assert.equal(refused.json<ErrorRecord>().error.code, 'artifacts_changed');
  // Nothing of the decision is on record: the conclusion has no person's command, the order has not moved.
  assert.deepEqual(person(), undecided);
  assert.deepEqual(stamps(), [[null, null]]);
  assert.deepEqual(queryDb<{ agreed: number | null }>(d.sb, "SELECT agreed FROM system_decisions WHERE order_id = ? AND gate = 'accept'", orderId), [{ agreed: null }]);
  const still = await status(d, orderId);
  assert.deepEqual([still.state, still.stateVersion, still.pendingDecision?.kind], ['waiting_for_person', waiting.stateVersion, 'judge_criteria']);
  assert.equal(events(d, orderId).length, eventsBefore);
  assert.deepEqual((await policy(d)).shadow.filter((c) => c.gate === 'accept'), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 0, waiting: 1 }]);

  // A later valid decision is recorded once.
  await writeFile(file, reviewed);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual(person(), [['shadow', 'allow', 'approve', 1, waiting.stateVersion]]);
  assert.equal(stamps().length, 1);
  assert.deepEqual((await policy(d)).shadow.filter((c) => c.gate === 'accept'), [{ gate: 'accept', decided: 1, agreed: 1, escalated: 0, waiting: 0 }]);
});

// --- 8. A restart and a cancel ------------------------------------------------------------------------

test('a call cut short by a restart is counted as a call of unknown size and the review is made again with a new call', async () => {
  const d = await setup(
    script([scenario('restart', { judge: [{ respond: 'wait' }, { respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()), usage: [tokens('judge-2', 30)] }] })]),
    rules(),
  );
  const orderId = await submit(d, 'restart');
  await until(d, orderId, 'the evaluator\'s call', () => judgeCalls(d, orderId).length === 1);
  await d.service.kill();
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(
    judgeCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'interrupted', true],
      [2, 'verdicts', true],
    ],
  );
  assert.equal(reviewCount(d, orderId), 1);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.call_id]),
    [['allow', judgeCalls(d, orderId)[1]?.call_id]],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.usage.byPhase.evaluation, { calls: 2, measuredCalls: 1, knownTokens: 30 });
  assert.equal(r?.usage.totalTokens, null);
});

test('an answer a restart finds recorded and not applied is marked applied and not used: the review is made afresh, with a new call', async () => {
  const d = await setup(
    script([
      scenario('stale answer', {
        execute: [artifacts('alpha\n'), artifacts('alpha again\n')],
        judge: [
          { respond: 'wait' },
          { respond: 'verdicts', run: CAT, verdicts: verdictsFor({ criterionId: 'H', verdict: 'fail', cite: true, note: 'FRESH verdict' }) },
          { respond: 'verdicts', run: CAT, verdicts: verdictsFor(passH()) },
        ],
      }),
    ]),
    rules(),
  );
  const orderId = await submit(d, 'stale answer');
  await until(d, orderId, 'the evaluator\'s call', () => judgeCalls(d, orderId).length === 1);
  await d.service.kill();
  // The service died after the answer was recorded and before the review was.
  const db = new Database(d.sb.dbPath);
  const stale = { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: [], note: 'STALE verdict' }], usage: [] };
  db.query("UPDATE role_calls SET ended_at = '2026-12-14T00:00:00.000Z', outcome = 'verdicts', response = ? WHERE order_id = ? AND purpose = 'judge' AND number = 1").run(JSON.stringify(stale), orderId);
  db.close();
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(
    judgeCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'verdicts', true],
      [2, 'verdicts', true],
      [3, 'verdicts', true],
    ],
  );
  // The stale answer was not used: the first review was made from the second call.
  const corrections = events(d, orderId).filter((e) => e.kind === 'correction');
  assert.equal(corrections.length, 1);
  assert.match(corrections[0]?.reason ?? '', /FRESH verdict/);
  assert.equal(JSON.stringify(events(d, orderId)).includes('STALE'), false);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.call_id]),
    [
      ['deny', judgeCalls(d, orderId)[1]?.call_id],
      ['allow', judgeCalls(d, orderId)[2]?.call_id],
    ],
  );
});

test('an order cancelled while the evaluator\'s command runs stops it: the process is gone, the run is recorded as stopped, and no review is recorded', async () => {
  const d = await setup(script([scenario('cancel a run', { judge: [{ respond: 'verdicts', run: [['sleep', '60']], verdicts: verdictsFor(passH()) }] })]), rules());
  const orderId = await submit(d, 'cancel a run');
  const running = await until(d, orderId, 'the evaluator\'s command', (s) => s.state === 'review' && checkRuns(d, orderId).length === 1);
  const pid = (JSON.parse(checkRuns(d, orderId)[0]?.process ?? '{}') as { pid?: number }).pid ?? 0;
  assert.ok(pid > 0);
  assert.equal(isAlive(pid), true);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'cancelled');
  await waitFor('the command to end', async () => (isAlive(pid) ? undefined : true), 10_000);
  await waitFor('the run to be recorded as stopped', async () => (checkRuns(d, orderId)[0]?.outcome === 'stopped' ? true : undefined), 10_000);
  await waitFor('the call to be applied', async () => (judgeCalls(d, orderId)[0]?.applied_at ? true : undefined), 10_000);
  assert.equal(reviewCount(d, orderId), 0);
  assert.deepEqual(concluded(d, orderId), []);
  assert.equal(kindsOf(d, orderId).includes('accepted'), false);
  assert.doesNotMatch(d.service.log(), /engine error/);
});

// --- The judge is given the answers on record to the questions asked during the work ----------

test('the judge\'s request holds the answers to the questions asked during the work, in the order asked, and neither the answer given at intake nor the text of any question', async () => {
  const worker = (question: string, category: string): Record<string, unknown> => ({ respond: 'question', question, expectedDecision: 'An answer.', evidence: ['The request names none.'], category });
  const [atIntake, first, second] = ['Which voice opens the entry, zq1?', 'Which tone is wanted, zq2?', 'Which file holds the result, zq3?'];
  const base = scenario('ask then judge');
  const { executorScript, requests } = await recording([
    {
      ...base,
      intake: [worker(atIntake, 'other'), ...(base.intake as Record<string, unknown>[])],
      execute: [worker(first, 'other'), worker(second, 'fact_about_project'), artifacts('alpha\n')],
      resolve: [{ respond: 'answer', answer: 'result.txt', assumed: false, evidence: [] }],
      judge: [{ respond: 'verdicts', run: [['cat', 'result.txt']], verdicts: verdictsFor(passH()) }],
    },
  ]);
  const wanted = rules();
  const d = await setup(executorScript, { ...wanted, gates: { ...(wanted.gates as object), clarify: 'auto' }, limits: { negotiationRounds: 1, resolutionRuns: 2 } });
  const orderId = await submit(d, 'ask then judge');
  const early = await until(d, orderId, 'the question at intake', pendingKind('answer_question'));
  await decideOk(d, 'reply', orderId, early.stateVersion, 'Plain.');
  const asked = await until(d, orderId, 'the question that goes to a person during the work', (s) => s.pendingDecision?.kind === 'answer_question' && s.stateVersion > early.stateVersion);
  await decideOk(d, 'reply', orderId, asked.stateVersion, 'Polite.');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const [request] = judgeRequests(requests);
  const answers = request?.answers as { questionId: string; answer: string; answeredBy?: string }[];
  assert.equal(answers.length, 2);
  assert.deepEqual(answers.map((a) => a.answer), ['Polite.', 'result.txt']);
  assert.equal('answeredBy' in (answers[0] ?? {}), false);
  assert.equal((answers[1]?.answeredBy ?? '').startsWith('resolver:'), true);
  // The agreement a person approved lists the questions asked at intake (`openQuestions`, as before this task), with its answer, so both are there; nowhere else.
  const outside = JSON.stringify({ ...request, workOrder: null });
  for (const gone of [atIntake, first, second, 'Plain.']) assert.equal(outside.includes(gone), false, gone);
  const inAgreement = JSON.stringify(request?.workOrder);
  for (const gone of [first, second]) assert.equal(inAgreement.includes(gone), false, gone);
});
