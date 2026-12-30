// The owner's rules without a service: what a policy file may say, what the
// rules answer at the `start` and `change` gates for given records, and what
// the store counts against the ceilings and in shadow.
import { afterEach, beforeEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Authorization, Baseline, Criterion, PolicyRules, WorkOrder, WorkOrderField } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import type { Rules } from '../../src/engine/ladder.ts';
import { additionsOf, admissionVerdict, changeVerdict, extensionVerdict, negotiatedVerdict, type ChangeFacts, type DraftFacts, type ExtensionFacts, type SpendFacts } from '../../src/engine/policy.ts';
import { BASIC_POLICY, basicPoliciesFor, BY_ITSELF_POLICY, completeRules, DEFAULT_ACCEPTANCE, DEFAULT_LIMITS, parsePolicy, parsePolicyValue, PolicyFileError, touchesConfig, within } from '../../src/project/policy-file.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { insertAuthorization, revokeAuthorization } from '../../src/store/execution.ts';
import { insertOrder } from '../../src/store/orders.ts';
import {
  AGREES,
  countAllowed,
  insertPolicySet,
  insertSystemDecision,
  latestPolicySet,
  listSystemDecisions,
  ordersStartedSince,
  projectTokensSince,
  recordPersonDecision,
  shadowCounts,
  standingCommitment,
} from '../../src/store/policy.ts';
import { insertProject } from '../../src/store/projects.ts';

const T = (seconds: number): string => new Date(Date.UTC(2026, 11, 12, 0, 0, seconds)).toISOString();
const PROJECT = 'prj_test' as ProjectId;
const CEILINGS = { orderTokens: 100_000, dailyTokens: 500_000, ordersPerDay: 10 };

// The least a policy says that lets results be delivered with nobody asked.
const BY_ITSELF = {
  schemaVersion: 1,
  deliversByItself: true,
  gates: { start: 'auto', change: 'auto', accept: 'auto' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxAttempts: 4 }],
  change: { widenBeside: true, maxWidenings: 2, maxRequests: 3 },
  ceilings: { ordersPerDay: 10 },
  limits: { negotiationRounds: 2 },
} as const;

// --- The policy file ---------------------------------------------------------------

test('a policy file with nothing but its version gives the system nothing: every gate a person\'s, no rule, no change, the default caps', () => {
  const rules = parsePolicy('{ "schemaVersion": 1 }');
  assert.deepEqual(rules, {
    deliversByItself: false,
    gates: { clarify: 'person', start: 'person', change: 'person', accept: 'person', unblock: 'person', resume: 'person' },
    acceptance: { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null },
    admission: [],
    change: { widenWithin: [], widenBeside: false, maxWidenings: 0, maxRequests: 0, arbiter: false },
    ceilings: null,
    limits: DEFAULT_LIMITS,
  });
  assert.deepEqual(DEFAULT_LIMITS, { refusalsInARow: 3, refusalsPerAttempt: 20, reviewRounds: 3, noProgress: 'stop', resumeAttempts: 6, resumeMaxWaitHours: 24, resumeFirstDelaySeconds: 30, negotiationRounds: 0, resolutionRuns: 0, resolutionShare: 0.2, budgetExtension: null });
});

test('a policy file is read field by field: paths are normalized, a cap left out has its default, and what is not understood is refused', () => {
  const rules = parsePolicyValue({
    schemaVersion: 1,
    gates: { start: 'shadow', resume: 'auto' },
    admission: [{ id: 'docs', writes: ['docs/', './notes', 'docs', '.'], capabilities: ['workspace.write', 'workspace.write'], maxTokens: 5, maxAttempts: 1 }],
    change: { widenWithin: ['docs//'], maxWidenings: 2 },
    ceilings: CEILINGS,
    limits: { reviewRounds: 5, resumeFirstDelaySeconds: 0.5 },
  });
  assert.deepEqual(rules.gates, { clarify: 'person', start: 'shadow', change: 'person', accept: 'person', unblock: 'person', resume: 'auto' });
  assert.deepEqual(rules.admission, [{ id: 'docs', writes: ['docs', 'notes', '.'], capabilities: ['workspace.write'], maxTokens: 5, maxAttempts: 1 }]);
  // With no cap of its own, an order may ask as often as the system may widen.
  assert.deepEqual(rules.change, { widenWithin: ['docs'], widenBeside: false, maxWidenings: 2, maxRequests: 2, arbiter: false });
  assert.deepEqual(rules.limits, { ...DEFAULT_LIMITS, reviewRounds: 5, resumeFirstDelaySeconds: 0.5 });
  // A rule without capabilities grants none.
  assert.deepEqual(parsePolicyValue({ schemaVersion: 1, admission: [{ id: 'r', writes: ['a'], maxTokens: 1, maxAttempts: 1 }] }).admission[0]?.capabilities, []);
  // Shadow needs no ceiling: the system decides nothing.
  assert.equal(parsePolicyValue({ schemaVersion: 1, gates: { start: 'shadow', change: 'shadow', resume: 'shadow' } }).ceilings, null);
  // A token limit is the policy's to name: left out, or null, it names none. A gate in auto needs the ceiling of orders a day.
  const untokened = parsePolicyValue({ schemaVersion: 1, gates: { change: 'auto' }, admission: [{ id: 'r', writes: ['a'], maxAttempts: 1 }, { id: 's', writes: ['b'], maxTokens: null, maxAttempts: 1 }], ceilings: { ordersPerDay: 3 } });
  assert.deepEqual(untokened.admission.map((r) => r.maxTokens), [null, null]);
  assert.deepEqual(untokened.ceilings, { orderTokens: null, dailyTokens: null, ordersPerDay: 3 });
  assert.deepEqual(parsePolicyValue({ schemaVersion: 1, ceilings: { dailyTokens: 7, ordersPerDay: 3 } }).ceilings, { orderTokens: null, dailyTokens: 7, ordersPerDay: 3 });

  for (const [value, message] of [
    [[], /it must be a JSON object/],
    [{}, /"schemaVersion" must be 1/],
    [{ schemaVersion: 1, gate: {} }, /the file has unknown field "gate"/],
    [{ schemaVersion: 1, network: {}, import: {} }, /the file has unknown fields "network", "import"/],
    [{ schemaVersion: 1, gates: [] }, /"gates" must be an object/],
    [{ schemaVersion: 1, gates: { start: 'auto' } }, /gates\.start is "auto", so "ceilings" must give/],
    [{ schemaVersion: 1, gates: { change: 'auto' } }, /gates\.change is "auto", so "ceilings" must give/],
    [{ schemaVersion: 1, gates: { resume: 'auto' } }, /gates\.resume is "auto", so "ceilings" must give/],
    [{ schemaVersion: 1, gates: { accept: 'shadow' } }, /gates\.accept is "shadow", so acceptance\.evaluatorMayJudge must be true/],
    [{ schemaVersion: 1, gates: { restart: 'person' } }, /gates has the unknown gate "restart"; the gates are clarify, start, change, accept, unblock, resume/],
    [{ schemaVersion: 1, gates: { start: 'always' } }, /gates\.start must be one of person, shadow, auto/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['x'], maxTokens: 1, maxAttempts: 1 }, { id: 'a', writes: ['y'], maxTokens: 1, maxAttempts: 1 }] }, /the admission rule ID "a" is used twice/],
    [{ schemaVersion: 1, ceilings: { orderTokens: 0, dailyTokens: 1, ordersPerDay: 1 } }, /ceilings\.orderTokens must be a whole number of at least 1/],
    [{ schemaVersion: 1, ceilings: { orderTokens: 1, dailyTokens: 1.5, ordersPerDay: 1 } }, /ceilings\.dailyTokens must be a whole number of at least 1, or left out for no token limit/],
    [{ schemaVersion: 1, gates: { change: 'auto' }, ceilings: { orderTokens: 1, dailyTokens: 1 } }, /ceilings\.ordersPerDay must be a whole number of at least 1/],
    [{ schemaVersion: 1, ceilings: { orderTokens: '1', ordersPerDay: 1 } }, /ceilings\.orderTokens must be a whole number of at least 1/],
    [{ schemaVersion: 1, ceilings: { orderTokens: 1, dailyTokens: 1, ordersPerDay: 1, perHour: 1 } }, /ceilings has unknown field "perHour"/],
    [{ schemaVersion: 1, admission: {} }, /"admission" must be a list/],
    [{ schemaVersion: 1, admission: [{ id: 'Docs', writes: ['a'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.id must be 1-64 characters/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: [], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes must name at least one path/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['/etc'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] must be a project-relative path/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['a/../../b'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] must be a project-relative path/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['/'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] must be a project-relative path/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: [7], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] must be a project-relative path/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['.vigivela/checks.json'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] lies in \.vigivela/],
    // On a file system that ignores case this is the same directory.
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['.VIGIVELA/checks.json'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] lies in \.vigivela/],
    [{ schemaVersion: 1, change: { widenWithin: ['.Vigivela'] } }, /change\.widenWithin\[0\] lies in \.vigivela/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['a'], maxTokens: 0, maxAttempts: 1 }] }, /admission\[0\]\.maxTokens must be a whole number of at least 1/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['a'], maxTokens: 1 }] }, /admission\[0\]\.maxAttempts must be a whole number of at least 1/],
    [{ schemaVersion: 1, admission: [{ id: 'a', writes: ['a'], capabilities: [''], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.capabilities must be a list/],
    [{ schemaVersion: 1, change: { widenBeside: 'yes' } }, /change\.widenBeside must be true or false/],
    [{ schemaVersion: 1, change: { maxWidenings: -1 } }, /change\.maxWidenings must be a whole number of at least 0/],
    [{ schemaVersion: 1, change: { widenWithin: ['.vigivela'] } }, /change\.widenWithin\[0\] lies in \.vigivela/],
    [{ schemaVersion: 1, limits: 3 }, /"limits" must be an object/],
    [{ schemaVersion: 1, limits: { noProgress: 'never' } }, /limits\.noProgress must be "stop" or "last_step"/],
    [{ schemaVersion: 1, deliversByItself: 'yes' }, /"deliversByItself" must be true or false/],
    [{ schemaVersion: 1, deliversByItself: true }, /"deliversByItself" needs gates\.accept "auto", acceptance\.evaluatorMayRun true, limits\.negotiationRounds of at least 1/],
    [{ ...BY_ITSELF, limits: {} }, /"deliversByItself" needs limits\.negotiationRounds of at least 1:/],
    [{ ...BY_ITSELF, acceptance: { ...BY_ITSELF.acceptance, secondLookModel: '--dangerous' } }, /acceptance\.secondLookModel must be the name of a model/],
    [{ ...BY_ITSELF, deliversByItself: false, acceptance: { ...BY_ITSELF.acceptance, secondLookModel: 'fable' } }, /acceptance\.secondLookModel needs "deliversByItself"/],
    [{ schemaVersion: 1, limits: { resumeAttempts: '2' } }, /limits\.resumeAttempts must be a number above 0/],
    [{ schemaVersion: 1, limits: { resumeMaxWaitHours: -1 } }, /limits\.resumeMaxWaitHours must be a number above 0/],
    [{ schemaVersion: 1, limits: { refusalsInARow: 2.5 } }, /limits\.refusalsInARow must be a whole number/],
  ] as const) {
    assert.throws(() => parsePolicyValue(value), (error: unknown) => error instanceof PolicyFileError && message.test(error.message), JSON.stringify(value));
  }
  assert.throws(() => parsePolicy('{'), /it is not valid JSON/);
});

