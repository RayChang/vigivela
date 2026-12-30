// The rules of the ladder and the block records, without a service: what the
// rules answer for given records, and what a block keeps of what happened.
import { afterEach, beforeEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BlockKind, CriterionReview, PendingDecision, Review } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { addBlockStep, endBlocks, facts, isWorkLoop, openBlock, supersedeWorkLoop, type BlockInput } from '../../src/engine/blocks.ts';
import { acceptMode, acceptStanding, briefFor, DEFAULT_LIMITS, gateMode, isBlockKind, mayResume, NO_RULES, personsBecause, resolverCaps, resumePlan, reviewStop, withoutPlace, type CanaryFacts } from '../../src/engine/ladder.ts';
import { takesLonger } from '../../src/executor/adapter.ts';
import { howFarWords } from '../../src/core/words.ts';
import { attemptsOf } from '../../src/engine/policy.ts';
import { whoWorksLarge, type LargeFacts } from '../../src/engine/worked.ts';
import { hasHigherStep, howFar, lighterEffort, nextStep, WORK_EFFORTS, type Stepped, type WorkEffort, type WorkStep } from '../../src/engine/steps.ts';
import { BY_ITSELF_POLICY, parsePolicy, parsePolicyValue } from '../../src/project/policy-file.ts';
import { blockRecord, getBlock, listBlocks, listOpenBlocks, listPendingResumes, setBlockResume } from '../../src/store/blocks.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { insertOrder } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';

const T = (seconds: number): string => new Date(Date.UTC(2026, 11, 12, 0, 0, seconds)).toISOString();
const ORDER = 'ord_test' as OrderId;
const PROJECT = 'prj_test' as ProjectId;

// --- Rules ----------------------------------------------------------------------

// What the canaries say when the newest run, made since the policy was accepted, is clean.
const CLEAN: CanaryFacts = {
  acceptedAt: T(0),
  checkSetDigest: 'sha256:checks',
  evaluator: 'evaluator:scripted:default',
  holds: [],
  newestRun: { runId: 'cnr_1', startedAt: T(1), outcome: 'clean', checkSetDigest: 'sha256:checks', evaluator: 'evaluator:scripted:default' },
  trial: null,
};

test('the accept gate is in the mode of the policy only with rules, a wall and acceptance.evaluatorMayJudge; otherwise a person\'s', () => {
  const rulesWith = (acceptance: Record<string, boolean>, mode: 'person' | 'shadow' | 'auto') => ({
    ...parsePolicyValue({ schemaVersion: 1, acceptance, gates: { accept: mode }, ceilings: { orderTokens: 1, dailyTokens: 1, ordersPerDay: 1 } }),
    digest: 'sha256:test',
  });
  assert.equal(acceptMode(rulesWith({ evaluatorMayJudge: true }, 'auto'), true, CLEAN), 'auto');
  assert.equal(acceptMode(rulesWith({ evaluatorMayJudge: true }, 'shadow'), true, CLEAN), 'shadow');
  assert.equal(acceptMode(rulesWith({ evaluatorMayJudge: true }, 'person'), true, CLEAN), 'person');
  assert.equal(acceptMode(rulesWith({ evaluatorMayJudge: true }, 'auto'), false, CLEAN), 'person', 'no wall: a person decides');
  assert.equal(acceptMode(null, true, CLEAN), 'person', 'no rules: a person decides');
  // Rules stored before the policy had `acceptance` and a mode set by hand: the evaluator is not let in.
  const stored = { ...rulesWith({ evaluatorMayJudge: true }, 'auto'), acceptance: { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null } };
  assert.equal(acceptMode(stored, true, CLEAN), 'person');
});

test('the accept gate acts in auto only after a clean run since the policy was accepted, with the same checks and evaluator; a hold makes it a person\'s until a policy is accepted again (J12)', () => {
  const rules = {
    ...parsePolicyValue({ schemaVersion: 1, acceptance: { evaluatorMayJudge: true }, gates: { accept: 'auto' }, ceilings: { orderTokens: 1, dailyTokens: 1, ordersPerDay: 1 } }),
    digest: 'sha256:test',
  };
  const run = (over: Partial<NonNullable<CanaryFacts['newestRun']>>): CanaryFacts => ({ ...CLEAN, newestRun: { ...(CLEAN.newestRun as NonNullable<CanaryFacts['newestRun']>), ...over } });
  assert.equal(acceptStanding(rules, true, CLEAN).mode, 'auto');
  assert.equal(acceptStanding(rules, true, { ...CLEAN, newestRun: null }).mode, 'shadow', 'no run');
  assert.equal(acceptStanding(rules, true, run({ startedAt: T(0) })).mode, 'shadow', 'a run made before the policy was accepted');
  assert.equal(acceptStanding(rules, true, run({ outcome: 'inconclusive' })).mode, 'shadow');
  assert.equal(acceptStanding(rules, true, run({ outcome: 'interrupted' })).mode, 'shadow');
  assert.equal(acceptStanding(rules, true, run({ outcome: null })).mode, 'shadow', 'a run that has not ended');
  assert.equal(acceptStanding(rules, true, run({ checkSetDigest: 'sha256:other' })).mode, 'shadow', 'other checks');
  assert.equal(acceptStanding(rules, true, run({ evaluator: 'evaluator:other:default' })).mode, 'shadow', 'another evaluator');
  assert.equal(acceptStanding(rules, true, { ...CLEAN, evaluator: null }).mode, 'shadow', 'the executor no longer plays the evaluator');
  // Where orders deliver by themselves, the trial with the cases that ship decides, and no run of the project's own is asked for.
  const alone = { ...rules, deliversByItself: true };
  const tried = (outcome: 'clean' | 'miss' | 'inconclusive'): CanaryFacts => ({ ...CLEAN, newestRun: null, trial: { runId: 'cnr_t', startedAt: T(0), outcome } });
  assert.deepEqual([tried('clean'), tried('miss'), tried('inconclusive'), CLEAN].map((facts) => acceptStanding(alone, true, facts).mode), ['auto', 'shadow', 'shadow', 'shadow']);
  assert.equal(acceptStanding(alone, false, tried('clean')).mode, 'person', 'no wall');
  const held = { ...CLEAN, holds: [{ reason: 'A run accepted case cas_1.', heldAt: T(2) }] };
  assert.equal(acceptStanding(rules, true, held).mode, 'person');
  assert.match(acceptStanding(rules, true, held).reason, /held at person: A run accepted case cas_1\. Accepting a policy again lifts the hold/);
  assert.equal(acceptStanding(rules, true, { ...held, acceptedAt: T(3) }).mode, 'shadow', 'a hold older than the policy is lifted, and the clean run before it no longer counts');
  const shadow = { ...rules, gates: { ...rules.gates, accept: 'shadow' as const } };
  assert.equal(acceptStanding(shadow, true, held).mode, 'person', 'a hold binds whatever the policy says');
  assert.equal(acceptStanding(shadow, true, CLEAN).mode, 'shadow');
});

