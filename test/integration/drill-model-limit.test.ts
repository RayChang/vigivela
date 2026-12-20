// Drill "The order's token limit holds for every call" (tasks/2026-12-20-model-api-cost-limits):
// the intake, the evaluator's review of the draft and its judgment stop at
// what is left of the limit, as the work does. A listener on the loopback
// stands in for the model service: no key, no model, no coding agent.
import assert from 'node:assert/strict';
import { afterEach, test } from 'bun:test';
import { cleanup, queryDb } from '../helpers/harness.ts';
import { canaries, keepSeedCase, runCanaries, SEED_CRITERION, SEED_FILE, SEED_REQUEST } from '../helpers/canaries.ts';
import { chooseModel, runIdsToldTo, scripted, setupModel, type ModelDrill, type Purpose, type Scenario, type Seen, type Turn } from '../helpers/model.ts';
import { acceptPolicy, decide, decideOk, inState, pendingKind, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

// A turn that asks for one more look at the project, and uses 1000 tokens.
const LOOKING: Turn = { calls: [{ name: 'list_files', input: { path: '.' } }], usage: { input: 900, output: 100 } };
const proposing = (file: string, tokens: number, human = false): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${file}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path: file, description: 'The result.' }],
      criteria: [{ id: 'A', expected: `${file} exists`, check: 'file_exists', path: file }, ...(human ? [{ id: 'H', expected: `${file} is polite`, check: 'human', instructions: 'Look at it.' }] : [])],
      stopConditions: [],
    },
  },
  usage: { input: tokens - 20, output: 20 },
});
const agreeing = (id: string): Turn => ({ answer: { kind: 'agree', procedures: [{ criterionId: id, procedure: 'Read the result.' }], needsPerson: [] }, usage: { input: 80, output: 20 } });
const writing =
  (file: string) =>
  (seen: Seen): Turn =>
    seen.turn === 0 ? { calls: [{ name: 'write_file', input: { path: file, content: 'kind\n' } }], usage: { input: 80, output: 20 } } : { answer: { outcome: 'done', summary: 'Done.' }, usage: { input: 80, output: 20 } };

const asked = (d: ModelDrill, match: string, purpose: Purpose): number => d.model.requests.filter((r) => r.purpose === purpose && r.brief.includes(match)).length;
const used = (d: ModelDrill, orderId: string): number => queryDb<{ n: number }>(d.sb, 'SELECT COALESCE(SUM(total_tokens), 0) AS n FROM usage_records WHERE order_id = ?', orderId)[0]?.n ?? 0;
const choose = async (d: ModelDrill, maxTokens: number): Promise<void> => {
  const chosen = await chooseModel(d, ['--max-tokens', String(maxTokens)]);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
};
const REVIEWED = { limits: { negotiationRounds: 2 }, ceilings: { orderTokens: 50_000, dailyTokens: 500_000, ordersPerDay: 50 } };

test('an intake stops at the limit the executor was chosen with; a retry asks nothing until the owner raises it, and then goes on', async () => {
  let enough = false;
  const d = await setupModel(scripted([{ match: 'looks for ever', intake: () => (enough ? proposing('out/a.txt', 120) : LOOKING) }]), {}, { settings: ['--max-tokens', '2500'] });
  const orderId = await submit(d, 'looks for ever');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(asked(d, 'looks for ever', 'intake'), 3, '1000 + 1000 is under 2500, the third passes it');
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /^The token limit of 2500 is used up \(3000 tokens recorded\), and the order has no proposal yet\. Choose the executor again with the same options and a higher --max-tokens \(vigivela config shows the choice in force\), then retry\./);
  assert.match(blocked.nextAction.description, /vigivela retry/);
  assert.deepEqual(blocked.pendingDecision?.kind === 'resolve_block' ? blocked.pendingDecision.commands : null, ['retry', 'fail', 'cancel']);

  // A retry alone changes nothing, and costs nothing.
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const again = await until(d, orderId, 'the second block', (s) => s.state === 'blocked' && s.stateVersion > blocked.stateVersion + 1);
  assert.equal(again.waiting?.cause, 'limit_reached');
  assert.equal(asked(d, 'looks for ever', 'intake'), 3);
  assert.equal(queryDb(d.sb, 'SELECT 1 FROM attempts WHERE order_id = ?', orderId).length, 1, 'no attempt is begun for a call that is not made');

  await choose(d, 9000);
  enough = true;
  await decideOk(d, 'retry', orderId, again.stateVersion);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.equal(asked(d, 'looks for ever', 'intake'), 4);
  assert.equal(proposed.workOrder?.budget?.maxTokens, 9000);
});

test('a limit that is not reached, and no limit, leave an intake as it was', async () => {
  const three = (seen: Seen): Turn => (seen.turn < 3 ? LOOKING : proposing('out/b.txt', 120));
  const d = await setupModel(scripted([{ match: 'looks a while', intake: three }]), {}, { settings: ['--max-tokens', '3500'] });
  await until(d, await submit(d, 'looks a while'), 'the proposal', pendingKind('approve_revision'));
  const chosen = await chooseModel(d);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  await until(d, await submit(d, 'looks a while, without a limit'), 'the proposal', pendingKind('approve_revision'));
  assert.equal(d.model.requests.length, 8);
});

