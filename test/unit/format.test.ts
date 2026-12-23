// The plain output of `src/cli/format.ts`: each line the stage added is
// asserted whole, from a record built here, with no service running.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import {
  SCHEMA_VERSION,
  type AuditsView,
  type AutonomyReport,
  type CheckEvidence,
  type CheckSet,
  type CriterionReview,
  type Criterion,
  type DeliveryReport,
  type PolicyRules,
  type OrderStatus,
  type PolicyView,
  type RejectedAnswerView,
  type ReportView,
  type ResolverAnswer,
  type SubmissionResult,
  type UsageEntry,
} from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { auditsView, checksView, criterionLine, orderStatus, policyView, reportView, submission } from '../../src/cli/format.ts';
import { summarizeUsage } from '../../src/engine/usage.ts';
import { BASIC_POLICY } from '../../src/project/policy-file.ts';

const PROJECT = 'prj_x' as ProjectId;
const ORDER = 'ord_x' as OrderId;

function rulesWith(change: (r: PolicyRules) => void): PolicyRules {
  const rules = structuredClone(BASIC_POLICY.rules);
  change(rules);
  return rules;
}

function policyLinesOf(rules: PolicyRules): string[] {
  const view: PolicyView = {
    schemaVersion: SCHEMA_VERSION,
    projectId: PROJECT,
    path: '/p',
    accepted: { source: 'file', path: '/p/.vigivela/policy.json', digest: 'sha256:x', rules, acceptedBy: 'person:a', acceptedAt: '2026-01-01T00:00:00Z' },
    file: { status: 'missing' },
    basic: { path: BASIC_POLICY.path, digest: BASIC_POLICY.digest, rules: BASIC_POLICY.rules },
    upToDate: true,
    wallInForce: true,
    shadow: [],
  };
  return policyView(view).split('\n');
}

test('policy: the evaluator line says what the evaluator may do, in its three cases', () => {
  const line = (judge: boolean, run: boolean): string | undefined =>
    policyLinesOf(rulesWith((r) => { r.acceptance.evaluatorMayJudge = judge; r.acceptance.evaluatorMayRun = run; })).find((l) => l.startsWith('  evaluator:'));
  assert.equal(line(false, false), '  evaluator: does not judge: a person judges every criterion that needs a judgment');
  assert.equal(line(true, false), '  evaluator: judges the criteria that need a judgment; it may not run commands');
  assert.equal(line(true, true), '  evaluator: judges the criteria that need a judgment and may run commands on the candidate behind the wall');
  const lines = policyLinesOf(BASIC_POLICY.rules);
  assert.ok(lines.findIndex((l) => l.startsWith('  evaluator:')) === lines.findIndex((l) => l.startsWith('  gates:')) + 1, 'right after gates');
});

test('policy: the roles line, with the roles off and on', () => {
  const line = (limits: Partial<PolicyRules['limits']>): string | undefined =>
    policyLinesOf(rulesWith((r) => { Object.assign(r.limits, { negotiationRounds: 0, resolutionRuns: 0, budgetExtension: null }, limits); })).find((l) => l.startsWith('  roles:'));
  assert.equal(line({}), '  roles:     no negotiation before work; the resolver is never asked; no budget raised by rule');
  assert.equal(
    line({ negotiationRounds: 2, resolutionRuns: 3, resolutionShare: 0.25, budgetExtension: { times: 1, factor: 0.5 } }),
    '  roles:     2 round(s) of negotiation before work; the resolver asked up to 3 time(s) an order, within 0.25 of its tokens; a used-up budget raised 1 time(s) by 0.5 of its limits',
  );
  const lines = policyLinesOf(BASIC_POLICY.rules);
  assert.ok(lines.findIndex((l) => l.startsWith('  roles:')) === lines.findIndex((l) => l.startsWith('  limits:')) + 1, 'right after limits');
});

