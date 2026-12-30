// Drill "Clear work, a lighter model first". The owner lets a lighter model try clear orders. It has one try, at high
// effort; whatever ends the try, the usual model goes on at medium with all the attempts of the agreement. Which orders are
// clear: test/unit/protected-paths.test.ts. Which model it is: test/unit/looks.test.ts.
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

async function project(orders: Obj[]): Promise<{ d: Drill; asked: (name: string) => string[] }> {
  const record = join(await makeTempDir('vigivela-asked-'), 'asked.jsonl');
  const names = orders.map((o) => String(o.match));
  const d = await setup({ name: 'scripted', version: '1', capabilities: ['workspace.write'], model: 'mid', lighter: 'small', record, scenarios: orders }, {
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

test('a lighter model has one try at clear work; where the service may go on by itself, the usual one takes over with nobody asked and all its attempts', async () => {
  const { d, asked } = await project([
    order('alpha', [wrote('alpha', 'small', 'wrong')]),
    order('bravo', [ENDED]),
    order('charlie', [PASSING, { respond: 'question', question: 'Which one?' }, wrote('charlie', 'small', 'right')], { budget: { maxTokens: null, maxAttempts: 2 } }),
    order('delta', [], {}, 'usual'),
    order('echo', [{ respond: 'artifacts', ignorePublishErrors: true, files: ['a', 'b', 'c'].map((path) => ({ path, content: 'x' })) }]),
  ]);
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 1, reviewRounds: 1 } });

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
});

test('without the right to go on by itself an error waits for a person, whose retry is the usual model\'s, after a restart too; a model that is not to be had stops nothing', async () => {
  const { d, asked } = await project([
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
  await decideOk(d, 'approve', hotel, again.stateVersion);
  await done(d, hotel);
  assert.deepEqual([asked('hotel'), ends(d, hotel)], [['small high', 'mid medium'], ['Its result was sent back. The usual model goes on with the order.']]);
});
