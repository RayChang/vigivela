// Judging a result that nobody is asked about (src/engine/two-looks.ts): who looks, what becomes of a look that fails, and
// what the two together make of the criteria.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { CriterionReview, WorkOrder } from '../../src/core/contracts.ts';
import type { JudgeCriterion, JudgeResponse } from '../../src/executor/roles.ts';
import { acceptedTogether, acceptedWords, afterBothLooks, judgedReviews, type CallRun } from '../../src/engine/judging.ts';
import { reviewStop } from '../../src/engine/ladder.ts';
import { agreementOf, SHIPPED_CASES, type ShippedCase } from '../../src/engine/shipped-cases.ts';
import type { Evaluator, Standing } from '../../src/engine/trials.ts';
import { OneAtATime } from '../../src/core/one-at-a-time.ts';
import { Calls } from '../../src/engine/calls.ts';
import { CALL_ENDED_RUN, CALL_WITHOUT_TIME, inTurn, type Turn } from '../../src/engine/command-turn.ts';
import { callsAsMade, limitRow } from '../../src/engine/limit-wait.ts';
import { heldAmong, lookTwice, togetherOf, type Looker, type Looks, type LooksInput } from '../../src/engine/two-looks.ts';
import type { RoleCallRow } from '../../src/store/roles.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';

const T = '2026-12-23T00:00:00.000Z';
const base = agreementOf(SHIPPED_CASES[0] as ShippedCase, { projectId: 'prj_t' as ProjectId, orderId: 'ord_t' as OrderId });
const byProgram = { id: 'A', expected: 'a.txt says ok', check: { kind: 'tool' as const, tool: 'text_contains' as const, path: 'a.txt', text: 'ok' } };
const judged = (id: string) => ({ id, expected: `${id} is right`, check: { kind: 'human' as const, instructions: `Try ${id}.`, procedure: `Run ${id}.` } });
const agreed = (criteria: WorkOrder['criteria']): WorkOrder => ({ ...base, criteria });
const passes = (id: string): CriterionReview => ({ criterionId: id, result: 'pass', testedVersion: 'v', evidence: { tool: 'text_contains', args: {}, passed: true, observed: 'a.txt contains "ok"', testedDigest: null, checkedAt: T }, reviewer: 'vigivela:reviewer' });
const fails = (id: string): CriterionReview => ({ ...passes(id), result: 'fail', evidence: { ...(passes(id).evidence as NonNullable<CriterionReview['evidence']>), passed: false, observed: 'a.txt does not contain "ok"' } });
const open = (id: string): CriterionReview => ({ criterionId: id, result: 'pending', testedVersion: null, evidence: null, reviewer: 'person' });

type Said = 'pass' | 'fail' | 'cannot_judge' | { beside: string } | { response: Record<string, unknown> };
type Way = { model: string; answers?: string; says: Said[]; standing?: Standing; again?: Standing; weak?: boolean };

const trial = { runId: 'cnr_t', startedAt: T, outcome: 'clean' as const, reason: 'fine', answered: [], notOffered: false, accountFingerprint: null };
const CLEAN: Standing = { kind: 'clean', trial };
const OTHER: Standing = { kind: 'other_model', why: 'small looked, and mid answered in the trial.' };
const MISSED: Standing = { kind: 'not_clean', trial: { ...trial, outcome: 'miss', reason: 'it passed a known fault' } };

interface How {
  together?: boolean;
  // Runs once a call has begun and before it answers.
  under?: (call: string) => Promise<void> | void;
  // The models that are weaker than the one that did the work.
  weaker?: string[];
}

