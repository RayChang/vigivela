// Drill "The arbiter at the change gate" (autonomous delivery stage 5, slice 5).
// Where the owner's rules allow a change the worker or the resolver proposes
// during work, and `change.arbiter` is set, a second role is asked before the
// change is admitted: it allows, denies or leaves it to a person, and it can
// never widen what the rules allow. The scripted executor plays the worker, the
// resolver and the arbiter: no model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { Database } from 'bun:sqlite';
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, policy, proposal, report, script, serviceRpc, setup as baseSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

// --- Fixtures -------------------------------------------------------------------------------------

const BUDGET = { maxTokens: 20_000, maxAttempts: 3 };
const DOCS_RULE = { id: 'docs', writes: ['docs'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 4 };
const CEILINGS = { orderTokens: 100_000, dailyTokens: 1_000_000, ordersPerDay: 50 };
const contains = (id: string, path: string, text = 'done', expected = `${path} says ${text}`): Record<string, unknown> => ({ id, expected, check: { kind: 'tool', tool: 'text_contains', path, text } });
const deliver = (...paths: string[]): Record<string, unknown>[] => paths.map((path) => ({ path, description: `The file ${path}.` }));
const files = (content = 'done\n', ...paths: string[]): Record<string, unknown> => ({ respond: 'artifacts', files: paths.map((path) => ({ path, content })) });
const tokens = (callId: string, total: number): Record<string, unknown> => ({ callId, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total });

// Words only the worker (or the resolver) wrote: none of them may reach the arbiter.
const MARKERS = ['MARK-GOAL', 'MARK-REASON', 'MARK-CRITERION', 'MARK-DESCRIPTION', 'MARK-CONTENT', 'MARK-SUMMARY'];
const GOAL = 'MARK-GOAL write the note.';
const first = proposal({ goal: GOAL, deliverables: deliver('docs/a.md'), criteria: [contains('A', 'docs/a.md')], budget: BUDGET });
const wider = (budget: Record<string, unknown> = BUDGET): Record<string, unknown> =>
  proposal({
    goal: GOAL,
    deliverables: [{ path: 'docs/a.md', description: 'The file docs/a.md.' }, { path: 'docs/b.md', description: 'MARK-DESCRIPTION the second note.' }],
    criteria: [contains('A', 'docs/a.md'), contains('B', 'docs/b.md', 'done', 'MARK-CRITERION the second note says done')],
    budget,
  });
const REASON = 'MARK-REASON the work needs a second note beside the first.';
const change = (more: Record<string, unknown> = {}, proposed: Record<string, unknown> = wider()): Record<string, unknown> => ({ respond: 'change', proposal: proposed, reason: REASON, ...more });
const both = files('done MARK-CONTENT\n', 'docs/a.md', 'docs/b.md');
const one = files('done\n', 'docs/a.md');
// A worker that asks, at revision 1, to widen its agreement; under revision 2 it delivers both files.
const asking = (more: Record<string, unknown> = {}, proposed: Record<string, unknown> = wider()): Record<string, unknown> => ({ when: { revision: 1 }, then: change(more, proposed), else: both });
const decision = (verdict: string, reason = `ARBITER-WHY ${verdict}`, more: Record<string, unknown> = {}): Record<string, unknown> => ({ respond: 'decision', verdict, rules: ['change.widenWithin'], reason, ...more });

function scenario(match: string, arbitrate: unknown[] | undefined, execute: unknown[] = [asking(), one], more: Record<string, unknown> = {}): Record<string, unknown> {
  return { match, intake: [{ respond: 'proposal', proposal: first }], execute, ...(arbitrate ? { arbitrate } : {}), ...more };
}

interface Rules {
  mode?: 'person' | 'shadow' | 'auto';
  arbiter?: boolean;
  maxRequests?: number;
  maxWidenings?: number;
  extra?: Record<string, unknown>;
}
// The service starts orders inside docs/ by rule, and widens them inside docs/ as the rules say.
const rules = (o: Rules = {}): Record<string, unknown> => ({
  gates: { start: 'auto', change: o.mode ?? 'auto' },
  admission: [DOCS_RULE],
  change: { widenWithin: ['docs'], maxWidenings: o.maxWidenings ?? 2, maxRequests: o.maxRequests ?? 3, ...(o.arbiter === false ? {} : { arbiter: true }) },
  ceilings: CEILINGS,
  ...(o.extra ?? {}),
});

async function setup(executorScript: Record<string, unknown>, policyRules: Record<string, unknown> | null, env: Record<string, string> = {}): Promise<Drill> {
  const d = await baseSetup(executorScript, {}, 'project', env);
  if (policyRules) await acceptPolicy(d, policyRules);
  return d;
}

type Recorded = { purpose: string; request: Record<string, unknown> };
// A script whose executor keeps every request it is given, and where to read them.
async function recording(scenarios: unknown[], more: Record<string, unknown> = {}): Promise<{ executorScript: Record<string, unknown>; requests: () => Recorded[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return {
    executorScript: { ...script(scenarios), record: file, ...more },
    requests: () =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Recorded)
        : [],
  };
}
const asked = (requests: () => Recorded[], purpose = 'arbitrate'): Record<string, unknown>[] => requests().filter((x) => x.purpose === purpose).map((x) => x.request);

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
const arbiterCalls = (d: Drill, orderId: string): Call[] => roleCalls(d, orderId).filter((c) => c.purpose === 'arbitrate');
interface Concluded {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  reason: string;
  rule_id: string | null;
  state_version: number | null;
  call_id: string | null;
  input_digest: string | null;
  person_command: string | null;
  agreed: number | null;
}
const concluded = (d: Drill, orderId: string): Concluded[] =>
  queryDb<Concluded>(d.sb, 'SELECT gate, mode, decider, verdict, reason, rule_id, state_version, call_id, input_digest, person_command, agreed FROM system_decisions WHERE order_id = ? AND gate = \'change\' ORDER BY rowid', orderId);
interface Event {
  kind: string;
  actor: string;
  reason: string | null;
  payload: string | null;
}
const events = (d: Drill, orderId: string): Event[] => queryDb<Event>(d.sb, 'SELECT kind, actor, reason, payload FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
const kindsOf = (d: Drill, orderId: string): string[] => events(d, orderId).map((e) => e.kind);
const grants = (d: Drill, orderId: string): { revision: number; policy: string; actor: string; rule_id: string | null }[] =>
  queryDb(d.sb, 'SELECT revision, policy, actor, rule_id FROM authorizations WHERE order_id = ? ORDER BY revision', orderId);
const personActs = (list: { kind: string; actor: string }[]): string[] => list.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);
const waitingOnPerson = (d: Drill, orderId: string): Promise<OrderStatus> => until(d, orderId, 'the proposed change', pendingKind('approve_change'));
// An order that closed delivered its notes into the project; the next order of the same service would find its
// criteria passing already, and the rules do not start such an order. Its notes go, so it starts as in a fresh project.
const deliveredGo = (d: Drill): Promise<void> => rm(join(d.project, 'docs'), { recursive: true, force: true });
const callIsOpen = (d: Drill, orderId: string) => (s: OrderStatus): boolean => s.state === 'running' && arbiterCalls(d, orderId).length === 1;
const DECIDER = 'arbiter:scripted:default';

function onDatabase(d: Drill, run: (db: Database) => void): void {
  const db = new Database(d.sb.dbPath);
  try {
    run(db);
  } finally {
    db.close();
  }
}

// --- 1. allow ----------------------------------------------------------------------------------------

test('allow makes the revision with no person; the arbiter is told the person\'s request and structure, and nothing the worker wrote', async () => {
  const { executorScript, requests } = await recording([scenario('allow it', [decision('allow', 'ARBITER-WHY it adds one file inside docs.', { usage: [tokens('arbitrate-1', 60)] })])]);
  const d = await setup(executorScript, rules());
  const digest = (await policy(d)).accepted?.digest;
  const orderId = await submit(d, 'Please allow it, note-taker');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);

  // No person decided anything.
  const list = events(d, orderId);
  const kinds = list.map((e) => e.kind);
  assert.deepEqual(kinds.slice(kinds.indexOf('claimed')), ['claimed', 'arbitration_requested', 'change_admitted', 'claimed', 'submitted', 'accepted']);
  assert.deepEqual(personActs(list), []);
  // The asking event: the service's, with the summary of the change as its reason and what the later event needs.
  const asking = list.find((e) => e.kind === 'arbitration_requested');
  assert.equal(asking?.actor, 'service');
  assert.equal(asking?.reason, REASON);
  const payload = JSON.parse(asking?.payload ?? '{}') as Record<string, unknown>;
  assert.equal(typeof payload.attemptId, 'string');
  assert.equal(payload.revision, 2);
  assert.deepEqual(payload.changed, ['deliverables', 'criteria']);
  assert.deepEqual(payload.verdict, { verdict: 'allow', reason: 'An autonomous change: it adds docs/b.md and 1 criterion(s) and alters nothing agreed. Admission rule docs covers the widened order.', ruleId: 'docs' });
  // The admission is the rule's, as when the rule alone admits it, and the reason ends with the arbiter's.
  const admitted = list.find((e) => e.kind === 'change_admitted');
  assert.equal(admitted?.actor, 'service');
  assert.ok(admitted?.reason?.startsWith(`${REASON} `));
  assert.ok(admitted?.reason?.endsWith(' The arbiter allowed it: ARBITER-WHY it adds one file inside docs.'), admitted?.reason ?? '');
  assert.deepEqual(grants(d, orderId), [
    { revision: 1, policy: 'standing_policy', actor: 'service', rule_id: 'docs' },
    { revision: 2, policy: 'standing_policy', actor: 'service', rule_id: 'docs' },
  ]);

  // The conclusion is the arbiter's, with the rule's ID, the call's ID and the request's digest.
  const [call] = arbiterCalls(d, orderId);
  assert.deepEqual([call?.number, call?.subject, call?.executor, call?.outcome], [1, '2', 'scripted', 'decision']);
  assert.ok(call?.applied_at);
  assert.match(call?.input_digest ?? '', /^sha256:[0-9a-f]{64}$/);
  const [row] = concluded(d, orderId).filter((c) => c.gate === 'change');
  assert.deepEqual([row?.mode, row?.decider, row?.verdict, row?.rule_id, row?.state_version, row?.call_id, row?.input_digest], ['auto', DECIDER, 'allow', 'docs', null, call?.call_id, call?.input_digest]);
  assert.ok(row?.reason.endsWith(' The arbiter allowed it: ARBITER-WHY it adds one file inside docs.'), row?.reason);
  assert.equal(concluded(d, orderId).filter((c) => c.gate === 'change').length, 1, 'one conclusion, the arbiter\'s');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(personActs(r?.interventions.events ?? []), []);
  assert.deepEqual(
    r?.autonomy?.decisions.filter((x) => x.gate === 'change').map((x) => [x.mode, x.decider, x.verdict, x.ruleId, x.policyDigest]),
    [['auto', DECIDER, 'allow', 'docs', digest]],
  );
  assert.deepEqual(r?.autonomy?.referred, []);

  // What the arbiter was given: the person's words, the rules, the agreement and the change as structure.
  const [request] = asked(requests) as { purpose: string; originalRequest: string; gate: string; call: number; rules: { change: { arbiter: boolean }; policyDigest: string }; agreement: unknown; change: unknown; facts: unknown }[];
  assert.equal(asked(requests).length, 1);
  assert.equal(request?.originalRequest, 'Please allow it, note-taker');
  assert.deepEqual([request?.purpose, request?.gate, request?.call, request?.rules.change.arbiter, request?.rules.policyDigest], ['arbitrate', 'change', 1, true, digest]);
  assert.deepEqual(request?.agreement, { deliverables: ['docs/a.md'], criteria: [{ id: 'A', kind: 'tool', check: 'text_contains' }], budget: BUDGET });
  assert.deepEqual(request?.change, { pathsAdded: ['docs/b.md'], criteriaAdded: [{ id: 'B', kind: 'tool', check: 'text_contains' }], budget: null });
  assert.deepEqual(request?.facts, { leftOut: [], failedCriteria: [], addedPathsNamed: [], knownTokens: 0, attempts: 0, widenings: 0, requests: 0 });
  const seen = JSON.stringify(asked(requests));
  for (const marker of MARKERS) assert.equal(seen.includes(marker), false, `${marker} reached the arbiter`);
  // The worker, in its turn, was never given what the arbiter said.
  assert.equal(JSON.stringify(asked(requests, 'execute')).includes('ARBITER-WHY'), false);
  // Its usage is the order's, in a phase of its own.
  assert.deepEqual(r?.usage.byPhase.arbitration, { calls: 1, measuredCalls: 1, knownTokens: 60 });
});

