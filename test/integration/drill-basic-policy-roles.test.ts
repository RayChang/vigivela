// Drill "The roles in the basic policy, in shadow" (step 4 of the first version, tasks/2026-12-17-basic-policy-roles).
// The basic policy that ships with Vigivela turns the roles on, in shadow: the evaluator reviews the draft before
// `start` (up to two rounds), the resolver is asked beside the person at `unblock` and `clarify`, the arbiter is asked
// before an autonomous change, and the evaluator judges beside the person at `accept`. A project that accepted the
// earlier text keeps it. Each drill here is one criterion of the design (criterion 1 is a unit test of the text, in
// test/unit/policy.test.ts; criterion 7 is drilled in drill-policy.test.ts and test/unit/format.test.ts).
//
// What stage 5 already drills for any accepted policy is not repeated here: that an executor that does not play a
// role is never called, and that the resolver stays within its share of the tokens (drill-negotiate, drill-resolver,
// drill-arbiter, drill-judge).
//
// The scripted executor plays every role (and the stand-in of Claude Code plays them too): no model, no network.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BlockRecord, DoctorView, OrderStatus } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { parsePolicy } from '../../src/project/policy-file.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService } from '../helpers/harness.ts';
import { BILLING, doneAnswer, proposalAnswer, roleRuns, setupClaude, SUBSCRIPTION, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { decideOk, inState, pendingKind, policy, proposal, report, script, setup as baseSetup, status, submit, until as untilIn, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

// --- The earlier text, as the version before this one shipped it ------------------------------------------------

// Verbatim from `git show 280abe1:src/project/policy-file.ts`: the basic policy that projects accepted until now.
const EARLIER_TEXT = `{
  "schemaVersion": 1,
  "gates": { "start": "shadow", "change": "auto", "resume": "auto" },
  "admission": [
    { "id": "inside-the-project", "writes": ["."], "capabilities": ["workspace.write"], "maxTokens": 400000, "maxAttempts": 4 }
  ],
  "change": { "widenBeside": true, "maxWidenings": 3, "maxRequests": 6 },
  "ceilings": { "orderTokens": 600000, "dailyTokens": 3000000, "ordersPerDay": 20 }
}
`;
// Taken the way the service takes a digest of a text.
const EARLIER_DIGEST = digestOf(EARLIER_TEXT);
const EARLIER_DIGEST_LITERAL = 'sha256:44e09b481e15a425737fd71cbb60c43d7b89fca22c466dbb7469c7a7ef95a9f4';

// The rules as an earlier version stored them: without what has been added since (the evaluator's leave to judge, the
// arbiter, the limits of the roles), which a reader fills in with the defaults.
function earlierRules(): Record<string, unknown> {
  const rules = parsePolicy(EARLIER_TEXT) as unknown as Record<string, Record<string, unknown>>;
  const { acceptance: _acceptance, ...rest } = rules;
  const { arbiter: _arbiter, ...change } = rules.change ?? {};
  const { negotiationRounds: _rounds, resolutionRuns: _runs, resolutionShare: _share, budgetExtension: _extension, ...limits } = rules.limits ?? {};
  return { ...rest, change, limits };
}

// Accept the earlier text as an earlier version did: the service of this version only keeps what was accepted, so the
// row is written while it does not run.
async function acceptEarlier(d: Drill): Promise<void> {
  await d.service.stop();
  const db = new Database(d.sb.dbPath);
  try {
    const project = db.query<{ project_id: string }, []>('SELECT project_id FROM projects').get();
    assert.ok(project, 'the project is registered');
    db.query('INSERT INTO project_policy_sets (set_id, project_id, source, path, digest, rules, accepted_by, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'pol_earlier_basic',
      project.project_id,
      'basic',
      'vigivela:basic-policy',
      EARLIER_DIGEST,
      JSON.stringify(earlierRules()),
      'person:owner',
      '2026-12-01T09:00:00.000Z',
    );
  } finally {
    db.close();
  }
  d.service = await startService(d.sb);
}

async function acceptBasic(d: Pick<Drill, 'sb' | 'project'>): Promise<void> {
  const shown = await policy(d);
  const accepted = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', shown.basic.digest, '--json']);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const view = await policy(d);
  assert.equal(view.accepted?.source, 'basic');
  assert.equal(view.accepted?.digest, shown.basic.digest);
  assert.equal(view.upToDate, true);
}

// --- What a drill with the scripted executor reads --------------------------------------------------------------

const proposalStep = (of: Record<string, unknown>): Record<string, unknown> => ({ respond: 'proposal', proposal: of });
const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const human = (id: string, instructions: string): Record<string, unknown> => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions } });
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });
const use = (callId: string, phase: string, total: number): Record<string, unknown> => ({ callId, phase, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });

type Recorded = { purpose: string; request: Record<string, unknown> };
// A script whose executor keeps every request it is given, and where to read them.
async function recording(scenarios: unknown[]): Promise<{ executorScript: Record<string, unknown>; requests: () => Recorded[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return {
    // A model with one level of effort: the new basic text then has no higher step left, and two reviews in a row that fail
    // the same points stop the work, which is the block these drills ask the roles about.
    executorScript: { ...script(scenarios), record: file, efforts: ['medium'] },
    requests: () =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Recorded)
        : [],
  };
}
const asked = (requests: () => Recorded[], purpose: string): Record<string, unknown>[] => requests().filter((x) => x.purpose === purpose).map((x) => x.request);
const purposes = (requests: () => Recorded[]): string[] => [...new Set(requests().map((x) => x.purpose))].sort();

async function setup(executorScript: Record<string, unknown>, env: Record<string, string> = {}): Promise<Drill> {
  return baseSetup(executorScript, { 'README.md': 'A project.\n', 'out/notes.txt': 'The notes.\n' }, 'project', env);
}