// Play a review: `ways[0]` is the first look, the others are the ways of the second. Every call is told as "look:model".
async function play(workOrder: WorkOrder, ways: Way[], before: CriterionReview[] | null = null, failed: string | null = null, how: How = {}): Promise<{ looks: Looks; asked: string[]; criteria: JudgeCriterion[][] }> {
  const asked: string[] = [];
  const criteria: JudgeCriterion[][] = [];
  const said = new Map(ways.map((w) => [w.model, [...w.says]]));
  const wayOf = (who: Looker): Way => ways.find((w) => w.model === who.adapter.model) as Way;
  const looker = (w: Way): Looker => ({ adapter: { name: 'fake', version: '1', capabilities: [], model: w.model } as unknown as Evaluator, effort: null, weaker: () => w.weak === true });
  const input: LooksInput = {
    together: how.together ?? true,
    workOrder,
    weakerThanTheWork: (answered) => how.weaker?.includes(answered ?? '') === true,
    checked: workOrder.criteria.map((c) => (c.check.kind === 'human' ? open(c.id) : c.id === failed ? fails(c.id) : passes(c.id))),
    hides: false,
    before: before ? { criteria: before } : null,
    first: looker(ways[0] as Way),
    second: async () => ways.slice(1).map(looker),
    standing: async (who, answered) => (answered.length === 0 ? (wayOf(who).standing ?? CLEAN) : (wayOf(who).again ?? CLEAN)),
    ask: async (look, who, list) => {
      asked.push(`${look}:${who.adapter.model}`);
      criteria.push(list);
      const number = asked.length;
      await how.under?.(`${look}:${who.adapter.model}`);
      const next = said.get(who.adapter.model ?? '')?.shift();
      assert.ok(next, `${who.adapter.model} was asked once too often`);
      const usage = [{ callId: 'c', phase: 'evaluation', source: 's', inputTokens: 1, outputTokens: 1, totalTokens: 2, models: [{ model: wayOf(who).answers ?? who.adapter.model, outputTokens: 1 }] }];
      const verdict = typeof next === 'string' ? next : 'pass';
      const response =
        typeof next === 'object' && 'response' in next
          ? { usage: [], ...next.response }
          : { kind: 'verdicts', usage, verdicts: list.map((c) => ({ criterionId: c.criterionId, verdict, runs: ['r'], note: `${verdict} by ${who.adapter.model}` })), ...(typeof next === 'object' ? { findings: [{ criterionId: list[0]?.criterionId, path: next.beside, what: 'broken' }] } : {}) };
      return { callId: `${number}`, number, startedAt: T, looksRun: 'lks', response } as unknown as RoleCallRow;
    },
    reviews: (_call, response, who) => {
      const run: CallRun = { runId: 'r', outcome: 'completed', result: { runId: 'r', exitCode: 0, signal: null, timedOut: false, durationMs: 1, outputBytes: 0, outputDigest: 'd', outputTail: '' } };
      return judgedReviews((response as Extract<JudgeResponse, { kind: 'verdicts' }>).verdicts, [run], { actor: `evaluator:fake:${who.adapter.model}`, version: 'v', now: T }, { findings: response.findings ?? [], candidate: ['a.txt', 'b.txt'] }).reviews;
    },
    refused: () => ({ callId: 'refused', number: 99, response: { kind: 'unavailable', reason: 'quota', detail: 'limit', passes: { until: null }, usage: [] } }) as unknown as RoleCallRow,
  };
  return { looks: await lookTwice(input), asked, criteria };
}

const looked = (l: Looks): Extract<Looks, { kind: 'looked' }> => {
  assert.equal(l.kind, 'looked');
  return l as Extract<Looks, { kind: 'looked' }>;
};
const results = (l: Looks): Record<string, string> => Object.fromEntries(looked(l).criteria.map((c) => [c.criterionId, c.result]));
const WORK = agreed([byProgram, judged('J')]);
const LIMIT = { response: { kind: 'unavailable', reason: 'quota', detail: 'limit', passes: { until: null } } };
const until = (time: string | null, usage: unknown[] = []): Said => ({ response: { ...LIMIT.response, passes: { until: time }, usage } });
const NOT_OFFERED = { response: { kind: 'error', message: 'no such model', retryable: false, notOffered: true } };
const FAILED = { response: { kind: 'error', message: 'broke off', retryable: true } };