test('policy: the lines of the basic policy of this version say what it gives the evaluator and the roles', () => {
  const lines = policyLinesOf(BASIC_POLICY.rules);
  assert.ok(lines.includes('  gates:     clarify shadow, start shadow, change auto, accept shadow, unblock shadow, resume auto'), lines.join('\n'));
  assert.ok(lines.includes('  evaluator: judges the criteria that need a judgment and may run commands on the candidate behind the wall'), lines.join('\n'));
  assert.ok(lines.includes('  arbiter:   a change the rules allow is put to the arbiter first; it can allow, deny or leave it to a person, and never allows what the rules do not'), lines.join('\n'));
  assert.ok(
    lines.includes('  roles:     2 round(s) of negotiation before work; the resolver asked up to 2 time(s) an order, within 0.2 of its tokens; no budget raised by rule'),
    lines.join('\n'),
  );
  assert.ok(lines.includes('  audit:     none (no order is marked for a look afterwards)'), lines.join('\n'));
  assert.ok(!lines.some((l) => l.startsWith('  by itself:')));
  const alone = policyLinesOf(rulesWith((r) => { r.deliversByItself = true; }));
  assert.match(alone.find((l) => l.startsWith('  by itself:')) ?? '', /with nobody asked; you take the result in\. You are asked before an order starts that writes straight into the project$/);
  assert.ok(alone.includes('  audit:     the second look at every order'), alone.join('\n'));
  // No token limit, in its admission rule or its ceilings; a policy that names them reads as before.
  assert.ok(lines.includes('  admission: inside-the-project: writes in the whole project; capabilities workspace.write; no token limit and up to 4 attempt(s)'), lines.join('\n'));
  assert.ok(lines.includes('  ceilings:  20 order(s) started in 24 hours; no token ceiling'), lines.join('\n'));
  const named = policyLinesOf(rulesWith((r) => { r.admission = [{ ...r.admission[0]!, maxTokens: 400_000 }]; r.ceilings = { orderTokens: 600_000, dailyTokens: 3_000_000, ordersPerDay: 20 }; }));
  assert.ok(named.includes('  admission: inside-the-project: writes in the whole project; capabilities workspace.write; up to 400000 tokens and 4 attempt(s)'), named.join('\n'));
  assert.ok(named.includes('  ceilings:  600000 tokens an order; 3000000 tokens and 20 order(s) started in 24 hours'), named.join('\n'));
  const dayOnly = policyLinesOf(rulesWith((r) => { r.ceilings = { orderTokens: null, dailyTokens: 3_000_000, ordersPerDay: 20 }; }));
  assert.ok(dayOnly.includes('  ceilings:  3000000 tokens and 20 order(s) started in 24 hours; no token ceiling for one order'), dayOnly.join('\n'));
});

test('policy: the audit line in both cases', () => {
  const line = (sample: number): string | undefined => policyLinesOf(rulesWith((r) => { r.acceptance.auditSample = sample; })).find((l) => l.startsWith('  audit:'));
  assert.equal(line(0), '  audit:     none (no order is marked for a look afterwards)');
  assert.equal(line(0.25), '  audit:     0.25 of the orders that close with no person judging a criterion are marked for a person to look at afterwards (vigivela audits)');
});

const human = (id: string, more: { procedure?: string; needsPerson?: { by: 'worker' | 'evaluator'; reason: string } }): Criterion => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: 'Read it.', ...more } });