interface Event {
  kind: string;
  actor: string;
  reason: string | null;
  payload: Record<string, unknown> | null;
}
const events = (d: Pick<Drill, 'sb'>, orderId: string): Event[] =>
  queryDb<{ kind: string; actor: string; reason: string | null; payload: string | null }>(d.sb, 'SELECT kind, actor, reason, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => ({ ...e, payload: e.payload ? JSON.parse(e.payload) : null }));
// A login renewal is an event of the attempt, not a step of the negotiation or the work, so the lists of kinds leave it out.
const kindsOf = (d: Pick<Drill, 'sb'>, orderId: string): string[] => events(d, orderId).map((e) => e.kind).filter((k) => k !== 'login_renewal');
const personActs = (d: Pick<Drill, 'sb'>, orderId: string): string[] => events(d, orderId).filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);
interface Call {
  call_id: string;
  purpose: string;
  number: number;
  executor: string;
  outcome: string | null;
  applied_at: string | null;
  input_digest: string;
}
const roleCalls = (d: Pick<Drill, 'sb'>, orderId: string): Call[] => queryDb<Call>(d.sb, 'SELECT call_id, purpose, number, executor, outcome, applied_at, input_digest FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
interface Concluded {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  rule_id: string | null;
  call_id: string | null;
  input_digest: string | null;
  state_version: number | null;
  person_command: string | null;
  agreed: number | null;
}
const concluded = (d: Pick<Drill, 'sb'>, orderId: string): Concluded[] =>
  queryDb<Concluded>(d.sb, 'SELECT gate, mode, decider, verdict, reason, rule_id, call_id, input_digest, state_version, person_command, agreed FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId);
// As `until`, and where it times out the state the order is in, so that a failing drill says what happened.
async function until(d: Pick<Drill, 'sb' | 'project'>, orderId: string, what: string, check: (s: OrderStatus) => boolean): Promise<OrderStatus> {
  try {
    return await untilIn(d, orderId, what, check);
  } catch (error) {
    const s = await status(d, orderId);
    const calls = queryDb<{ purpose: string; outcome: string | null }>(d.sb, 'SELECT purpose, outcome FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
    throw new Error(`${(error as Error).message}\nstate ${s.state} revision ${s.revision} pending ${JSON.stringify(s.pendingDecision)?.slice(0, 500)} waiting ${JSON.stringify(s.waiting)}\nevents ${kindsOf(d, orderId).join(',')}\nrole calls ${JSON.stringify(calls)}\nblocks ${JSON.stringify(s.blocks)?.slice(0, 800)}`);
  }
}
// The criteria of a revision as the agreement holds them.
const criteriaOf = (d: Pick<Drill, 'sb'>, orderId: string, revision = 1): { id: string; check: Record<string, unknown> }[] => {
  const [row] = queryDb<{ work_order: string }>(d.sb, 'SELECT work_order FROM order_revisions WHERE order_id = ? AND revision = ?', orderId, revision);
  return (JSON.parse(row?.work_order ?? '{}') as { criteria: { id: string; check: Record<string, unknown> }[] }).criteria;
};
const at = (list: Concluded[], gate: string): Concluded[] => list.filter((c) => c.gate === gate);
const openBlocks = (s: OrderStatus): BlockRecord[] => s.blocks.filter((b) => b.ending === null);

// Everything a person can read of an order before they decide: its status, its report, its list line and its events.
async function whatAPersonReads(d: Drill, orderId: string): Promise<string> {
  return [
    JSON.stringify(await status(d, orderId)),
    JSON.stringify(await report(d, orderId)),
    (await runCli(d.sb, d.project, ['status', orderId])).stdout,
    (await runCli(d.sb, d.project, ['list', '--json'])).stdout,
    (await runCli(d.sb, d.project, ['list'])).stdout,
    JSON.stringify(events(d, orderId)),
  ].join('\n');
}

// --- The orders of the drills: a draft the evaluator objects to once, a change, a block, and a judgment ------------------

const RESULT = 'out/result.txt';
const EXTRA = 'out/extra.txt';
const BUDGET = { maxTokens: 20_000, maxAttempts: 4 };
const FIRST = 'Name the file the reviewer must read.';
const PROCEDURE = 'Read out/result.txt through the service and judge whether it is polite.';
const INSTRUCTIONS = 'Look at it.';
const REVISED = 'Look at out/result.txt.';
const QUESTION = 'Which file holds the notes?';
const write = (path: string, content: string): { path: string; content: string } => ({ path, content });

const criteria = (instructions: string, more: Record<string, unknown>[] = []): Record<string, unknown>[] => [contains('A', RESULT, 'alpha'), human('H', instructions), ...more];
const deliverables = (...paths: string[]): Record<string, unknown>[] => paths.map((path) => ({ path, description: `The file ${path}.` }));
const draft = (instructions: string): Record<string, unknown> => proposal({ deliverables: deliverables(RESULT), criteria: criteria(instructions), budget: BUDGET });
// The agreement widened by a second file beside the first, with a criterion that reads it.
const wider = (instructions: string): Record<string, unknown> => proposal({ deliverables: deliverables(RESULT, EXTRA), criteria: criteria(instructions, [contains('B', EXTRA, 'done')]), budget: BUDGET });
// A file the change does not lie beside: the rules do not allow it by themselves.
const farther = (instructions: string): Record<string, unknown> => proposal({ deliverables: deliverables(RESULT, 'elsewhere/extra.txt'), criteria: criteria(instructions, [contains('B', 'elsewhere/extra.txt', 'done')]), budget: BUDGET });

// The worker's results: both files, the first with the given text.
const files = (callId: string, total: number, content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write(RESULT, content), write(EXTRA, 'done\n')], usage: [use(callId, 'execution', total)] });
const question = (callId: string): Record<string, unknown> => ({
  respond: 'question',
  question: QUESTION,
  expectedDecision: 'A file path.',
  evidence: ['The request names none.'],
  category: 'fact_about_project',
  usage: [use(callId, 'execution', 200)],
});
const change = (callId: string, proposed: Record<string, unknown>): Record<string, unknown> => ({ respond: 'change', reason: 'The work needs a second note beside the first.', proposal: proposed, usage: [use(callId, 'execution', 210)] });
// What the worker does at each call: at revision 1 it asks to widen the agreement; under revision 2 it fails twice (the
// same criterion, so the work blocks) and then passes. The attempts of an order are counted over all its revisions, and
// the basic policy lets an order have four. Handed the resolver's approach it would leak it into its result.
const worker = (proposed: Record<string, unknown>, passes: Record<string, unknown>): Record<string, unknown>[] => [
  { when: { revision: 1 }, then: change('x2', proposed), else: files('x3', 220, 'one\n') },
  files('x4', 230, 'two\n'),
  { when: { resolutionContains: 'SECRET-APPROACH' }, then: files('x5-leak', 240, 'leaked\n'), else: passes },
];

// The evaluator agrees to the contract, writing how it will judge H.
const agreeing = (usage: Record<string, unknown>[] = []): Record<string, unknown> => ({ respond: 'agree', procedures: [{ criterionId: 'H', procedure: PROCEDURE }], usage });
const objecting = (mustSay: string, usage: Record<string, unknown>[] = []): Record<string, unknown> => ({ respond: 'object', objections: [{ field: 'criteria', mustSay }], usage });
const allowing = (usage: Record<string, unknown>[] = []): Record<string, unknown> => ({ respond: 'decision', verdict: 'allow', rules: ['change.widenBeside'], reason: 'ARBITER-WHY it adds one file beside the first.', usage });
const judging = (usage: Record<string, unknown>[] = []): Record<string, unknown> => ({
  respond: 'verdicts',
  run: [['cat', RESULT]],
  verdicts: [{ criterionId: 'H', verdict: 'pass', cite: true, note: 'JUDGE-NOTE it is polite.' }],
  usage,
});
const answering = (usage: Record<string, unknown>[] = []): Record<string, unknown> => ({ respond: 'answer', answer: 'SECRET-ANSWER out/notes.txt', assumed: false, evidence: ['SECRET-EVIDENCE out/notes.txt names it.'], usage });
const approach = (usage: Record<string, unknown>[] = []): Record<string, unknown> => ({ respond: 'approach', approach: 'SECRET-APPROACH write the word alpha into out/result.txt.', evidence: ['SECRET-EVIDENCE criterion A reads it.'], usage });

// The order that meets every place a role may be asked but a question: a draft the evaluator objects to once (and then
// agrees to), an autonomous change, a block, and a criterion only a judgment can settle.
function scenario(match: string, over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    match,
    intake: [
      { respond: 'proposal', proposal: draft(INSTRUCTIONS), usage: [use('i1', 'intake', 100)] },
      { when: { objectionContains: FIRST }, then: { respond: 'proposal', proposal: draft(REVISED), usage: [use('i2', 'intake', 110)] }, else: { respond: 'error', message: 'no objection reached the worker', retryable: false } },
    ],
    negotiate: [objecting(FIRST, [tokens('n1', 10)]), agreeing([tokens('n2', 20)])],
    resolve: [approach([tokens('r1', 40)])],
    arbitrate: [allowing([tokens('a1', 50)])],
    judge: [judging([tokens('j1', 25)])],
    execute: worker(wider(REVISED), files('x5', 240, 'alpha\n')),
    ...over,
  };
}
// Everything that order spends, call by call.
const SPENT = { intake: 100 + 110, negotiation: 10 + 20, resolution: 40, arbitration: 50, evaluation: 25, work: 210 + 220 + 230 + 240 };

const asRule = (d: Drill, orderId: string): string[] => concluded(d, orderId).map((c) => `${c.gate}:${c.mode}:${c.decider}:${c.verdict}`);

// --- Criterion 2: the new text is offered; the earlier digest is refused -------------------------------------------

test('criterion 2: a project with no policy file is offered the new text and its digest; the earlier digest is refused at policy accept --basic and nothing is accepted; the new digest is', async () => {
  assert.equal(EARLIER_DIGEST, EARLIER_DIGEST_LITERAL, 'the earlier text is transcribed as it was');
  const d = await setup(script([]));
  const shown = await policy(d);
  assert.equal(shown.accepted, null);
  assert.deepEqual(shown.file, { status: 'missing' });
  assert.match(shown.basic.digest, /^sha256:[0-9a-f]{64}$/);
  assert.notEqual(shown.basic.digest, EARLIER_DIGEST, 'the new text has a digest of its own');
  assert.equal(shown.basic.rules.change.arbiter, true);
  assert.equal(shown.basic.rules.limits.negotiationRounds, 2);
  const text = (await runCli(d.sb, d.project, ['policy'])).stdout;
  assert.match(text, /^No policy is accepted: every gate is a person's\.$/m);
  assert.ok(text.includes(`To accept it: vigivela policy accept --basic --digest ${shown.basic.digest}`), text);
  assert.equal(text.includes(EARLIER_DIGEST), false, 'the earlier text is not offered');

  // The digest of the earlier text is not the one shown: refused as any other digest, and nothing is accepted.
  const refused = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', EARLIER_DIGEST, '--json']);
  assert.equal(refused.code, EXIT.conflict, refused.stdout + refused.stderr);
  const error = refused.json<{ error: { code: string; message: string } }>().error;
  assert.equal(error.code, 'policy_changed');
  assert.ok(error.message.includes(shown.basic.digest) && error.message.includes(EARLIER_DIGEST), error.message);
  assert.equal((await policy(d)).accepted, null);
  assert.deepEqual(queryDb(d.sb, 'SELECT set_id FROM project_policy_sets'), []);

  const accepted = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', shown.basic.digest, '--json']);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const view = await policy(d);
  assert.deepEqual([view.accepted?.source, view.accepted?.path, view.accepted?.digest, view.upToDate], ['basic', 'vigivela:basic-policy', shown.basic.digest, true]);
  assert.equal(view.accepted?.rules.change.arbiter, true);
});

// --- Criteria 3 and 4: an owner who accepted the earlier text keeps it, is told of the new one and can take it -------

// The scripts of the orders, for an executor that plays every role: a role asked anywhere would be answered. Under the
// earlier text nobody negotiates the draft, so the worker's draft and its change keep its own words.
async function playingEveryRole(): Promise<Awaited<ReturnType<typeof recording>>> {
  const asking = { when: { answerContains: 'the person says' }, then: { respond: 'artifacts', files: [write('out/q.txt', 'alpha\n')] }, else: question('q1') };
  return recording([
    scenario('Earlier flow', { intake: [{ respond: 'proposal', proposal: draft(INSTRUCTIONS) }], execute: worker(wider(INSTRUCTIONS), files('x5', 240, 'alpha\n')) }),
    scenario('Earlier question flow', {
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliverables('out/q.txt'), criteria: [contains('A', 'out/q.txt', 'alpha')], budget: BUDGET }) }],
      execute: [asking, asking],
    }),
  ]);
}

