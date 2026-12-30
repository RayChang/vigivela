// Drills of stage 3, "the owner's rules" (tasks/2026-12-12-policy-and-rules).
// The project's owner accepts a policy; from then on the service decides at
// the gates the policy gives it, by rules in code: it starts an order an
// admission rule covers, and it lets an order widen inside bounds the owner
// accepted. Everything else reaches a person as before. No model is involved.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderStatus } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { VERSION } from '../../src/core/version.ts';
import { cleanup, queryDb, runCli, startService } from '../helpers/harness.ts';
import {
  acceptChecks,
  acceptPolicy,
  checksFile,
  decideOk,
  inState,
  pendingKind,
  policy,
  policyFile,
  proposal,
  report,
  script,
  setup as baseSetup,
  submit,
  until,
  writeFiles,
  type Drill,
} from '../helpers/orders.ts';

afterEach(cleanup);

// As the shared setup; `options` may carry a policy to accept beside the service's environment.
async function setup(executorScript: unknown, files: Record<string, string> = {}, name = 'project', options: { policy?: Record<string, unknown> } & Record<string, unknown> = {}): Promise<Drill> {
  const { policy: rules, ...env } = options;
  const d = await baseSetup(executorScript, files, name, env as Record<string, string>);
  if (rules) await acceptPolicy(d, rules);
  return d;
}

const DOCS_RULE = { id: 'docs', writes: ['docs'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 3 };
const CEILINGS = { orderTokens: 100_000, dailyTokens: 1_000_000, ordersPerDay: 50 };
// The service starts orders and widens them by itself, inside docs/.
const AUTO = { gates: { start: 'auto', change: 'auto' }, admission: [DOCS_RULE], change: { widenWithin: ['docs'], maxWidenings: 2, maxRequests: 3 }, ceilings: CEILINGS };
const BUDGET = { maxTokens: 20_000, maxAttempts: 2 };

const contains = (id: string, path: string, text = 'done'): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const deliver = (...paths: string[]): Record<string, unknown>[] => paths.map((path) => ({ path, description: `The file ${path}.` }));
// A work order that delivers the given files, each read by a criterion of its own (A, B, ...).
const order = (paths: string[], overrides: Record<string, unknown> = {}): Record<string, unknown> =>
  proposal({ deliverables: deliver(...paths), criteria: paths.map((path, i) => contains(String.fromCharCode(65 + i), path)), budget: BUDGET, ...overrides });
const files = (...paths: string[]): Record<string, unknown> => ({ respond: 'artifacts', files: paths.map((path) => ({ path, content: 'done\n' })) });
const use = (callId: string, totalTokens: number): Record<string, unknown> => ({ callId, phase: 'execution', source: 'scripted-provider', inputTokens: null, outputTokens: null, totalTokens });
// An order that delivers one file and nothing else happens.
const plain = (match: string, path: string, overrides: Record<string, unknown> = {}, execute: unknown[] = [files(path)]): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: order([path], overrides) }],
  execute,
});
// An order that, at revision 1, asks to change its agreement to `changed`.
const changing = (match: string, first: Record<string, unknown>, changed: Record<string, unknown>, then: unknown, reason = 'The work needs more than was agreed.'): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: first }],
  execute: [{ when: { revision: 1 }, then: { respond: 'change', reason, proposal: changed }, else: then }],
});

interface Concluded {
  gate: string;
  mode: string;
  verdict: string;
  rule_id: string | null;
  policy_digest: string;
  person_command: string | null;
  agreed: number | null;
  reason: string;
}
const concluded = (d: Drill, orderId: string): Concluded[] =>
  queryDb<Concluded>(d.sb, 'SELECT gate, mode, verdict, rule_id, policy_digest, person_command, agreed, reason FROM system_decisions WHERE order_id = ? ORDER BY decided_at, rowid', orderId);
