// Drill "Other models than the usual one". The owner lets a lighter model try clear orders: it has one try, at high
// effort, and whatever ends it the usual model goes on at medium with all the attempts of the agreement. The owner lets a
// stronger model do large orders, and take over those that still come back after the usual one's last level. Which orders
// are clear: test/unit/protected-paths.test.ts. Which model it is: test/unit/looks.test.ts. Which step comes next:
// test/unit/ladder.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService } from '../helpers/harness.ts';
import { acceptChecks, acceptPolicy, checksFile, decideOk, inState, pendingKind, proposal, report, setup, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

type Obj = Record<string, unknown>;
const uses = (model: string): Obj[] => [{ callId: `work-${model}-$seq`, phase: 'execution', source: 'scripted', inputTokens: 5, outputTokens: 5, totalTokens: 10, models: [{ model, inputTokens: 5, outputTokens: 5 }] }];
// What a call of the work does, by the order's name and the model that is asked.
const wrote = (name: string, model: string, text: string): Obj => ({ respond: 'artifacts', files: [{ path: `${name}.txt`, content: `${text}\n` }], usage: uses(model) });
const GONE = { respond: 'unavailable', reason: 'other', detail: 'There is no model small here.', notOffered: true };
const ENDED = { respond: 'error', message: 'It gave no answer that can be used.', retryable: false };
const PASSING = { respond: 'error', message: 'The model service answered 529.', retryable: true };

// An order of its own file and check. `lighter`: what the lighter model does, call by call; the usual one always gets it right.
const order = (name: string, lighter: Obj[], more: Obj = {}, kind = 'clear'): Obj => ({
  match: name,
  intake: [{
    respond: 'proposal',
    proposal: proposal({
      goal: `Write ${name}`,
      deliverables: [{ path: `${name}.txt`, description: name }],
      criteria: [{ id: 'A', expected: 'it is right', check: { kind: 'command', name } }],
      budget: { maxTokens: null, maxAttempts: 1 },
      workKind: { kind, reason: 'One file, and a check that reads it.', shownBy: 'A' },
      ...more,
    }),
  }],
  execute: [0, 1, 2].map((n) => ({ when: { model: 'small' }, then: lighter[n] ?? { respond: 'error', message: 'It was asked once too often.', retryable: false }, else: wrote(name, 'mid', 'right') })),
});

// An order for the stronger model: what that one does, call by call; the usual one does `usual` every time.
const above = (name: string, kind: string, big: Obj, usual: Obj, more: Obj = {}): Obj => ({ ...order(name, [], more, kind), execute: [0, 1, 2].map(() => ({ when: { model: 'big' }, then: big, else: usual })) });

async function project(orders: Obj[], script: Obj = {}): Promise<{ d: Drill; asked: (name: string) => string[] }> {
  const record = join(await makeTempDir('vigivela-asked-'), 'asked.jsonl');
  const names = orders.map((o) => String(o.match));
  const d = await setup({ name: 'scripted', version: '1', capabilities: ['workspace.write'], model: 'mid', lighter: 'small', ...script, record, scenarios: orders }, {
    '.vigivela/checks.json': checksFile(names.map((name) => ({ name, expected: 'it is right', run: ['sh', 'check.sh', name], timeoutSeconds: 20 }))),
    'check.sh': 'grep -q right "$1.txt"\n',
  });
  await acceptChecks(d);
  const asked = (name: string): string[] => readFileSync(record, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { purpose: string; model: string; effort?: string; request: { originalRequest: string } })
    .filter((c) => c.purpose === 'execute' && c.request.originalRequest.includes(name)).map((c) => `${c.model} ${c.effort}`);
  return { d, asked };
}

async function approved(d: Drill, name: string): Promise<string> {
  const orderId = await submit(d, `Write ${name}`);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}
const done = async (d: Drill, orderId: string): Promise<OrderStatus> => {
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded', JSON.stringify(closed.waiting));
  return closed;
};
const ends = (d: Drill, orderId: string): string[] => queryDb<{ reason: string }>(d.sb, "SELECT reason FROM order_events WHERE order_id = ? AND kind = 'other_model_ended'", orderId).map((e) => e.reason);

const statusText = async (d: Drill, orderId: string): Promise<string> => (await runCli(d.sb, d.project, ['status', orderId])).stdout;

test('a lighter model has one try at clear work; where the service may go on by itself, the usual one takes over with nobody asked and all its attempts; a stronger one does large work and what still comes back', async () => {
  const { d, asked } = await project([
    above('india', 'large', wrote('india', 'big', 'right'), wrote('india', 'mid', 'wrong')),
    above('juliett', 'usual', wrote('juliett', 'big', 'right'), wrote('juliett', 'mid', 'wrong'), { budget: { maxTokens: null, maxAttempts: 3 } }),
    above('kilo', 'large', GONE, wrote('kilo', 'mid', 'right')),
    {
      ...above('november', 'large', wrote('november', 'big', 'right'), wrote('november', 'mid', 'wrong'), {
        criteria: [{ id: 'A', expected: 'it is right', check: { kind: 'command', name: 'november' } }, { id: 'B', expected: 'it reads well', check: { kind: 'human', instructions: 'Read it.' } }],
      }),
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'B', procedure: 'Read november.txt.' }] }],
      judge: [{ respond: 'verdicts', run: [['cat', 'november.txt']], verdicts: [{ criterionId: 'B', verdict: 'pass', cite: true, note: 'It reads well.' }], usage: uses('mid') }],
    },
    {
      ...above('oscar', 'large', { ...GONE, usage: uses('big') }, wrote('oscar', 'mid', 'right'), {
        criteria: [{ id: 'A', expected: 'it is right', check: { kind: 'command', name: 'oscar' } }, { id: 'B', expected: 'it reads well', check: { kind: 'human', instructions: 'Read it.' } }],
      }),
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'B', procedure: 'Read oscar.txt.' }] }],
      judge: [{ respond: 'verdicts', run: [['cat', 'oscar.txt']], verdicts: [{ criterionId: 'B', verdict: 'pass', cite: true, note: 'It reads well.' }], usage: uses('mid') }],
    },
    order('alpha', [wrote('alpha', 'small', 'wrong')]),
    order('bravo', [ENDED]),
    order('charlie', [PASSING, { respond: 'question', question: 'Which one?' }, wrote('charlie', 'small', 'right')], { budget: { maxTokens: null, maxAttempts: 2 } }),
    order('delta', [], {}, 'usual'),
    order('echo', [{ respond: 'artifacts', ignorePublishErrors: true, files: ['a', 'b', 'c'].map((path) => ({ path, content: 'x' })) }]),
  ], { stronger: 'big', efforts: ['medium', 'high'], looks: [{ model: 'big' }], weaker: ['mid'] });
  const limits = { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 1 };
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { ...limits, reviewRounds: 1 } });

  // Its result failed the check. One attempt was agreed and one round of review is allowed: neither was the try's.
  const alpha = await approved(d, 'alpha');
  await done(d, alpha);
  assert.deepEqual(asked('alpha'), ['small high', 'mid medium']);
  assert.match(ends(d, alpha)[0] ?? '', /^Review 1 failed A\. The usual model goes on with the order\.$/);
  const told = (await report(d, alpha)).report;
  assert.deepEqual([told?.workKind?.kind, told?.modelsNotToBeHad], ['clear', undefined]);
  assert.deepEqual(told?.workedBy, [{ model: 'small', whose: 'lighter', attempts: 1, effort: 'high' }, { model: 'mid', whose: 'usual', attempts: 1, effort: 'medium' }]);
  const text = (await runCli(d.sb, d.project, ['status', alpha])).stdout;
  assert.match(text, /^ {2}kind of work: {2}simple and clear: One file, and a check that reads it\.$/m);
  assert.match(text, /^ {2}worked by: {5}small \(a lighter model\): 1 attempt, at high effort$/m);

  const bravo = await approved(d, 'bravo');
  await done(d, bravo);
  assert.deepEqual([asked('bravo'), ends(d, bravo).length], [['small high', 'mid medium'], 1]);

  // A failure that passes and a question leave it its try.
  const charlie = await approved(d, 'charlie');
  const question = await until(d, charlie, 'the question', pendingKind('answer_question'));
  assert.equal((await runCli(d.sb, d.project, ['reply', charlie, 'The first.', '--at', String(question.stateVersion)])).code, 0);
  await done(d, charlie);
  assert.deepEqual([asked('charlie'), ends(d, charlie)], [['small high', 'small high', 'small high'], []]);

  const delta = await approved(d, 'delta');
  await done(d, delta);
  assert.deepEqual(asked('delta'), ['mid medium']);

  // After refused writes a person decides, as without the switch; their retry is the usual model's.
  const echo = await approved(d, 'echo');
  const blocked = await until(d, echo, 'the block', inState('blocked'));
  assert.deepEqual([blocked.waiting?.cause, ends(d, echo).length], ['out_of_scope', 1]);
  await decideOk(d, 'retry', echo, blocked.stateVersion);
  await done(d, echo);
  assert.deepEqual(asked('echo'), ['small high', 'mid medium']);

  // The orders of each model are told apart.
  const numbers = (await runCli(d.sb, d.project, ['numbers'])).stdout;
  assert.match(numbers, /^ {2}small, then mid:\n {4}2 of 3 never waited for you/m);

  // Large work is the stronger model's from the start.
  const india = await approved(d, 'india');
  await done(d, india);
  assert.deepEqual(asked('india'), ['big medium']);
  assert.match(await statusText(d, india), /^ {2}kind of work: {2}large: .* \(a stronger model does it\)$/m);
  assert.deepEqual((await report(d, india)).report?.largeWork, { by: 'stronger' });

  // Not to be had: the usual model goes on at once, with the one attempt of the agreement still there.
  const kilo = await approved(d, 'kilo');
  await done(d, kilo);
  assert.deepEqual([asked('kilo'), ends(d, kilo).length], [['big medium', 'mid medium'], 1]);
  const without = (await report(d, kilo)).report;
  assert.deepEqual([without?.modelsNotToBeHad?.map((m) => [m.use, m.model]), without?.workedBy?.map((w) => w.model), without?.largeWork], [[['stronger', 'big']], ['mid'], { by: 'usual', why: 'not_to_be_had' }]);

  // Work that comes back after the usual model's last level goes to the stronger one, also where the same points failed.
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { ...limits, reviewRounds: 3, noProgress: 'last_step' } });
  const juliett = await approved(d, 'juliett');
  await done(d, juliett);
  assert.deepEqual(asked('juliett'), ['mid medium', 'mid high', 'big high']);

  // A look by a model weaker than the one that did the work accepts nothing by itself: where the service would have accepted
  // this one (in shadow, since the evaluator had no trial), it says that a person decides.
  await acceptPolicy(d, { gates: { resume: 'auto', accept: 'auto' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, limits: { ...limits, negotiationRounds: 1 } });
  const november = await approved(d, 'november');
  await until(d, november, 'a person', pendingKind('judge_criteria'));
  const [judged] = queryDb<{ verdict: string; reason: string }>(d.sb, "SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'accept'", november);
  assert.deepEqual([judged?.verdict, judged?.reason], ['escalate', 'Only a model weaker than the one that did the work looked at the result, so a person decides.']);
  // A stronger model that was refused in the middle left nothing in the result, so the look is no weaker than the work.
  const oscar = await approved(d, 'oscar');
  await until(d, oscar, 'a person', pendingKind('judge_criteria'));
  assert.deepEqual([asked('oscar'), queryDb(d.sb, "SELECT verdict FROM system_decisions WHERE order_id = ? AND gate = 'accept'", oscar)], [['big medium', 'mid medium'], [{ verdict: 'allow' }]]);
});