test('a result is looked at twice, also where the first look or a check found a fault: what both see goes back at once', async () => {
  const good = await play(WORK, [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['pass'] }]);
  assert.deepEqual(good.asked, ['1:mid', '2:big']);
  assert.deepEqual(results(good.looks), { A: 'pass', J: 'pass' });
  assert.deepEqual(good.criteria[1], good.criteria[0], 'the second is asked what the first was');
  assert.equal(looked(good.looks).conclusion.verdict, 'allow');
  assert.deepEqual(looked(good.looks).looks.map((l) => [l.look, l.evaluator, l.model, l.why]), [[1, 'evaluator:fake:mid', 'mid', null], [2, 'evaluator:fake:big', 'big', null]]);

  const caught = await play(WORK, [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['fail'] }]);
  assert.deepEqual(results(caught.looks), { A: 'pass', J: 'fail' });
  assert.equal(looked(caught.looks).criteria[1]?.reviewer, 'evaluator:fake:big');
  assert.equal(looked(caught.looks).conclusion.verdict, 'deny');

  // The first found one: the second is asked all the same, and not told of it. Where both fail one point, both are heard.
  const observed = (l: Looks, id: string): string | undefined => looked(l).criteria.find((c) => c.criterionId === id)?.evidence?.observed;
  const both = await play(WORK, [{ model: 'mid', says: ['fail'] }, { model: 'big', says: ['fail'] }]);
  assert.deepEqual(both.asked, ['1:mid', '2:big']);
  assert.deepEqual(both.criteria[1], both.criteria[0]);
  assert.deepEqual(results(both.looks), { A: 'pass', J: 'fail' });
  assert.equal(observed(both.looks, 'J'), 'fail by mid A second look, which did not know of the first, says: fail by big');
  assert.equal(looked(both.looks).criteria[1]?.reviewer, 'evaluator:fake:mid');
  assert.equal(looked(both.looks).conclusion.verdict, 'deny');
  const alone = await play(WORK, [{ model: 'mid', says: ['fail'] }, { model: 'big', says: ['pass'] }]);
  assert.deepEqual([results(alone.looks), observed(alone.looks, 'J')], [{ A: 'pass', J: 'fail' }, 'fail by mid']);
  const TWO = agreed([byProgram, judged('J'), judged('K')]);
  const apart = await play(TWO, [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['pass'] }].map((w, i) => ({ ...w, says: [{ beside: i === 0 ? 'a.txt' : 'b.txt' }] })));
  assert.match(observed(apart.looks, 'J') ?? '', /a\.txt: broken A second look, .* says: .*b\.txt: broken$/);
  assert.equal(looked(apart.looks).criteria[1]?.evidence?.args.beside, 'a.txt, b.txt');

  // A check failed: the evaluators look all the same, and a point they cannot judge now asks nobody.
  const checked = await play(WORK, [{ model: 'mid', says: ['cannot_judge'] }, { model: 'big', says: ['cannot_judge'] }], null, 'A');
  assert.deepEqual(checked.asked, ['1:mid', '2:big']);
  assert.deepEqual(results(checked.looks), { A: 'fail', J: 'pending' });
  assert.deepEqual([looked(checked.looks).asks, looked(checked.looks).conclusion], [false, { verdict: 'deny', reason: 'A check failed A. No evaluator found another fault.' }]);
  const more = await play(WORK, [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['fail'] }], null, 'A');
  assert.deepEqual(results(more.looks), { A: 'fail', J: 'fail' });
  assert.deepEqual(looked(more.looks).conclusion.reason, 'A check failed A. An evaluator failed J: fail by big');
  // The first only read it and the second ran it: the point stands on what was run.
  const point = (how: string, look: string): CriterionReview => ({ criterionId: 'J', result: 'pass', testedVersion: 'v', reviewer: look, evidence: { tool: 'evaluator', args: { verdict: 'pass', how }, passed: true, observed: look, testedDigest: null, checkedAt: T } });
  const stands = (first: string, second: string): string | undefined => afterBothLooks([passes('A'), open('J')], [point(first, 'first')], [point(second, 'second')], WORK, null)[1]?.reviewer;
  assert.deepEqual([stands('read', 'ran'), stands('ran', 'read'), stands('read', 'read'), stands('ran', 'ran')], ['second', 'first', 'first', 'first']);

  // What programs check is all there is: the second look is told what the program said, and what it adds stands beside it.
  const only = await play(agreed([byProgram]), [{ model: 'mid', says: [] }, { model: 'big', says: ['fail'] }], null, 'A');
  assert.match(only.criteria[0]?.[0]?.procedure ?? '', /reported: a\.txt does not contain "ok"/);
  assert.equal(observed(only.looks, 'A'), 'a.txt does not contain "ok" An evaluator that looked at it says: fail by big');
  assert.equal(looked(only.looks).criteria[0]?.reviewer, 'vigivela:reviewer');
});