test('"." in a path list is the whole project; the project\'s .vigivela is told from every side', () => {
  assert.equal(within(['.'], 'any/where.txt'), true);
  assert.equal(within(['docs'], 'docs/a.md'), true);
  assert.equal(within(['docs'], 'docs'), true);
  assert.equal(within(['docs'], 'docsx/a.md'), false);
  assert.equal(within([], 'docs/a.md'), false);
  for (const path of ['.vigivela', '.vigivela/policy.json', '.vigivela/checks.json', '.VIGIVELA/x', '.Vigivela']) assert.equal(touchesConfig(path), true, path);
  for (const path of ['.vigivelax', 'docs/.vigivela', 'src/a.ts']) assert.equal(touchesConfig(path), false, path);
});

test('the basic policy is a valid policy of this version, read from the text its digest is taken of', () => {
  assert.match(BASIC_POLICY.digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(parsePolicy(BASIC_POLICY.text), BASIC_POLICY.rules);
  const rules = BASIC_POLICY.rules;
  // Starting an order, and the roles that reach a person's decisions, only in shadow; a change and a retry are the system's.
  assert.deepEqual(rules.gates, { clarify: 'shadow', start: 'shadow', change: 'auto', accept: 'shadow', unblock: 'shadow', resume: 'auto' });
  assert.ok(rules.ceilings, 'a gate in auto needs ceilings');
  assert.deepEqual(rules.change.widenWithin, [], 'a built-in policy names no folder of a project');
  // The roles it turns on: the arbiter before an autonomous change, the evaluator at judgment (and the commands it runs through the service).
  assert.deepEqual(rules.change, { widenWithin: [], widenBeside: true, maxWidenings: 3, maxRequests: 6, arbiter: true });
  assert.deepEqual(rules.acceptance, { evaluatorMayJudge: true, evaluatorMayRun: true, auditSample: 0, secondLookModel: null });
  assert.equal(rules.deliversByItself, false, 'no policy an owner did not accept for it delivers by itself');
  // The limits it sets, and the defaults it leaves out of its text.
  assert.equal(rules.limits.negotiationRounds, 2);
  assert.equal(rules.limits.resolutionRuns, 2);
  assert.deepEqual(rules.limits, { ...DEFAULT_LIMITS, negotiationRounds: 2, resolutionRuns: 2, reviewRounds: 5, noProgress: 'last_step' });
  assert.equal(rules.limits.resolutionShare, 0.2);
  assert.equal(rules.limits.budgetExtension, null);
  assert.equal(rules.acceptance.auditSample, 0);
  for (const left of ['resolutionShare', 'auditSample', 'budgetExtension']) assert.equal(BASIC_POLICY.text.includes(left), false, `${left} is left at its default and so not written`);
  // No token limit, until there is enough data to judge one by (the user, 2026-12-19 and 2026-12-20): its admission
  // rule and its ceilings name none, and the ceiling of orders a day stays.
  assert.deepEqual(rules.admission, [{ id: 'inside-the-project', writes: ['.'], capabilities: ['workspace.write'], maxTokens: null, maxAttempts: 6 }]);
  assert.deepEqual(rules.ceilings, { orderTokens: null, dailyTokens: null, ordersPerDay: 20 });
  assert.doesNotMatch(BASIC_POLICY.text, /Tokens/, 'no token limit is written in its text');
});

test('a project whose orders have a branch each is offered the same rules with nobody asked, and every other project the ones it had', () => {
  assert.deepEqual(basicPoliciesFor('directory'), [BASIC_POLICY]);
  assert.equal(BASIC_POLICY.digest, 'sha256:1c4fd64462f437c88616937b5d141ab8b4aa6c3eb8af848c83258724aebe6cd2', 'an owner who accepted it is not asked again');
  for (const way of ['branch', 'request'] as const) assert.deepEqual(basicPoliciesFor(way), [BY_ITSELF_POLICY, BASIC_POLICY], 'who does not want that can accept the other');
  // Nobody is there to ask for a file the order did not name, so it may gain one wherever it could have named one at the start.
  const change = { widenWithin: ['.'], widenBeside: false, maxWidenings: 3, maxRequests: 6, arbiter: true };
  assert.deepEqual(BY_ITSELF_POLICY.rules, { ...BASIC_POLICY.rules, deliversByItself: true, change, gates: { clarify: 'auto', start: 'auto', change: 'auto', accept: 'auto', unblock: 'auto', resume: 'auto' } });
});

// --- The start gate ----------------------------------------------------------------

const tool = (id: string, path: string): Criterion => ({ id, expected: `${path} says done`, check: { kind: 'tool', tool: 'text_contains', path, text: 'done' } }) as Criterion;
const baselineOf = (criteria: readonly Criterion[], over: Partial<Baseline> = {}): Baseline => ({
  checkedAt: T(0),
  criteria: criteria.map((c) => ({ criterionId: c.id, result: 'fail', testedVersion: null, evidence: null, reviewer: 'reviewer:vigivela' })) as Baseline['criteria'],
  alreadyPassing: [],
  uncheckedDeliverables: [],
  ...over,
});
function draft(paths: string[], over: Partial<WorkOrder> = {}): WorkOrder {
  const criteria = paths.map((path, i) => tool(String.fromCharCode(65 + i), path));
  return {
    schemaVersion: 1,
    projectId: PROJECT,
    orderId: 'ord_test' as OrderId,
    revision: 1,
    source: { kind: 'direct', interface: 'cli', requester: null },
    originalRequest: 'Do it',
    goal: 'Do it.',
    scope: null,
    constraints: [],
    deliverables: paths.map((path) => ({ path, description: `The file ${path}.` })),
    criteria,
    requiredCapabilities: ['workspace.write'],
    authorization: null,
    budget: { maxTokens: 20_000, maxAttempts: 2 },
    stopConditions: [],
    openQuestions: [],
    impactStudy: null,
    contextVersions: [],
    baseline: baselineOf(criteria),
    ...over,
  } as WorkOrder;
}
const policyOf = (over: Partial<PolicyRules> = {}): Rules => ({
  ...parsePolicyValue({
    schemaVersion: 1,
    gates: { start: 'auto', change: 'auto' },
    admission: [
      { id: 'docs', writes: ['docs'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 },
      { id: 'small', writes: ['.'], capabilities: [], maxTokens: 1_000, maxAttempts: 1 },
    ],
    change: { widenWithin: ['docs'], maxWidenings: 2, maxRequests: 3 },
    ceilings: CEILINGS,
  }),
  ...over,
  digest: 'sha256:policy',
});
const CLEAR: DraftFacts = { restsOn: [], problems: [], checksFileDiffers: false, pipelines: [] };
const IDLE: SpendFacts = { usedToday: 0, committed: 0, spent: 0, startedToday: 0 };

test('admission: the first rule that covers the order admits it, and names itself', () => {
  const rules = policyOf();
  const verdict = admissionVerdict(rules, draft(['docs/a.md']), CLEAR, IDLE);
  assert.deepEqual(verdict, { verdict: 'allow', ruleId: 'docs', reason: 'Admission rule docs covers the order (1 deliverable(s), 20000 tokens, 2 attempt(s)), inside the ceilings.' });
  // A later rule covers what the first does not.
  const tiny = draft(['src/a.ts'], { requiredCapabilities: [], budget: { maxTokens: 1_000, maxAttempts: 1 } });
  assert.equal(admissionVerdict(rules, tiny, CLEAR, IDLE).ruleId, 'small');
  // At a rule's own limits it still covers; one above, it does not.
  assert.equal(admissionVerdict(rules, draft(['docs/a.md'], { budget: { maxTokens: 50_000, maxAttempts: 3 } }), CLEAR, IDLE).verdict, 'allow');
  for (const [order, why] of [
    [draft(['docs/a.md'], { budget: { maxTokens: 50_001, maxAttempts: 3 } }), /docs: the token limit of 50001 is above its 50000/],
    [draft(['docs/a.md'], { budget: { maxTokens: 50_000, maxAttempts: 4 } }), /docs: the attempt limit of 4 is above its 3/],
    [draft(['docs/a.md'], { budget: { maxTokens: null, maxAttempts: 1 } }), /docs: the order has no token limit, small: it does not grant workspace\.write/],
    [draft(['docs/a.md'], { budget: null }), /docs: the order has no token limit/],
    [draft(['docs/a.md', 'src/a.ts']), /docs: src\/a\.ts is outside its paths, small: it does not grant workspace\.write/],
    [draft(['docs/a.md'], { requiredCapabilities: ['workspace.write', 'network'] }), /docs: it does not grant network/],
  ] as const) {
    const refused = admissionVerdict(rules, order, CLEAR, IDLE);
    assert.equal(refused.verdict, 'escalate');
    assert.equal(refused.ruleId, null);
    assert.match(refused.reason, /^No admission rule covers the order \(/);
    assert.match(refused.reason, why);
  }
  assert.deepEqual(admissionVerdict(policyOf({ admission: [] }), draft(['docs/a.md']), CLEAR, IDLE), { verdict: 'escalate', ruleId: null, reason: 'The policy has no admission rule.' });
});

test('admission: the floor and the state of the checks come before every rule', () => {
  const rules = policyOf({ admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 }] });
  const ok = draft(['docs/a.md']);
  for (const [order, facts, why] of [
    [draft(['.vigivela/policy.json']), CLEAR, /^A deliverable \(\.vigivela\/policy\.json\) is the project's \.vigivela directory or lies in it\.$/],
    [draft(['.vigivela']), CLEAR, /is the project's \.vigivela directory or lies in it/],
    [ok, { ...CLEAR, restsOn: ['test/unit.sh'] }, /^The order may change what a check rests on: test\/unit\.sh\.$/],
    [ok, { ...CLEAR, problems: ['the check "unit" is no longer registered'] }, /^The draft does not fit the accepted checks: the check "unit" is no longer registered\.$/],
    [ok, { ...CLEAR, checksFileDiffers: true }, /^The checks file in the project is not the accepted one\.$/],
    [ok, { ...CLEAR, pipelines: ['.github/workflows/ci.yml'] }, /^The order may change what the service at the remote runs by itself: \.github\/workflows\/ci\.yml\.$/],
    [draft(['docs/a.md'], { baseline: null }), CLEAR, /^No baseline was taken for the draft\.$/],
    [draft(['docs/a.md'], { baseline: baselineOf(ok.criteria, { alreadyPassing: ['A'] }) }), CLEAR, /^Every tool criterion already passes now \(A\), so the checks would not show whether the work was done\.$/],
    [draft(['docs/a.md'], { baseline: baselineOf(ok.criteria, { uncheckedDeliverables: ['docs/a.md'] }) }), CLEAR, /^No check reads docs\/a\.md\.$/],
  ] as const) {
    const verdict = admissionVerdict(rules, order, facts, IDLE);
    assert.equal(verdict.verdict, 'escalate', why.source);
    assert.match(verdict.reason, why);
  }
  // A criterion that cannot be checked as written.
  const unverified = baselineOf(ok.criteria);
  (unverified.criteria[0] as { result: string }).result = 'unverified';
  assert.match(admissionVerdict(rules, draft(['docs/a.md'], { baseline: unverified }), CLEAR, IDLE).reason, /^A criterion cannot be checked as written: A\.$/);
  // Some criteria passing already is no objection: the others still show the work.
  const two = draft(['docs/a.md', 'docs/b.md']);
  assert.equal(admissionVerdict(rules, { ...two, baseline: baselineOf(two.criteria, { alreadyPassing: ['A'] }) }, CLEAR, IDLE).verdict, 'allow');
  // An order with no tool criterion at all has nothing that "already passes".
  assert.equal(admissionVerdict(rules, draft(['docs/a.md'], { baseline: baselineOf([]) }), CLEAR, IDLE).verdict, 'allow');
});

test('admission: where results are delivered by themselves, a procedure of the evaluator counts as a check, and the floor stays', () => {
  const alone: Rules = { ...parsePolicyValue(BY_ITSELF), digest: 'sha256:alone' };
  const kind = (over: object = {}): Criterion => ({ id: 'K', expected: 'It reads well', check: { kind: 'human', instructions: 'Read it.', procedure: 'Read docs/b.md and compare it with the request.', ...over } });
  const order = (extra: Criterion | null, baseline: Partial<Baseline> = {}): WorkOrder => {
    const base = draft(['docs/a.md', 'docs/b.md']);
    return { ...base, criteria: [base.criteria[0] as Criterion, ...(extra ? [extra] : [])], baseline: baselineOf([base.criteria[0] as Criterion], { uncheckedDeliverables: ['docs/b.md'], ...baseline }) };
  };
  assert.equal(admissionVerdict(alone, order(kind()), CLEAR, IDLE).verdict, 'allow', 'no program reads docs/b.md, the evaluator does');
  assert.equal(admissionVerdict(alone, order(kind(), { alreadyPassing: ['A'] }), CLEAR, IDLE).verdict, 'allow', 'what the programs check is there already, what the evaluator checks is not known');
  assert.match(admissionVerdict({ ...alone, deliversByItself: false }, order(kind()), CLEAR, IDLE).reason, /^No check reads docs\/b\.md\.$/, 'as before in every other project');
  // Nobody but a person can check it, or no procedure was agreed: that is no check.
  assert.match(admissionVerdict(alone, order(kind({ procedure: undefined })), CLEAR, IDLE).reason, /^No check reads/);
  assert.match(admissionVerdict(alone, order(kind({ needsPerson: { by: 'evaluator', reason: 'A phone.' } })), CLEAR, IDLE).reason, /^No check reads/);
  assert.match(admissionVerdict(alone, order(null), CLEAR, IDLE).reason, /^No check reads/);
  assert.match(admissionVerdict(alone, order(kind()), { ...CLEAR, pipelines: ['.github/workflows/ci.yml'] }, IDLE).reason, /runs by itself/);
});

test('admission: at a ceiling the order is a person\'s; exactly at it, the system\'s', () => {
  const rules = policyOf({ ceilings: { orderTokens: 20_000, dailyTokens: 100_000, ordersPerDay: 3 } });
  const order = draft(['docs/a.md']);
  assert.equal(admissionVerdict(rules, order, CLEAR, IDLE).verdict, 'allow', 'a token limit equal to the ceiling for one order');
  assert.match(admissionVerdict(rules, draft(['docs/a.md'], { budget: { maxTokens: 20_001, maxAttempts: 2 } }), CLEAR, IDLE).reason, /^The token limit of 20001 is above the ceiling for one order \(20000\)\.$/);

  assert.equal(admissionVerdict(rules, order, CLEAR, { ...IDLE, startedToday: 2 }).verdict, 'allow');
  assert.match(admissionVerdict(rules, order, CLEAR, { ...IDLE, startedToday: 3 }).reason, /^The system started 3 order\(s\) in the last 24 hours; the ceiling is 3\.$/);

  // Used + left to other orders the system started + what this order may still use.
  assert.equal(admissionVerdict(rules, order, CLEAR, { ...IDLE, usedToday: 50_000, committed: 30_000 }).verdict, 'allow', '50000 + 30000 + 20000 = 100000');
  assert.match(
    admissionVerdict(rules, order, CLEAR, { ...IDLE, usedToday: 50_001, committed: 30_000 }).reason,
    /^With this order the project could reach 100001 tokens in 24 hours \(50001 used, 30000 left to other orders the system started\); the ceiling is 100000\.$/,
  );
  // What this order already used is in `usedToday`, and is not counted twice.
  assert.equal(admissionVerdict(rules, order, CLEAR, { usedToday: 85_000, committed: 0, spent: 5_000, startedToday: 0 }).verdict, 'allow', '85000 + (20000 - 5000) = 100000');
  // More spent than the limit leaves nothing ahead, never a credit.
  assert.equal(admissionVerdict(rules, order, CLEAR, { usedToday: 100_000, committed: 0, spent: 25_000, startedToday: 0 }).verdict, 'allow');
  assert.equal(admissionVerdict(rules, order, CLEAR, { usedToday: 100_001, committed: 0, spent: 25_000, startedToday: 0 }).verdict, 'escalate', 'what it overspent is not given back to the day');

  // A policy with no gate in auto may have no ceilings: its conclusion in shadow says so.
  const shadow = admissionVerdict(policyOf({ ceilings: null }), order, CLEAR, { usedToday: 9e9, committed: 9e9, spent: 0, startedToday: 999 });
  assert.equal(shadow.verdict, 'allow');
  assert.doesNotMatch(shadow.reason, /ceilings/);

  // A policy that names no token limit (the basic policy since 2026-12-21): a rule without one covers an order without
  // one, the day's tokens are not counted, and the ceiling of orders a day still holds.
  const ANYWHERE = { id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: null, maxAttempts: 3 };
  const untokened = policyOf({ admission: [ANYWHERE], ceilings: { orderTokens: null, dailyTokens: null, ordersPerDay: 3 } });
  const unlimited = draft(['docs/a.md'], { budget: { maxTokens: null, maxAttempts: 2 } });
  assert.deepEqual(admissionVerdict(untokened, unlimited, CLEAR, { usedToday: 9e9, committed: 9e9, spent: 0, startedToday: 2 }), {
    verdict: 'allow',
    ruleId: 'anywhere',
    reason: 'Admission rule anywhere covers the order (1 deliverable(s), no token limit, 2 attempt(s)), inside the ceilings.',
  });
  assert.equal(admissionVerdict(untokened, draft(['docs/a.md'], { budget: { maxTokens: 9e9, maxAttempts: 2 } }), CLEAR, { ...IDLE, usedToday: 9e9 }).verdict, 'allow', 'an order with a limit of its own');
  assert.match(admissionVerdict(untokened, unlimited, CLEAR, { ...IDLE, startedToday: 3 }).reason, /^The system started 3 order\(s\) in the last 24 hours; the ceiling is 3\.$/);
  assert.match(admissionVerdict(untokened, draft(['docs/a.md'], { budget: { maxTokens: null, maxAttempts: 4 } }), CLEAR, IDLE).reason, /anywhere: the attempt limit of 4 is above its 3/);
  assert.match(admissionVerdict(policyOf({ admission: [ANYWHERE] }), draft(['docs/a.md'], { budget: null }), CLEAR, IDLE).reason, /anywhere: the order has no budget/);
  // Where the policy still names a token ceiling, the system decides only for an order with a token limit.
  for (const [ceilings, named] of [
    [{ orderTokens: 20_000, dailyTokens: null, ordersPerDay: 3 }, 'ceilings.orderTokens'],
    [{ orderTokens: null, dailyTokens: 100_000, ordersPerDay: 3 }, 'ceilings.dailyTokens'],
  ] as const) {
    const verdict = admissionVerdict(policyOf({ admission: [ANYWHERE], ceilings }), unlimited, CLEAR, IDLE);
    assert.deepEqual(verdict, { verdict: 'escalate', ruleId: null, reason: `The order has no token limit, and the policy bounds tokens (${named}).` });
  }
  // A token ceiling that is named still counts when the other is not.
  const daily = policyOf({ admission: [ANYWHERE], ceilings: { orderTokens: null, dailyTokens: 100_000, ordersPerDay: 3 } });
  assert.match(admissionVerdict(daily, order, CLEAR, { ...IDLE, usedToday: 80_001 }).reason, /the ceiling is 100000\.$/);
  assert.equal(admissionVerdict(daily, draft(['docs/a.md'], { budget: { maxTokens: 9e9, maxAttempts: 2 } }), CLEAR, IDLE).verdict, 'escalate', 'the day bounds an order of any size');
});

// --- The change gate ---------------------------------------------------------------

const NO_HISTORY: ChangeFacts = { ...CLEAR, obstacles: [], requests: 0, widenings: 0 };
// The current agreement, and the same with one more file and its criterion.
function widened(current: WorkOrder, path: string, over: Partial<WorkOrder> = {}): WorkOrder {
  const added = tool('Z', path);
  const criteria = [...current.criteria, added];
  return { ...current, revision: current.revision + 1, deliverables: [...current.deliverables, { path, description: `The file ${path}.` }], criteria, baseline: baselineOf(criteria), ...over };
}
const BOTH: WorkOrderField[] = ['deliverables', 'criteria'];

test('a change is the system\'s when everything agreed is still there and what is added lies inside the bounds', () => {
  const rules = policyOf();
  const current = draft(['docs/a.md']);
  const verdict = changeVerdict(rules, current, widened(current, 'docs/b.md'), BOTH, NO_HISTORY);
  assert.deepEqual(verdict, {
    verdict: 'allow',
    ruleId: 'docs',
    reason: 'An autonomous change: it adds docs/b.md and 1 criterion(s) and alters nothing agreed. Admission rule docs covers the widened order.',
  });
  // A criterion added with no new deliverable is a change the system may make too: it adds an obligation.
  const stricter = { ...current, revision: 2, criteria: [...current.criteria, tool('Z', 'docs/a.md')] };
  const more = changeVerdict(rules, current, { ...stricter, baseline: baselineOf(stricter.criteria) }, ['criteria'], NO_HISTORY);
  assert.equal(more.verdict, 'allow');
  assert.match(more.reason, /it adds no deliverable and 1 criterion\(s\)/);
  // Work may be under way: a criterion that passes already is no objection here.
  const underWay = widened(current, 'docs/b.md');
  assert.equal(changeVerdict(rules, current, { ...underWay, baseline: baselineOf(underWay.criteria, { alreadyPassing: ['A', 'Z'] }) }, BOTH, NO_HISTORY).verdict, 'allow');
});

test('of a request that rewords the agreement and adds to it, what it adds stands by itself, and every word agreed stays', () => {
  const current = draft(['docs/a.md', 'docs/b.md'], { constraints: ['Plain text.'], stopConditions: ['Stop at one page.'] });
  const added = { path: 'docs/c.md', description: 'The third.' };
  const asked: WorkOrder = {
    ...current,
    revision: 2,
    goal: 'Something else.',
    scope: 'More.',
    constraints: [],
    requiredCapabilities: ['workspace.write', 'network'],
    deliverables: [{ path: 'docs/a.md', description: 'Reworded.' }, added],
    criteria: [tool('A', 'docs/other.md'), tool('Z', 'docs/c.md')],
  };
  const fields: WorkOrderField[] = ['goal', 'scope', 'constraints', 'requiredCapabilities', ...BOTH];
  const found = additionsOf(current, asked, fields);
  assert.deepEqual(found?.kept, ['goal', 'scope', 'constraints', 'requiredCapabilities', ...BOTH]);
  assert.deepEqual(found?.proposed, { ...current, revision: 2, deliverables: [...current.deliverables, added], criteria: [...current.criteria, tool('Z', 'docs/c.md')] });
  // Only what is left as agreed is named: here the deliverables and criteria are added to and nothing of them is altered.
  assert.deepEqual(additionsOf(current, { ...widened(current, 'docs/c.md'), goal: 'Something else.' }, ['goal', ...BOTH])?.kept, ['goal']);
  // Nothing to set aside, nothing added, and what is a person's: the request stays the one that was made.
  assert.equal(additionsOf(current, widened(current, 'docs/c.md'), BOTH), null);
  assert.equal(additionsOf(current, { ...current, revision: 2, goal: 'Something else.' }, ['goal']), null);
  assert.equal(additionsOf(current, { ...asked, budget: { maxTokens: 30_000, maxAttempts: 9 } }, [...fields, 'budget']), null);
  assert.equal(additionsOf(current, asked, [...fields, 'replaces']), null);
});

test('a change that takes anything agreed away, or alters it, is a person\'s', () => {
  const rules = policyOf();
  const current = draft(['docs/a.md', 'docs/b.md'], { stopConditions: ['Stop at one page.'], constraints: ['Plain text.'] });
  const next = widened(current, 'docs/c.md');
  for (const [proposed, changed, why] of [
    [{ ...next, stopConditions: [] }, [...BOTH, 'stopConditions'], /^It changes stopConditions; the system may only add deliverables and criteria\.$/],
    [{ ...next, constraints: [] }, [...BOTH, 'constraints'], /^It changes constraints;/],
    [{ ...next, budget: { maxTokens: 30_000, maxAttempts: 2 } }, [...BOTH, 'budget'], /^It changes budget;/],
    [{ ...next, goal: 'Something else.', scope: 'More.' }, [...BOTH, 'goal', 'scope'], /^It changes goal, scope;/],
    [{ ...next, requiredCapabilities: ['workspace.write', 'network'] }, [...BOTH, 'requiredCapabilities'], /^It changes requiredCapabilities;/],
    [{ ...next, deliverables: next.deliverables.slice(1) }, BOTH, /^It removes or alters a deliverable of the agreement\.$/],
    [{ ...next, deliverables: next.deliverables.map((d, i) => (i === 0 ? { ...d, description: 'Reworded.' } : d)) }, BOTH, /^It removes or alters a deliverable of the agreement\.$/],
    [{ ...next, criteria: next.criteria.slice(1) }, BOTH, /^It removes or alters a criterion of the agreement: A\.$/],
    [{ ...next, criteria: next.criteria.map((c, i) => (i === 1 ? { ...c, expected: 'Roughly done.' } : c)) }, BOTH, /^It removes or alters a criterion of the agreement: B\.$/],
    [{ ...next, criteria: next.criteria.map((c, i) => (i === 0 ? tool('A', 'docs/other.md') : c)) }, BOTH, /^It removes or alters a criterion of the agreement: A\.$/],
  ] as const) {
    const verdict = changeVerdict(rules, current, proposed as WorkOrder, changed as WorkOrderField[], NO_HISTORY);
    assert.equal(verdict.verdict, 'escalate', why.source);
    assert.equal(verdict.ruleId, null);
    assert.match(verdict.reason, why);
  }
  // A point of an earlier order of the series is given up by the owner alone, also where nobody is asked otherwise.
  const old = { criterion: 'earlier:1:B', expected: 'b.txt is there', reason: 'Asked for.' };
  const less = { ...next, replaces: [old, { criterion: 'earlier:1:A', expected: 'Offline is not built.', reason: 'It is built now.' }] };
  assert.deepEqual(changeVerdict(rules, { ...current, replaces: [old] }, less, ['criteria', 'replaces'], NO_HISTORY), {
    verdict: 'escalate',
    ruleId: null,
    persons: true,
    reason: 'It gives up what earlier orders of its series were checked for: "Offline is not built" (It is built now).',
  });
  // A proposal that cannot be approved as it stands is never the system's.
  assert.match(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, obstacles: ['it lacks a budget'] }).reason, /^The proposal cannot be approved as it stands: it lacks a budget\.$/);
});

test('a change inside the structure is still a person\'s at the floor, beyond the bounds, past a cap, or when what is added cannot be checked', () => {
  const rules = policyOf({ admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 }] });
  const current = draft(['docs/a.md']);
  const next = widened(current, 'docs/b.md');
  const escalates = (verdict: { verdict: string; reason: string }, why: RegExp): void => {
    assert.equal(verdict.verdict, 'escalate', why.source);
    assert.match(verdict.reason, why);
  };
  // The floor.
  escalates(changeVerdict(rules, current, widened(current, '.vigivela/policy.json'), BOTH, NO_HISTORY), /^A deliverable \(\.vigivela\/policy\.json\) is the project's \.vigivela directory or lies in it\.$/);
  escalates(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, restsOn: ['test/unit.sh'] }), /^The order may change what a check rests on: test\/unit\.sh\.$/);
  escalates(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, checksFileDiffers: true }), /^The checks file in the project is not the accepted one\.$/);
  // The bounds.
  escalates(changeVerdict(rules, current, widened(current, 'src/a.ts'), BOTH, NO_HISTORY), /^src\/a\.ts is outside what the policy lets an order widen to\.$/);
  // The caps: at the cap, a person; one below, the system.
  assert.equal(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, requests: 2, widenings: 1 }).verdict, 'allow');
  escalates(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, requests: 3 }), /^The order has made 3 change request\(s\) before this one; the cap is 3\.$/);
  escalates(changeVerdict(rules, current, next, BOTH, { ...NO_HISTORY, widenings: 2 }), /^The system has changed this order's agreement 2 time\(s\) by itself; the cap is 2\.$/);
  // With no change rule, the caps are 0 and nothing is inside the bounds.
  escalates(changeVerdict({ ...rules, change: { widenWithin: [], widenBeside: false, maxWidenings: 0, maxRequests: 0, arbiter: false } }, current, next, BOTH, NO_HISTORY), /^docs\/b\.md is outside what the policy lets an order widen to\.$/);
  // What is added must be checkable.
  escalates(changeVerdict(rules, current, { ...next, baseline: null }, BOTH, NO_HISTORY), /^No baseline was taken for the proposed revision\.$/);
  escalates(changeVerdict(rules, current, { ...next, baseline: baselineOf(next.criteria, { uncheckedDeliverables: ['docs/b.md'] }) }, BOTH, NO_HISTORY), /^No check reads the added docs\/b\.md\.$/);
  // A deliverable of the earlier agreement that no check reads was a person's to accept then; it is not held against the change.
  assert.equal(changeVerdict(rules, current, { ...next, baseline: baselineOf(next.criteria, { uncheckedDeliverables: ['docs/a.md'] }) }, BOTH, NO_HISTORY).verdict, 'allow');
  const unverified = baselineOf(next.criteria);
  (unverified.criteria[1] as { result: string }).result = 'unverified';
  escalates(changeVerdict(rules, current, { ...next, baseline: unverified }, BOTH, NO_HISTORY), /^A criterion cannot be checked as written: Z\.$/);
  // The widened order must pass the same admission as a new one.
  const narrow = policyOf({ admission: [{ id: 'one', writes: ['docs/a.md'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 }] });
  escalates(changeVerdict(narrow, current, next, BOTH, NO_HISTORY), /^No admission rule covers the order \(one: docs\/b\.md is outside its paths\)\.$/);
  escalates(changeVerdict({ ...rules, ceilings: { orderTokens: 10_000, dailyTokens: 1, ordersPerDay: 1 } }, current, next, BOTH, NO_HISTORY), /^The token limit of 20000 is above the ceiling for one order \(10000\)\.$/);
  // An order without a token limit widens by itself only under a policy that names no token limit (the basic policy
  // since 2026-12-21); a rule or a ceiling that names one leaves the change to a person, as before.
  const unlimited = draft(['docs/a.md'], { budget: { maxTokens: null, maxAttempts: 2 } });
  const unlimitedNext = widened(unlimited, 'docs/b.md');
  const anywhere = { id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: null, maxAttempts: 3 };
  assert.equal(changeVerdict(policyOf({ admission: [anywhere], ceilings: { orderTokens: null, dailyTokens: null, ordersPerDay: 1 } }), unlimited, unlimitedNext, BOTH, NO_HISTORY).verdict, 'allow');
  escalates(changeVerdict(rules, unlimited, unlimitedNext, BOTH, NO_HISTORY), /^No admission rule covers the order \(all: the order has no token limit\)\.$/);
  escalates(changeVerdict(policyOf({ admission: [anywhere] }), unlimited, unlimitedNext, BOTH, NO_HISTORY), /^The order has no token limit, and the policy bounds tokens \(ceilings\.orderTokens\)\.$/);
});

