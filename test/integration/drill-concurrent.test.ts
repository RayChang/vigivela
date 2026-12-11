// Drill "Concurrent decisions" (plan §2). Two people answer the same displayed
// question at the same time: one reply advances the order, the other is refused
// with the latest state. Replaying a request ID returns the original result.
// Two workers race for the same step: one claim advances the work, the other
// runs nothing. (Two database connections racing: test/unit/claims.test.ts.)
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { DecisionResult, OrderStatus } from '../../src/core/contracts.ts';
import { cleanup, queryDb, startService } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, report, script, setup, submit, until } from '../helpers/orders.ts';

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

test('two workers race for the same step: one claim advances the work, the other is refused and runs nothing', async () => {
  const d = await setup(
    script([
      {
        match: 'race file',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        // A second execute attempt would write "two": it must never run.
        execute: [
          { respond: 'artifacts', files: [{ path: 'result.txt', content: 'one\n' }] },
          { respond: 'artifacts', files: [{ path: 'result.txt', content: 'two\n' }] },
        ],
      },
    ]),
  );
  // A second worker contends for every execute claim (test switch, honored only
  // with the scripted executor).
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'race_second_worker';
  d.service = await startService(d.sb);

  const orderId = await submit(d, 'Write the race file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // Both workers tried the same displayed state; exactly one was refused.
  const log = d.service.log();
  const lost = [...log.matchAll(/worker (\S+) lost the claim \((stale_state|claim_conflict)\)/g)];
  assert.equal(lost.length, 1, log);
  const claims = queryDb<{ worker: string }>(d.sb, 'SELECT worker FROM claims WHERE order_id = ?', orderId);
  assert.equal(claims.length, 1, 'one claim');
  assert.notEqual(claims[0]?.worker, lost[0]?.[1], 'the refused worker holds no claim');
  const count = (sql: string): number => queryDb<{ n: number }>(d.sb, sql, orderId)[0]?.n ?? -1;
  assert.equal(count("SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'"), 1, 'the executor ran once');
  assert.equal(count('SELECT count(*) AS n FROM reports WHERE order_id = ?'), 1);
  assert.equal(await readFile(join(d.project, 'result.txt'), 'utf8'), 'one\n');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.interventions.reworks, 0);
  assert.equal(r?.firstDelivery?.passed, 1);
});
