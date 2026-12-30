// Drill "The page". The service serves it on a port of this machine: `vigivela dashboard` gives a person a ticket, a
// browser gets the key for it and reads with it what the CLI reads over the socket. The port is a setting of the
// machine; another one, or none, takes effect at once and ends what was open.
//
// Behind a wall the owner decides there too, which one walk in a real browser shows.
//
// Who is let in, and every request that is refused: test/unit/dashboard.test.ts. What is offered to an owner whose order
// waits: test/unit/web-waiting.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import type { DashboardTicket, DashboardView, DoctorView, ErrorRecord, InitPreview, MachineSettingsView, ProjectList } from '../../src/core/contracts.ts';
import type { Changes, OrderPage, ProjectPage, ProjectsPage } from '../../src/core/page-views.ts';
import { BROWSER, openTab, type Tab } from '../helpers/browser.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService, waitFor, type Sandbox } from '../helpers/harness.ts';
import { decideOk, pendingKind, proposal, script, serviceRpc, setup, submit, until, writeFiles } from '../helpers/orders.ts';

let tab: Tab | null = null;
afterEach(async () => {
  await tab?.close();
  tab = null;
  await cleanup();
});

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
  const { open, lastIn: _, bars: __, usage: ___, ...summary } = mine as ProjectsPage['projects'][number];
  assert.deepEqual(summary, projects[0]);
  assert.deepEqual(open.map((o) => [o.orderId, o.stands, o.cause, o.stages]), [[orderId, 'waiting', 'approval_pending', ['done', 'waiting', 'next', 'next', 'skipped', 'skipped']]]);
  const { projectId } = summary;
  assert.deepEqual((await read<ProjectPage>('project.page', { projectId })).orders.map((o) => [o.orderId, o.at]), [[cancelled, 'check'], [orderId, 'check']]);
  // What changed is told by another mark, and nothing by the same.
  const { mark } = await read<Changes>('changes.since');
  assert.equal((await read<Changes>('changes.since')).mark, mark);
  // Without a wall an agent could take the key out of the browser's files, so the page decides nothing.
  assert.equal((await read<Changes>('changes.since')).mayAct, false);
  const refused = await ask(ticket.address, 'order.approve', key, { projectId, orderId, requestId: 'r1', at: 1 });
  assert.deepEqual([refused.status, (refused.body as unknown as ErrorRecord).error.code], [403, 'not_authorized']);
  assert.equal((await ask(ticket.address, 'machine.change', key, { language: 'de' })).status, 403);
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