const events = (d: Drill, orderId: string): { kind: string; actor: string }[] => queryDb<{ kind: string; actor: string }>(d.sb, 'SELECT kind, actor FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
const grants = (d: Drill, orderId: string): { revision: number; policy: string; actor: string; policy_digest: string | null; rule_id: string | null }[] =>
  queryDb(d.sb, 'SELECT revision, policy, actor, policy_digest, rule_id FROM authorizations WHERE order_id = ? ORDER BY revision', orderId);
const detail = (s: OrderStatus): string => s.waiting?.detail ?? '';

test('an order an admission rule covers starts without approval on a standing authorization; one outside every rule waits for approval as before', async () => {
  const d = await setup(
    script([
      plain('docs note', 'docs/a.md'),
      plain('source file', 'src/x.txt'),
      plain('unbounded note', 'docs/u.md', { budget: { maxTokens: null, maxAttempts: 2 } }),
      plain('large note', 'docs/l.md', { budget: { maxTokens: 60_000, maxAttempts: 2 } }),
      plain('long note', 'docs/t.md', { budget: { maxTokens: 20_000, maxAttempts: 5 } }),
    ]),
    {},
    'project',
    { policy: AUTO },
  );
  const digest = (await policy(d)).accepted?.digest;
  assert.match(digest ?? '', /^sha256:[0-9a-f]{64}$/);

  const orderId = await submit(d, 'Write the docs note');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  // Nobody approved it: the service admitted it by the rule, and says by which.
  const kinds = events(d, orderId);
  assert.equal(kinds.filter((e) => e.kind === 'contract_proposed' || e.kind === 'approved').length, 0);
  assert.deepEqual(kinds.filter((e) => e.kind === 'admitted'), [{ kind: 'admitted', actor: 'service' }]);
  assert.deepEqual(grants(d, orderId), [{ revision: 1, policy: 'standing_policy', actor: 'service', policy_digest: digest, rule_id: 'docs' }]);
  const grant = closed.workOrder?.authorization;
  assert.equal(grant?.policy, 'standing_policy');
  assert.equal(grant?.policyDigest, digest);
  assert.equal(grant?.ruleId, 'docs');
  assert.deepEqual(grant?.limits, BUDGET);
  assert.deepEqual(
    Object.keys(grant ?? {}).sort(),
    ['actor', 'authorizationId', 'executor', 'grantedAt', 'grantedCapabilities', 'limits', 'policy', 'policyDigest', 'revision', 'revokeReason', 'revokedAt', 'ruleId'],
  );

  // The report names the decision the service took, with the policy and the rule.
  const r = (await report(d, orderId)).report;
  assert.ok(r?.autonomy);
  assert.equal(r.interventions.approvals, 0);
  assert.deepEqual(r.interventions.events.filter((e) => e.actor.startsWith('person:')), []);
  assert.deepEqual(
    r.autonomy.decisions.map((x) => [x.gate, x.mode, x.decider, x.verdict, x.policyDigest, x.ruleId]),
    [['start', 'auto', 'rule', 'allow', digest, 'docs']],
  );
  assert.match(r.autonomy.decisions[0]?.reason ?? '', /^Admission rule docs covers the order \(1 deliverable\(s\), 20000 tokens, 2 attempt\(s\)\), inside the ceilings\.$/);
  assert.deepEqual(r.autonomy.referred, []);
  const text = (await runCli(d.sb, d.project, ['report', orderId])).stdout;
  assert.match(text, new RegExp(`decision start: allow by rule docs at .* \\(policy ${digest}\\)`));
  assert.match((await runCli(d.sb, d.project, ['status', orderId])).stdout, new RegExp(`by rule docs of policy ${digest}, without approval`));

  // Outside every rule: a person approves, as before, and is told why the rules did not.
  for (const [request, why] of [
    ['Write the source file', /The rules did not start it by themselves: No admission rule covers the order \(docs: src\/x\.txt is outside its paths\)\./],
    ['Write the unbounded note', /The rules did not start it by themselves: No admission rule covers the order \(docs: the order has no token limit\)\./],
    ['Write the large note', /No admission rule covers the order \(docs: the token limit of 60000 is above its 50000\)\./],
    ['Write the long note', /No admission rule covers the order \(docs: the attempt limit of 5 is above its 3\)\./],
  ] as const) {
    const outside = await submit(d, request);
    const asked = await until(d, outside, 'the approval decision', pendingKind('approve_revision'));
    assert.match(detail(asked), why);
    assert.deepEqual(grants(d, outside), []);
    assert.deepEqual(
      concluded(d, outside).map((c) => [c.gate, c.mode, c.verdict, c.rule_id, c.person_command, c.agreed]),
      [['start', 'auto', 'escalate', null, null, null]],
    );
    await decideOk(d, 'approve', outside, asked.stateVersion);
    const done = await until(d, outside, 'closure', inState('closed'));
    assert.equal(done.outcome, 'succeeded');
    assert.deepEqual(grants(d, outside).map((g) => [g.policy, g.policy_digest, g.rule_id]), [['explicit_approval', null, null]]);
    const referred = (await report(d, outside)).report?.autonomy?.referred ?? [];
    assert.deepEqual(
      referred.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed, x.policyDigest]),
      [['start', 'auto', 'escalate', 'approve', null, digest]],
    );
    assert.deepEqual((await report(d, outside)).report?.autonomy?.decisions, []);
  }
  assert.deepEqual(Object.keys((await report(d, orderId)).report?.autonomy ?? {}).sort(), ['assumptions', 'blocks', 'decisions', 'leftOut', 'referred', 'refused', 'resolverAnswers', 'verification']);
});

