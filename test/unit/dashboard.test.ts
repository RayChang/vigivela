// The page the service serves (src/service/dashboard.ts): who is let in, what it may ask, and what happens to the port,
// the key and the tickets. With the service behind it: test/integration/dashboard.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';
import { browserFor, fromElsewhere, macBrowserIn } from '../../src/cli/dashboard.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { PAGE_METHODS, parseDecisionParams, parsePageDecision, parsePageMachineChange, SOCKET_INTERFACES, type Answer } from '../../src/core/protocol.ts';
import { Dashboard, dashboardPort, DEFAULT_PORT, KEY_HEADER } from '../../src/service/dashboard.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
  await cleanup();
});

const freePort = (): number => {
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const { port } = server;
  void server.stop(true);
  return port as number;
};

async function page(port = freePort()) {
  const dir = await makeTempDir('page-');
  writeFileSync(join(dir, 'index'), '<p>the page');
  writeFileSync(join(dir, 'js'), 'let x');
  const asked: [string, unknown][] = [];
  const state = { port, wrong: null as string | null, now: Date.now(), answer: { ok: true, result: { is: 'answered' } } as Answer | Promise<Answer> };
  const files = { '/': { path: join(dir, 'index'), type: 'text/html' }, '/page.js': { path: join(dir, 'js'), type: 'text/javascript' } };
  const dashboard = new Dashboard({
    files,
    dir,
    port: () => ({ port: state.port, from: 'machine', ...(state.wrong === null ? {} : { wrong: state.wrong }) }),
    answer: async (method, params) => (asked.push([method, params]), state.answer),
    log: () => {},
    now: () => state.now,
  });
  stops.push(() => dashboard.stop());
  await dashboard.settle();
  const at = (path: string, init: RequestInit = {}) => fetch(`http://127.0.0.1:${state.port}${path}`, init);
  const post = (path: string, value: unknown, headers: Record<string, string> = {}) => at(path, { method: 'POST', body: JSON.stringify(value), headers });
  const ticket = () => dashboard.ticket().address.split('#ticket=')[1] as string;
  const enter = async (): Promise<string> => ((await (await post('/api/enter', { ticket: ticket() })).json()) as { result: { key: string } }).result.key;
  return { dashboard, state, dir, asked, at, post, ticket, enter };
}

const refused = async (response: Response, status: number, code: string) => {
  assert.equal(response.status, status);
  assert.equal(((await response.json()) as { error: { code: string } }).error.code, code);
};

test('a browser gets the key for a ticket, once and within ten minutes, and the file that led it there is gone', async () => {
  const p = await page();
  const { address, file } = p.dashboard.ticket();
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.ok(readFileSync(file, 'utf8').includes(`url=${address}"`));
  const ticket = address.split('#ticket=')[1];
  const entered = await p.post('/api/enter', { ticket });
  const { key } = ((await entered.json()) as { result: { key: string } }).result;
  assert.ok(!existsSync(file));
  assert.deepEqual(await (await p.post('/api/ask/projects.page', { a: 1 }, { [KEY_HEADER]: key })).json(), { ok: true, result: { is: 'answered' } });
  assert.deepEqual(p.asked, [['projects.page', { a: 1 }]]);
  await refused(await p.post('/api/enter', { ticket }), 401, 'not_authorized');
  for (const nothing of [{}, { ticket: 7 }, { ticket: '' }, null, [ticket]]) await refused(await p.post('/api/enter', nothing), 401, 'not_authorized');

  const late = p.ticket();
  p.state.now += 10 * 60_000;
  await refused(await p.post('/api/enter', { ticket: late }), 401, 'not_authorized');
  assert.deepEqual(readdirSync(p.dir).sort(), ['index', 'js']);
});

test('without the key nothing is answered; with it only what the page needs, and an error keeps its status', async () => {
  const p = await page();
  const key = await p.enter();
  const mine = { [KEY_HEADER]: key };
  await refused(await p.post('/api/ask/projects.page', {}), 401, 'not_authorized');
  await refused(await p.post('/api/ask/projects.page', {}, { [KEY_HEADER]: `${key}x` }), 401, 'not_authorized');
  await refused(await p.post('/api/ask/projects.page', {}, { cookie: `${KEY_HEADER}=${key}` }), 401, 'not_authorized');
  for (const method of ['shutdown', 'dashboard.open', 'machine.key', 'orders.submit', 'config.delivery', 'order.decide', 'projects.page/', 'projects.list', 'order.list', 'constructor', '']) await refused(await p.post(`/api/ask/${method}`, {}, mine), 404, 'invalid_request');
  await refused(await p.at('/api/ask/projects.page', { method: 'POST', body: 'not json', headers: mine }), 400, 'invalid_request');
  assert.equal((await p.at('/api/ask/projects.page', { headers: mine })).status, 405);
  assert.deepEqual(p.asked, []);
  p.state.answer = { ok: false, error: { code: 'order_not_found', message: 'No.' } };
  await refused(await p.post(`/api/ask/${PAGE_METHODS[0]}`, {}, mine), 404, 'order_not_found');
});