test('criterion lines: a criterion a person or the evaluator judges says how it is judged', () => {
  assert.equal(criterionLine(human('A', { needsPerson: { by: 'worker', reason: 'taste' } })), "A: A reads well [a person judges it, by the worker's word: taste]");
  assert.equal(criterionLine(human('B', { needsPerson: { by: 'evaluator', reason: 'unclear' }, procedure: 'ignored' })), "B: B reads well [a person judges it, by the evaluator's word: unclear]");
  assert.equal(criterionLine(human('C', { procedure: 'Read the file; look for X.' })), "C: C reads well [the evaluator's procedure: Read the file; look for X.]");
  assert.equal(criterionLine(human('D', {})), 'D: D reads well');
  const command: Criterion = {
    id: 'H',
    expected: 'It holds.',
    check: { kind: 'command', name: 'holdout', run: ['sh', 'c.sh'], timeoutSeconds: 5, unstable: false, appliesTo: [], dependsOn: [], hidden: ['t/h'], registration: 'sha256:r', standing: false },
  };
  assert.equal(criterionLine(command), 'H: It holds. [runs sh c.sh; check holdout, hidden check]');
});

const usageOf = (entries: UsageEntry[]) => summarizeUsage(entries);
const entry = (callId: string, phase: UsageEntry['phase'], total: number | null): UsageEntry => ({ callId, phase, source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: total, models: null, turns: null, durationMs: null, end: null });

// `usageField` replaces fields of the summary, to read what an older stored report holds.
function reportWith(autonomy: Partial<AutonomyReport>, usage: UsageEntry[], usageField: Record<string, unknown> = {}, closure: DeliveryReport['closure'] = null, reviewed: CriterionReview[] | null = null, more: Partial<DeliveryReport> = {}, place: ReportView['place'] = null): string[] {
  const report: DeliveryReport = {
    schemaVersion: SCHEMA_VERSION,
    orderId: ORDER,
    projectId: PROJECT,
    revision: 1,
    outcome: 'succeeded',
    reason: 'ok',
    executor: 'scripted',
    artifacts: [],
    firstDelivery: null,
    finalReview: reviewed === null ? null : { reviewId: 'rev_x', revision: 1, attempt: 1, candidate: 1, artifacts: [], criteria: reviewed, passed: 0, total: reviewed.length, createdAt: 't' },
    interventions: { corrections: 0, reworks: 0, clarifications: 0, approvals: 1, events: [] },
    usage: { ...usageOf(usage), ...usageField } as DeliveryReport['usage'],
    timing: { createdAt: 't', closedAt: 't', queueMs: 0, executionMs: 0, hostWaitMs: 0, humanWaitMs: 0, retries: 0 },
    unresolvedCriteria: [],
    exceptions: [],
    impactStudy: null,
    earlierRevisions: [],
    baseline: null,
    closure,
    autonomy: { blocks: [], decisions: [], leftOut: [], refused: [], assumptions: [], resolverAnswers: [], verification: [], ...autonomy },
    closedAt: 't',
    ...more,
  };
  const view: ReportView = { schemaVersion: SCHEMA_VERSION, projectId: PROJECT, orderId: ORDER, revision: 1, stateVersion: 3, state: 'closed', report, remaining: [], nextAction: { actor: 'service', description: 'none' }, observations: [], place };
  return reportView(view).split('\n');
}

const answer = (more: Partial<ResolverAnswer>): ResolverAnswer => ({ questionId: 'q1', question: 'Which?', answer: 'data/a.csv', assumed: false, evidence: [], answeredBy: 'resolver:x', mode: 'auto', personAnswer: null, ...more });

test('report: assumed lines and the resolver\'s answers, in auto and in shadow', () => {
  const lines = reportWith(
    {
      assumptions: ['Asked: Which? Assumed: data/b.csv'],
      resolverAnswers: [
        answer({}),
        answer({ questionId: 'q2', answer: 'data/b.csv', assumed: true }),
        answer({ questionId: 'q3', mode: 'shadow', answer: 'first\nsecond', personAnswer: 'the\r\nperson' }),
      ],
    },
    [],
  );
  assert.ok(lines.includes('    assumed: Asked: Which? Assumed: data/b.csv'));
  assert.ok(lines.includes('    resolver answered q1: data/a.csv'));
  assert.ok(lines.includes('    resolver answered q2 (a default: the project does not settle it): data/b.csv'));
  assert.ok(lines.includes('    shadow clarify q3: the resolver would have answered: first second; a person answered: the person'));
});