test('two failures of one point in a row are a standstill only where the fault is the same', async () => {
  const limits = { reviewRounds: 9 } as Parameters<typeof reviewStop>[1];
  const review = (criteria: CriterionReview[]) => ({ reviewId: 'rev', revision: 1, attempt: 1, candidate: 1, artifacts: [], criteria, passed: 0, total: 2, createdAt: T });
  const round = async (first: Said, second: Said): Promise<CriterionReview[]> => looked((await play(WORK, [{ model: 'mid', says: [first] }, { model: 'big', says: [second] }])).looks).criteria;
  const inBoth = await round({ beside: 'a.txt' }, { beside: 'b.txt' });
  assert.equal(reviewStop([review(inBoth), review(inBoth)], limits)?.kind, 'no_progress');
  assert.equal(reviewStop([review(inBoth), review(await round({ beside: 'b.txt' }, 'pass'))], limits), null, 'one of the two was put right');
  // Both failed it, and the second does so again after the correction: that is the first time the two disagree, so it goes back.
  const after = await play(WORK, [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['fail'] }], await round('fail', 'fail'));
  assert.equal(results(after.looks).J, 'fail');
});

test('what only the second look fails again after the correction stays open; a new fault, or one beside another, goes back', async () => {
  const ways = (second: Said, first: Said = 'pass'): Way[] => [{ model: 'mid', says: [first] }, { model: 'big', says: [second] }];
  const once = looked((await play(WORK, ways('fail'))).looks).criteria;
  const again = await play(WORK, ways('fail'), once);
  assert.deepEqual(results(again.looks), { A: 'pass', J: 'pending' });
  assert.equal(looked(again.looks).criteria[1]?.evidence?.observed, 'fail by big', 'what it saw stays with the point');
  assert.match(looked(again.looks).conclusion.reason, /Not confirmed: J\./);

  // The first cannot judge it: then nothing speaks for the work, and it is a known fault.
  assert.deepEqual(results((await play(WORK, ways('fail', 'cannot_judge'), once)).looks), { A: 'pass', J: 'fail' });
  // Beside the criterion this time, and then in another file: each a fault of its own.
  const beside = looked((await play(WORK, ways({ beside: 'a.txt' }), once)).looks).criteria;
  assert.equal(beside[1]?.result, 'fail');
  assert.equal(results((await play(WORK, ways({ beside: 'b.txt' }), beside)).looks).J, 'fail');
  assert.equal(results((await play(WORK, ways({ beside: 'a.txt' }), beside)).looks).J, 'pending');

  // Such a pair of reviews is no standstill: the first look failed the criterion, and then the second did.
  const review = (criteria: CriterionReview[]) => ({ reviewId: 'rev', revision: 1, attempt: 1, candidate: 1, artifacts: [], criteria, passed: 0, total: 2, createdAt: T });
  const firstFailed = looked((await play(WORK, ways('pass', 'fail'))).looks).criteria;
  const limits = { reviewRounds: 9 } as Parameters<typeof reviewStop>[1];
  assert.equal(reviewStop([review(firstFailed), review(once)], limits), null);
  assert.equal(reviewStop([review(once), review(once)], limits)?.kind, 'no_progress');
});

const NAMED = [{ id: 'J', expected: 'It reads\n well.' }];