test('a gate is the system\'s only with rules in force and a wall in force', () => {
  const rules = {
    ...parsePolicyValue({ schemaVersion: 1, gates: { resume: 'auto', start: 'shadow' }, ceilings: { orderTokens: 1, dailyTokens: 1, ordersPerDay: 1 } }),
    digest: 'sha256:test',
  };
  assert.equal(gateMode(rules, 'resume', true), 'auto');
  assert.equal(gateMode(rules, 'start', true), 'shadow');
  assert.equal(gateMode(rules, 'change', true), 'person');
  assert.equal(gateMode(rules, 'resume', false), 'person', 'no wall: a person decides');
  assert.equal(gateMode(null, 'resume', true), 'person', 'no rules: a person decides');
  assert.equal(NO_RULES('prj_any'), null);
});

test('rules that deliver by themselves let nothing start, change or pass by itself where an order has no place of its own', () => {
  const rules = { ...BY_ITSELF_POLICY.rules, digest: BY_ITSELF_POLICY.digest };
  const { gates, deliversByItself } = withoutPlace(rules);
  assert.deepEqual([deliversByItself, gates.start, gates.change, gates.accept], [false, 'shadow', 'shadow', 'shadow']);
  // Rules of the owner's that do not deliver by themselves are theirs, whatever a gate of them says.
  const own = { ...rules, deliversByItself: false };
  assert.equal(withoutPlace(own), own);
});

const review = (revision: number, results: Record<string, CriterionReview['result']>): Review => ({
  reviewId: 'rev',
  revision,
  attempt: 1,
  candidate: 1,
  artifacts: [],
  criteria: Object.entries(results).map(([criterionId, result]) => ({ criterionId, result, testedVersion: null, evidence: null, reviewer: 'reviewer:vigivela' }) as CriterionReview),
  passed: 0,
  total: Object.keys(results).length,
  createdAt: T(0),
});

test('a failed review stops the work loop at the cap on reviews, and earlier when nothing newly passes', () => {
  const limits = { ...DEFAULT_LIMITS, reviewRounds: 3 };
  const ab = review(1, { A: 'fail', B: 'fail' });
  const b = review(1, { A: 'pass', B: 'fail' });
  assert.equal(reviewStop([], limits), null);
  assert.equal(reviewStop([ab], limits), null);
  assert.equal(reviewStop([ab, b], limits), null, 'A newly passes: progress');
  assert.deepEqual(reviewStop([ab, b, review(1, { A: 'fail', B: 'pass' })], limits), { kind: 'rounds', detail: 'The order was reviewed 3 time(s); the cap is 3.' });
  // The same failures twice in a row, whatever their order in the review.
  assert.deepEqual(reviewStop([ab, review(1, { B: 'fail', A: 'fail' })], limits), {
    kind: 'no_progress',
    detail: 'Two reviews in a row failed the same criteria (A, B): the last attempt made no progress.',
  });
  // No progress is said before the cap is: it names the cause more exactly.
  assert.equal(reviewStop([ab, b, b], limits)?.kind, 'no_progress');
  // A changed agreement is a new start for "the same failures", not for the count.
  assert.equal(reviewStop([ab, review(2, { A: 'fail', B: 'fail' })], limits), null);
  assert.equal(reviewStop([ab, b, review(2, { A: 'pass', B: 'fail' })], limits)?.kind, 'rounds');
  // Only failures count: an unverified criterion is not "the same failure".
  assert.equal(reviewStop([review(1, { A: 'unverified' }), review(1, { A: 'unverified' })], limits), null);
  // A fault found beside a criterion is a new one after the criterion's own failure, and the same one again only in the same files.
  const beside = (path: string): Review => {
    const r = review(1, { B: 'fail' });
    return { ...r, criteria: r.criteria.map((c) => ({ ...c, evidence: { tool: 'evaluator', args: { verdict: 'pass', beside: path }, passed: false, observed: '', testedDigest: null, checkedAt: '' } })) };
  };
  assert.equal(reviewStop([b, beside('a.ts')], limits), null);
  assert.equal(reviewStop([beside('a.ts'), beside('b.ts')], limits), null);
  assert.equal(reviewStop([beside('a.ts'), beside('a.ts')], limits)?.kind, 'no_progress');
  // The count is never reset: past the cap every further failed review stops the loop.
  assert.equal(reviewStop([ab, b, ab, b], limits)?.kind, 'rounds');
});