test('widening beside what an order delivers: the same directory or inside a delivered directory, and never the project root', () => {
  const rules = policyOf({
    admission: [{ id: 'all', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 }],
    change: { widenWithin: [], widenBeside: true, maxWidenings: 3, maxRequests: 6, arbiter: false },
  });
  const nested = draft(['src/lib/a.ts']);
  for (const [path, allowed] of [
    ['src/lib/b.ts', true],
    ['src/lib/deep/b.ts', false],
    ['src/b.ts', false],
    ['docs/b.md', false],
    ['b.ts', false],
  ] as const) {
    assert.equal(changeVerdict(rules, nested, widened(nested, path), BOTH, NO_HISTORY).verdict, allowed ? 'allow' : 'escalate', path);
  }
  // A deliverable that is a directory: everything under it is beside it.
  const folder = draft(['site']);
  assert.equal(changeVerdict(rules, folder, widened(folder, 'site/pages/deep/index.html'), BOTH, NO_HISTORY).verdict, 'allow');
  // An order that delivers a file at the project root may not take the whole root with it.
  const root = draft(['result.txt']);
  assert.equal(changeVerdict(rules, root, widened(root, 'other.txt'), BOTH, NO_HISTORY).verdict, 'escalate');
  assert.match(changeVerdict(rules, root, widened(root, 'other.txt'), BOTH, NO_HISTORY).reason, /^other\.txt is outside what the policy lets an order widen to\.$/);
  // Without widenBeside the same change is a person's.
  assert.equal(changeVerdict({ ...rules, change: { ...rules.change, widenBeside: false } }, nested, widened(nested, 'src/lib/b.ts'), BOTH, NO_HISTORY).verdict, 'escalate');
});