test('the page changes the language of the machine and nothing else of it, decides by the ID of the project, and nobody speaks as it over the socket', () => {
  assert.deepEqual(parsePageMachineChange({ language: 'zh-tw' }), { language: 'zh-TW' });
  assert.deepEqual(parsePageMachineChange({ language: 'none' }), { language: 'none' });
  for (const more of [{ wallRead: ['/'] }, { notify: 'x' }, { dashboard: 1 }, { defaultExecutor: null }, { requester: 'bob' }]) assert.throws(() => parsePageMachineChange({ language: 'de', ...more }), /The page does not change/);
  for (const language of [undefined, 7, '', 'klingon', 'zh_TW; rm', 'x'.repeat(50)]) assert.throws(() => parsePageMachineChange({ language }), VigivelaError, String(language));

  const mine = { projectId: 'prj_1', orderId: 'ord_1', at: 3, requestId: 'r' };
  assert.deepEqual(parsePageDecision(mine), mine);
  assert.throws(() => parsePageDecision({ ...mine, projectId: undefined, cwd: '/p' }), VigivelaError);
  assert.throws(() => parsePageDecision({ ...mine, pushed: { ok: true } }), /does not tell of a push/);
  const read = parseDecisionParams('order.cancel', { ...mine, text: 'no' });
  assert.deepEqual([read.projectId, 'cwd' in read], ['prj_1', false]);
  assert.ok(!(SOCKET_INTERFACES as readonly string[]).includes('page'));
});

test('a request in the name of another place, or from another page, is refused; one through a tunnel is not', async () => {
  const p = await page();
  const mine = { [KEY_HEADER]: await p.enter() };
  for (const host of ['evil.example', `evil.example:${p.state.port}`, `127.0.0.1.evil.example:${p.state.port}`, 'localhost.evil.example']) assert.equal((await p.at('/', { headers: { host } })).status, 421, host);
  for (const origin of ['http://evil.example', 'null', 'http://127.0.0.1:1', `http://localhost:${p.state.port}`, `https://127.0.0.1:${p.state.port}`]) await refused(await p.post('/api/ask/projects.page', {}, { ...mine, origin }), 403, 'not_authorized');
  assert.deepEqual(p.asked, []);
  for (const host of [`127.0.0.1:${p.state.port}`, 'localhost:18485', '[::1]:9999']) assert.equal((await p.post('/api/ask/projects.page', {}, { ...mine, host, origin: `http://${host}` })).status, 200, host);
});

