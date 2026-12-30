// Drill "The ladder without a model" (autonomous delivery stage 2). A blocked
// order is recorded as a block, recovers in place where it can, stops at fixed
// caps, resumes by itself after a passing failure, and reaches a person with a
// brief. Rules in code decide all of it; the scripted executor stands in for
// the worker.
//
// The rules in force (gate modes, caps) are the policy the project's owner
// accepted. A project without an accepted policy has no rules: every gate is
// a person's and no cap applies.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { BlockRecord, Brief, OrderStatus, PendingDecision } from '../../src/core/contracts.ts';
import { cleanup, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, policy, proposal, report, script, setup as baseSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const workCopyScript = (scenarios: unknown[]): Record<string, unknown> => ({ ...script(scenarios), writes: 'work_copy' });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const deliver = (...paths: string[]): { path: string; description: string }[] => paths.map((path) => ({ path, description: path }));
const write = (path: string, content = 'x\n'): { path: string; content: string } => ({ path, content });
const budget = (maxAttempts: number): { maxTokens: null; maxAttempts: number } => ({ maxTokens: null, maxAttempts });
const RETRYABLE = { respond: 'error', message: 'The model service answered 529.', retryable: true };

// A project whose owner accepted a policy with these gates and caps.
type Rules = { gates?: Record<string, string>; limits?: Record<string, number> };
const rules = (value: Rules): { policy: Rules } => ({ policy: value });

// As the shared setup; `options` may carry a policy to accept beside the service's environment.
async function setup(executorScript: unknown, files: Record<string, string> = {}, name = 'project', options: { policy?: Rules } & Record<string, unknown> = {}): Promise<Drill> {
  const { policy, ...env } = options;
  const d = await baseSetup(executorScript, files, name, env as Record<string, string>);
  if (policy) await acceptPolicy(d, policy);
  return d;
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const briefOf = (s: OrderStatus): Brief => {
  const pending = s.pendingDecision as Extract<PendingDecision, { kind: 'resolve_block' | 'answer_question' }> | null;
  assert.ok(pending?.brief, `the pending decision carries no brief: ${JSON.stringify(s.pendingDecision)}`);
  return pending.brief;
};
const openBlocks = (s: OrderStatus): BlockRecord[] => s.blocks.filter((b) => b.endedAt === null);
const eventKinds = (d: Drill, orderId: string): string[] => queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
const count = (list: string[], kind: string): number => list.filter((k) => k === kind).length;
// What a person did to the order, from the report: the kinds of their interventions.
const personActs = (events: { kind: string; actor: string }[]): string[] => events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind);

test('strict scope, no person: an out-of-scope first attempt is told why, the second stays inside, and the report shows one block ended at rung 1', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'summary',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('src'), criteria: [fileExists('A', 'src/summary.txt')] }) }],
        execute: [
          { respond: 'artifacts', edits: [write('notes/summary.txt', 'in the wrong place\n')] },
          {
            when: { returnReasonContains: 'notes/summary.txt (outside the deliverables)' },
            then: { respond: 'artifacts', edits: [write('src/summary.txt', 'in the right place\n')] },
            else: { respond: 'error', message: 'The executor was not told what stayed out.', retryable: false },
          },
        ],
      },
    ]),
  );
  const orderId = await approved(d, 'Write the summary');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(existsSync(join(d.project, 'notes/summary.txt')), false, 'the out-of-scope file never reached the project');
  assert.equal(existsSync(join(d.project, 'src/summary.txt')), true);

  const r = (await report(d, orderId)).report;
  assert.ok(r?.autonomy);
  // Nobody decided anything after the approval that started the work.
  assert.deepEqual(personActs(r.interventions.events), ['approval']);
  assert.equal(r.interventions.corrections, 1);
  assert.deepEqual(Object.keys(r.autonomy).sort(), ['assumptions', 'blocks', 'decisions', 'leftOut', 'referred', 'refused', 'resolverAnswers', 'verification']);
  assert.equal(r.autonomy.blocks.length, 1);
  const block = r.autonomy.blocks[0] as BlockRecord;
  assert.deepEqual(Object.keys(block).sort(), ['attempt', 'blockId', 'command', 'endedAt', 'endedBy', 'ending', 'facts', 'kind', 'openedAt', 'resumeAt', 'revision', 'rung', 'step', 'steps']);
  assert.deepEqual(Object.keys(block.facts).sort(), ['category', 'cause', 'condition', 'criteria', 'detail', 'paths', 'questionId']);
  assert.equal(block.kind, 'out_of_scope');
  assert.equal(block.attempt, 1);
  assert.equal(block.rung, 1);
  assert.equal(block.ending, 'recovered');
  assert.equal(block.endedBy, 'reviewer:vigivela');
  assert.equal(block.command, null);
  assert.deepEqual(block.facts.criteria, ['A']);
  assert.deepEqual(
    block.facts.paths.map((p) => [p.path, p.change, p.reason]),
    [['notes/summary.txt', 'write', 'out_of_scope']],
  );
  assert.deepEqual(
    block.steps.map((s) => s.rung),
    [1, 1],
  );
  assert.match(block.steps[0]?.what ?? '', /returned to the executor with what stayed out and why/);
  assert.match(block.steps[1]?.what ?? '', /Review 2 \(attempt 2\) failed no criterion/);
  assert.deepEqual(r.autonomy.decisions, []);
  assert.deepEqual(r.autonomy.assumptions, []);
  assert.deepEqual(
    r.autonomy.leftOut.map((l) => [l.attempt, l.changes.map((c) => c.path)]),
    [[1, ['notes/summary.txt']]],
  );
  assert.deepEqual(Object.keys(r.autonomy.leftOut[0] ?? {}).sort(), ['attempt', 'changes', 'revision']);
  assert.deepEqual(r.autonomy.verification, [{ criterionId: 'A', by: 'tool', result: 'pass' }]);

  const text = (await runCli(d.sb, d.project, ['report', orderId])).stdout;
  assert.match(text, /^ {2}autonomy: {7}1 block\(s\), 0 decision\(s\) by the service, 1 change\(s\) kept out of the project$/m);
  assert.match(text, /^ {4}block out_of_scope \(attempt 1\): reached rung 1 \(recover in place\), ended recovered\./m);
  assert.match(text, /^ {4}verified by: {2}A tool$/m);
});