test('a point neither could judge stays open, one the second could is settled, and what programs check is looked at too', async () => {
  const ways = (first: Said, second: Said): Way[] => [{ model: 'mid', says: [first] }, { model: 'big', says: [second] }];
  assert.equal(results((await play(WORK, ways('cannot_judge', 'cannot_judge'))).looks).J, 'pending');
  assert.equal(results((await play(WORK, ways('cannot_judge', 'pass'))).looks).J, 'pass');

  // A point that one look settled and the other could not is told as one: two looks were made, and one of them says nothing of it.
  for (const [first, second, which] of [['cannot_judge', 'pass', 'first'], ['pass', 'cannot_judge', 'second']] as const) {
    const one = looked((await play(WORK, ways(first, second))).looks);
    assert.deepEqual(one.looks.map((l) => l.unsettled), which === 'first' ? [['J'], undefined] : [undefined, ['J']]);
    assert.equal(one.conclusion.reason, `No fault was found at either look. The ${which} look could not settle J.`);
    assert.equal(acceptedWords(one, NAMED).passed, `The result passed every criterion (the ${which} look could not settle "It reads well")`);
  }
  assert.equal(looked((await play(WORK, ways('pass', 'pass'))).looks).conclusion.reason, 'No fault was found at either look.');
  const neither = looked((await play(WORK, ways('cannot_judge', 'cannot_judge'))).looks);
  assert.equal(neither.conclusion.reason, 'No fault was found at either look. Not confirmed: J.', 'said once, as what nobody confirmed');
  assert.equal(acceptedWords(neither, NAMED).passed, 'The result passed everything that could be checked (not confirmed: "It reads well")', 'in words: a letter says nothing to the owner');
  assert.match(acceptedWords(neither, []).passed, /\(not confirmed: J\)$/);
  assert.match(acceptedTogether([{ review: neither, criteria: NAMED }], ['It is quick.']).passed, /\(not confirmed: "It reads well", "It is quick" after the later orders\)$/);

  const tools = await play(agreed([byProgram]), [{ model: 'mid', says: [] }, { model: 'big', says: ['cannot_judge'] }]);
  assert.deepEqual(tools.asked, ['2:big'], 'the first has no question');
  assert.match(tools.criteria[0]?.[0]?.procedure ?? '', /a\.txt contains "ok"/);
  assert.deepEqual(results(tools.looks), { A: 'pass' }, 'the program passed it, and that stays');
  assert.equal(results((await play(agreed([byProgram]), [{ model: 'mid', says: [] }, { model: 'big', says: ['fail'] }])).looks).A, 'fail');

  // Only a person can confirm it: an evaluator can find a fault there, and no more.
  const device = agreed([{ id: 'D', expected: 'It prints', check: { kind: 'human', instructions: 'Print it.', procedure: 'Print it.', needsPerson: { by: 'evaluator', reason: 'a printer' } } }]);
  assert.equal(results((await play(device, [{ model: 'mid', says: [] }, { model: 'big', says: ['pass'] }])).looks).D, 'pending');
  assert.equal(results((await play(device, [{ model: 'mid', says: [] }, { model: 'big', says: ['fail'] }])).looks).D, 'fail');
});

