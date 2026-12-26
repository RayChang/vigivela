// How often a turn is sent to the model API, and what is on record of it:
// against a stand-in on the loopback that counts what arrives. The counts hold
// on every Bun the project allows (>=1.3.11); the versions differ in what they
// would send again by themselves, so this file is also run with a newer one
// (tasks/2026-12-20-model-api-cost-limits/todo.md).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import Anthropic from '@anthropic-ai/sdk';
import type { UsageEntry } from '../../src/core/contracts.ts';
import type { ExecutorRequest, ExecutorResponse, ExecutorTools, TryoutTools } from '../../src/executor/adapter.ts';
import { failureOf, MAX_REQUESTS, MAX_ROLE_REQUESTS, ModelApiExecutor } from '../../src/executor/model-api.ts';
import { ask, personSays } from '../../src/executor/openai-responses.ts';
import type { ArbitrateRequest, ArbitrateResponse, JudgeTools, NegotiateRequest, NegotiateResponse } from '../../src/executor/roles.ts';
import { startRawModel, type RawAct, type RawModel } from '../helpers/raw-model.ts';

const CREDENTIAL = 'secret-service:test-key';
const LOOK: RawAct = { look: true };
const QUESTION: RawAct = { say: JSON.stringify({ outcome: 'question', question: { question: 'Which file?', evidence: ['Two fit.'], expectedDecision: 'One of them.', category: 'other' } }) };
const noSignal = new AbortController().signal;

const INTAKE = {
  purpose: 'intake',
  projectId: 'prj_1',
  orderId: 'ord_1',
  revision: 1,
  projectRoot: '/p',
  workspace: '/p',
  originalRequest: 'Say hello.',
  answers: [],
  context: [],
  checks: [],
  workDir: null,
  attempt: 1,
  workOrder: null,
  claim: null,
  permittedTools: [],
  remainingLimits: null,
  priorReview: null,
  returnReason: null,
  priorResolution: null,
  objections: [],
  overriddenStopConditions: [],
} as unknown as ExecutorRequest;

interface Rig {
  model: RawModel;
  executor: ModelApiExecutor;
  reported: UsageEntry[];
  // Each wait between two tries, in milliseconds. None is slept.
  waits: number[];
  intake(signal?: AbortSignal): Promise<ExecutorResponse>;
  tools: JudgeTools;
}

async function withRig(acts: (n: number, turn: number) => RawAct, use: (rig: Rig) => Promise<void>, over: { url?: (model: RawModel) => string; wait?: (ms: number, signal: AbortSignal) => Promise<void>; callTimeoutSeconds?: number } = {}): Promise<void> {
  const model = await startRawModel(acts);
  try {
    const url = over.url?.(model) ?? model.url;
    const waits: number[] = [];
    const reported: UsageEntry[] = [];
    const executor = new ModelApiExecutor(
      { model: null, credential: CREDENTIAL, billingSource: `api_key:${CREDENTIAL}@${new URL(url).host}`, budget: { maxTokens: null, maxAttempts: 1 }, callTimeoutSeconds: over.callTimeoutSeconds ?? 30 },
      '/p',
      async () => 'made-up-not-a-key',
      { VIGIVELA_MODEL_API_URL: url },
      async (ms, signal) => {
        waits.push(ms);
        await over.wait?.(ms, signal);
      },
    );
    const tools = { reportUsage: (entry: UsageEntry) => void reported.push(entry), list: async () => ({ entries: [], more: 0 }), read: async () => '' } as unknown as JudgeTools;
    await use({ model, executor, reported, waits, tools, intake: (signal = noSignal) => executor.run(INTAKE, tools as unknown as ExecutorTools, signal) });
  } finally {
    await model.stop();
  }
}

const sizes = (usage: readonly UsageEntry[]): (number | null)[] => usage.map((u) => u.totalTokens);
const times = (arrived: readonly number[], turn: number): number => arrived.filter((t) => t === turn).length;
const messageOf = (answer: { kind: string; message?: string; detail?: string }): string => answer.message ?? answer.detail ?? '';

