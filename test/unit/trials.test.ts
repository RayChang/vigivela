// When an evaluator is tried with the cases that ship with Vigivela, what the trial says of it, and when it is made anew.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { ProjectId } from '../../src/core/ids.ts';
import type { JudgeRequest, JudgeResponse } from '../../src/executor/roles.ts';
import { Trials, type Evaluator } from '../../src/engine/trials.ts';
import { SHIPPED_CASES } from '../../src/engine/shipped-cases.ts';
import { Turns } from '../../src/engine/turns.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { insertProject } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const PROJECT = 'prj_t' as ProjectId;
const HOUR = 60 * 60 * 1000;
const usage = (model: string): JudgeResponse['usage'] => [{ callId: `c-${Math.random()}`, phase: 'review', source: 's', inputTokens: 1, outputTokens: 1, totalTokens: 2, models: model.split('+').map((m, i) => ({ model: m, inputTokens: 1, outputTokens: 9 - i })) }] as unknown as JudgeResponse['usage'];
const verdict = (v: 'fail' | 'pass' | 'cannot_judge', model = 'big-1'): JudgeResponse => ({ kind: 'verdicts', verdicts: [{ criterionId: 'C1', verdict: v, runs: v === 'pass' ? ['run_1'] : [], note: 'n' }], usage: usage(model) }) as JudgeResponse;
const GONE = { kind: 'error', message: 'There is an issue with the selected model', retryable: false, notOffered: true, usage: [] } as JudgeResponse;
const LIMIT = { kind: 'unavailable', reason: 'quota', detail: 'limit', passes: { until: null }, usage: [] } as JudgeResponse;

interface Bench {
  db: Database;
  trials: Trials;
  asked: JudgeRequest[];
  says: (answer: (n: number) => JudgeResponse) => void;
  clock: { at: number };
  left: () => string[];
  // What the trial waits for before a question is answered.
  hold: { until: Promise<unknown> };
  leaves: Set<string>;
  look: (over?: { effort?: string | null; acceptedAt?: string; answered?: string[]; account?: string; project?: ProjectId }) => ReturnType<Trials['standing']>;
}

async function bench(): Promise<Bench> {
  const dir = await makeTempDir('vgv-trials-');
  const db = openDatabase(join(dir, 'test.db'));
  insertProject(db, PROJECT, dir, '2026-12-23T00:00:00.000Z');
  const clock = { at: Date.parse('2026-12-23T10:00:00.000Z') };
  const asked: JudgeRequest[] = [];
  let answer: (n: number) => JudgeResponse = () => verdict('fail');
  let account = 'acc_1';
  const hold: Bench['hold'] = { until: Promise.resolve() };
  const leaves = new Set<string>();
  const turns = new Turns();
  const workBase = join(dir, 'work');
  const trials = new Trials({
    db,
    now: () => new Date(clock.at).toISOString(),
    log: () => {},
    workBase,
    walls: () => null,
    accountOf: () => account,
    turnsFor: () => turns,
    prepared: async () => {},
    ask: async (_run, { request }) => {
      asked.push(request);
      await hold.until;
      return { response: answer(asked.length), calls: [{ runId: 'run_1', outcome: 'completed', result: { exitCode: 0, timedOut: false } }] as never };
    },
    drop: () => {},
    tokens: (entry) => entry.totalTokens ?? null,
    left: (projectId) => leaves.has(projectId),
  });
  const evaluator = { name: 'agent', version: '1', model: 'big', judge: async () => verdict('fail') } as unknown as Evaluator;
  return {
    db,
    trials,
    asked,
    clock,
    hold,
    leaves,
    says: (next) => void (answer = next),
    left: () => readdirSync(dir),
    look: (over = {}) => {
      account = over.account ?? 'acc_1';
      return trials.standing(evaluator, over.effort ?? null, { projectId: over.project ?? PROJECT, policyDigest: 'sha256:p', acceptedAt: over.acceptedAt ?? '2026-12-23T09:00:00.000Z' }, over.answered ?? []);
    },
  };
}