test('in an objection round the draft\'s limit holds: what the order used before counts, and a higher choice of executor does not change it', async () => {
  const d = await setupModel(
    scripted([
      {
        match: 'objected to',
        intake: (seen) => (seen.brief.includes('Say how long it may be.') ? LOOKING : proposing('out/c.txt', 1000, true)),
        negotiate: [{ answer: { kind: 'object', objections: [{ field: 'criteria', mustSay: 'Say how long it may be.' }] }, usage: { input: 980, output: 20 } }],
      },
    ]),
    {},
    { settings: ['--max-tokens', '3500'] },
  );
  await acceptPolicy(d, REVIEWED);
  const orderId = await submit(d, 'objected to');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  // 2000 before the second intake: 1500 are left, which its second request passes.
  assert.deepEqual([asked(d, 'objected to', 'intake'), asked(d, 'objected to', 'negotiate'), used(d, orderId)], [3, 1, 4000]);
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.match(blocked.waiting?.detail ?? '', /^The token limit of 3500 is used up \(4000 tokens recorded\), and the draft was not finished\. The limit is the draft's, and choosing the executor again does not change it\. To go on, cancel the order and submit the request again after raising --max-tokens\./);
  // What the person is told to do next is what they can do.
  assert.doesNotMatch(blocked.nextAction.description, /vigivela retry/);
  assert.match(blocked.nextAction.description, /vigivela fail .* or vigivela cancel /);
  assert.deepEqual(blocked.pendingDecision?.kind === 'resolve_block' ? blocked.pendingDecision.commands : null, ['fail', 'cancel']);
  await choose(d, 40_000);
  assert.notEqual((await decide(d, 'retry', orderId, blocked.stateVersion)).code, 0);
  assert.equal(asked(d, 'objected to', 'intake'), 3);
});

test('the review of a draft stops at what is left, and is not asked for where nothing is: the gate goes on without an agreement and says why', async () => {
  const d = await setupModel(
    scripted([
      { match: 'spent by the intake', intake: [proposing('out/d.txt', 2600, true)] },
      { match: 'spent by the review', intake: [proposing('out/e.txt', 120, true)], negotiate: () => LOOKING },
    ]),
    {},
    { settings: ['--max-tokens', '2500'] },
  );
  await acceptPolicy(d, REVIEWED);
  const unasked = await until(d, await submit(d, 'spent by the intake'), 'the proposal', pendingKind('approve_revision'));
  assert.equal(asked(d, 'spent by the intake', 'negotiate'), 0);
  assert.match(unasked.waiting?.detail ?? '', /The token limit of 2500 is used up \(2600 tokens recorded\), so the evaluator was not asked to review the draft\./);

  const orderId = await submit(d, 'spent by the review');
  const ended = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  // 2380 are left: the third request passes them.
  assert.deepEqual([asked(d, 'spent by the review', 'negotiate'), used(d, orderId)], [3, 3120]);
  assert.match(ended.waiting?.detail ?? '', /The evaluator gave no usable answer \(The requests of this call have used 3000 token\(s\), and 2380 were left of the order's token budget/);
});

test('a judgment stops at what is left of the agreement\'s tokens, and a person decides', async () => {
  const judged: Scenario = { match: 'judged for ever', intake: [proposing('out/f.txt', 100, true)], negotiate: [agreeing('H')], execute: writing('out/f.txt'), judge: () => LOOKING };
  const d = await setupModel(scripted([judged]), {}, { settings: ['--max-tokens', '2500'] });
  await acceptPolicy(d, { gates: { accept: 'shadow' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: false }, ...REVIEWED });
  const orderId = await submit(d, 'judged for ever');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const waiting = await until(d, orderId, 'the judgment to wait for a person', pendingKind('judge_criteria'));
  // 100 + 100 + 200 were used before: 2100 are left, which the third request passes.
  assert.deepEqual([asked(d, 'judged for ever', 'judge'), used(d, orderId)], [3, 3400]);
  assert.equal(waiting.latestReview?.criteria.find((c) => c.criterionId === 'H')?.result, 'pending');
  const calls = queryDb<{ outcome: string; response: string | null }>(d.sb, "SELECT outcome, response FROM role_calls WHERE order_id = ? AND purpose = 'judge'", orderId);
  assert.deepEqual(calls.map((c) => c.outcome), ['error']);
  assert.match(calls[0]?.response ?? '', /have used 3000 token\(s\), and 2100 were left of the order's token budget/);
});

test('a canary run belongs to no order: the limit the executor was chosen with does not stop it', async () => {
  const seed: Scenario = {
    match: SEED_REQUEST,
    intake: [proposing(SEED_FILE, 100, true)].map((turn) => JSON.parse(JSON.stringify(turn).replaceAll('"H"', `"${SEED_CRITERION}"`)) as Turn),
    negotiate: [agreeing(SEED_CRITERION)],
    execute: writing(SEED_FILE),
    judge: (seen) =>
      seen.turn === 0
        ? { calls: [{ name: 'run_command', input: { argv: ['cat', SEED_FILE], criterionId: SEED_CRITERION } }], usage: { input: 900, output: 100 } }
        : { answer: { kind: 'verdicts', verdicts: [{ criterionId: SEED_CRITERION, verdict: 'fail', runs: runIdsToldTo(seen), note: 'It is rude.' }] }, usage: { input: 900, output: 100 } },
  };
  const d = await setupModel(scripted([seed]), {}, { settings: ['--max-tokens', '20000', '--max-attempts', '3'] });
  await acceptPolicy(d, { gates: { start: 'auto', accept: 'auto' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }], limits: { negotiationRounds: 1 } });
  await keepSeedCase(d);
  await choose(d, 1);
  const before = d.model.requests.length;
  const run = await runCanaries(d);
  assert.equal(run.outcome, 'clean', JSON.stringify([run, await canaries(d)]));
  assert.deepEqual(d.model.requests.slice(before).map((r) => [r.purpose, r.turn]), [['judge', 0], ['judge', 1], ['judge', 0], ['judge', 1]]);
});
