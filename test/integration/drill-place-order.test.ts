// Placing an order (0.3.0, slice 4): `vigivela init` asks what an order needs to be delivered without its owner, and
// `vigivela submit` stays in a terminal until the work starts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigView, InitResult, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { addCleanup, cleanup, hasScript, makeProject, makeSandbox, openTerminal, queryDb, runCli, startService, useScript, waitFor } from '../helpers/harness.ts';
import { inState, pendingKind, policy, proposal, script, setup, status, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { bareRepository, gitAt, httpGit, withoutStoredLogins } from '../helpers/remote.ts';
import { shippedScenarios } from '../helpers/shipped.ts';

afterEach(cleanup);

// `vigivela init` in a terminal, each question met with its answer. What it showed.
async function answered({ sb, project }: Pick<Drill, 'sb' | 'project'>, answers: readonly (readonly [string | RegExp, string])[]): Promise<string> {
  const session = openTerminal(sb, project, ['init']);
  for (const [question, answer] of [['Enter to finish): ', ''], [/Use these sources [^?]*\? \[Y\/n\] /, ''], ...answers] as const) {
    await session.waitFor(question);
    session.send(`${answer}\n`);
  }
  const ended = await session.end();
  assert.equal(ended.code, 0, ended.stdout);
  return ended.stdout;
}
const BY_ITSELF = /May Vigivela start, check and deliver[^]*\[Y\/n\] /;

test.skipIf(!hasScript)('in a terminal submit asks, shows the form, takes the yes and says when the work started; who leaves earlier loses nothing', async () => {
  const d = await setup(
    script([
      {
        match: 'A page of books',
        intake: [
          { respond: 'question', question: '1. Which colour?\n2. How many?', expectedDecision: 'A colour and a number.', category: 'other' },
          { respond: 'proposal', proposal: proposal({ context: 'The shop opens in May.', constraints: ['No pictures.'], doNotTouch: ['docs'] }) },
        ],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
      },
      { match: 'A small page', intake: [{ respond: 'proposal', proposal: proposal() }], execute: [] },
      { match: 'Something slow', intake: [{ respond: 'wait' }], execute: [] },
    ]),
    { 'old/a.txt': 'x\n' },
  );
  d.sb.env.VIGIVELA_TEST_TIMES = 'wait_look_ms=50';
  writeFileSync(join(d.project, 'order.md'), '# Goal\nA page of books\n\n# Do not touch\nold/\nmissing.txt\n');

  const at = openTerminal(d.sb, d.project, ['submit', '--file', 'order.md']);
  const orderId = /Order (ord_\w+) saved/.exec(await at.waitFor(/Order ord_\w+ saved/))?.[1] ?? '';
  await at.waitFor('not in the project: missing.txt');
  await at.waitFor(/1\. Which colour\?\r?\n2\. How many\?/);
  await at.waitFor('an empty line: ');
  at.send('1. blue\n2. ten\n\n');
  const form = await at.waitFor('Start the work? [y/N] ');
  assert.match(form, /Context\r?\n +The shop opens in May\./);
  assert.match(form, /Done looks like\r?\n +- result\.txt exists\r?\n +a program looks for result\.txt/);
  assert.match(form, /Do not touch\r?\n +- old\r?\n +- missing\.txt\r?\n +- docs/, 'the paths of the owner stand first, whatever the draft says');
  assert.match(form, /Avoid, and taken for granted\r?\n +- No pictures\./);
  assert.equal((await status(d, orderId)).state, 'waiting_for_person', 'nothing starts before the answer');
  at.send('y\n');
  await at.waitFor('Started. You can leave now.');
  assert.equal((await at.end()).code, 0);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(closed.workOrder?.doNotTouch, ['old', 'missing.txt', 'docs']);
  assert.equal(closed.workOrder?.openQuestions[0]?.answer, '1. blue\n2. ten');

  const slow = openTerminal(d.sb, d.project, ['submit', 'Something slow']);
  await slow.waitFor('is drafting the work order');
  slow.send('\x03');
  const left = /Order (ord_\w+) goes on without you/.exec(await slow.waitFor(/Order ord_\w+ goes on without you/))?.[1] ?? '';
  await slow.end();
  assert.equal((await status(d, left)).state, 'draft');

  // Several in one go: it stays with one after the other, by the names of their files.
  writeFileSync(join(d.project, 'small.md'), '# Goal\nA small page\n');
  writeFileSync(join(d.project, 'slow.md'), '# Goal\nSomething slow\n');
  const both = openTerminal(d.sb, d.project, ['submit', '--file', 'small.md', 'slow.md']);
  await both.waitFor(/Order ord_\w+: small, by itself\r?\nOrder ord_\w+: slow, by itself\r?\nStay for a moment: .* the orders go on\.\)\r?\n\r?\nOrder ord_\w+: small\r?\n/);
  await both.waitFor('Start the work? [y/N] ');
  both.send('n\n');
  await both.waitFor(/Not started\. To start it later: [^]*\r?\nOrder ord_\w+: slow\r?\n[^]*is drafting the work order/);
  both.send('\x03');
  await both.waitFor(/Order ord_\w+ goes on without you/);
  assert.equal((await both.end()).code, 0);
  const wrong = await runCli(d.sb, d.project, ['submit', '--file', 'small.md', 'slow.md', '--look-after', 'big']);
  assert.match(wrong.stderr, /"big" is none: small, slow\./);

  // Outside a terminal it answers at once, as before; and a form that is not filled in places nothing.
  assert.equal((await runCli(d.sb, d.project, ['submit', 'Something slow again', '--json'])).json<SubmissionResult>().state, 'received');
  writeFileSync(join(d.project, 'order.md'), (await runCli(d.sb, d.project, ['submit', '--form'])).stdout);
  const empty = await runCli(d.sb, d.project, ['submit', '--file', 'order.md']);
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /The form in order\.md cannot be placed\. Its goal is empty/);
});