test('work that comes back is asked one level higher, and nothing else moves the step', () => {
  const asked = (...efforts: (WorkEffort | null)[]): { effort: WorkEffort | null }[] => efforts.map((effort) => ({ effort }));
  const next = (attempts: (WorkEffort | null)[], cameBack: boolean, levels: readonly WorkEffort[] = WORK_EFFORTS): string | null => nextStep(asked(...attempts), cameBack, levels)?.effort ?? null;
  assert.deepEqual(nextStep([], false, WORK_EFFORTS), { whose: 'usual', effort: 'medium' });
  assert.deepEqual([next(['medium'], true), next(['medium', 'high'], true), next(['xhigh'], true), next(['max'], true)], ['high', 'xhigh', 'max', 'max']);
  // Every other reason for another attempt: the step of the last one again, so it never goes down either.
  assert.deepEqual([next(['medium'], false), next(['medium', 'xhigh'], false)], ['medium', 'xhigh']);
  // An attempt with no effort on record says nothing of the step.
  assert.deepEqual([next([null], true), next(['high', null], false), next(['high', null], true)], ['high', 'high', 'xhigh']);
  // An attempt from before there were steps counts as medium.
  assert.deepEqual([next([null], false), next([null], true)], ['medium', 'high']);
  // A level the model does not have is passed over; at the last one it has, it stays; one without levels is asked for none.
  assert.equal(next(['high'], true, ['medium', 'high', 'max']), 'max');
  assert.equal(next(['max'], false, ['medium', 'high']), 'high');
  assert.equal(next([], false, []), null);
  assert.deepEqual(['medium', 'high', 'xhigh', 'max', undefined].map(takesLonger), [false, false, true, true, false]);
  // The one try of a lighter model.
  assert.deepEqual([WORK_EFFORTS, ['medium'], []].map((levels) => lighterEffort(levels as WorkEffort[])), ['high', 'medium', null]);
});

test('after the usual model\'s last level a stronger one takes over, and large work is its own from the start', () => {
  const by = (whose: WorkStep['whose'], ...efforts: (WorkEffort | null)[]): Stepped[] => efforts.map((effort) => ({ whose, effort }));
  const step = (attempts: Stepped[], cameBack: boolean, { large = false, usual = WORK_EFFORTS as readonly WorkEffort[], stronger = WORK_EFFORTS as readonly WorkEffort[] | null } = {}): string => {
    const next = nextStep(attempts, cameBack, usual, stronger, large);
    return `${next.whose} ${next.effort}`;
  };
  // One ladder: medium to max of the usual model, then high to max of the stronger one, where it stays.
  assert.equal(step([], false), 'usual medium');
  assert.deepEqual([step(by('usual', 'xhigh'), true), step(by('usual', 'max'), true), step(by('usual', 'max'), false)], ['usual max', 'stronger high', 'usual max']);
  const taken = [...by('usual', 'max'), ...by('stronger', 'high')];
  assert.deepEqual([step(taken, true), step(taken, false), step([...taken, ...by('stronger', 'xhigh')], true), step([...taken, ...by('stronger', 'max')], true)], ['stronger xhigh', 'stronger high', 'stronger max', 'stronger max']);
  // A level that a model does not have is passed over; one without levels has one step.
  assert.equal(step(by('usual', 'high'), true, { usual: ['medium', 'high'] }), 'stronger high');
  assert.deepEqual([step([], false, { usual: [] }), step(by('usual', null), false, { usual: [] }), step(by('usual', null), true, { usual: [] })], ['usual null', 'usual null', 'stronger high']);
  assert.deepEqual([step(by('usual', 'max'), true, { stronger: ['medium', 'max'] }), step(by('usual', 'max'), true, { stronger: [] })], ['stronger max', 'stronger null']);
  // Large work: the stronger one, from medium up. Turned on between, it goes on at the effort the order has reached.
  const large = { large: true };
  assert.deepEqual([step([], false, large), step(by('stronger', 'medium'), true, large), step(by('stronger', 'max'), true, large)], ['stronger medium', 'stronger high', 'stronger max']);
  assert.deepEqual([step(by('usual', 'medium', 'high'), true, large), step(by('usual', 'high'), false, large)], ['stronger xhigh', 'stronger high']);
  // Not allowed, or not to be had: the usual model at the highest effort asked of either, one more where it came back.
  const none = { stronger: null };
  assert.deepEqual([step(taken, false, none), step(by('stronger', 'high'), true, { ...none, large: true }), step(taken, true, none)], ['usual max', 'usual xhigh', 'usual max']);
  assert.equal(step(by('stronger', 'xhigh'), false, none), 'usual xhigh');

  // Whether a higher step is left, which keeps work going where the same points failed again.
  const left = (attempts: Stepped[], stronger: readonly WorkEffort[] | null): boolean => hasHigherStep(attempts, WORK_EFFORTS, stronger);
  assert.deepEqual([left(by('usual', 'max'), WORK_EFFORTS), left(by('usual', 'max'), null), left(taken, WORK_EFFORTS), left([...taken, ...by('stronger', 'max')], WORK_EFFORTS), left(by('usual', 'high'), null)], [true, false, true, false, true]);
  assert.equal(hasHigherStep(by('stronger', 'max'), WORK_EFFORTS, WORK_EFFORTS, true), false);
});