// --- The store ---------------------------------------------------------------------

let dir: string;
let db: Database;
const ORDERS = ['ord_a', 'ord_b', 'ord_c', 'ord_d'] as OrderId[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vgv-policy-'));
  db = openDatabase(join(dir, 'vigivela.db'));
  transaction(db, () => {
    insertProject(db, PROJECT, dir, T(0));
    insertProject(db, 'prj_other' as ProjectId, `${dir}/other`, T(0));
    for (const [i, orderId] of [...ORDERS, 'ord_elsewhere' as OrderId].entries()) {
      insertOrder(db, {
        orderId,
        projectId: orderId === 'ord_elsewhere' ? ('prj_other' as ProjectId) : PROJECT,
        revision: 1,
        stateVersion: 1,
        state: 'running',
        sourceKind: 'direct',
        sourceInterface: 'cli',
        requester: null,
        originalRequest: `Do ${i}`,
        createdAt: T(0),
        updatedAt: T(0),
      });
    }
  });
});

afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the policy in force is the latest one the owner accepted, for that project', () => {
  assert.equal(latestPolicySet(db, PROJECT), undefined);
  const rules = policyOf();
  const { digest: _digest, ...stored } = rules;
  insertPolicySet(db, 'pol_1', PROJECT, { source: 'basic', path: BASIC_POLICY.path, digest: BASIC_POLICY.digest, rules: BASIC_POLICY.rules, acceptedBy: 'person:a', acceptedAt: T(1) });
  insertPolicySet(db, 'pol_2', PROJECT, { source: 'file', path: '.vigivela/policy.json', digest: 'sha256:two', rules: stored, acceptedBy: 'person:b', acceptedAt: T(1) });
  assert.deepEqual(latestPolicySet(db, PROJECT), { source: 'file', path: '.vigivela/policy.json', digest: 'sha256:two', rules: stored, acceptedBy: 'person:b', acceptedAt: T(1) });
  assert.equal(latestPolicySet(db, 'prj_other'), undefined);
});