test('criterion 3: the project that accepted the earlier basic text keeps it with a wall and an executor that plays every role: the rules in force have no role, the digest in force is the earlier one, and an order is worked to its close with no role asked', async () => {
  const { executorScript, requests } = await playingEveryRole();
  const d = await setup(executorScript);
  await acceptEarlier(d);
  const shown = await policy(d);
  assert.equal(shown.wallInForce, true, 'a wall is in force');
  // The rules in force, read through the service as the owner's earlier acceptance left them.
  const accepted = shown.accepted;
  assert.deepEqual([accepted?.source, accepted?.path, accepted?.digest], ['basic', 'vigivela:basic-policy', EARLIER_DIGEST]);
  assert.equal(accepted?.rules.change.arbiter, false);
  assert.equal(accepted?.rules.limits.resolutionRuns, 0);
  assert.equal(accepted?.rules.limits.negotiationRounds, 0);
  assert.equal(accepted?.rules.acceptance.evaluatorMayJudge, false);
  assert.equal(accepted?.rules.gates.unblock, 'person');
  assert.equal(accepted?.rules.gates.clarify, 'person');
  assert.equal(accepted?.rules.gates.accept, 'person');
  assert.equal(shown.upToDate, false, 'the basic policy of this version differs from the accepted one');
  const text = (await runCli(d.sb, d.project, ['policy'])).stdout;
  assert.ok(text.includes(`Accepted ${EARLIER_DIGEST} by person:owner`), text);
  assert.ok(text.includes('  roles:     no negotiation before work; the resolver is never asked; no budget raised by rule'), text);
  assert.ok(text.includes('  evaluator: does not judge: a person judges every criterion that needs a judgment'), text);

  // A question the worker asks is a person's to answer: no resolver is asked.
  const questioned = await submit(d, 'Earlier question flow: write the result');
  await decideOk(d, 'approve', questioned, (await until(d, questioned, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const asking = await until(d, questioned, 'the question', pendingKind('answer_question'));
  assert.deepEqual(openBlocks(asking).map((b) => b.steps.map((s) => s.what).at(-1)), ["The clarify gate is a person's under the accepted policy. A person answers."]);
  await decideOk(d, 'reply', questioned, asking.stateVersion, 'the person says out/notes.txt');
  assert.equal((await until(d, questioned, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(roleCalls(d, questioned), []);

  // An order is worked to its close; each decision is a person's, and no role is asked anywhere.
  const orderId = await submit(d, 'Earlier flow: write the result');
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  assert.equal(proposed.waiting?.detail.includes('evaluator'), false, proposed.waiting?.detail);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  // The change is made by the rule alone (a revision 2 with a grant of the standing policy), and the work then blocks.
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.revision, 2);
  assert.deepEqual(blocked.pendingDecision?.kind === 'resolve_block' ? blocked.pendingDecision.commands : null, ['retry', 'fail', 'cancel'], JSON.stringify([blocked.waiting, blocked.blocks]));
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', orderId, judging.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  assert.deepEqual(roleCalls(d, orderId), [], 'no role call is on record');
  assert.deepEqual(purposes(requests), ['execute', 'intake'], 'the executor was asked for the work and nothing else');
  assert.deepEqual(asRule(d, questioned), ['start:shadow:rule:allow']);
  assert.deepEqual(asRule(d, orderId), ['start:shadow:rule:allow', 'change:auto:rule:allow'], JSON.stringify(concluded(d, orderId).map((c) => c.reason)));
  assert.equal(kindsOf(d, orderId).some((k) => ['negotiation_requested', 'arbitration_requested', 'resolution_requested'].includes(k)), false, kindsOf(d, orderId).join(','));
  assert.deepEqual(personActs(d, orderId), ['approval', 'retry', 'approval']);
  assert.deepEqual(queryDb(d.sb, 'SELECT purpose FROM role_calls'), [], 'no role call is on record for any order of the project');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.usage.byPhase.negotiation.calls, 0);
  assert.deepEqual(r?.usage.byPhase.resolution.calls, 0);
  assert.deepEqual(r?.usage.byPhase.arbitration.calls, 0);
  assert.deepEqual(r?.usage.byPhase.evaluation.calls, 0);
  // The earlier text is still the one in force at the end.
  assert.equal((await policy(d)).accepted?.digest, EARLIER_DIGEST);
});

// An order without a token limit, as an executor has none unless its owner sets one, that widens twice beside what it
// delivers. Every criterion is a tool check, so nobody is asked to judge at `accept`.
const UNLIMITED = { maxTokens: null, maxAttempts: 4 };
const MORE = 'out/more.txt';
const unbounded = (...paths: string[]): Record<string, unknown> =>
  proposal({ deliverables: deliverables(...paths), criteria: paths.map((path, i) => contains(String.fromCharCode(65 + i), path, 'done')), budget: UNLIMITED });
const UNBOUNDED_FLOW = {
  match: 'Unbounded flow',
  intake: [{ respond: 'proposal', proposal: unbounded(RESULT) }],
  // The first call of each revision (the steps of the work are counted again for each revision): it asks to widen at
  // revisions 1 and 2, and delivers at revision 3.
  execute: [
    {
      when: { revision: 1 },
      then: change('u1', unbounded(RESULT, EXTRA)),
      else: { when: { revision: 2 }, then: change('u2', unbounded(RESULT, EXTRA, MORE)), else: { respond: 'artifacts', files: [RESULT, EXTRA, MORE].map((path) => write(path, 'done\n')) } },
    },
  ],
  arbitrate: [allowing()],
};

test('criterion 4: the same project is told of the new basic policy and can take it: policy says it differs and offers it, doctor names the policy as attention, and after policy accept --basic the new rules are in force and decide the next gate of an open order without a token limit, whose earlier widening the earlier text left to a person', async () => {
  const d = await setup(script([UNBOUNDED_FLOW]));
  await acceptEarlier(d);

  // Under the earlier text, which names a token limit in its rule, an order without one is a person's at every gate.
  const orderId = await submit(d, 'Unbounded flow: write the result');
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const asked = await until(d, orderId, 'the first widening', pendingKind('approve_change'));
  const noLimit = 'No admission rule covers the order (inside-the-project: the order has no token limit).';
  assert.ok(asked.waiting?.detail.includes(`The rules did not allow it by themselves: ${noLimit}`), asked.waiting?.detail);
  assert.equal(asked.revision, 1);

  const shown = await policy(d);
  const text = (await runCli(d.sb, d.project, ['policy'])).stdout;
  assert.ok(text.includes(`The basic policy of this version is ${shown.basic.digest}, which differs from the accepted one; the accepted one stays in force until you accept it:`), text);
  assert.ok(text.includes(`To accept it: vigivela policy accept --basic --digest ${shown.basic.digest}`), text);
  assert.notEqual(shown.basic.digest, EARLIER_DIGEST);
  // What it offers is the new text: its roles are named in the lines under the offer.
  const offered = text.slice(text.indexOf('which differs from the accepted one'));
  assert.ok(offered.includes('  arbiter:   a change the rules allow is put to the arbiter first'), offered);
  assert.ok(offered.includes('  roles:     2 round(s) of negotiation before work; the resolver asked up to 2 time(s) an order'), offered);

  const doctor = (await runCli(d.sb, d.project, ['doctor', '--json'])).json<DoctorView>();
  const finding = doctor.findings.find((f) => f.check === 'policy');
  assert.equal(finding?.level, 'attention');
  assert.match(finding?.summary ?? '', /The policy changed since it was accepted; the accepted copy is still the one in force\./);
  assert.match(finding?.remedy ?? '', /vigivela policy/);

  // The earlier text stays in force until the owner accepts the new digest; then the new rules are.
  assert.equal(shown.accepted?.digest, EARLIER_DIGEST);
  assert.equal(shown.accepted?.rules.change.arbiter, false);
  const accepted = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', shown.basic.digest, '--json']);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const now = await policy(d);
  assert.deepEqual([now.accepted?.source, now.accepted?.digest, now.upToDate], ['basic', shown.basic.digest, true]);
  assert.deepEqual(now.accepted?.rules, shown.basic.rules);
  assert.equal(now.accepted?.rules.change.arbiter, true);
  assert.equal(now.accepted?.rules.limits.negotiationRounds, 2);
  assert.equal(now.accepted?.rules.limits.resolutionRuns, 2);
  assert.equal(now.accepted?.rules.acceptance.evaluatorMayJudge, true);
  assert.equal(now.accepted?.rules.gates.accept, 'shadow');
  const doctorAfter = (await runCli(d.sb, d.project, ['doctor', '--json'])).json<DoctorView>();
  assert.equal(doctorAfter.findings.find((f) => f.check === 'policy')?.level, 'ok');
  // Both acceptances are on record, the earlier below the new.
  assert.deepEqual(queryDb<{ digest: string }>(d.sb, 'SELECT digest FROM project_policy_sets ORDER BY rowid').map((r) => r.digest), [EARLIER_DIGEST, shown.basic.digest]);

  // The widening that was waiting stays the person's; the order's next widening is decided by the new text, which
  // names no token limit: the rules allow it, the arbiter is asked first, and the service makes it by itself.
  const still = await until(d, orderId, 'still the first widening', pendingKind('approve_change'));
  assert.equal(still.stateVersion, asked.stateVersion);
  await decideOk(d, 'approve', orderId, still.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 3);
  assert.deepEqual(
    queryDb<{ gate: string; mode: string; decider: string; verdict: string; reason: string; policy_digest: string }>(d.sb, 'SELECT gate, mode, decider, verdict, reason, policy_digest FROM system_decisions WHERE order_id = ? ORDER BY rowid', orderId).map((c) => [
      c.gate,
      c.mode,
      c.decider,
      c.verdict,
      c.policy_digest,
      c.verdict === 'escalate' ? c.reason : c.reason.endsWith(' The arbiter allowed it: ARBITER-WHY it adds one file beside the first.'),
    ]),
    [
      ['start', 'shadow', 'rule', 'escalate', EARLIER_DIGEST, noLimit],
      ['change', 'auto', 'rule', 'escalate', EARLIER_DIGEST, noLimit],
      ['change', 'auto', 'arbiter:scripted:default', 'allow', shown.basic.digest, true],
    ],
  );
  assert.deepEqual(
    queryDb<{ revision: number; policy: string; rule_id: string | null; policy_digest: string | null }>(d.sb, 'SELECT revision, policy, rule_id, policy_digest FROM authorizations WHERE order_id = ? ORDER BY revision', orderId).map((g) => [
      g.revision,
      g.policy,
      g.rule_id,
      g.policy_digest,
    ]),
    [
      [1, 'explicit_approval', null, null],
      [2, 'explicit_approval', null, null],
      [3, 'standing_policy', 'inside-the-project', shown.basic.digest],
    ],
  );
  assert.deepEqual(events(d, orderId).filter((e) => e.actor.startsWith('person:')).map((e) => [e.kind, e.payload?.approved]), [['approval', 'revision'], ['approval', 'change']]);
});

// --- Criterion 5: each role at work under the new basic policy, with the scripted executor -------------------------------

test('criterion 5 (scripted executor): the evaluator reviews the draft and the worker revises it; the person reads its procedure; the resolver is asked beside the person at clarify and unblock and its answers reach no one; the arbiter allows an autonomous change; the evaluator judges at accept and cites a recorded run; every conclusion stands beside the person\'s decision and every call is counted; and a model named for the planning that is not to be had is passed over for the usual one, using no attempt and no run, told once in the order and in its report', async () => {
  const limit = { respond: 'unavailable', reason: 'quota', detail: 'You hit your Sonnet limit.', passes: { until: null }, notOffered: true, usage: [{ ...use('p1', 'intake', 5), models: [{ model: 'planner-in-full', outputTokens: 5 }, { model: 'small', outputTokens: 1 }] }] };
  // The second is in no limit's words: only the record of it keeps such a call out of the resolver's runs.
  const refused = { respond: 'error', message: 'No such model.', notOffered: true };
  const lacking = (step: Record<string, unknown>, then: Record<string, unknown> = limit): Record<string, unknown> => ({ when: { model: 'planner' }, then, else: step });
  const wanted = proposal({ deliverables: deliverables(RESULT), criteria: [contains('A', RESULT, 'alpha')], budget: BUDGET });
  const made = (text: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write(RESULT, `${text}\n`)] });
  const { executorScript, requests } = await recording([
    scenario('Basic flow'),
    { match: 'At the draft', intake: [lacking(proposalStep(wanted)), lacking(proposalStep(wanted))], negotiate: [{ respond: 'agree' }], execute: [made('alpha')] },
    // The planner writes the draft, and is not to be had when the work has stopped and the resolver is asked.
    { match: 'At the block', intake: [proposalStep(wanted)], negotiate: [{ respond: 'agree' }], resolve: [lacking(approach(), refused), lacking(approach(), refused), approach()], execute: [made('one'), made('two'), made('three')] },
    // It drafts, and is not to be had for the review of the draft; or it reviews, and is not to be had for the change.
    scenario('At the review', { negotiate: [lacking(objecting(FIRST), refused), lacking(objecting(FIRST), refused), agreeing()] }),
    scenario('At the change', { arbitrate: [lacking(allowing(), refused), lacking(allowing(), refused)] }),
  ]);
  // A model is named for the planning, so that each call is seen to go to the one it is meant for. The first answer of an
  // order's intake is left unapplied once, as a service that stopped between record and event would leave it.
  const d = await setup({ ...executorScript, model: 'usual', planning: 'planner' }, { VIGIVELA_TEST_FAULT: 'intake_apply_error,errors_once', VIGIVELA_TEST_TIMES: 'second_try_ms=200' });
  await acceptBasic(d);
  const orderId = await submit(d, 'Basic flow: write the result');

  // --- The evaluator reviews the draft before `start`; the worker revises it; the person reads what it wrote ---
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  assert.deepEqual(kindsOf(d, orderId).slice(0, 5), ['intake_started', 'negotiation_requested', 'objections_raised', 'negotiation_requested', 'contract_proposed']);
  assert.equal(kindsOf(d, orderId).includes('admitted'), false, 'the person approves it: shadow does not start it');
  const negotiation = roleCalls(d, orderId).filter((c) => c.purpose === 'negotiate');
  assert.deepEqual(negotiation.map((c) => [c.number, c.executor, c.outcome, c.applied_at !== null]), [[1, 'scripted', 'object', true], [2, 'scripted', 'agree', true]]);
  // An objection makes the worker revise: the second intake was handed it, and the draft in force is the revised one.
  const intakes = asked(requests, 'intake');
  assert.deepEqual(intakes.map((x) => x.objections), [[], [{ field: 'criteria', mustSay: FIRST }]]);
  const reviewed = asked(requests, 'negotiate') as { round: number; rounds: number; draft: { criteria: { check: { instructions?: string } }[] } }[];
  assert.deepEqual(reviewed.map((x) => [x.round, x.rounds, x.draft.criteria[1]?.check.instructions]), [[1, 2, INSTRUCTIONS], [2, 2, REVISED]]);
  // The person approving the draft reads the evaluator's procedure in the criteria and that the evaluator agreed.
  const text = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.ok(text.includes(`the evaluator's procedure: ${PROCEDURE}`), text);
  assert.deepEqual(criteriaOf(d, orderId).find((c) => c.id === 'H')?.check, { kind: 'human', instructions: REVISED, procedure: PROCEDURE });
  assert.ok(proposed.waiting?.detail.includes('The evaluator agreed to the contract (round 2 of 2).'), proposed.waiting?.detail);
  // The `start` conclusion is `allow` only with the evaluator's agreement, and it is the agreeing call's.
  const [start] = at(concluded(d, orderId), 'start');
  assert.deepEqual([start?.mode, start?.decider, start?.verdict, start?.rule_id, start?.call_id, start?.input_digest], ['shadow', 'rule', 'allow', 'inside-the-project', negotiation[1]?.call_id, negotiation[1]?.input_digest]);
  assert.ok(start?.reason.endsWith(' The evaluator agreed to the contract (round 2 of 2).'), start?.reason);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  // --- The arbiter before the autonomous change; the worker's work under revision 2 fails twice and the work blocks ---
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.revision, 2, 'the change was made');
  assert.equal(blocked.waiting?.cause, 'no_progress');
  const k = kindsOf(d, orderId);
  assert.deepEqual(k.slice(k.indexOf('arbitration_requested'), k.indexOf('arbitration_requested') + 2), ['arbitration_requested', 'change_admitted']);
  assert.deepEqual(roleCalls(d, orderId).filter((c) => c.purpose === 'arbitrate').map((c) => [c.outcome, c.applied_at !== null]), [['decision', true]]);
  assert.equal(asked(requests, 'arbitrate').length, 1);
  const [changed] = at(concluded(d, orderId), 'change');
  assert.deepEqual([changed?.mode, changed?.decider, changed?.verdict, changed?.rule_id], ['auto', 'arbiter:scripted:planner', 'allow', 'inside-the-project']);
  assert.ok(changed?.reason.endsWith(' The arbiter allowed it: ARBITER-WHY it adds one file beside the first.'), changed?.reason);

  // --- The resolver at `unblock`: asked beside the person; the person decides; its approach reaches no one ---
  assert.deepEqual(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').map((c) => [c.number, c.outcome, c.applied_at !== null]), [[1, 'approach', true]]);
  assert.deepEqual(blocked.pendingDecision?.kind === 'resolve_block' ? blocked.pendingDecision.commands : null, ['retry', 'fail', 'cancel']);
  const duringBlock = await whatAPersonReads(d, orderId);
  for (const hidden of ['SECRET-APPROACH', 'SECRET-EVIDENCE']) assert.equal(duringBlock.includes(hidden), false, `${hidden} is shown before the person decided`);
  assert.deepEqual(at(concluded(d, orderId), 'unblock').map((c) => [c.mode, c.decider, c.verdict, c.state_version, c.person_command]), [['shadow', 'resolver:scripted:planner', 'allow', blocked.stateVersion, null]]);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);

  // --- The evaluator judges at `accept` beside the person, and its pass cites a run the service recorded ---
  const waiting = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.deepEqual(waiting.pendingDecision?.kind === 'judge_criteria' ? waiting.pendingDecision.criteria : null, ['H']);
  const judgeCalls = roleCalls(d, orderId).filter((c) => c.purpose === 'judge');
  assert.deepEqual(judgeCalls.map((c) => [c.outcome, c.applied_at !== null]), [['verdicts', true]]);
  const runs = queryDb<{ run_id: string; criterion_id: string; check_name: string; outcome: string | null; role_call_id: string | null; argv: string | null }>(d.sb, "SELECT run_id, criterion_id, check_name, outcome, role_call_id, argv FROM check_runs WHERE order_id = ? AND check_name = 'evaluator' ORDER BY rowid", orderId);
  assert.deepEqual(runs.map((r) => [r.outcome, r.role_call_id, JSON.parse(r.argv ?? '[]')]), [['completed', judgeCalls[0]?.call_id, ['cat', RESULT]]]);
  const [accept] = at(concluded(d, orderId), 'accept');
  assert.deepEqual([accept?.mode, accept?.decider, accept?.verdict, accept?.call_id, accept?.state_version], ['shadow', 'evaluator:scripted:usual', 'allow', judgeCalls[0]?.call_id, waiting.stateVersion]);
  assert.equal(accept?.reason, 'The evaluator judged every criterion left to a judgment: H pass (1 run(s))');
  // The review is as with the gate at person: H is pending and a person's, with nothing of the evaluator's.
  const h = waiting.latestReview?.criteria.find((c) => c.criterionId === 'H');
  assert.deepEqual([h?.result, h?.reviewer, h?.evidence], ['pending', 'person', null]);
  assert.equal((await whatAPersonReads(d, orderId)).includes('JUDGE-NOTE'), false, 'the evaluator\'s note is not shown before the person judged');
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // --- Beside the person's decisions in the report, and counted in the order's tokens ---
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
    [
      ['start', 'shadow', 'allow', 'approve', true],
      ['unblock', 'shadow', 'allow', 'retry', true],
      ['accept', 'shadow', 'allow', 'approve', true],
    ],
  );
  assert.deepEqual(
    r?.autonomy?.decisions.map((x) => [x.gate, x.mode, x.decider, x.verdict]),
    [['change', 'auto', 'arbiter:scripted:planner', 'allow']],
  );
  assert.deepEqual(personActs(d, orderId), ['approval', 'retry', 'approval']);
  const usage = r?.usage;
  assert.deepEqual(usage?.byPhase.negotiation, { calls: 2, measuredCalls: 2, knownTokens: SPENT.negotiation });
  assert.deepEqual(usage?.byPhase.resolution, { calls: 1, measuredCalls: 1, knownTokens: SPENT.resolution });
  assert.deepEqual(usage?.byPhase.arbitration, { calls: 1, measuredCalls: 1, knownTokens: SPENT.arbitration });
  assert.deepEqual(usage?.byPhase.evaluation, { calls: 1, measuredCalls: 1, knownTokens: SPENT.evaluation });
  assert.equal(usage?.totalTokens, SPENT.intake + SPENT.negotiation + SPENT.resolution + SPENT.arbitration + SPENT.evaluation + SPENT.work, 'the roles\' tokens are in the order\'s total');
  const rows = queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE order_id = ? AND role_call_id IS NOT NULL', orderId);
  assert.equal(rows[0]?.n, 5, 'every role call has its usage on the order');

  // What settled the work went to the planning's model, the work and the look at its result to the usual one.
  const models = (table: string): [string, string | null][] => queryDb<{ purpose: string; model: string | null }>(d.sb, `SELECT purpose, model FROM ${table} WHERE order_id = ? ORDER BY rowid`, orderId).map((c) => [c.purpose, c.model]);
  assert.deepEqual([...new Set(models('attempts').map(String))].sort(), ['execute,usual', 'intake,planner']);
  assert.deepEqual([...new Set(models('role_calls').map(String))].sort(), ['arbitrate,planner', 'judge,usual', 'negotiate,planner', 'resolve,planner']);

  // What the worker was given is the person's, never the resolver's.
  const executions = asked(requests, 'execute');
  assert.ok(executions.every((x) => x.priorResolution === null), 'the resolver\'s approach was never handed on');
  assert.ok(executions.every((x) => (x.answers as unknown[]).length === 0), 'the resolver gave the worker no answer');
  assert.equal(JSON.stringify(executions).includes('SECRET-'), false);
  assert.equal(JSON.stringify(executions).includes('JUDGE-NOTE'), false);

  // --- A model named for the planning that is not to be had stops nothing: the usual one is asked at once and for the
  // rest of the order. The words of such a refusal may be a limit's too, and the model's wins: the order waits for nothing.
  {
    const ended = (orderId: string): unknown[] => events(d, orderId).filter((e) => e.kind === 'other_model_ended').map((e) => [e.payload?.use, e.payload?.model, e.payload?.step]);
    const modelsOf = (table: string, purpose: string, orderId: string): (string | null)[] => queryDb<{ model: string | null }>(d.sb, `SELECT model FROM ${table} WHERE order_id = ? AND purpose = ? ORDER BY rowid`, orderId, purpose).map((c) => c.model);

    const first = await submit(d, 'At the draft: write the result');
    const proposed = await until(d, first, 'the draft', pendingKind('approve_revision'));
    assert.deepEqual(ended(first), [['planning', 'planner', 'intake']]);
    // It had begun: what the program reported stands on the attempt, and the event names what the owner named.
    assert.deepEqual([modelsOf('attempts', 'intake', first).length, modelsOf('attempts', 'intake', first)[1], modelsOf('role_calls', 'negotiate', first)], [2, 'usual', ['usual']]);
    assert.match(modelsOf('attempts', 'intake', first)[0] ?? '', /planner-in-full/);
    assert.equal(kindsOf(d, first).includes('executor_unavailable'), false, 'the order waited for no limit');
    await decideOk(d, 'approve', first, proposed.stateVersion);
    assert.equal((await until(d, first, 'closure', inState('closed'))).outcome, 'succeeded');
    assert.equal(modelsOf('attempts', 'execute', first).length, 1);
    const r = (await report(d, first)).report;
    assert.deepEqual(r?.modelsNotToBeHad, [{ use: 'planning', model: 'planner', reason: 'You hit your Sonnet limit.' }]);
    const told = (await runCli(d.sb, d.project, ['report', first])).stdout;
    assert.match(told, /The model planner, named for the planning, was not to be had, so the usual model was asked instead\. You hit your Sonnet limit\./);

    const second = await submit(d, 'At the block: write the result');
    const agreed = await until(d, second, 'the draft', pendingKind('approve_revision'));
    assert.deepEqual([ended(second), modelsOf('attempts', 'intake', second)], [[], ['planner']]);
    await decideOk(d, 'approve', second, agreed.stateVersion);
    const blocked = await until(d, second, 'the block', inState('blocked'));
    assert.deepEqual(ended(second), [['planning', 'planner', 'resolve']]);
    assert.deepEqual(modelsOf('role_calls', 'resolve', second), ['planner', 'usual']);
    // The refused call was no run: the next block has the second of the two.
    await decideOk(d, 'retry', second, blocked.stateVersion);
    await until(d, second, 'the next block', (s) => s.state === 'blocked' && s.stateVersion > blocked.stateVersion);
    assert.deepEqual(events(d, second).filter((e) => e.kind === 'resolution_requested').map((e) => e.payload?.run), [1, 2]);

    const third = await submit(d, 'At the review: write the result');
    await until(d, third, 'the draft', pendingKind('approve_revision'));
    assert.deepEqual([ended(third), modelsOf('role_calls', 'negotiate', third), modelsOf('attempts', 'intake', third)], [[['planning', 'planner', 'negotiate']], ['planner', 'usual', 'usual'], ['planner', 'usual']]);
    assert.deepEqual(asked(requests, 'negotiate').filter((x) => x.orderId === third).map((x) => x.round), [1, 1, 2], 'the refused call was no round');

    const fourth = await submit(d, 'At the change: write the result');
    await decideOk(d, 'approve', fourth, (await until(d, fourth, 'the draft', pendingKind('approve_revision'))).stateVersion);
    assert.equal((await until(d, fourth, 'the block', inState('blocked'))).revision, 2, 'the change was made');
    assert.deepEqual([ended(fourth), modelsOf('role_calls', 'arbitrate', fourth), modelsOf('role_calls', 'resolve', fourth)], [[['planning', 'planner', 'arbitrate']], ['planner', 'usual'], ['usual']]);
  }
});

