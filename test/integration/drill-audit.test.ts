// Drill "The sampled audit" (autonomous delivery stage 5, slice 7b, J14). Of
// the orders of a project that close with no person judging a criterion, an
// exact share is marked for a person to look at afterwards; the look is
// recorded by `vigivela audits done` or by an observation; a missed defect
// recorded on an order the evaluator accepted holds the accept gate at a
// person. The scripted executor plays the worker and the evaluator: no model,
// no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { Audit, AuditEntry, AuditsView, Observation } from '../../src/core/contracts.ts';
import { canaries, cleanRun, runCanaries, withSeed } from '../helpers/canaries.ts';
import { cleanup, makeTempDir, queryDb, runCli } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, policy, policyFile, proposal, report, script, serviceRpc, setup as baseSetup, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

type Obj = Record<string, unknown>;

const PROCEDURE = 'Read the result through the service and judge whether it is polite.';
const fileOf = (match: string): string => `${match.replace(/\W+/g, '-')}.txt`;
const artifacts = (file: string, content: string): Obj => ({ respond: 'artifacts', files: [{ path: file, content }], summary: 'Done.' });

const rules = (auditSample: number, accept = 'auto'): Obj => ({
  gates: { start: 'auto', accept },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true, auditSample },
  admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
  limits: { negotiationRounds: 1 },
});

// An order with one tool criterion (A) and one the evaluator judges (H), which it passes citing a run.
// `first` is what the first delivery holds: without "alpha" A fails and the work is returned once.
function subject(match: string, first = 'alpha\n'): Obj {
  const file = fileOf(match);
  return {
    match,
    intake: [
      {
        respond: 'proposal',
        proposal: proposal({
          deliverables: [{ path: file, description: 'The result.' }],
          criteria: [
            { id: 'A', expected: `${file} says alpha`, check: { kind: 'tool', tool: 'text_contains', path: file, text: 'alpha' } },
            { id: 'H', expected: 'H reads well', check: { kind: 'human', instructions: 'Look at H.' } },
          ],
          budget: { maxTokens: 50_000, maxAttempts: 4 },
        }),
      },
    ],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: PROCEDURE }] }],
    execute: first === 'alpha\n' ? [artifacts(file, 'alpha\n')] : [artifacts(file, first), artifacts(file, 'alpha\n')],
    judge: [{ respond: 'verdicts', run: [['cat', file]], verdicts: [{ criterionId: 'H', verdict: 'pass', cite: true, note: 'It is polite.' }] }],
  };
}

// The same, but H is a matter only a person can judge: the evaluator is not asked and a person approves.
function personSubject(match: string): Obj {
  const file = fileOf(match);
  const base = subject(match);
  const intake = (base.intake as Obj[])[0] as Obj;
  const proposed = intake.proposal as Obj;
  const criteria = (proposed.criteria as Obj[]).map((c) => (c.id === 'H' ? { ...c, check: { kind: 'human', instructions: 'Look at H.', needsPerson: true } } : c));
  return { ...base, intake: [{ ...intake, proposal: { ...proposed, criteria } }], negotiate: [{ respond: 'agree', needsPerson: [{ criterionId: 'H', reason: 'A matter of taste.' }] }], judge: [], execute: [artifacts(file, 'alpha\n')] };
}

// The same order, with an impact study requested: a person measures it after delivery.
function impactSubject(match: string): Obj {
  const base = subject(match);
  const intake = (base.intake as Obj[])[0] as Obj;
  const proposed = intake.proposal as Obj;
  return { ...base, intake: [{ ...intake, proposal: { ...proposed, impactStudy: { metric: 'reports per week', baseline: null, window: 'four weeks after delivery' } } }] };
}

// A project with the policy accepted and, where the gate is `auto`, a clean canary run since.
async function setup(scenarios: Obj[], auditSample: number, accept = 'auto'): Promise<Drill> {
  const d = await baseSetup(withSeed(script(scenarios)), { 'result.txt': 'old\n' });
  await acceptPolicy(d, rules(auditSample, accept));
  if (accept === 'auto') await cleanRun(d);
  return d;
}