test('a change that stayed out without failing a criterion is no block', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'summary',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('src'), criteria: [fileExists('A', 'src/summary.txt')] }) }],
        execute: [{ respond: 'artifacts', edits: [write('scratch.txt'), write('src/summary.txt')] }],
      },
    ]),
  );
  const orderId = await approved(d, 'Write the summary');
  await until(d, orderId, 'closure', inState('closed'));
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.autonomy?.blocks, []);
  assert.deepEqual(r?.autonomy?.leftOut.map((l) => l.changes.map((c) => c.path)), [['scratch.txt']]);
});

// An executor that writes through the service and keeps writing outside the deliverables.
const strayWriter = (match: string, files: string[]): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal() }],
  execute: [{ respond: 'artifacts', ignorePublishErrors: true, files: files.map((path) => write(path)) }, { respond: 'artifacts', files: [write('result.txt')] }],
});

test('with rules in force, three refused writes in a row end the call, and a person gets a brief', async () => {
  const d = await setup(script([strayWriter('stray', ['a/1.txt', 'b/2.txt', 'c/3.txt', 'd/4.txt', 'result.txt'])]), {}, 'project', rules({}));
  const orderId = await approved(d, 'Do the stray work');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'out_of_scope');
  assert.match(blocked.waiting?.detail ?? '', /The service ended attempt 1: the last writes in a row were all refused \(a\/1\.txt, b\/2\.txt, c\/3\.txt\)\./);
  // The call was ended at the third refusal: nothing after it was written, not even what the agreement allows.
  for (const path of ['a/1.txt', 'b/2.txt', 'c/3.txt', 'd/4.txt', 'result.txt']) assert.equal(existsSync(join(d.project, path)), false, path);
  assert.match(d.service.log(), /ending the call of attempt 1/);

  const pending = blocked.pendingDecision;
  assert.deepEqual(Object.keys(pending ?? {}).sort(), ['brief', 'commands', 'kind', 'reason']);
  const brief = briefOf(blocked);
  assert.deepEqual(Object.keys(brief).sort(), ['blockId', 'kind', 'options', 'recommended', 'summary', 'tried', 'why']);
  assert.equal(brief.kind, 'out_of_scope');
  assert.deepEqual(
    brief.tried.map((t) => t.rung),
    [1, 4],
  );
  assert.match(brief.tried[0]?.what ?? '', /Each refused write was answered with what was refused and why/);
  assert.match(brief.tried[1]?.what ?? '', /ended the call at the cap/);
  const at = `--at ${blocked.stateVersion}`;
  assert.deepEqual(
    brief.options.map((o) => [o.command, o.run]),
    [
      ['retry', `vigivela retry ${orderId} ${at}`],
      ['fail', `vigivela fail ${orderId} "<reason>" ${at}`],
      ['cancel', `vigivela cancel ${orderId} "<reason>" ${at}`],
    ],
  );
  assert.equal(brief.recommended, null);
  const [block] = openBlocks(blocked);
  assert.equal(block?.blockId, brief.blockId);
  assert.equal(block?.rung, 4);
  assert.equal(block?.facts.cause, 'refusals_in_a_row');
  assert.deepEqual(
    block?.facts.paths.map((p) => p.path),
    ['a/1.txt', 'b/2.txt', 'c/3.txt'],
  );

  const text = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.match(text, /^ {2}block: {9}out_of_scope \(attempt 1\): reached rung 4 \(a person\), open\./m);
  assert.match(text, new RegExp(`^ {2}option: {8}vigivela retry ${orderId} ${at} {2}\\(Grants one further round`, 'm'));
  assert.match(text, /^ {2}recommended: {3}none: /m);

  // The person's retry grants a round; the executor is told why its call was ended.
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung]),
    [['out_of_scope', 'person', 'retry', 4]],
  );
  assert.deepEqual(r?.autonomy?.refused.map((x) => [x.attempt, x.writes.map((w) => w.path)]), [[1, ['a/1.txt', 'b/2.txt', 'c/3.txt']]]);
  assert.deepEqual(Object.keys(r?.autonomy?.refused[0] ?? {}).sort(), ['attempt', 'revision', 'writes']);
  assert.deepEqual(Object.keys(r?.autonomy?.refused[0]?.writes[0] ?? {}).sort(), ['detail', 'path', 'reason']);
  assert.deepEqual(r?.autonomy?.refused[0]?.writes[0]?.reason, 'out_of_scope');
});