test('without the right to go on by itself an error waits for a person, whose retry is the usual model\'s, after a restart too; a model that is not to be had stops nothing', async () => {
  const { d, asked } = await project([
    above('mike', 'large', wrote('mike', 'big', 'right'), wrote('mike', 'mid', 'right')),
    order('foxtrot', [ENDED]),
    order('golf', [GONE]),
    order('hotel', [wrote('hotel', 'small', 'right')], {
      criteria: [{ id: 'A', expected: 'it is right', check: { kind: 'command', name: 'hotel' } }, { id: 'B', expected: 'it reads well', check: { kind: 'human', instructions: 'Read it.' } }],
    }),
  ]);
  const foxtrot = await approved(d, 'foxtrot');
  const failed = await until(d, foxtrot, 'the failure', inState('blocked'));
  assert.equal(ends(d, foxtrot).length, 1);
  await d.service.stop();
  d.service = await startService(d.sb);
  await decideOk(d, 'retry', foxtrot, failed.stateVersion);
  await done(d, foxtrot);
  assert.deepEqual(asked('foxtrot'), ['small high', 'mid medium']);

  const golf = await approved(d, 'golf');
  await done(d, golf);
  assert.deepEqual(asked('golf'), ['small high', 'mid medium']);
  const told = (await report(d, golf)).report;
  assert.deepEqual([told?.modelsNotToBeHad?.map((m) => [m.use, m.model]), told?.workedBy?.map((w) => w.model)], [[['lighter', 'small']], ['mid']]);

  // A person sends back what the lighter model made.
  const hotel = await approved(d, 'hotel');
  const judging = await until(d, hotel, 'the judgment', pendingKind('judge_criteria'));
  await decideOk(d, 'return', hotel, judging.stateVersion, 'It reads badly.');
  const again = await until(d, hotel, 'the second judgment', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > judging.stateVersion);
  // Sent back once more, with no attempt left: the one they give goes a level up, as after any result that came back.
  await decideOk(d, 'return', hotel, again.stateVersion, 'It still reads badly.');
  const used = await until(d, hotel, 'the limit', inState('blocked'));
  assert.equal((await runCli(d.sb, d.project, ['retry', hotel, '--attempts', '1', '--at', String(used.stateVersion)])).code, 0);
  const last = await until(d, hotel, 'the third judgment', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', hotel, last.stateVersion);
  await done(d, hotel);
  assert.deepEqual([asked('hotel'), ends(d, hotel)], [['small high', 'mid medium', 'mid high'], ['Its result was sent back. The usual model goes on with the order.']]);

  // Large work where the owner allows no stronger model: the usual one, and status says what would change that.
  const mike = await approved(d, 'mike');
  await done(d, mike);
  assert.deepEqual(asked('mike'), ['mid medium']);
  assert.match(await statusText(d, mike), /^ {2}kind of work: {2}large: .* \(the usual model does it; you can allow a stronger one \(--stronger-work\)\)$/m);
});