test('a model that is not to be had, a weaker one or one with a bad trial gives way to the next; a failed look is made once more; a limit waits', async () => {
  const second = async (...ways: Way[]): Promise<{ looks: Looks; asked: string[] }> => play(WORK, [{ model: 'mid', says: ['pass'] }, ...ways]);
  const next: Way = { model: 'more', says: ['pass'] };
  for (const big of [{ says: [NOT_OFFERED] }, { says: ['pass'], weak: true }, { says: ['pass'], again: MISSED }, { says: ['pass'], again: OTHER }] as Partial<Way>[]) {
    assert.deepEqual((await second({ model: 'big', says: [], ...big }, next)).asked, ['1:mid', '2:big', '2:more']);
  }
  assert.deepEqual((await second({ model: 'big', says: [], standing: MISSED }, next)).asked, ['1:mid', '2:more']);

  assert.deepEqual((await second({ model: 'big', says: [FAILED, 'pass'] })).asked, ['1:mid', '2:big', '2:big']);
  const one = await second({ model: 'big', says: [FAILED, FAILED] }, { model: 'more', says: [] });
  assert.deepEqual([looked(one.looks).asks, looked(one.looks).conclusion.verdict], [false, 'allow']);
  assert.match(looked(one.looks).conclusion.reason, /by one evaluator only\. .*broke off/);
  assert.match(looked(one.looks).looks[1]?.why ?? '', /broke off/);

  assert.equal((await second({ model: 'big', says: [LIMIT] })).looks.kind, 'waits');
  const stopped = await second({ model: 'big', says: [], standing: { kind: 'limit', runId: 'cnr_l', startedAt: T, response: { kind: 'unavailable', reason: 'quota', detail: 'limit', usage: [] } } });
  assert.equal(stopped.looks.kind === 'waits' && stopped.looks.on.callId, 'refused');

  // A person decides where one of the two let a known fault through in its trial, where the model that looked was not the one tried, or where neither answers.
  const persons: Way[][] = [
    [{ model: 'mid', says: [], standing: MISSED }, { model: 'big', says: ['pass'] }],
    [{ model: 'mid', says: ['pass'] }, { model: 'big', says: [], standing: MISSED }],
    [{ model: 'mid', says: ['pass'], again: OTHER }, { model: 'big', says: ['pass'] }],
    [{ model: 'mid', says: [FAILED, FAILED] }, { model: 'big', says: [FAILED, FAILED] }],
  ];
  for (const ways of persons) {
    const { looks } = await play(WORK, ways);
    assert.deepEqual([looked(looks).asks, looked(looks).conclusion.verdict], [true, 'escalate']);
  }
});

test('both looks are under way at the same time, or one after the other where something speaks against it; one that raises is heard of once both have ended', async () => {
  const good: Way[] = [{ model: 'mid', says: ['pass'] }, { model: 'big', says: ['pass'] }];
  // Each waits for the other to have begun: only two at once can end.
  const meeting = (): How => {
    const here = new Map<string, () => void>();
    const other = new Map(['1:mid', '2:big'].map((call) => [call, new Promise<void>((go) => here.set(call, go))]));
    return { under: (call) => (here.get(call)?.(), other.get(call === '1:mid' ? '2:big' : '1:mid')) };
  };
  assert.deepEqual(results((await play(WORK, good, null, null, meeting())).looks), { A: 'pass', J: 'pass' });

  const steps: string[] = [];
  const noting: How = { together: false, under: async (call) => { steps.push(`${call} began`); await Promise.resolve(); steps.push(`${call} ended`); } };
  await play(WORK, good, null, null, noting);
  assert.deepEqual(steps, ['1:mid began', '1:mid ended', '2:big began', '2:big ended']);

  let ended = false;
  const raising: How = { under: async (call) => { if (call === '1:mid') throw new Error('The service is stopping.'); await new Promise((go) => setTimeout(go, 20)); ended = true; } };
  await assert.rejects(play(WORK, good, null, null, raising), /The service is stopping/);
  assert.equal(ended, true, 'the other look had ended');

  const free = { tokensLimited: false, opensPage: false, oneCall: false };
  assert.equal(togetherOf(free, 'linux') && togetherOf(free, 'darwin'), true);
  assert.equal(togetherOf({ ...free, tokensLimited: true }, 'linux'), false, 'both would see the same rest');
  assert.equal(togetherOf({ ...free, oneCall: true }, 'linux'), false, 'the login serves one call at a time');
  assert.deepEqual([togetherOf({ ...free, opensPage: true }, 'linux'), togetherOf({ ...free, opensPage: true }, 'darwin')], [true, false], 'on a Mac the pages would share the ports');
});