test('report: an answer is cut after 300 characters with a mark, and shorter ones are whole', () => {
  const lines = reportWith({ resolverAnswers: [answer({ answer: 'x'.repeat(300) }), answer({ questionId: 'q2', answer: 'y'.repeat(301) })] }, []);
  assert.ok(lines.includes(`    resolver answered q1: ${'x'.repeat(300)}`));
  assert.ok(lines.includes(`    resolver answered q2: ${'y'.repeat(300)} …`));
});

test('report: the deny wording of a decision and of a referred decision', () => {
  const lines = reportWith(
    {
      decisions: [{ gate: 'accept', mode: 'auto', decider: 'evaluator:x', verdict: 'deny', reason: 'r', at: '2026-01-01T00:00:00Z', policyDigest: 'sha256:p', ruleId: null }],
      referred: [
        { gate: 'accept', mode: 'shadow', decider: 'evaluator:x', verdict: 'deny', reason: 'it fails A', at: 't', policyDigest: 'sha256:p', ruleId: null, person: { command: 'return', actor: 'person:a', at: 't' }, agreed: true },
      ],
    },
    [],
  );
  assert.ok(lines.includes('    decision accept: deny (the work was returned) by evaluator:x at 2026-01-01T00:00:00Z (policy sha256:p)'));
  assert.ok(lines.includes('    shadow accept: the rules said the work goes back (it fails A); a person chose return (the same)'));
});

test('report: the line of what the roles used, by phase, with calls left unmeasured named', () => {
  const none = reportWith({}, [entry('a', 'execution', 10)]);
  assert.ok(!none.some((l) => l.startsWith('  of which roles:')));
  const lines = reportWith({}, [entry('a', 'execution', 10), entry('n1', 'negotiation', 40), entry('e1', 'evaluation', 100), entry('e2', 'evaluation', 20), entry('e3', 'evaluation', null), entry('r1', 'resolution', 5)]);
  const at = lines.findIndex((l) => l.startsWith('  usage:'));
  assert.equal(lines[at + 1], '  of which roles: negotiation 40 tokens over 1 call(s), evaluation 120 tokens over 3 call(s) (1 unmeasured), resolution 5 tokens over 1 call(s)');
});

test('report: the lines by model, with unknown counts, unnamed calls, and nothing where models is null or absent', () => {
  const u = (models: UsageEntry['models'], id = 'a'): UsageEntry => ({ ...entry(id, 'execution', 10), models });
  const m = (model: string, fresh: number | null, out: number | null, read: number | null, write: number | null) => ({ model, freshInputTokens: fresh, outputTokens: out, cacheReadTokens: read, cacheWriteTokens: write });
  const HEAD = "  by model, as reported (the program's internal calls included):";
  // With models, and one call unnamed.
  const some = reportWith({}, [u([m('opus', 1200, 3400, 40210, 3500), m('haiku', 900, 120, null, 0)]), u(null, 'b')]);
  assert.deepEqual(
    some.filter((l) => l === HEAD || l.startsWith('    opus') || l.startsWith('    haiku') || l.includes('did not report')),
    [HEAD, '    opus: 1 call(s), 1200 fresh input, 40210 read from cache, 3500 written to cache, 3400 output', '    haiku: 1 call(s), 900 fresh input, unknown read from cache, 0 written to cache, 120 output', '  1 call(s) did not report a model'],
  );
  const at = some.indexOf(HEAD);
  assert.ok(some[at - 1]?.startsWith('  usage:'), 'right after the usage line when no role was used');
  // All unnamed: no heading, only the count.
  const none = reportWith({}, [u(null), u(null, 'b')]);
  assert.ok(!none.includes(HEAD));
  assert.ok(none.includes('  2 call(s) did not report a model'));
  // Named only: no unnamed line.
  assert.ok(!reportWith({}, [u([m('opus', 1, 2, 3, 4)])]).some((l) => l.includes('did not report')));
  // Null and absent (a service of an earlier version sends none): nothing.
  for (const models of [null, undefined]) {
    const lines = reportWith({}, [u(null)], { models });
    assert.ok(!lines.includes(HEAD) && !lines.some((l) => l.includes('did not report')), String(models));
  }
});