test('where the rules say last_step, the same failures stop the work only with no higher step left, and the cap on rounds still counts', () => {
  const limits = { ...DEFAULT_LIMITS, reviewRounds: 3, noProgress: 'last_step' as const };
  const same = review(1, { A: 'fail' });
  assert.equal(reviewStop([same, same], limits, true), null);
  assert.equal(reviewStop([same, same], limits, false)?.kind, 'no_progress');
  assert.equal(reviewStop([same, same, same], limits, true)?.kind, 'rounds');
  assert.equal(reviewStop([same, same], { ...limits, noProgress: 'stop' }, true)?.kind, 'no_progress', 'as the rules of before have it');
});

// The policy that ships with a branch for each order, as the version before shipped it: an owner who accepted it keeps it.
const EARLIER_BY_ITSELF = `{
  "schemaVersion": 1,
  "deliversByItself": true,
  "gates": { "start": "auto", "change": "auto", "resume": "auto", "unblock": "auto", "clarify": "auto", "accept": "auto" },
  "admission": [
    { "id": "inside-the-project", "writes": ["."], "capabilities": ["workspace.write"], "maxAttempts": 4 }
  ],
  "change": { "widenWithin": ["."], "maxWidenings": 3, "maxRequests": 6, "arbiter": true },
  "acceptance": { "evaluatorMayJudge": true, "evaluatorMayRun": true },
  "limits": { "negotiationRounds": 2, "resolutionRuns": 2 },
  "ceilings": { "ordersPerDay": 20 }
}
`;

test('a policy accepted earlier means what it meant, and an order with no number of attempts gets them by the rules in force', () => {
  const earlier = parsePolicy(EARLIER_BY_ITSELF);
  assert.deepEqual([earlier.limits.reviewRounds, earlier.limits.noProgress, earlier.admission[0]?.maxAttempts], [3, 'stop', 4]);
  assert.deepEqual([BY_ITSELF_POLICY.rules.limits.reviewRounds, BY_ITSELF_POLICY.rules.limits.noProgress, BY_ITSELF_POLICY.rules.admission[0]?.maxAttempts], [5, 'last_step', 6]);
  const unnamed = { budget: { maxAttempts: 3 }, attemptsNamed: false as const };
  assert.deepEqual([attemptsOf(unnamed, null), attemptsOf(unnamed, earlier), attemptsOf(unnamed, BY_ITSELF_POLICY.rules)], [3, 3, 6]);
  assert.equal(attemptsOf(unnamed, { ...BY_ITSELF_POLICY.rules, admission: earlier.admission }), 4, 'no more than a rule that admits orders allows');
  assert.equal(attemptsOf({ budget: { maxAttempts: 3 } }, BY_ITSELF_POLICY.rules), 3, 'a number on record was named');
});

test('which model works a large order is told as the record and the choice have it, and why only where they tell', () => {
  const chosen = { executor: 'claude-code', model: 'opus', planningModel: null, chosenAt: '2026-01-02' };
  const at = (meantFor: 'lighter' | 'usual' | 'stronger', startedAt = '2026-01-03', showed = true): LargeFacts['worked'][number] => ({ meantFor, startedAt, showed });
  const who = (facts: Partial<LargeFacts>): string => {
    const by = whoWorksLarge({ worked: [], ended: false, allowed: true, choice: chosen, closed: false, ...facts });
    return by ? `${by.by}${by.why ? `: ${by.why}` : ''}` : 'nobody';
  };
  // Open: who makes the next attempt.
  assert.deepEqual([who({}), who({ allowed: false }), who({ ended: true }), who({ choice: null })], ['stronger', 'usual: switch_off', 'usual: not_to_be_had', 'stronger']);
  assert.deepEqual([who({ worked: [at('stronger')] }), who({ worked: [at('stronger')], choice: { ...chosen, model: 'fable' } })], ['stronger', 'usual: none_above'], 'the choice of now counts');
  assert.deepEqual([who({ worked: [at('usual')] }), who({ worked: [at('usual', '2026-01-01')] })], ['usual: none_above', 'stronger'], 'asked although a stronger one was allowed: there is none');
  // Which models a Codex account has shows at the first attempt.
  const codex = { ...chosen, executor: 'codex-cli', model: 'gpt-6-sol' };
  assert.deepEqual([[], [at('stronger')], [at('usual')]].map((worked) => who({ worked, choice: codex })), ['stronger: if_offered', 'stronger', 'usual: none_above']);
  // No model is named and the planning has its own: the first call of the work shows which the usual one is.
  const unnamed = { ...chosen, model: null, planningModel: 'fable' };
  assert.deepEqual([[], [at('usual')], [at('usual', '2026-01-03', false)], [at('usual'), at('usual')]].map((worked) => who({ worked, choice: unnamed })), ['usual: unnamed', 'stronger', 'usual: unnamed', 'usual: none_above']);
  // Closed: who made the last one, and why while the choice is the one it was made under.
  const closed = (facts: Partial<LargeFacts>): string => who({ closed: true, worked: [at('usual')], ...facts });
  assert.deepEqual([closed({ worked: [] }), closed({ worked: [at('usual'), at('stronger')] }), closed({ allowed: false }), closed({}), closed({ ended: true })], ['nobody', 'stronger', 'usual: switch_off', 'usual: none_above', 'usual: not_to_be_had']);
  assert.deepEqual([closed({ choice: unnamed }), closed({ worked: [at('usual', '2026-01-01')] }), closed({ worked: [at('usual', '2026-01-01')], allowed: false })], ['usual: unnamed', 'usual', 'usual']);
  assert.equal(closed({ choice: null, allowed: null }), 'usual', 'no agent is chosen any more');
});