test('criterion 5 (scripted executor): where the evaluator still objects at the cap of two rounds the person approving the draft reads the objections left, and the start conclusion is not an allow', async () => {
  const SECOND = 'Say what is left out.';
  const { executorScript, requests } = await recording([
    scenario('Cap flow', {
      intake: [
        { respond: 'proposal', proposal: draft(INSTRUCTIONS) },
        { when: { objectionContains: FIRST }, then: { respond: 'proposal', proposal: draft(REVISED) }, else: { respond: 'error', message: 'no objection reached the worker', retryable: false } },
      ],
      negotiate: [objecting(FIRST), objecting(SECOND)],
    }),
  ]);
  const d = await setup(executorScript);
  await acceptBasic(d);
  const orderId = await submit(d, 'Cap flow: write the result');
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  // Two rounds and no more: the second objection is not handed to the worker.
  assert.deepEqual(roleCalls(d, orderId).map((c) => [c.purpose, c.outcome]), [['negotiate', 'object'], ['negotiate', 'object']]);
  assert.equal(asked(requests, 'intake').length, 2);
  assert.deepEqual(kindsOf(d, orderId).slice(0, 5), ['intake_started', 'negotiation_requested', 'objections_raised', 'negotiation_requested', 'contract_proposed']);
  const sentence = `The evaluator still objects after 2 round(s): criteria: ${SECOND}`;
  assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict, c.call_id, c.reason]),
    [['start', 'shadow', 'rule', 'escalate', null, `The evaluator did not agree to the contract: ${sentence}`]],
  );
  assert.equal(kindsOf(d, orderId).includes('admitted'), false);
  // The person decides; the agreement holds no procedure the evaluator did not write.
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.deepEqual(criteriaOf(d, orderId).find((c) => c.id === 'H')?.check, { kind: 'human', instructions: REVISED });
  assert.deepEqual(concluded(d, orderId).map((c) => [c.person_command, c.agreed]), [['approve', null]]);
});