test('audits: a marked order is listed with how it was accepted and the command to say it was looked at', () => {
  const view: AuditsView = {
    schemaVersion: SCHEMA_VERSION,
    projectId: PROJECT,
    audits: [
      { schemaVersion: SCHEMA_VERSION, orderId: ORDER, projectId: PROJECT, count: 2, markedAt: 'm', lookedAt: null, finding: null, closedAt: 'c', acceptedBy: 'no_judgment' },
    ],
  };
  assert.equal(auditsView(view).split('\n')[1], `Order ${ORDER}: closed c, accepted with no criterion a person or the evaluator judges; marked at m (count 2). When you have looked: vigivela audits done ${ORDER}, or, where something is wrong: vigivela fault ${ORDER} "<what is wrong>"`);
});

// --- Signing in for Vigivela (login renewal, task 6) ---

import { keychainClosedProfile, signInCommand } from '../../src/cli/format.ts';
import { RENEWAL_CLOSE_SERVICES } from '../../src/executor/claude-code.ts';

test('the Mac sign-in profile allows everything else, closes each service as a global name and an XPC service name, and ends with the refusal of keychain writes', () => {
  const profile = keychainClosedProfile(['/Users/me', '/private/Users/me'], RENEWAL_CLOSE_SERVICES);
  const lines = profile.trimEnd().split('\n');
  assert.equal(lines[0], '(version 1)');
  assert.equal(lines[1], '(allow default)');
  assert.match(profile, /\(global-name-prefix "com\.apple\.securityd\."\) \(xpc-service-name-prefix "com\.apple\.securityd\."\)/);
  assert.match(profile, /\(global-name "com\.apple\.authd"\) \(xpc-service-name "com\.apple\.authd"\)/);
  assert.match(profile, /\(global-name-prefix "com\.apple\.windowserver"\) \(xpc-service-name-prefix "com\.apple\.windowserver"\)/);
  for (const name of RENEWAL_CLOSE_SERVICES) assert.ok(profile.includes(`"${name.replace(/\*$/, '')}"`), name);
  assert.equal(lines.filter((l) => l.startsWith('(deny mach-lookup')).length, 1);
  // The last rule: writes under Library/Keychains of the real home, named and resolved.
  assert.equal(lines.at(-1), '(deny file-write* file-write-create file-write-unlink file-write-data (subpath "/Users/me/Library/Keychains") (subpath "/private/Users/me/Library/Keychains"))');
  assert.equal(profile.includes('network'), false, 'no limit on the network');
});

test('the sign-in command a script is told names the directory and the program', () => {
  assert.equal(signInCommand('/x/login', '/bin/claude'), 'CLAUDE_CONFIG_DIR=/x/login /bin/claude auth login');
});

// --- status: the answers the service could not read ---------------------------------------------------

const keptView = (more: Partial<RejectedAnswerView> = {}): RejectedAnswerView => ({
  attemptId: 'att_1',
  revision: 2,
  purpose: 'execute',
  number: 3,
  at: '2026-01-01T00:00:00Z',
  corrected: false,
  reason: 'the outcome is "change" but "change" is missing',
  answer: '{"outcome":"change"}',
  ...more,
});
const statusWith = (rejectedAnswers: RejectedAnswerView[]): string =>
  orderStatus({
    orderId: ORDER,
    projectId: PROJECT,
    state: 'blocked',
    revision: 2,
    stateVersion: 5,
    originalRequest: 'x',
    waiting: null,
    pendingQuestion: null,
    pendingDecision: null,
    outcome: null,
    workOrder: null,
    latestReview: null,
    proposedWorkOrder: null,
    blocks: [],
    nextAction: { actor: 'person', description: 'look' },
    createdAt: 'c',
    updatedAt: 'u',
    rejectedAnswers,
  } as unknown as OrderStatus);