test('how far an order gets follows from the fewer of its attempts and rounds, and says what gives more', () => {
  assert.deepEqual([1, 2, 3, 4, 9].map((n) => howFar(n, null, false).effort), ['medium', 'high', 'xhigh', 'max', 'max']);
  assert.deepEqual(howFar(6, 3, true), { attempts: 6, rounds: 3, effort: 'xhigh', mayStopEarlier: true });
  // Where a stronger model may take over, the whole way is one step more.
  assert.deepEqual([howFar(6, 5, false, true), howFar(6, 4, false, true).stronger], [{ attempts: 6, rounds: 5, effort: 'max', mayStopEarlier: false, stronger: true }, false]);
  assert.match(howFarWords(howFar(6, 5, false, true)), /up to max effort and after that to a stronger model\./);
  assert.match(howFarWords(howFar(4, null, false, true)), /Only a large order gets to the stronger model\. For more: name a higher number of attempts \(.*--max-attempts 5 or more\)\.$/);
  assert.equal(howFarWords(howFar(6, 5, false)), 'With 6 attempt(s) and 5 round(s) of review, an order gets up to max effort.');
  assert.match(howFarWords(howFar(3, 3, true)), /up to extra high effort, and it can stop before that .* For more: accept rules that let it take every step \(vigivela policy\), and name a higher number of attempts/);
});

test('the service retries after a wait that doubles, up to a number of retries and a total wait', () => {
  const limits = { ...DEFAULT_LIMITS, resumeFirstDelaySeconds: 30, resumeAttempts: 3, resumeMaxWaitHours: 1 };
  assert.deepEqual(resumePlan(limits, 0, 0), { delayMs: 30_000 });
  assert.deepEqual(resumePlan(limits, 1, 30_000), { delayMs: 60_000 });
  assert.deepEqual(resumePlan(limits, 2, 90_000), { delayMs: 120_000 });
  assert.deepEqual(resumePlan(limits, 3, 210_000), { stop: 'The service retried 3 time(s) by itself, which is the cap.' });
  // The allowance is on the waits in all: the next one must still fit.
  assert.deepEqual(resumePlan(limits, 1, 3_600_000 - 60_000), { delayMs: 60_000 });
  assert.deepEqual(resumePlan(limits, 1, 3_600_000 - 59_999), { stop: 'The service waited 3540 s over 1 retry; the next wait would pass the allowance of 1 h.' });
  assert.deepEqual(resumePlan({ ...limits, resumeMaxWaitHours: 0.001 }, 0, 0), { stop: 'The service waited 0 s over 0 retries; the next wait would pass the allowance of 0.001 h.' });

  assert.deepEqual(
    (['temporary_failure', 'quota', 'other', 'login', 'not_installed', 'billing', 'confinement'] as const).map(mayResume),
    [true, true, true, false, false, false, false],
  );
  // What waiting cannot cure is a person's, and each cause says why.
  assert.deepEqual(
    (['login', 'not_installed', 'billing', 'confinement'] as const).map(personsBecause),
    [
      "A login is a person's to give.",
      'Only a person can install the executor.',
      'Who pays for the work changed, and a change of billing source needs its owner to agree.',
      "How the service confines what it starts is its owner's to change.",
    ],
  );
});

test('the block kinds are the ten of the design', () => {
  const kinds: BlockKind[] = ['out_of_scope', 'protected', 'no_progress', 'needs_decision', 'unverified', 'rounds', 'limits', 'unavailable', 'ambiguous_effect', 'stop_condition'];
  for (const kind of kinds) assert.equal(isBlockKind(kind), true, kind);
  for (const other of ['executor_error', 'revoked', 'limit_reached', '']) assert.equal(isBlockKind(other), false, other);
});

// --- Block records --------------------------------------------------------------

let dir: string;
let db: Database;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vgv-ladder-'));
  db = openDatabase(join(dir, 'vigivela.db'));
  transaction(db, () => {
    insertProject(db, PROJECT, dir, T(0));
    insertOrder(db, {
      orderId: ORDER,
      projectId: PROJECT,
      revision: 1,
      stateVersion: 1,
      state: 'running',
      sourceKind: 'direct',
      sourceInterface: 'cli',
      requester: null,
      originalRequest: 'Do it',
      createdAt: T(0),
      updatedAt: T(0),
    });
  });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const order = { orderId: ORDER, revision: 1 };
const scope = (path: string, rung = 1, what = 'Returned to the executor.'): BlockInput => ({
  kind: 'out_of_scope',
  attempt: 1,
  step: 'execute',
  facts: facts(`${path} stayed out.`, { paths: [{ path, change: 'write', reason: 'out_of_scope', digest: null }], criteria: ['A'] }),
  rung,
  what,
});