const conclusion = (id: string, orderId: string, over: Record<string, unknown> = {}) => ({
  decisionId: id,
  projectId: PROJECT,
  orderId: orderId as OrderId,
  revision: 1,
  gate: 'start' as const,
  mode: 'shadow' as const,
  decider: 'rule',
  verdict: 'allow' as const,
  reason: 'Covered.',
  policyDigest: 'sha256:policy',
  ruleId: 'docs' as string | null,
  stateVersion: 3 as number | null,
  decidedAt: T(10),
  ...over,
});

test('a person\'s command is written beside what the rules concluded, and agrees only where the service would have acted', () => {
  insertSystemDecision(db, conclusion('sdc_1', 'ord_a'));
  insertSystemDecision(db, conclusion('sdc_2', 'ord_b'));
  insertSystemDecision(db, conclusion('sdc_3', 'ord_c', { verdict: 'escalate', ruleId: null }));
  insertSystemDecision(db, conclusion('sdc_4', 'ord_d', { mode: 'auto', verdict: 'escalate', ruleId: null }));
  insertSystemDecision(db, conclusion('sdc_5', 'ord_a', { gate: 'change', stateVersion: 7, decidedAt: T(20) }));
  insertSystemDecision(db, conclusion('sdc_6', 'ord_a', { gate: 'resume', stateVersion: 9, decidedAt: T(30), ruleId: null }));
  insertSystemDecision(db, conclusion('sdc_7', 'ord_b', { mode: 'auto', stateVersion: null, decidedAt: T(40) }));
  // The rules allowed it in `auto` and a person was asked all the same (no executor to run it).
  insertSystemDecision(db, conclusion('sdc_9', 'ord_d', { mode: 'auto', stateVersion: 20, decidedAt: T(45) }));

  // A decision on another version of the order is not this gate's.
  recordPersonDecision(db, 'ord_a', 4, 'approve', 'person:p', T(11));
  assert.equal(listSystemDecisions(db, 'ord_a')[0]?.personCommand, null);

  recordPersonDecision(db, 'ord_a', 3, 'approve', 'person:p', T(11));
  recordPersonDecision(db, 'ord_b', 3, 'cancel', 'person:p', T(12));
  recordPersonDecision(db, 'ord_c', 3, 'approve', 'person:p', T(13));
  recordPersonDecision(db, 'ord_d', 3, 'approve', 'person:p', T(14));
  recordPersonDecision(db, 'ord_a', 7, 'return', 'person:p', T(21));
  recordPersonDecision(db, 'ord_a', 9, 'retry', 'person:p', T(31));
  const of = (orderId: string): unknown[] => listSystemDecisions(db, orderId).map((d) => [d.gate, d.mode, d.verdict, d.personCommand, d.personActor, d.personAt, d.agreed]);
  assert.deepEqual(of('ord_a'), [
    ['start', 'shadow', 'allow', 'approve', 'person:p', T(11), true],
    ['change', 'shadow', 'allow', 'return', 'person:p', T(21), false],
    ['resume', 'shadow', 'allow', 'retry', 'person:p', T(31), true],
  ]);
  assert.deepEqual(of('ord_b'), [
    ['start', 'shadow', 'allow', 'cancel', 'person:p', T(12), false],
    // What the service decided by itself waits for nobody.
    ['start', 'auto', 'allow', null, null, null, null],
  ]);
  // Where the rules asked for a person there is nothing to agree with.
  assert.deepEqual(of('ord_c'), [['start', 'shadow', 'escalate', 'approve', 'person:p', T(13), null]]);
  // Agreement is counted for conclusions in shadow only.
  recordPersonDecision(db, 'ord_d', 20, 'approve', 'person:p', T(46));
  assert.deepEqual(of('ord_d'), [
    ['start', 'auto', 'escalate', 'approve', 'person:p', T(14), null],
    ['start', 'auto', 'allow', 'approve', 'person:p', T(46), null],
  ]);
  // A later command on the same version does not rewrite the first.
  recordPersonDecision(db, 'ord_a', 3, 'cancel', 'person:q', T(50));
  assert.deepEqual(of('ord_a')[0], ['start', 'shadow', 'allow', 'approve', 'person:p', T(11), true]);

  assert.deepEqual(shadowCounts(db, PROJECT), [
    { gate: 'change', decided: 1, agreed: 0, escalated: 0, waiting: 0 },
    { gate: 'resume', decided: 1, agreed: 1, escalated: 0, waiting: 0 },
    { gate: 'start', decided: 2, agreed: 1, escalated: 1, waiting: 0 },
  ]);
  insertSystemDecision(db, conclusion('sdc_8', 'ord_c', { stateVersion: 12, decidedAt: T(60) }));
  assert.deepEqual(shadowCounts(db, PROJECT).at(-1), { gate: 'start', decided: 2, agreed: 1, escalated: 1, waiting: 1 });
  assert.deepEqual(shadowCounts(db, 'prj_other'), []);

  // What the service did by itself, an order and a gate at a time.
  assert.equal(countAllowed(db, 'ord_b', 'start'), 1);
  assert.equal(countAllowed(db, 'ord_a', 'start'), 0, 'a conclusion in shadow is not a decision of the service');
  assert.equal(countAllowed(db, 'ord_b', 'change'), 0);
});

test('orders the service started in the last 24 hours are counted once each, from the moment given', () => {
  insertSystemDecision(db, conclusion('sdc_1', 'ord_a', { mode: 'auto', stateVersion: null, decidedAt: T(100) }));
  insertSystemDecision(db, conclusion('sdc_2', 'ord_a', { mode: 'auto', stateVersion: null, decidedAt: T(200), gate: 'change' }));
  insertSystemDecision(db, conclusion('sdc_3', 'ord_b', { mode: 'auto', stateVersion: null, decidedAt: T(300) }));
  // An order counts once, however many records of its start there are.
  insertSystemDecision(db, conclusion('sdc_7', 'ord_b', { mode: 'auto', stateVersion: null, decidedAt: T(300), revision: 2 }));
  insertSystemDecision(db, conclusion('sdc_4', 'ord_c', { mode: 'shadow', decidedAt: T(300) }));
  insertSystemDecision(db, conclusion('sdc_5', 'ord_d', { mode: 'auto', verdict: 'escalate', ruleId: null, decidedAt: T(300) }));
  insertSystemDecision(db, { ...conclusion('sdc_6', 'ord_elsewhere', { mode: 'auto', stateVersion: null, decidedAt: T(300) }), projectId: 'prj_other' as ProjectId });
  assert.equal(ordersStartedSince(db, PROJECT, T(0)), 2);
  assert.equal(ordersStartedSince(db, PROJECT, T(100)), 2, 'the moment itself is inside');
  assert.equal(ordersStartedSince(db, PROJECT, T(101)), 1);
  assert.equal(ordersStartedSince(db, PROJECT, T(301)), 0);
  assert.equal(ordersStartedSince(db, 'prj_other', T(0)), 1);
});