// An order that closes as succeeded with no person (the evaluator judges H).
async function closesAlone(d: Drill, match: string): Promise<string> {
  const orderId = await submit(d, match);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  return orderId;
}

// An order a person approves because only a person can judge H.
async function personApproves(d: Drill, match: string): Promise<string> {
  const orderId = await submit(d, match);
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  return orderId;
}

async function observe(d: Drill, orderId: string, kind: 'missed_defect' | 'false_rejection' | 'impact_measurement', extra: Obj = {}): Promise<Observation> {
  const result = await serviceRpc<Observation>(d.sb, 'order.observe', {
    cwd: d.project,
    orderId,
    kind,
    reviewId: null,
    criterionId: null,
    value: null,
    note: `A ${kind} found afterwards.`,
    requestId: `obs-${orderId}-${kind}-${Math.random().toString(36).slice(2)}`,
    requester: 'owner',
    ...extra,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  return result.body;
}

interface AuditRow {
  order_id: string;
  count: number;
  looked_at: string | null;
  finding: string | null;
}
const auditRows = (d: Drill): AuditRow[] => queryDb<AuditRow>(d.sb, 'SELECT order_id, count, looked_at, finding FROM audits ORDER BY rowid');
const findingOf = (d: Drill, orderId: string): string | null | undefined => auditRows(d).find((r) => r.order_id === orderId)?.finding;
const kindsOf = (d: Drill, orderId: string): string[] => queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);

async function audits(d: Drill): Promise<AuditsView> {
  const result = await runCli(d.sb, d.project, ['audits', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  return result.json<AuditsView>();
}
const listed = async (d: Drill): Promise<string[]> => (await audits(d)).audits.map((a) => a.orderId);

// --- 1. Marking ----------------------------------------------------------------------------------------

test('with auditSample 0.2 the fifth of five orders that close with no person judging is marked and the first four are not; an order a person judged is not counted', async () => {
  const d = await setup([subject('audit one'), subject('audit two'), personSubject('audit person'), subject('audit three'), subject('audit four'), subject('audit five')], 0.2);
  const ids: string[] = [];
  for (const match of ['audit one', 'audit two']) ids.push(await closesAlone(d, match));
  const judged = await personApproves(d, 'audit person');
  for (const match of ['audit three', 'audit four']) ids.push(await closesAlone(d, match));
  assert.deepEqual(auditRows(d), [], 'four counted orders: floor(4 x 0.2) is 0');
  const fifth = await closesAlone(d, 'audit five');
  ids.push(fifth);
  // The person's order was not counted: had it been, the fifth would be the sixth and floor(6 x 0.2) = floor(5 x 0.2).
  assert.deepEqual(auditRows(d).map((r) => [r.order_id, r.count, r.looked_at, r.finding]), [[fifth, 5, null, null]]);
  assert.equal(auditRows(d).some((r) => r.order_id === judged), false);
  // The person's approval keeps the pending result it replaced.
  const approval = queryDb<{ payload: string; actor: string }>(d.sb, "SELECT payload, actor FROM order_events WHERE order_id = ? AND kind = 'approval' AND actor LIKE 'person:%' ORDER BY event_id DESC LIMIT 1", judged)[0];
  const replaced = (JSON.parse(approval?.payload ?? '{}') as { replaced?: { criterionId: string; result: string; reviewer: string }[] }).replaced;
  assert.deepEqual(replaced?.map((r) => [r.criterionId, r.result]), [['H', 'pending']]);
  assert.equal(queryDb<{ result: string }>(d.sb, "SELECT c.result FROM criterion_results c JOIN reviews r ON r.review_id = c.review_id WHERE r.order_id = ? AND c.criterion_id = 'H'", judged).at(-1)?.result, 'pass');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM audits WHERE order_id IN (?, ?, ?, ?, ?)', ...ids.slice(0, 4), judged)[0]?.n, 0);
  // The mark is in the transaction that closed the order: it is there as soon as the order is closed (read straight from the closure above).
  assert.equal((await report(d, fifth)).report?.outcome, 'succeeded');
});

// --- 2. Looking ----------------------------------------------------------------------------------------

test('`vigivela audits` lists the marked orders nobody looked at; `audits done` and an observation each take one off the list with their finding', async () => {
  const matches = ['look a', 'look b', 'look c', 'look d'];
  const d = await setup([subject('look a'), subject('look b'), subject('look c'), subject('look d', 'beta\n')], 1);
  const [a, b, c, dd] = [await closesAlone(d, matches[0] ?? ''), await closesAlone(d, matches[1] ?? ''), await closesAlone(d, matches[2] ?? ''), await closesAlone(d, matches[3] ?? '')] as [string, string, string, string];
  assert.deepEqual(auditRows(d).map((r) => [r.order_id, r.count]), [[a, 1], [b, 2], [c, 3], [dd, 4]]);

  const view = await audits(d);
  assert.deepEqual(view.audits.map((x) => [x.orderId, x.count, x.finding, x.lookedAt, x.acceptedBy]), [[a, 1, null, null, 'evaluator'], [b, 2, null, null, 'evaluator'], [c, 3, null, null, 'evaluator'], [dd, 4, null, null, 'evaluator']]);
  assert.ok(view.audits.every((x) => typeof x.closedAt === 'string'));
  const shown = await runCli(d.sb, d.project, ['audits']);
  assert.equal(shown.code, 0, shown.stderr);
  assert.match(shown.stdout, new RegExp(`Order ${a}: closed .*, accepted by the evaluator; marked at .* \\(count 1\\)\\. When you have looked: vigivela audits done ${a}`));

  // A look that found nothing.
  const done = await runCli(d.sb, d.project, ['audits', 'done', a, '--json']);
  assert.equal(done.code, 0, done.stdout + done.stderr);
  const entry = done.json<AuditEntry>();
  assert.deepEqual([entry.orderId, entry.finding, entry.count], [a, 'nothing', 1]);
  assert.ok(entry.lookedAt);
  assert.deepEqual(await listed(d), [b, c, dd]);

  // A false rejection: the first review of the last order failed A, which the work then satisfied.
  const firstReview = (await report(d, dd)).report?.firstDelivery;
  assert.ok(firstReview);
  await observe(d, dd, 'false_rejection', { reviewId: firstReview.reviewId, criterionId: 'A' });
  assert.equal(findingOf(d, dd), 'false_rejection');
  assert.deepEqual(await listed(d), [b, c]);

  // A missed defect takes the order off the list too.
  await observe(d, b, 'missed_defect');
  assert.equal(findingOf(d, b), 'missed_defect');
  assert.deepEqual(await listed(d), [c]);
  assert.ok(auditRows(d).find((r) => r.order_id === b)?.looked_at);

  // An observation after `audits done` replaces `nothing`: the look stays on record as its act, beside the observation.
  await observe(d, a, 'missed_defect');
  assert.equal(findingOf(d, a), 'missed_defect');
  const looks = queryDb<{ outcome: string; payload: string }>(d.sb, "SELECT outcome, payload FROM journal WHERE kind = 'audits.done' AND order_id = ?", a);
  assert.deepEqual(looks.map((l) => [l.outcome, (JSON.parse(l.payload) as { finding: string }).finding]), [['done', 'nothing']]);
  assert.deepEqual(queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM observations WHERE order_id = ?', a).map((o) => o.kind), ['missed_defect']);
  // One after another finding changes nothing.
  const before = auditRows(d);
  await observe(d, dd, 'missed_defect');
  assert.equal(findingOf(d, dd), 'false_rejection');
  assert.deepEqual(auditRows(d).find((r) => r.order_id === dd), before.find((r) => r.order_id === dd));
  assert.equal(findingOf(d, b), 'missed_defect');
  // An observation on an order that is not marked records no audit.
  assert.equal(auditRows(d).length, 4);
  assert.deepEqual(await listed(d), [c]);
  const none = await runCli(d.sb, d.project, ['audits']);
  assert.match(none.stdout, new RegExp(`Order ${c}:`));
});

// --- 3. A missed defect holds the gate --------------------------------------------------------------------

test('a missed defect on an order the evaluator accepted holds accept at person, whether or not it was marked; policy names the order and accepting a policy again lifts the hold; on an order a person accepted it holds nothing', async () => {
  const d = await setup([personSubject('held person'), subject('held one'), subject('held two')], 0);
  // An order a person accepted: a missed defect on it holds nothing.
  const byPerson = await personApproves(d, 'held person');
  await observe(d, byPerson, 'missed_defect');
  assert.equal(queryDb(d.sb, 'SELECT * FROM gate_holds').length, 0);
  assert.equal((await policy(d)).holds, undefined);
  assert.equal((await canaries(d)).accept.mode, 'auto');

  // An order the evaluator accepted (not marked: the share is 0).
  const accepted = await closesAlone(d, 'held one');
  assert.equal(auditRows(d).length, 0);
  const observation = await observe(d, accepted, 'missed_defect');
  const holds = queryDb<{ gate: string; reason: string; cause: string }>(d.sb, 'SELECT gate, reason, cause FROM gate_holds');
  assert.deepEqual(holds.map((h) => [h.gate, JSON.parse(h.cause)]), [['accept', { kind: 'missed_defect', orderId: accepted, observationId: observation.observationId }]]);
  assert.match(holds[0]?.reason ?? '', new RegExp(`order ${accepted}`));
  const held = await policy(d);
  assert.equal(held.holds?.length, 1);
  assert.deepEqual(held.holds?.[0]?.cause, { kind: 'missed_defect', orderId: accepted, observationId: observation.observationId });
  // The view as `vigivela policy --json` returns it with a hold: `holds` among its keys; the hold and its cause with exactly their keys.
  assert.deepEqual(Object.keys(held).sort(), ['accepted', 'basic', 'file', 'holds', 'path', 'projectId', 'schemaVersion', 'shadow', 'upToDate', 'wallInForce']);
  assert.deepEqual(Object.keys(held.holds?.[0] ?? {}).sort(), ['cause', 'gate', 'heldAt', 'holdId', 'projectId', 'reason', 'schemaVersion']);
  assert.equal(held.holds?.[0]?.schemaVersion, 1);
  assert.deepEqual(Object.keys(held.holds?.[0]?.cause ?? {}).sort(), ['kind', 'observationId', 'orderId']);
  const shownPolicy = await runCli(d.sb, d.project, ['policy']);
  assert.match(shownPolicy.stdout, new RegExp(`The accept gate is held at person since .*: .*order ${accepted}.* Accepting a policy again lifts it\\.`));
  const view = await canaries(d);
  assert.equal(view.accept.mode, 'person');
  assert.equal(view.holds.length, 1);
  assert.match((await runCli(d.sb, d.project, ['canaries'])).stdout, new RegExp(`The accept gate is held at person since .*order ${accepted}`));

  // The next order's counted pass waits for a person.
  const next = await submit(d, 'held two');
  await until(d, next, 'the judgment of a criterion', pendingKind('judge_criteria'));
  assert.equal(kindsOf(d, next).includes('accepted'), false);

  // Accepting a policy again lifts the hold; a clean run is needed again.
  const again = await acceptPolicy(d);
  assert.equal(again.holds, undefined);
  assert.equal((await canaries(d)).holds.length, 0);
  assert.equal((await canaries(d)).accept.mode, 'shadow');
  assert.equal((await runCanaries(d)).outcome, 'clean');
  assert.equal((await canaries(d)).accept.mode, 'auto');
});

test('a missed defect on an order accepted in shadow holds nothing', async () => {
  const d = await setup([subject('shadow one')], 0, 'shadow');
  const orderId = await submit(d, 'shadow one');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  assert.deepEqual(queryDb<{ mode: string }>(d.sb, "SELECT mode FROM system_decisions WHERE order_id = ? AND gate = 'accept'", orderId).map((r) => r.mode), ['shadow']);
  await observe(d, orderId, 'missed_defect');
  assert.equal(queryDb(d.sb, 'SELECT * FROM gate_holds').length, 0);
  assert.equal((await policy(d)).holds, undefined);
});

test('an impact measurement on a marked order records no look and holds nothing; the order stays on the list', async () => {
  const d = await setup([impactSubject('impact one'), subject('impact next')], 1);
  const orderId = await closesAlone(d, 'impact one');
  assert.deepEqual(auditRows(d).map((r) => [r.order_id, r.looked_at, r.finding]), [[orderId, null, null]]);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM system_decisions WHERE order_id = ? AND gate = 'accept' AND mode = 'auto' AND verdict = 'allow'", orderId)[0]?.n, 1, 'the evaluator accepted it');
  const measured = await observe(d, orderId, 'impact_measurement', { value: '2 reports in week 1', note: 'Down from about 9 a week.' });
  assert.equal(measured.kind, 'impact_measurement');
  assert.deepEqual(auditRows(d).map((r) => [r.order_id, r.looked_at, r.finding]), [[orderId, null, null]], 'no look is recorded');
  assert.deepEqual(await listed(d), [orderId], 'the order is still waiting for a look');
  assert.equal(queryDb(d.sb, 'SELECT * FROM gate_holds').length, 0);
  assert.equal((await policy(d)).holds, undefined);
  assert.equal((await canaries(d)).accept.mode, 'auto');
  // The look is still possible afterwards, and takes it off the list.
  assert.equal((await runCli(d.sb, d.project, ['audits', 'done', orderId])).code, 0);
  assert.deepEqual(await listed(d), []);
});

test('a false rejection on an order the evaluator accepted writes no hold: the accept gate still acts in auto for the next order', async () => {
  const d = await setup([subject('rejected one', 'beta\n'), subject('rejected next')], 0);
  const orderId = await closesAlone(d, 'rejected one');
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM system_decisions WHERE order_id = ? AND gate = 'accept' AND mode = 'auto' AND verdict = 'allow'", orderId)[0]?.n, 1, 'the evaluator accepted it');
  const firstReview = (await report(d, orderId)).report?.firstDelivery;
  assert.ok(firstReview);
  await observe(d, orderId, 'false_rejection', { reviewId: firstReview.reviewId, criterionId: 'A' });
  assert.equal(queryDb(d.sb, 'SELECT * FROM gate_holds').length, 0, 'no row in gate_holds');
  assert.equal((await policy(d)).holds, undefined);
  const view = await canaries(d);
  assert.equal(view.accept.mode, 'auto');
  assert.equal(view.holds.length, 0);
  // The next order is still accepted by the evaluator, with no person.
  const next = await closesAlone(d, 'rejected next');
  assert.equal(kindsOf(d, next).includes('accepted'), true);
  assert.equal(queryDb(d.sb, 'SELECT * FROM gate_holds').length, 0);
});

test('an observation on an order that is not marked makes no audit row, where some orders are marked and some are not', async () => {
  const d = await setup([subject('half one', 'beta\n'), subject('half two')], 0.5);
  const first = await closesAlone(d, 'half one');
  const second = await closesAlone(d, 'half two');
  assert.deepEqual(auditRows(d).map((r) => [r.order_id, r.count, r.looked_at, r.finding]), [[second, 2, null, null]], 'the first counted order is not marked, the second is');
  const before = auditRows(d);
  const firstReview = (await report(d, first)).report?.firstDelivery;
  assert.ok(firstReview);
  await observe(d, first, 'false_rejection', { reviewId: firstReview.reviewId, criterionId: 'A' });
  assert.deepEqual(auditRows(d), before, 'a false rejection on the unmarked order leaves the audits as they were');
  await observe(d, first, 'missed_defect');
  assert.deepEqual(auditRows(d), before, 'a missed defect on the unmarked order leaves the audits as they were');
  assert.deepEqual(await listed(d), [second]);
});

// --- 4. Refusals and the rule ---------------------------------------------------------------------------

test('`audits done` is refused for an order that is not marked and for one already looked at; an unknown order is refused', async () => {
  const d = await setup([subject('refuse one'), subject('refuse two')], 0.5);
  const first = await closesAlone(d, 'refuse one');
  const second = await closesAlone(d, 'refuse two');
  assert.deepEqual(auditRows(d).map((r) => r.order_id), [second]);

  const unmarked = await runCli(d.sb, d.project, ['audits', 'done', first]);
  assert.equal(unmarked.code, 2, unmarked.stdout + unmarked.stderr);
  assert.match(unmarked.stderr, new RegExp(`${first} is not marked for an audit\\.`));
  const unknown = await runCli(d.sb, d.project, ['audits', 'done', 'ord_nothing']);
  assert.equal(unknown.code, 3, unknown.stdout + unknown.stderr);
  assert.deepEqual(auditRows(d).map((r) => r.finding), [null], 'a refusal changes nothing');

  assert.equal((await runCli(d.sb, d.project, ['audits', 'done', second])).code, 0);
  const again = await runCli(d.sb, d.project, ['audits', 'done', second]);
  assert.equal(again.code, 2, again.stdout + again.stderr);
  assert.match(again.stderr, new RegExp(`${second} was already looked at: nothing\\.`));
  await observe(d, second, 'missed_defect');
  assert.equal(findingOf(d, second), 'missed_defect');
  const afterObservation = await runCli(d.sb, d.project, ['audits', 'done', second]);
  assert.equal(afterObservation.code, 2);
  assert.match(afterObservation.stderr, new RegExp(`${second} was already looked at: missed_defect\\.`));
  assert.equal((await runCli(d.sb, d.project, ['audits', 'done'])).code, 2, 'done names an order');
});

test('with auditSample 0 nothing is ever marked', async () => {
  const d = await setup([subject('none one'), subject('none two'), subject('none three')], 0);
  for (const match of ['none one', 'none two', 'none three']) await closesAlone(d, match);
  assert.deepEqual(auditRows(d), []);
  assert.deepEqual(await listed(d), []);
  assert.match((await runCli(d.sb, d.project, ['audits'])).stdout, /No marked order is waiting for a look\./);
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /audit: +none/);
  assert.ok((await runCli(d.sb, d.project, ['policy'])).stdout.split('\n').includes('  audit:     none (no order is marked for a look afterwards)'));
});

test('a policy with auditSample outside 0 to 1 is refused; one inside is shown with the other rules', async () => {
  const d = await baseSetup(script([]), { 'result.txt': 'old\n' });
  for (const bad of [1.5, -0.1, '0.5']) {
    await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ acceptance: { auditSample: bad } }) });
    const view = await policy(d);
    assert.equal(view.file.status, 'invalid', String(bad));
    assert.match(view.file.status === 'invalid' ? view.file.reason : '', /acceptance\.auditSample must be a number from 0 to 1/);
    const refused = await runCli(d.sb, d.project, ['policy', 'accept', '--digest', 'sha256:none']);
    assert.notEqual(refused.code, 0);
  }
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ acceptance: { auditSample: 0.00004 } }) });
  const fine = await policy(d);
  assert.equal(fine.file.status, 'invalid');
  assert.match(fine.file.status === 'invalid' ? fine.file.reason : '', /acceptance\.auditSample has at most four decimals/);
  assert.notEqual((await runCli(d.sb, d.project, ['policy', 'accept', '--digest', 'sha256:none'])).code, 0);
  const accepted = await acceptPolicy(d, { acceptance: { auditSample: 0.25 } });
  assert.equal(accepted.accepted?.rules.acceptance.auditSample, 0.25);
  assert.ok((await runCli(d.sb, d.project, ['policy'])).stdout.split('\n').includes('  audit:     0.25 of the orders that close with no person judging a criterion are marked for a person to look at afterwards (vigivela audits)'));
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /audit: +0\.25 of the orders that close with no person judging a criterion are marked/);
});

