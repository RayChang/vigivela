// The contract every real executor adapter keeps, as one suite run for each:
// the request reaches the adapter, its result is validated, what it used is
// counted the same way, a stopped call ends, an executor that cannot be used
// makes the order wait, and a result is applied once.
//
// A scenario is written once, in words that fit any executor (propose a file,
// write it, hang, run out of quota, answer out of shape). Each adapter's kit
// plays it through that adapter's stand-in: a program in the place of `claude`,
// or a listener on the loopback in the place of the model service.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, test } from 'bun:test';
import { cleanup, isAlive, queryDb, waitFor } from '../helpers/harness.ts';
import { BILLING, doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { setupModel, type ModelDrill, type Seen, type Turn } from '../helpers/model.ts';
import { decideOk, inState, pendingKind, report, serviceRpc, status, submit, until, type Drill } from '../helpers/orders.ts';
import type { ErrorRecord, TryoutResult } from '../../src/core/contracts.ts';

afterEach(cleanup);

// What every call (or request) of a scenario is said to have used.
const COUNTS = { input: 10, cacheWrite: 200, cacheRead: 3000, output: 40 };
const EACH = { input: COUNTS.input + COUNTS.cacheWrite + COUNTS.cacheRead, output: COUNTS.output };

// One call of the executor, in words that fit any of them.
type Step =
  // Intake: propose the greeting file, checked by its content.
  | { propose: true }
  // Work: write the file and say it is done.
  | { write: { path: string; content: string } }
  // Never answer.
  | { hang: true }
  // The provider takes no more requests.
  | { quota: string }
  // An answer that is not in the agreed shape.
  | { malformed: true };

interface Play {
  match: string;
  intake: Step[];
  execute?: Step[];
}

// One answer of a try-out, in words that fit any executor.
type TryStep = { say: string } | { quota: string } | { hang: true };

interface Kit<D extends Drill = Drill> {
  name: string;
  // A machine to try the executor out on: no project is chosen for, and the stand-in plays `step` for every try-out.
  // `env` is the service's environment: a drill may give it test times (src/core/test-times.ts); a kit whose executor they do not reach leaves it out.
  trySetup(step: TryStep, env?: Record<string, string>): Promise<D>;
  // The candidate default executor, as the owner agrees to it.
  candidate(d: D): Record<string, unknown>;
  // The billing source the owner agreed to.
  billing(d: D): string;
  setup(plays: Play[], settings: string[]): Promise<D>;
  // What the executor was given, call by call: the service's words to it.
  inputs(d: D, purpose: 'intake' | 'execute'): string[];
  // How many times the stand-in was asked for something that is paid for.
  served(d: D): number;
  // Resolves once a call that never answers is under way, and once it has been ended.
  hanging(d: D): Promise<void>;
  ended(d: D): Promise<void>;
}

const PROPOSAL = proposalAnswer();

const claudeKit: Kit<ClaudeDrill> = {
  name: 'claude-code',
  billing: () => BILLING,
  trySetup: (step, env) => {
    const usage = { input_tokens: COUNTS.input, cache_creation_input_tokens: COUNTS.cacheWrite, cache_read_input_tokens: COUNTS.cacheRead, output_tokens: COUNTS.output };
    const played = 'say' in step ? { text: step.say, usage } : 'quota' in step ? { failure: { status: 429, text: step.quota } } : { wait: true };
    return setupClaude({ auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [played] }] }, {}, { choose: false, env });
  },
  candidate: () => ({ executor: 'claude-code', billing: BILLING }),
  setup: (plays, settings) => {
    const usage = { input_tokens: COUNTS.input, cache_creation_input_tokens: COUNTS.cacheWrite, cache_read_input_tokens: COUNTS.cacheRead, output_tokens: COUNTS.output };
    const step = (s: Step): unknown => {
      if ('propose' in s) return { answer: PROPOSAL, usage };
      if ('write' in s) return { answer: doneAnswer(), edits: [s.write], usage };
      if ('hang' in s) return { wait: true };
      if ('quota' in s) return { failure: { status: 429, text: s.quota } };
      return { answer: { outcome: 'proposal' }, usage };
    };
    const script: FakeScript = { auth: SUBSCRIPTION, scenarios: plays.map((p) => ({ match: p.match, intake: p.intake.map(step), execute: (p.execute ?? []).map(step) })) };
    return setupClaude(script, {}, { settings });
  },
  inputs: (d, purpose) => d.fake.prints().filter((c) => c.purpose === purpose).map((c) => c.prompt ?? ''),
  served: (d) => d.fake.prints().length,
  hanging: async (d) => {
    await waitFor('the agent at work', async () => (existsSync(join(d.fake.dir, 'waiting')) ? true : undefined));
  },
  ended: async (d) => {
    const pid = Number(readFileSync(join(d.fake.dir, 'waiting'), 'utf8'));
    await waitFor('the agent to end', async () => (isAlive(pid) ? undefined : true));
  },
};

