// A person's acceptance applies to the files the review read. If one of them
// changed after the review, the acceptance is refused: nothing is recorded,
// nothing closes, and the person is told which file differs.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderStatus } from '../../src/core/contracts.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, queryDb, runCli } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const GUIDE = 'house style: sentence case\n';
const REVIEWED = 'v1 is out.\n';
const CHANGED = 'something else entirely\n';
const REWORKED = 'v1 is out. Thank you for waiting.\n';
const APPENDIX = 'background for the note\n';

// An order that waits for a person's judgment. The review read note.md (a
// published artifact with a tool check), appendix.md (a published artifact no
// tool criterion reads) and guide.md (a project file the attempt did not publish).
async function awaitingJudgment(): Promise<{ d: Drill; orderId: string; judging: OrderStatus }> {
  const d = await setup(
    script([
      {
        match: 'release note',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [
                { path: 'note.md', description: 'The release note.' },
                { path: 'appendix.md', description: 'Background, judged by the person only.' },
              ],
              criteria: [
                { id: 'A', expected: 'note.md exists', check: { kind: 'tool', tool: 'file_exists', path: 'note.md' } },
                { id: 'G', expected: 'the style guide asks for sentence case', check: { kind: 'tool', tool: 'text_contains', path: 'guide.md', text: 'sentence case' } },
                { id: 'B', expected: 'reads well', check: { kind: 'human', instructions: 'Read note.md; is the tone right?' } },
              ],
            }),
          },
        ],
        execute: [
          { respond: 'artifacts', files: [{ path: 'note.md', content: REVIEWED }, { path: 'appendix.md', content: APPENDIX }] },
          { respond: 'artifacts', files: [{ path: 'note.md', content: REWORKED }, { path: 'appendix.md', content: APPENDIX }] },
        ],
      },
    ]),
    { 'guide.md': GUIDE },
  );
  const orderId = await submit(d, 'Write the release note');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const judging = await until(d, orderId, 'a judgment request', pendingKind('judge_criteria'));
  return { d, orderId, judging };
}

async function assertStillWaiting(d: Drill, orderId: string, judging: OrderStatus): Promise<void> {
  const now = await status(d, orderId);
  assert.equal(now.state, 'waiting_for_person');
  assert.equal(now.stateVersion, judging.stateVersion, 'a refused acceptance does not move the order');
  assert.equal(now.pendingDecision?.kind, 'judge_criteria');
  assert.equal(now.latestReview?.criteria.find((c) => c.criterionId === 'B')?.result, 'pending', 'no judgment was recorded');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 0);
}

test('acceptance is refused when a reviewed artifact was replaced, and accepted once the reviewed bytes are back', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  await writeFile(join(d.project, 'note.md'), CHANGED);

  const refused = await decide(d, 'approve', orderId, judging.stateVersion, undefined, ['--request-id', 'accept-1']);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  const error = refused.json<ErrorRecord>().error;
  assert.equal(error.code, 'artifacts_changed');
  assert.match(error.message, /note\.md/);
  assert.deepEqual(error.details?.changed, [{ path: 'note.md', reviewed: digestOf(REVIEWED), found: digestOf(CHANGED) }]);
  const latest = error.details?.latest as OrderStatus | undefined;
  assert.equal(latest?.stateVersion, judging.stateVersion, 'the refusal carries the current state');
  await assertStillWaiting(d, orderId, judging);

  // The refused decision used no request ID, so the same request succeeds once
  // the reviewed version is back.
  await writeFile(join(d.project, 'note.md'), REVIEWED);
  const accepted = await decide(d, 'approve', orderId, judging.stateVersion, undefined, ['--request-id', 'accept-1']);
  assert.equal(accepted.code, 0, accepted.stdout + accepted.stderr);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.ok(r);
  assert.deepEqual(r.artifacts, [
    { path: 'note.md', digest: digestOf(REVIEWED), size: REVIEWED.length },
    { path: 'appendix.md', digest: digestOf(APPENDIX), size: APPENDIX.length },
  ]);
  assert.equal(r.finalReview?.criteria.find((c) => c.criterionId === 'B')?.testedVersion, `note.md@${digestOf(REVIEWED)}, appendix.md@${digestOf(APPENDIX)}`);
});