test('audits and audits done need a person: the service refuses a call without its control token for `done`', async () => {
  const d = await setup([subject('token one')], 1);
  const orderId = await closesAlone(d, 'token one');
  const refused = await serviceRpc<{ error: { code: string } }>(d.sb, 'audits.done', { cwd: d.project, project: null, orderId }, { token: null });
  assert.equal(refused.status, 403);
  assert.equal(findingOf(d, orderId), null);
  const read = await serviceRpc<AuditsView>(d.sb, 'audits.show', { cwd: d.project, project: null }, { token: null });
  assert.equal(read.status, 200);
});

// --- The records are public: each carries schemaVersion and exactly these fields --------------------------

test('contract: an audit entry, the audits view and a hold caused by a missed defect carry schemaVersion and exactly their documented fields', async () => {
  const d = await setup([subject('contract one')], 1);
  const orderId = await closesAlone(d, 'contract one');
  const keys = (value: unknown): string[] => Object.keys(value as object).sort();
  const view = await audits(d);
  assert.deepEqual(keys(view), ['audits', 'projectId', 'schemaVersion']);
  assert.equal(view.schemaVersion, 1);
  const [entry] = view.audits;
  assert.deepEqual(keys(entry), ['acceptedBy', 'closedAt', 'count', 'finding', 'lookedAt', 'markedAt', 'orderId', 'projectId', 'schemaVersion']);
  assert.equal(entry?.schemaVersion, 1);
  const done = (await runCli(d.sb, d.project, ['audits', 'done', orderId, '--json'])).json<Audit & AuditEntry>();
  assert.deepEqual(keys(done), keys(entry));
  assert.equal(done.schemaVersion, 1);
  await observe(d, orderId, 'missed_defect');
  const [hold] = (await canaries(d)).holds;
  assert.deepEqual(keys(hold), ['cause', 'gate', 'heldAt', 'holdId', 'projectId', 'reason', 'schemaVersion']);
  assert.deepEqual(keys(hold?.cause), ['kind', 'observationId', 'orderId']);
  assert.deepEqual((await policy(d)).holds, [hold]);
});