const modelKit: Kit<ModelDrill> = {
  name: 'model-api',
  billing: (d) => d.billing,
  trySetup: (step) => {
    const turn = (): Turn => ('say' in step ? { say: step.say, usage: COUNTS } : 'quota' in step ? { fail: { status: 429, type: 'rate_limit_error', message: step.quota } } : { hang: true });
    return setupModel(turn, {}, { choose: false });
  },
  candidate: (d) => ({ executor: 'model-api', credential: 'secret-service:test-key', billing: d.billing }),
  setup: (plays, settings) => {
    // A call of this executor is a conversation: it starts with a request that holds no turn of the model yet.
    const calls = new Map<string, number>();
    const turns = (s: Step): Turn[] => {
      if ('propose' in s) return [{ answer: PROPOSAL, usage: COUNTS }];
      if ('write' in s) return [{ calls: [{ name: 'write_file', input: s.write }], usage: COUNTS }, { answer: doneAnswer(), usage: COUNTS }];
      if ('hang' in s) return [{ hang: true }];
      if ('quota' in s) return [{ fail: { status: 429, type: 'rate_limit_error', message: s.quota } }];
      return [{ answer: { outcome: 'proposal' }, usage: COUNTS }];
    };
    const answers = (seen: Seen): Turn => {
      const play = plays.find((p) => seen.brief.includes(p.match));
      const key = `${play?.match}:${seen.purpose}`;
      if (seen.turn === 0) calls.set(key, (calls.get(key) ?? 0) + 1);
      const step = (seen.purpose === 'intake' ? play?.intake : play?.execute)?.[(calls.get(key) ?? 1) - 1];
      return (step && turns(step)[seen.turn]) ?? { fail: { status: 500, type: 'api_error', message: 'The stand-in has no such turn.' } };
    };
    return setupModel(answers, {}, { settings });
  },
  inputs: (d, purpose) => d.model.requests.filter((seen) => seen.purpose === purpose && seen.turn === 0).map((seen) => seen.brief),
  served: (d) => d.model.requests.length,
  hanging: async (d) => {
    await waitFor('the request under way', async () => (d.model.requests.some((seen) => seen.purpose === 'execute') ? true : undefined));
  },
  ended: async (d) => {
    await waitFor('the request to be dropped', async () => (d.model.dropped() >= 1 ? true : undefined));
  },
};

const GREETING: Play = { match: 'greeting', intake: [{ propose: true }], execute: [{ write: { path: 'greeting.txt', content: 'hello\n' } }] };
const SETTINGS = ['--max-attempts', '2', '--max-tokens', '900000'];