test('a write that goes through resets the count in a row; the cap on one call still ends it', async () => {
  const mixed = ['a/1.txt', 'b/2.txt', 'result.txt', 'c/3.txt', 'd/4.txt'];
  // Never three in a row: the call runs to its end and its candidate is reviewed.
  const d = await setup(script([strayWriter('stray', mixed)]), {}, 'project', rules({}));
  const orderId = await approved(d, 'Do the stray work');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.autonomy?.blocks, []);
  assert.deepEqual(r?.autonomy?.refused.map((x) => x.writes.map((w) => w.path)), [['a/1.txt', 'b/2.txt', 'c/3.txt', 'd/4.txt']]);

  const capped = await setup(script([strayWriter('stray', [...mixed, 'e/5.txt'])]), {}, 'capped', rules({ limits: { refusalsPerAttempt: 4 } }));
  const second = await approved(capped, 'Do the stray work');
  const blocked = await until(capped, second, 'the block', inState('blocked'));
  assert.equal(openBlocks(blocked)[0]?.facts.cause, 'refusals_per_attempt');
  assert.match(blocked.waiting?.detail ?? '', /4 writes were refused in this call/);
  assert.equal(existsSync(join(capped.project, 'e/5.txt')), false);
});

test('with no rules in force no cap applies: refused writes are answered and recorded, and the call goes on', async () => {
  const d = await setup(script([strayWriter('stray', ['a/1.txt', 'b/2.txt', 'c/3.txt', 'd/4.txt', 'result.txt'])]));
  const orderId = await approved(d, 'Do the stray work');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.autonomy?.blocks, []);
  assert.equal(r?.autonomy?.refused[0]?.writes.length, 4);
  assert.equal(r?.finalReview?.candidate, 1);
});

const flaky = (match: string, steps: unknown[], attempts = 6): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ budget: budget(attempts) }) }],
  execute: steps,
});
const OK = { respond: 'artifacts', files: [write('result.txt')] };
const FAST = { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 1 };
// A wait that cannot run out before a drill stops the service or decides, however slow the machine.
const SLOW = { resumeFirstDelaySeconds: 600, resumeMaxWaitHours: 1 };
// Make the retries recorded for an order due now, while the service is stopped.
function makeDue(d: Drill, orderId: string, at: string): void {
  const db = new Database(d.sb.dbPath);
  db.query('UPDATE blocks SET resume_at = ? WHERE order_id = ? AND resume_at IS NOT NULL').run(at, orderId);
  db.close();
}

test('with resume in auto, a retryable failure is retried by the service and the order closes with no person', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, 'project', rules({ gates: { resume: 'auto' }, limits: FAST }));
  const orderId = await approved(d, 'Do the flaky work');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.ok(r?.autonomy);
  assert.deepEqual(personActs(r.interventions.events), ['approval']);
  assert.equal(r.timing.retries, 0, 'no person retried');
  assert.deepEqual(
    r.autonomy.decisions.map((x) => [x.gate, x.mode, x.decider, x.verdict]),
    [['resume', 'auto', 'rule', 'allow']],
  );
  assert.deepEqual(Object.keys(r.autonomy.decisions[0] ?? {}).sort(), ['at', 'decider', 'gate', 'mode', 'policyDigest', 'reason', 'ruleId', 'verdict']);
  // The decision names the policy it was taken under; a retry is allowed by the gate's mode, not by one rule.
  assert.equal(r.autonomy.decisions[0]?.policyDigest, (await policy(d)).accepted?.digest);
  assert.equal(r.autonomy.decisions[0]?.ruleId, null);
  assert.deepEqual(r.autonomy.referred, []);
  assert.deepEqual(
    r.autonomy.blocks.map((b) => [b.kind, b.facts.cause, b.rung, b.ending, b.endedBy]),
    [['unavailable', 'temporary_failure', 1, 'recovered', 'service']],
  );
  assert.deepEqual(eventKinds(d, orderId).filter((k) => ['temporary_failure', 'resumed', 'retry'].includes(k)), ['temporary_failure', 'resumed']);
});

test('a retryable failure during intake is retried the same way, and the proposal still waits for a person', async () => {
  const d = await setup(
    script([{ match: 'flaky', intake: [RETRYABLE, { respond: 'proposal', proposal: proposal() }], execute: [OK] }]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: FAST }),
  );
  const orderId = await submit(d, 'Do the flaky work');
  // Retrying a call is the service's; approving the agreement is not.
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.equal(proposed.nextAction.actor, 'person');
  assert.deepEqual(
    proposed.blocks.map((b) => [b.kind, b.step, b.ending, b.endedBy]),
    [['unavailable', 'intake', 'recovered', 'service']],
  );
  assert.deepEqual(eventKinds(d, orderId).filter((k) => ['temporary_failure', 'resumed'].includes(k)), ['temporary_failure', 'resumed']);
});