test('a policy is refused when a gate is in auto without ceilings, or when it names what this version does not act on; nothing is in force until a valid one is accepted by its digest', async () => {
  const d = await setup(script([plain('docs note', 'docs/a.md'), plain('second note', 'docs/b.md'), plain('third note', 'docs/c.md'), plain('fourth note', 'docs/d.md')]));
  const none = await policy(d);
  assert.equal(none.accepted, null);
  assert.deepEqual(none.file, { status: 'missing' });

  for (const [value, reason] of [
    [{ gates: { start: 'auto' }, ceilings: undefined }, /gates\.start is "auto", so "ceilings" must give ordersPerDay \(and orderTokens and dailyTokens where tokens are to be bounded\): the system decides nothing by itself without a ceiling/],
    [{ gates: { resume: 'auto' }, ceilings: { orderTokens: 1, dailyTokens: 1 } }, /ceilings\.ordersPerDay must be a whole number of at least 1/],
    [{ acceptance: { tiers: {} } }, /acceptance has unknown field "tiers"/],
    [{ gates: { accept: 'auto' } }, /gates\.accept is "auto", so acceptance\.evaluatorMayJudge must be true/],
    [{ gates: { clarify: 'shadow' } }, /gates\.clarify is "shadow", so limits\.resolutionRuns must be at least 1/],
    [{ gates: { unblock: 'auto' } }, /gates\.unblock is "auto", so limits\.resolutionRuns must be at least 1/],
    [{ gates: { start: 'always' } }, /gates\.start must be one of person, shadow, auto/],
    [{ gates: { restart: 'auto' } }, /gates has the unknown gate "restart"/],
    [{ admission: [{ id: 'cfg', writes: ['.vigivela'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] lies in \.vigivela/],
    [{ admission: [{ id: 'net', writes: ['docs'], maxTokens: 1, maxAttempts: 1, network: true }] }, /admission\[0\] has unknown field "network"/],
    [{ admission: [{ id: 'up', writes: ['../elsewhere'], maxTokens: 1, maxAttempts: 1 }] }, /admission\[0\]\.writes\[0\] must be a project-relative path/],
    [{ admission: [DOCS_RULE, DOCS_RULE] }, /the admission rule ID "docs" is used twice/],
    [{ change: { widenWithin: ['docs'], budgetExtension: 2 } }, /change has unknown field "budgetExtension"/],
    [{ limits: { reviewRound: 2 } }, /limits has the unknown limit "reviewRound"/],
    [{ limits: { reviewRounds: 1.5 } }, /limits\.reviewRounds must be a whole number/],
    [{ schemaVersion: 2 }, /"schemaVersion" must be 1/],
  ] as const) {
    await writeFiles(d.project, { '.vigivela/policy.json': policyFile(value as Record<string, unknown>) });
    const view = await policy(d);
    assert.equal(view.file.status, 'invalid', JSON.stringify(value));
    assert.match(view.file.status === 'invalid' ? view.file.reason : '', reason);
    assert.equal(view.accepted, null);
    assert.equal(view.upToDate, false);
    const refused = await runCli(d.sb, d.project, ['policy', 'accept', '--digest', (view.file.status === 'invalid' && view.file.digest) || 'sha256:none', '--json']);
    assert.equal(refused.code, EXIT.usage, refused.stdout);
    assert.equal(refused.json<ErrorRecord>().error.code, 'invalid_request');
    assert.match(refused.json<ErrorRecord>().error.message, reason);
  }
  await writeFiles(d.project, { '.vigivela/policy.json': 'not json' });
  assert.match(((await policy(d)).file as { reason?: string }).reason ?? '', /it is not valid JSON/);

  // A valid file is nothing until it is accepted: the order waits for a person and the rules are not asked.
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile(AUTO) });
  const shown = await policy(d);
  assert.equal(shown.file.status, 'ok');
  assert.equal(shown.accepted, null);
  const first = await submit(d, 'Write the docs note');
  const asked = await until(d, first, 'the approval decision', pendingKind('approve_revision'));
  assert.doesNotMatch(detail(asked), /The rules/);
  assert.deepEqual(concluded(d, first), []);

  // Accepted by the digest the owner reviewed, and by no other.
  const stale = await runCli(d.sb, d.project, ['policy', 'accept', '--digest', `sha256:${'0'.repeat(64)}`, '--json']);
  assert.equal(stale.code, EXIT.conflict, stale.stdout);
  assert.equal(stale.json<ErrorRecord>().error.code, 'policy_changed');
  assert.equal((await policy(d)).accepted, null);
  const noDigest = await runCli(d.sb, d.project, ['policy', 'accept', '--json']);
  assert.equal(noDigest.code, EXIT.usage, noDigest.stdout);
  const accepted = await acceptPolicy(d);
  assert.equal(accepted.accepted?.source, 'file');
  assert.match(accepted.accepted?.acceptedBy ?? '', /^person:/);
  assert.deepEqual(accepted.accepted?.rules.gates, { clarify: 'person', start: 'auto', change: 'auto', accept: 'person', unblock: 'person', resume: 'person' });
  assert.deepEqual(Object.keys(accepted).sort(), ['accepted', 'basic', 'file', 'path', 'projectId', 'reach', 'schemaVersion', 'shadow', 'upToDate', 'wallInForce']);
  // As `vigivela policy --json` returns it with no hold in force: `holds` is absent (it is present only while a hold is).
  assert.deepEqual(Object.keys(await policy(d)).sort(), ['accepted', 'basic', 'file', 'path', 'projectId', 'reach', 'schemaVersion', 'shadow', 'upToDate', 'wallInForce']);
  assert.deepEqual(Object.keys((await policy(d)).reach ?? {}).sort(), ['attempts', 'effort', 'mayStopEarlier', 'rounds']);
  assert.deepEqual(Object.keys(accepted.accepted ?? {}).sort(), ['acceptedAt', 'acceptedBy', 'digest', 'path', 'rules', 'source']);
  assert.deepEqual(Object.keys(accepted.accepted?.rules ?? {}).sort(), ['acceptance', 'admission', 'ceilings', 'change', 'deliversByItself', 'gates', 'limits']);
  assert.deepEqual(Object.keys(accepted.accepted?.rules.acceptance ?? {}).sort(), ['auditSample', 'evaluatorMayJudge', 'evaluatorMayRun', 'secondLookModel']);
  assert.deepEqual(Object.keys(accepted.accepted?.rules.change ?? {}).sort(), ['arbiter', 'maxRequests', 'maxWidenings', 'widenBeside', 'widenWithin']);
  assert.deepEqual(Object.keys(accepted.accepted?.rules.limits ?? {}).sort(), [
    'budgetExtension',
    'negotiationRounds',
    'noProgress',
    'refusalsInARow',
    'refusalsPerAttempt',
    'resolutionRuns',
    'resolutionShare',
    'resumeAttempts',
    'resumeFirstDelaySeconds',
    'resumeMaxWaitHours',
    'reviewRounds',
  ]);
  // Accepting it again adds nothing.
  await acceptPolicy(d);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM project_policy_sets')[0]?.n, 1);

  // The order that was waiting stays a person's; the next one is the service's.
  assert.equal((await until(d, first, 'still the approval decision', pendingKind('approve_revision'))).stateVersion, asked.stateVersion);
  const second = await submit(d, 'Write the second note');
  assert.equal((await until(d, second, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(grants(d, second).map((g) => g.policy), ['standing_policy']);

  // A change to the file has no effect until it is accepted: the service decides from its own copy.
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ gates: { start: 'person' } }) });
  const edited = await policy(d);
  assert.equal(edited.upToDate, false);
  assert.equal(edited.accepted?.digest, accepted.accepted?.digest);
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /which differs from the accepted policy; the accepted one stays in force until you accept it/);
  // Nor does a restart of the service change what is in force.
  await d.service.stop();
  d.service = await startService(d.sb);
  const third = await submit(d, 'Write the third note');
  assert.equal((await until(d, third, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(grants(d, third).map((g) => [g.policy, g.policy_digest]), [['standing_policy', accepted.accepted?.digest]]);

  // Accepted, the new file takes the gate back.
  await acceptPolicy(d);
  const fourth = await submit(d, 'Write the fourth note');
  await until(d, fourth, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(concluded(d, fourth), []);
});

const CHECKS = checksFile([{ name: 'docs-check', expected: 'The docs hold the note.', run: ['sh', 'tools/check.sh'], appliesTo: ['docs'] }]);
const CHECKED = { '.vigivela/checks.json': CHECKS, 'tools/check.sh': 'test -d docs\n' };

test('a widening inside what the policy allows becomes a new revision with its standing checks and its own authorization; the earlier revision is kept, superseded', async () => {
  const d = await setup(
    script([changing('docs note', order(['docs/a.md']), order(['docs/a.md', 'docs/b.md']), files('docs/a.md', 'docs/b.md'), 'The note needs an index beside it.'), plain('plain note', 'docs/p.md')]),
    CHECKED,
  );
  await acceptChecks(d);
  const digest = (await acceptPolicy(d, AUTO)).accepted?.digest;

  const orderId = await submit(d, 'Write the docs note');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  // No person was asked at any point.
  const kinds = events(d, orderId);
  assert.equal(kinds.filter((e) => ['contract_proposed', 'approved', 'change_proposed', 'change_approved'].includes(e.kind)).length, 0);
  assert.deepEqual(kinds.filter((e) => e.kind === 'admitted' || e.kind === 'change_admitted'), [
    { kind: 'admitted', actor: 'service' },
    { kind: 'change_admitted', actor: 'service' },
  ]);

  // Two revisions, each on its own grant by the rule.
  const revisions = queryDb<{ revision: number; status: string; work_order: string }>(d.sb, 'SELECT revision, status, work_order FROM order_revisions WHERE order_id = ? ORDER BY revision', orderId);
  assert.deepEqual(
    revisions.map((r) => [r.revision, r.status]),
    [
      [1, 'superseded'],
      [2, 'approved'],
    ],
  );
  const [first, second] = revisions.map((r) => JSON.parse(r.work_order) as { deliverables: { path: string }[]; criteria: { id: string }[] });
  assert.deepEqual(first?.deliverables.map((x) => x.path), ['docs/a.md'], 'the earlier revision is as it was agreed');
  assert.deepEqual(first?.criteria.map((c) => c.id).sort(), ['A', 'check:docs-check']);
  assert.deepEqual(second?.deliverables.map((x) => x.path), ['docs/a.md', 'docs/b.md']);
  // The standing check of the project is on the new revision too, whatever the executor proposed.
  assert.deepEqual(second?.criteria.map((c) => c.id).sort(), ['A', 'B', 'check:docs-check']);
  assert.deepEqual(grants(d, orderId), [
    { revision: 1, policy: 'standing_policy', actor: 'service', policy_digest: digest, rule_id: 'docs' },
    { revision: 2, policy: 'standing_policy', actor: 'service', policy_digest: digest, rule_id: 'docs' },
  ]);
  const claims = queryDb<{ revision: number; status: string }>(d.sb, 'SELECT revision, status FROM claims WHERE order_id = ? ORDER BY fence', orderId);
  assert.deepEqual(
    claims.map((c) => [c.revision, c.status]),
    [
      [1, 'released'],
      [2, 'completed'],
    ],
  );

  const r = (await report(d, orderId)).report;
  assert.ok(r?.autonomy);
  assert.equal(r.revision, 2);
  assert.equal(r.interventions.approvals, 0);
  assert.equal(r.finalReview?.passed, 3);
  assert.deepEqual(
    r.earlierRevisions.map((e) => [e.revision, e.status]),
    [[1, 'superseded']],
  );
  assert.deepEqual(
    r.autonomy.decisions.map((x) => [x.gate, x.mode, x.verdict, x.policyDigest, x.ruleId]),
    [
      ['start', 'auto', 'allow', digest, 'docs'],
      ['change', 'auto', 'allow', digest, 'docs'],
    ],
  );
  assert.match(r.autonomy.decisions[1]?.reason ?? '', /^An autonomous change: it adds docs\/b\.md and 1 criterion\(s\) and alters nothing agreed\. Admission rule docs covers the widened order\.$/);

  // While the checks file in the project is not the accepted one, starting an order is a person's.
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([]) });
  const later = await submit(d, 'Write the plain note');
  const held = await until(d, later, 'the approval decision', pendingKind('approve_revision'));
  assert.match(detail(held), /The rules did not start it by themselves: The checks file in the project is not the accepted one\./);
});

test('a proposal that alters what was agreed, or lists what a check rests on, or goes beyond the bounds, waits for a person', async () => {
  const stop = { stopConditions: ['Stop if the note would be longer than one page.'] };
  const reworded = { ...contains('A', 'docs/r.md'), expected: 'docs/r.md says something like done' };
  const d = await setup(
    script([
      // An existing criterion reworded.
      changing('reworded note', order(['docs/r.md']), order(['docs/r.md'], { criteria: [reworded] }), files('docs/r.md')),
      // A criterion dropped while a deliverable is added.
      changing('dropped note', order(['docs/d.md', 'docs/e.md']), order(['docs/d.md', 'docs/e.md', 'docs/f.md'], { criteria: [contains('A', 'docs/d.md'), contains('C', 'docs/f.md')] }), files('docs/d.md', 'docs/e.md', 'docs/f.md')),
      // A stop condition dropped.
      changing('stopping note', order(['docs/s.md'], stop), order(['docs/s.md', 'docs/s2.md']), files('docs/s.md', 'docs/s2.md')),
      // A larger budget.
      changing('costly note', order(['docs/c.md']), order(['docs/c.md', 'docs/c2.md'], { budget: { maxTokens: 30_000, maxAttempts: 2 } }), files('docs/c.md', 'docs/c2.md')),
      // The script a registered check runs.
      changing('script note', order(['docs/p.md']), order(['docs/p.md', 'tools/check.sh']), files('docs/p.md')),
      // A file outside what the policy lets an order widen to.
      changing('wide note', order(['docs/w.md']), order(['docs/w.md', 'src/w.txt']), files('docs/w.md', 'src/w.txt')),
    ]),
    CHECKED,
  );
  await acceptChecks(d);
  // The policy would let an order widen into tools/ and src/ is left out: what stops the script is the floor, not the bounds.
  await acceptPolicy(d, { ...AUTO, admission: [{ ...DOCS_RULE, writes: ['docs', 'tools', 'src'] }], change: { widenWithin: ['docs', 'tools'], maxWidenings: 2, maxRequests: 3 } });

  for (const [request, changed, why] of [
    ['Write the reworded note', ['criteria'], /The rules did not allow it by themselves: It removes or alters a criterion of the agreement: A\./],
    ['Write the dropped note', ['deliverables', 'criteria'], /It removes or alters a criterion of the agreement: B\./],
    ['Write the stopping note', ['deliverables', 'criteria', 'stopConditions'], /It changes stopConditions; the system may only add deliverables and criteria\./],
    ['Write the costly note', ['deliverables', 'criteria', 'budget'], /It changes budget; the system may only add deliverables and criteria\./],
    ['Write the script note', ['deliverables', 'criteria'], /The order may change what a check rests on: tools\/check\.sh/],
    ['Write the wide note', ['deliverables', 'criteria'], /src\/w\.txt is outside what the policy lets an order widen to\./],
  ] as const) {
    const orderId = await submit(d, request);
    const asked = await until(d, orderId, `the change decision of "${request}"`, pendingKind('approve_change'));
    const pending = asked.pendingDecision;
    assert.ok(pending?.kind === 'approve_change');
    assert.deepEqual([...pending.changed].sort(), [...changed].sort(), request);
    assert.match(detail(asked), why, request);
    assert.equal(asked.revision, 1, 'the agreement in force is unchanged');
    // The order started by the rule; the change is the person's.
    assert.deepEqual(
      concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict]),
      [
        ['start', 'auto', 'allow'],
        ['change', 'auto', 'escalate'],
      ],
      request,
    );
    assert.deepEqual(grants(d, orderId).map((g) => [g.revision, g.policy]), [[1, 'standing_policy']]);
    if (request !== 'Write the reworded note') {
      await decideOk(d, 'cancel', orderId, asked.stateVersion, 'Not this way.');
      continue;
    }
    // A person may approve what the rules would not: revision 2 runs on the person's grant.
    await decideOk(d, 'approve', orderId, asked.stateVersion);
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    assert.deepEqual(
      grants(d, orderId).map((g) => [g.revision, g.policy, g.rule_id]),
      [
        [1, 'standing_policy', 'docs'],
        [2, 'explicit_approval', null],
      ],
    );
    const autonomy = (await report(d, orderId)).report?.autonomy;
    assert.deepEqual(autonomy?.decisions.map((x) => [x.gate, x.verdict]), [['start', 'allow']]);
    assert.deepEqual(autonomy?.referred?.map((x) => [x.gate, x.mode, x.verdict, x.person?.command, x.agreed]), [['change', 'auto', 'escalate', 'approve', null]]);
  }

  // An added deliverable that no check reads is a person's. (Above, the project's standing check applies to all of docs/.)
  const bare = await setup(script([changing('unread note', order(['docs/u.md']), order(['docs/u.md', 'docs/u2.md'], { criteria: [contains('A', 'docs/u.md')] }), files('docs/u.md', 'docs/u2.md'))]), {}, 'bare', {
    policy: AUTO,
  });
  const unread = await submit(bare, 'Write the unread note');
  const held = await until(bare, unread, 'the change decision', pendingKind('approve_change'));
  assert.match(detail(held), /The rules did not allow it by themselves: No check reads the added docs\/u2\.md\./);
});