function contract<D extends Drill>(kit: Kit<D>): void {
  describe(kit.name, () => {
    test('the request reaches the adapter, and its result is validated and applied once', async () => {
      const d = await kit.setup([GREETING], SETTINGS);
      const orderId = await submit(d, 'Write a greeting file');
      const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
      // The proposal is the executor's; the limits and the capabilities are not.
      assert.deepEqual(proposed.workOrder?.deliverables, [{ path: 'greeting.txt', description: 'The greeting.' }]);
      assert.deepEqual(proposed.workOrder?.criteria[0]?.check, { kind: 'tool', tool: 'text_contains', path: 'greeting.txt', text: 'hello' });
      assert.deepEqual(proposed.workOrder?.budget, { maxTokens: 900000, maxAttempts: 2 });
      assert.deepEqual(proposed.workOrder?.requiredCapabilities, ['workspace.write']);
      assert.equal(existsSync(join(d.project, 'greeting.txt')), false, 'intake changes nothing');
      await decideOk(d, 'approve', orderId, proposed.stateVersion);
      const closed = await until(d, orderId, 'closure', inState('closed'));
      assert.equal(closed.outcome, 'succeeded');

      // What the adapter was given: the person's request, then the agreement in words.
      const [intake] = kit.inputs(d, 'intake');
      const [work, ...more] = kit.inputs(d, 'execute');
      assert.deepEqual(more, [], 'the work was asked for once');
      assert.match(intake ?? '', /# The request, as the person wrote it\n\nWrite a greeting file/);
      assert.match(work ?? '', /Write a greeting file/);
      assert.match(work ?? '', /greeting\.txt: The greeting\./);
      assert.match(work ?? '', /\[A\] greeting\.txt says hello \(the service checks that greeting\.txt contains "hello"\)/);
      // Two attempts were agreed to and this is the first: one is left after it.
      assert.match(work ?? '', /# What is left\n\n1 attempt\(s\) are left after this one\. \d+ token\(s\) are left of its budget\./);

      // The result: in the project once, on the record once, checked by the service itself.
      assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
      const r = (await report(d, orderId)).report;
      assert.deepEqual(r?.artifacts.map((a) => a.path), ['greeting.txt']);
      assert.deepEqual(r?.finalReview?.criteria.map((c) => [c.criterionId, c.result]), [['A', 'pass']]);
      assert.deepEqual(
        queryDb<{ purpose: string; executor: string; outcome: string }>(d.sb, 'SELECT purpose, executor, outcome FROM attempts WHERE order_id = ? ORDER BY rowid', orderId),
        [
          { purpose: 'intake', executor: kit.name, outcome: 'result' },
          { purpose: 'execute', executor: kit.name, outcome: 'result' },
        ],
      );

      // What was used: one record for each thing the stand-in was asked, counted the same way whoever did the work.
      const served = kit.served(d);
      const rows = queryDb<{ call_id: string; phase: string; source: string; input_tokens: number; output_tokens: number; total_tokens: number }>(
        d.sb,
        'SELECT call_id, phase, source, input_tokens, output_tokens, total_tokens FROM usage_records WHERE order_id = ? ORDER BY rowid',
        orderId,
      );
      assert.equal(rows.length, served, 'a record delivered twice is one record');
      assert.equal(new Set(rows.map((u) => u.call_id)).size, served);
      for (const u of rows) {
        assert.deepEqual([u.source, u.input_tokens, u.output_tokens, u.total_tokens], [`${kit.name}:${kit.billing(d)}`, EACH.input, EACH.output, EACH.input + EACH.output], u.call_id);
        assert.match(u.call_id, new RegExp(`^${kit.name}:(intake|execute):`));
        assert.equal(u.phase, u.call_id.includes(':intake:') ? 'intake' : 'execution');
      }
      assert.deepEqual([r?.usage.calls, r?.usage.unmeasuredCalls, r?.usage.totalTokens], [served, 0, served * (EACH.input + EACH.output)]);
      assert.deepEqual(r?.usage.sources, [`${kit.name}:${kit.billing(d)}`]);
    });

    test('an answer that is not in the agreed shape is a failed call, never a proposal or a candidate', async () => {
      const d = await kit.setup(
        [
          // Claude Code asks once more for an answer it cannot read (a correction run); the model API does not.
          { match: 'half an answer', intake: [{ malformed: true }, { malformed: true }] },
          { match: 'wrong work', intake: [{ propose: true }], execute: [{ malformed: true }] },
        ],
        SETTINGS,
      );
      const orderId = await submit(d, 'half an answer please');
      const blocked = await until(d, orderId, 'the block', inState('blocked'));
      assert.equal(blocked.waiting?.cause, 'executor_error');
      const corrected = kit.name === 'claude-code' ? ' after one correction' : '';
      assert.match(blocked.waiting?.detail ?? '', new RegExp(`not in the agreed shape${corrected}: the outcome is "proposal" but "proposal" is missing`));
      assert.equal(blocked.workOrder?.goal ?? null, null, 'nothing was taken as a proposal');

      const work = await submit(d, 'wrong work please');
      const proposed = await until(d, work, 'the proposal', pendingKind('approve_revision'));
      await decideOk(d, 'approve', work, proposed.stateVersion);
      const failed = await until(d, work, 'the block', inState('blocked'));
      assert.match(failed.waiting?.detail ?? '', /the outcome "proposal" is not one of done, question, stop, change/);
      assert.equal(existsSync(join(d.project, 'greeting.txt')), false);
      assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM reviews WHERE order_id = ?', work)[0]?.n, 0, 'no candidate was reviewed');
    });

    test('a call the service stops ends, and nothing of it is in the project', async () => {
      const d = await kit.setup([{ match: 'greeting', intake: [{ propose: true }], execute: [{ hang: true }] }], SETTINGS);
      const orderId = await submit(d, 'Write a greeting file');
      const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
      await decideOk(d, 'approve', orderId, proposed.stateVersion);
      await kit.hanging(d);
      const running = await status(d, orderId);
      assert.equal(running.state, 'running');
      await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
      await kit.ended(d);
      const closed = await until(d, orderId, 'closure', inState('closed'));
      assert.equal(closed.outcome, 'cancelled');
      assert.equal(existsSync(join(d.project, 'greeting.txt')), false);
      assert.equal(kit.inputs(d, 'execute').length, 1, 'the stopped call is not made again');
    });

    test('an executor that cannot be used makes the order wait with the cause; it is not closed, and goes on at a person\'s word', async () => {
      const d = await kit.setup([{ match: 'greeting', intake: [{ quota: 'usage limit reached' }, { propose: true }], execute: [{ write: { path: 'greeting.txt', content: 'hello\n' } }] }], SETTINGS);
      const orderId = await submit(d, 'Write a greeting file');
      const waited = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
      assert.equal(waited.waiting?.cause, 'executor_quota');
      assert.match(waited.waiting?.detail ?? '', /usage limit reached/);
      assert.equal(waited.nextAction.actor, 'person');
      assert.equal(waited.outcome ?? null, null);
      assert.equal(waited.workOrder?.goal ?? null, null);
      await decideOk(d, 'retry', orderId, waited.stateVersion);
      const proposed = await until(d, orderId, 'the proposal after the retry', pendingKind('approve_revision'));
      await decideOk(d, 'approve', orderId, proposed.stateVersion);
      assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
      assert.equal(kit.inputs(d, 'intake').length, 2);
    });

    test('a try-out: one request outside any order, on the payer agreed to; it answers with what it used, and counts against no order', async () => {
      const d = await kit.trySetup({ say: 'ready' });
      const asked = await serviceRpc<TryoutResult & ErrorRecord>(d.sb, 'tryout.run', { requester: 'ann', defaultExecutor: kit.candidate(d), saveAsDefault: false });
      assert.equal(asked.status, 200, JSON.stringify(asked.body));
      assert.equal(asked.body.outcome, 'answered');
      assert.equal(asked.body.answer, 'ready');
      assert.equal(asked.body.billingSource, kit.billing(d));
      assert.deepEqual(asked.body.tokens, { inputTokens: EACH.input, outputTokens: EACH.output, totalTokens: EACH.input + EACH.output });
      assert.equal(kit.served(d), 1, 'one request');
      assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records')[0]?.n, 0);
      assert.deepEqual(
        queryDb<{ outcome: string; total_tokens: number }>(d.sb, 'SELECT outcome, total_tokens FROM tryouts'),
        [{ outcome: 'answered', total_tokens: EACH.input + EACH.output }],
      );
    });

    test('a try-out of an executor that cannot be used fails with the kind and the reason, and saves nothing', async () => {
      const d = await kit.trySetup({ quota: 'usage limit reached' });
      const asked = await serviceRpc<TryoutResult & ErrorRecord>(d.sb, 'tryout.run', { requester: 'ann', defaultExecutor: kit.candidate(d), saveAsDefault: true });
      assert.equal(asked.body.outcome, 'failed', JSON.stringify(asked.body));
      assert.equal(asked.body.failure?.kind, 'quota');
      assert.match(asked.body.failure?.reason ?? '', /usage limit reached/);
      assert.equal(asked.body.savedAsDefault, false);
      assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM machine_settings')[0]?.n, 0);
    });

    test('a try-out that does not answer within its limit is ended, and fails as a timeout', async () => {
      // The candidate is set with 2 seconds. The drill shortens the limit of Claude Code's try-out to 0.5 (`call_limit_ms`); the
      // model API's try-out is not served by that test time and sits out its 2 seconds.
      const d = await kit.trySetup({ hang: true }, { VIGIVELA_TEST_TIMES: 'call_limit_ms=500' });
      const asked = await serviceRpc<TryoutResult & ErrorRecord>(d.sb, 'tryout.run', { requester: 'ann', defaultExecutor: { ...kit.candidate(d), callTimeoutSeconds: 2 }, saveAsDefault: true });
      assert.equal(asked.body.outcome, 'failed', JSON.stringify(asked.body));
      assert.equal(asked.body.failure?.kind, 'timeout');
      await kit.ended(d);
      assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM machine_settings')[0]?.n, 0);
    });
  });
}

contract(claudeKit);
contract(modelKit);