const usage = (orderId: string, callId: string, at: string, tokens: { total?: number; input?: number; output?: number }): void => {
  db.query('INSERT INTO usage_records (order_id, call_id, attempt_id, phase, source, input_tokens, output_tokens, total_tokens, recorded_at) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?)').run(
    orderId,
    callId,
    'execution',
    'test',
    tokens.input ?? null,
    tokens.output ?? null,
    tokens.total ?? null,
    at,
  );
};
const grantOf = (id: string, policy: Authorization['policy'], maxTokens: number | null): Authorization => ({
  authorizationId: id,
  revision: 1,
  actor: policy === 'standing_policy' ? 'service' : 'person:test',
  policy,
  policyDigest: policy === 'standing_policy' ? 'sha256:policy' : null,
  ruleId: policy === 'standing_policy' ? 'docs' : null,
  executor: 'scripted',
  grantedCapabilities: ['workspace.write'],
  limits: { maxTokens, maxAttempts: 2 },
  grantedAt: T(0),
  revokedAt: null,
  revokeReason: null,
});

test('what counts against the daily ceiling: known tokens since a moment, and what open orders on a grant by rule may still spend', () => {
  usage('ord_a', 'c1', T(100), { total: 1_000 });
  usage('ord_a', 'c2', T(200), { input: 300, output: 200 });
  usage('ord_a', 'c3', T(200), { input: 999 }); // Only one side known: nothing is known of the total.
  usage('ord_a', 'c4', T(200), {});
  usage('ord_b', 'c1', T(300), { total: 4_000, input: 1, output: 1 }); // The provider's total wins.
  usage('ord_elsewhere', 'c1', T(300), { total: 70_000 });
  assert.equal(projectTokensSince(db, PROJECT, T(0)), 5_500);
  assert.equal(projectTokensSince(db, PROJECT, T(200)), 4_500, 'the moment itself is inside');
  assert.equal(projectTokensSince(db, PROJECT, T(301)), 0);
  assert.equal(projectTokensSince(db, 'prj_other', T(0)), 70_000);

  // ord_a: by rule, 20000 less 1500 used. ord_b: approved by a person. ord_c: by rule with no token limit. ord_d: by rule, nothing used.
  insertAuthorization(db, 'ord_a', grantOf('auth_a', 'standing_policy', 20_000));
  insertAuthorization(db, 'ord_b', grantOf('auth_b', 'explicit_approval', 20_000));
  insertAuthorization(db, 'ord_c', grantOf('auth_c', 'standing_policy', null));
  insertAuthorization(db, 'ord_d', grantOf('auth_d', 'standing_policy', 30_000));
  insertAuthorization(db, 'ord_elsewhere', grantOf('auth_e', 'standing_policy', 90_000));
  assert.equal(standingCommitment(db, PROJECT, 'ord_none'), 18_500 + 30_000);
  assert.equal(standingCommitment(db, PROJECT, 'ord_d'), 18_500, 'the order being decided is left out');
  assert.equal(standingCommitment(db, 'prj_other', 'ord_none'), 20_000);
  // An order that used more than its limit commits nothing more, never less than nothing.
  usage('ord_a', 'c9', T(400), { total: 50_000 });
  assert.equal(standingCommitment(db, PROJECT, 'ord_none'), 30_000);
  // A closed order commits nothing; nor does one whose grant was revoked.
  db.query("UPDATE orders SET state = 'closed' WHERE order_id = 'ord_d'").run();
  assert.equal(standingCommitment(db, PROJECT, 'ord_none'), 0);
  db.query("UPDATE orders SET state = 'running' WHERE order_id = 'ord_d'").run();
  revokeAuthorization(db, 'auth_d', 'Stopped.', T(500));
  assert.equal(standingCommitment(db, PROJECT, 'ord_none'), 0);
});


// --- The resolver and the extension of a budget: the policy file --------------------------

test('the resolver and the budget extension are off unless the policy gives them, and each field is read strictly', () => {
  const limits = (value: unknown, gates: Record<string, string> = {}) => parsePolicyValue({ schemaVersion: 1, gates, ceilings: CEILINGS, limits: value }).limits;
  assert.equal(limits({}).resolutionRuns, 0);
  assert.equal(limits({}).resolutionShare, 0.2);
  assert.equal(limits({}).budgetExtension, null);
  assert.equal(limits({ resolutionRuns: 0 }).resolutionRuns, 0);
  assert.equal(limits({ resolutionRuns: 3 }).resolutionRuns, 3);
  assert.equal(limits({ resolutionShare: 1 }).resolutionShare, 1);
  assert.equal(limits({ resolutionShare: 0.05 }).resolutionShare, 0.05);
  assert.equal(limits({ budgetExtension: null }).budgetExtension, null);
  assert.deepEqual(limits({ budgetExtension: { times: 1, factor: 1 } }).budgetExtension, { times: 1, factor: 1 });
  assert.deepEqual(limits({ budgetExtension: { times: 4, factor: 0.25 } }).budgetExtension, { times: 4, factor: 0.25 });

  for (const [value, message] of [
    [{ resolutionRuns: -1 }, /limits\.resolutionRuns must be a whole number of at least 0/],
    [{ resolutionRuns: 1.5 }, /limits\.resolutionRuns must be a whole number of at least 0/],
    [{ resolutionRuns: '2' }, /limits\.resolutionRuns must be a whole number of at least 0/],
    [{ resolutionShare: 0 }, /limits\.resolutionShare must be a number above 0 and at most 1/],
    [{ resolutionShare: 1.01 }, /limits\.resolutionShare must be a number above 0 and at most 1/],
    [{ budgetExtension: 2 }, /limits\.budgetExtension must be an object with "times" and "factor"/],
    [{ budgetExtension: { times: 0, factor: 0.5 } }, /limits\.budgetExtension\.times must be a whole number of at least 1/],
    [{ budgetExtension: { times: 1.5, factor: 0.5 } }, /limits\.budgetExtension\.times must be a whole number of at least 1/],
    [{ budgetExtension: { times: 1 } }, /limits\.budgetExtension\.factor must be a number above 0 and at most 1/],
    [{ budgetExtension: { times: 1, factor: 0 } }, /limits\.budgetExtension\.factor must be a number above 0 and at most 1/],
    [{ budgetExtension: { times: 1, factor: 1.5 } }, /limits\.budgetExtension\.factor must be a number above 0 and at most 1/],
    [{ budgetExtension: { times: 1, factor: 0.5, cap: 3 } }, /limits\.budgetExtension has unknown field "cap"/],
  ] as const) {
    assert.throws(() => limits(value), (error) => error instanceof PolicyFileError && message.test(error.message), JSON.stringify(value));
  }
});

test('the unblock gate is the system\'s only where the resolver may be asked, and needs ceilings like any other gate in auto', () => {
  for (const mode of ['shadow', 'auto']) {
    assert.throws(
      () => parsePolicyValue({ schemaVersion: 1, gates: { unblock: mode }, ceilings: CEILINGS }),
      (error) => error instanceof PolicyFileError && error.message.includes(`gates.unblock is "${mode}", so limits.resolutionRuns must be at least 1`),
    );
    assert.throws(
      () => parsePolicyValue({ schemaVersion: 1, gates: { unblock: mode }, limits: { resolutionRuns: 0 }, ceilings: CEILINGS }),
      (error) => error instanceof PolicyFileError && error.message.includes('limits.resolutionRuns'),
    );
  }
  assert.equal(parsePolicyValue({ schemaVersion: 1, gates: { unblock: 'shadow' }, limits: { resolutionRuns: 1 } }).gates.unblock, 'shadow');
  assert.equal(parsePolicyValue({ schemaVersion: 1, gates: { unblock: 'auto' }, limits: { resolutionRuns: 2 }, ceilings: CEILINGS }).gates.unblock, 'auto');
  assert.throws(
    () => parsePolicyValue({ schemaVersion: 1, gates: { unblock: 'auto' }, limits: { resolutionRuns: 2 } }),
    (error) => error instanceof PolicyFileError && error.message.includes('gates.unblock is "auto", so "ceilings" must give'),
  );
  // `accept` needs the evaluator's leave.
  assert.throws(() => parsePolicyValue({ schemaVersion: 1, gates: { accept: 'auto' }, limits: { resolutionRuns: 2 }, ceilings: CEILINGS }), (error) => error instanceof PolicyFileError && error.message.includes('gates.accept is "auto", so acceptance.evaluatorMayJudge must be true'));
  // `clarify` is as `unblock`: shadow or auto only with a run for the resolver.
  assert.equal(parsePolicyValue({ schemaVersion: 1, gates: { clarify: 'shadow' }, limits: { resolutionRuns: 1 } }).gates.clarify, 'shadow');
  assert.equal(parsePolicyValue({ schemaVersion: 1, gates: { clarify: 'auto' }, limits: { resolutionRuns: 2 }, ceilings: CEILINGS }).gates.clarify, 'auto');
  assert.throws(() => parsePolicyValue({ schemaVersion: 1, gates: { clarify: 'auto' }, ceilings: CEILINGS }), (error) => error instanceof PolicyFileError && error.message.includes('gates.clarify is "auto", so limits.resolutionRuns must be at least 1'));
});

test('rules stored by an earlier version are read with the new fields at their defaults, and the basic policy of this version sets only the two limits of its roles', () => {
  const stored = parsePolicyValue({ schemaVersion: 1, limits: { reviewRounds: 5 } });
  // As an earlier version stored them: no resolver, no extension.
  const { negotiationRounds: _rounds, resolutionRuns: _runs, resolutionShare: _share, budgetExtension: _extension, ...earlier } = stored.limits;
  const old = { ...stored, limits: earlier as never };
  transaction(db, () => insertPolicySet(db, 'set_old', PROJECT, { source: 'file', path: '.vigivela/policy.json', digest: 'sha256:old', rules: old, acceptedBy: 'person:test', acceptedAt: T(1) }));
  assert.deepEqual(latestPolicySet(db, PROJECT)?.rules.limits, { ...DEFAULT_LIMITS, reviewRounds: 5 });
  assert.deepEqual(completeRules(old).limits, { ...DEFAULT_LIMITS, reviewRounds: 5 });
  assert.deepEqual(BASIC_POLICY.rules.limits, { ...DEFAULT_LIMITS, negotiationRounds: 2, resolutionRuns: 2, reviewRounds: 5, noProgress: 'last_step' });
});

// --- The extension of a used-up budget -----------------------------------------------------

const EXTENDING = (over: Partial<PolicyRules['limits']> = {}, gates: Record<string, string> = { change: 'auto' }): Rules => ({
  ...parsePolicyValue({ schemaVersion: 1, gates, ceilings: CEILINGS, limits: { budgetExtension: { times: 2, factor: 0.5 }, ...over } }),
  digest: 'sha256:policy',
});
const extensionFacts = (over: Partial<ExtensionFacts> = {}): ExtensionFacts => ({
  ...CLEAR,
  rules: EXTENDING(),
  wallInForce: true,
  current: draft(['docs/a.md'], { budget: { maxTokens: 20_000, maxAttempts: 2 } }),
  ran: 'attempts',
  extended: 0,
  review: 2,
  gained: ['A'],
  spend: IDLE,
  ...over,
});