test('the page is given at every address but one that names a file, never framed, never kept', async () => {
  const p = await page();
  for (const path of ['/', '/machine', '/projects/prj_1']) {
    const response = await p.at(path);
    assert.equal(await response.text(), '<p>the page', path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const rules = response.headers.get('content-security-policy') ?? '';
    for (const rule of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'"]) assert.ok(rules.includes(rule), rule);
  }
  assert.equal(await (await p.at('/page.js')).text(), 'let x');
  for (const path of ['/other.js', '/.env', '/a/b.css']) assert.equal((await p.at(path)).status, 404, path);
  assert.equal((await p.at('/', { method: 'POST' })).status, 405);
});

test('another port, the page turned off, or the end of the service makes the key and the tickets worthless', async () => {
  const p = await page();
  const key = await p.enter();
  const ticket = p.ticket();
  const was = p.state.port;
  // A look at the port it has, and settling where it is, disturb nobody.
  p.dashboard.tryOut(was);
  await p.dashboard.settle();
  assert.equal((await p.post('/api/ask/projects.page', {}, { [KEY_HEADER]: key })).status, 200);

  p.state.port = freePort();
  p.dashboard.tryOut(p.state.port);
  await p.dashboard.settle();
  assert.equal(p.dashboard.view().address, `http://127.0.0.1:${p.state.port}/`);
  await assert.rejects(fetch(`http://127.0.0.1:${was}/`));
  await refused(await p.post('/api/ask/projects.page', {}, { [KEY_HEADER]: key }), 401, 'not_authorized');
  await refused(await p.post('/api/enter', { ticket }), 401, 'not_authorized');

  const last = p.dashboard.ticket().file;
  p.state.port = 0;
  await p.dashboard.settle();
  assert.ok(!existsSync(last));
  assert.deepEqual([p.dashboard.view().status, p.dashboard.view().port, p.dashboard.view().address], ['off', null, null]);
  assert.throws(() => p.dashboard.ticket(), (error) => error instanceof VigivelaError && error.code === 'dashboard_unavailable' && /turned off.*config dashboard port/.test(error.message));

  p.state.port = was;
  await p.dashboard.settle();
  // The answer to a request under way still arrives; after it the open connection is worth nothing either.
  let give = (_: Answer): void => {};
  p.state.answer = new Promise((done) => (give = done));
  const underWay = p.post('/api/ask/projects.page', {}, { [KEY_HEADER]: await p.enter() });
  await waitFor('the request to arrive', async () => p.asked.length === 2 || undefined);
  const stopped = p.dashboard.stop();
  give({ ok: true, result: 'late' });
  assert.deepEqual(await (await underWay).json(), { ok: true, result: 'late' });
  await stopped;
  await p.dashboard.settle();
  await assert.rejects(p.at('/'));
});

test('a port another program has is named, tried before it is kept, and taken once it is free', async () => {
  const other = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response('other') });
  const port = other.port as number;
  const p = await page(port);
  assert.equal(p.dashboard.view().status, 'taken');
  assert.match(p.dashboard.view().detail ?? '', new RegExp(`Another program has port ${port}`));
  assert.throws(() => p.dashboard.ticket(), /Another program has port/);
  assert.throws(() => p.dashboard.tryOut(port), (error) => error instanceof VigivelaError && error.code === 'invalid_request' && /^Nothing was changed/.test(error.message));
  await other.stop(true);
  await p.dashboard.settle();
  assert.equal(p.dashboard.view().status, 'open');
});

test('whoever sends a request without ever ending it holds neither a change of the port nor the stop', async () => {
  const p = await page();
  const from = p.state.port;
  const key = await p.enter();
  const half = async (path: string): Promise<void> => {
    const socket = connect(p.state.port, '127.0.0.1');
    socket.on('error', () => {});
    await new Promise<void>((done) => socket.write(`POST ${path} HTTP/1.1\r\nHost: 127.0.0.1:${p.state.port}\r\n${KEY_HEADER}: ${key}\r\nContent-Length: 100\r\n\r\n{`, () => done()));
    const more = setInterval(() => socket.write(' '), 20);
    socket.on('close', () => clearInterval(more));
  };
  await half('/api/enter');
  await half('/api/ask/projects.page');
  const begun = performance.now();
  p.state.port = freePort();
  await p.dashboard.settle();
  await assert.rejects(fetch(`http://127.0.0.1:${from}/`));
  await half('/api/enter');
  await p.dashboard.stop();
  assert.ok(performance.now() - begun < 2_000);
  assert.deepEqual(p.asked, []);
});

test('of two changes at once the last one holds, and none opens a port after the stop', async () => {
  const p = await page();
  let give = (_: Answer): void => {};
  p.state.answer = new Promise((done) => (give = done));
  const underWay = p.post('/api/ask/projects.page', {}, { [KEY_HEADER]: await p.enter() });
  await waitFor('the request to arrive', async () => p.asked.length === 1 || undefined);
  const [second, third] = [freePort(), freePort()];
  p.state.port = second;
  const one = p.dashboard.settle();
  p.state.port = 0;
  const two = p.dashboard.settle();
  give({ ok: true, result: null });
  await Promise.all([underWay, one, two]);
  assert.equal(p.dashboard.view().status, 'off');
  await assert.rejects(fetch(`http://127.0.0.1:${second}/`));

  p.state.port = third;
  const late = p.dashboard.settle();
  await Promise.all([p.dashboard.stop(), late]);
  await assert.rejects(fetch(`http://127.0.0.1:${third}/`));
});

test('a change that fails holds neither the next one nor the stop', async () => {
  const p = await page();
  const { port } = p.state;
  Object.defineProperty(p.state, 'port', { configurable: true, get: () => { throw new Error('the database cannot be read'); } });
  await assert.rejects(p.dashboard.settle(), /cannot be read/);
  Object.defineProperty(p.state, 'port', { configurable: true, writable: true, value: port });
  await p.dashboard.settle();
  assert.equal(p.dashboard.view().status, 'open');
  await p.dashboard.stop();
});