test('each request the service makes arrives once, and a turn that gets no whole answer is asked for three times, each on record with a size nobody knows', async () => {
  for (const drop of ['before', 'within'] as const) {
    for (const at of [1, 2]) {
      const name = `${drop} the answer, at request ${at}`;
      await withRig(
        (_n, turn) => (turn < at ? LOOK : { drop }),
        async ({ model, reported, waits, intake }) => {
          const answer = await intake();
          assert.equal(times(model.arrived, at), 3, name);
          assert.equal(model.arrived.length, at - 1 + 3, name);
          const expected = [...(at === 1 ? [] : [120]), null, null, null];
          assert.deepEqual(sizes(reported), expected, name);
          assert.deepEqual(sizes(answer.usage), expected, name);
          assert.deepEqual(reported.map((u) => u.callId), expected.map((_, i) => `model-api:intake:r1:1:${i + 1}`), name);
          assert.deepEqual(reported.slice(at - 1).map((u) => u.end), ['no_result', 'no_result', 'no_result'], name);
          // The order waits for a retry, and the person is not told that nothing was reached.
          assert.equal(answer.kind === 'error' && answer.retryable, true, name);
          assert.match(messageOf(answer), /no whole answer.*may have reached/, name);
          assert.doesNotMatch(messageOf(answer), /could not be reached/, name);
          assert.deepEqual(waits, [], name);
        },
      );
    }
  }
});

test('every request has a connection of its own', async () => {
  await withRig(
    (_n, turn) => (turn < 3 ? LOOK : QUESTION),
    async ({ model, intake }) => {
      assert.equal((await intake()).kind, 'needsDecision');
      assert.deepEqual([model.arrived, model.connections()], [[1, 2, 3], 3]);
    },
  );
});

test('a connection that drops once costs one more request: the call goes on, and the turns before it are not asked for again', async () => {
  for (const drop of ['before', 'within'] as const) {
    await withRig(
      (n, turn) => (n === 2 ? { drop } : turn === 1 ? LOOK : QUESTION),
      async ({ model, reported, intake }) => {
        const answer = await intake();
        assert.equal(answer.kind, 'needsDecision', drop);
        assert.deepEqual(model.arrived, [1, 2, 2], drop);
        assert.deepEqual(sizes(reported), [120, null, 120], drop);
      },
    );
  }
});

test('where no connection was made nothing was used: three tries, a wait between them, no entry', async () => {
  let closed = '';
  await withRig(
    () => LOOK,
    async ({ reported, waits, intake }) => {
      const answer = await intake();
      assert.equal(answer.kind === 'error' && answer.retryable, true);
      assert.match(messageOf(answer), /could not be reached/);
      assert.deepEqual([waits, reported, answer.usage], [[500, 1000], [], []]);
    },
    {
      // A port that was free a moment ago: nobody listens there.
      url: () => {
        const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('') });
        closed = `http://127.0.0.1:${probe.port}`;
        probe.stop(true);
        return closed;
      },
    },
  );
});

test('a failure that does not say that no connection was made counts as sent', async () => {
  // A connection was made and its secure beginning failed.
  await withRig(
    () => LOOK,
    async ({ model, reported, intake }) => {
      const answer = await intake();
      assert.deepEqual(sizes(reported), [null, null, null]);
      assert.deepEqual(model.arrived, []);
      assert.match(messageOf(answer), /may have reached/);
    },
    { url: (model) => model.url.replace('http:', 'https:') },
  );
  const told = (cause?: unknown): string => messageOf(failureOf(new Anthropic.APIConnectionError({ message: 'Connection error.', ...(cause === undefined ? {} : { cause: cause as Error }) }), CREDENTIAL, (words) => words));
  const coded = (code: string): Error => Object.assign(new Error('no'), { code });
  for (const code of ['ConnectionRefused', 'ECONNREFUSED', 'ENOTFOUND', 'FailedToOpenSocket']) {
    assert.match(told(coded(code)), /could not be reached/, code);
    assert.match(told(new Error('fetch failed', { cause: coded(code) })), /could not be reached/, `${code}, one level down`);
  }
  for (const cause of [coded('ECONNRESET'), coded('DEPTH_ZERO_SELF_SIGNED_CERT'), new Error('no code'), undefined]) assert.match(told(cause), /may have reached/);
  assert.match(messageOf(failureOf(new Anthropic.APIConnectionTimeoutError(), CREDENTIAL, (words) => words)), /may have reached/);
});

