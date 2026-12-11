// Compatibility check for phase 2: the compiled executable pauses an order in a
// LangGraph interrupt, the service is killed, and a new service resumes the same
// workflow thread from the checkpoint in SQLite instead of starting it over.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import type { DecisionResult, OrderStatus, SubmissionResult } from '../../src/core/contracts.ts';
import { cleanup, makeProject, makeSandbox, queryDb, runCli, startService, useScript, waitFor, type Sandbox } from '../helpers/harness.ts';

afterEach(cleanup);

const PROPOSAL = {
  goal: 'Write a short note listing the broken links.',
  scope: 'notes/',
  constraints: [],
  deliverables: [{ path: 'links.txt', description: 'One broken link per line.' }],
  criteria: [{ id: 'A', expected: 'links.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'links.txt' } }],
  requiredCapabilities: ['workspace.write'],
  budget: { maxTokens: null, maxAttempts: 2 },
  stopConditions: [],
  impactStudy: null,
};

const SCRIPT = {
  name: 'scripted',
  version: '1',
  capabilities: ['workspace.write'],
  scenarios: [
    {
      match: 'pause and resume',
      intake: [
        { respond: 'question', question: 'Which folder holds the notes?', expectedDecision: 'A folder path.' },
        { respond: 'proposal', proposal: PROPOSAL },
      ],
    },
  ],
};

interface CheckpointRow {
  checkpoint_id: string;
  parent_checkpoint_id: string | null;
  metadata: string;
}

function checkpoints(sb: Sandbox, thread: string): CheckpointRow[] {
  return queryDb<CheckpointRow>(
    sb,
    "SELECT checkpoint_id, parent_checkpoint_id, CAST(metadata AS TEXT) AS metadata FROM lg_checkpoints WHERE thread_id = ? AND checkpoint_ns = '' ORDER BY checkpoint_id",
    thread,
  );
}

function status(sb: Sandbox, project: string, orderId: string): Promise<OrderStatus> {
  return runCli(sb, project, ['status', orderId, '--json']).then((r) => r.json<OrderStatus>());
}

test('the compiled executable pauses an order, and a restarted service resumes it from the SQLite checkpoint', async () => {
  const sb = await makeSandbox();
  await useScript(sb, SCRIPT);
  const project = await makeProject(sb, 'project');
  const first = await startService(sb);
  assert.equal((await runCli(sb, project, ['init', '--accept-discovered', '--json'])).code, 0);
  const order = (await runCli(sb, project, ['submit', 'Notes: pause and resume', '--json'])).json<SubmissionResult>();
  const thread = `${order.orderId}:r1`;

  // 1. Intake asks a question; the graph pauses in an interrupt.
  const paused = await waitFor('the pending question', async () => {
    const s = await status(sb, project, order.orderId);
    return s.pendingQuestion ? s : undefined;
  });
  assert.equal(paused.state, 'waiting_for_person');
  assert.equal(paused.pendingQuestion?.text, 'Which folder holds the notes?');
  const before = checkpoints(sb, thread);
  assert.ok(before.length > 0, 'the paused workflow has checkpoints in SQLite');
  const interruptWrites = queryDb<{ n: number }>(
    sb,
    "SELECT count(*) AS n FROM lg_writes WHERE thread_id = ? AND channel = '__interrupt__'",
    thread,
  );
  assert.ok((interruptWrites[0]?.n ?? 0) > 0, 'the interrupt is stored with the checkpoint');

  // 2. Kill the service (no clean shutdown) and start a new one.
  await first.kill();
  const second = await startService(sb);
  assert.notEqual(second.pid, first.pid);

  // 3. Answer the question at the state version that was shown.
  const reply = await runCli(sb, project, ['reply', order.orderId, 'notes/', '--at', String(paused.stateVersion), '--json']);
  assert.equal(reply.code, 0, reply.stdout + reply.stderr);
  assert.equal(reply.json<DecisionResult>().state, 'draft');

  // 4. The resumed workflow runs intake again with the answer and proposes the contract.
  const proposed = await waitFor('the approval decision', async () => {
    const s = await status(sb, project, order.orderId);
    return s.pendingDecision?.kind === 'approve_revision' ? s : undefined;
  });
  assert.equal(proposed.state, 'waiting_for_person');

  // The same thread continued: the first checkpoint written after the restart
  // descends from the last one written before it, and no new run started.
  const lastBefore = before.at(-1)?.checkpoint_id;
  const after = checkpoints(sb, thread).filter((c) => !before.some((b) => b.checkpoint_id === c.checkpoint_id));
  assert.ok(after.length > 0, 'the resumed run wrote checkpoints');
  assert.equal(after[0]?.parent_checkpoint_id, lastBefore, 'the resumed run continues from the pre-restart checkpoint');
  const sources = checkpoints(sb, thread).map((c) => (JSON.parse(c.metadata) as { source: string }).source);
  assert.equal(sources.filter((s) => s === 'input').length, 1, 'the workflow was started once, not again after the restart');
  assert.match(second.log(), new RegExp(`resuming thread ${thread} from checkpoint ${lastBefore}`));

  // The executor was asked once per intake step: the pre-restart question was not asked again.
  const attempts = queryDb<{ number: number; outcome: string }>(
    sb,
    "SELECT number, outcome FROM attempts WHERE order_id = ? AND purpose = 'intake' ORDER BY number",
    order.orderId,
  );
  assert.deepEqual(attempts, [
    { number: 1, outcome: 'needsDecision' },
    { number: 2, outcome: 'result' },
  ]);
});
