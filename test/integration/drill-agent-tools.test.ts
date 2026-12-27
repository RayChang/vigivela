// The external agent is a small shell fixture. The service, work copy, wall,
// protocol framing, claim and evaluator's independent check are all real.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, linkSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { shellQuote } from '../../src/engine/sandbox-runtime.ts';
import { acceptChecks, acceptPolicy, checksFile, decideOk, inState, pendingKind, proposal, script, setup, submit, until } from '../helpers/orders.ts';
import { cleanup, queryDb, startService, waitFor } from '../helpers/harness.ts';
import { wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

function callback(id: string, name: string, args: unknown, expected: boolean, contains?: string): string {
  const message = JSON.stringify({ id, name, arguments: args });
  return [
    `printf '%s\\n' ${shellQuote(message)}`,
    'IFS= read -r reply',
    `case "$reply" in *'"ok":${expected}'*) ;; *) exit 91;; esac`,
    ...(contains === undefined ? [] : [`case "$reply" in *${shellQuote(contains)}*) ;; *) exit 92;; esac`]),
  ].join('\n');
}

function agent(...commands: string[]): string[] {
  return ['/bin/sh', '-ec', [...commands, `printf '%s\\n' '{"done":true}'`].join('\n'), 'fixture'];
}

const edit = { path: 'result.txt', content: 'written', expectedDigest: null };
const worker = agent(
  'test ! -e source.txt && test ! -e "$1/source.txt"',
  callback('read', 'read_file', { path: 'source.txt' }, true, 'source'),
  callback('hidden', 'read_file', { path: '.vigivela/secrets/key.txt' }, false),
  callback('hardlink', 'read_file', { path: 'alias-key.txt' }, false),
  callback('guess-hardlink', 'replace_file', { path: 'alias-key.txt', content: 'synthetic private data', expectedDigest: null }, true),
  callback('edit', 'replace_file', edit, true),
  callback('edit', 'replace_file', edit, true), // repeat of an already performed create
  callback('edit', 'replace_file', { ...edit, content: 'wrong' }, false),
  callback('escape', 'replace_file', { path: '../outside.txt', content: 'wrong', expectedDigest: null }, false),
  callback('list', 'list_directory', { path: '.' }, true, 'result.txt'),
  callback('try', 'run_check', { name: 'content' }, true, 'the file says written'), // the service runs it on the copy as it stands
  callback('try-command', 'run_check', { criterionId: 'H', argv: ['/bin/cat', 'result.txt'] }, false),
  callback('try-unknown', 'run_check', { name: 'gone' }, false),
  'test ! -e result.txt',
);

test('the brokered worker edits only through the service and the evaluator runs an independent check while its agent waits', async () => {
  const plan = proposal({ deliverables: [{ path: 'result.txt', description: 'The result.' }, { path: 'alias-key.txt', description: 'A guessed file.' }], criteria: [
    { id: 'A', expected: 'result.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'result.txt' } },
    { id: 'H', expected: 'The result says written.', check: { kind: 'human', instructions: 'Read the result.' } },
  ] });
  const d = await setup({ ...script([{
    match: 'brokered order',
    intake: [{ respond: 'proposal', proposal: plan, agent: agent(callback('intake-read', 'read_file', { path: 'source.txt' }, true, 'source'), callback('intake-hardlink', 'read_file', { path: 'alias-key.txt' }, false)) }],
    negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: 'Check the result content.' }], needsPerson: [], agent: agent(callback('no-edit', 'replace_file', edit, false)) }],
    execute: [{ respond: 'artifacts', agent: worker, agentProbeWorkspace: true }],
    judge: [{ respond: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', cite: true }], agent: agent(
      'test ! -e result.txt',
      callback('wrong-criterion', 'run_check', { criterionId: 'missing', argv: ['/bin/cat', 'result.txt'] }, false),
      callback('check', 'run_check', { criterionId: 'H', argv: ['/bin/cat', 'result.txt'] }, true, 'written'),
    ) }],
  }]), writes: 'work_copy', agentTools: true },
  { 'source.txt': 'source', '.vigivela/secrets/key.txt': 'synthetic private data', '.vigivela/checks.json': checksFile([{ name: 'content', expected: 'It says written', run: ['sh', '-c', 'echo "the file says $(cat result.txt)"; grep -q written result.txt'] }]) }, 'project', wallEnv('srt'));
  await acceptChecks(d);

  linkSync(join(d.project, '.vigivela/secrets/key.txt'), join(d.project, 'alias-key.txt'));
  await acceptPolicy(d, {
    gates: { start: 'auto', accept: 'shadow' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
    limits: { negotiationRounds: 1 },
  });
  const orderId = await submit(d, 'brokered order');
  const draft = await until(d, orderId, 'the brokered proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, draft.stateVersion);
  await until(d, orderId, 'the brokered order to reach judgment', pendingKind('judge_criteria'));
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'written');
  assert.equal(existsSync(join(d.project, 'outside.txt')), false);
  assert.equal(readFileSync(join(d.project, '.vigivela/secrets/key.txt'), 'utf8'), 'synthetic private data');
  // The omitted alias has not been read, classified as already imported, or
  // replaced, even though the fixture guessed its exact bytes.
  assert.equal(lstatSync(join(d.project, 'alias-key.txt')).nlink, 2);
  const attempts = queryDb<{ process: string | null; process_ended_at: string | null }>(d.sb, "SELECT process, process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId);
  assert.equal(attempts.length, 1);
  assert.ok(attempts[0]?.process && attempts[0].process_ended_at);
  const checks = queryDb<{ outcome: string }>(d.sb, "SELECT outcome FROM check_runs WHERE order_id = ? AND role_call_id IS NOT NULL", orderId);
  assert.deepEqual(checks, [{ outcome: 'completed' }]);
  assert.deepEqual(queryDb(d.sb, "SELECT check_name, outcome FROM check_runs WHERE order_id = ? AND asked_by = 'worker'", orderId), [{ check_name: 'content', outcome: 'completed' }]);
});