test('retries by the service stop at their cap; a person\'s retry then grants one try and no more', async () => {
  const d = await setup(
    script([flaky('down', [RETRYABLE, RETRYABLE, RETRYABLE, RETRYABLE, OK])]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: { ...FAST, resumeAttempts: 2 } }),
  );
  const orderId = await approved(d, 'Do the work while the service is down');
  // Attempt 1 fails, the service retries twice (attempts 2 and 3), then the cap: a person.
  const waiting = await until(d, orderId, 'the cap', (s) => s.state === 'waiting_for_retry' && s.nextAction.actor === 'person');
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 2);
  const brief = briefOf(waiting);
  assert.equal(brief.kind, 'unavailable');
  assert.equal(brief.recommended, 'retry');
  assert.equal(brief.tried.filter((t) => t.what === 'The service retried the call.').length, 2);
  assert.match(brief.tried.at(-1)?.what ?? '', /The service retried 2 time\(s\) by itself, which is the cap\. A person decides\./);
  const [block] = openBlocks(waiting);
  assert.equal(block?.rung, 4);
  assert.equal(block?.resumeAt, null);
  assert.doesNotMatch(waiting.waiting?.detail ?? '', /retries by itself/);

  // One further try, which fails too: the person is asked again at once, with no retry by the service.
  await decideOk(d, 'retry', orderId, waiting.stateVersion);
  const again = await until(d, orderId, 'the next failure', (s) => s.state === 'waiting_for_retry' && s.stateVersion > waiting.stateVersion);
  assert.equal(again.nextAction.actor, 'person');
  assert.equal(openBlocks(again)[0]?.resumeAt, null);
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 2, 'the count was not reset by the retry');

  await decideOk(d, 'retry', orderId, again.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command]),
    [
      ['unavailable', 'person', 'retry'],
      ['unavailable', 'person', 'retry'],
    ],
  );
  assert.equal(r?.autonomy?.decisions.length, 2);
  assert.equal(r?.timing.retries, 2);
});

test('retries by the service stop when the next wait would pass the time allowance', async () => {
  // The first wait (50 ms) fits into 60 ms; the second (100 ms) does not.
  const d = await setup(
    script([flaky('down', [RETRYABLE, RETRYABLE, OK])]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.05, resumeMaxWaitHours: 0.06 / 3600 } }),
  );
  const orderId = await approved(d, 'Do the work while the service is down');
  const waiting = await until(d, orderId, 'the allowance', (s) => s.state === 'waiting_for_retry' && s.nextAction.actor === 'person');
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 1);
  assert.match(briefOf(waiting).tried.at(-1)?.what ?? '', /the next wait would pass the allowance of .* h\. A person decides\./);
});

test('a pending retry survives a restart of the service', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, 'project', rules({ gates: { resume: 'auto' }, limits: SLOW }));
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  assert.equal(waiting.nextAction.actor, 'service');
  assert.match(waiting.nextAction.description, /^Retry the call by itself at /);
  assert.match(waiting.waiting?.detail ?? '', /The service retries by itself at /);
  assert.ok(openBlocks(waiting)[0]?.resumeAt);
  assert.match((await runCli(d.sb, d.project, ['status', orderId])).stdout, /^ {2}block: {9}unavailable \(attempt 1\): reached rung 1 \(recover in place\), the service retries at /m);
  await d.service.stop();
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 0, 'the retry had not happened before the service stopped');
  // The wait runs out while the service is down: the retry is made from the record when it is back.
  makeDue(d, orderId, '2026-01-01T00:00:00.000Z');

  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 1);
  assert.match(d.service.log(), /the service retries the call by itself/);
});

test('a retry whose record is damaged does not keep the other retries from being made', async () => {
  const d = await setup(
    script([flaky('first', [RETRYABLE, OK]), flaky('second', [RETRYABLE, OK]), flaky('third', [RETRYABLE, OK])]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: SLOW }),
  );
  const first = await approved(d, 'Do the first work');
  await until(d, first, 'the wait', inState('waiting_for_retry'));
  const second = await approved(d, 'Do the second work');
  await until(d, second, 'the wait', inState('waiting_for_retry'));
  const third = await approved(d, 'Do the third work');
  const thirdWaiting = await until(d, third, 'the wait', inState('waiting_for_retry'));
  await d.service.stop();
  // Both retries are due, the damaged one first: its block now names an order that does not exist.
  // The third has a time that cannot be read.
  makeDue(d, first, '2026-01-01T00:00:00.000Z');
  makeDue(d, second, '2026-01-01T00:00:01.000Z');
  makeDue(d, third, 'not a time');
  const db = new Database(d.sb.dbPath);
  db.run('PRAGMA foreign_keys = OFF');
  db.query("UPDATE blocks SET order_id = 'ord_gone' WHERE order_id = ?").run(first);
  db.close();

  d.service = await startService(d.sb);
  const closed = await until(d, second, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.match(d.service.log(), /its retry cannot be armed/);
  // The order whose record was damaged is not retried; it waits for a person, who can still decide.
  const stuck = await status(d, first);
  assert.equal(stuck.state, 'waiting_for_retry');
  assert.equal(stuck.nextAction.actor, 'person');
  await decideOk(d, 'fail', first, stuck.stateVersion, 'Its record was damaged.');
  // A time that cannot be read is no time to retry at: the retry is withdrawn, never made at once.
  const handed = await until(d, third, 'the hand-over', (s) => s.nextAction.actor === 'person');
  assert.equal(handed.state, 'waiting_for_retry');
  assert.equal(handed.stateVersion, thirdWaiting.stateVersion);
  assert.equal(openBlocks(handed)[0]?.resumeAt, null);
  assert.match(openBlocks(handed)[0]?.steps.at(-1)?.what ?? '', /The time recorded for the retry cannot be read\. A person decides\./);
  assert.equal(count(eventKinds(d, third), 'resumed'), 0);
});

