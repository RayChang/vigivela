// A project that has a page and no end-to-end tests: the evaluator opens the page of the result in a browser that the service
// starts behind the wall, goes through it, and its verdict rests on that run. The scripted executor plays the evaluator; the
// page, the browser and what drives it are real.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join } from 'node:path';
import type { CommandRun } from '../../src/core/contracts.ts';
import { browserHere } from '../../src/engine/browser.ts';
import { cleanRun, withSeed } from '../helpers/canaries.ts';
import { cleanup, makeTempDir, queryDb, runCli } from '../helpers/harness.ts';
import { acceptChecks, acceptPolicy, checksFile, inState, pendingKind, proposal, report, script, setup, submit, until, writeFiles } from '../helpers/orders.ts';
import { bridgePrefix } from '../helpers/wall.ts';

afterEach(cleanup);

// The tests run with a home directory of their own, and a browser is installed in the real one.
const BROWSER = browserHere({}, userInfo().homedir);

// Notes, each with a button that takes it out. `broken`: the server refuses to.
const server = (how: 'works' | 'broken' | 'ends'): string => `
${how === 'ends' ? "console.log('looking for the database'); throw new Error('no database at 127.0.0.1:5432');" : ''}
import { createServer } from 'node:http';
import { existsSync, writeFileSync } from 'node:fs';
writeFileSync('made-by-the-page', '');
const notes = ['Bread', 'Milk'];
const page = \`<!doctype html><title>Notes</title><h1>Notes, \${existsSync('held-back.txt') ? 'and what is held back' : 'and nothing else'}</h1><ul></ul><script>
const show = async () => { const all = await (await fetch('/notes')).json(); document.querySelector('ul').innerHTML = all.map((n) => '<li>' + n + ' <button aria-label="Delete ' + n + '">x</button></li>').join(''); };
document.addEventListener('click', async (e) => { const n = e.target.ariaLabel?.slice(7); if (!n) return; await fetch('/notes/' + n, { method: 'DELETE' }); await show(); });
show();</script>\`;
createServer((q, a) => {
  if (q.method === 'DELETE') {
    ${how === 'broken' ? 'a.statusCode = 500; return void a.end();' : ''}
    notes.splice(notes.indexOf(q.url.slice(7)), 1);
    return void a.end();
  }
  a.setHeader('content-type', q.url === '/notes' ? 'application/json' : 'text/html');
  a.end(q.url === '/notes' ? JSON.stringify(notes) : page);
}).listen(4173, '127.0.0.1', () => console.log('Ready on http://localhost:4173/'));
`;
const BUN = realpathSync(process.execPath);
const PAGE = `'${BUN}' server.mjs`;
const human = { id: 'H', expected: 'A note can be deleted on the page.', check: { kind: 'human', instructions: 'Delete a note.' } };
const says = (text: string): Record<string, unknown> => ({ id: 'A', expected: `It says ${text}.`, check: { kind: 'tool', tool: 'text_contains', path: 'server.mjs', text } });
const deliver = (how: Parameters<typeof server>[0]): Record<string, unknown> => ({ respond: 'artifacts', files: [{ path: 'server.mjs', content: server(how) }] });
const order = (match: string, text: string, execute: unknown[], judge: unknown[]): Record<string, unknown> => ({
  match,
  intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'server.mjs', description: 'The page.' }], criteria: [says(text), human], budget: { maxTokens: 50_000, maxAttempts: 4 } }) }],
  negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'H', procedure: 'Open the page, delete Bread, and look that only Milk is left.' }] }],
  execute,
  judge,
});
const RULES = { gates: { start: 'auto', accept: 'auto' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }], limits: { negotiationRounds: 1 } };
const STEPS = [['take_snapshot', {}], ['click', { uid: 'uid of: button "Delete Bread"' }], ['take_snapshot', {}], ['list_console_messages', { types: ['error'] }]];
const verdict = (v: string, note: string): Record<string, unknown>[] => [{ criterionId: 'H', verdict: v, cite: true, how: 'ran', note }];

