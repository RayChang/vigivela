// Drill "Concurrent decisions" (plan §2), CLI part. Two people answer the same
// displayed question at the same time: one reply advances the order, the other
// is refused with the latest state. Replaying a request ID returns the
// original result. (Two executors racing for one step: test/unit/claims.test.ts.)
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { DecisionResult, OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, queryDb } from '../helpers/harness.ts';
import { decide, pendingKind, proposal, script, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

interface ErrorBody {
  error: { code: string; details: { latest: OrderStatus } };
}

test('two replies to the same displayed state: one advances, the other gets the latest state; a replay returns the original result', async () => {
  const d = await setup(
    script([
      {
        match: 'race',
        intake: [
          { respond: 'question', question: 'Red or blue?', expectedDecision: 'red or blue' },
          { respond: 'proposal', proposal: proposal() },
        ],
      },
    ]),
  );
  const orderId = await submit(d, 'Paint the race car');
  const shown = await until(d, orderId, 'the question', pendingKind('answer_question'));

  const [red, blue] = await Promise.all([
    decide(d, 'reply', orderId, shown.stateVersion, 'red', ['--request-id', 'req-red']),
    decide(d, 'reply', orderId, shown.stateVersion, 'blue', ['--request-id', 'req-blue']),
  ]);
  const codes = [red.code, blue.code].sort();
  assert.deepEqual(codes, [0, 6], `one reply wins, one is stale: ${red.stdout} ${blue.stdout}`);
  const [winner, loser, winningAnswer] = red.code === 0 ? [red, blue, 'red'] : [blue, red, 'blue'];
  const winningId = `req-${winningAnswer}`;
  const losingId = winningAnswer === 'red' ? 'req-blue' : 'req-red';
  const won = winner.json<DecisionResult>();
  assert.equal(won.stateVersion, shown.stateVersion + 1);
  const refused = loser.json<ErrorBody>();
  assert.equal(refused.error.code, 'stale_state');
  assert.ok(refused.error.details.latest.stateVersion > shown.stateVersion, 'the refusal carries the newer state');
  assert.equal(refused.error.details.latest.orderId, orderId);

  const answers = queryDb<{ answer: string }>(d.sb, 'SELECT answer FROM questions WHERE order_id = ?', orderId);
  assert.deepEqual(answers, [{ answer: winningAnswer }]);
  assert.equal(
    queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM order_events WHERE order_id = ? AND kind = 'clarification'", orderId)[0]?.n,
    1,
  );

  // The order moves on; a transport retry of the winning reply still gets the recorded response.
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  const replay = await decide(d, 'reply', orderId, shown.stateVersion, winningAnswer, ['--request-id', winningId]);
  assert.equal(replay.code, 0, replay.stdout);
  assert.deepEqual(replay.json<DecisionResult>(), won);
  // The same request ID with different content is a conflict, not a replay.
  const reused = await decide(d, 'reply', orderId, shown.stateVersion, 'green', ['--request-id', winningId]);
  assert.equal(reused.code, 6);
  assert.equal(reused.json<ErrorBody>().error.code, 'request_id_conflict');
  // The refused reply recorded nothing: retrying it is refused as stale again.
  const retried = await decide(d, 'reply', orderId, shown.stateVersion, winningAnswer === 'red' ? 'blue' : 'red', ['--request-id', losingId]);
  assert.equal(retried.json<ErrorBody>().error.code, 'stale_state');
});