test('a value that is no port keeps the page closed and says so, and stops nothing', async () => {
  const p = await page();
  p.state.port = 0;
  p.state.wrong = 'VIGIVELA_DASHBOARD is "off" or a port from 1024 to 65535, not "80".';
  await p.dashboard.settle();
  assert.deepEqual([p.dashboard.view().status, p.dashboard.view().port, p.dashboard.view().detail], ['failed', null, p.state.wrong]);
  assert.throws(() => p.dashboard.ticket(), /The page is not open\. VIGIVELA_DASHBOARD is "off" or a port/);
});

test('files a killed service left to lead a browser here are removed, and nothing else', async () => {
  const dir = await makeTempDir('page-');
  for (const name of ['dashboard-abc_-1.html', 'vigivela.sock', 'dashboard.html', 'other-dashboard-a.html']) writeFileSync(join(dir, name), '');
  new Dashboard({ files: {}, dir, port: () => ({ port: 0, from: 'default' }), answer: async () => ({ ok: true, result: null }), log: () => {} });
  assert.deepEqual(readdirSync(dir).sort(), ['dashboard.html', 'other-dashboard-a.html', 'vigivela.sock']);
});

test('the environment of the service names the port before the machine does, and a value that is none is named', () => {
  assert.deepEqual(dashboardPort({}, null), { port: DEFAULT_PORT, from: 'default' });
  assert.deepEqual(dashboardPort({ VIGIVELA_DASHBOARD: '' }, 9000), { port: 9000, from: 'machine' });
  assert.deepEqual(dashboardPort({}, 0), { port: 0, from: 'machine' });
  assert.deepEqual(dashboardPort({ VIGIVELA_DASHBOARD: 'off' }, 9000), { port: 0, from: 'environment' });
  assert.deepEqual(dashboardPort({ VIGIVELA_DASHBOARD: '9001' }, 9000), { port: 9001, from: 'environment' });
  for (const value of ['on', '80', '0', '65536', '9001x', '-9001']) assert.match(dashboardPort({ VIGIVELA_DASHBOARD: value }, 9000).wrong ?? '', /VIGIVELA_DASHBOARD is "off" or a port/, value);
});

test('the browser is opened only where the person sits, and on a Mac the one they chose', () => {
  const mac = () => 'org.mozilla.firefox';
  assert.deepEqual(browserFor('/f.html', { DISPLAY: ':0' }, 'linux', mac), { command: 'xdg-open', args: ['/f.html'] });
  assert.deepEqual(browserFor('/f.html', {}, 'darwin', mac), { command: '/usr/bin/open', args: ['-b', 'org.mozilla.firefox', '/f.html'] });
  for (const [env, platform] of [[{}, 'linux'], [{ DISPLAY: ':0', SSH_CONNECTION: 'a 1 b 2' }, 'linux'], [{ SSH_TTY: '/dev/pts/1' }, 'darwin']] as const) assert.equal(browserFor('/f.html', env, platform, mac), null);
  const handlers = (id: unknown) => ({ LSHandlers: [{ LSHandlerContentType: 'public.html', LSHandlerRoleAll: 'com.editor' }, { LSHandlerURLScheme: 'https', LSHandlerRoleAll: id }] });
  assert.equal(macBrowserIn(handlers('com.google.chrome')), 'com.google.chrome');
  for (const none of [null, {}, { LSHandlers: [] }, handlers(undefined), handlers('-a x')]) assert.equal(macBrowserIn(none), 'com.apple.Safari');
});

test('from another machine the way leads to the address the SSH connection reached, over a port that is free there', () => {
  const ticket = { address: 'http://127.0.0.1:8485/#ticket=t', port: 8485 };
  assert.deepEqual(fromElsewhere(ticket, { SSH_CONNECTION: '192.0.2.9 5 192.0.2.4 22' }, 'ann', 'box'), { tunnel: 'ssh -N -L 18485:127.0.0.1:8485 ann@192.0.2.4', address: 'http://127.0.0.1:18485/#ticket=t' });
  assert.equal(fromElsewhere({ address: 'http://127.0.0.1:60000/#ticket=t', port: 60_000 }, {}, 'ann', 'box').tunnel, 'ssh -N -L 50000:127.0.0.1:60000 ann@box');
});