test.skipIf(!hasScript)('Enter at every question of init makes a project without git one that delivers by itself; a second init proposes what was chosen, and a host is asked about whose name does not say what it is', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_TEST_TIMES = 'wait_look_ms=50';
  writeFileSync(join(sb.env.HOME ?? '', '.gitconfig'), '[user]\n\tname = Owner\n\temail = owner@example.com\n');
  const says = { id: 'A', expected: 'page.html says hello', check: { kind: 'tool', tool: 'text_contains', path: 'page.html', text: 'hello' } };
  await useScript(sb, {
    ...script([
      {
        match: 'Greet',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'page.html', description: 'The page.' }], criteria: [says] }) }],
        negotiate: [{ respond: 'agree' }],
        execute: [{ respond: 'artifacts', edits: [{ path: 'page.html', content: 'hello\n' }] }],
        second: [{ respond: 'verdicts', run: [['cat', 'page.html']], verdicts: [{ criterionId: 'A', verdict: 'pass', cite: true, note: 'It does.' }] }],
      },
      ...shippedScenarios(),
    ]),
    writes: 'work_copy',
    model: 'mid',
    looks: [{ model: 'big', step: 'above' }],
  });
  const project = await makeProject(sb, 'project');
  await writeFiles(project, { 'page.html': '\n', 'package.json': '{"scripts":{"dev":"serve ."}}\n', 'node_modules/a.js': 'x\n' });
  await startService(sb);
  const d = { sb, project };

  const inited = await answered(d, [['as its first commit? [Y/n] ', ''], ['Enter takes "npm run dev"; none: it has no page): ', ''], [BY_ITSELF, '']]);
  assert.match(inited, /git repository: made here, on main, with 3 file\(s\); \.gitignore leaves out node_modules\//);
  const config = (await runCli(sb, project, ['config', '--json'])).json<ConfigView>();
  assert.deepEqual([config.delivery, config.page], [{ way: 'branch', mainLine: 'main' }, 'npm run dev']);
  const rules = await policy(d);
  assert.deepEqual([rules.accepted?.source, rules.accepted?.digest, rules.accepted?.rules.deliversByItself, rules.upToDate], ['basic', rules.basic.digest, true, true]);
  // The evaluators are tried with no order placed, and the first order makes no trial of its own.
  const trials = (): unknown[] => queryDb(sb, "SELECT evaluator FROM canary_runs WHERE outcome = 'clean' ORDER BY rowid");
  await waitFor('both trials', async () => (trials().length === 2 ? true : undefined));

  const place = openTerminal(sb, project, ['submit', 'Greet on the page']);
  const orderId = /Order (ord_\w+) saved/.exec(await place.waitFor(/Order ord_\w+ saved/))?.[1] ?? '';
  await place.waitFor('This is what will be done:');
  await place.waitFor('Started. You can leave now.');
  assert.doesNotMatch(place.transcript(), /Start the work\?/);
  await place.end();
  await until(d, orderId, 'the result on its branch', pendingKind('take_in'));
  assert.equal(trials().length, 2);

  await answered(d, [[/1\. this machine: [^]*2\. straight into this directory[^]*\(Enter takes 1\): /, ''], ['Enter takes "npm run dev"; none: it has no page): ', 'none'], ['It does now. Keep it so? [Y/n] ', 'n']]);
  const asked = await policy(d);
  assert.deepEqual([asked.accepted?.digest, asked.accepted?.rules.gates.start, asked.upToDate], [asked.asking?.digest, 'shadow', true]);
  assert.match((await runCli(sb, project, ['policy'])).stdout, /with nobody asked instead: vigivela policy accept --basic --digest /);
  assert.equal((await runCli(sb, project, ['config', '--json'])).json<ConfigView>().page, '');

  // A repository Vigivela cannot work in is told with the reason, and where results go is not asked.
  gitAt(project, 'config', 'core.sparseCheckout', 'true');
  const cannot = await answered(d, [['(Enter: it has no page): ', ''], [BY_ITSELF, 'n']]);
  assert.match(cannot, /cannot have a git branch of their own now: The repository is checked out in part \(a sparse checkout\), which is not supported yet\.\s+Where results go stays as you chose it/);
  assert.doesNotMatch(cannot, /Where do finished orders go/);
  gitAt(project, 'config', '--unset', 'core.sparseCheckout');
  // The name of a host that does not say which service it is: that is asked. Who has no login can read what is there.
  const there = bareRepository(join(sb.base, 'srv/owner/app.git'));
  const server = httpGit(join(sb.base, 'srv'), null);
  addCleanup(() => Promise.resolve(server.stop()));
  withoutStoredLogins(project);
  gitAt(project, 'remote', 'add', 'origin', there);
  gitAt(project, 'push', '-q', '-u', 'origin', 'main');
  gitAt(project, 'remote', 'set-url', 'origin', `${server.web}/owner/app.git`);
  const told = await answered(d, [[/1\. 127\.0\.0\.1, owner\/app: each order [^]*\(Enter takes 2\): /, '1'], [/Which service is 127\.0\.0\.1\?[^]*\(Enter takes 3\): /, '1'], ['(Enter: it has no page): ', ''], [BY_ITSELF, 'n']]);
  assert.match(told, /owner\/app at GitHub can be read by anybody, and so can every pull request made there/);
  const { delivery } = (await runCli(sb, project, ['config', '--json'])).json<ConfigView>();
  assert.deepEqual([delivery.way, delivery.way === 'request' ? [delivery.mainLine, delivery.remote.name, delivery.remote.service] : null], ['request', ['main', 'origin', 'github']]);

  // An owner on another branch than the one git calls the main line says which it is: neither is proposed the first
  // time, a name that is no branch is asked for again, and what was chosen is proposed from then on.
  const e = { sb, project: await makeProject(sb, 'lines') };
  await writeFiles(e.project, { 'page.html': '\n' });
  gitAt(e.project, 'init', '-q', '-b', 'main');
  gitAt(e.project, 'config', 'user.name', 'Owner');
  gitAt(e.project, 'config', 'user.email', 'owner@example.com');
  gitAt(e.project, 'add', '-A');
  gitAt(e.project, 'commit', '-qm', 'one');
  gitAt(e.project, 'checkout', '-qb', 'develop');
  gitAt(e.project, 'commit', '-q', '--allow-empty', '-m', 'two');
  const rest = [[/a git branch, which you take into develop[^]*\(Enter takes 1\): /, ''], ['(Enter: it has no page): ', '']] as const;
  await answered(e, [
    [/Which branch do orders start from, and go into\?\s+1\. main\r?\n +2\. develop, where you are now: 1 commit that main does not have\r?\n +3\. another one[^]*Number: /, ''],
    [/Type a number from 1 to 3\.[^]*Number: /, '3'],
    ['Its name: ', 'nowhere'],
    [/There is no branch nowhere on this machine[^]*Number: /, '2'],
    ...rest,
    [BY_ITSELF, 'n'],
  ]);
  const at = async (): Promise<unknown> => (await runCli(sb, e.project, ['config', '--json'])).json<ConfigView>().delivery;
  assert.deepEqual(await at(), { way: 'branch', mainLine: 'develop' });
  gitAt(e.project, 'checkout', '-q', 'main');
  await answered(e, [[/1\. develop, as you chose before\r?\n +2\. main, where you are now: nothing that develop does not have\r?\n +3\. another one[^]*Number \(Enter takes 1\): /, ''], ...rest, [BY_ITSELF, 'n']]);
  // A script that names none keeps it, and reads that its owner is somewhere else.
  const byScript = (...args: string[]): ReturnType<typeof runCli> => runCli(sb, e.project, ['init', '--accept-discovered', '--deliver', 'branch', ...args]);
  assert.match((await byScript()).stdout, /\n {2}you are on main: orders start from develop and go into it\. Another branch: --main-line <branch>\n/);
  const again = (await byScript('--json')).json<InitResult>();
  assert.deepEqual([again.delivery, again.otherBranch], [{ way: 'branch', mainLine: 'develop' }, 'main']);
  assert.equal((await byScript('--main-line', 'develop', '--json')).json<InitResult>().otherBranch, undefined, 'it was named');
  gitAt(e.project, 'branch', '-q', '-D', 'develop');
  const lost = await byScript();
  assert.equal(lost.code, EXIT.usage);
  assert.match(lost.stderr, /Nothing was saved[^]*There is no branch develop on this machine[^]*--main-line <branch>/);
  assert.deepEqual(await at(), { way: 'branch', mainLine: 'develop' });
});