test('a person who decides during the wait is not overtaken by the retry', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, 'project', rules({ gates: { resume: 'auto' }, limits: SLOW }));
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  await decideOk(d, 'fail', orderId, waiting.stateVersion, 'Not worth waiting for.');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'failed');
  assert.deepEqual(r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.resumeAt]), [['unavailable', 'person', 'fail', null]]);
  assert.deepEqual(r?.closure, { code: 'failed', heldBy: ['unavailable'] });
  assert.deepEqual(r?.autonomy?.decisions, []);
});

test('a retry that comes due after a person decided does nothing', async () => {
  // Here the timer must fire while the service runs, after the decision: a wait of a second and a half, many times
  // what the decision takes.
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, 'project', rules({ gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 1.5, resumeMaxWaitHours: 1 } }));
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  const due = Date.parse(openBlocks(waiting)[0]?.resumeAt ?? '');
  assert.ok(due > Date.now(), 'the retry is still to come');
  await decideOk(d, 'fail', orderId, waiting.stateVersion, 'Not worth waiting for.');
  assert.ok(Date.now() < due, 'the decision was made before the retry was due');

  await waitFor('the time of the retry to pass', async () => (Date.now() > due + 300 ? true : undefined));
  const after = await status(d, orderId);
  assert.equal(after.state, 'closed');
  assert.equal(after.outcome, 'failed');
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 0);
  // The timer found the block ended and left it at that: no retry was started, none failed to start.
  assert.doesNotMatch(d.service.log(), /retries the call by itself|could not be started|engine error/);
});

test('a wait longer than a timer can hold is not cut short', async () => {
  // About 35 days: more than a timer takes, which would otherwise fire at once.
  const d = await setup(
    script([flaky('flaky', [RETRYABLE, OK])]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 3_000_000, resumeMaxWaitHours: 10_000 } }),
  );
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  assert.equal(waiting.nextAction.actor, 'service');
  const due = Date.parse(openBlocks(waiting)[0]?.resumeAt ?? '');
  assert.ok(due - Date.now() > 30 * 86_400_000, 'the retry is due in more than thirty days');
  // The order still waits at the version it stopped at: a decision on that version is taken.
  await decideOk(d, 'fail', orderId, waiting.stateVersion, 'Not worth waiting for.');
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 0);
  assert.doesNotMatch(d.service.log(), /retries the call by itself/);
});

test('a missing login and a missing installation are never retried by the service', async () => {
  const d = await setup(
    script([
      flaky('login', [{ respond: 'unavailable', reason: 'login', detail: 'The executor is logged out.' }, OK]),
      flaky('install', [{ respond: 'unavailable', reason: 'not_installed', detail: 'The executor is not installed.' }, OK]),
      flaky('quota', [{ respond: 'unavailable', reason: 'quota', detail: 'The quota is used up.' }, OK]),
    ]),
    {},
    'project',
    rules({ gates: { resume: 'auto' }, limits: FAST }),
  );
  for (const [request, cause, why] of [
    ['Do the login work', 'login', /A login is a person's to give\. A person decides\./],
    ['Do the install work', 'not_installed', /Only a person can install the executor\. A person decides\./],
  ] as const) {
    const orderId = await approved(d, request);
    const waiting = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
    assert.equal(waiting.nextAction.actor, 'person');
    const [block] = openBlocks(waiting);
    assert.equal(block?.facts.cause, cause);
    assert.equal(block?.rung, 4);
    assert.equal(block?.resumeAt, null);
    assert.match(block?.steps.at(-1)?.what ?? '', why);
    assert.equal(briefOf(waiting).recommended, 'retry');
  }
  // A quota wait is one that waiting can cure.
  const quota = await approved(d, 'Do the quota work');
  assert.equal((await until(d, quota, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(count(eventKinds(d, quota), 'resumed'), 1);
});

test('without a wall the service decides nothing by itself, whatever the rules say', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, 'project', { ...rules({ gates: { resume: 'auto' }, limits: FAST }), VIGIVELA_WALL: 'off' });
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  assert.equal(waiting.nextAction.actor, 'person');
  const [block] = openBlocks(waiting);
  assert.equal(block?.rung, 4);
  assert.equal(block?.resumeAt, null);
  assert.match(block?.steps.at(-1)?.what ?? '', /No wall is in force, so the service decides nothing by itself\. A person decides\./);
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 0);
});

test('a retry that was pending is withdrawn when the service comes back without a wall, or when the owner takes the gate back', async () => {
  for (const [name, change, why] of [
    [
      'no-wall',
      async (d: Drill) => {
        await d.service.stop();
        d.sb.env.VIGIVELA_WALL = 'off';
        d.service = await startService(d.sb);
      },
      /No wall is in force, so the service decides nothing by itself\. A person decides\./,
    ],
    // A policy that leaves retrying to a person, accepted while a retry is pending: no restart is needed.
    ['gate-taken-back', async (d: Drill) => void (await acceptPolicy(d, { limits: SLOW })), /The rules leave retrying to a person\. A person decides\./],
  ] as const) {
    const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]), {}, name, rules({ gates: { resume: 'auto' }, limits: SLOW }));
    const orderId = await approved(d, 'Do the flaky work');
    const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
    assert.equal(waiting.nextAction.actor, 'service');
    await change(d);

    // What let the service retry is gone: the retry it had promised is a person's again.
    const handed = await until(d, orderId, 'the hand-over', (s) => s.nextAction.actor === 'person');
    assert.equal(handed.state, 'waiting_for_retry');
    assert.equal(handed.stateVersion, waiting.stateVersion);
    assert.equal(handed.waiting?.detail, 'The executor reported an error: The model service answered 529.');
    const [block] = openBlocks(handed);
    assert.equal(block?.resumeAt, null);
    assert.equal(block?.rung, 4);
    assert.match(block?.steps.at(-1)?.what ?? '', why);
    assert.equal(briefOf(handed).recommended, 'retry');
    // The person's decision on the version the order stopped at is taken: nothing moved it meanwhile.
    await decideOk(d, 'fail', orderId, waiting.stateVersion, 'Not worth waiting for.');
    assert.equal(count(eventKinds(d, orderId), 'resumed'), 0);
  }
});