// A question of the worker that the project could answer.
const ask = (n: number): Record<string, unknown> => ({
  respond: 'question',
  question: `Question ${n}: which file holds the notes?`,
  expectedDecision: 'A file path.',
  evidence: ['The request names none.'],
  category: 'fact_about_project',
});
const questionN = (n: number) => (s: OrderStatus): boolean => s.pendingDecision?.kind === 'answer_question' && (s.pendingDecision as { question: string }).question.startsWith(`Question ${n}:`);
const CAP = 'The resolver was asked 2 time(s) for this order, which is the cap (limits.resolutionRuns). A person answers.';

test('criterion 5 (scripted executor): the resolver is asked beside the person at clarify, and its answer reaches neither the person before they answered nor the worker; after two runs the next question goes to a person and no resolver is asked', async () => {
  // The worker asks the next question once the one before was answered by a person, and passes after the third.
  const step: Record<string, unknown> = {
    when: { answerContains: 'ANS3' },
    then: { respond: 'artifacts', files: [write(RESULT, 'alpha\n'), write(EXTRA, 'done\n')] },
    else: { when: { answerContains: 'ANS2' }, then: ask(3), else: { when: { answerContains: 'ANS1' }, then: ask(2), else: ask(1) } },
  };
  const { executorScript, requests } = await recording([
    scenario('Run cap flow', {
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliverables(RESULT, EXTRA), criteria: [contains('A', RESULT, 'alpha'), contains('B', EXTRA, 'done')], budget: BUDGET }) }],
      negotiate: [{ respond: 'agree', procedures: [], needsPerson: [] }],
      resolve: [answering([tokens('r1', 30)]), answering([tokens('r2', 31)]), { respond: 'approach', approach: 'SECRET-APPROACH never asked.' }],
      execute: [step, step, step, step],
      judge: [],
      arbitrate: [],
    }),
  ]);
  const d = await setup(executorScript);
  await acceptBasic(d);
  const orderId = await submit(d, 'Run cap flow: write the result');
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the draft', pendingKind('approve_revision'))).stateVersion);
  for (const n of [1, 2]) {
    const waiting = await until(d, orderId, `question ${n}`, questionN(n));
    // The resolver was asked beside the person, and the order waits for the person all the same.
    assert.deepEqual(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').map((c) => [c.number, c.outcome, c.applied_at !== null]), Array.from({ length: n }, (_, i) => [i + 1, 'answer', true]));
    const clarify = at(concluded(d, orderId), 'clarify');
    assert.deepEqual(clarify.map((c) => [c.mode, c.decider, c.verdict, c.person_command]), [...Array.from({ length: n - 1 }, () => ['shadow', 'resolver:scripted:default', 'allow', 'reply']), ['shadow', 'resolver:scripted:default', 'allow', null]]);
    assert.equal(clarify.at(-1)?.state_version, waiting.stateVersion, 'the conclusion waits at the state the person decides');
    assert.deepEqual(openBlocks(waiting).map((b) => b.steps.map((st) => st.what)), [[`A resolver is asked beside the person (the clarify gate is in shadow, run ${n} of 2). What it concludes is recorded and shown once a person decided.`, 'A person answers.']]);
    const shown = await whatAPersonReads(d, orderId);
    for (const hidden of ['SECRET-ANSWER', 'SECRET-EVIDENCE']) assert.equal(shown.includes(hidden), false, `${hidden} is shown before the person answered question ${n}`);
    await decideOk(d, 'reply', orderId, waiting.stateVersion, `ANS${n}`);
  }
  // The third question: the two runs are used, so a person answers with the cap's sentence and no resolver is asked.
  const third = await until(d, orderId, 'question 3', questionN(3));
  assert.deepEqual(openBlocks(third).map((b) => b.steps.map((st) => st.what)), [[CAP]]);
  assert.equal(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').length, 2, 'no third resolver call');
  assert.equal(asked(requests, 'resolve').length, 2);
  assert.equal(at(concluded(d, orderId), 'clarify').length, 2);
  await decideOk(d, 'reply', orderId, third.stateVersion, 'ANS3');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').length, 2);

  // The worker was given the person's answers, and nothing the resolver concluded.
  const executions = asked(requests, 'execute');
  const answers = (executions.at(-1)?.answers ?? []) as { answer: string; answeredBy?: string }[];
  assert.deepEqual(answers.map((a) => [a.answer, a.answeredBy]), [['ANS1', undefined], ['ANS2', undefined], ['ANS3', undefined]]);
  assert.equal(JSON.stringify(executions).includes('SECRET-'), false);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.autonomy?.referred?.filter((x) => x.gate === 'clarify').map((x) => [x.mode, x.verdict, x.person?.command]), [['shadow', 'allow', 'reply'], ['shadow', 'allow', 'reply']]);
  assert.deepEqual(r?.autonomy?.assumptions, [], 'nothing was assumed: the resolver\'s answers were not given to the worker');
  assert.deepEqual(r?.usage.byPhase.resolution, { calls: 2, measuredCalls: 2, knownTokens: 61 });
});