test('the budget is extended once inside the ceilings while the work gains criteria: by the share, rounded up, at least one attempt', () => {
  assert.deepEqual(extensionVerdict(extensionFacts()), {
    verdict: 'allow',
    ruleId: null,
    budget: { maxTokens: 30_000, maxAttempts: 3 },
    reason:
      'The budget is extended (1 of 2): review 2 gained A, and the attempt limit of 2 is used up. From 20000 tokens and 2 attempt(s) to 30000 and 3, inside the ceiling for one order (100000).',
  });
  // Tokens ran out: the sentence says so; the second extension is counted as such.
  const second = extensionVerdict(extensionFacts({ ran: 'tokens', extended: 1, gained: ['A', 'B'] }));
  assert.equal(second.verdict, 'allow');
  assert.match(second.reason, /^The budget is extended \(2 of 2\): review 2 gained A, B, and the token budget of 20000 is used up\. From 20000 tokens and 2 attempt\(s\) to 30000 and 3,/);
  // Attempts: ceil(attempts x factor), and never less than one.
  const four = extensionVerdict(extensionFacts({ current: draft(['docs/a.md'], { budget: { maxTokens: 20_000, maxAttempts: 5 } }) }));
  assert.equal(four.verdict === 'allow' && four.budget.maxAttempts, 5 + 3);
  const one = extensionVerdict(extensionFacts({ rules: EXTENDING({ budgetExtension: { times: 1, factor: 0.1 } }), current: draft(['docs/a.md'], { budget: { maxTokens: 20_000, maxAttempts: 2 } }) }));
  assert.equal(one.verdict === 'allow' && one.budget.maxAttempts, 3);
  assert.equal(one.verdict === 'allow' && one.budget.maxTokens, 22_000);
  // The tokens never pass the ceiling for one order.
  const capped = extensionVerdict(extensionFacts({ current: draft(['docs/a.md'], { budget: { maxTokens: 80_000, maxAttempts: 2 } }) }));
  assert.equal(capped.verdict === 'allow' && capped.budget.maxTokens, 100_000);
});

test('the extension is a person\'s, with the reason, where the gate, the rule, the gain, the floor or a ceiling say so', () => {
  const said = (over: Partial<ExtensionFacts>): string => {
    const verdict = extensionVerdict(extensionFacts(over));
    assert.equal(verdict.verdict, 'escalate', JSON.stringify(verdict));
    return verdict.reason;
  };
  assert.equal(said({ rules: null }), 'The budget of the agreement is used up. No rules are in force that could extend it. A person decides.');
  assert.equal(said({ wallInForce: false }), "The budget of the agreement is used up. The change gate is a person's here: no wall is in force. A person decides.");
  assert.equal(said({ rules: EXTENDING({}, {}) }), "The budget of the agreement is used up. The change gate is a person's under the accepted policy. A person decides.");
  assert.equal(said({ rules: EXTENDING({}, { change: 'shadow' }) }), "The budget of the agreement is used up. The change gate is a person's under the accepted policy. A person decides.");
  assert.equal(said({ rules: EXTENDING({ budgetExtension: null }) }), 'The budget of the agreement is used up. The accepted policy has no rule to extend it (limits.budgetExtension). A person decides.');
  assert.equal(said({ extended: 2 }), 'The budget was extended 2 time(s) for this order, which is the cap (limits.budgetExtension.times). A person decides.');
  assert.equal(said({ gained: [], review: 3 }), 'The budget is not extended by the rule: review 3 passed no criterion that the review before it did not. A person decides.');
  assert.match(said({ current: draft(['.vigivela/policy.json']) }), /^A deliverable \(\.vigivela\/policy\.json\) is the project's \.vigivela directory or lies in it\. A person decides\.$/);
  assert.match(said({ restsOn: ['check build'] }), /^The order may change what a check rests on: check build\. A person decides\.$/);
  // No token limit; a limit that cannot rise; the day's ceiling.
  assert.equal(said({ current: draft(['docs/a.md'], { budget: { maxTokens: null, maxAttempts: 2 } }) }), 'The order has no token limit, so the system does not extend its budget. A person decides.');
  assert.equal(said({ ran: 'tokens', current: draft(['docs/a.md'], { budget: { maxTokens: 100_000, maxAttempts: 2 } }) }), 'The token limit of 100000 cannot rise: the ceiling for one order is 100000. A person decides.');
  assert.match(said({ spend: { ...IDLE, usedToday: 480_000, spent: 5_000 } }), /^With the extension the project could reach 505000 tokens in 24 hours \(480000 used, 0 left to other orders the system started\); the ceiling is 500000\. A person decides\.$/);
  // At the ceiling, with only attempts used up, the extra attempt is still allowed.
  assert.equal(extensionVerdict(extensionFacts({ current: draft(['docs/a.md'], { budget: { maxTokens: 100_000, maxAttempts: 2 } }) })).verdict, 'allow');
});

// --- The contract before work -------------------------------------------------------------

test('limits.negotiationRounds is off by default, accepts a whole number of at least 0, and is refused otherwise', () => {
  const limits = (value: unknown) => parsePolicyValue({ schemaVersion: 1, ceilings: CEILINGS, limits: value }).limits;
  assert.equal(limits({}).negotiationRounds, 0);
  assert.equal(limits({ negotiationRounds: 0 }).negotiationRounds, 0);
  assert.equal(limits({ negotiationRounds: 3 }).negotiationRounds, 3);
  for (const value of [-1, 1.5, '2', null]) {
    assert.throws(
      () => limits({ negotiationRounds: value }),
      (error) => error instanceof PolicyFileError && /limits\.negotiationRounds must be a whole number of at least 0/.test(error.message),
      JSON.stringify(value),
    );
  }
  assert.equal(BASIC_POLICY.rules.limits.negotiationRounds, 2);
});

test('after negotiation an allow stands only with the evaluator\'s agreement; a verdict that is already a person\'s keeps its reason', () => {
  const allow = { verdict: 'allow', reason: 'Admission rule r covers the order.', ruleId: 'r' } as const;
  const person = { verdict: 'escalate', reason: 'No admission rule covers the order.', ruleId: null } as const;
  const agreed = { agreed: true, round: 2, rounds: 3 } as const;
  const none = { agreed: false, sentence: 'The evaluator still objects after 2 round(s): criteria: Name the file.' } as const;
  // Negotiation off: nothing changes, whatever was asked.
  assert.deepEqual(negotiatedVerdict(allow, 0, null), allow);
  assert.deepEqual(negotiatedVerdict(allow, 0, none), allow);
  assert.deepEqual(negotiatedVerdict(allow, 2, null), allow);
  assert.deepEqual(negotiatedVerdict(allow, 3, agreed), { ...allow, reason: 'Admission rule r covers the order. The evaluator agreed to the contract (round 2 of 3).' });
  assert.deepEqual(negotiatedVerdict(allow, 3, none), { verdict: 'escalate', ruleId: null, reason: 'The evaluator did not agree to the contract: The evaluator still objects after 2 round(s): criteria: Name the file.' });
  assert.deepEqual(negotiatedVerdict(person, 3, agreed), person);
  assert.deepEqual(negotiatedVerdict(person, 3, none), person);
  // What gives up a point of an earlier order starts by itself only where the evaluator read that the request means it.
  const words = 'It gives up "a.txt says A".';
  assert.equal(negotiatedVerdict(allow, 3, agreed, words).verdict, 'allow');
  for (const [rounds, asked] of [[0, null], [3, none]] as const) assert.deepEqual(negotiatedVerdict(allow, rounds, asked, words), { verdict: 'escalate', ruleId: null, reason: words, persons: true });
});

// --- The evaluator at the accept gate -------------------------------------------------------

test('acceptance: both flags are off by default, take true or false, accept no other key, and the run flag needs the judge flag', () => {
  const acceptance = (value: unknown) => parsePolicyValue({ schemaVersion: 1, acceptance: value }).acceptance;
  assert.deepEqual(parsePolicyValue({ schemaVersion: 1 }).acceptance, { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null });
  assert.deepEqual(DEFAULT_ACCEPTANCE, { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null });
  assert.deepEqual(acceptance({}), { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null });
  assert.deepEqual(acceptance({ evaluatorMayJudge: true }), { evaluatorMayJudge: true, evaluatorMayRun: false, auditSample: 0, secondLookModel: null });
  assert.deepEqual(acceptance({ evaluatorMayJudge: true, evaluatorMayRun: true }), { evaluatorMayJudge: true, evaluatorMayRun: true, auditSample: 0, secondLookModel: null });
  assert.deepEqual(acceptance({ evaluatorMayJudge: false, evaluatorMayRun: false }), { evaluatorMayJudge: false, evaluatorMayRun: false, auditSample: 0, secondLookModel: null });
  for (const [value, message] of [
    [[], /"acceptance" must be an object/],
    ['yes', /"acceptance" must be an object/],
    [{ evaluatorMayJudge: 'yes' }, /acceptance\.evaluatorMayJudge must be true or false/],
    [{ evaluatorMayJudge: true, evaluatorMayRun: 1 }, /acceptance\.evaluatorMayRun must be true or false/],
    [{ evaluatorMayRun: true }, /acceptance\.evaluatorMayRun needs acceptance\.evaluatorMayJudge/],
    [{ evaluatorMayJudge: false, evaluatorMayRun: true }, /acceptance\.evaluatorMayRun needs acceptance\.evaluatorMayJudge/],
    [{ evaluatorMayJudge: true, canary: true }, /acceptance has unknown field "canary"/],
  ] as const) {
    assert.throws(() => acceptance(value), (error: unknown) => error instanceof PolicyFileError && message.test(error.message), JSON.stringify(value));
  }
  assert.deepEqual(BASIC_POLICY.rules.acceptance, { ...DEFAULT_ACCEPTANCE, evaluatorMayJudge: true, evaluatorMayRun: true });
  for (const sample of [0.00004, 0.33333, 0.12345]) {
    assert.throws(() => acceptance({ auditSample: sample }), (error: unknown) => error instanceof PolicyFileError && /acceptance\.auditSample has at most four decimals/.test(error.message), String(sample));
  }
  for (const sample of [0, 0.57, 0.07, 0.0001, 0.3333, 0.2, 1]) assert.equal(acceptance({ auditSample: sample }).auditSample, sample);
});

test('gates.accept is shadow or auto only with acceptance.evaluatorMayJudge; an auto gate needs ceilings', () => {
  const judge = { evaluatorMayJudge: true };
  assert.equal(parsePolicyValue({ schemaVersion: 1, acceptance: judge, gates: { accept: 'shadow' } }).gates.accept, 'shadow');
  assert.equal(parsePolicyValue({ schemaVersion: 1, acceptance: judge, gates: { accept: 'auto' }, ceilings: CEILINGS }).gates.accept, 'auto');
  assert.equal(parsePolicyValue({ schemaVersion: 1, acceptance: judge, gates: { accept: 'person' } }).gates.accept, 'person');
  for (const mode of ['shadow', 'auto']) {
    for (const acceptance of [undefined, { evaluatorMayJudge: false }, { evaluatorMayRun: false }]) {
      assert.throws(
        () => parsePolicyValue({ schemaVersion: 1, acceptance, gates: { accept: mode }, ceilings: CEILINGS }),
        (error: unknown) => error instanceof PolicyFileError && error.message.includes(`gates.accept is "${mode}", so acceptance.evaluatorMayJudge must be true`),
        `${mode} ${JSON.stringify(acceptance)}`,
      );
    }
  }
  assert.throws(
    () => parsePolicyValue({ schemaVersion: 1, acceptance: judge, gates: { accept: 'auto' } }),
    (error: unknown) => error instanceof PolicyFileError && error.message.includes('gates.accept is "auto", so "ceilings" must give'),
  );
});

test('a change the rules do not allow says whether it is still the owner\'s to decide: what is protected, and more money', () => {
  const alone: Rules = { ...parsePolicyValue(BY_ITSELF), digest: 'sha256:alone' };
  const current = draft(['docs/a.md']);
  const asked = (proposed: WorkOrder, changed: WorkOrderField[], facts: ChangeFacts = NO_HISTORY): boolean => {
    const verdict = changeVerdict(alone, current, proposed, changed, facts);
    assert.equal(verdict.verdict, 'escalate', verdict.reason);
    return verdict.persons === true;
  };
  assert.equal(asked(widened(current, 'src/b.ts'), BOTH), false, 'outside what an order may widen to');
  assert.equal(asked({ ...current, goal: 'Something else.' }, ['goal']), false);
  assert.equal(asked(widened(current, 'docs/b.md'), BOTH, { ...NO_HISTORY, requests: 3 }), false, 'too many requests');
  assert.equal(asked(widened(current, 'docs/b.md'), BOTH, { ...NO_HISTORY, obstacles: ['it lacks goal'] }), false);
  assert.equal(asked(widened(current, 'docs/b.md'), BOTH, { ...NO_HISTORY, restsOn: ['docs/b.md'] }), true, 'a check rests on it');
  assert.equal(asked({ ...current, budget: { maxTokens: null, maxAttempts: 9 } }, ['budget']), true, 'more than was agreed to spend');
  assert.equal(asked({ ...current, goal: 'More.', budget: { maxTokens: null, maxAttempts: 9 } }, ['goal', 'budget']), true);
  // An added file the evaluator checks by an agreed procedure needs no program of its own.
  const judged = { ...widened(current, 'docs/b.md'), criteria: [...current.criteria, { id: 'K', expected: 'It reads well', check: { kind: 'human', instructions: 'Read it.', procedure: 'Read docs/b.md.' } } as Criterion], baseline: baselineOf(current.criteria, { uncheckedDeliverables: ['docs/b.md'] }) };
  assert.equal(changeVerdict(alone, current, judged, BOTH, NO_HISTORY).verdict, 'allow');
  assert.match(changeVerdict({ ...alone, deliversByItself: false }, current, judged, BOTH, NO_HISTORY).reason, /^No check reads the added docs\/b\.md\.$/);
});

test('rules stored by an earlier version have no acceptance and are read with the defaults', () => {
  const stored = parsePolicyValue({ schemaVersion: 1 });
  const { acceptance: _acceptance, ...earlier } = stored;
  const old = earlier as unknown as PolicyRules;
  transaction(db, () => insertPolicySet(db, 'set_old2', PROJECT, { source: 'file', path: '.vigivela/policy.json', digest: 'sha256:old2', rules: old, acceptedBy: 'person:test', acceptedAt: T(1) }));
  assert.deepEqual(latestPolicySet(db, PROJECT)?.rules.acceptance, DEFAULT_ACCEPTANCE);
  assert.deepEqual(completeRules(old).acceptance, DEFAULT_ACCEPTANCE);
  const partly = { evaluatorMayJudge: true, evaluatorMayRun: false, auditSample: 0 } as PolicyRules['acceptance'];
  assert.deepEqual(completeRules({ ...old, acceptance: partly }).acceptance, { ...partly, secondLookModel: null });
});

test('a person\'s approve agrees with a shadow allow at accept and return with a shadow deny; an escalate is neither, and a deny is not agreed with by approve', () => {
  const at = (id: string, orderId: string, verdict: 'allow' | 'deny' | 'escalate', version: number) =>
    insertSystemDecision(db, conclusion(id, orderId, { gate: 'accept', verdict, stateVersion: version, ruleId: null, decider: 'evaluator:scripted:default' }));
  at('sdc_a1', 'ord_a', 'allow', 1);
  at('sdc_a2', 'ord_b', 'allow', 1);
  at('sdc_d1', 'ord_c', 'deny', 1);
  at('sdc_d2', 'ord_d', 'deny', 1);
  at('sdc_e1', 'ord_c', 'escalate', 2);
  assert.equal(listSystemDecisions(db, 'ord_c')[0]?.verdict, 'deny', 'a stored deny is read as a deny');
  recordPersonDecision(db, 'ord_a', 1, 'approve', 'person:p', T(11));
  recordPersonDecision(db, 'ord_b', 1, 'return', 'person:p', T(12));
  recordPersonDecision(db, 'ord_c', 1, 'return', 'person:p', T(13));
  recordPersonDecision(db, 'ord_d', 1, 'approve', 'person:p', T(14));
  recordPersonDecision(db, 'ord_c', 2, 'approve', 'person:p', T(15));
  const of = (orderId: string): unknown[] => listSystemDecisions(db, orderId).map((d) => [d.gate, d.verdict, d.personCommand, d.agreed]);
  assert.deepEqual(of('ord_a'), [['accept', 'allow', 'approve', true]]);
  assert.deepEqual(of('ord_b'), [['accept', 'allow', 'return', false]]);
  assert.deepEqual(of('ord_c'), [
    ['accept', 'deny', 'return', true],
    ['accept', 'escalate', 'approve', null],
  ]);
  assert.deepEqual(of('ord_d'), [['accept', 'deny', 'approve', false]]);
  assert.deepEqual(shadowCounts(db, PROJECT), [{ gate: 'accept', decided: 4, agreed: 2, escalated: 1, waiting: 0 }]);
  assert.deepEqual(AGREES.accept, { allow: 'approve', deny: 'return' });
});

test('before a person decides, shadowCounts shows every conclusion only as waiting; an escalate is counted as escalated once decided', () => {
  const at = (id: string, orderId: string, verdict: 'allow' | 'deny' | 'escalate', version: number) =>
    insertSystemDecision(db, conclusion(id, orderId, { gate: 'accept', verdict, stateVersion: version, ruleId: null }));
  at('sdc_w1', 'ord_a', 'escalate', 1);
  assert.deepEqual(shadowCounts(db, PROJECT), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 0, waiting: 1 }]);
  at('sdc_w2', 'ord_b', 'allow', 1);
  at('sdc_w3', 'ord_c', 'deny', 1);
  assert.deepEqual(shadowCounts(db, PROJECT), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 0, waiting: 3 }], 'an allow, a deny and an escalate look alike');
  recordPersonDecision(db, 'ord_a', 1, 'approve', 'person:p', T(11));
  assert.deepEqual(shadowCounts(db, PROJECT), [{ gate: 'accept', decided: 0, agreed: 0, escalated: 1, waiting: 2 }], 'a decided escalate leaves waiting and is escalated');
  recordPersonDecision(db, 'ord_b', 1, 'approve', 'person:p', T(12));
  recordPersonDecision(db, 'ord_c', 1, 'approve', 'person:p', T(13));
  assert.deepEqual(shadowCounts(db, PROJECT), [{ gate: 'accept', decided: 2, agreed: 1, escalated: 1, waiting: 0 }]);
});

