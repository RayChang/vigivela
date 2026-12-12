// An executor that runs as a separate process (as the Claude Code adapter will)
// can outlive the service: killing the service does not kill its children. The
// service records each executor process (process group and start time) on the
// attempt, stops it when the call is cancelled, and on restart stops any
// recorded process that is still running before the step runs again (D4,
// option A). The test executor's process only writes once released, so whether
// it is still running is the whole question.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cleanup, queryDb, startService, waitFor } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, script, setup as wallOnSetup, submit, until, type Drill } from '../helpers/orders.ts';

// These drills run with the wall turned off (VIGIVELA_WALL=off): they are
// about a process that runs unconfined, which can outlive the service and
// keep writing into the project. Behind the wall it ends with the service and
// writes only into its work copy; drill-walls.test.ts covers that.
const setup: typeof wallOnSetup = (executorScript, files, name, env) => wallOnSetup(executorScript, files, name, { VIGIVELA_WALL: 'off', ...env });

const leftovers: number[] = [];
afterEach(async () => {
  // A failing test must not leave a process behind.
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

// Waits (up to a minute) for a file named "release" in the workspace, then writes late.txt.
const WAIT_THEN_WRITE = 'i=0; while [ ! -e release ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done; echo late > late.txt';
const LATE_WRITER = ['/bin/sh', '-c', WAIT_THEN_WRITE];
// The same, ignoring SIGTERM (as a busy agent might), so only SIGKILL stops it.
const STUBBORN_WRITER = ['/bin/sh', '-c', `trap '' TERM; ${WAIT_THEN_WRITE}`];

// A zombie has exited: only its exit status is left for its parent to collect.
function running(pid: number): boolean {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    return stat.slice(stat.lastIndexOf(')') + 2, stat.lastIndexOf(')') + 3) !== 'Z';
  } catch {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  }
}

async function executorProcess(d: Drill, orderId: string): Promise<number> {
  const recorded = await waitFor('the executor process to be recorded', async () => {
    const rows = queryDb<{ process: string | null }>(d.sb, "SELECT process FROM attempts WHERE order_id = ? AND purpose = 'execute' AND process IS NOT NULL", orderId);
    return rows[0]?.process ?? undefined;
  });
  const pid = (JSON.parse(recorded) as { pid: number }).pid;
  assert.ok(Number.isInteger(pid) && pid > 1, recorded);
  leftovers.push(pid);
  return pid;
}

const EXECUTE = (first: Record<string, unknown>) =>
  script([
    {
      match: 'process file',
      intake: [{ respond: 'proposal', proposal: proposal() }],
      execute: [first, { respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
    },
  ]);

test('an executor process that outlives a crashed service is stopped on restart before the step runs again', async () => {
  const d = await setup(EXECUTE({ respond: 'artifacts', spawn: STUBBORN_WRITER, files: [{ path: 'result.txt', content: 'early\n' }] }));
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const pid = await executorProcess(d, orderId);
  assert.ok(running(pid), 'the executor process runs');

  await d.service.kill();
  assert.ok(running(pid), 'killing the service leaves its executor process running');

  d.service = await startService(d.sb);
  // Stopped before the service took any request: SIGTERM is ignored, so this
  // also shows the escalation to SIGKILL.
  assert.equal(running(pid), false, 'the leftover was stopped before the service was ready');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.match(d.service.log(), new RegExp(`stopped leftover executor process ${pid} of attempt 1`));
  const attempts = queryDb<{ number: number; outcome: string; process: string | null; process_ended_at: string | null }>(
    d.sb,
    "SELECT number, outcome, process, process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number",
    orderId,
  );
  assert.deepEqual(
    attempts.map((a) => [a.number, a.outcome]),
    [
      [1, 'interrupted'],
      [2, 'result'],
    ],
  );
  assert.ok(attempts[0]?.process_ended_at, 'the leftover process is recorded as ended');
  assert.equal(attempts[1]?.process, null, 'attempt 2 started no process');
  assert.equal(await readFile(join(d.project, 'result.txt'), 'utf8'), 'done\n');
});

// An adapter may return as soon as it is stopped, or keep waiting for its
// process to exit; either way the process must end.
for (const waits of [false, true]) {
  test(`cancelling during a run stops the executor process before the call ends (adapter ${waits ? 'waits for' : 'returns before'} the exit)`, async () => {
    const d = await setup(EXECUTE({ respond: 'artifacts', spawn: STUBBORN_WRITER, spawnWaits: waits, files: [] }));
    const orderId = await submit(d, 'Write the process file');
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    const pid = await executorProcess(d, orderId);
    const runningState = await until(d, orderId, 'running', inState('running'));
    await decideOk(d, 'cancel', orderId, runningState.stateVersion, 'Not needed.');
    await waitFor('the executor process to end', async () => (running(pid) ? undefined : true), 5_000);
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'cancelled');
    // The call ends only after its process group is gone, so no later step of
    // the order can start beside it.
    const row = await waitFor('the attempt to end', async () => {
      const found = queryDb<{ ended_at: string | null; process_ended_at: string | null }>(
        d.sb,
        "SELECT ended_at, process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'",
        orderId,
      )[0];
      return found?.ended_at ? found : undefined;
    });
    assert.ok(row.process_ended_at, 'the process end is recorded');
    assert.ok(row.process_ended_at <= row.ended_at!, `the process ended (${row.process_ended_at}) before the call (${row.ended_at})`);
  });
}

test('a process that a call leaves behind in its group is stopped when the call ends', async () => {
  // The executor's process starts a background process and exits at once.
  const d = await setup(
    EXECUTE({ respond: 'artifacts', spawn: ['/bin/sh', '-c', 'sleep 30 >/dev/null 2>&1 & echo $! > grandchild.pid'], files: [{ path: 'result.txt', content: 'done\n' }] }),
  );
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const leader = await executorProcess(d, orderId);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const grandchild = Number((await readFile(join(d.project, 'grandchild.pid'), 'utf8')).trim());
  assert.ok(grandchild > 1 && grandchild !== leader);
  assert.equal(running(grandchild), false, 'the background process did not outlive the call');
  assert.match(d.service.log(), new RegExp(`stopped executor process ${leader} of attempt \\S+, which outlived its call`));
  const row = queryDb<{ process_ended_at: string | null }>(d.sb, "SELECT process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0];
  assert.ok(row?.process_ended_at);
});

test('a clean service stop waits until the executor process has ended', async () => {
  const d = await setup(EXECUTE({ respond: 'artifacts', spawn: STUBBORN_WRITER, files: [] }));
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const pid = await executorProcess(d, orderId);
  await d.service.stop();
  assert.equal(running(pid), false, 'no executor process outlives a clean stop');
  const row = queryDb<{ process_ended_at: string | null }>(d.sb, "SELECT process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0];
  assert.ok(row?.process_ended_at, 'its end is recorded before the service exits');
});

// What the executor said at the end of its call.
function summaryOf(d: Drill, orderId: string): string {
  const row = queryDb<{ payload: string }>(d.sb, "SELECT payload FROM order_events WHERE order_id = ? AND kind = 'submitted'", orderId)[0];
  return String((JSON.parse(row?.payload ?? '{}') as { summary?: unknown }).summary ?? '');
}

test('a call runs one process at a time: a second beside the first is refused, and the first goes on', async () => {
  const d = await setup(EXECUTE({ respond: 'artifacts', spawn: LATE_WRITER, spawnAlso: ['/bin/sh', '-c', 'echo beside > beside.txt'], files: [{ path: 'result.txt', content: 'done\n' }] }));
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const pid = await executorProcess(d, orderId);
  assert.equal(running(pid), true);
  await writeFile(join(d.project, 'release'), '');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.match(summaryOf(d, orderId), /A second process beside the first was refused: An executor call runs one process at a time: the one before has not ended\./);
  assert.equal(readFileSync(join(d.project, 'late.txt'), 'utf8'), 'late\n', 'the first process went on to its end');
  assert.equal(existsSync(join(d.project, 'beside.txt')), false, 'the second was never started');
});

test('a call may run one process after another: what the first left running is stopped before the next starts', async () => {
  // The first process leaves a background process in its group and exits; the
  // second looks whether that one is still there.
  const LOOK = 's=$(awk \'{print $3}\' "/proc/$(cat grandchild.pid)/stat" 2>/dev/null); if [ -z "$s" ] || [ "$s" = Z ]; then echo gone; else echo alive; fi > state.txt';
  const d = await setup(
    EXECUTE({
      respond: 'artifacts',
      spawn: ['/bin/sh', '-c', 'sleep 30 >/dev/null 2>&1 & echo $! > grandchild.pid'],
      spawnThen: ['/bin/sh', '-c', LOOK],
      files: [{ path: 'result.txt', content: 'done\n' }],
    }),
  );
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const grandchild = Number((await readFile(join(d.project, 'grandchild.pid'), 'utf8')).trim());
  leftovers.push(grandchild);
  assert.equal(readFileSync(join(d.project, 'state.txt'), 'utf8'), 'gone\n', 'the second process found nothing of the first');
  assert.equal(running(grandchild), false);
  // The attempt records the process that ran last, and its end.
  const row = queryDb<{ process: string; process_ended_at: string | null }>(d.sb, "SELECT process, process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0];
  assert.match(row?.process ?? '', /state\.txt|\/bin\/sh/);
  assert.ok(row?.process_ended_at);
});