test('criterion 5 (scripted executor): blocks and questions count together: after a block used a run and a question another, the next question goes to a person and no resolver is asked', async () => {
  const failing = (callId: string, content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write(RESULT, content), write(EXTRA, 'done\n')], usage: [use(callId, 'execution', 10)] });
  // The same two failures, a block, and then questions: one the resolver answers, and one it may no longer be asked.
  const asking: Record<string, unknown> = { when: { answerContains: 'ANS1' }, then: ask(2), else: ask(1) };
  const { executorScript, requests } = await recording([
    scenario('Block and question flow', {
      intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliverables(RESULT, EXTRA), criteria: [contains('A', RESULT, 'alpha'), contains('B', EXTRA, 'done')], budget: BUDGET }) }],
      negotiate: [{ respond: 'agree', procedures: [], needsPerson: [] }],
      resolve: [approach([tokens('r1', 40)]), answering([tokens('r2', 31)]), { respond: 'approach', approach: 'SECRET-APPROACH never asked.' }],
      execute: [failing('f1', 'one\n'), failing('f2', 'two\n'), asking, asking],
      judge: [],
      arbitrate: [],
    }),
  ]);
  const d = await setup(executorScript);
  await acceptBasic(d);
  const orderId = await submit(d, 'Block and question flow: write the result');
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.deepEqual(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').map((c) => [c.number, c.outcome]), [[1, 'approach']]);
  assert.equal((await whatAPersonReads(d, orderId)).includes('SECRET-APPROACH'), false);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const first = await until(d, orderId, 'question 1', questionN(1));
  assert.deepEqual(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').map((c) => [c.number, c.outcome]), [[1, 'approach'], [2, 'answer']]);
  await decideOk(d, 'reply', orderId, first.stateVersion, 'ANS1');
  // Two runs are used (one by the block, one by the question): the next question is a person's, with no call.
  const second = await until(d, orderId, 'question 2', questionN(2));
  assert.deepEqual(openBlocks(second).map((b) => b.steps.map((st) => st.what).at(-1)), [CAP]);
  assert.equal(roleCalls(d, orderId).filter((c) => c.purpose === 'resolve').length, 2, 'no third resolver call');
  assert.equal(asked(requests, 'resolve').length, 2);
  assert.deepEqual(at(concluded(d, orderId), 'unblock').map((c) => c.mode), ['shadow']);
  assert.deepEqual(at(concluded(d, orderId), 'clarify').map((c) => c.mode), ['shadow']);
  await decideOk(d, 'cancel', orderId, second.stateVersion, 'Enough.');
});