test('cancelling a duplex agent stops its recorded process and does not import its partial edit', async () => {
  const holding = ['/bin/sh', '-ec', callback('edit', 'replace_file', edit, true) + '\nexec sleep 20'];
  const d = await setup({ ...script([{
    match: 'holding agent',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', agent: holding }],
  }]), writes: 'work_copy', agentTools: true }, {}, 'project', wallEnv('srt'));
  const id = await submit(d, 'holding agent');
  const proposed = await until(d, id, 'proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', id, proposed.stateVersion);
  await waitFor('recorded duplex process and partial edit', async () => {
    const row = queryDb<{ attempt_id: string; process: string | null }>(d.sb, "SELECT attempt_id, process FROM attempts WHERE order_id = ? AND purpose = 'execute'", id)[0];
    return row?.process && existsSync(join(d.sb.stateDir, 'work', row.attempt_id, 'tree', 'result.txt')) ? row.process : undefined;
  });
  const running = await until(d, id, 'running agent', inState('running'));
  await decideOk(d, 'cancel', id, running.stateVersion, 'Stop the test agent.');
  await until(d, id, 'cancelled agent', inState('closed'));
  await waitFor('recorded process ended', async () => queryDb<{ process_ended_at: string | null }>(d.sb, "SELECT process_ended_at FROM attempts WHERE order_id = ? AND purpose = 'execute'", id)[0]?.process_ended_at ?? undefined);
  assert.equal(existsSync(join(d.project, 'result.txt')), false);
});

test('restart discards an interrupted brokered copy before the next agent can produce the result', async () => {
  const blocked = ['/bin/sh', '-ec', callback('partial', 'replace_file', { ...edit, content: 'partial' }, true) + '\nexec sleep 20'];
  const completed = agent(callback('complete', 'replace_file', edit, true));
  const d = await setup({ ...script([{
    match: 'restart broker',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', agent: blocked }, { respond: 'artifacts', agent: completed }],
  }]), writes: 'work_copy', agentTools: true }, {}, 'project', wallEnv('srt'));
  const id = await submit(d, 'restart broker');
  const draft = await until(d, id, 'proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', id, draft.stateVersion);
  const first = await waitFor('partially edited copy', async () => {
    const row = queryDb<{ attempt_id: string }>(d.sb, "SELECT attempt_id FROM attempts WHERE order_id = ? AND purpose = 'execute'", id)[0];
    if (!row) return undefined;
    const copy = join(d.sb.stateDir, 'work', row.attempt_id);
    if (!existsSync(join(copy, 'tree', 'result.txt'))) return undefined;
    const journal = join(copy, 'agent-edits.jsonl');
    if (!existsSync(journal) || !readFileSync(journal, 'utf8').includes('"phase":"done"')) return undefined;
    return row.attempt_id;
  });
  assert.equal(existsSync(join(d.project, 'result.txt')), false);
  await d.service.kill();
  d.service = await startService(d.sb);
  const closed = await until(d, id, 'the replacement attempt to finish', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'written');
  assert.equal(existsSync(join(d.sb.stateDir, 'work', first)), false);
  const original = queryDb<{ process_ended_at: string | null }>(d.sb, 'SELECT process_ended_at FROM attempts WHERE attempt_id = ?', first)[0];
  assert.ok(original?.process_ended_at);
});