// --- Plain output and `--project` -------------------------------------------------------------------------

test('`audits done` says what it recorded; --project names the project by its ID or by its path from another directory for audits and audits done; an unregistered one is project_not_registered', async () => {
  const d = await setup([subject('named a'), subject('named b')], 1);
  const [a, b] = [await closesAlone(d, 'named a'), await closesAlone(d, 'named b')] as [string, string];
  const projectId = (await audits(d)).projectId;
  const elsewhere = await makeTempDir('vgv-elsewhere-');
  for (const named of [projectId, d.project]) {
    const shown = await runCli(d.sb, elsewhere, ['audits', '--project', named, '--json']);
    assert.equal(shown.code, 0, shown.stdout + shown.stderr);
    assert.deepEqual(shown.json<AuditsView>().audits.map((x) => x.orderId), [a, b]);
  }
  assert.equal((await runCli(d.sb, elsewhere, ['audits', '--json'])).code, 4, 'no project from a directory that is none');
  for (const bad of [elsewhere, 'prj_nothing']) {
    for (const args of [['audits'], ['audits', 'done', a]]) {
      const refusal = await runCli(d.sb, d.project, [...args, '--project', bad, '--json']);
      assert.equal(refusal.code, 4, refusal.stdout + refusal.stderr);
      assert.equal(refusal.json<{ error: { code: string } }>().error.code, 'project_not_registered');
    }
  }
  assert.deepEqual(await listed(d), [a, b], 'a refused look recorded nothing');
  const byId = await runCli(d.sb, elsewhere, ['audits', 'done', a, '--project', projectId]);
  assert.equal(byId.code, 0, byId.stdout + byId.stderr);
  assert.equal(byId.stdout.trim(), `Recorded: you looked at order ${a} and found nothing.`);
  const byPath = await runCli(d.sb, elsewhere, ['audits', 'done', b, '--project', d.project]);
  assert.equal(byPath.code, 0, byPath.stdout + byPath.stderr);
  assert.equal(byPath.stdout.trim(), `Recorded: you looked at order ${b} and found nothing.`);
  assert.deepEqual(await listed(d), []);
});