// --- 2. deny ------------------------------------------------------------------------------------------

test('deny returns the work as a person\'s return does: the worker\'s next request holds the reason, and the proposed revision is not in force', async () => {
  const { executorScript, requests } = await recording([scenario('deny it', [decision('deny', 'ARBITER-WHY the second note is not needed.')])]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'Please deny it');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  // Revision 1 stayed the agreement; the proposed draft never became one.
  assert.equal(closed.revision, 1);
  assert.deepEqual(
    grants(d, orderId).map((g) => g.revision),
    [1],
  );
  const list = events(d, orderId);
  const kinds = list.map((e) => e.kind);
  assert.deepEqual(kinds.slice(kinds.indexOf('claimed')), ['claimed', 'arbitration_requested', 'change_denied', 'claimed', 'submitted', 'accepted']);
  const denied = list.find((e) => e.kind === 'change_denied');
  assert.equal(denied?.actor, DECIDER);
  const sentence = 'The arbiter denied the change (deliverables, criteria): ARBITER-WHY the second note is not needed.';
  assert.equal(denied?.reason, sentence);
  assert.equal(kinds.includes('change_proposed') || kinds.includes('change_admitted'), false);
  assert.deepEqual(personActs(list), []);
  // The worker's second request holds the reason as the reason of the return.
  const reasons = asked(requests, 'execute').map((x) => x.returnReason);
  assert.deepEqual(reasons, [null, sentence]);
  // The conclusion: a deny of the arbiter's, nobody asked.
  const [call] = arbiterCalls(d, orderId);
  const [row] = concluded(d, orderId).filter((c) => c.gate === 'change');
  assert.deepEqual([row?.mode, row?.decider, row?.verdict, row?.rule_id, row?.state_version, row?.reason, row?.call_id, row?.input_digest], ['auto', DECIDER, 'deny', 'docs', null, sentence, call?.call_id, call?.input_digest]);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.decisions.filter((x) => x.gate === 'change').map((x) => [x.mode, x.decider, x.verdict, x.reason]),
    [['auto', DECIDER, 'deny', sentence]],
  );
  assert.deepEqual(r?.autonomy?.referred, []);
  const dec = r?.autonomy?.decisions.find((x) => x.gate === 'change');
  assert.deepEqual(Object.keys(dec ?? {}).sort(), ['at', 'decider', 'gate', 'mode', 'policyDigest', 'reason', 'ruleId', 'verdict']);
  const plain = (await runCli(d.sb, d.project, ['report', orderId])).stdout.split('\n');
  assert.ok(plain.includes(`    decision change: deny (the work was returned) by ${DECIDER} docs at ${dec?.at} (policy ${dec?.policyDigest})`), plain.join('\n'));
  // A denial is not an intervention of a person.
  assert.equal(r?.interventions.approvals, 0);
});