test.skipIf(BROWSER === undefined)(`in a browser the owner answers what an order waits for, agrees to it, sees it go on by itself, removes the project, adds it again with its checks, and changes its settings${BROWSER === undefined ? ' (no browser on this machine; name one with VIGIVELA_TEST_BROWSER)' : ''}`, async () => {
  const d = await setup(
    script([
      {
        match: 'prices',
        intake: [
          { respond: 'question', question: 'Which rate?', questionIn: { language: 'zh-TW', text: '哪一種匯率？' }, choices: [{ answer: 'Of the day', answerIn: '當天的', recommended: true }, { answer: 'A fixed one', answerIn: '固定的', recommended: false }] },
          { respond: 'proposal', proposal: proposal({ title: 'Show the prices', titleIn: { language: 'zh-TW', text: '顯示價格' } }) },
        ],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'hello\n' }] }],
      },
    ]),
    {},
    'project',
    { VIGIVELA_DASHBOARD: String(freePort()), SHELL: '/bin/sh' },
  );
  const orderId = await submit(d, 'show the prices');
  await until(d, orderId, 'the question', pendingKind('answer_question'));
  const { address } = await cli<DashboardTicket>(d.sb, ['dashboard']);
  tab = await openTab(BROWSER as string, await makeTempDir('browser-'));
  const at = tab;
  // The first element of this kind that holds the text.
  const element = (kind: string, text: string): string => `[...document.querySelectorAll(${JSON.stringify(kind)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;
  const there = (kind: string, text: string) => waitFor(`"${text}" on the page`, async () => (await at.read<boolean>(`Boolean(${element(kind, text)})`)) || undefined);
  const click = async (kind: string, text: string) => {
    await there(kind, text);
    await at.read(`${element(kind, text)}.click()`);
  };
  await at.go(address);
  await click('.strip a', 'Go there');
  await there('.next-step h2', 'answer the AI');
  // The original on a page in English, and in Chinese what the agent wrote beside it. What is sent is the original.
  await there('.next-step label', 'Of the day');
  await click('aside button', '繁體中文');
  await click('.next-step label', '當天的');
  await click('.next-step button', '送出答案');
  await click('.next-step button', '同意');
  await there('.calm b', '已完成');
  await there('h1', '顯示價格');
  assert.deepEqual(at.errors, []);
  assert.ok(existsSync(`${d.project}/result.txt`));
  assert.deepEqual(queryDb(d.sb, 'SELECT answer FROM questions'), [{ answer: 'Of the day' }]);
  assert.deepEqual(queryDb(d.sb, "SELECT kind, interface FROM order_events WHERE actor LIKE 'person:%' AND kind IN ('clarification', 'approval') ORDER BY created_at"), [{ kind: 'clarification', interface: 'page' }, { kind: 'approval', interface: 'page' }]);
  // The switch told the service, so the agents are asked for it from now on.
  assert.equal((await cli<MachineSettingsView>(d.sb, ['config', 'language'])).language, 'zh-TW');
  // The warning counts what goes, and only the slider at its end removes it.
  await click('aside a', '所有專案');
  await waitFor('the button that removes', async () => (await at.read<boolean>("Boolean(document.querySelector('button.remove'))")) || undefined);
  await at.read("document.querySelector('button.remove').click()");
  await there('[role=alertdialog]', '1 張訂單會全部清除');
  await waitFor('the slider', async () => (await at.read<boolean>("Boolean(document.querySelector('[role=alertdialog] input[type=range]'))")) || undefined);
  await at.read("document.querySelector('[role=alertdialog] input[type=range]').dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))");
  await there('.removed', '連同 1 張訂單');
  await there('.empty', 'vigivela init');
  assert.deepEqual(at.errors, []);
  assert.match((await runCli(d.sb, d.project, ['journal'])).stdout, /\(asked through the page of the service\) {2}project\.remove .*done/);
  assert.ok(existsSync(`${d.project}/result.txt`));

  // Added again: the folder by its path, the rest as proposed; git knows no name here, so that
  // results go into the folder. The owner says yes to the command
  // that was found and leaves the page while it runs; the service accepts it when it has passed.
  await writeFiles(d.project, { '.github/workflows/ci.yml': 'on: [push]\njobs:\n  all:\n    steps:\n      - run: sh check.sh\n', 'check.sh': 'sleep 1; test -f result.txt\n' });
  await click('.empty a', '新增專案');
  await click('button', '選擇資料夾');
  await waitFor('the field for a path', async () => (await at.read<boolean>("Boolean(document.querySelector('[role=dialog] form input'))")) || undefined);
  await at.read(`(() => { const field = document.querySelector('[role=dialog] form input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(d.project)}); field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await click('[role=dialog] form button', '前往');
  await click('[role=dialog] button', `選擇「${basename(d.project)}」`);
  await click('.adding-side button:enabled', '加入專案');
  await click('.checks-found button', '試跑');
  await there('.checks-found', '可以離開這一頁');
  await click('.adding-side a', '前往這個專案');
  const accepted = await waitFor('the check to be accepted', async () => queryDb<{ checks: string }>(d.sb, 'SELECT checks FROM project_check_sets')[0]);
  assert.match(accepted.checks, /check\.sh/);

  // What was answered there is changed on the project's own page, before it has an order: a document found since, and no more.
  await writeFiles(d.project, { 'AGENTS.md': 'Say it in plain words.\n' });
  // An agent is chosen, so that the page has its rows; no order is worked by it here.
  await writeFiles(d.project, { '.vigivela/secrets/keys.env': 'TEAM=sk-made-up\n' });
  const chose = await runCli(d.sb, d.project, ['config', 'executor', 'model-api', '--credential', 'file:TEAM', '--billing', 'api_key:file:TEAM']);
  assert.equal(chose.code, 0, chose.stdout + chose.stderr);
  await click('.proj-head a', '設定');
  await there('.side-state', '沒有改動');
  await click('.documents label', 'AGENTS.md');
  await there('.adding-side dl', '+ AGENTS.md');
  // A model for the planning, with what the page says of the two looks at a result.
  await there('p.dim', '每個成果會審查兩次');
  await at.read(`(() => { const field = document.querySelector('input[name=planningModel]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'made-up-planner'); field.dispatchEvent(new Event('input', { bubbles: true })); })()`);
  await there('.adding-side dl', '規劃用的模型');
  await click('label.turn', '簡單的訂單先給較輕的模型試');
  await there('.adding-side dl', '先給較輕的模型試');
  await click('.adding-side button:enabled', '儲存改動');
  await there('.side-state', '已儲存');
  assert.match(queryDb<{ settings: string }>(d.sb, 'SELECT settings FROM project_executor_choices ORDER BY rowid DESC LIMIT 1')[0]?.settings ?? '', /"planningModel":"made-up-planner".*"lighterWork":true/);
  const preview = await cli<InitPreview>(d.sb, ['init', d.project, '--preview']);
  assert.deepEqual(preview.saved?.contextSources.map((s) => s.path), ['AGENTS.md']);
  assert.match((await runCli(d.sb, d.project, ['journal'])).stdout, /\(asked through the page of the service\) {2}checks\.accept .*done/);

  // End-to-end tests found since: they do not pass behind the wall, and run outside it after a word of their own.
  await writeFile(`${d.sb.env.HOME}/.profile`, 'export DATABASE=there\n');
  await writeFiles(d.project, { '.github/workflows/ci.yml': 'on: [push]\njobs:\n  all:\n    steps:\n      - run: sh check.sh\n      - run: sh e2e.sh\n', 'e2e.sh': 'test -n "$DATABASE" && echo "1 passed (0.1s)"\n' });
  await click('.add-card button', '再找找其他檢查');
  await click('.checks-found button', '試跑');
  await there('.let-outside', '沒有人看過');
  assert.doesNotMatch(queryDb<{ checks: string }>(d.sb, 'SELECT checks FROM project_check_sets ORDER BY rowid DESC LIMIT 1')[0]?.checks ?? '', /e2e/);
  await click('.let-outside button', '允許在隔離環境外執行');
  await there('.check-list.plain', '在隔離環境外');
  assert.match(queryDb<{ checks: string }>(d.sb, 'SELECT checks FROM project_check_sets ORDER BY rowid DESC LIMIT 1')[0]?.checks ?? '', /e2e\.sh[^}]*"outside":true/);
  assert.deepEqual(at.errors, []);
});