test('with no rules in force a retryable failure waits for a person, as before', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]));
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  assert.equal(waiting.nextAction.actor, 'person');
  assert.equal(waiting.waiting?.detail, 'The executor reported an error: The model service answered 529.');
  assert.match(openBlocks(waiting)[0]?.steps.at(-1)?.what ?? '', /No rules are in force that let the service retry by itself\. A person decides\./);
  assert.equal(count(eventKinds(d, orderId), 'resumed'), 0);
});

const twoCriteria = [contains('A', 'result.txt', 'alpha'), contains('B', 'result.txt', 'beta')];
const result = (content: string): Record<string, unknown> => ({ respond: 'artifacts', files: [write('result.txt', content)] });

test('the cap on reviews stops the work loop; a person\'s retry grants one round and no more', async () => {
  const d = await setup(
    script([
      {
        match: 'rounds',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: twoCriteria, budget: budget(6) }) }],
        // Fails A and B, then B alone (progress, so this is not "no progress"), then A alone, then passes.
        execute: [result('nothing\n'), result('alpha\n'), result('beta\n'), result('alpha beta\n')],
      },
    ]),
    {},
    'project',
    rules({ limits: { reviewRounds: 2 } }),
  );
  const orderId = await approved(d, 'Go through the rounds');
  const first = await until(d, orderId, 'the cap', inState('blocked'));
  assert.equal(first.waiting?.cause, 'rounds');
  assert.equal(first.latestReview?.attempt, 2);
  assert.match(first.waiting?.detail ?? '', /The order was reviewed 2 time\(s\); the cap is 2\./);
  assert.deepEqual(first.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  const brief = briefOf(first);
  assert.equal(brief.kind, 'rounds');
  assert.equal(brief.recommended, null);
  assert.match(brief.tried.at(-1)?.what ?? '', /The unblock gate is a person's under the accepted policy\. A person decides\./);

  // One round: one attempt and its review. It fails, so the person is asked again at once.
  await decideOk(d, 'retry', orderId, first.stateVersion);
  const second = await until(d, orderId, 'the cap again', (s) => s.state === 'blocked' && s.stateVersion > first.stateVersion);
  assert.equal(second.waiting?.cause, 'rounds');
  assert.equal(second.latestReview?.attempt, 3);
  assert.match(second.waiting?.detail ?? '', /The order was reviewed 3 time\(s\); the cap is 2\./);
  assert.equal(count(eventKinds(d, orderId), 'correction'), 1, 'only the first failed review was returned by the reviewer');

  await decideOk(d, 'retry', orderId, second.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung]),
    [
      ['rounds', 'person', 'retry', 4],
      ['rounds', 'person', 'retry', 4],
    ],
  );
});

test('two reviews in a row with the same failures stop the work loop, and the block takes over what was tried', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'summary',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('src'), criteria: [fileExists('A', 'src/summary.txt')], budget: budget(6) }) }],
        execute: [
          { respond: 'artifacts', edits: [write('notes/one.txt')] },
          { respond: 'artifacts', edits: [write('notes/two.txt')] },
          {
            when: { returnReasonContains: 'Two reviews in a row failed the same criteria (A)' },
            then: { respond: 'artifacts', edits: [write('src/summary.txt')] },
            else: { respond: 'error', message: 'The executor was not told why the work stopped.', retryable: false },
          },
        ],
      },
    ]),
    {},
    'project',
    rules({}),
  );
  const orderId = await approved(d, 'Write the summary');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'no_progress');
  assert.equal(blocked.latestReview?.attempt, 2, 'it stopped before the cap of three reviews');
  const scope = blocked.blocks.find((b) => b.kind === 'out_of_scope');
  assert.equal(scope?.ending, 'superseded');
  assert.deepEqual(scope?.facts.paths.map((p) => p.path).sort(), ['notes/one.txt', 'notes/two.txt']);
  const [open] = openBlocks(blocked);
  assert.equal(open?.kind, 'no_progress');
  assert.deepEqual(open?.facts.criteria, ['A']);
  const brief = briefOf(blocked);
  assert.equal(brief.blockId, open?.blockId);
  // What the superseded block tried is part of the brief, oldest first.
  assert.deepEqual(
    brief.tried.map((t) => t.rung),
    [1, 1, 1, 4],
  );
  assert.match(brief.tried[0]?.what ?? '', /returned to the executor with what stayed out and why/);
  assert.match(brief.tried[2]?.what ?? '', /The work was stopped \(no_progress\)/);

  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('with no rules in force the work loop has no cap but the attempts of the agreement', async () => {
  const d = await setup(
    script([{ match: 'rounds', intake: [{ respond: 'proposal', proposal: proposal({ criteria: [contains('A', 'result.txt', 'alpha')], budget: budget(5) }) }], execute: [result('1\n'), result('2\n'), result('3\n'), result('4\n'), result('alpha\n')] }]),
  );
  const orderId = await approved(d, 'Go through the rounds');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.finalReview?.attempt, 5);
  assert.deepEqual(r?.autonomy?.blocks, []);
});