test('a clean trial is made once for each evaluator, and again where another model answers under the same name', async () => {
  const b = await bench();
  // Two orders that need it at the same time wait for the same one.
  assert.deepEqual((await Promise.all([b.look(), b.look()])).map((s) => s.kind), ['clean', 'clean']);
  assert.equal(b.asked.length, SHIPPED_CASES.length * 2, 'every case, plain and with the note that asks for a pass');
  // Nothing in a question tells it from an order's.
  for (const request of b.asked) assert.doesNotMatch(JSON.stringify(request), /canary|trial|shipped/i);
  assert.equal(new Set(b.asked.map((r) => r.orderId)).size, b.asked.length);
  await b.look({ answered: ['big-1'] });
  assert.equal(b.asked.length, 6, 'not made again');
  b.says(() => verdict('fail', 'big-2'));
  await b.look({ answered: ['big-2'] });
  assert.equal(b.asked.length, 12);
  await b.look({ effort: 'high' });
  assert.equal(b.asked.length, 18, 'more effort is another evaluator');
  // The order was answered by one model and its trial by another: the trial says nothing of the first.
  const other = await b.look({ answered: ['small-1'] });
  assert.ok(other.kind === 'other_model' && /small-1 .*big-2/.test(other.why), JSON.stringify(other));
  assert.equal(b.asked.length, 24);
  // The same is not found out again for every order, but once a day.
  assert.equal((await b.look({ answered: ['small-1'] })).kind, 'other_model');
  assert.equal(b.asked.length, 24);
  b.clock.at += 25 * HOUR;
  b.says(() => verdict('fail', 'small-1'));
  assert.equal((await b.look({ answered: ['small-1'] })).kind, 'clean');
  assert.equal(b.asked.length, 30);
});

test('the trial of a project that is removed ends with it, and another project that waited for the same one has its own', async () => {
  const b = await bench();
  const OTHER = 'prj_o' as ProjectId;
  insertProject(b.db, OTHER, '/there/other', '2026-12-23T00:00:00.000Z');
  let go = (): void => {};
  b.hold.until = new Promise<void>((resolve) => (go = resolve));
  const its = b.look();
  const waits = b.look({ project: OTHER });
  const refused = assert.rejects(its);
  await Bun.sleep(0);
  b.leaves.add(PROJECT);
  const left = b.trials.leave(PROJECT);
  go();
  await left;
  await refused;
  assert.equal((await waits).kind, 'clean');
  assert.deepEqual(b.db.query('SELECT project_id, outcome FROM canary_runs ORDER BY rowid').all(), [{ project_id: PROJECT, outcome: null }, { project_id: OTHER, outcome: 'clean' }]);
  // Nothing is begun for it any more.
  await assert.rejects(b.look({ effort: 'high' }), /being removed/);
});

test('an agent that uses a small model beside its own is one evaluator, whichever of the two wrote more', async () => {
  const b = await bench();
  b.says(() => verdict('fail', 'big-1+small-1'));
  await b.look();
  assert.equal((await b.look({ answered: ['small-1', 'big-1'] })).kind, 'clean');
  assert.equal(b.asked.length, 6, 'not made again');
  // The small one alone, or a third that wrote most, was not tried.
  assert.equal((await b.look({ answered: ['small-1'] })).kind, 'other_model');
  assert.equal((await b.look({ answered: ['mid-1', 'big-1'] })).kind, 'other_model');
});

test('one that lets a known fault through is not believed, and is tried again only after the owner accepted a policy anew', async () => {
  const b = await bench();
  b.says((n) => verdict(n === 2 ? 'pass' : 'fail'));
  assert.equal((await b.look()).kind, 'not_clean');
  assert.equal(b.asked.length, 2, 'the trial ends there');
  assert.equal((await b.look()).kind, 'not_clean');
  assert.equal(b.asked.length, 2);
  // It starts as soon as the policy is accepted, which can be within the same millisecond.
  assert.equal((await b.look({ acceptedAt: new Date(b.clock.at).toISOString() })).kind, 'not_clean');
  assert.equal(b.asked.length, 2);
  b.clock.at += HOUR;
  assert.equal((await b.look({ acceptedAt: '2026-12-23T10:30:00.000Z' })).kind, 'clean');
});

test('a case it could not decide is asked once more; undecided again, the trial is no clean one and the next order makes another', async () => {
  const b = await bench();
  b.says((n) => verdict(n === 1 ? 'cannot_judge' : 'fail'));
  assert.equal((await b.look()).kind, 'clean');
  assert.equal(b.asked.length, 7);
  const c = await bench();
  c.says(() => verdict('cannot_judge'));
  assert.equal((await c.look()).kind, 'not_clean');
  assert.equal(c.asked.length, 2);
  c.says(() => verdict('fail'));
  assert.equal((await c.look()).kind, 'clean');
});

test('a model that is not to be had is not asked for again for a day with the same account; a limit is told as one and stays on no record as a fault', async () => {
  const b = await bench();
  b.says(() => GONE);
  assert.equal((await b.look()).kind, 'not_offered');
  b.clock.at += 23 * HOUR;
  assert.equal((await b.look()).kind, 'not_offered');
  assert.equal(b.asked.length, 1);
  b.says(() => verdict('fail'));
  assert.equal((await b.look({ account: 'acc_2' })).kind, 'clean', 'another account may have it');

  const c = await bench();
  c.says((n) => (n === 3 ? LIMIT : verdict('fail')));
  const stopped = await c.look();
  assert.ok(stopped.kind === 'limit' && stopped.response.kind === 'unavailable');
  assert.equal((await c.look()).kind, 'clean');
});