test('a limit that meets either of two looks at once makes the order wait, and they count as one try; a login refused or held is seen whichever look met it', async () => {
  const waits = (l: Looks): Extract<Looks, { kind: 'waits' }> => { assert.equal(l.kind, 'waits'); return l as Extract<Looks, { kind: 'waits' }>; };
  const passes = (l: Looks): unknown => { const { response } = waits(l).on; return response?.kind === 'unavailable' ? response.passes : null; };
  const wrote = (outputTokens: number): unknown[] => [{ callId: `u${outputTokens}`, phase: 'evaluation', source: 's', inputTokens: 1, outputTokens }];
  const both = (first: Said, second: Said, together = true): Promise<{ looks: Looks; asked: string[] }> => play(WORK, [{ model: 'mid', says: [first] }, { model: 'big', says: [second] }], null, null, { together });
  const early = '2026-12-23T01:00:00.000Z';
  const later = '2026-12-23T05:00:00.000Z';

  for (const [first, second, on, time, cutOffs] of [
    [until(early), 'pass', '1', early, 0],
    ['pass', until(early, wrote(5)), '2', early, 1],
    [until(early), until(later, wrote(5)), '1', later, 1],
    [until(later), until(early), '1', later, 0],
    [until(null), until(early), '1', early, 0],
    [until(null), until(null), '1', null, 0],
  ] as [Said, Said, string, string | null, number][]) {
    const { looks } = await both(first, second);
    assert.deepEqual([waits(looks).calls.length, waits(looks).on.callId, passes(looks)], [2, on, { until: time }], 'both calls are on record, and one of them names the wait');
    // The review is made anew after the wait, and met again: two tries in a row, not four.
    const again = waits(looks).calls.map((c) => ({ ...c, callId: `b${c.callId}`, looksRun: 'lks2', number: c.number + 2 }));
    const row = limitRow(callsAsMade([], [...waits(looks).calls, ...again]), []);
    assert.deepEqual([row?.refusals, row?.first, row?.cutOffs], [2, on, 2 * cutOffs]);
  }
  assert.deepEqual((await both(until(null), 'pass', false)).asked, ['1:mid'], 'one after the other, the first spares the second');

  // A model of its own limit is one that is not to be had: another way was taken, so the order waits for nothing of it and it is no try.
  const its: Said = { response: { ...LIMIT.response, passes: { until: later }, notOffered: true } };
  const ways = (first: Said): Way[] => [{ model: 'mid', says: [first] }, { model: 'big', says: [its] }, { model: 'more', says: ['pass'] }];
  assert.deepEqual(passes((await play(WORK, ways(until(early)))).looks), { until: early }, 'the end of the limit that the order waits for');
  for (const how of [{ together: true }, { together: false }]) {
    const done = looked((await play(WORK, ways('pass'), null, null, how)).looks);
    assert.deepEqual([done.calls.length, limitRow(callsAsMade([], done.calls), [])], [3, null]);
    const next = { ...(done.calls[0] as RoleCallRow), callId: 'n', number: 9, looksRun: 'lks3', response: { ...LIMIT.response, passes: { until: early }, usage: [] } } as unknown as RoleCallRow;
    assert.equal(limitRow(callsAsMade([], [...done.calls, next]), [])?.refusals, 1);
    // Where no way was left, the review went on without the look: neither a refusal nor the end of one.
    const lost = done.calls.filter((c) => c.callId === '2');
    assert.equal(limitRow(callsAsMade([], [{ ...next, callId: 'b', number: 0, looksRun: 'lks0' }, ...lost, next]), [])?.refusals, 2);
  }

  // A look that was refused for its login is asked again, which renews it first, whatever the other does.
  const LOGIN = { response: { kind: 'unavailable', reason: 'login', detail: 'signed out' } };
  for (const ways of [[{ model: 'mid', says: [LOGIN, 'pass'] }, { model: 'big', says: ['pass'] }], [{ model: 'mid', says: ['pass'] }, { model: 'big', says: [LOGIN, 'pass'] }]] as Way[][]) {
    assert.deepEqual(results((await play(WORK, ways)).looks), { A: 'pass', J: 'pass' });
  }
  const HELD = { response: { kind: 'unavailable', reason: 'login', detail: 'held', hold: true } };
  for (const [ways, held] of [[[{ model: 'mid', says: [HELD, HELD] }, { model: 'big', says: [FAILED, FAILED] }], '1'], [[{ model: 'mid', says: [FAILED, FAILED] }, { model: 'big', says: [HELD, HELD] }], '2']] as [Way[], string][]) {
    const l = looked((await play(WORK, ways)).looks);
    assert.deepEqual([l.asks, heldAmong(l.calls)?.callId], [true, held]);
  }
});