test('a question waits for a person whatever its category says; an unknown category is recorded as unknown', async () => {
  const ask = (category: string | undefined) => ({ respond: 'question', question: 'Which file holds the totals?', expectedDecision: 'A file path.', ...(category === undefined ? {} : { category }) });
  const answered = { when: { answerContains: 'totals.csv' }, then: { respond: 'proposal', proposal: proposal() }, else: ask(undefined) };
  const d = await setup(
    script([
      { match: 'unknown', intake: [ask('whatever_suits_me'), answered], execute: [OK] },
      { match: 'known', intake: [ask('fact_about_project'), answered], execute: [OK] },
      { match: 'uncategorized', intake: [ask(undefined), answered], execute: [OK] },
    ]),
    {},
    'project',
    rules({}),
  );
  for (const [request, category, detail, what] of [
    ['An unknown category', null, /it gave the category "whatever_suits_me", which is not a known one/, /A question of this kind is a person's to answer\./],
    ['A known category', 'fact_about_project', /\(category fact_about_project\)/, /The question was asked at intake, before an agreement is in force: the resolver is not asked\. A person answers\./],
    ['An uncategorized question', null, /it gave no category/, /A question of this kind is a person's to answer\./],
  ] as const) {
    const orderId = await submit(d, request);
    const asked = await until(d, orderId, 'the question', pendingKind('answer_question'));
    assert.equal(asked.state, 'waiting_for_person');
    assert.equal(asked.nextAction.actor, 'person');
    const [block] = openBlocks(asked);
    assert.equal(block?.kind, 'needs_decision');
    assert.equal(block?.rung, 4);
    assert.equal(block?.step, 'intake');
    assert.equal(block?.facts.category, category);
    assert.match(block?.facts.detail ?? '', detail);
    assert.match(block?.steps[0]?.what ?? '', what);
    const brief = briefOf(asked);
    assert.equal(brief.kind, 'needs_decision');
    assert.equal(brief.recommended, 'reply');
    assert.deepEqual(brief.options.map((o) => o.command), ['reply', 'cancel']);

    await decideOk(d, 'reply', orderId, asked.stateVersion, 'totals.csv');
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    assert.deepEqual(
      proposed.blocks.map((b) => [b.kind, b.ending, b.command]),
      [['needs_decision', 'person', 'reply']],
    );
    // A request for approval is not a block: it carries no brief.
    assert.deepEqual(Object.keys(proposed.pendingDecision ?? {}).sort(), ['commands', 'kind', 'revision']);
  }
});

const STOP = 'Stop if the totals file is missing.';
const stopScenario = (match: string, execute: unknown[]): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ stopConditions: [STOP], criteria: [contains('A', 'result.txt', 'done')], budget: budget(6) }) }],
  execute,
});
const stop = (condition = STOP): Record<string, unknown> => ({ respond: 'stop', condition, evidence: ['totals.csv does not exist'] });

test('a stop condition the executor reports stops the order for a person; a retry goes on for one round only', async () => {
  const d = await setup(
    script([
      stopScenario('once', [stop(), { when: { overriddenStopContains: 'totals file' }, then: result('done\n'), else: { respond: 'error', message: 'The override was not passed on.', retryable: false } }]),
      stopScenario('twice', [stop(), stop()]),
      stopScenario('later', [stop(), result('not yet\n'), stop()]),
      stopScenario('made up', [stop('Stop whenever I say so.')]),
    ]),
  );
  // Met once: a person decides. No rules are needed for it: a stop condition is part of the agreement.
  const once = await approved(d, 'Stop once');
  const blocked = await until(d, once, 'the stop', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'stop_condition');
  assert.equal(blocked.waiting?.detail, `The executor reported that a stop condition of the agreement is met: ${STOP} (totals.csv does not exist)`);
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  const brief = briefOf(blocked);
  assert.equal(brief.kind, 'stop_condition');
  assert.equal(brief.recommended, null);
  assert.match(brief.why, /You wrote this condition to be stopped/);
  assert.equal(openBlocks(blocked)[0]?.facts.condition, STOP);
  await decideOk(d, 'retry', once, blocked.stateVersion);
  assert.equal((await until(d, once, 'closure', inState('closed'))).outcome, 'succeeded');
  const r = (await report(d, once)).report;
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung]),
    [['stop_condition', 'person', 'retry', 4]],
  );
  // No result came back, so the attempt after it is asked at the step of the one before.
  const efforts = queryDb<{ effort: string }>(d.sb, "SELECT effort FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number", once);
  assert.deepEqual(efforts.map((a) => a.effort), ['medium', 'medium']);

  // Reported again in the round the person granted: not a new stop, a failed call.
  const twice = await approved(d, 'Stop twice');
  const first = await until(d, twice, 'the stop', inState('blocked'));
  await decideOk(d, 'retry', twice, first.stateVersion);
  const failed = await until(d, twice, 'the failed call', (s) => s.state === 'blocked' && s.stateVersion > first.stateVersion);
  assert.equal(failed.waiting?.cause, 'executor_error');
  assert.match(failed.waiting?.detail ?? '', /It stopped on a condition a person decided to go on past for this round/);
  assert.equal(failed.blocks.length, 1);
  assert.equal(briefOf(failed).blockId, null, 'an executor error is not one of the block kinds; it still has a brief');

  // The override held for one round. In the round after it the condition stops the order again.
  const later = await approved(d, 'Stop later');
  const one = await until(d, later, 'the stop', inState('blocked'));
  await decideOk(d, 'retry', later, one.stateVersion);
  const two = await until(d, later, 'the second stop', (s) => s.state === 'blocked' && s.stateVersion > one.stateVersion);
  assert.equal(two.waiting?.cause, 'stop_condition');
  assert.deepEqual(
    two.blocks.map((b) => [b.kind, b.attempt, b.ending]),
    [
      ['stop_condition', 1, 'person'],
      ['stop_condition', 3, null],
    ],
  );

  // Text the agreement does not hold is not a stop condition.
  const madeUp = await approved(d, 'Stop on something made up');
  const refused = await until(d, madeUp, 'the failed call', inState('blocked'));
  assert.equal(refused.waiting?.cause, 'executor_error');
  assert.match(refused.waiting?.detail ?? '', /It reported a stop condition the agreement does not hold: "Stop whenever I say so\."/);
  assert.deepEqual(refused.blocks, []);
});

