// The phase 1 gate from docs/vigivela-implementation-plan.md: one project ID across
// repeated init and service restarts, an order that survives restarts, lookup
// from a subdirectory, and no data leaking between projects.
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import type { ErrorRecord, InitResult, OrderList, OrderStatus, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, countRows, makeProject, makeSandbox, runCli, startService } from '../helpers/harness.ts';

const REQUEST = 'Check the project notes for broken links';

afterEach(cleanup);

test('phase 1 gate', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'notes-project');
  let service = await startService(sb);

  // init twice, then again after a service restart: one project ID.
  const first = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(first.code, 0, first.stderr);
  const registered = first.json<InitResult>();
  assert.match(registered.projectId, /^prj_/);
  assert.equal(registered.created, true);
  assert.equal(registered.root, project);
  assert.equal(registered.schemaVersion, 1);
  assert.deepEqual(registered.contextSources, []);
  assert.deepEqual(registered.skills, []);

  const second = (await runCli(sb, project, ['init', '--accept-discovered', '--json'])).json<InitResult>();
  assert.equal(second.projectId, registered.projectId);
  assert.equal(second.created, false);

  assert.equal(await service.stop(), 0, 'service exits cleanly on SIGTERM');
  service = await startService(sb);

  const afterRestart = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(afterRestart.code, 0, afterRestart.stderr);
  assert.equal(afterRestart.json<InitResult>().projectId, registered.projectId);
  assert.equal(afterRestart.json<InitResult>().created, false);
  assert.equal(countRows(sb, 'projects'), 1);

  // submit returns the IDs immediately and an honest received state.
  const submitted = await runCli(sb, project, ['submit', REQUEST, '--json']);
  assert.equal(submitted.code, 0, submitted.stderr);
  const order = submitted.json<SubmissionResult>();
  assert.match(order.orderId, /^ord_/);
  assert.deepEqual(order, {
    schemaVersion: 1,
    projectId: registered.projectId,
    orderId: order.orderId,
    revision: 1,
    stateVersion: 1,
    state: 'received',
    // No program that tells the owner is named.
    toldBy: null,
  });

  // A crash leaves the socket file behind; the next service must still start.
  await service.kill();
  service = await startService(sb);

  // A fresh CLI process finds the order after the restart.
  const listed = await runCli(sb, project, ['list', '--json']);
  assert.equal(listed.code, 0, listed.stderr);
  const list = listed.json<OrderList>();
  assert.equal(list.projectId, registered.projectId);
  assert.equal(list.orders.length, 1);
  assert.equal(list.orders[0]?.orderId, order.orderId);
  assert.equal(list.orders[0]?.originalRequest, REQUEST);
  assert.equal(list.orders[0]?.state, 'received');

  const shown = await runCli(sb, project, ['status', order.orderId, '--json']);
  assert.equal(shown.code, 0, shown.stderr);
  const status = shown.json<OrderStatus>();
  assert.equal(status.schemaVersion, 1);
  assert.equal(status.projectId, registered.projectId);
  assert.equal(status.orderId, order.orderId);
  assert.equal(status.revision, 1);
  assert.equal(status.stateVersion, 1);
  assert.equal(status.state, 'received');
  assert.equal(status.originalRequest, REQUEST);
  assert.equal(status.waiting?.cause, 'intake_not_started', 'the pending state is visible');
  assert.equal(status.pendingQuestion, null);
  // No executor is configured in this test, so intake cannot start: a person acts next.
  assert.equal(status.nextAction.actor, 'person');
  assert.equal(status.nextAction.description, 'Choose an executor (vigivela config); the work order is drafted as soon as one is chosen.');
  assert.ok(status.nextAction.description.trim().length > 0, 'the next action is described');
  assert.deepEqual(status.source, { kind: 'direct', interface: 'cli', requester: status.source.requester });
  assert.equal(countRows(sb, 'orders'), 1);

  // A subdirectory resolves to the same project.
  const deep = join(project, 'notes', 'drafts');
  await mkdir(deep, { recursive: true });
  const fromDeep = await runCli(sb, deep, ['status', order.orderId, '--json']);
  assert.equal(fromDeep.code, 0, fromDeep.stderr);
  assert.equal(fromDeep.json<OrderStatus>().projectId, registered.projectId);
  assert.equal((await runCli(sb, deep, ['list', '--json'])).json<OrderList>().orders.length, 1);
  const initFromDeep = (await runCli(sb, deep, ['init', '--accept-discovered', '--json'])).json<InitResult>();
  assert.equal(initFromDeep.projectId, registered.projectId);
  assert.equal(initFromDeep.root, project);
  assert.equal(countRows(sb, 'projects'), 1);

  // A second project cannot see the first project's order.
  const other = await makeProject(sb, 'other-project');
  const otherProject = (await runCli(sb, other, ['init', '--accept-discovered', '--json'])).json<InitResult>();
  assert.notEqual(otherProject.projectId, registered.projectId);
  const foreign = await runCli(sb, other, ['status', order.orderId, '--json']);
  assert.equal(foreign.code, EXIT.notFound);
  assert.equal(foreign.json<ErrorRecord>().error.code, 'order_not_found');
  for (const output of [foreign.stdout, foreign.stderr]) {
    assert.ok(!output.includes(REQUEST), 'no order wording leaks');
    assert.ok(!output.includes(registered.projectId), 'no project ID leaks');
  }
  assert.deepEqual((await runCli(sb, other, ['list', '--json'])).json<OrderList>().orders, []);
  assert.equal((await runCli(sb, project, ['status', order.orderId, '--json'])).code, 0);

  // A directory outside every project is refused, and nothing is written.
  const stray = await makeProject(sb, 'unregistered');
  const straySubmit = await runCli(sb, stray, ['submit', REQUEST, '--json']);
  assert.equal(straySubmit.code, EXIT.notRegistered);
  assert.equal(straySubmit.json<ErrorRecord>().error.code, 'project_not_registered');
  assert.equal((await runCli(sb, stray, ['list', '--json'])).code, EXIT.notRegistered);
  assert.equal(countRows(sb, 'orders'), 1);
  assert.equal(countRows(sb, 'projects'), 2);

  assert.equal(await service.stop(), 0);
});
