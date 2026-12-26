// What a check does not cover is for people (status, report, checks). No text that goes to a model may carry the
// owner's words: this plants a word in `doesNotCover` and looks for it in every renderer of a request.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION, type CommandCheck, type Criterion, type WorkOrder } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { agreementSection, arbitrateBrief, checksSection, judgeBrief, orderSection, resolveBrief, roleBrief, roleSystem } from '../../src/executor/brief.ts';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { commandsPrompt, correctionPrompt, intakePrompt, judgePrompt, rolePrompt, workPrompt } from '../../src/executor/claude-code.ts';
import { intakeBrief, workBrief } from '../../src/executor/model-api.ts';
import type { ArbitrateRequest, JudgeRequest, NegotiateRequest, ResolveRequest } from '../../src/executor/roles.ts';

const PLANTED = 'PLANTED-NOT-COVERED-7f3';

const command = (name: string, hidden: string[]): CommandCheck => ({
  kind: 'command',
  name,
  run: ['bun', 'test'],
  timeoutSeconds: 30,
  unstable: false,
  appliesTo: ['src'],
  dependsOn: [],
  hidden,
  registration: 'sha256:r',
  standing: false,
  doesNotCover: `${PLANTED} ${name}`,
});

const workOrder: WorkOrder = {
  schemaVersion: SCHEMA_VERSION,
  projectId: 'prj_1' as ProjectId,
  orderId: 'ord_1' as OrderId,
  revision: 1,
  source: 'cli',
  originalRequest: 'Make the thing.',
  goal: 'Make the thing.',
  scope: null,
  constraints: [],
  deliverables: [{ path: 'src/a.ts', description: 'the thing' }],
  criteria: [
    { id: 'U', expected: 'The unit tests pass.', check: command('unit', []) },
    { id: 'H', expected: 'The holdout passes.', check: command('holdout', ['t/hidden']) },
    { id: 'A', expected: 'a exists', check: { kind: 'tool', tool: 'file_exists', path: 'src/a.ts' } } satisfies Criterion,
  ],
  requiredCapabilities: [],
  authorization: null,
  budget: null,
  stopConditions: [],
  openQuestions: [],
  impactStudy: null,
  contextVersions: [],
  baseline: null,
} as unknown as WorkOrder;

const offered = [
  { name: 'unit', expected: 'The unit tests pass.', appliesTo: ['src'] },
  { name: 'holdout', expected: 'The holdout passes.', appliesTo: [] },
];

const executorRequest = (purpose: 'intake' | 'execute'): ExecutorRequest =>
  ({
    purpose, projectId: 'prj_1', orderId: 'ord_1', revision: 1, projectRoot: '/p', workspace: '/p', originalRequest: 'Make the thing.', answers: [], context: [], checks: offered,
    workDir: null, attempt: 1, workOrder, claim: null, permittedTools: [], remainingLimits: { attempts: 2, tokens: null }, priorReview: null, returnReason: null, priorResolution: null,
    objections: [], overriddenStopConditions: [],
  }) as unknown as ExecutorRequest;

const base = { projectId: 'prj_1', orderId: 'ord_1', revision: 1, call: 1, roleCallId: 'rc_1', originalRequest: 'Make the thing.' };
const negotiate = { ...base, purpose: 'negotiate', draft: workOrder, context: [], checks: offered, round: 1, rounds: 2 } as unknown as NegotiateRequest;
const judge = {
  ...base, purpose: 'judge', workOrder, criteria: [{ criterionId: 'U', expected: 'x', procedure: 'Read it.' }], artifacts: [], evidence: [], mayRun: true, context: [], answers: [],
} as unknown as JudgeRequest;
const resolve = {
  ...base, purpose: 'resolve', workOrder, block: { kind: 'criteria_failed', attempt: 1, facts: { detail: 'd', paths: [], criteria: ['U'], cause: null, condition: null }, steps: [] }, question: null,
  reviews: [], answers: [], context: [], checks: offered, remainingTokens: null,
} as unknown as ResolveRequest;
const arbitrate = {
  purpose: 'arbitrate', projectId: 'prj_1', orderId: 'ord_1', revision: 1, call: 1, roleCallId: 'rc_1', gate: 'change', originalRequest: 'Make the thing.',
  rules: { policyDigest: 'p', change: { widenWithin: [], widenBeside: false, maxWidenings: 1, maxRequests: 1, arbiter: true }, ceilings: null },
  agreement: { deliverables: ['src/a.ts'], criteria: [{ id: 'U', kind: 'command', check: 'unit' }], budget: null },
  change: { pathsAdded: [], criteriaAdded: [], budget: null },
  facts: { leftOut: [], failedCriteria: [], addedPathsNamed: [], knownTokens: 0, attempts: 1, widenings: 0, requests: 0 },
} as unknown as ArbitrateRequest;

test('no text that goes to a model carries what a check does not cover', () => {
  const texts: Record<string, string> = {
    agreementSection: agreementSection(workOrder).join('\n'),
    orderSection: orderSection(executorRequest('execute')).join('\n'),
    checksSection: checksSection(executorRequest('intake')),
    roleSystem: ['negotiate', 'judge', 'arbitrate', 'resolve'].map((p) => roleSystem({ ...base, purpose: p, mayRun: true, question: null } as never)).join('\n'),
    roleBrief: [negotiate, judge, arbitrate, resolve].map((r) => roleBrief(r)).join('\n'),
    judgeBrief: judgeBrief(judge),
    arbitrateBrief: arbitrateBrief(arbitrate),
    resolveBrief: resolveBrief(resolve),
    intakeBrief: intakeBrief(executorRequest('intake')),
    workBrief: workBrief(executorRequest('execute')),
    intakePrompt: intakePrompt(executorRequest('intake')),
    workPrompt: workPrompt(executorRequest('execute')),
    rolePrompt: [negotiate, resolve, arbitrate].map((r) => rolePrompt(r)).join('\n'),
    commandsPrompt: commandsPrompt(judge),
    judgePrompt: judgePrompt(judge, []),
    correctionPrompt: correctionPrompt(executorRequest('execute'), { outcome: 'change' }, 'a reason'),
  };
  // The criteria really are rendered (so that the planted word could have been): the work order's text names both checks.
  assert.match(texts.agreementSection ?? '', /unit/);
  assert.match(texts.agreementSection ?? '', /holdout/);
  assert.match(texts.workPrompt ?? '', /holdout/);
  for (const [name, text] of Object.entries(texts)) {
    assert.ok(text.length > 0, `${name} rendered nothing`);
    assert.ok(!text.includes(PLANTED), `${name} carries the owner's text`);
  }
});