test('status: a kept answer is one line with its reason and the answer below, indented', () => {
  const lines = statusWith([keptView()]).split('\n');
  const at = lines.indexOf('  answer not read: attempt 3 (execute, revision 2): the outcome is "change" but "change" is missing');
  assert.ok(at > 0, lines.join('\n'));
  assert.equal(lines[at + 1], '    {"outcome":"change"}');
  assert.equal(statusWith([]).includes('answer not read'), false);
});

test('status: a corrected answer says so, and a long answer is cut at 1 500 characters with the pointer to the JSON', () => {
  const text = statusWith([keptView({ corrected: true, purpose: 'intake', revision: 1, number: 1, answer: `${'a'.repeat(1_500)}TAIL\nmore` })]);
  assert.ok(text.includes('  answer not read: attempt 1 (intake, revision 1), corrected in the same call: the outcome'));
  assert.ok(text.includes(`    ${'a'.repeat(1_500)}… (the whole answer: vigivela status ${ORDER} --json)`));
  assert.equal(text.includes('TAIL'), false);
});

test('report: the closure line says who closed the order and what held it; a report without one has no such line', () => {
  const none = reportWith({}, []);
  assert.ok(!none.some((l) => l.startsWith('  closure:')));
  assert.ok(none.includes('  closed:         t'));
  const held = reportWith({}, [], {}, { code: 'approved', heldBy: ['rounds', 'limits'] });
  assert.ok(held.includes('  closure:        approved by a person, held by rounds, limits'));
  assert.ok(held.includes('  closed:         t'));
  assert.ok(reportWith({}, [], {}, { code: 'accepted', heldBy: [] }).includes("  closure:        accepted by the service's review"));
  assert.ok(reportWith({}, [], {}, { code: 'cancelled', heldBy: ['unavailable'] }).includes('  closure:        cancelled by a person, held by unavailable'));
  assert.ok(reportWith({}, [], {}, { code: 'failed', heldBy: [] }).includes('  closure:        failed by a person'));
});