test('a denial with the limits used up leaves the limits block, as after a person\'s return', async () => {
  const tight = { maxTokens: 500, maxAttempts: 1 };
  const d = await setup(
    script([{ match: 'tight', intake: [{ respond: 'proposal', proposal: { ...first, budget: tight } }], execute: [asking({}, wider(tight))], arbitrate: [decision('deny', 'ARBITER-WHY no.', { usage: [tokens('arbiter', 500)] })] }]),
    rules(),
  );
  const orderId = await submit(d, 'Please deny it when tight');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);
  assert.ok(blocked.waiting?.detail.startsWith('The arbiter denied the change (deliverables, criteria): ARBITER-WHY no. The token budget of 500 is used up (500 tokens recorded).'), blocked.waiting?.detail);
  assert.equal(kindsOf(d, orderId).includes('change_denied'), false, 'the order is blocked, not queued again');
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.verdict, c.state_version]),
    [['change', 'deny', null]],
  );
  assert.equal(blocked.revision, 1);
});

// --- 3. escalate, unavailable, error, a raise, out of shape ----------------------------------------------

const FAILURES: [string, Record<string, unknown>, string, string][] = [
  ['escalate', decision('escalate', 'ARBITER-WHY it is a close call.'), 'decision', 'The rules allow it; the arbiter left it to a person: ARBITER-WHY it is a close call.'],
  ['an arbiter that is unavailable', { respond: 'unavailable', reason: 'quota', detail: 'The quota is used up.' }, 'unavailable', 'The arbiter could not be asked (quota: The quota is used up.).'],
  ['an error', { respond: 'error', message: 'the model fell over', retryable: true }, 'error', 'The arbiter gave no usable answer (the model fell over).'],
  ['a call that raises', { respond: 'throw', message: 'boom' }, 'error', 'The arbiter gave no usable answer (The role failed: boom).'],
  ['an answer out of shape', { respond: 'raw', value: { kind: 'decision', verdict: 'perhaps', rules: [], reason: 'x' } }, 'invalid_response', 'The arbiter gave no usable answer (Executor response: verdict must be one of allow, deny, escalate).'],
];
// One service, an order for each way after the other: each order is worked to its close before the next starts, and
// every check reads that order's own records.
test('each of escalate, an arbiter that is unavailable, an error, a call that raises and an answer out of shape reaches a person with its sentence, once, and approve then makes the revision', async () => {
  const d = await setup(script(FAILURES.map(([, step], i) => scenario(`case-${i + 1}`, [step]))), rules());
  for (const [i, [name, , outcome, sentence]] of FAILURES.entries()) {
    const orderId = await submit(d, `Please fail it: case-${i + 1}`);
    const waiting = await waitingOnPerson(d, orderId);
    assert.equal(waiting.waiting?.cause, 'change_pending', name);
    assert.ok(waiting.waiting?.detail.includes(` ${sentence} `) || waiting.waiting?.detail.endsWith(` ${sentence}`), `${name}: ${waiting.waiting?.detail}`);
    // The rules did not refuse it, so the detail does not say they did.
    assert.equal(waiting.waiting?.detail.includes('did not allow it by themselves'), false, name);
    assert.deepEqual(waiting.pendingDecision?.kind === 'approve_change' ? waiting.pendingDecision.commands : null, ['approve', 'return', 'cancel'], name);
    // One conclusion, an escalate at the waiting order's state version (J19: no retry of the call).
    const [call] = arbiterCalls(d, orderId);
    assert.deepEqual(
      arbiterCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
      [[1, outcome, true]],
      name,
    );
    const [row] = concluded(d, orderId);
    assert.deepEqual([row?.gate, row?.mode, row?.decider, row?.verdict, row?.rule_id, row?.state_version, row?.reason, row?.call_id, row?.input_digest], ['change', 'auto', DECIDER, 'escalate', 'docs', waiting.stateVersion, sentence, call?.call_id, call?.input_digest], name);
    assert.equal(concluded(d, orderId).length, 1, name);
    assert.deepEqual(kindsOf(d, orderId).slice(-3), ['claimed', 'arbitration_requested', 'change_proposed'], name);
    await decideOk(d, 'approve', orderId, waiting.stateVersion);
    const closed = await until(d, orderId, `closure (${name})`, inState('closed'));
    assert.equal(closed.outcome, 'succeeded', name);
    assert.equal(closed.revision, 2, name);
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.verdict, c.person_command, c.agreed]),
      [['escalate', 'approve', null]],
      name,
    );
    const r = (await report(d, orderId)).report;
    assert.deepEqual(
      r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.decider, x.verdict, x.person?.command]),
      [['change', 'auto', DECIDER, 'escalate', 'approve']],
      name,
    );
    assert.deepEqual(r?.autonomy?.decisions.filter((x) => x.gate === 'change'), [], name);
    assert.equal(arbiterCalls(d, orderId).length, 1, `${name}: the call was not made again`);
    await deliveredGo(d);
  }
});

