// Drill "Clarify and authorize" (plan §2). A known project rule answers an
// intake question; a genuinely ambiguous request pauses with a specific
// question, survives a restart, is answered and approved, and execution starts
// only once its grant exists.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { cleanup, queryDb, startService } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const RULE = 'Link reports are written to links.txt, one link per line.';

const SCRIPT = script([
  {
    match: 'link report',
    intake: [
      {
        when: { contextContains: RULE },
        then: { respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'links.txt', description: 'One link per line.' }] }) },
        else: { respond: 'question', question: 'Which file should hold the link report?', expectedDecision: 'A file path.' },
      },
    ],
  },
  {
    match: 'meeting summary',
    intake: [
      {
        respond: 'question',
        question: 'Which meeting: the planning meeting or the retrospective?',
        expectedDecision: 'planning or retrospective',
        evidence: ['Two meetings happened today.'],
      },
      {
        when: { answerContains: 'retrospective' },
        then: { respond: 'proposal', proposal: proposal({ goal: 'Summarize the retrospective.' }) },
        else: { respond: 'question', question: 'Please name the meeting.', expectedDecision: 'planning or retrospective' },
      },
    ],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'Retro summary.\n' }] }],
  },
]);

test('a project rule answers the intake question that a project without the rule has to ask', async () => {
  const withRule = await setup(SCRIPT, { 'AGENTS.md': `# Rules\n\n${RULE}\n` });
  const answered = await submit(withRule, 'Make the link report');
  const proposed = await until(withRule, answered, 'a proposal', pendingKind('approve_revision'));
  assert.equal(proposed.pendingQuestion, null);
  assert.equal(proposed.workOrder?.deliverables[0]?.path, 'links.txt');
  assert.ok(
    proposed.workOrder?.contextVersions.some((c) => c.path === 'AGENTS.md'),
    'the revision records the version of the rule it relied on',
  );
  assert.equal(queryDb<{ n: number }>(withRule.sb, 'SELECT count(*) AS n FROM questions').at(0)?.n, 0);

  // The same request in a project without the rule asks.
  const second = await setup(SCRIPT, {}, 'plain');
  const asked = await submit(second, 'Make the link report');
  const question = await until(second, asked, 'a question', pendingKind('answer_question'));
  assert.equal(question.pendingQuestion?.text, 'Which file should hold the link report?');
});

test('an ambiguous request pauses, survives a restart, and runs only after its revision is approved', async () => {
  const d = await setup(SCRIPT);
  const orderId = await submit(d, 'Write the meeting summary');
  const asked = await until(d, orderId, 'the question', pendingKind('answer_question'));
  assert.equal(asked.state, 'waiting_for_person');
  assert.equal(asked.pendingQuestion?.text, 'Which meeting: the planning meeting or the retrospective?');
  assert.equal(asked.pendingQuestion?.expectedDecision, 'planning or retrospective');
  assert.match(asked.nextAction.description, new RegExp(`vigivela reply ${orderId} .* --at ${asked.stateVersion}`));

  await d.service.kill();
  d.service = await startService(d.sb);
  const still = await status(d, orderId);
  assert.equal(still.stateVersion, asked.stateVersion, 'a restart changes nothing while the order waits');

  await decideOk(d, 'reply', orderId, asked.stateVersion, 'The retrospective.');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.equal(proposed.workOrder?.goal, 'Summarize the retrospective.');
  assert.equal(proposed.workOrder?.openQuestions[0]?.answer, 'The retrospective.');
  assert.equal(proposed.workOrder?.authorization, null);

  // Nothing runs before approval.
  const before = (table: string): number => queryDb<{ n: number }>(d.sb, `SELECT count(*) AS n FROM ${table} WHERE order_id = ?`, orderId)[0]?.n ?? -1;
  assert.equal(before('claims'), 0);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 0);
  assert.equal(before('authorizations'), 0);

  // Approval of an older displayed state is refused with the latest state.
  const stale = await decide(d, 'approve', orderId, asked.stateVersion);
  assert.equal(stale.code, 6);
  assert.equal(stale.json<{ error: { code: string; details: { latest: { stateVersion: number } } } }>().error.details.latest.stateVersion, proposed.stateVersion);

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));

  // The claim that ran was covered by the grant made at approval, for this revision.
  const grants = queryDb<{ authorization_id: string; revision: number; actor: string; granted_at: string; revoked_at: string | null }>(
    d.sb,
    'SELECT authorization_id, revision, actor, granted_at, revoked_at FROM authorizations WHERE order_id = ?',
    orderId,
  );
  assert.equal(grants.length, 1);
  assert.equal(grants[0]?.revision, 1);
  assert.match(grants[0]?.actor ?? '', /^person:/);
  const claims = queryDb<{ authorization_id: string; created_at: string; status: string }>(
    d.sb,
    'SELECT authorization_id, created_at, status FROM claims WHERE order_id = ?',
    orderId,
  );
  assert.equal(claims.length, 1);
  assert.equal(claims[0]?.authorization_id, grants[0]?.authorization_id);
  assert.ok((claims[0]?.created_at ?? '') >= (grants[0]?.granted_at ?? '~'), 'the claim follows the grant');
  assert.equal(queryDb<{ status: string }>(d.sb, 'SELECT status FROM order_revisions WHERE order_id = ?', orderId)[0]?.status, 'approved');

  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'succeeded');
  assert.equal(r?.interventions.clarifications, 1);
  assert.equal(r?.interventions.approvals, 1);
  assert.equal(r?.interventions.corrections, 0);
});