test('a further occurrence of an open block is a step of the same block; it keeps every path and criterion seen', () => {
  const first = openBlock(db, order, scope('notes/a.txt'), T(1));
  assert.match(first.blockId, /^blk_/);
  const second = openBlock(db, { ...order, revision: 2 }, { ...scope('notes/b.txt'), attempt: 2, facts: facts('notes/b.txt stayed out.', { paths: [{ path: 'notes/b.txt', change: 'write', reason: 'out_of_scope', digest: null }], criteria: ['B', 'A'] }) }, T(2));
  assert.equal(second.blockId, first.blockId);
  assert.equal(listBlocks(db, ORDER).length, 1);
  assert.equal(second.revision, 2);
  assert.equal(second.attempt, 2);
  assert.equal(second.facts.detail, 'notes/b.txt stayed out.');
  assert.deepEqual(second.facts.paths.map((p) => p.path), ['notes/a.txt', 'notes/b.txt']);
  assert.deepEqual(second.facts.criteria, ['A', 'B']);
  assert.deepEqual(second.steps, [
    { rung: 1, at: T(1), what: 'Returned to the executor.' },
    { rung: 1, at: T(2), what: 'Returned to the executor.' },
  ]);
  assert.equal(second.openedAt, T(1));
  // The facts the second occurrence replaced are kept in its step, out of sight: the record and the brief show the steps as above.
  const kept = db.query<{ steps: string }, [string]>('SELECT steps FROM blocks WHERE block_id = ?').get(first.blockId);
  assert.deepEqual((JSON.parse(kept?.steps ?? '[]') as { replacedFacts?: unknown }[]).map((s) => s.replacedFacts ?? null), [null, first.facts]);
  assert.deepEqual(blockRecord(second).steps, second.steps);

  // A block of another kind is another block. The same path written twice is listed once.
  const other = openBlock(db, order, { kind: 'unavailable', attempt: 2, step: 'execute', facts: facts('The model service answered 529.', { cause: 'temporary_failure' }), rung: 1, what: 'The service retries.' }, T(3));
  assert.notEqual(other.blockId, first.blockId);
  assert.equal(openBlock(db, order, scope('notes/a.txt'), T(4)).facts.paths.length, 2);

  // The rung of a block is the highest it reached.
  addBlockStep(db, other, 4, 'A person decides.', T(5));
  addBlockStep(db, getBlock(db, other.blockId) ?? other, 1, 'Noted.', T(6));
  assert.equal(getBlock(db, other.blockId)?.rung, 4);
  assert.deepEqual(getBlock(db, other.blockId)?.steps.map((s) => s.rung), [1, 4, 1]);
});

test('of a row of tries at a limit a block keeps the first step and the last, whatever number the first one has', () => {
  const at = (tries: number, passes = true): BlockInput => ({
    kind: 'unavailable',
    attempt: tries,
    step: 'execute',
    facts: facts('Used up.', { cause: 'quota', ...(passes ? { passes: { until: null } } : {}) }),
    rung: 1,
    what: `${tries}`,
    ...(passes ? { tries } : {}),
  });
  // A person tried again in the middle of the row: the block that follows begins with its fourth refusal.
  openBlock(db, order, at(4), T(1));
  for (const tries of [5, 6, 7]) openBlock(db, order, at(tries), T(tries));
  const [block] = listBlocks(db, ORDER);
  assert.deepEqual(block?.steps.map((s) => s.tries), [4, 7]);
  assert.deepEqual(block?.facts.passes, { until: null });
  // Another cause is a step of its own, and the block no longer says that its cause passes by itself.
  openBlock(db, order, at(8, false), T(8));
  assert.equal(getBlock(db, block?.blockId ?? '')?.facts.passes, undefined);
  for (const tries of [1, 2, 3]) openBlock(db, order, at(tries), T(8 + tries));
  assert.deepEqual(getBlock(db, block?.blockId ?? '')?.steps.map((s) => s.tries), [4, 7, undefined, 1, 3]);
});

test('a block ends once, with who ended it and how; a person\'s ending is the last rung', () => {
  const block = openBlock(db, order, scope('notes/a.txt'), T(1));
  openBlock(db, order, { kind: 'needs_decision', attempt: 1, step: 'execute', facts: facts('The executor asked.'), rung: 4, what: 'A person answers.' }, T(2));
  assert.equal(isWorkLoop(block), true);
  assert.equal(isWorkLoop({ kind: 'out_of_scope', rung: 4 }), false, 'once it reached a person the order waits on it');
  assert.equal(isWorkLoop({ kind: 'needs_decision', rung: 1 }), false);

  // Only what is selected ends.
  assert.equal(endBlocks(db, ORDER, (b) => !isWorkLoop(b), { ending: 'person', by: 'person:test', command: 'reply', what: 'A person chose reply.' }, T(3)), 1);
  assert.deepEqual(listOpenBlocks(db, ORDER).map((b) => b.kind), ['out_of_scope']);
  const answered = listBlocks(db, ORDER).find((b) => b.kind === 'needs_decision');
  assert.deepEqual([answered?.ending, answered?.endedBy, answered?.command, answered?.endedAt, answered?.rung], ['person', 'person:test', 'reply', T(3), 4]);

  assert.equal(endBlocks(db, ORDER, isWorkLoop, { ending: 'recovered', by: 'reviewer:vigivela', what: 'Review 2 failed no criterion.' }, T(4)), 1);
  const recovered = getBlock(db, block.blockId);
  assert.deepEqual([recovered?.ending, recovered?.endedBy, recovered?.command, recovered?.rung], ['recovered', 'reviewer:vigivela', null, 1]);
  assert.deepEqual(recovered?.steps.at(-1), { rung: 1, at: T(4), what: 'Review 2 failed no criterion.' });
  // An ended block is not ended again, and a new occurrence is a new block.
  assert.equal(endBlocks(db, ORDER, () => true, { ending: 'person', by: 'person:test', what: 'x' }, T(5)), 0);
  assert.notEqual(openBlock(db, order, scope('notes/c.txt'), T(6)).blockId, block.blockId);

  // A person's ending of a block low on the ladder records the rung it took.
  endBlocks(db, ORDER, () => true, { ending: 'person', by: 'person:test', command: 'cancel', what: 'A person chose cancel.' }, T(7));
  assert.deepEqual(listBlocks(db, ORDER).map((b) => [b.kind, b.ending, b.rung]), [
    ['out_of_scope', 'recovered', 1],
    ['needs_decision', 'person', 4],
    ['out_of_scope', 'person', 4],
  ]);
});