test('an order with a branch of its own: what it starts from and lacks, where its result is, and what became of it', () => {
  const placed = (more: Partial<NonNullable<SubmissionResult['startsFrom']>>): string[] =>
    submission({ created: true, projectId: PROJECT, orderId: ORDER, state: 'received', revision: 1, stateVersion: 1, startsFrom: { branch: 'vigivela/ord_x', mainLine: 'main', commit: 'c'.repeat(40), notCommitted: [], notCommittedCount: 0, otherBranch: null, ...more } } as unknown as SubmissionResult)
      .split('\n')
      .slice(2);
  assert.deepEqual(placed({}), ['  works on the branch vigivela/ord_x, from main (commit cccccccccccc)']);
  assert.deepEqual(placed({ notCommitted: ['a.txt', 'b.txt'], notCommittedCount: 5, otherBranch: 'mine' }).slice(1), [
    '  not in it, because you have not committed them: a.txt, b.txt and 3 more',
    '  not in it: what is on your branch mine and not in main',
  ]);
  assert.match(placed({ otherBranch: '' })[1] ?? '', /which is on no branch/);

  const base = { branch: 'vigivela/ord_x', mainLine: 'main', commit: 'c'.repeat(40), takenIn: 'd'.repeat(40), merged: false, ignored: [] };
  const now = { branch: 'vigivela/ord_x', mainLine: 'main', directory: null, commit: 'c'.repeat(40), ignored: [], ignoredIn: null, branchKept: false, request: null };
  const told = (delivery: Partial<NonNullable<DeliveryReport['delivery']>>, place: Partial<NonNullable<ReportView['place']>> = {}): string[] =>
    reportWith({}, [], {}, null, null, { delivery: { ...base, ...delivery } }, { ...now, ...place }).filter((l) => /^ {2}(delivered|not in git):/.test(l));
  assert.deepEqual(told({}), ['  delivered:      in main as commit dddddddddddd']);
  assert.deepEqual(told({ merged: true }, { ignored: ['.env'], ignoredIn: '/s/not-in-git' }), [
    '  delivered:      in main as commit dddddddddddd (joined with what had changed there; the checks were not run on the joined files)',
    '  not in git:     .env (git ignores them, so the branch lacks them; they are kept in /s/not-in-git)',
  ]);
  assert.deepEqual(told({ takenIn: null }, { branchKept: true }), ['  delivered:      not taken in; what main lacks of it is on the branch vigivela/ord_x']);
  assert.deepEqual(told({ takenIn: null }), ['  delivered:      not taken in; its branch held nothing that main lacks, and is removed']);
  const request = { remote: { name: 'origin', host: 'gitlab.com', path: 'o/a', web: 'https://gitlab.com', service: 'gitlab' as const }, sent: 'c'.repeat(40), added: 0, address: 'https://gitlab.com/o/a/-/merge_requests/7', opens: 'request' as const, seen: 'merged' as const };
  assert.deepEqual(told({ request }), ['  delivered:      merged into main at GitLab as commit dddddddddddd (https://gitlab.com/o/a/-/merge_requests/7)']);
  assert.deepEqual(told({ request: { ...request, seen: 'named', added: 2, opens: 'form' } }), ['  delivered:      merged into main at GitLab as commit dddddddddddd, changed on the way; 2 commit(s) by somebody else are in it, which Vigivela did not check']);
  assert.deepEqual(told({ takenIn: null, request: { ...request, seen: 'said', opens: 'form' } }), ['  delivered:      merged into main at GitLab, as its owner said']);
  assert.deepEqual(told({ takenIn: null, request: { ...request, seen: null } }, { branchKept: true }), ['  delivered:      not taken in; what main lacks of it is on the branch vigivela/ord_x; it was sent to GitLab (https://gitlab.com/o/a/-/merge_requests/7)']);
  assert.deepEqual(told({ takenIn: null }, { branchKept: null, directory: '/s/tree' }), ['  delivered:      not taken in; what it made is on the branch vigivela/ord_x, and its files are in /s/tree']);
});

const SENTENCES: Record<string, string> = {
  file_exists: 'Shows that the file exists, not what it holds or whether it works.',
  sha256: 'Shows that the file is exactly the expected bytes, not that those bytes do what was asked.',
  text_contains: 'Shows that the text is in the file, not that the file behaves as asked.',
  text_absent: 'Shows that the text is not in the file, not that what it stood for is gone.',
};

test('criterion lines: a tool criterion says what its kind of check does not show; a command criterion carries the owner\'s text', () => {
  const tools: Criterion[] = [
    { id: 'A', expected: 'a exists', check: { kind: 'tool', tool: 'file_exists', path: 'a' } },
    { id: 'B', expected: 'b is fixed', check: { kind: 'tool', tool: 'sha256', path: 'b', digest: 'd' } },
    { id: 'C', expected: 'c has x', check: { kind: 'tool', tool: 'text_contains', path: 'c', text: 'x' } },
    { id: 'D', expected: 'd lacks x', check: { kind: 'tool', tool: 'text_absent', path: 'd', text: 'x' } },
  ];
  const kinds = ['file_exists', 'sha256', 'text_contains', 'text_absent'];
  tools.forEach((c, i) => assert.equal(criterionLine(c), `${c.id}: ${c.expected} [${SENTENCES[kinds[i] ?? '']}]`));
  const base = { kind: 'command' as const, name: 'unit', run: ['bun', 'test'], timeoutSeconds: 5, unstable: false, appliesTo: [], dependsOn: [], hidden: [], registration: 'sha256:r', standing: false };
  assert.equal(criterionLine({ id: 'U', expected: 'It holds.', check: { ...base, doesNotCover: 'Not the screen.' } }), 'U: It holds. [runs bun test; check unit; does not cover: Not the screen.]');
  assert.equal(criterionLine({ id: 'U', expected: 'It holds.', check: { ...base, hidden: ['t'], doesNotCover: 'Not the screen.' } }), 'U: It holds. [runs bun test; check unit, hidden check; does not cover: Not the screen.]');
  assert.equal(criterionLine({ id: 'U', expected: 'It holds.', check: base }), 'U: It holds. [runs bun test; check unit]');
});