test('criterion 5 (scripted executor): an autonomous change goes to the arbiter first, and a change the rules do not allow does not', async () => {
  const asks = (to: Record<string, unknown>): Record<string, unknown> => ({ when: { revision: 1 }, then: change('x1', to), else: files('x2', 220, 'alpha\n') });
  const { executorScript, requests } = await recording([
    scenario('Beside flow', { intake: [{ respond: 'proposal', proposal: draft(REVISED) }], execute: [asks(wider(REVISED))], negotiate: [agreeing()] }),
    scenario('Far flow', { intake: [{ respond: 'proposal', proposal: draft(REVISED) }], execute: [asks(farther(REVISED))], negotiate: [agreeing()] }),
  ]);
  const d = await setup(executorScript);
  await acceptBasic(d);

  // Beside what the order delivers: the rules allow it, so the arbiter is asked, and it is made without a person.
  const near = await submit(d, 'Beside flow: write the result');
  await decideOk(d, 'approve', near, (await until(d, near, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const judgment = await until(d, near, 'the judgment', pendingKind('judge_criteria'));
  assert.equal(judgment.revision, 2);
  assert.equal(asked(requests, 'arbitrate').length, 1);
  assert.deepEqual(kindsOf(d, near).filter((k) => k === 'arbitration_requested' || k === 'change_admitted'), ['arbitration_requested', 'change_admitted']);
  assert.deepEqual(at(concluded(d, near), 'change').map((c) => [c.mode, c.decider, c.verdict]), [['auto', 'arbiter:scripted:default', 'allow']]);
  await decideOk(d, 'cancel', near, judgment.stateVersion, 'Enough.');

  // Not beside it: the rules do not allow it, so the arbiter is never asked and a person decides the change.
  const far = await submit(d, 'Far flow: write the result');
  await decideOk(d, 'approve', far, (await until(d, far, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const person = await until(d, far, 'the change', pendingKind('approve_change'));
  assert.equal(asked(requests, 'arbitrate').length, 1, 'the arbiter was asked for the first order only');
  assert.deepEqual(roleCalls(d, far).filter((c) => c.purpose === 'arbitrate'), []);
  assert.equal(kindsOf(d, far).includes('arbitration_requested'), false);
  assert.match(person.waiting?.detail ?? '', /outside what the policy lets an order widen to/);
  assert.deepEqual(at(concluded(d, far), 'change').map((c) => [c.mode, c.decider, c.verdict]), [['auto', 'rule', 'escalate']]);
});

// --- Criterion 6: no wall, no role ---------------------------------------------------------------------------------

test('criterion 6: with the new basic policy accepted and no wall in force an order is worked with no role asked, and a person decides at every gate', async () => {
  const { executorScript, requests } = await recording([scenario('Wall-less flow')]);
  const d = await setup(executorScript, { VIGIVELA_WALL: 'off' });
  await acceptBasic(d);
  const view = await policy(d);
  assert.equal(view.wallInForce, false);
  assert.equal(view.accepted?.rules.limits.negotiationRounds, 2, 'the new rules are accepted');
  assert.equal(view.accepted?.rules.change.arbiter, true);
  const orderId = await submit(d, 'Wall-less flow: write the result');
  // The draft goes to a person at once: no evaluator reviewed it.
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  assert.equal(proposed.waiting?.detail.includes('evaluator'), false, proposed.waiting?.detail);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  // The change is a person's (the arbiter is not asked); the block is a person's; the judgment is a person's.
  const changing = await until(d, orderId, 'the change', pendingKind('approve_change'));
  await decideOk(d, 'approve', orderId, changing.stateVersion);
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.match(JSON.stringify(blocked.blocks), /The unblock gate is a person's here: no wall is in force\. A person decides\./);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', orderId, judging.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');

  assert.deepEqual(roleCalls(d, orderId), []);
  assert.deepEqual(purposes(requests), ['execute', 'intake']);
  assert.equal(concluded(d, orderId).some((c) => c.decider !== 'rule'), false, 'no role concluded anything');
  assert.deepEqual(personActs(d, orderId), ['approval', 'approval', 'retry', 'approval']);
  assert.equal(kindsOf(d, orderId).some((k) => ['negotiation_requested', 'arbitration_requested', 'resolution_requested'].includes(k)), false);
});

// --- Criterion 5 with the stand-in of Claude Code -------------------------------------------------------------------

// The model has one level of effort, so that two reviews in a row that fail the same points stop the work (see recording).
const SETTINGS = ['--max-attempts', '3', '--max-tokens', '100000', '--model', 'claude-haiku-4-5'];
const MATCH = 'Basic Claude flow';

const claudeCriteria = (instructions: string, more: Record<string, unknown>[] = []): Record<string, unknown>[] => [
  { id: 'A', expected: `${RESULT} says alpha`, check: 'text_contains', path: RESULT, text: 'alpha' },
  { id: 'H', expected: `${RESULT} reads kindly`, check: 'human', instructions },
  ...more,
];
const claudeDraft = (instructions: string): Record<string, unknown> =>
  proposalAnswer({ goal: 'Write the result.', deliverables: [{ path: RESULT, description: 'The result.' }], criteria: claudeCriteria(instructions) });
const claudeChange: Record<string, unknown> = {
  outcome: 'change',
  change: {
    reason: 'The work needs a second note beside the first.',
    proposal: {
      goal: 'Write the result.',
      scope: null,
      constraints: [],
      deliverables: [{ path: RESULT, description: 'The result.' }, { path: EXTRA, description: 'The second note.' }],
      criteria: claudeCriteria(REVISED, [{ id: 'B', expected: `${EXTRA} says done`, check: 'text_contains', path: EXTRA, text: 'done' }]),
      stopConditions: [],
    },
  },
};
const claudeFiles = (result: string): { path: string; content: string }[] => [write(RESULT, result), write(EXTRA, 'done\n')];

const claudeScenario = (): NonNullable<FakeScript['scenarios']>[number] => ({
  match: MATCH,
  // The worker revises its draft once it was handed the evaluator's objection.
  intake: [{ when: { promptHas: [FIRST] }, answer: claudeDraft(REVISED) }, { answer: claudeDraft(INSTRUCTIONS) }],
  negotiate: [
    { when: { promptLacks: ['round 2 of at most 2'] }, answer: { kind: 'object', objections: [{ field: 'criteria', mustSay: FIRST }] } },
    { answer: { kind: 'agree', procedures: [{ criterionId: 'H', procedure: PROCEDURE }], needsPerson: [] } },
  ],
  arbitrate: [{ answer: { kind: 'decision', verdict: 'allow', rules: ['change.widenBeside'], reason: 'ARBITER-WHY it adds one file beside the first.' } }],
  resolve: [{ answer: { kind: 'approach', approach: 'SECRET-APPROACH write the word alpha into out/result.txt.', evidence: ['SECRET-EVIDENCE criterion A reads it.'] } }],
  // Behind a wall the stand-in keeps no count: a step is told by what its prompt holds (the attempts the agreement leaves:
  // the request for the change used none of the three, so revision 2 has them all).
  execute: [
    { when: { promptHas: ['Another approach, found by a separate look'] }, answer: doneAnswer(), edits: claudeFiles('leaked\n') },
    { when: { promptHas: ['(revision 2)', 'This is the last attempt the agreement allows.'] }, answer: doneAnswer(), edits: claudeFiles('alpha\n') },
    { when: { promptHas: ['(revision 2)', '1 attempt(s) are left after this one'] }, answer: doneAnswer(), edits: claudeFiles('two\n') },
    { when: { promptHas: ['(revision 2)'] }, answer: doneAnswer(), edits: claudeFiles('one\n') },
    { answer: claudeChange },
  ],
  commands: [{ answer: { kind: 'commands', commands: [{ criterionId: 'H', argv: ['cat', RESULT] }] } }],
  judge: [{ answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: ['{{run:1}}'], note: 'JUDGE-NOTE it is polite.' }] } }],
});

async function claudeDrill(script: FakeScript): Promise<ClaudeDrill> {
  const d = await setupClaude(script, { 'README.md': 'A project.\n', 'out/notes.txt': 'The notes.\n' }, { wall: 'srt', settings: SETTINGS });
  await acceptBasic(d);
  return d;
}

test('criterion 5 (stand-in of Claude Code): the program plays the evaluator before start and at accept, the resolver at unblock and the arbiter before a change; the person reads the procedure and decides every gate; nothing the roles concluded is shown before', async () => {
  const d = await claudeDrill({ auth: SUBSCRIPTION, scenarios: [claudeScenario()] });
  const orderId = await submit(d, `${MATCH}: write the result`);

  // The evaluator reviews the draft before start; its objection makes the worker revise it; the person reads the procedure.
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  assert.deepEqual(roleRuns(d, orderId).map((r) => [r.purpose, r.outcome]), [['negotiate', 'object'], ['negotiate', 'agree']]);
  assert.deepEqual(kindsOf(d, orderId).slice(0, 5), ['intake_started', 'negotiation_requested', 'objections_raised', 'negotiation_requested', 'contract_proposed']);
  const text = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.ok(text.includes(`the evaluator's procedure: ${PROCEDURE}`), text);
  assert.deepEqual(criteriaOf(d, orderId).find((c) => c.id === 'H')?.check, { kind: 'human', instructions: REVISED, procedure: PROCEDURE }, 'the draft is the worker\'s revision, with the evaluator\'s procedure');
  assert.ok(proposed.waiting?.detail.includes('The evaluator agreed to the contract (round 2 of 2).'), proposed.waiting?.detail);
  const [start] = at(concluded(d, orderId), 'start');
  assert.deepEqual([start?.mode, start?.decider, start?.verdict], ['shadow', 'rule', 'allow']);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  // The autonomous change goes to the arbiter first; the work then fails twice and blocks; the resolver is asked beside the person.
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.revision, 2);
  assert.deepEqual(roleRuns(d, orderId).map((r) => r.purpose), ['negotiate', 'negotiate', 'arbitrate', 'resolve']);
  assert.deepEqual(roleRuns(d, orderId).slice(2).map((r) => r.outcome), ['decision', 'approach']);
  assert.deepEqual(
    concluded(d, orderId).filter((c) => c.gate !== 'start').map((c) => [c.gate, c.mode, c.decider.split(':').slice(0, 2).join(':'), c.verdict]),
    [
      ['change', 'auto', 'arbiter:claude-code', 'allow'],
      ['unblock', 'shadow', 'resolver:claude-code', 'allow'],
    ],
  );
  const hidden = await whatAPersonReads(d, orderId);
  for (const word of ['SECRET-APPROACH', 'SECRET-EVIDENCE']) assert.equal(hidden.includes(word), false, `${word} is shown before the person decided`);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);

  // The evaluator judges at accept in two steps, citing a command the service ran; the person judges.
  const waiting = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.deepEqual(roleRuns(d, orderId).map((r) => r.purpose), ['negotiate', 'negotiate', 'arbitrate', 'resolve', 'judge']);
  const judge = roleRuns(d, orderId).at(-1);
  assert.equal(judge?.outcome, 'verdicts');
  const runs = queryDb<{ run_id: string; role_call_id: string | null; outcome: string | null; argv: string | null }>(d.sb, "SELECT run_id, role_call_id, outcome, argv FROM check_runs WHERE order_id = ? AND check_name = 'evaluator' ORDER BY rowid", orderId);
  assert.deepEqual(runs.map((r) => [r.role_call_id, r.outcome, JSON.parse(r.argv ?? '[]')]), [[judge?.callId, 'completed', ['cat', RESULT]]]);
  assert.deepEqual((judge?.response as { verdicts: { runs: string[] }[] }).verdicts[0]?.runs, [runs[0]?.run_id], 'its pass cites the run the service recorded');
  const [accept] = at(concluded(d, orderId), 'accept');
  assert.deepEqual([accept?.mode, accept?.decider.split(':').slice(0, 2).join(':'), accept?.verdict, accept?.reason], ['shadow', 'evaluator:claude-code', 'allow', 'The evaluator judged every criterion left to a judgment: H pass (1 run(s))']);
  assert.equal((await whatAPersonReads(d, orderId)).includes('JUDGE-NOTE'), false);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');

  // The conclusions stand beside the person's decisions; the worker was never handed the resolver's approach.
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]),
    [
      ['start', 'shadow', 'allow', 'approve', true],
      ['unblock', 'shadow', 'allow', 'retry', true],
      ['accept', 'shadow', 'allow', 'approve', true],
    ],
  );
  assert.deepEqual(r?.autonomy?.decisions.map((x) => [x.gate, x.mode, x.verdict]), [['change', 'auto', 'allow']]);
  assert.equal(readFileSync(join(d.project, RESULT), 'utf8'), 'alpha\n', 'the work that closed the order was done without the resolver\'s approach');

  // Every run of every role is counted on the order: the phase of its call, an ID of its own, the source the owner agreed to.
  const rows = queryDb<{ phase: string; call_id: string; role_call_id: string | null; source: string; total_tokens: number | null }>(
    d.sb,
    'SELECT phase, call_id, role_call_id, source, total_tokens FROM usage_records WHERE order_id = ? AND role_call_id IS NOT NULL ORDER BY rowid',
    orderId,
  );
  assert.deepEqual(rows.map((u) => u.phase), ['negotiation', 'negotiation', 'arbitration', 'resolution', 'evaluation', 'evaluation']);
  assert.deepEqual(rows.map((u) => u.total_tokens), [3250, 3250, 3250, 3250, 3250, 3250]);
  assert.deepEqual([...new Set(rows.map((u) => u.source))], [`claude-code:${BILLING}`]);
  assert.equal(new Set(rows.map((u) => u.call_id)).size, 6);
  const total = r?.usage.totalTokens;
  const all = queryDb<{ n: number | null }>(d.sb, 'SELECT SUM(total_tokens) AS n FROM usage_records WHERE order_id = ?', orderId)[0]?.n;
  assert.ok(total !== null && total === all, `the order's total (${String(total)}) counts every call (${String(all)}), the roles' among them`);
  assert.ok((total ?? 0) > 6 * 3250, 'the work calls are counted beside the roles');
  assert.equal(personActs(d, orderId).length, 3);
});

