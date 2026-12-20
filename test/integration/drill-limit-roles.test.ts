// Drill "The judging roles wait as well" (tasks/2026-12-20-subscription-limit-wait, section 3). A role whose answer
// decides or shapes something meets the limit of the subscription: the order waits as it does for work, the same role
// is asked again once the limit has ended, and nobody is asked. Where the role only gives an opinion (`shadow`) a
// person decides at once, as before. The scripted executor plays the worker and the roles.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { OrderStatus } from '../../src/core/contracts.ts';
import { cleanRun, withSeed } from '../helpers/canaries.ts';
import { cleanup, queryDb } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, proposal, report, script, setup, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const SAID = "Claude Code reports that its usage limit is reached: You've hit your session limit · resets 3pm (Asia/Taipei)";
const LIMIT = { respond: 'unavailable', reason: 'quota', detail: SAID, passes: { until: null } };
// The limit ended this call after the role had worked for a while.
const cutOff = (n: number): Record<string, unknown> => ({ ...LIMIT, usage: [{ callId: `cut-${n}`, source: 'scripted', inputTokens: 100, outputTokens: 50, totalTokens: 150 }] });
const QUICK = { resumeFirstDelaySeconds: 0.002, resumeAttempts: 2, resumeMaxWaitHours: 1 };

const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const human = (id: string): Record<string, unknown> => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: `Look at ${id}.` } });
const result = (content: string, path = 'result.txt'): Record<string, unknown> => ({ respond: 'artifacts', files: [{ path, content }] });
const AGREE = { respond: 'agree', procedures: [] };

const outcomes = (d: Drill, orderId: string, purpose: string): string[] =>
  queryDb<{ outcome: string | null }>(d.sb, 'SELECT outcome FROM role_calls WHERE order_id = ? AND purpose = ? ORDER BY rowid', orderId, purpose).map((c) => c.outcome ?? 'open');
const made = (d: Drill, orderId: string, purpose: string): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = ?', orderId, purpose)[0]?.n ?? -1;
const count = (d: Drill, orderId: string, kind: string): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM order_events WHERE order_id = ? AND kind = ?', orderId, kind)[0]?.n ?? -1;
const personActs = (d: Drill, orderId: string): string[] =>
  queryDb<{ kind: string }>(d.sb, "SELECT kind FROM order_events WHERE order_id = ? AND actor LIKE 'person:%' ORDER BY event_id", orderId).map((e) => e.kind);
const persons = (s: OrderStatus): boolean => s.state === 'waiting_for_executor' && s.nextAction.actor === 'person';

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// --- The review of the draft -----------------------------------------------------------------------------

test('the review of a draft that meets the limit is made after it: the draft is written once, and nobody is asked before the approval', async () => {
  const d = await setup(script([{ match: 'work', intake: [{ respond: 'proposal', proposal: proposal() }], negotiate: [LIMIT, LIMIT, AGREE], execute: [result('x\n')] }]));
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { ...QUICK, negotiationRounds: 1 } });
  const orderId = await submit(d, 'Do the work');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(outcomes(d, orderId, 'negotiate'), ['unavailable', 'unavailable', 'agree']);
  assert.equal(made(d, orderId, 'intake'), 1, 'the draft is not written again');
  assert.equal(count(d, orderId, 'resumed'), 2);
  assert.deepEqual(personActs(d, orderId), []);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test("a role's refusals count in the order's row: three reviews of the draft cut off in a row go to a person, whose retry asks the evaluator again", async () => {
  const d = await setup(script([{ match: 'work', intake: [{ respond: 'proposal', proposal: proposal() }], negotiate: [cutOff(1), cutOff(2), cutOff(3), AGREE], execute: [result('x\n')] }]));
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { ...QUICK, negotiationRounds: 1 } });
  const orderId = await submit(d, 'Do the work');
  const asked = await until(d, orderId, 'the bound', persons);
  const tried = asked.pendingDecision?.kind === 'resolve_block' ? (asked.pendingDecision.brief?.tried.at(-1)?.what ?? '') : '';
  assert.match(tried, /cut off the work 3 times in a row.*A person decides\./);
  await decideOk(d, 'retry', orderId, asked.stateVersion);
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(outcomes(d, orderId, 'negotiate'), ['unavailable', 'unavailable', 'unavailable', 'agree']);
  assert.equal(made(d, orderId, 'intake'), 1, 'the retry asks the evaluator, and does not write the draft again');
});

// --- The judgment at `accept` ------------------------------------------------------------------------------

