// The browser of the evaluator (src/engine/browser.ts), with a small program in the place of chrome-devtools-mcp: what is
// started, what the agent may ask for, and what is kept of it. The real one is in test/integration/drill-browser.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { CommandRun } from '../../src/core/contracts.ts';
import { browserCommand, browserHere, MAX_STEPS, pageTool, type PageAsked } from '../../src/engine/browser.ts';
import { isE2e } from '../../src/project/find-e2e.ts';
import { KEPT, toolsOfPackage } from '../../scripts/page-tools.ts';
import { cleanup, isAlive, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

test('the tools the evaluator is told of are those of the package at its fixed version', async () => {
  assert.deepEqual(JSON.parse(readFileSync(KEPT, 'utf8')), await toolsOfPackage(), 'bun run scripts/page-tools.ts writes them anew');
});

test('the browser is the newest without a window that Playwright or Puppeteer put there, or the one the owner names', async () => {
  const home = realpathSync(await makeTempDir('vgv-home-'));
  const put = (path: string): string => {
    mkdirSync(dirname(join(home, path)), { recursive: true });
    writeFileSync(join(home, path), '');
    return join(home, path);
  };
  assert.equal(browserHere({}, home, 'darwin'), null);
  const puppeteer = put('.cache/puppeteer/chrome-headless-shell/mac_arm-150.0.1/chrome-headless-shell-mac-arm64/chrome-headless-shell');
  assert.equal(browserHere({}, home, 'darwin'), puppeteer);
  put('Library/Caches/ms-playwright/chromium_headless_shell-999/chrome-headless-shell-mac-arm64/chrome-headless-shell');
  const newest = put('Library/Caches/ms-playwright/chromium_headless_shell-1208/chrome-headless-shell-mac-arm64/chrome-headless-shell');
  assert.equal(browserHere({}, home, 'darwin'), newest);
  assert.equal(browserHere({}, home, 'linux'), puppeteer, 'the place on a Mac is no place on Linux');
  const own = put('elsewhere/chromium_headless_shell-1/chrome-headless-shell-linux64/chrome-headless-shell');
  assert.equal(browserHere({ PLAYWRIGHT_BROWSERS_PATH: join(home, 'elsewhere') }, home, 'linux'), own);
  assert.equal(browserHere({ VIGIVELA_BROWSER: own }, home, 'darwin'), own);
  assert.equal(browserHere({ VIGIVELA_BROWSER: join(home, 'gone') }, home, 'darwin'), null, 'one that is named and not there is not replaced by another');
});

test('an accepted check is an end-to-end test of the project by where it runs, by its command or by its name', () => {
  const check = (name: string, run: string, outside?: true): boolean => isE2e({ name, run: run.split(' '), ...(outside ? { outside } : {}) });
  assert.deepEqual([check('all', 'make verify', true), check('web', 'npx playwright test'), check('e2e', 'npm run e2e')], [true, true, true]);
  assert.deepEqual([check('unit', 'npm test'), check('lint', 'cargo clippy'), check('build', 'flutter build web')], [false, false, false]);
});

test('nothing is sent to anyone, no script runs in the page, and the page is an argument and no part of the script', () => {
  const { argv, read } = browserCommand({ page: 'npm run dev; echo "$HOME"', tool: '/state/tool', browser: '/browsers/shell/chrome', program: '/bin/vigivela', mark: 'run_1' });
  for (const flag of ['--no-usage-statistics', '--no-performance-crux', '--no-javascript-evaluation', '--no-file-navigations', '--isolated']) assert.ok(argv.includes(flag), flag);
  assert.equal(argv.filter((arg) => arg.includes('npm run dev')).length, 1);
  assert.ok(argv.includes('npm run dev; echo "$HOME"') && argv.includes('VIGIVELA_RUN=run_1'));
  assert.match(argv.join(' '), /CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS=1/);
  assert.deepEqual(read, ['/state/tool', '/browsers/shell', '/bin/vigivela']);
});

// Answers as chrome-devtools-mcp does: each call with its own name and arguments, a click with an error, a picture.
const STAND_IN = `
const say = (id, result) => console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
const how = process.argv[2];
if (how === 'ends') { console.error('no database'); console.error('vigivela: the page has ended'); }
else setTimeout(() => console.error('Ready on http://localhost:4173/'), 50);
for await (const line of console) {
  const { id, method, params } = JSON.parse(line);
  if (method === 'initialize') say(id, {});
  if (method !== 'tools/call') continue;
  const text = params.name + ' ' + JSON.stringify(params.arguments);
  if (params.name === 'click') say(id, { isError: true, content: [{ type: 'text', text: 'no such element' }] });
  else if (params.name === 'take_screenshot') say(id, { content: [{ type: 'text', text }, { type: 'image', data: 'AAAA', mimeType: 'image/png' }] });
  else if (params.name === 'list_console_messages') say(id, { content: [{ type: 'text', text: 'msgid=1 [error] boom' }] });
  else if (params.name === 'fill') say(id, { content: [{ type: 'text', text: 'Successfully filled out the element' }] });
  else say(id, { content: [{ type: 'text', text: params.name === 'take_snapshot' ? '## Latest page snapshot\\nuid=1_0 RootWebArea "Notes" url="http://localhost:4173/"\\n  uid=1_1 button "Save"\\n  uid=1_2 textbox "Phone " value="1"\\n' + 'x'.repeat(40000) : text }] });
}`;

async function started(how: 'works' | 'ends'): Promise<{ tool: ReturnType<typeof pageTool>; seen: { wraps: number; pid: number; ended: (CommandRun | null)[]; released: number }; call: AbortController }> {
  const dir = await makeTempDir('vgv-page-');
  writeFileSync(join(dir, 'stand-in.mjs'), STAND_IN);
  const seen = { wraps: 0, pid: 0, ended: [] as (CommandRun | null)[], released: 0 };
  const call = new AbortController();
  const asked: PageAsked = {
    runId: 'run_1',
    page: 'npm run dev',
    browser: '/none',
    dir,
    signal: call.signal,
    now: () => new Date().toISOString(),
    wrap: async () => {
      seen.wraps += 1;
      return { argv: [process.execPath, join(dir, 'stand-in.mjs'), how], cwd: dir, env: { PATH: process.env.PATH }, label: 'x', release: () => void (seen.released += 1) };
    },
    started: (record) => void (seen.pid = record.pid),
    ended: (run) => void seen.ended.push(run),
    left: () => assert.fail('something was left running'),
  };
  return { tool: pageTool(asked), seen, call };
}

test('the page is started at the first step and once; each step is written down, and what is not offered is refused', async () => {
  const { tool, seen } = await started('works');
  assert.equal(seen.wraps, 0);
  const [first, second] = await Promise.all([tool.use('press_key', { key: 'Enter' }), tool.use('take_screenshot', {})]);
  assert.match(first.text, /^The page is open at http:\/\/localhost:4173\/\. What you do there is run run_1: cite it[^\n]*\n\npress_key \{"pageId":1,"key":"Enter"\}$/, 'the one tab is meant where none is named');
  assert.deepEqual(second, { text: 'take_screenshot {"pageId":1}', picture: { data: 'AAAA', type: 'image/png' }, failed: false });
  const long = await tool.use('take_snapshot', {});
  assert.match(long.text, /x\n\(The rest is left out: \d+ characters\.\)$/);
  assert.equal(long.text.indexOf('\n(The rest'), 30_000);
  await tool.use('fill', { uid: '1_2', value: '030 9' });
  assert.deepEqual(await tool.use('click', { uid: '1_1' }), { text: 'no such element', picture: null, failed: true });
  assert.match((await tool.use('evaluate_script', { function: '() => 1' })).text, /^There is no tool evaluate_script here\.$/);
  assert.match((await tool.use('take_screenshot', { filePath: '/etc/x' })).text, /^take_screenshot does not take filePath here\.$/);
  assert.equal(isAlive(seen.pid), true);
  await tool.end();
  assert.deepEqual([seen.wraps, seen.released, isAlive(seen.pid)], [1, 1, false]);
  const run = seen.ended[0];
  assert.deepEqual([seen.ended.length, run?.runId, run?.exitCode, run?.timedOut], [1, 'run_1', 0, false]);
  assert.match(run?.outputTail ?? '', /^1\. press_key \{"key":"Enter"\} -> .*\n2\. take_screenshot -> .*\n3\. take_snapshot -> RootWebArea "Notes" url="http:\/\/localhost:4173\/" button "Save" textbox "Phone " value="1" x+…\n4\. fill textbox "Phone" with "030 9" -> done\n5\. click button "Save" -> refused: no such element\nErrors of the page: msgid=1 \[error\] boom$/);
  await assert.rejects(tool.use('take_snapshot', {}), /The call has ended/);
});

test('a page that ends before it answers is told with what it wrote, is not tried again, and no run is named for it', async () => {
  const { tool, seen } = await started('ends');
  const answer = await tool.use('take_snapshot', {});
  assert.deepEqual(answer, { text: "The project's page could not be opened: The page of the project ended before it was ready. It wrote last:\nno database", picture: null, failed: true });
  assert.deepEqual([await tool.use('take_snapshot', {}), seen.wraps], [answer, 1]);
  await tool.end();
  assert.deepEqual([seen.ended[0]?.exitCode, seen.ended[0]?.outputTail.startsWith('The page could not be opened: '), isAlive(seen.pid)], [1, true, false]);
});

test('a call has so many steps; one that is stopped leaves a stopped run, and one that never used the page leaves none', async () => {
  const many = await started('works');
  for (let i = 0; i < MAX_STEPS; i++) assert.equal((await many.tool.use('take_snapshot', {})).failed, false);
  assert.match((await many.tool.use('press_key', { key: 'a' })).text, /at most 150 steps/);
  await many.tool.end();
  // A person reads there what a pass rests on: every step is kept, however long each answer was.
  assert.deepEqual(many.seen.ended[0]?.outputTail.match(/^\d+(?=\. take_snapshot -> RootWebArea "Notes")/gm)?.map(Number), Array.from({ length: MAX_STEPS }, (_, i) => i + 1));
  const stopped = await started('works');
  await stopped.tool.use('press_key', { key: 'a' });
  stopped.call.abort();
  await stopped.tool.end();
  assert.deepEqual([stopped.seen.ended, isAlive(stopped.seen.pid)], [[null], false]);
  const none = await started('works');
  await none.tool.end();
  assert.deepEqual([none.seen.wraps, none.seen.ended], [0, []]);
});