test('the caps on changes: the service widens an order as often as the policy says, and an order asks as often as it says', async () => {
  // One widening by the service an order; the second request is a person's.
  // Each request uses an attempt (attempt limits count across revisions), so the order has three.
  const three = { budget: { maxTokens: 20_000, maxAttempts: 3 } };
  const twice = {
    match: 'growing note',
    intake: [{ respond: 'proposal', proposal: order(['docs/g.md'], three) }],
    execute: [
      {
        when: { revision: 1 },
        then: { respond: 'change', reason: 'An index is needed.', proposal: order(['docs/g.md', 'docs/g2.md'], three) },
        else: { when: { revision: 2 }, then: { respond: 'change', reason: 'And a glossary.', proposal: order(['docs/g.md', 'docs/g2.md', 'docs/g3.md'], three) }, else: files('docs/g.md', 'docs/g2.md', 'docs/g3.md') },
      },
    ],
  };
  const d = await setup(script([twice]), {}, 'project', { policy: { ...AUTO, change: { widenWithin: ['docs'], maxWidenings: 1, maxRequests: 5 } } });
  const orderId = await submit(d, 'Write the growing note');
  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  assert.equal(asked.revision, 2, 'the first widening was the service\'s');
  assert.match(detail(asked), /The rules did not allow it by themselves: The system has changed this order's agreement 1 time\(s\) by itself; the cap is 1\./);
  await decideOk(d, 'approve', orderId, asked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 3);
  assert.deepEqual(
    grants(d, orderId).map((g) => [g.revision, g.policy]),
    [
      [1, 'standing_policy'],
      [2, 'standing_policy'],
      [3, 'explicit_approval'],
    ],
  );

  // The cap on requests counts every request, whoever decided it.
  const capped = await setup(script([twice]), {}, 'capped', { policy: { ...AUTO, change: { widenWithin: ['docs'], maxWidenings: 5, maxRequests: 1 } } });
  const second = await submit(capped, 'Write the growing note');
  const stopped = await until(capped, second, 'the change decision', pendingKind('approve_change'));
  assert.equal(stopped.revision, 2);
  assert.match(detail(stopped), /The order has made 1 change request\(s\) before this one; the cap is 1\./);

  // With no change rule at all, every change is a person's.
  const none = await setup(script([twice]), {}, 'none', { policy: { gates: { start: 'auto', change: 'auto' }, admission: [DOCS_RULE], ceilings: CEILINGS } });
  const third = await submit(none, 'Write the growing note');
  const first = await until(none, third, 'the change decision', pendingKind('approve_change'));
  assert.equal(first.revision, 1);
  assert.match(detail(first), /docs\/g2\.md is outside what the policy lets an order widen to\./);
});

test('an order that would pass a ceiling waits for a person, who may still approve it', async () => {
  const rule = { ...DOCS_RULE, maxTokens: 90_000 };
  // The ceiling on one order.
  const d = await setup(script([plain('heavy note', 'docs/h.md', { budget: { maxTokens: 40_000, maxAttempts: 2 } })]), {}, 'order', {
    policy: { ...AUTO, admission: [rule], ceilings: { orderTokens: 30_000, dailyTokens: 1_000_000, ordersPerDay: 50 } },
  });
  const heavy = await submit(d, 'Write the heavy note');
  const asked = await until(d, heavy, 'the approval decision', pendingKind('approve_revision'));
  assert.match(detail(asked), /The rules did not start it by themselves: The token limit of 40000 is above the ceiling for one order \(30000\)\./);
  await decideOk(d, 'approve', heavy, asked.stateVersion);
  assert.equal((await until(d, heavy, 'closure', inState('closed'))).outcome, 'succeeded');

  // The ceiling on orders started in 24 hours.
  const perDay = await setup(script([plain('first note', 'docs/1.md'), plain('second note', 'docs/2.md')]), {}, 'per-day', {
    policy: { ...AUTO, ceilings: { orderTokens: 100_000, dailyTokens: 1_000_000, ordersPerDay: 1 } },
  });
  const one = await submit(perDay, 'Write the first note');
  assert.equal((await until(perDay, one, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(grants(perDay, one).map((g) => g.policy), ['standing_policy']);
  const two = await submit(perDay, 'Write the second note');
  assert.match(detail(await until(perDay, two, 'the approval decision', pendingKind('approve_revision'))), /The system started 1 order\(s\) in the last 24 hours; the ceiling is 1\./);

  // The ceiling on tokens in 24 hours counts what was used and what the open orders the service started may still use.
  const daily = await setup(
    script([
      plain('used note', 'docs/u.md', {}, [{ ...files('docs/u.md'), usage: [use('call-used', 12_000)] }]),
      plain('open note', 'docs/o.md', {}, [{ respond: 'error', message: 'The work cannot go on.', retryable: false, usage: [use('call-open', 3_000)] }]),
      plain('late note', 'docs/l.md'),
    ]),
    {},
    'daily',
    { policy: { ...AUTO, ceilings: { orderTokens: 100_000, dailyTokens: 45_000, ordersPerDay: 50 } } },
  );
  const used = await submit(daily, 'Write the used note');
  assert.equal((await until(daily, used, 'closure', inState('closed'))).outcome, 'succeeded');
  // 12000 used + 20000 for this one = 32000: inside 45000.
  const open = await submit(daily, 'Write the open note');
  await until(daily, open, 'the block', pendingKind('resolve_block'));
  assert.deepEqual(grants(daily, open).map((g) => g.policy), ['standing_policy']);
  // 15000 used + 17000 left to the open order + 20000 for this one = 52000: above 45000.
  const late = await submit(daily, 'Write the late note');
  const held = await until(daily, late, 'the approval decision', pendingKind('approve_revision'));
  assert.match(
    detail(held),
    /The rules did not start it by themselves: With this order the project could reach 52000 tokens in 24 hours \(15000 used, 17000 left to other orders the system started\); the ceiling is 45000\./,
  );
  // A ceiling stops the service from deciding, not a person.
  await decideOk(daily, 'approve', late, held.stateVersion);
  assert.equal((await until(daily, late, 'closure', inState('closed'))).outcome, 'succeeded');
});

test('in shadow the person decides, the conclusion of the rules is recorded beside it, and agreement and disagreement are counted', async () => {
  const d = await setup(
    script([
      plain('agreed note', 'docs/a.md'),
      plain('declined note', 'docs/b.md'),
      plain('outside file', 'src/x.txt'),
      {
        match: 'widened note',
        intake: [{ respond: 'proposal', proposal: order(['docs/w.md']) }],
        // The first call asks for a change; the second, after the change was returned, finishes under the agreement in force.
        execute: [{ respond: 'change', reason: 'A second file would help.', proposal: order(['docs/w.md', 'docs/w2.md']) }, files('docs/w.md')],
      },
      plain('flaky note', 'docs/f.md', {}, [{ respond: 'error', message: 'The model service answered 529.', retryable: true }, files('docs/f.md')]),
    ]),
    {},
    'project',
    { policy: { ...AUTO, gates: { start: 'shadow', change: 'shadow', resume: 'shadow' } } },
  );
  const digest = (await policy(d)).accepted?.digest;

  // The rules would have started it. The person is asked as before and is not told what the rules concluded.
  const agreed = await submit(d, 'Write the agreed note');
  const asked = await until(d, agreed, 'the approval decision', pendingKind('approve_revision'));
  assert.doesNotMatch(detail(asked), /rules/i);
  assert.deepEqual((await policy(d)).shadow, [{ gate: 'start', decided: 0, agreed: 0, escalated: 0, waiting: 1 }]);
  await decideOk(d, 'approve', agreed, asked.stateVersion);
  assert.equal((await until(d, agreed, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(grants(d, agreed).map((g) => [g.policy, g.policy_digest, g.rule_id]), [['explicit_approval', null, null]]);
  assert.deepEqual(
    concluded(d, agreed).map((c) => [c.gate, c.mode, c.verdict, c.rule_id, c.policy_digest, c.person_command, c.agreed]),
    [['start', 'shadow', 'allow', 'docs', digest, 'approve', 1]],
  );
  const autonomy = (await report(d, agreed)).report?.autonomy;
  assert.deepEqual(autonomy?.decisions, [], 'the service decided nothing');
  const [referred] = autonomy?.referred ?? [];
  assert.deepEqual([referred?.gate, referred?.mode, referred?.decider, referred?.verdict, referred?.ruleId, referred?.policyDigest, referred?.agreed], ['start', 'shadow', 'rule', 'allow', 'docs', digest, true]);
  assert.equal(referred?.person?.command, 'approve');
  assert.match(referred?.person?.actor ?? '', /^person:/);
  assert.deepEqual(Object.keys(referred ?? {}).sort(), ['agreed', 'at', 'decider', 'gate', 'mode', 'person', 'policyDigest', 'reason', 'ruleId', 'verdict']);
  assert.deepEqual(Object.keys(referred?.person ?? {}).sort(), ['actor', 'at', 'command']);
  assert.match((await runCli(d.sb, d.project, ['report', agreed])).stdout, /shadow start: the rules said the service may decide \(Admission rule docs covers the order .*\); a person chose approve \(the same\)/);

  // The person decides otherwise.
  const declined = await submit(d, 'Write the declined note');
  await decideOk(d, 'cancel', declined, (await until(d, declined, 'the approval decision', pendingKind('approve_revision'))).stateVersion, 'Not needed.');
  assert.deepEqual(concluded(d, declined).map((c) => [c.verdict, c.person_command, c.agreed]), [['allow', 'cancel', 0]]);

  // The rules would have asked a person too: there is nothing to agree with.
  const outside = await submit(d, 'Write the outside file');
  await decideOk(d, 'approve', outside, (await until(d, outside, 'the approval decision', pendingKind('approve_revision'))).stateVersion);
  await until(d, outside, 'closure', inState('closed'));
  assert.deepEqual(concluded(d, outside).map((c) => [c.verdict, c.person_command, c.agreed]), [['escalate', 'approve', null]]);

  // A change in shadow: the person returns what the rules would have allowed.
  const widened = await submit(d, 'Write the widened note');
  await decideOk(d, 'approve', widened, (await until(d, widened, 'the approval decision', pendingKind('approve_revision'))).stateVersion);
  const change = await until(d, widened, 'the change decision', pendingKind('approve_change'));
  assert.doesNotMatch(detail(change), /rules/i);
  await decideOk(d, 'return', widened, change.stateVersion, 'Keep it to one file.');
  await until(d, widened, 'closure', inState('closed'));
  assert.deepEqual(
    concluded(d, widened).map((c) => [c.gate, c.mode, c.verdict, c.person_command, c.agreed]),
    [
      ['start', 'shadow', 'allow', 'approve', 1],
      ['change', 'shadow', 'allow', 'return', 0],
    ],
  );
  assert.deepEqual(grants(d, widened).map((g) => [g.revision, g.policy]), [[1, 'explicit_approval']]);

  // A retry in shadow: the service does not retry; the person does what it would have done.
  const flaky = await submit(d, 'Write the flaky note');
  await decideOk(d, 'approve', flaky, (await until(d, flaky, 'the approval decision', pendingKind('approve_revision'))).stateVersion);
  const waiting = await until(d, flaky, 'the wait', inState('waiting_for_retry'));
  assert.equal(waiting.nextAction.actor, 'person');
  assert.equal(waiting.blocks.find((b) => b.endedAt === null)?.resumeAt, null);
  await decideOk(d, 'retry', flaky, waiting.stateVersion);
  assert.equal((await until(d, flaky, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    concluded(d, flaky).map((c) => [c.gate, c.mode, c.verdict, c.person_command, c.agreed]),
    [
      ['start', 'shadow', 'allow', 'approve', 1],
      ['resume', 'shadow', 'allow', 'retry', 1],
    ],
  );
  assert.equal(events(d, flaky).filter((e) => e.kind === 'resumed').length, 0);

  // The counts the owner reads before handing a gate over.
  const view = await policy(d);
  assert.deepEqual(view.shadow, [
    { gate: 'change', decided: 1, agreed: 0, escalated: 0, waiting: 0 },
    { gate: 'resume', decided: 1, agreed: 1, escalated: 0, waiting: 0 },
    { gate: 'start', decided: 4, agreed: 3, escalated: 1, waiting: 0 },
  ]);
  const text = (await runCli(d.sb, d.project, ['policy'])).stdout;
  assert.match(text, /In shadow at start: a person decided 4 time\(s\) what the service would have decided by itself, 3 of them the same way; 1 more the rules gave to a person\./);
  assert.match(text, /In shadow at change: a person decided 1 time\(s\) what the service would have decided by itself, 0 of them the same way; 0 more the rules gave to a person\./);
});

test('without a wall every gate is a person\'s whatever the policy says, and nothing is concluded', async () => {
  const d = await setup(script([changing('docs note', order(['docs/a.md']), order(['docs/a.md', 'docs/b.md']), files('docs/a.md', 'docs/b.md'))]), {}, 'project', { policy: AUTO, VIGIVELA_WALL: 'off' });
  const view = await policy(d);
  assert.equal(view.wallInForce, false);
  assert.equal(view.accepted?.rules.gates.start, 'auto');
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /No wall is in force, so every gate is a person's whatever the policy says\./);

  const orderId = await submit(d, 'Write the docs note');
  const asked = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  assert.doesNotMatch(detail(asked), /The rules/);
  await decideOk(d, 'approve', orderId, asked.stateVersion);
  const change = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  assert.doesNotMatch(detail(change), /The rules/);
  await decideOk(d, 'approve', orderId, change.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(concluded(d, orderId), []);
  assert.deepEqual(grants(d, orderId).map((g) => g.policy), ['explicit_approval', 'explicit_approval']);
  const autonomy = (await report(d, orderId)).report?.autonomy;
  assert.deepEqual(autonomy?.decisions, []);
  assert.deepEqual(autonomy?.referred, []);
});

test('a project with no policy file accepts the basic policy of Vigivela with one command; its own policy file, once accepted, takes its place', async () => {
  // The basic policy has the evaluator review the draft before the work and puts an autonomous change to the arbiter first:
  // this executor plays both roles, agreeing and allowing.
  const agree = { respond: 'agree', procedures: [], needsPerson: [] };
  const arbiter = { respond: 'decision', verdict: 'allow', rules: ['change.widenBeside'], reason: 'It adds one file beside the first.' };
  // The order has no token limit, as an executor has none unless its owner sets one: the basic policy names none either.
  const unlimited = { budget: { maxTokens: null, maxAttempts: 2 } };
  const d = await setup(
    script([{ ...changing('source file', order(['src/x.txt'], unlimited), order(['src/x.txt', 'src/y.txt'], unlimited), files('src/x.txt', 'src/y.txt'), 'A second file belongs beside it.'), negotiate: [agree], arbitrate: [arbiter] }]),
  );
  const shown = await policy(d);
  assert.equal(shown.accepted, null, 'registering a project accepts nothing');
  assert.deepEqual(shown.file, { status: 'missing' });
  assert.equal(shown.basic.path, 'vigivela:basic-policy');
  assert.match(shown.basic.digest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(shown.basic.rules.gates, { clarify: 'shadow', start: 'shadow', change: 'auto', accept: 'shadow', unblock: 'shadow', resume: 'auto' });
  // No token limit, until there is enough data to judge one by (the user, 2026-12-19 and 2026-12-20).
  assert.deepEqual(shown.basic.rules.admission, [{ id: 'inside-the-project', writes: ['.'], capabilities: ['workspace.write'], maxTokens: null, maxAttempts: 6 }]);
  assert.deepEqual(shown.basic.rules.change, { widenWithin: [], widenBeside: true, maxWidenings: 3, maxRequests: 6, arbiter: true });
  assert.deepEqual(shown.basic.rules.acceptance, { evaluatorMayJudge: true, evaluatorMayRun: true, auditSample: 0, secondLookModel: null });
  assert.equal(shown.basic.rules.limits.negotiationRounds, 2);
  assert.equal(shown.basic.rules.limits.resolutionRuns, 2);
  assert.deepEqual(shown.basic.rules.ceilings, { orderTokens: null, dailyTokens: null, ordersPerDay: 20 });
  const text = (await runCli(d.sb, d.project, ['policy'])).stdout;
  assert.match(text, /No policy is accepted: every gate is a person's\./);
  assert.match(text, new RegExp(`To accept it: vigivela policy accept --basic --digest ${shown.basic.digest}`));

  // By the digest the owner reviewed, as any policy.
  const wrong = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', `sha256:${'0'.repeat(64)}`, '--json']);
  assert.equal(wrong.code, EXIT.conflict, wrong.stdout);
  assert.equal(wrong.json<ErrorRecord>().error.code, 'policy_changed');
  const noFile = await runCli(d.sb, d.project, ['policy', 'accept', '--digest', shown.basic.digest, '--json']);
  assert.equal(noFile.code, EXIT.notFound, noFile.stdout);
  assert.match(noFile.json<ErrorRecord>().error.message, /can accept the basic policy: vigivela policy accept --basic/);
  assert.equal((await policy(d)).accepted, null);

  const accepted = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', shown.basic.digest, '--json']);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const basic = await policy(d);
  assert.equal(basic.accepted?.source, 'basic');
  assert.equal(basic.accepted?.path, 'vigivela:basic-policy');
  assert.equal(basic.accepted?.digest, shown.basic.digest);
  assert.equal(basic.upToDate, true);
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /the basic policy stays in force until you accept a policy file/);
  // With no AI chosen, and so no number named, the project is told how far an order gets under the rules in force.
  assert.match((await runCli(d.sb, d.project, ['doctor'])).stdout, /With 6 attempt\(s\) and 5 round\(s\) of review, an order gets up to max effort\./);

  // Under it a person still starts an order (shadow), and the order widens beside what it delivers by itself.
  const orderId = await submit(d, 'Write the source file');
  const asked = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  assert.doesNotMatch(detail(asked), /rules/i);
  await decideOk(d, 'approve', orderId, asked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(
    grants(d, orderId).map((g) => [g.revision, g.policy, g.rule_id, g.policy_digest]),
    [
      [1, 'explicit_approval', null, null],
      [2, 'standing_policy', 'inside-the-project', shown.basic.digest],
    ],
  );
  assert.deepEqual(
    concluded(d, orderId).map((c) => [c.gate, c.mode, c.verdict, c.rule_id, c.person_command, c.agreed]),
    [
      ['start', 'shadow', 'allow', 'inside-the-project', 'approve', 1],
      ['change', 'auto', 'allow', 'inside-the-project', null, null],
    ],
  );
  // The person's approval names the policy in force when they decided (the audit trail, slice 5); the grant it made stays
  // without one, since a person granted it, not a policy.
  const approvals = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM journal WHERE kind = 'order.approve' AND order_id = ? AND outcome = 'done'", orderId);
  assert.deepEqual(approvals.map((a) => (JSON.parse(a.payload) as { policyDigest?: unknown }).policyDigest), [shown.basic.digest], 'the approval holds the digest of the policy in force');
  assert.equal(grants(d, orderId)[0]?.policy_digest, null);
  // The roles' calls record the wall they ran behind, here the wall of the service's own choice, and the version of
  // Vigivela that made them; this executor names no account.
  const SRT_BY_DEFAULT = [{ purpose: 'call', mode: 'srt', from: 'default' }];
  const roleCalls = queryDb<Record<string, unknown>>(d.sb, 'SELECT * FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);
  assert.deepEqual(
    roleCalls.map((r) => [r.purpose, typeof r.walls === 'string' ? JSON.parse(r.walls) : r.walls, r.vigivela_version, r.account_fingerprint]),
    [
      ['negotiate', SRT_BY_DEFAULT, VERSION, null],
      ['arbitrate', SRT_BY_DEFAULT, VERSION, null],
    ],
  );

  // Rules of the project's own take its place, once accepted and not before.
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ gates: { resume: 'auto' } }) });
  const own = await policy(d);
  assert.equal(own.upToDate, false);
  assert.equal(own.accepted?.source, 'basic');
  const again = await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', shown.basic.digest, '--json']);
  assert.equal(again.code, EXIT.usage, again.stdout);
  assert.match(again.json<ErrorRecord>().error.message, /The project has a policy file \(\.vigivela\/policy\.json\), so the basic policy does not apply/);
  const mine = await acceptPolicy(d);
  assert.equal(mine.accepted?.source, 'file');
  assert.deepEqual(mine.accepted?.rules.admission, []);
  // With the file gone the accepted file policy stays in force: nothing falls back by itself.
  await rm(join(d.project, '.vigivela/policy.json'));
  const gone = await policy(d);
  assert.equal(gone.accepted?.source, 'file');
  assert.equal(gone.upToDate, false);
  assert.match((await runCli(d.sb, d.project, ['policy'])).stdout, /The file is missing from the project now; the accepted policy stays in force\./);
});

// --- What the roles may do, in the words a person reads ---------------------------------------------------

test('policy prints what the evaluator may do and what the roles are given, for the basic policy and for a policy that gives them', async () => {
  const d = await baseSetup(script([]), { 'result.txt': 'old\n' });
  await runCli(d.sb, d.project, ['policy', 'accept', '--basic', '--digest', (await policy(d)).basic.digest]);
  const basic = (await runCli(d.sb, d.project, ['policy'])).stdout.split('\n');
  assert.ok(basic.includes('  evaluator: judges the criteria that need a judgment and may run commands on the candidate behind the wall'), basic.join('\n'));
  assert.ok(basic.includes('  roles:     2 round(s) of negotiation before work; the resolver asked up to 2 time(s) an order, within 0.2 of its tokens; no budget raised by rule'), basic.join('\n'));
  assert.ok(basic.includes('  arbiter:   a change the rules allow is put to the arbiter first; it can allow, deny or leave it to a person, and never allows what the rules do not'), basic.join('\n'));
  assert.ok(basic.includes('  gates:     clarify shadow, start shadow, change auto, accept shadow, unblock shadow, resume auto'), basic.join('\n'));

  await acceptPolicy(d, {
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: false },
    limits: { negotiationRounds: 2, resolutionRuns: 3, resolutionShare: 0.25, budgetExtension: { times: 1, factor: 0.5 } },
  });
  const judging = (await runCli(d.sb, d.project, ['policy'])).stdout.split('\n');
  assert.ok(judging.includes('  evaluator: judges the criteria that need a judgment; it may not run commands'), judging.join('\n'));
  assert.ok(
    judging.includes('  roles:     2 round(s) of negotiation before work; the resolver asked up to 3 time(s) an order, within 0.25 of its tokens; a used-up budget raised 1 time(s) by 0.5 of its limits'),
    judging.join('\n'),
  );
  const at = (lines: string[], start: string): number => lines.findIndex((l) => l.startsWith(start));
  assert.equal(at(judging, '  evaluator:'), at(judging, '  gates:') + 1);
  assert.equal(at(judging, '  roles:'), at(judging, '  limits:') + 1);

  await acceptPolicy(d, { acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true } });
  const running = (await runCli(d.sb, d.project, ['policy'])).stdout.split('\n');
  assert.ok(running.includes('  evaluator: judges the criteria that need a judgment and may run commands on the candidate behind the wall'), running.join('\n'));
});