test('a block that stops the work loop takes over from the blocks the loop worked on', () => {
  const worked = openBlock(db, order, scope('notes/a.txt'), T(1));
  const waiting = openBlock(db, order, { kind: 'unavailable', attempt: 1, step: 'execute', facts: facts('down'), rung: 4, what: 'A person decides.' }, T(2));
  const stop = openBlock(db, order, { kind: 'rounds', attempt: 2, step: 'execute', facts: facts('Reviewed 3 times.'), rung: 4, what: 'A person decides.' }, T(3));
  supersedeWorkLoop(db, ORDER, stop, T(3));
  const ended = getBlock(db, worked.blockId);
  assert.deepEqual([ended?.ending, ended?.supersededBy, ended?.endedBy], ['superseded', stop.blockId, 'service']);
  assert.equal(getBlock(db, waiting.blockId)?.endedAt, null, 'a block the order waits on is not taken over');
  assert.equal(getBlock(db, stop.blockId)?.endedAt, null);

  // What a person reads: the record without the fields the service keeps for itself.
  const record = blockRecord(ended ?? worked);
  assert.deepEqual(Object.keys(record).sort(), ['attempt', 'blockId', 'command', 'endedAt', 'endedBy', 'ending', 'facts', 'kind', 'openedAt', 'resumeAt', 'revision', 'rung', 'step', 'steps']);
  assert.deepEqual(Object.keys(record.steps[0] ?? {}).sort(), ['at', 'rung', 'what']);
  assert.deepEqual(Object.keys(record.facts.paths[0] ?? {}).sort(), ['change', 'digest', 'path', 'reason']);
});

test('a pending retry is kept on its block until the block ends', () => {
  const block = openBlock(db, order, { kind: 'unavailable', attempt: 1, step: 'execute', facts: facts('down', { cause: 'temporary_failure' }), rung: 1, what: 'The service retries.' }, T(1));
  assert.deepEqual(listPendingResumes(db), []);
  setBlockResume(db, block.blockId, T(31), 6);
  assert.deepEqual(listPendingResumes(db).map((b) => [b.blockId, b.resumeAt, b.waitVersion]), [[block.blockId, T(31), 6]]);
  endBlocks(db, ORDER, () => true, { ending: 'person', by: 'person:test', command: 'fail', what: 'A person chose fail.' }, T(2));
  assert.deepEqual(listPendingResumes(db), []);
  assert.deepEqual([getBlock(db, block.blockId)?.resumeAt, getBlock(db, block.blockId)?.waitVersion], [null, null]);
});

// --- The brief ------------------------------------------------------------------

