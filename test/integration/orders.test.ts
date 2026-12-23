import assert from 'node:assert/strict';
import { afterEach, test } from 'bun:test';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord, OrderList, OrderStatus, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, makeProject, makeSandbox, runCli, startService, type Sandbox } from '../helpers/harness.ts';

afterEach(cleanup);

async function registeredProject(): Promise<{ sb: Sandbox; project: string }> {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await startService(sb);
  assert.equal((await runCli(sb, project, ['init', '--accept-discovered', '--json'])).code, 0);
  return { sb, project };
}

test('a repeated request ID returns the recorded order; reuse with other text is a conflict', async () => {
  const { sb, project } = await registeredProject();
  const args = ['submit', 'Summarize the notes', '--request-id', 'retry-1', '--json'];
  const first = (await runCli(sb, project, args)).json<SubmissionResult>();
  const replay = await runCli(sb, project, args);
  assert.equal(replay.code, 0, replay.stderr);
  assert.deepEqual(replay.json<SubmissionResult>(), first);

  // The same words without a request ID are a deliberate new order.
  const fresh = (await runCli(sb, project, ['submit', 'Summarize the notes', '--json'])).json<SubmissionResult>();
  assert.notEqual(fresh.orderId, first.orderId);

  const conflict = await runCli(sb, project, ['submit', 'Something else', '--request-id', 'retry-1', '--json']);
  assert.equal(conflict.code, EXIT.conflict);
  assert.equal(conflict.json<ErrorRecord>().error.code, 'request_id_conflict');

  const list = (await runCli(sb, project, ['list', '--json'])).json<OrderList>();
  assert.deepEqual(
    list.orders.map((o) => o.orderId),
    [fresh.orderId, first.orderId],
    'two orders, newest first',
  );
});

test('the original wording is stored exactly', async () => {
  const { sb, project } = await registeredProject();
  const request = '  第一行：檢查連結\n\tsecond line with "quotes" and $HOME ✓  ';
  const order = (await runCli(sb, project, ['submit', request, '--json'])).json<SubmissionResult>();
  const status = (await runCli(sb, project, ['status', order.orderId, '--json'])).json<OrderStatus>();
  assert.equal(status.originalRequest, request);
});

test('invalid submissions are rejected without creating an order', async () => {
  const { sb, project } = await registeredProject();
  for (const args of [
    ['submit', '   ', '--json'],
    ['submit', 'two', 'words', '--json'],
    ['submit', '--json'],
    ['submit', 'ok', '--request-id', 'has space', '--json'],
  ]) {
    const result = await runCli(sb, project, args);
    assert.equal(result.code, EXIT.usage, `${args.join(' ')} -> ${result.stdout}`);
    assert.ok(['usage', 'invalid_request'].includes(result.json<ErrorRecord>().error.code));
  }
  assert.deepEqual((await runCli(sb, project, ['list', '--json'])).json<OrderList>().orders, []);
});

test('human-readable output shows the order and its waiting reason', async () => {
  const { sb, project } = await registeredProject();
  const order = (await runCli(sb, project, ['submit', 'Check the links', '--json'])).json<SubmissionResult>();
  const status = await runCli(sb, project, ['status', order.orderId]);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, /state:\s+received/);
  assert.match(status.stdout, /request:\s+Check the links/);
  assert.match(status.stdout, /waiting:\s+intake_not_started/);

  // An agent, a file of the project or a paste can hold characters that steer a terminal. They are kept in the record and never reach the screen.
  const steering = 'Check\u001b[2A\u001b[2K the \u009b1Apage\r';
  const second = (await runCli(sb, project, ['submit', steering, '--json'])).json<SubmissionResult>();
  await mkdir(join(project, '.vigivela'), { recursive: true });
  await writeFile(join(project, '.vigivela', 'checks.json'), JSON.stringify({ schemaVersion: 1, checks: [{ name: 'lint', expected: 'It is\u001b[8m clean.', run: ['sh', '-c', 'true\u001b[8m; false'] }] }));
  for (const args of [['status', second.orderId], ['list'], ['checks'], ['\u001b[2Jnone']]) {
    const shown = await runCli(sb, project, args);
    assert.doesNotMatch(shown.stdout + shown.stderr, /[\x00-\x08\x0b-\x1f\x7f-\x9f]/, args.join(' '));
    assert.match(shown.stdout + shown.stderr, /\[(2A|8m|2J)/, 'what is left of it can be read');
  }
  assert.equal((await runCli(sb, project, ['status', second.orderId, '--json'])).json<OrderStatus>().originalRequest, steering);
  const missing = await runCli(sb, project, ['status', 'ord_DOES_NOT_EXIST']);
  assert.equal(missing.code, EXIT.notFound);
  assert.match(missing.stderr, /^vigivela: No order ord_DOES_NOT_EXIST in this project\./);
});