test.skipIf(BROWSER === null)('the evaluator goes through the page of the result in a browser: a fault that shows there goes back, and a page that does it is accepted; one that does not start waits for a person', async () => {
  const requests = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  const d = await setup(
    withSeed({
      ...script([
        order('delete notes', 'Ready on', [deliver('broken'), deliver('works')], [
          { respond: 'verdicts', page: STEPS, verdicts: verdict('fail', 'Bread stays.') },
          { respond: 'verdicts', page: STEPS, verdicts: verdict('pass', 'Bread is gone.') },
        ]),
        order('a page without its database', 'looking for the database', [deliver('ends')], [{ respond: 'verdicts', page: [['take_snapshot', {}]], verdicts: verdict('cannot_judge', 'It does not start.') }]),
      ]),
      record: requests,
    }),
    { 'server.mjs': '// nothing yet\n', 'held-back.txt': 'the evaluator is not shown this\n', '.vigivela/checks.json': checksFile([{ name: 'other', expected: 'Another part works.', run: ['true'], appliesTo: ['other'], hidden: ['held-back.txt'] }]) },
    'project',
    { VIGIVELA_BROWSER: BROWSER ?? '', VIGIVELA_WALL_READ: [...bridgePrefix(), dirname(BUN)].join(':') },
  );
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--page', PAGE])).code, 0);
  await acceptChecks(d);
  await acceptPolicy(d, RULES);
  assert.match((await runCli(d.sb, d.project, ['doctor'])).stdout, /the evaluator can open its page in a browser/);
  await cleanRun(d);

  const id = await submit(d, 'delete notes');
  // Waited for one by one: a wall in which a page may write takes some seconds to build on a Mac.
  await until(d, id, 'the first review', (s) => s.latestReview !== null);
  assert.equal((await until(d, id, 'closure', inState('closed'))).outcome, 'succeeded');
  const asked = readFileSync(requests, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { purpose: string; request: { orderId: string; page?: true } }).filter((r) => r.request.orderId === id);
  assert.deepEqual(asked.filter((r) => r.purpose === 'negotiate' || r.purpose === 'judge').map((r) => [r.purpose, r.request.page]), [['negotiate', true], ['judge', true], ['judge', true]]);
  const [first, second] = queryDb<{ outcome: string; argv: string; result: string }>(d.sb, "SELECT outcome, argv, result FROM check_runs WHERE check_name = 'browser' ORDER BY started_at").map((r) => ({ ...r, run: JSON.parse(r.result) as CommandRun }));
  assert.ok(first && second);
  assert.deepEqual([first.outcome, first.run.exitCode, JSON.parse(first.argv)], ['completed', 0, ['sh', '-c', PAGE]]);
  assert.match(first.run.outputTail, /2\. click .* -> Successfully clicked/);
  assert.match(first.run.outputTail, /status of 500/);
  assert.match(second.run.outputTail, /3\. take_snapshot -> (?!.*Delete Bread).*Delete Milk/);
  assert.match(second.run.outputTail, /1\. take_snapshot -> .*Notes, and nothing else/);
  assert.equal(existsSync(join(d.project, 'made-by-the-page')), false);
  const final = queryDb<{ evidence: string }>(d.sb, 'SELECT evidence FROM criterion_results ORDER BY rowid DESC LIMIT 1')[0];
  assert.equal((JSON.parse(final?.evidence ?? '{}') as { args: { how?: string } }).args.how, 'ran');

  const other = await submit(d, 'a page without its database');
  const waits = await until(d, other, 'a person', pendingKind('judge_criteria'));
  const told = JSON.stringify([waits, await report(d, other)]);
  assert.match(told, /could not be opened: The page of the project ended before it was ready/);
  assert.match(told, /no database at 127\.0\.0\.1:5432/);
  assert.doesNotMatch(d.service.log(), /engine error/);
}, 120_000);

test('without a browser the evaluator is not told of one, and doctor says what to install; with end-to-end tests of the project there is nothing to install', async () => {
  const requests = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  const d = await setup({ ...script([order('delete notes', 'Ready on', [deliver('works')], [{ respond: 'verdicts', verdicts: verdict('cannot_judge', 'Not seen.') }])]), record: requests }, { 'server.mjs': '// nothing yet\n' }, 'project', { VIGIVELA_BROWSER: '/nowhere/chrome' });
  const doctor = async (): Promise<string> => (await runCli(d.sb, d.project, ['doctor'])).stdout;
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--page', PAGE])).code, 0);
  assert.doesNotMatch(await doctor(), /its page/, 'no rules let an evaluator run anything');
  await acceptPolicy(d, RULES);
  assert.match(await doctor(), /there is no browser here in which the evaluator could open its page[\s\S]*npx playwright install --only-shell chromium/);

  const id = await submit(d, 'delete notes');
  await until(d, id, 'a person', pendingKind('judge_criteria'));
  const told = readFileSync(requests, 'utf8');
  assert.match(told, /"purpose":"negotiate"/);
  assert.doesNotMatch(told, /"page":true/);

  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'e2e', expected: 'A note can be deleted.', run: ['true'], appliesTo: ['server.mjs'] }]) });
  await acceptChecks(d);
  assert.doesNotMatch(await doctor(), /its page/);
});