test('a brief says what stopped the order, what was tried, each command, and what the rules recommend', () => {
  const worked = openBlock(db, order, scope('notes/a.txt'), T(1));
  const stop = openBlock(db, order, { kind: 'no_progress', attempt: 2, step: 'execute', facts: facts('Two reviews in a row failed A.', { criteria: ['A'] }), rung: 4, what: 'A person decides.' }, T(3));
  supersedeWorkLoop(db, ORDER, stop, T(3));
  const pending: Extract<PendingDecision, { kind: 'resolve_block' }> = { kind: 'resolve_block', reason: 'Review 2: 0/1 criteria pass.', commands: ['retry', 'fail', 'cancel'] };
  const takenOver = listBlocks(db, ORDER).filter((b) => b.supersededBy === stop.blockId);
  const brief = briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, pending, getBlock(db, stop.blockId) ?? null, takenOver);
  assert.deepEqual(Object.keys(brief).sort(), ['blockId', 'kind', 'options', 'recommended', 'summary', 'tried', 'why']);
  assert.equal(brief.blockId, stop.blockId);
  assert.equal(brief.kind, 'no_progress');
  assert.equal(brief.summary, 'Two reviews in a row failed A.');
  // What the superseded block tried comes first, in the order it happened.
  assert.deepEqual(brief.tried.map((t) => [t.rung, t.at]), [
    [1, T(1)],
    [1, T(3)],
    [4, T(3)],
  ]);
  assert.equal(worked.steps[0]?.what, brief.tried[0]?.what);
  assert.deepEqual(brief.options, [
    { command: 'retry', does: 'Grants one further round: one attempt and its review. The counters of the order are not reset.', run: 'vigivela retry ord_test --at 9' },
    { command: 'fail', does: 'Closes the order as failed. What was brought into the project stays there.', run: 'vigivela fail ord_test "<reason>" --at 9' },
    { command: 'cancel', does: 'Closes the order as cancelled. What was brought into the project stays there.', run: 'vigivela cancel ord_test "<reason>" --at 9' },
  ]);
  assert.deepEqual(Object.keys(brief.options[0] ?? {}).sort(), ['command', 'does', 'run']);
  assert.equal(brief.recommended, null);

  // A retry does what the step it resumes does.
  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'review' }, pending, null, []).options[0]?.does, 'Reviews the files again as they are now.');
  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'intake' }, pending, null, []).options[0]?.does, 'Runs intake again.');

  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'deliver' }, pending, null, []).options[0]?.does, "Commits the accepted result on the order's branch again.");
  // An order with a branch of its own brought nothing into the project.
  assert.deepEqual(
    briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute', branch: 'vigivela/ord_test' }, pending, null, []).options.slice(1).map((o) => o.does),
    ['Closes the order as failed. What it made stays on the branch vigivela/ord_test, and a new order can go on from there (--from ord_test).', 'Closes the order as cancelled. What it made stays on the branch vigivela/ord_test, and a new order can go on from there (--from ord_test).'],
  );

  // A cause that is not a block kind still gets its commands; nothing is recommended.
  const plain = briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, pending, null, []);
  assert.deepEqual([plain.blockId, plain.kind, plain.summary, plain.recommended, plain.tried.length], [null, null, 'Review 2: 0/1 criteria pass.', null, 0]);

  // A recommendation is made only for a command that is on offer.
  const limits = openBlock(db, order, { kind: 'limits', attempt: 2, step: 'execute', facts: facts('No attempt is left.', { cause: 'attempts' }), rung: 4, what: 'A person decides.' }, T(4));
  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, { ...pending, commands: ['fail', 'cancel'] }, limits, []).recommended, 'fail');
  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, { ...pending, commands: ['cancel'] }, limits, []).recommended, null);
  // Where the owner can give more attempts, whether that helps is theirs to say.
  const more = briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, { ...pending, commands: ['retry', 'fail', 'cancel'] }, limits, []);
  assert.deepEqual([more.recommended, more.options[0]?.run], [null, `vigivela retry ${ORDER} --at 9`]);
  assert.match(more.options[0]?.does ?? '', /^Gives the order one more attempt \(with --attempts <n> as many as you say\)/);

  const question: Extract<PendingDecision, { kind: 'answer_question' }> = { kind: 'answer_question', questionId: 'q_1', question: 'Which file?', expectedDecision: 'A path.', commands: ['reply', 'cancel'] };
  const asked = openBlock(db, order, { kind: 'needs_decision', attempt: 2, step: 'execute', facts: facts('The executor asked: Which file?', { questionId: 'q_1' }), rung: 4, what: 'A person answers.' }, T(5));
  const answer = briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, question, asked, []);
  assert.equal(answer.recommended, 'reply');
  assert.equal(answer.options[0]?.run, 'vigivela reply ord_test "<answer>" --at 9');
  assert.equal(briefFor({ orderId: ORDER, stateVersion: 9, step: 'execute' }, question, null, []).summary, 'Which file?');
});

test('the resolver is asked while runs and its share of the tokens are left, and each cap says its number', () => {
  const limits = { ...DEFAULT_LIMITS, resolutionRuns: 2, resolutionShare: 0.2 };
  assert.deepEqual(resolverCaps(limits, 0, 0, null), { ask: { run: 1, of: 2 } });
  assert.deepEqual(resolverCaps(limits, 1, 0, 1000), { ask: { run: 2, of: 2 } });
  // The runs first: at the cap the next block reaches a person.
  assert.deepEqual(resolverCaps(limits, 2, 0, null), {
    stop: 'The resolver was asked 2 time(s) for this order, which is the cap (limits.resolutionRuns). A person decides.',
  });
  // Off by default: no run is allowed.
  assert.ok('stop' in resolverCaps(DEFAULT_LIMITS, 0, 0, null));
  // The share is a whole number of tokens, rounded down, and used up when it is reached.
  assert.deepEqual(resolverCaps(limits, 1, 199, 1000), { ask: { run: 2, of: 2 } });
  assert.deepEqual(resolverCaps(limits, 1, 200, 1000), {
    stop: "The resolver used 200 token(s); its share of the order's 1000 is 200 (limits.resolutionShare 0.2). A person decides.",
  });
  assert.ok('stop' in resolverCaps(limits, 0, 0, 4), 'a share below one token is no share');
  // Without a token limit only the runs cap it.
  assert.deepEqual(resolverCaps(limits, 1, 1_000_000, null), { ask: { run: 2, of: 2 } });
});

test('the caps of the resolver end their sentence as the gate says: a person answers at clarify', () => {
  const limits = { resolutionRuns: 2, resolutionShare: 0.5 };
  assert.deepEqual(resolverCaps(limits, 2, 0, null, 'A person answers.'), { stop: 'The resolver was asked 2 time(s) for this order, which is the cap (limits.resolutionRuns). A person answers.' });
  assert.deepEqual(resolverCaps(limits, 0, 50, 100, 'A person answers.'), { stop: "The resolver used 50 token(s); its share of the order's 100 is 50 (limits.resolutionShare 0.5). A person answers." });
  assert.deepEqual(resolverCaps(limits, 2, 0, null), { stop: 'The resolver was asked 2 time(s) for this order, which is the cap (limits.resolutionRuns). A person decides.' });
  assert.deepEqual(resolverCaps(limits, 1, 0, 100, 'A person answers.'), { ask: { run: 2, of: 2 } });
});