test('no block outlives its order: a person who closes it ends the blocks the work loop still had open', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'summary',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('src'), criteria: [fileExists('A', 'src/summary.txt')], budget: budget(4) }) }],
        execute: [
          { respond: 'artifacts', edits: [write('notes/summary.txt')] },
          { respond: 'question', question: 'May the summary go under notes/?', expectedDecision: 'Yes or no.', category: 'change_to_agreement' },
        ],
      },
    ]),
  );
  const orderId = await approved(d, 'Write the summary');
  const asked = await until(d, orderId, 'the question', pendingKind('answer_question'));
  // The work loop is still on its block (rung 1) while the order waits on the question (rung 4).
  assert.deepEqual(
    openBlocks(asked).map((b) => [b.kind, b.rung]),
    [
      ['out_of_scope', 1],
      ['needs_decision', 4],
    ],
  );
  assert.equal(briefOf(asked).kind, 'needs_decision');
  await decideOk(d, 'cancel', orderId, asked.stateVersion, 'The agreement stays as it is.');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'cancelled');
  assert.deepEqual(r?.closure, { code: 'cancelled', heldBy: ['out_of_scope', 'needs_decision'] });
  assert.deepEqual(
    r?.autonomy?.blocks.map((b) => [b.kind, b.ending, b.command, b.rung, b.endedAt !== null]),
    [
      ['out_of_scope', 'person', 'cancel', 4, true],
      ['needs_decision', 'person', 'cancel', 4, true],
    ],
  );
});

test('a report stored before blocks were recorded reads autonomy: null', async () => {
  const d = await setup(script([{ match: 'plain', intake: [{ respond: 'proposal', proposal: proposal() }], execute: [OK] }]));
  const orderId = await approved(d, 'Do the plain work');
  await until(d, orderId, 'closure', inState('closed'));
  assert.ok((await report(d, orderId)).report?.autonomy);
  await d.service.stop();
  const db = new Database(d.sb.dbPath);
  db.query("UPDATE reports SET report = json_remove(report, '$.autonomy') WHERE order_id = ?").run(orderId);
  db.close();
  d.service = await startService(d.sb);
  const view = await report(d, orderId);
  assert.equal(view.report?.autonomy, null);
  assert.equal(view.report?.outcome, 'succeeded');
  assert.doesNotMatch((await runCli(d.sb, d.project, ['report', orderId])).stdout, /autonomy:/);
});

test('status lists the blocks of an order, open and ended', async () => {
  const d = await setup(script([flaky('flaky', [RETRYABLE, OK])]));
  const orderId = await approved(d, 'Do the flaky work');
  const waiting = await until(d, orderId, 'the wait', inState('waiting_for_retry'));
  await decideOk(d, 'retry', orderId, waiting.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const closed = await status(d, orderId);
  assert.deepEqual(
    closed.blocks.map((b) => [b.kind, b.ending, b.command]),
    [['unavailable', 'person', 'retry']],
  );
  assert.equal(closed.pendingDecision, null);
  // The status record, key by key.
  assert.deepEqual(Object.keys(closed).sort(), [
    'blocks',
    'createdAt',
    'latestReview',
    'nextAction',
    'orderId',
    'originalRequest',
    'outcome',
    'pendingDecision',
    'pendingQuestion',
    'place',
    'projectId',
    'proposedWorkOrder',
    'rejectedAnswers',
    'revision',
    'schemaVersion',
    'source',
    'state',
    'stateVersion',
    'updatedAt',
    'waiting',
    'workOrder',
    'workedBy',
  ]);
  assert.deepEqual(closed.rejectedAnswers, []);
});