const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];
const judged = (judge: unknown[]): Record<string, unknown> => ({
  match: 'judge it',
  intake: [{ respond: 'proposal', proposal: proposal({ criteria: [contains('A', 'result.txt', 'alpha'), human('H')], budget: { maxTokens: 50_000, maxAttempts: 4 } }) }],
  negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: 'Read result.txt through the service and judge whether it is polite.' }] }],
  execute: [result('alpha\n')],
  judge,
});
const PASS = { respond: 'verdicts', run: [['cat', 'result.txt']], verdicts: [{ criterionId: 'H', verdict: 'pass', cite: true, note: 'It is polite.' }] };
const judging = (accept: 'auto' | 'shadow'): Record<string, unknown> => ({
  gates: { start: 'auto', accept, resume: 'auto' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: ADMISSION,
  limits: { ...QUICK, negotiationRounds: 1 },
});
const reviews = (d: Drill, orderId: string): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reviews WHERE order_id = ?', orderId)[0]?.n ?? -1;

test('with accept at auto a judgment that meets the limit is made after it: one review, and the order closes with no person', async () => {
  const d = await setup(withSeed(script([judged([LIMIT, LIMIT, PASS])])), { 'result.txt': 'old\n' });
  await acceptPolicy(d, judging('auto'));
  await cleanRun(d);
  const orderId = await submit(d, 'judge it');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(outcomes(d, orderId, 'judge'), ['unavailable', 'unavailable', 'verdicts']);
  assert.equal(reviews(d, orderId), 1, 'a refused judgment records no review');
  assert.equal(made(d, orderId, 'execute'), 1);
  assert.deepEqual(personActs(d, orderId), []);
});

test('with accept in shadow the evaluator only gives an opinion: at the limit a person judges at once, and the record says why the opinion is missing', async () => {
  const d = await setup(script([judged([LIMIT])]), { 'result.txt': 'old\n' });
  await acceptPolicy(d, judging('shadow'));
  const orderId = await submit(d, 'judge it');
  const waiting = await until(d, orderId, 'the judgment of a person', pendingKind('judge_criteria'));
  assert.deepEqual(outcomes(d, orderId, 'judge'), ['unavailable']);
  assert.equal(count(d, orderId, 'resumed'), 0);
  const [conclusion] = queryDb<{ verdict: string; reason: string }>(d.sb, "SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'accept'", orderId);
  assert.equal(conclusion?.verdict, 'escalate');
  assert.match(conclusion?.reason ?? '', /could not be asked \(quota/);
  await decideOk(d, 'approve', orderId, waiting.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

// --- The resolver ------------------------------------------------------------------------------------------

const A = [contains('A', 'result.txt', 'alpha')];

test('a resolver that meets the limit at a block is asked again after it, and the refused call uses none of its runs', async () => {
  const d = await setup(
    script([
      {
        match: 'stuck',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: { maxTokens: null, maxAttempts: 6 } }) }],
        execute: [result('one\n'), result('two\n'), result('three\n'), { when: { resolutionContains: 'Write the word alpha' }, then: result('alpha\n'), else: result('still wrong\n') }],
        resolve: [LIMIT, { respond: 'approach', approach: 'Try three.' }, { respond: 'approach', approach: 'Write the word alpha into result.txt.' }],
      },
    ]),
  );
  await acceptPolicy(d, { gates: { unblock: 'auto', resume: 'auto' }, limits: { ...QUICK, resolutionRuns: 2, reviewRounds: 9 } });
  const orderId = await approved(d, 'Get stuck twice');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(outcomes(d, orderId, 'resolve'), ['unavailable', 'approach', 'approach']);
  assert.deepEqual(personActs(d, orderId), ['approval']);
  const blocks = (await report(d, orderId)).report?.autonomy?.blocks ?? [];
  assert.equal(blocks.some((b) => b.endedAt === null), false, 'no block is left open');
});

test('a resolver that meets the limit while it answers a question of the worker is asked again after it', async () => {
  const QUESTION = { respond: 'question', question: 'Which file holds the totals?', expectedDecision: 'A file path.', evidence: ['The request names none.'], category: 'fact_about_project' };
  const d = await setup(
    script([
      {
        match: 'totals',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: A, budget: { maxTokens: null, maxAttempts: 6 } }) }],
        execute: Array.from({ length: 6 }, () => ({ when: { answerContains: 'totals.csv' }, then: result('alpha\n'), else: QUESTION })),
        resolve: [LIMIT, { respond: 'answer', answer: 'data/totals.csv', assumed: false, evidence: ['docs/totals.txt names it.'] }],
      },
    ]),
    { 'docs/totals.txt': 'The totals are kept in data/totals.csv.\n' },
  );
  await acceptPolicy(d, { gates: { clarify: 'auto', resume: 'auto' }, limits: { ...QUICK, resolutionRuns: 2 } });
  const orderId = await approved(d, 'Find the totals');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(outcomes(d, orderId, 'resolve'), ['unavailable', 'answer']);
  assert.deepEqual(personActs(d, orderId), ['approval']);
});

// --- The arbiter -------------------------------------------------------------------------------------------

test('an arbiter that meets the limit is asked again after it, and the change is made with no person', async () => {
  const budget = { maxTokens: 20_000, maxAttempts: 3 };
  const first = proposal({ deliverables: [{ path: 'docs/a.md', description: 'The file docs/a.md.' }], criteria: [contains('A', 'docs/a.md', 'done')], budget });
  const wider = proposal({
    deliverables: [
      { path: 'docs/a.md', description: 'The file docs/a.md.' },
      { path: 'docs/b.md', description: 'The file docs/b.md.' },
    ],
    criteria: [contains('A', 'docs/a.md', 'done'), contains('B', 'docs/b.md', 'done')],
    budget,
  });
  const both = { respond: 'artifacts', files: ['docs/a.md', 'docs/b.md'].map((path) => ({ path, content: 'done\n' })) };
  const d = await setup(
    script([
      {
        match: 'widen',
        intake: [{ respond: 'proposal', proposal: first }],
        execute: [{ when: { revision: 1 }, then: { respond: 'change', proposal: wider, reason: 'The work needs a second note.' }, else: both }, both],
        arbitrate: [LIMIT, LIMIT, { respond: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: 'It adds one file inside docs.' }],
      },
    ]),
  );
  await acceptPolicy(d, {
    gates: { start: 'auto', change: 'auto', resume: 'auto' },
    admission: [{ id: 'docs', writes: ['docs'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 4 }],
    change: { widenWithin: ['docs'], maxWidenings: 2, maxRequests: 3, arbiter: true },
    ceilings: { orderTokens: 100_000, dailyTokens: 1_000_000, ordersPerDay: 50 },
    limits: QUICK,
  });
  const orderId = await submit(d, 'widen');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(outcomes(d, orderId, 'arbitrate'), ['unavailable', 'unavailable', 'decision']);
  assert.deepEqual(personActs(d, orderId), []);
});