test('a person may return a change the arbiter left to them, and the work goes on under the revision in force', async () => {
  const { executorScript, requests } = await recording([scenario('return it', [decision('escalate', 'ARBITER-WHY close call.')])]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'Please return it');
  const waiting = await waitingOnPerson(d, orderId);
  await decideOk(d, 'return', orderId, waiting.stateVersion, 'Keep it small.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 1);
  assert.deepEqual(
    asked(requests, 'execute').map((x) => x.returnReason),
    [null, 'Keep it small.'],
  );
});

// --- 4. A change the rules do not allow never reaches the arbiter ------------------------------------------

test('a change the rules do not allow never reaches the arbiter, whether it lies outside the bounds, is over the cap, or alters the agreement', async () => {
  const outside = proposal({ goal: GOAL, deliverables: deliver('docs/a.md', 'src/x.txt'), criteria: [contains('A', 'docs/a.md'), contains('B', 'src/x.txt')], budget: BUDGET });
  const removes = proposal({ goal: GOAL, deliverables: deliver('docs/a.md'), criteria: [contains('A', 'docs/a.md', 'other')], budget: BUDGET });
  const cases: [string, Record<string, unknown>, RegExp, Rules][] = [
    ['outside the bounds', outside, /is outside what the policy lets an order widen to/, {}],
    ['it alters a criterion', removes, /It removes or alters a criterion of the agreement: A\./, {}],
    ['over the cap', wider(), /The order has made 0 change request\(s\) before this one; the cap is 0\./, { maxRequests: 0 }],
  ];
  for (const [name, proposed, said, o] of cases) {
    const { executorScript, requests } = await recording([scenario('no arbiter', [decision('allow')], [asking({}, proposed), one])]);
    const d = await setup(executorScript, rules(o));
    const orderId = await submit(d, 'Please do not ask the arbiter: no arbiter');
    const waiting = await waitingOnPerson(d, orderId);
    assert.match(waiting.waiting?.detail ?? '', said, name);
    assert.match(waiting.waiting?.detail ?? '', /The rules did not allow it by themselves: /, name);
    assert.deepEqual(asked(requests), [], name);
    assert.deepEqual(roleCalls(d, orderId), [], name);
    assert.equal(kindsOf(d, orderId).includes('arbitration_requested'), false, name);
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict]),
      [['change', 'auto', 'rule', 'escalate']],
      name,
    );
    assert.equal((await report(d, orderId)).report?.usage.byPhase.arbitration.calls ?? 0, 0, name);
    await cleanup();
  }
});

test('the budget extension is decided by its rule alone, also where the arbiter is set: it is not arbitrated', async () => {
  const AB = [contains('A', 'result.txt', 'alpha'), contains('B', 'result.txt', 'beta')];
  const result = (content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [{ path: 'result.txt', content }] });
  const { executorScript, requests } = await recording([
    {
      match: 'budget',
      intake: [{ respond: 'proposal', proposal: proposal({ criteria: AB, budget: { maxTokens: 1000, maxAttempts: 2 } }) }],
      execute: [{ when: { revision: 2 }, then: result('alpha beta\n'), else: result('nothing\n') }, result('alpha\n')],
      arbitrate: [decision('deny', 'ARBITER-WHY never asked.')],
    },
  ]);
  const d = await setup(executorScript, {
    gates: { change: 'auto' },
    limits: { budgetExtension: { times: 1, factor: 0.5 } },
    change: { arbiter: true },
  });
  const orderId = await submit(d, 'Use up the budget');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.ok(kindsOf(d, orderId).includes('budget_extended'));
  assert.equal(kindsOf(d, orderId).includes('arbitration_requested'), false);
  assert.deepEqual(asked(requests), []);
  assert.deepEqual(roleCalls(d, orderId), []);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict]),
    [['change', 'auto', 'rule', 'allow']],
  );
});

// --- 5. The resolver's change is arbitrated like the worker's ------------------------------------------------

// A worker that is stuck: two reviews in a row fail the same criterion, so the resolver is asked.
const stuck = (arbitrate: unknown[], resolve: unknown[]): Record<string, unknown> => ({
  match: 'stuck',
  intake: [{ respond: 'proposal', proposal: first }],
  execute: [{ when: { revision: 2 }, then: both, else: files('wrong\n', 'docs/a.md') }, files('wrong again\n', 'docs/a.md')],
  resolve,
  arbitrate,
});
const RESOLVER_RULES = (arbiter = true): Record<string, unknown> => ({
  gates: { unblock: 'auto', change: 'auto' },
  limits: { resolutionRuns: 1 },
  change: { widenWithin: ['docs'], maxWidenings: 1, arbiter },
  admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
  ceilings: CEILINGS,
});
const approvedOrder = async (d: Drill, request: string): Promise<string> => {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
};

test('the change a resolver proposes is arbitrated like a worker\'s: asked at the same step, allowed, denied or left to a person', async () => {
  const resolve = [{ respond: 'change', proposal: wider(), reason: REASON }];
  // Allowed: admitted with no person beyond the approval of the agreement.
  const { executorScript, requests } = await recording([stuck([decision('allow', 'ARBITER-WHY fine.')], resolve)]);
  const d = await setup(executorScript, RESOLVER_RULES());
  const orderId = await approvedOrder(d, 'Get stuck then widen');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  const kinds = kindsOf(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('resolution_requested')), ['resolution_requested', 'arbitration_requested', 'change_admitted', 'claimed', 'submitted', 'accepted']);
  assert.equal(asked(requests).length, 1);
  assert.deepEqual((asked(requests)[0] as { change: unknown }).change, { pathsAdded: ['docs/b.md'], criteriaAdded: [{ id: 'B', kind: 'tool', check: 'text_contains' }], budget: null });
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.decider, c.verdict]),
    [
      ['change', 'auto', DECIDER, 'allow'],
    ],
  );
  await cleanup();

  // Denied: the work goes back to the worker with the reason, under the revision in force.
  const rec = await recording([stuck([decision('deny', 'ARBITER-WHY no.')], resolve)]);
  const e = await setup(rec.executorScript, RESOLVER_RULES());
  const second = await approvedOrder(e, 'Get stuck then be denied');
  await until(e, second, 'the denial', (s) => kindsOf(e, second).includes('change_denied') && s.state !== 'running');
  const sentence = 'The arbiter denied the change (deliverables, criteria): ARBITER-WHY no.';
  assert.equal(events(e, second).find((x) => x.kind === 'change_denied')?.reason, sentence);
  // The worker's next request holds the reason; revision 1 is still the agreement.
  await waitFor('the next attempt', async () => (asked(rec.requests, 'execute').length >= 3 ? true : undefined));
  assert.equal(asked(rec.requests, 'execute').at(-1)?.returnReason, sentence);
  assert.equal((await status(e, second)).revision, 1);
  await cleanup();

  // Left to a person: the change waits for them, with the arbiter's sentence.
  const f = await setup(script([stuck([decision('escalate', 'ARBITER-WHY unsure.')], resolve)]), RESOLVER_RULES());
  const third = await approvedOrder(f, 'Get stuck then be left to a person');
  const waiting = await waitingOnPerson(f, third);
  assert.ok(waiting.waiting?.detail.includes('The rules allow it; the arbiter left it to a person: ARBITER-WHY unsure.'), waiting.waiting?.detail);
  await decideOk(f, 'approve', third, waiting.stateVersion);
  assert.equal((await until(f, third, 'closure', inState('closed'))).revision, 2);
});