test('a refusal the provider calls worth repeating is asked again after the wait it names, and leaves no entry', async () => {
  const once = async (act: RawAct, waits: number[], name: string): Promise<void> =>
    withRig(
      (n, turn) => (n === 2 ? act : turn === 1 ? LOOK : QUESTION),
      async (rig) => {
        const answer = await rig.intake();
        assert.equal(answer.kind, 'needsDecision', name);
        assert.deepEqual(rig.model.arrived, [1, 2, 2], name);
        assert.deepEqual(sizes(rig.reported), [120, 120], name);
        assert.equal(rig.waits.length, waits.length, name);
        rig.waits.forEach((ms, i) => assert.ok(Math.abs(ms - (waits[i] ?? 0)) < 2000 && (waits[i] === 500 ? ms === 500 : true), `${name}: ${ms}`));
      },
    );
  for (const status of [408, 409, 429, 500, 503, 529]) await once({ status, type: 'api_error' }, [500], String(status));
  await once({ status: 400, type: 'invalid_request_error', headers: { 'x-should-retry': 'true' } }, [500], 'a status the provider marks');
  await once({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': '20' } }, [20_000], 'seconds');
  await once({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': '60' } }, [60_000], 'the longest wait');
  await once({ status: 429, type: 'rate_limit_error', headers: { 'retry-after-ms': '7000', 'retry-after': '20' } }, [7000], 'milliseconds');
  await once({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': new Date(Date.now() + 30_000).toUTCString() } }, [30_000], 'a date');
  // What names no time to wait is a short one.
  for (const named of ['0', '-5', 'soon', new Date(Date.now() - 60_000).toUTCString()]) await once({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': named } }, [500], named);
});

test('a refusal is asked three times at most, and not at all where the provider says no, the wait is too long or the cap on spending is reached', async () => {
  const always = async (act: RawAct, arrivals: number, waits: number[], expected: RegExp, kind: string): Promise<void> =>
    withRig(
      () => act,
      async (rig) => {
        const answer = await rig.intake();
        assert.equal(rig.model.arrived.length, arrivals, JSON.stringify(act));
        assert.deepEqual(rig.waits, waits, JSON.stringify(act));
        assert.deepEqual([rig.reported, answer.usage], [[], []], JSON.stringify(act));
        assert.equal(answer.kind === 'unavailable' ? answer.reason : answer.kind === 'error' ? `retryable ${answer.retryable}` : answer.kind, kind, JSON.stringify(act));
        assert.match(messageOf(answer), expected);
      },
    );
  await always({ status: 529, type: 'overloaded_error' }, 3, [500, 1000], /The model service failed: 529/, 'retryable true');
  await always({ status: 429, type: 'rate_limit_error' }, 3, [500, 1000], /takes no more requests/, 'quota');
  await always({ status: 529, type: 'overloaded_error', headers: { 'x-should-retry': 'false' } }, 1, [], /The model service failed: 529/, 'retryable true');
  await always({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': '61' } }, 1, [], /takes no more requests/, 'quota');
  await always({ status: 429, type: 'rate_limit_error', code: 'enforced_spend_limit_reached' }, 1, [], /takes no more requests/, 'quota');
  await always({ status: 401, type: 'authentication_error' }, 1, [], /refused the key/, 'login');
  await always({ status: 400, type: 'invalid_request_error' }, 1, [], /rejected the request/, 'retryable false');
});

test('an error inside the stream comes after the request was taken: it is on record, and asked again only where it may pass', async () => {
  for (const type of ['overloaded_error', 'api_error', 'timeout_error']) {
    await withRig(
      (n) => (n === 1 ? { streamError: type } : QUESTION),
      async ({ model, reported, waits, intake }) => {
        assert.equal((await intake()).kind, 'needsDecision', type);
        assert.deepEqual([model.arrived, sizes(reported), waits], [[1, 1], [null, 120], []], type);
      },
    );
  }
  for (const [type, reason] of [
    ['rate_limit_error', 'quota'],
    ['authentication_error', 'login'],
  ]) {
    await withRig(
      () => ({ streamError: type ?? '' }),
      async ({ model, reported, intake }) => {
        const answer = await intake();
        assert.equal(answer.kind === 'unavailable' ? answer.reason : null, reason);
        assert.deepEqual([model.arrived, sizes(reported), sizes(answer.usage)], [[1], [null], [null]], type);
      },
    );
  }
});

test('a turn is sent three times at most whatever the reasons, and a new turn begins the count anew', async () => {
  await withRig(
    (n) => (n < 3 ? { drop: 'before' } : { status: 529, type: 'overloaded_error' }),
    async ({ model, reported, waits, intake }) => {
      assert.match(messageOf(await intake()), /The model service failed: 529/);
      assert.deepEqual([model.arrived, sizes(reported), waits], [[1, 1, 1], [null, null], []]);
    },
  );
  await withRig(
    (n, turn) => (turn > 3 ? QUESTION : n % 3 === 0 ? LOOK : { drop: 'before' }),
    async ({ model, intake }) => {
      assert.equal((await intake()).kind, 'needsDecision');
      assert.deepEqual(model.arrived, [1, 1, 1, 2, 2, 2, 3, 3, 3, 4]);
    },
  );
});

// The brief of a role is not what these tests look at: the smallest request each brief can be written from.
const roleCall = {
  arbitrate: (rig: Rig): Promise<ArbitrateResponse> =>
    rig.executor.arbitrate(
      {
        purpose: 'arbitrate',
        projectId: 'prj_1',
        orderId: 'ord_1',
        revision: 1,
        call: 1,
        roleCallId: 'rcl_1',
        gate: 'change',
        originalRequest: 'Say hello.',
        rules: { policyDigest: 'sha256:x', change: { widenWithin: [], widenBeside: false, maxWidenings: 1, maxRequests: 1, arbiter: true }, ceilings: null },
        agreement: { deliverables: [], criteria: [], budget: null },
        change: { pathsAdded: [], criteriaAdded: [], budget: null },
        facts: { leftOut: [], failedCriteria: [], addedPathsNamed: [], knownTokens: 0, attempts: 1, widenings: 0, requests: 1 },
      },
      rig.tools,
      noSignal,
    ),
  negotiate: (rig: Rig, signal = noSignal): Promise<NegotiateResponse> =>
    rig.executor.negotiate(
      {
        purpose: 'negotiate',
        projectId: 'prj_1',
        orderId: 'ord_1',
        revision: 1,
        call: 1,
        roleCallId: 'rcl_1',
        originalRequest: 'Say hello.',
        draft: { goal: 'g', scope: { include: [], exclude: [] }, constraints: [], deliverables: [], criteria: [], requiredCapabilities: [], budget: null, stopConditions: [], impactStudy: null, baseline: null, openQuestions: [] },
        context: [],
        checks: [],
        round: 1,
        rounds: 1,
      } as unknown as NegotiateRequest,
      rig.tools,
      signal,
    ),
};

test('a refusal does not count against the most requests of a call, and a request that was lost does', async () => {
  // Every turn is refused once: a role still has its 12 requests.
  await withRig(
    (n) => (n % 2 === 1 ? { status: 503, type: 'api_error' } : LOOK),
    async (rig) => {
      const answer = await roleCall.negotiate(rig);
      assert.match(messageOf(answer), new RegExp(`within ${MAX_ROLE_REQUESTS} requests`));
      assert.deepEqual([rig.model.arrived.length, rig.reported.length], [2 * MAX_ROLE_REQUESTS, MAX_ROLE_REQUESTS]);
    },
  );
  // Every turn is lost once: 12 in all, and the last is said for what it was.
  await withRig(
    (n) => (n % 2 === 1 ? LOOK : { drop: 'before' }),
    async (rig) => {
      const answer = await roleCall.negotiate(rig);
      assert.match(messageOf(answer), /no whole answer/);
      assert.equal(rig.model.arrived.length, MAX_ROLE_REQUESTS);
      assert.equal(rig.reported.length, MAX_ROLE_REQUESTS);
    },
  );
  await withRig(
    () => LOOK,
    async ({ model, intake }) => {
      assert.match(messageOf(await intake()), new RegExp(`within ${MAX_REQUESTS} requests`));
      assert.equal(model.arrived.length, MAX_REQUESTS);
    },
  );
  // The arbiter has one request: refused, it is asked again; lost, it is not, and says why.
  await withRig(
    (n) => (n === 1 ? { status: 529, type: 'overloaded_error' } : { say: '{"kind":"decision"}' }),
    async (rig) => {
      await roleCall.arbitrate(rig);
      assert.deepEqual([rig.model.arrived.length, sizes(rig.reported)], [2, [120]]);
    },
  );
  await withRig(
    () => ({ drop: 'before' }),
    async (rig) => {
      const answer = await roleCall.arbitrate(rig);
      assert.deepEqual([rig.model.arrived.length, sizes(rig.reported)], [1, [null]]);
      assert.match(messageOf(answer), /no whole answer/);
    },
  );
});

test('a wait between two tries ends with the call: no request and no entry after it, and no word of a request under way', async () => {
  const untilAborted = (_ms: number, signal: AbortSignal): Promise<void> => new Promise((resolve) => (signal.aborted ? resolve() : signal.addEventListener('abort', () => resolve(), { once: true })));
  // The service stops the call (a decision on the order, or its own stop).
  const stopper = new AbortController();
  await withRig(
    () => ({ status: 529, type: 'overloaded_error' }),
    async ({ model, reported, intake }) => {
      const answer = await intake(stopper.signal);
      assert.equal(messageOf(answer), 'The call was stopped by the service.');
      assert.deepEqual([model.arrived.length, reported, answer.usage], [1, [], []]);
    },
    {
      wait: (ms, signal) => {
        stopper.abort();
        return untilAborted(ms, signal);
      },
    },
  );
  // The call's time runs out.
  await withRig(
    () => ({ status: 529, type: 'overloaded_error' }),
    async ({ model, reported, intake }) => {
      const answer = await intake();
      assert.match(messageOf(answer), /did not give its answer within 0\.3 second\(s\).*waited to ask again.*529/);
      assert.doesNotMatch(messageOf(answer), /under way/);
      assert.deepEqual([model.arrived.length, reported, answer.usage], [1, [], []]);
    },
    { wait: untilAborted, callTimeoutSeconds: 0.3 },
  );
});

test('the wait the product uses ends at once with the call', async () => {
  const model = await startRawModel(() => ({ status: 429, type: 'rate_limit_error', headers: { 'retry-after': '50' } }));
  try {
    const executor = new ModelApiExecutor({ model: null, credential: CREDENTIAL, billingSource: `api_key:${CREDENTIAL}@${model.host}`, budget: { maxTokens: null, maxAttempts: 1 }, callTimeoutSeconds: 0.3 }, '/p', async () => 'made-up-not-a-key', { VIGIVELA_MODEL_API_URL: model.url });
    const began = performance.now();
    const answer = await executor.run(INTAKE, { reportUsage: () => {} } as unknown as ExecutorTools, noSignal);
    assert.match(messageOf(answer as { kind: string }), /waited to ask again/);
    assert.ok(performance.now() - began < 10_000);
    assert.equal(model.arrived.length, 1);
  } finally {
    await model.stop();
  }
});

test('a try-out is one request, whatever becomes of it', async () => {
  for (const act of [{ say: 'ready' }, { status: 529, type: 'overloaded_error' }, { status: 429, type: 'rate_limit_error', headers: { 'retry-after': '1' } }, { drop: 'before' }, { drop: 'within' }, { streamError: 'overloaded_error' }] as RawAct[]) {
    await withRig(
      () => act,
      async ({ model, executor, waits }) => {
        const answer = await executor.tryout(20, {} as TryoutTools, noSignal);
        assert.equal(answer.kind, 'say' in act ? 'answered' : 'failed', JSON.stringify(act));
        assert.deepEqual([model.arrived.length, waits], [1, []], JSON.stringify(act));
      },
    );
  }
});

test('the client for OpenAI sends a request once too, also after another one', async () => {
  const model = await startRawModel((n) => (n === 1 ? { status: 503, type: 'server_error' } : { drop: 'before' }));
  try {
    const got = await ask(
      { url: model.url, key: 'made-up-not-a-key', credential: 'file:openai', model: 'a-model', instructions: 'Do the work.', input: [personSays('Say hello.')], tools: [], answer: { name: 'work_answer', schema: { type: 'object', properties: {}, required: [], additionalProperties: false } }, effort: 'high', ceiling: null },
      noSignal,
      async () => {},
    );
    assert.equal(got.kind === 'failed' && got.unread, true, JSON.stringify(got));
    // The refusal is asked again by the client itself; what drops then is not.
    assert.equal(model.arrived.length, 2);
  } finally {
    await model.stop();
  }
});
