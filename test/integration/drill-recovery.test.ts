// Drill "Recover an external effect" (plan §2, spec "Recovery example"). The
// service stops hard after publishing result.txt and before recording success.
// On restart it verifies the file against the recorded intent: a match yields
// one artifact and one report without rerunning the executor; a conflicting
// file blocks for a person. The journal tells the service's own story beside it
// (the audit trail, slice 4): each start, a stop by a signal, and a service that
// ended without a stop, found at the next start.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, queryDb, startService } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const CONTENT = 'The published result.\n';

const SCRIPT = script([
  {
    match: 'publish',
    intake: [
      {
        respond: 'proposal',
        proposal: proposal({
          criteria: [{ id: 'A', expected: 'the result is exact', check: { kind: 'tool', tool: 'sha256', path: 'result.txt', digest: digestOf(CONTENT) } }],
        }),
      },
    ],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: CONTENT }] }],
  },
]);

// Approve an order with the crash fault armed and wait until the service dies
// right after the write.
async function crashAfterPublish(): Promise<{ d: Drill; orderId: string; pids: number[] }> {
  const d = await setup(SCRIPT);
  const pids = [d.service.pid];
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'crash_after_publish_write';
  d.service = await startService(d.sb);
  pids.push(d.service.pid);
  const orderId = await submit(d, 'Please publish the result');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal(await d.service.exited, null, 'the service was killed by the fault');
  delete d.sb.env.VIGIVELA_TEST_FAULT;

  // The file is on disk, but the database only knows the intent.
  assert.equal(await readFile(join(d.project, 'result.txt'), 'utf8'), CONTENT);
  const intents = queryDb<{ status: string; expected_digest: string }>(d.sb, 'SELECT status, expected_digest FROM operation_intents WHERE order_id = ?', orderId);
  assert.deepEqual(intents, [{ status: 'intended', expected_digest: digestOf(CONTENT) }]);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM artifacts WHERE order_id = ?', orderId)[0]?.n, 0);
  return { d, orderId, pids };
}

interface Told {
  entryId: string;
  at: string;
  kind: string;
  outcome: string;
  code: string | null;
  payload: Record<string, unknown>;
}
// The entries of the journal, oldest first.
const journal = (d: Drill): Told[] =>
  queryDb<{ entry_id: string; at: string; kind: string; outcome: string; code: string | null; payload: string | null; actor: string }>(d.sb, 'SELECT entry_id, at, kind, outcome, code, payload, actor FROM journal ORDER BY at, entry_id').map((r) => ({
    entryId: r.entry_id,
    at: r.at,
    kind: r.kind,
    outcome: r.outcome,
    code: r.code,
    payload: (r.payload === null ? {} : JSON.parse(r.payload)) as Record<string, unknown>,
  }));

test('a write that happened before the crash is verified and reused: one artifact, one report, no second run', async () => {
  const { d, orderId, pids } = await crashAfterPublish();
  d.service = await startService(d.sb);
  pids.push(d.service.pid);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const artifacts = queryDb<{ path: string; digest: string }>(d.sb, 'SELECT path, digest FROM artifacts WHERE order_id = ?', orderId);
  assert.deepEqual(artifacts, [{ path: 'result.txt', digest: digestOf(CONTENT) }]);
  assert.equal(queryDb<{ status: string }>(d.sb, 'SELECT status FROM operation_intents WHERE order_id = ?', orderId)[0]?.status, 'completed');
  const attempts = queryDb<{ number: number; outcome: string }>(d.sb, "SELECT number, outcome FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId);
  assert.deepEqual(attempts, [{ number: 1, outcome: 'recovered' }], 'the executor was not run again');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 1);
  const r = (await report(d, orderId)).report;
  assert.equal(r?.finalReview?.passed, 1);
  assert.equal(r?.finalReview?.criteria[0]?.testedVersion, digestOf(CONTENT));
  assert.match(d.service.log(), /reusing 1 verified artifact/);

  // The journal tells the three starts: the first was stopped by a signal, the second was killed and is found by the
  // third to have ended without a stop, with the time of its last entry.
  const told = journal(d);
  const starts = told.filter((e) => e.kind === 'service.start');
  assert.deepEqual(starts.map((e) => e.payload.pid), pids, 'one start entry for each start, with its pid');
  const [first, second, third] = starts as [Told, Told, Told];
  const stops = told.filter((e) => e.kind === 'service.stop');
  assert.deepEqual(stops.map((e) => e.payload), [{ start: first.entryId, by: 'signal', signal: 'SIGTERM' }], 'the stop by a signal names it');
  const ended = told.filter((e) => e.kind === 'service.ended_without_stop');
  assert.equal(ended.length, 1, JSON.stringify(told.map((e) => e.kind)));
  const lastOfSecond = told.filter((e) => e.at >= second.at && e.at < (ended[0]?.at ?? '') && e.entryId !== third.entryId).map((e) => e.at).sort().at(-1);
  assert.deepEqual([ended[0]?.outcome, ended[0]?.code], ['failed', 'ended_without_stop']);
  assert.deepEqual(ended[0]?.payload, { start: second.entryId, startedAt: second.at, pid: pids[1], version: second.payload.version, lastEntryAt: lastOfSecond });
  assert.ok((lastOfSecond ?? '') > second.at, 'the killed service wrote entries after its start');
});

test('a conflicting file after the crash blocks for a person, and failing it keeps the evidence in one report', async () => {
  const { d, orderId } = await crashAfterPublish();
  await writeFile(join(d.project, 'result.txt'), 'Someone else changed this.\n');
  d.service = await startService(d.sb);
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'ambiguous_effect');
  assert.match(blocked.waiting?.detail ?? '', new RegExp(`expected ${digestOf(CONTENT)}, found ${digestOf('Someone else changed this.\n')}`));
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.match(blocked.nextAction.description, /retry|fail/);
  assert.equal(queryDb<{ status: string }>(d.sb, 'SELECT status FROM operation_intents WHERE order_id = ?', orderId)[0]?.status, 'ambiguous');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 0);

  // A restart while blocked changes nothing.
  await d.service.kill();
  d.service = await startService(d.sb);
  assert.equal((await status(d, orderId)).stateVersion, blocked.stateVersion);

  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'Could not tell which version is right.');
  const r = (await report(d, orderId)).report;
  assert.equal(r?.outcome, 'failed');
  assert.deepEqual(r?.unresolvedCriteria, ['A']);
  assert.equal(r?.exceptions.length, 1);
  assert.match(r?.exceptions[0] ?? '', /result\.txt .* is ambiguous/);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reports WHERE order_id = ?', orderId)[0]?.n, 1);
});