// --- 6. Shadow --------------------------------------------------------------------------------------------------

// Nothing of the arbiter's answer is anywhere a person reads before they decide. `escalated` is how many escalates of
// the project's shadow conclusions people decided before this order's (an order of its own service has none).
async function assertNothingShown(d: Drill, orderId: string, hidden: string[], escalated = 0): Promise<void> {
  const seen = JSON.stringify(await status(d, orderId)) + JSON.stringify(await report(d, orderId)) + JSON.stringify(events(d, orderId));
  const calls = arbiterCalls(d, orderId).flatMap((c) => [c.call_id, c.input_digest]);
  assert.ok(calls.length > 0, 'the arbiter was called');
  for (const text of ['The arbiter allowed it', 'The arbiter denied the change', 'the arbiter left it to a person', 'The arbiter could not be asked', 'The arbiter gave no usable answer', ...calls, ...hidden]) {
    assert.equal(seen.includes(text), false, `${text} is shown`);
  }
  assert.equal(events(d, orderId).some((e) => e.actor.startsWith('arbiter:')), false);
  // The policy view counts the conclusion as not decided yet, whatever it is.
  const view = await policy(d);
  assert.deepEqual(view.shadow.filter((c) => c.gate === 'change'), [{ gate: 'change', decided: 0, agreed: 0, escalated, waiting: 1 }]);
  for (const text of hidden) assert.equal(JSON.stringify(view).includes(text), false, `${text} is shown in the policy view`);
}

test('in shadow the call is made, a person decides as with the gate at person, nothing of the answer is shown before, and approve agrees with allow', async () => {
  const { executorScript, requests } = await recording([scenario('shadow allow', [decision('allow', 'SHADOW-WHY fine.', { usage: [tokens('shadow-1', 25)] })])]);
  const d = await setup(executorScript, rules({ mode: 'shadow' }));
  const orderId = await submit(d, 'Please try shadow allow');
  const waiting = await waitingOnPerson(d, orderId);
  assert.equal(asked(requests).length, 1);
  const [call] = arbiterCalls(d, orderId);
  assert.deepEqual([call?.outcome, call?.applied_at !== null], ['decision', true]);
  // The waiting detail is the one the gate at person gives: no sentence of the arbiter's, none of the rules'.
  assert.equal(waiting.waiting?.detail.includes('arbiter'), false);
  assert.equal(waiting.waiting?.detail.includes('The rules'), false);
  assert.equal(waiting.waiting?.detail.includes('SHADOW-WHY'), false);
  await assertNothingShown(d, orderId, ['SHADOW-WHY']);
  const [row] = concluded(d, orderId);
  assert.deepEqual([row?.mode, row?.decider, row?.verdict, row?.rule_id, row?.state_version, row?.call_id, row?.input_digest, row?.person_command, row?.agreed], ['shadow', DECIDER, 'allow', 'docs', waiting.stateVersion, call?.call_id, call?.input_digest, null, null]);
  assert.ok(row?.reason.endsWith(' The arbiter allowed it: SHADOW-WHY fine.'), row?.reason);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.person_command, c.agreed]),
    [['approve', 1]],
  );
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.autonomy?.decisions.filter((x) => x.gate === 'change'), []);
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.gate, x.mode, x.decider, x.verdict, x.person?.command, x.agreed]),
    [['change', 'shadow', DECIDER, 'allow', 'approve', true]],
  );
  assert.deepEqual(
    (await policy(d)).shadow.filter((s) => s.gate === 'change'),
    [{ gate: 'change', decided: 1, agreed: 1, escalated: 0, waiting: 0 }],
  );
  assert.deepEqual(r?.usage.byPhase.arbitration, { calls: 1, measuredCalls: 1, knownTokens: 25 });
});

test('in shadow a deny is agreed with by a return and not by an approve', async () => {
  const d = await setup(script([scenario('shadow return', [decision('deny', 'SHADOW-NO rude.')])]), rules({ mode: 'shadow' }));
  const returned = await submit(d, 'shadow return');
  const first = await waitingOnPerson(d, returned);
  await assertNothingShown(d, returned, ['SHADOW-NO']);
  assert.deepEqual(
    concluded(d, returned).map((c) => [c.mode, c.verdict, c.state_version]),
    [['shadow', 'deny', first.stateVersion]],
  );
  assert.ok(concluded(d, returned)[0]?.reason.startsWith('The arbiter denied the change (deliverables, criteria): SHADOW-NO rude.'));
  await decideOk(d, 'return', returned, first.stateVersion, 'Keep it small.');
  assert.deepEqual([concluded(d, returned)[0]?.person_command, concluded(d, returned)[0]?.agreed], ['return', 1]);
  await until(d, returned, 'closure', inState('closed'));

  await cleanup();
  // A person approves what the arbiter would have denied.
  const e = await setup(script([scenario('shadow approve', [decision('deny', 'SHADOW-NO rude.')])]), rules({ mode: 'shadow' }));
  const approved = await submit(e, 'shadow approve');
  const second = await waitingOnPerson(e, approved);
  await decideOk(e, 'approve', approved, second.stateVersion);
  await until(e, approved, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(e, approved).map((c) => [c.verdict, c.person_command, c.agreed]),
    [['deny', 'approve', 0]],
  );
  const r = (await report(e, approved)).report;
  assert.deepEqual(
    r?.autonomy?.referred?.map((x) => [x.verdict, x.person?.command, x.agreed]),
    [['deny', 'approve', false]],
  );
  const referred = r?.autonomy?.referred?.[0];
  const plain = (await runCli(e.sb, e.project, ['report', approved])).stdout.split('\n');
  assert.ok(plain.includes(`    shadow change: the rules said the work goes back (${referred?.reason}); a person chose approve (not the same)`), plain.join('\n'));
  assert.deepEqual(
    (await policy(e)).shadow.filter((s) => s.gate === 'change'),
    [{ gate: 'change', decided: 1, agreed: 0, escalated: 0, waiting: 0 }],
  );
});