test('a reviewed artifact that is gone counts as changed, and the plain output names it', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  await rm(join(d.project, 'note.md'));

  const refused = await decide(d, 'approve', orderId, judging.stateVersion);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  const error = refused.json<ErrorRecord>().error;
  assert.equal(error.code, 'artifacts_changed');
  assert.deepEqual(error.details?.changed, [{ path: 'note.md', reviewed: digestOf(REVIEWED), found: null }]);
  await assertStillWaiting(d, orderId, judging);

  const plain = await runCli(d.sb, d.project, ['approve', orderId, '--at', String(judging.stateVersion)]);
  assert.equal(plain.code, 6);
  assert.match(plain.stderr, /note\.md .*is missing/);
  assert.match(plain.stderr, /vigivela return/);

  // Over the socket the refusal is a conflict, like a stale decision.
  const direct = await serviceRpc<ErrorRecord>(d.sb, 'order.approve', { cwd: d.project, orderId, at: judging.stateVersion, requestId: 'accept-direct', requester: null, text: null });
  assert.equal(direct.status, 409);
  assert.equal(direct.body.error.code, 'artifacts_changed');
  await assertStillWaiting(d, orderId, judging);
});

test('a file that a tool criterion read is checked too, even though the attempt did not publish it', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  const edited = `${GUIDE}but shout when it matters\n`;
  await writeFile(join(d.project, 'guide.md'), edited);

  const refused = await decide(d, 'approve', orderId, judging.stateVersion);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  const error = refused.json<ErrorRecord>().error;
  assert.equal(error.code, 'artifacts_changed');
  assert.deepEqual(error.details?.changed, [{ path: 'guide.md', reviewed: digestOf(GUIDE), found: digestOf(edited) }]);
  await assertStillWaiting(d, orderId, judging);
});

test('a published artifact that no tool criterion reads is checked too', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  const edited = `${APPENDIX}and a late addition\n`;
  await writeFile(join(d.project, 'appendix.md'), edited);

  const refused = await decide(d, 'approve', orderId, judging.stateVersion);
  assert.equal(refused.code, 6, refused.stdout + refused.stderr);
  const error = refused.json<ErrorRecord>().error;
  assert.equal(error.code, 'artifacts_changed');
  assert.deepEqual(error.details?.changed, [{ path: 'appendix.md', reviewed: digestOf(APPENDIX), found: digestOf(edited) }]);
  await assertStillWaiting(d, orderId, judging);
});

test('the work can still be returned while the files differ', async () => {
  const { d, orderId, judging } = await awaitingJudgment();
  await writeFile(join(d.project, 'note.md'), CHANGED);

  await decideOk(d, 'return', orderId, judging.stateVersion, 'It changed after the review; submit it again.');
  const again = await until(d, orderId, 'a second judgment request', (s) => s.pendingDecision?.kind === 'judge_criteria' && s.stateVersion > judging.stateVersion);
  await decideOk(d, 'approve', orderId, again.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.ok(r);
  // The rejection is bound to the version the person was shown, not to the changed file.
  const firstB = r.firstDelivery?.criteria.find((c) => c.criterionId === 'B');
  assert.equal(firstB?.result, 'fail');
  assert.equal(firstB?.testedVersion, `note.md@${digestOf(REVIEWED)}, appendix.md@${digestOf(APPENDIX)}`);
  assert.deepEqual(r.artifacts, [
    { path: 'note.md', digest: digestOf(REWORKED), size: REWORKED.length },
    { path: 'appendix.md', digest: digestOf(APPENDIX), size: APPENDIX.length },
  ]);
});