test('report: the owner\'s text and the tool sentence follow the criterion; none without evidence or without autonomy', () => {
  const evidence = (tool: CheckEvidence['tool']): CheckEvidence => ({ tool, args: {}, passed: true, observed: 'ok', testedDigest: null, checkedAt: 't' });
  const review = (criterionId: string, e: CheckEvidence | null): CriterionReview => ({ criterionId, result: 'pass', testedVersion: null, evidence: e, reviewer: 'service' });
  const lines = reportWith(
    { verification: [{ criterionId: 'U', by: 'command', result: 'pass', doesNotCover: 'Not the screen.' }, { criterionId: 'A', by: 'tool', result: 'pass' }] },
    [],
    {},
    null,
    [review('U', evidence('command')), review('A', evidence('file_exists')), review('B', evidence('text_absent')), review('N', null), review('E', evidence('evaluator'))],
  );
  const at = (id: string): number => lines.findIndex((l) => l.startsWith(`    ${id}: pass`));
  assert.equal(lines[at('U') + 1], '      does not cover: Not the screen.');
  assert.equal(lines[at('A') + 1], `      does not show: ${SENTENCES.file_exists}`);
  assert.equal(lines[at('B') + 1], `      does not show: ${SENTENCES.text_absent}`);
  assert.ok(!lines[at('N') + 1]?.includes('does not'));
  assert.ok(!lines[at('E') + 1]?.includes('does not'));
  assert.equal(lines.filter((l) => l.includes('does not cover:')).length, 1);
  assert.equal(lines.filter((l) => l.includes('does not show:')).length, 2);
});

test('report: a look that was made and could not settle a point says so in its line', () => {
  const looks = [{ look: 1 as const, evaluator: 'evaluator:x:a', model: 'a', why: null }, { look: 2 as const, evaluator: 'evaluator:x:b', model: 'b', why: null, unsettled: ['C', 'D'] }];
  const lines = reportWith({}, [], {}, null, null, { finalReview: { reviewId: 'rev_x', revision: 1, attempt: 1, candidate: 1, artifacts: [], criteria: [], passed: 0, total: 0, createdAt: 't', looks } });
  assert.deepEqual(lines.filter((l) => / look: /.test(l)).map((l) => l.trim().replace(/ +/g, ' ')), ['first look: evaluator:x:a (a answered)', 'second look: evaluator:x:b (b answered); it could not settle C, D']);
});

test('checks view: a check with the owner\'s text shows it after the time limit', () => {
  const base = { expected: 'It passes.', run: ['bun', 'test'], timeoutSeconds: 9, unstable: false, appliesTo: [], dependsOn: [], hidden: [] };
  const set: CheckSet = { path: '.vigivela/checks.json', digest: 'sha256:d', acceptedBy: 'person:o', acceptedAt: 't', checks: [{ name: 'unit', ...base, doesNotCover: 'Not the screen.' }, { name: 'plain', ...base }] };
  const text = checksView({ schemaVersion: SCHEMA_VERSION, projectId: PROJECT, path: set.path, accepted: set, file: { status: 'missing' }, upToDate: false });
  const lines = text.split('\n');
  const i = lines.indexOf('    time limit: 9 s');
  assert.equal(lines[i + 1], '    not covered: Not the screen.');
  assert.equal(lines.filter((l) => l.includes('not covered:')).length, 1);
});