const SHADOW_FAILURES = [
  ['escalate', decision('escalate', 'SHADOW-WHY close.')],
  ['unavailable', { respond: 'unavailable', reason: 'quota', detail: 'SHADOW-WHY down.' }],
  ['an error', { respond: 'error', message: 'SHADOW-WHY fell over', retryable: false }],
  ['a raise', { respond: 'throw', message: 'SHADOW-WHY boom' }],
  ['an answer out of shape', { respond: 'raw', value: { kind: 'decision', verdict: 'SHADOW-WHY', rules: [], reason: 'x' } }],
] as const;
// One service, an order for each way after the other. The policy view counts the project's conclusions, so the i-th
// order finds the i escalates people decided before it, and adds its own once its person decided.
test('in shadow, each of escalate, unavailable, an error, a raise and an answer out of shape is concluded as an escalate beside the person, and nothing of it is shown before they decide', async () => {
  const d = await setup(script(SHADOW_FAILURES.map(([, step], i) => scenario(`case-${i + 1}`, [step]))), rules({ mode: 'shadow' }));
  for (const [i, [name]] of SHADOW_FAILURES.entries()) {
    const orderId = await submit(d, `Please try shadow fail: case-${i + 1}`);
    const waiting = await waitingOnPerson(d, orderId);
    await assertNothingShown(d, orderId, ['SHADOW-WHY'], i);
    const [row] = concluded(d, orderId);
    assert.deepEqual([row?.mode, row?.verdict, row?.state_version], ['shadow', 'escalate', waiting.stateVersion], name);
    await decideOk(d, 'approve', orderId, waiting.stateVersion);
    await until(d, orderId, `closure (${name})`, inState('closed'));
    // An escalate is compared with nothing, and counted once the person decided.
    assert.deepEqual([concluded(d, orderId)[0]?.person_command, concluded(d, orderId)[0]?.agreed], ['approve', null], name);
    assert.deepEqual(
      (await policy(d)).shadow.filter((s) => s.gate === 'change'),
      [{ gate: 'change', decided: 0, agreed: 0, escalated: i + 1, waiting: 0 }],
      name,
    );
    await deliveredGo(d);
  }
});

// --- 7. Off by default; the phase holds the calls --------------------------------------------------------------

test('with change.arbiter not set nothing changes: no request, no call, and the arbitration phase is empty; with it set the phase holds the calls', async () => {
  // Not set: the rule admits the change as before.
  const off = await recording([scenario('rule alone', [decision('deny', 'ARBITER-WHY never asked.')])]);
  const d = await setup(off.executorScript, rules({ arbiter: false }));
  assert.equal((await policy(d)).accepted?.rules.change.arbiter, false);
  const orderId = await submit(d, 'Please let the rule decide: rule alone');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 2);
  assert.deepEqual(asked(off.requests), []);
  assert.deepEqual(roleCalls(d, orderId), []);
  const kinds = kindsOf(d, orderId);
  assert.deepEqual(kinds.slice(kinds.indexOf('claimed')), ['claimed', 'change_admitted', 'claimed', 'submitted', 'accepted']);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.usage.byPhase.arbitration, { calls: 0, measuredCalls: 0, knownTokens: 0 });
  assert.deepEqual(
    r?.autonomy?.decisions.filter((x) => x.gate === 'change').map((x) => [x.decider, x.verdict]),
    [['rule', 'allow']],
  );
  assert.equal(events(d, orderId).find((e) => e.kind === 'change_admitted')?.reason?.includes('The arbiter'), false);
  assert.doesNotMatch((await runCli(d.sb, d.project, ['policy'])).stdout, /arbiter:/);
  await cleanup();

  // Set: the call is made, in the phase of its own.
  const on = await setup(script([scenario('arbiter', [decision('allow', 'ARBITER-WHY fine.', { usage: [tokens('arbitrate-1', 11), tokens('arbitrate-2', 12)] })])]), rules());
  assert.equal((await policy(on)).accepted?.rules.change.arbiter, true);
  // The owner reads it in the policy view; with it off the line is not there.
  assert.match((await runCli(on.sb, on.project, ['policy'])).stdout, /^  arbiter:   a change the rules allow is put to the arbiter first; it can allow, deny or leave it to a person, and never allows what the rules do not$/m);
  const second = await submit(on, 'Please ask the arbiter');
  await until(on, second, 'closure', inState('closed'));
  const phase = (await report(on, second)).report?.usage.byPhase;
  assert.deepEqual(phase?.arbitration, { calls: 2, measuredCalls: 2, knownTokens: 23 });
  assert.deepEqual(phase?.resolution, { calls: 0, measuredCalls: 0, knownTokens: 0 });
});

test('the arbiter is not asked at a gate that is a person\'s, without a wall, or with no policy accepted', async () => {
  const cases: [string, Record<string, unknown> | null, Record<string, string>][] = [
    ['gate at person', rules({ mode: 'person' }), {}],
    ['no wall', rules(), { VIGIVELA_WALL: 'off' }],
    ['no policy', null, {}],
  ];
  for (const [name, policyRules, env] of cases) {
    const { executorScript, requests } = await recording([scenario('no gate', [decision('allow')])]);
    const d = await setup(executorScript, policyRules, env);
    const orderId = await submit(d, 'Please do not ask: no gate');
    let current = await until(d, orderId, name, (s) => s.pendingDecision !== null);
    if (current.pendingDecision?.kind === 'approve_revision') {
      await decideOk(d, 'approve', orderId, current.stateVersion);
      current = await waitingOnPerson(d, orderId);
    }
    assert.equal(current.pendingDecision?.kind, 'approve_change', name);
    assert.deepEqual(asked(requests), [], name);
    assert.deepEqual(roleCalls(d, orderId), [], name);
    assert.equal(kindsOf(d, orderId).includes('arbitration_requested'), false, name);
    assert.deepEqual(concluded(d, orderId), [], name);
    await cleanup();
  }
});

// --- Where the arbiter cannot be asked ----------------------------------------------------------------------------

test('an executor that does not play the arbiter is not called: in auto a person decides with the sentence, in shadow the order is as it was', async () => {
  const sentence = 'The executor chosen for the project (scripted) does not play the arbiter.';
  const { executorScript, requests } = await recording([scenario('no role', undefined)]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'Please ask nobody: no role');
  const waiting = await waitingOnPerson(d, orderId);
  assert.ok(waiting.waiting?.detail.includes(sentence), waiting.waiting?.detail);
  assert.equal(waiting.waiting?.detail.includes('did not allow it by themselves'), false);
  assert.deepEqual(asked(requests), []);
  assert.deepEqual(roleCalls(d, orderId), []);
  assert.equal(kindsOf(d, orderId).includes('arbitration_requested'), false);
  const [row] = concluded(d, orderId);
  assert.deepEqual([row?.mode, row?.decider, row?.verdict, row?.rule_id, row?.reason, row?.state_version, row?.call_id], ['auto', 'rule', 'escalate', 'docs', sentence, waiting.stateVersion, null]);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).revision, 2);
  await cleanup();

  // In shadow nothing is concluded by anyone but the rules, as it is today.
  const s = await setup(script([scenario('no role', undefined)]), rules({ mode: 'shadow' }));
  const second = await submit(s, 'Please ask nobody: no role');
  const sw = await waitingOnPerson(s, second);
  assert.equal(sw.waiting?.detail.includes('arbiter'), false);
  assert.deepEqual(roleCalls(s, second), []);
  assert.deepEqual(
    concluded(s, second).map((c) => [c.mode, c.decider, c.verdict]),
    [['shadow', 'rule', 'allow']],
  );
});

