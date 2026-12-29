// Drill "The page". The service serves it on a port of this machine: `vigivela dashboard` gives a person a ticket, a
// browser gets the key for it and reads with it what the CLI reads over the socket. The port is a setting of the
// machine; another one, or none, takes effect at once and ends what was open.
//
// Who is let in, and every request that is refused: test/unit/dashboard.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import type { DashboardTicket, DashboardView, DoctorView, ErrorRecord, ProjectList } from '../../src/core/contracts.ts';
import type { Changes, OrderPage, ProjectPage, ProjectsPage } from '../../src/core/page-views.ts';
import { cleanup, queryDb, runCli, startService, type Sandbox } from '../helpers/harness.ts';
import { decideOk, pendingKind, proposal, script, serviceRpc, setup, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const freePort = (): number => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const { port } = server;
  void server.stop(true);
  return port as number;
};
const cli = async <T>(sb: Sandbox, args: string[], code = 0): Promise<T> => {
  const result = await runCli(sb, sb.base, [...args, '--json']);
  assert.equal(result.code, code, result.stdout + result.stderr);
  return result.json<T>();
};
const ask = async (address: string, method: string, key: string, params: unknown = {}) => {
  const response = await fetch(new URL(`/api/ask/${method}`, address), { method: 'POST', body: JSON.stringify(params), headers: { 'vigivela-key': key } });
  return { status: response.status, body: (await response.json()) as { ok: boolean; result: unknown } };
};
const enter = async (ticket: DashboardTicket): Promise<string> => {
  const [address = '', value] = ticket.address.split('#ticket=');
  const response = await fetch(new URL('/api/enter', address), { method: 'POST', body: JSON.stringify({ ticket: value }) });
  return ((await response.json()) as { result: { key: string } }).result.key;
};

test('a browser that was let in reads what the CLI reads, until the port is another one or none', async () => {
  const d = await setup(script([{ match: 'greeting', intake: [{ respond: 'proposal', proposal: proposal() }], execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'hello\n' }] }] }]), {}, 'project', { VIGIVELA_WALL: 'off' });
  // The environment of the test's service turns the page off, and wins over what is set.
  const off = await cli<ErrorRecord>(d.sb, ['dashboard'], 1);
  assert.equal(off.error.code, 'dashboard_unavailable');
  const port = freePort();
  assert.equal((await cli<DashboardView>(d.sb, ['config', 'dashboard', 'port', String(port)])).status, 'off');
  await d.service.stop();
  delete d.sb.env.VIGIVELA_DASHBOARD;
  await startService(d.sb);

  const nobody = await serviceRpc<ErrorRecord>(d.sb, 'dashboard.open', {}, { token: null });
  assert.equal(nobody.body.error.code, 'not_authorized');
  const ticket = await cli<DashboardTicket>(d.sb, ['dashboard']);
  assert.equal(ticket.port, port);
  const key = await enter(ticket);

  // Every file of the page is in the program.
  const page = await (await fetch(ticket.address)).text();
  for (const [, file = ''] of page.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
    const response = await fetch(new URL(file, ticket.address));
    assert.equal(response.status, 200, file);
    assert.ok((await response.arrayBuffer()).byteLength > 1000, file);
  }

  const orderId = await submit(d, 'write a greeting');
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  const cancelled = await submit(d, 'another greeting');
  const second = await until(d, cancelled, 'the second proposal', pendingKind('approve_revision'));
  await decideOk(d, 'cancel', cancelled, second.stateVersion, 'not needed');

  const { projects } = await cli<ProjectList>(d.sb, ['projects']);
  assert.equal(projects.length, 1);
  const { orders, last, root, missing, delivery } = projects[0] as ProjectList['projects'][number];
  assert.deepEqual([orders, root, missing, delivery.way], [{ total: 2, waiting: 1, working: 0, succeeded: 0, failed: 0, cancelled: 1 }, d.project, false, 'directory']);
  assert.deepEqual([last?.orderId, last?.stands], [cancelled, 'cancelled']);
  const read = async <T>(method: string, params: unknown = {}): Promise<T> => (await ask(ticket.address, method, key, params)).body.result as T;
  const [mine] = (await read<ProjectsPage>('projects.page')).projects;
  const { open, ...summary } = mine as ProjectsPage['projects'][number];
  assert.deepEqual(summary, projects[0]);
  assert.deepEqual(open.map((o) => [o.orderId, o.stands, o.cause, o.stages]), [[orderId, 'waiting', 'approval_pending', ['done', 'waiting', 'next', 'next', 'skipped', 'skipped']]]);
  const { projectId } = summary;
  assert.deepEqual((await read<ProjectPage>('project.page', { projectId })).orders.map((o) => [o.orderId, o.at]), [[cancelled, 'check'], [orderId, 'check']]);
  // What changed is told by another mark, and nothing by the same.
  const { mark } = await read<Changes>('changes.since');
  assert.equal((await read<Changes>('changes.since')).mark, mark);
  await decideOk(d, 'approve', orderId, (await read<OrderPage>('order.page', { projectId, orderId })).status.stateVersion);
  await until(d, orderId, 'the end', (s) => s.state === 'closed');
  assert.notEqual((await read<Changes>('changes.since')).mark, mark);
  const order = await read<OrderPage>('order.page', { projectId, orderId });
  assert.deepEqual([order.row.stands, order.report?.outcome, order.calls.map((c) => c.stage)], ['succeeded', 'succeeded', ['draft', 'work']]);
  assert.equal((await ask(ticket.address, 'order.page', key, { projectId: 'prj_other', orderId })).status, 404);
  const doctor = (await ask(ticket.address, 'doctor.show', key, { cwd: '/' })).body.result as DoctorView;
  assert.equal(doctor.findings.find((f) => f.check === 'dashboard')?.code, 'page_open');
  // A folder that is gone leaves its project in the list.
  rmSync(d.project, { recursive: true });
  assert.equal((await cli<ProjectList>(d.sb, ['projects'])).projects[0]?.missing, true);

  // Another port ends what was open; one that another program has changes nothing.
  const next = freePort();
  const moved = await cli<DashboardView>(d.sb, ['config', 'dashboard', 'port', String(next)]);
  assert.deepEqual([moved.status, moved.address], ['open', `http://127.0.0.1:${next}/`]);
  await assert.rejects(fetch(ticket.address));
  assert.equal((await ask(`http://127.0.0.1:${next}/`, 'projects.page', key)).status, 401);
  const other = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  try {
    const taken = await cli<ErrorRecord>(d.sb, ['config', 'dashboard', 'port', String(other.port)], 2);
    assert.match(taken.error.message, /^Nothing was changed: Another program has port/);
  } finally {
    await other.stop(true);
  }
  const left = await cli<DashboardTicket>(d.sb, ['dashboard']);
  assert.ok(existsSync(left.file));
  assert.equal((await cli<DashboardView>(d.sb, ['config', 'dashboard', 'off'])).status, 'off');
  assert.ok(!existsSync(left.file));
  await assert.rejects(fetch(left.address));
  assert.deepEqual(queryDb(d.sb, 'SELECT dashboard_port, changed_by IS NOT NULL AS told FROM machine_settings ORDER BY rowid'), [port, next, 0].map((dashboard_port) => ({ dashboard_port, told: 1 })));
});