// --- change.arbiter ---------------------------------------------------------------

test('change.arbiter is a boolean that is off when absent, and a stored rule set from before reads it as false', () => {
  assert.equal(parsePolicyValue({ schemaVersion: 1 }).change.arbiter, false);
  assert.equal(parsePolicyValue({ schemaVersion: 1, change: { widenWithin: ['docs'] } }).change.arbiter, false);
  assert.equal(parsePolicyValue({ schemaVersion: 1, change: { arbiter: true } }).change.arbiter, true);
  assert.equal(parsePolicyValue({ schemaVersion: 1, change: { arbiter: false } }).change.arbiter, false);
  for (const value of ['yes', 1, null, []]) {
    assert.throws(() => parsePolicyValue({ schemaVersion: 1, change: { arbiter: value } }), (error) => error instanceof PolicyFileError && /^change\.arbiter must be true or false$/.test(error.message), String(value));
  }
  // A rule set stored before the field existed has no `arbiter`: completing it gives false and keeps the rest.
  const stored = { ...parsePolicyValue({ schemaVersion: 1, change: { widenWithin: ['docs'], maxWidenings: 1 } }) } as PolicyRules;
  const { arbiter: _removed, ...older } = stored.change;
  const read = completeRules({ ...stored, change: older as PolicyRules['change'] });
  assert.deepEqual(read.change, { widenWithin: ['docs'], widenBeside: false, maxWidenings: 1, maxRequests: 1, arbiter: false });
  // The basic policy of this version turns it on, and says so in its text.
  assert.equal(BASIC_POLICY.rules.change.arbiter, true);
  assert.equal(BASIC_POLICY.text.includes('"arbiter": true'), true);
});

test('at the change gate a person\'s return agrees with the arbiter\'s deny and an approve with its allow', () => {
  assert.deepEqual(AGREES.change, { allow: 'approve', deny: 'return' });
  insertSystemDecision(db, conclusion('sdc_c1', 'ord_a', { gate: 'change', verdict: 'deny', stateVersion: 3, ruleId: 'docs' }));
  insertSystemDecision(db, conclusion('sdc_c2', 'ord_b', { gate: 'change', verdict: 'deny', stateVersion: 3, ruleId: 'docs' }));
  recordPersonDecision(db, 'ord_a', 3, 'return', 'person:p', T(20));
  recordPersonDecision(db, 'ord_b', 3, 'approve', 'person:p', T(21));
  assert.deepEqual(
    listSystemDecisions(db, 'ord_a').map((d) => [d.verdict, d.personCommand, d.agreed]),
    [['deny', 'return', true]],
  );
  assert.deepEqual(
    listSystemDecisions(db, 'ord_b').map((d) => [d.verdict, d.personCommand, d.agreed]),
    [['deny', 'approve', false]],
  );
});