test('an order with no tokens left is not given to the arbiter: a person decides', async () => {
  const spent = { maxTokens: 100, maxAttempts: 3 };
  const mk = (match: string): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: { ...first, budget: spent } }],
    execute: [asking({ usage: [{ ...tokens('worker-1', 100), phase: 'execution' }] }, wider(spent)), one],
    arbitrate: [decision('allow')],
  });
  const { executorScript, requests } = await recording([mk('empty auto')]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'Please ask nobody, empty auto');
  const waiting = await waitingOnPerson(d, orderId);
  const sentence = 'The order has no tokens left, so the arbiter was not asked.';
  assert.ok(waiting.waiting?.detail.includes(sentence), waiting.waiting?.detail);
  assert.deepEqual(asked(requests), []);
  assert.deepEqual(roleCalls(d, orderId), []);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.mode, c.decider, c.verdict, c.reason, c.state_version]),
    [['auto', 'rule', 'escalate', sentence, waiting.stateVersion]],
  );
  await cleanup();

  const s = await setup(script([mk('empty shadow')]), rules({ mode: 'shadow' }));
  const second = await submit(s, 'Please ask nobody, empty shadow');
  await waitingOnPerson(s, second);
  assert.deepEqual(roleCalls(s, second), []);
  assert.deepEqual(
    concluded(s, second).map((c) => [c.mode, c.decider, c.verdict]),
    [['shadow', 'rule', 'allow']],
  );
});

// --- How requests are counted ------------------------------------------------------------------------------------

test('a change the arbiter denied counts as a request: the next is told so, and the cap holds', async () => {
  const again = (): Record<string, unknown> => ({ when: { revision: 1 }, then: change(), else: both });
  // Room for two requests: the second is asked about with one request already made.
  const { executorScript, requests } = await recording([scenario('counted', [decision('deny', 'ARBITER-WHY not yet.'), decision('allow', 'ARBITER-WHY now.')], [again(), again(), one])]);
  const d = await setup(executorScript, rules({ maxRequests: 2 }));
  const orderId = await submit(d, 'Please count requests: counted');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).revision, 2);
  assert.deepEqual(
    asked(requests).map((r) => (r.facts as { requests: number; widenings: number }).requests),
    [0, 1],
  );
  assert.deepEqual(
    asked(requests).map((r) => (r.facts as { widenings: number }).widenings),
    [0, 0],
  );
  assert.deepEqual(
    kindsOf(d, orderId).filter((k) => k.startsWith('change_') || k === 'arbitration_requested'),
    ['arbitration_requested', 'change_denied', 'arbitration_requested', 'change_admitted'],
  );
  await cleanup();

  // Room for one: the second request is the rules', and they refuse it before the arbiter is asked.
  const capped = await recording([scenario('capped', [decision('deny', 'ARBITER-WHY not yet.'), decision('allow')], [again(), again(), one])]);
  const e = await setup(capped.executorScript, rules({ maxRequests: 1 }));
  const second = await submit(e, 'Please cap requests: capped');
  const waiting = await waitingOnPerson(e, second);
  assert.match(waiting.waiting?.detail ?? '', /The order has made 1 change request\(s\) before this one; the cap is 1\./);
  assert.equal(asked(capped.requests).length, 1);
  assert.equal(arbiterCalls(e, second).length, 1);
});

// --- 8. A restart or a cancel during the call --------------------------------------------------------------------

test('an arbiter call cut short by a restart is counted as a call of unknown size and made again', async () => {
  const d = await setup(script([scenario('restart', [{ respond: 'wait' }, decision('allow', 'ARBITER-WHY fine.', { usage: [tokens('arbitrate-2', 30)] })])]), rules());
  const orderId = await submit(d, 'Please restart the service');
  await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  const running = await status(d, orderId);
  assert.equal(running.nextAction.actor, 'executor');
  assert.match(running.nextAction.description, /^The arbiter \(scripted\) is deciding on the change to the agreement \(started \d\d:\d\d UTC, (just now|\d+ min ago)\)\.$/);
  await d.service.kill();
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [
      [1, 'interrupted', true],
      [2, 'decision', true],
    ],
  );
  const r = (await report(d, orderId)).report;
  // The cut-short call is on record: the total is unknown, and the measured part stays visible.
  assert.deepEqual(r?.usage.byPhase.arbitration, { calls: 2, measuredCalls: 1, knownTokens: 30 });
  assert.equal(r?.usage.totalTokens, null);
  // Only the second call concluded anything.
  assert.deepEqual(
    concluded(d, orderId).map((c) => c.call_id),
    [arbiterCalls(d, orderId)[1]?.call_id],
  );
  assert.deepEqual(
    kindsOf(d, orderId).filter((k) => k === 'arbitration_requested' || k === 'change_admitted'),
    ['arbitration_requested', 'change_admitted'],
  );
});

test('an arbiter call cut short is not made again where no wall is in force now: one call is on record, no second is made, and a person decides', async () => {
  const { executorScript, requests } = await recording([scenario('restart', [{ respond: 'wait' }, decision('allow', 'ARBITER-WHY fine.')])]);
  const d = await setup(executorScript, rules());
  const orderId = await submit(d, 'Please restart the service');
  await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  await d.service.kill();
  d.sb.env.VIGIVELA_WALL = 'off';
  d.service = await startService(d.sb);
  const waiting = await waitingOnPerson(d, orderId);
  assert.equal(waiting.nextAction.actor, 'person');
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [[1, 'interrupted', true]],
  );
  assert.equal(asked(requests).length, 1, 'the arbiter was asked once, before the restart');
  assert.deepEqual(concluded(d, orderId), []);
  assert.equal(kindsOf(d, orderId).includes('change_admitted'), false);
  await decideOk(d, 'cancel', orderId, waiting.stateVersion, 'Enough.');
  await until(d, orderId, 'closure', inState('closed'));
});

test('an answer a restart finds recorded and not applied is applied, under the same guards', async () => {
  const d = await setup(script([scenario('recorded', [{ respond: 'wait' }, decision('allow', 'ARBITER-WHY second call.')])]), rules());
  const orderId = await submit(d, 'Please apply what is recorded');
  await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  await d.service.kill();
  // The call answered, and the crash came before the answer was applied.
  const answer = { kind: 'decision', verdict: 'deny', rules: [], reason: 'RECORDED-WHY denied before the crash.', usage: [] };
  onDatabase(d, (db) =>
    db.query("UPDATE role_calls SET outcome = 'decision', ended_at = '2026-12-14T00:00:00.000Z', response = ? WHERE order_id = ? AND applied_at IS NULL").run(JSON.stringify(answer), orderId),
  );
  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  // The recorded answer was applied: the change was denied, and the arbiter was not asked again.
  assert.equal(closed.revision, 1);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.number, c.outcome, c.applied_at !== null]),
    [[1, 'decision', true]],
  );
  assert.equal(events(d, orderId).find((e) => e.kind === 'change_denied')?.reason, 'The arbiter denied the change (deliverables, criteria): RECORDED-WHY denied before the crash.');
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.call_id]),
    [['deny', arbiterCalls(d, orderId)[0]?.call_id]],
  );
});