test('what stops an order stops every call it has under way, and a call that ends takes only itself away', () => {
  const calls = new Calls();
  const [first, second, other] = [calls.begin('ord_1'), calls.begin('ord_1'), calls.begin('ord_2')];
  calls.end('ord_1', first);
  assert.deepEqual([calls.underWay('ord_1', first), calls.underWay('ord_1', second)], [false, true]);
  const third = calls.begin('ord_1');
  calls.stop('ord_1');
  assert.deepEqual([first, second, third, other].map((c) => c.signal.aborted), [false, true, true, false]);
  calls.stopAll();
  assert.equal(other.signal.aborted, true);
  calls.end('ord_2', other);
  assert.equal(calls.only('ord_2'), undefined);
});

test('the commands of the two looks run one after another, and what a call has left holds for its wait and its command together', async () => {
  const line = new OneAtATime();
  const turn: Turn = (work, givenUp) => line.within('ord_1', work, givenUp);
  const live = new AbortController().signal;
  const steps: string[] = [];
  let release = (): void => {};
  const first = inTurn(turn, { timeoutMs: 50_000, leftMs: 90_000, ended: live }, async (ms) => { steps.push('first began'); await new Promise<void>((go) => (release = go)); steps.push('first ended'); return ms; });
  await Promise.resolve();
  const never = async (): Promise<never> => { throw new Error('it ran'); };
  const second = inTurn(turn, { timeoutMs: 50_000, leftMs: 40_000, ended: live }, async (ms) => { steps.push('second began'); return ms; });
  const late = inTurn(turn, { timeoutMs: 50_000, leftMs: 5, ended: live }, never);
  const stopped = new AbortController();
  const gone = inTurn(turn, { timeoutMs: 50_000, leftMs: 40_000, ended: stopped.signal }, never);
  stopped.abort();
  await assert.rejects(gone, { message: CALL_ENDED_RUN });
  await assert.rejects(late, { message: CALL_WITHOUT_TIME });
  release();
  assert.equal(await first, 50_000, "the owner's limit of the command, where the call has more left");
  const given = await second;
  assert.ok(given > 30_000 && given <= 40_000, `never more than the call had left: ${given}`);
  assert.deepEqual(steps, ['first began', 'first ended', 'second began']);
  await assert.rejects(inTurn(turn, { timeoutMs: 1, ended: live }, async () => { throw new Error('as it is'); }), /as it is/);
});

test('a look by a model weaker than the work accepts nothing by itself, and what it fails still counts', async () => {
  const work = agreed([byProgram, judged('J')]);
  const ways = (first: Said, second: Said): Way[] => [{ model: 'mid', says: [first] }, { model: 'big', says: [second] }];
  const both = await play(work, ways('pass', 'pass'), null, null, { weaker: ['mid', 'big'] });
  assert.equal(looked(both.looks).asks, true);
  assert.match(looked(both.looks).conclusion.reason, /^Only a model weaker than the one that did the work looked at the result, so a person decides\./);
  // One of them as strong as the work: the two accept, as before.
  const one = await play(work, ways('pass', 'pass'), null, null, { weaker: ['mid'] });
  assert.deepEqual([looked(one.looks).asks, looked(one.looks).conclusion.verdict], [false, 'allow']);
  // What only the weaker one passed, the other leaving it open, is not confirmed.
  const unsettled = await play(work, ways('pass', 'cannot_judge'), null, null, { weaker: ['mid'] });
  const point = looked(unsettled.looks).criteria.find((c) => c.criterionId === 'J');
  assert.deepEqual([point?.result, point?.reviewer, point?.testedVersion], ['pending', 'person', null]);
  const strong = await play(work, ways('pass', 'cannot_judge'));
  assert.equal(looked(strong.looks).criteria.find((c) => c.criterionId === 'J')?.result, 'pass');
  // A failure by the weaker one sends the work back.
  const failed = await play(work, ways('fail', 'fail'), null, null, { weaker: ['mid', 'big'] });
  assert.deepEqual([looked(failed.looks).asks, looked(failed.looks).conclusion.verdict], [false, 'deny']);
});