test('criterion 5 (stand-in of Claude Code): where the program as evaluator still objects at the cap of two rounds the person reads the objections left, and the start conclusion is not an allow', async () => {
  const SECOND = 'Say what is left out.';
  const scenario = claudeScenario();
  const d = await claudeDrill({
    auth: SUBSCRIPTION,
    scenarios: [
      {
        ...scenario,
        negotiate: [
          { when: { promptLacks: ['round 2 of at most 2'] }, answer: { kind: 'object', objections: [{ field: 'criteria', mustSay: FIRST }] } },
          { answer: { kind: 'object', objections: [{ field: 'criteria', mustSay: SECOND }] } },
        ],
      },
    ],
  });
  const orderId = await submit(d, `${MATCH}: write the result`);
  const proposed = await until(d, orderId, 'the draft', pendingKind('approve_revision'));
  assert.deepEqual(roleRuns(d, orderId).map((r) => [r.purpose, r.outcome]), [['negotiate', 'object'], ['negotiate', 'object']]);
  const sentence = `The evaluator still objects after 2 round(s): criteria: ${SECOND}`;
  assert.ok(proposed.waiting?.detail.includes(sentence), proposed.waiting?.detail);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict, c.call_id, c.reason]),
    [['start', 'shadow', 'escalate', null, `The evaluator did not agree to the contract: ${sentence}`]],
  );
  assert.equal(kindsOf(d, orderId).includes('admitted'), false);
  await decideOk(d, 'cancel', orderId, proposed.stateVersion, 'Enough.');
});

test('criterion 5 (stand-in of Claude Code): a change the rules do not allow is not put to the arbiter: a person decides it', async () => {
  const far = {
    outcome: 'change',
    change: {
      reason: 'The work needs a second note elsewhere.',
      proposal: {
        goal: 'Write the result.',
        scope: null,
        constraints: [],
        deliverables: [{ path: RESULT, description: 'The result.' }, { path: 'elsewhere/extra.txt', description: 'The second note.' }],
        criteria: claudeCriteria(REVISED, [{ id: 'B', expected: 'elsewhere/extra.txt says done', check: 'text_contains', path: 'elsewhere/extra.txt', text: 'done' }]),
        stopConditions: [],
      },
    },
  };
  const d = await claudeDrill({ auth: SUBSCRIPTION, scenarios: [{ ...claudeScenario(), execute: [{ answer: far }] }] });
  const orderId = await submit(d, `${MATCH}: write the result`);
  await decideOk(d, 'approve', orderId, (await until(d, orderId, 'the draft', pendingKind('approve_revision'))).stateVersion);
  const person = await until(d, orderId, 'the change', pendingKind('approve_change'));
  // The evaluator reviewed the draft (two rounds: it objects, then agrees); the arbiter was never asked.
  assert.deepEqual(roleRuns(d, orderId).map((r) => r.purpose), ['negotiate', 'negotiate']);
  assert.match(person.waiting?.detail ?? '', /outside what the policy lets an order widen to/);
  assert.equal(kindsOf(d, orderId).includes('arbitration_requested'), false);
  assert.deepEqual(at(concluded(d, orderId), 'change').map((c) => [c.mode, c.decider, c.verdict]), [['auto', 'rule', 'escalate']]);
  await decideOk(d, 'cancel', orderId, person.stateVersion, 'Enough.');
});