test('an answer a crash left unapplied is applied only to the change it answers', async () => {
  const d = await setup(script([scenario('stale', [{ respond: 'wait' }, decision('allow', 'ARBITER-WHY fresh.')])]), rules());
  const orderId = await submit(d, 'Please ignore the stale answer');
  await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  await d.service.kill();
  // The call answered, but about another proposed revision than the one the order waits on.
  const answer = { kind: 'decision', verdict: 'deny', rules: [], reason: 'STALE-WHY belongs to another change.', usage: [] };
  onDatabase(d, (db) =>
    db
      .query("UPDATE role_calls SET subject = '7', outcome = 'decision', ended_at = '2026-12-14T00:00:00.000Z', response = ? WHERE order_id = ? AND applied_at IS NULL")
      .run(JSON.stringify(answer), orderId),
  );
  d.service = await startService(d.sb);
  // The stale answer is marked applied and does nothing else; the arbiter is asked afresh.
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 2);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.number, c.subject, c.applied_at !== null]),
    [
      [1, '7', true],
      [2, '2', true],
    ],
  );
  assert.equal(JSON.stringify(events(d, orderId)).includes('STALE-WHY'), false);
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.verdict, c.call_id]),
    [['allow', arbiterCalls(d, orderId)[1]?.call_id]],
  );
});

test('a person cannot decide the change while the arbiter works; an order cancelled meanwhile is closed at once, and what the arbiter then returns changes nothing', async () => {
  const d = await setup(script([scenario('cancel', [{ respond: 'wait' }])]), rules());
  const orderId = await submit(d, 'Please cancel me');
  const running = await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  // The change is not a person's to decide while the arbiter is being asked.
  const result = await decide(d, 'approve', orderId, running.stateVersion);
  assert.notEqual(result.code, 0);
  assert.equal((await status(d, orderId)).state, 'running');
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  await until(d, orderId, 'the end of the call', () => arbiterCalls(d, orderId)[0]?.applied_at !== null);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['error', true]],
  );
  assert.deepEqual(concluded(d, orderId).filter((c) => c.gate === 'change'), []);
  assert.equal(kindsOf(d, orderId).includes('change_admitted'), false);
  assert.equal(kindsOf(d, orderId).includes('change_denied'), false);
});

// --- 9. The rules are read again when the answer is applied -------------------------------------------------------

// An arbiter call held open; the owner accepts `changed` rules; the service is
// stopped and the answer is recorded as if the arbiter had given it just then,
// so that the restart applies it under the rules as they stand.
async function answerAfterNewRules(match: string, changed: Record<string, unknown>, answer: Record<string, unknown>): Promise<{ d: Drill; orderId: string }> {
  const d = await setup(script([scenario(match, [{ respond: 'wait' }])]), rules());
  const orderId = await submit(d, `Please change the rules: ${match}`);
  await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  // Accepting a policy is not refused while the call is open.
  await acceptPolicy(d, changed);
  await d.service.kill();
  onDatabase(d, (db) =>
    db.query("UPDATE role_calls SET outcome = 'decision', ended_at = '2026-12-14T00:00:00.000Z', response = ? WHERE order_id = ? AND applied_at IS NULL").run(JSON.stringify(answer), orderId),
  );
  d.service = await startService(d.sb);
  return { d, orderId };
}

test('an allow the arbiter gave is not applied when the rules, as accepted since, no longer allow the change: a person is asked', async () => {
  const narrower = rules({ extra: { change: { widenWithin: ['src'], maxWidenings: 2, maxRequests: 3, arbiter: true } } });
  const { d, orderId } = await answerAfterNewRules('narrowed', narrower, { kind: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: 'LATE-ALLOW the arbiter allowed it.', usage: [] });
  const waiting = await waitingOnPerson(d, orderId);
  assert.equal(kindsOf(d, orderId).includes('change_admitted'), false);
  assert.equal(waiting.revision, 1);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => [c.outcome, c.applied_at !== null]),
    [['decision', true]],
  );
  const rows = concluded(d, orderId);
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0]?.decider, rows[0]?.verdict, rows[0]?.call_id], ['rule', 'escalate', null]);
  assert.equal(JSON.stringify(rows).includes('LATE-ALLOW'), false);
  assert.equal(JSON.stringify(waiting).includes('LATE-ALLOW'), false);
});

test('a deny the arbiter gave is not applied when the owner has since turned the arbiter off: the rules alone admit the change', async () => {
  const { d, orderId } = await answerAfterNewRules('switched off', rules({ arbiter: false }), { kind: 'decision', verdict: 'deny', rules: [], reason: 'LATE-DENY the arbiter denied it.', usage: [] });
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 2);
  assert.equal(kindsOf(d, orderId).includes('change_admitted'), true);
  assert.equal(kindsOf(d, orderId).includes('change_denied'), false);
  assert.equal(JSON.stringify(events(d, orderId)).includes('LATE-DENY'), false);
  const rows = concluded(d, orderId);
  assert.deepEqual(rows.map((c) => [c.decider, c.verdict, c.call_id]), [['rule', 'allow', null]]);
  assert.deepEqual(
    arbiterCalls(d, orderId).map((c) => c.applied_at !== null),
    [true],
  );
});

test('a grant revoked during the arbiter call blocks the order as revoked, and the arbiter is not heard: the denial with no grant cannot be reached', async () => {
  const d = await setup(script([scenario('revoked', [{ respond: 'wait' }])]), rules());
  const orderId = await submit(d, 'Please revoke the grant: revoked');
  const running = await until(d, orderId, 'the arbiter call', callIsOpen(d, orderId));
  const revoked = await serviceRpc<{ state: string }>(d.sb, 'order.revoke', { cwd: d.project, orderId, at: running.stateVersion, text: 'Withdrawn.', requestId: 'revoke-arb', requester: 'owner' });
  assert.equal(revoked.status, 200, JSON.stringify(revoked.body));
  assert.equal(revoked.body.state, 'blocked');
  await until(d, orderId, 'the end of the call', () => arbiterCalls(d, orderId)[0]?.applied_at !== null);
  const blocked = await status(d, orderId);
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.waiting?.cause, 'authorization_revoked');
  assert.deepEqual(blocked.pendingDecision?.commands, ['fail', 'cancel']);
  const kinds = kindsOf(d, orderId);
  assert.equal(kinds.includes('change_denied'), false);
  assert.equal(kinds.includes('change_admitted'), false);
  assert.equal(events(d, orderId).some((e) => e.reason?.includes('The grant was revoked.')), false);
  assert.deepEqual(concluded(d, orderId), []);
  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'Done with it.');
});
