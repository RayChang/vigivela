// Drill "A project without checks finds its own". The owner of a project under git, whose CI runs three scripts, has them
// found, tried and accepted in one go, and from then on an order is held to them. Whatever breaks the trying off leaves
// nothing behind. Which commands are found is in test/unit/find-checks.test.ts, which are tried in test/unit/trying.test.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChecksFound, ErrorRecord, OrderStatus, SetupOutcome } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { canTalk, cleanup, isAlive, makeSandbox, openTerminal, queryDb, runCli, startService, waitFor, type TerminalSession } from '../helpers/harness.ts';
import { checks, decideOk, inState, noWorkCopies, pendingKind, proposal, setup, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';
import { DEVELOPER_TOOLS, MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const CHECKS = '.vigivela/checks.json';
const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, encoding: 'utf8' }).trim();
const commit = (d: Drill, message: string): void => {
  git(d.project, 'add', '--all', '--', '.', ':(exclude).vigivela');
  git(d.project, 'commit', '--quiet', '-m', message);
};
const treesOf = (d: Drill): string[] => git(d.project, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree '));

const FILES = {
  'app.txt': 'good\n',
  'data.txt': 'wrong\n',
  '.gitignore': 'installed/\n',
  'installed/tool.sh': 'grep -q good app.txt\n',
  '.github/workflows/ci.yml': ['on: [push]', 'jobs:', '  all:', '    runs-on: ubuntu-latest', '    steps:', '      - uses: actions/checkout@v4', '      - run: sh tools/lint.sh', '      - run: sh tools/check.sh', '      - run: sh tools/test.sh', ''].join('\n'),
  // Needs what git ignores.
  'tools/lint.sh': 'sh installed/tool.sh\n',
  // Any of the scripts above might call this.
  'package.json': '{"scripts":{"generate":"echo one"}}\n',
  // Writes beside the files it reads.
  'tools/check.sh': 'cat app.txt > .cache || exit 1\n',
  // Fails until data.txt is put right.
  'tools/test.sh': 'if ! grep -q right data.txt; then echo "data.txt is wrong" >&2; exit 1; fi\n',
};
const named = (name: string): Record<string, unknown> => ({ id: 'T', expected: `${name} passes`, check: { kind: 'command', name } });
const drafted = (goal: string, path: string, criteria: unknown[]): Record<string, unknown> => ({ respond: 'proposal', proposal: proposal({ goal, deliverables: [{ path, description: path }], criteria }) });
const writes = (path: string, content: string): Record<string, unknown> => ({ respond: 'artifacts', edits: [{ path, content }] });
const exists = (path: string): Record<string, unknown> => ({ id: 'A', expected: `${path} is there`, check: { kind: 'tool', tool: 'file_exists', path } });

const ask = async (d: Drill): Promise<TerminalSession> => {
  const t = openTerminal(d.sb, d.project, ['checks', 'find']);
  await t.waitFor('Run them now, and use those that pass? [Y/n] ');
  return t;
};

test.skipIf(!canTalk)('the checks of a project are found, tried at one word of its owner and then hold every order; one that fails can be put right by an order', async () => {
  const d = await setup(
    {
      name: 'scripted',
      version: '1',
      capabilities: ['workspace.write'],
      writes: 'work_copy',
      scenarios: [
        { match: 'does not pass on the project', intake: [drafted('Put the data right', 'data.txt', [named('tools-test')])], execute: [writes('data.txt', 'right\n')] },
        { match: 'generator', intake: [drafted('Change the generator', 'package.json', [exists('package.json')])], execute: [writes('package.json', '{"scripts":{"generate":"true","more":"echo"}}\n')] },
        { match: 'reword', intake: [drafted('Reword the app', 'app.txt', [exists('app.txt')])], execute: [writes('app.txt', 'bad\n'), writes('app.txt', 'good, and reworded\n')] },
      ],
    },
    FILES,
    'project',
    DEVELOPER_TOOLS,
  );
  git(d.project, 'init', '--quiet', '--initial-branch=main');
  git(d.project, 'config', 'user.name', 'Owner');
  git(d.project, 'config', 'user.email', 'owner@example.com');
  await writeFiles(d.project, { 'tools/lint.sh': `echo $$ > "$TMPDIR/pid"; sleep 60\n` });
  commit(d, 'first');
  assert.equal((await runCli(d.sb, d.project, ['init', '--accept-discovered', '--deliver', 'branch', '--json'])).code, 0);

  // Outside a terminal it only lists.
  const listed = await runCli(d.sb, d.project, ['checks', 'find', '--json']);
  assert.equal(listed.code, 0, listed.stderr);
  const found = listed.json<ChecksFound>();
  assert.deepEqual(Object.keys(found).sort(), ['commit', 'digest', 'found', 'leftOut', 'projectId', 'registered', 'schemaVersion']);
  assert.deepEqual(found.found.map((c) => [c.name, c.run, c.from, c.turn]), ['lint', 'check', 'test'].map((name) => [`tools-${name}`, ['sh', `tools/${name}.sh`], ['.github/workflows/ci.yml, job all'], 1]));
  assert.equal(found.commit, git(d.project, 'rev-parse', 'main'));
  assert.match((await runCli(d.sb, d.project, ['checks', 'find'])).stdout, /Nothing was run\. To have them tried, and to use those that pass: vigivela checks find, in a terminal\.\n$/);

  assert.match((await runCli(d.sb, d.project, ['doctor'])).stdout, /Some commands of the project look like its checks\. To have them tried, and to use those that pass: vigivela checks find\./);

  // Killed while a command runs, and then stopped by its owner: nothing runs on, and nothing is saved or left.
  const cut = await ask(d);
  cut.send('\n');
  await cut.waitFor('tools-lint');
  assert.equal(treesOf(d).length, 2);
  await d.service.kill();
  assert.notEqual((await cut.end()).code, 0);
  d.service = await startService(d.sb);
  await noWorkCopies(d);
  assert.equal(treesOf(d).length, 1);
  const pid = /process (\d+) of the checks that were being tried/.exec(d.service.log())?.[1];
  assert.ok(pid !== undefined && !isAlive(Number(pid)), d.service.log());

  const stopped = await ask(d);
  stopped.send('\n');
  await stopped.waitFor('tools-lint');
  stopped.send('\x03');
  await stopped.waitFor('Stopped. Nothing was saved.');
  assert.equal((await stopped.end()).code, EXIT.failure);
  await noWorkCopies(d);
  assert.deepEqual([treesOf(d).length, existsSync(join(d.project, CHECKS))], [1, false]);

  // A checks file that nobody accepted is not accepted along with what is found.
  await writeFiles(d.project, { 'tools/lint.sh': FILES['tools/lint.sh'], [CHECKS]: '{"schemaVersion":1,"checks":[]}' });
  commit(d, 'a lint that ends');
  const refused = await runCli(d.sb, d.project, ['checks', 'find', '--json']);
  assert.deepEqual([refused.code, refused.json<ErrorRecord>().error.code], [EXIT.conflict, 'checks_changed']);
  execFileSync('rm', [join(d.project, CHECKS)]);

  // One word, and what passes is accepted. The one that fails is put right by an order.
  const all = await ask(d);
  all.send('\n');
  assert.match(await all.waitFor('Place an order to put tools-test right? [y/N] '), /tools-lint\s+passed \([\d.]+ s\)\r?\n\s+tools-check\s+passed \([\d.]+ s\); it writes in the project, so it runs in a copy\r?\n\s+tools-test\s+did not pass \([\d.]+ s\)\r?\n\s+It ran and did not pass\.\r?\n\s+\| data\.txt is wrong/);
  all.send('y\n');
  const said = await all.waitFor('which tries tools-test again.');
  assert.match(said, /Accepted: tools-lint, tools-check\. They are run on the result of every order from now on/);
  assert.equal((await all.end()).code, 0);
  assert.deepEqual((await checks(d)).accepted?.checks.map((c) => [c.name, c.appliesTo, c.writes ?? false]), [['tools-lint', ['.'], false], ['tools-check', ['.'], true], ['tools-test', [], false]]);

  // The order that puts it right is held to it, and to the others.
  const finished = async (orderId: string): Promise<OrderStatus> => {
    const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    const done = await until(d, orderId, 'the result', pendingKind('take_in'));
    await decideOk(d, 'take', orderId, done.stateVersion);
    return until(d, orderId, 'closure', inState('closed'));
  };
  const repair = /Order (\S+) is to put tools-test right/.exec(said)?.[1] ?? '';
  assert.equal((await finished(repair)).outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'data.txt'), 'utf8'), 'right\n');
  assert.match((await runCli(d.sb, d.project, ['report', repair])).stdout, /^ {2}checks: {9}tools-test passed here, and is not run on other orders yet\. .*vigivela checks find$/m);
  const again = await ask(d);
  again.send('\n');
  await again.waitFor('Accepted: tools-test. It is run on the result of every order');
  assert.equal((await again.end()).code, 0);
  assert.deepEqual((await checks(d)).accepted?.checks.map((c) => c.appliesTo), [['.'], ['.'], ['.']]);

  // Any order carries them now: the first result breaks one, twice in a row, and goes back to its worker.
  const orderId = await submit(d, 'Please reword the app');
  assert.equal((await finished(orderId)).outcome, 'succeeded');
  assert.deepEqual(queryDb(d.sb, "SELECT criterion_id, json_extract(result, '$.exitCode') AS exit_code FROM check_runs WHERE order_id = ? AND check_name = 'tools-lint' ORDER BY rowid", orderId), [{ criterion_id: 'check:tools-lint', exit_code: 1 }, { criterion_id: 'check:tools-lint', exit_code: 1 }, { criterion_id: 'check:tools-lint', exit_code: 0 }]);
  // One that changes what a check may run passes them all, and still waits for its owner: nobody else looked at that.
  const quiet = await submit(d, 'Please change the generator');
  const proposed = await until(d, quiet, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', quiet, proposed.stateVersion);
  const asked = await until(d, quiet, 'the question about the checks', pendingKind('judge_criteria'));
  assert.deepEqual(asked.latestReview?.criteria.map((c) => [c.criterionId, c.result]), [['A', 'pass'], ['check:tools-check', 'pass'], ['check:tools-lint', 'pass'], ['check:tools-test', 'pass'], ['check:SCRIPTS', 'pending']]);
  assert.deepEqual(asked.latestReview?.changedScripts, [{ path: 'package.json', name: 'generate', before: 'echo one', after: 'true' }]);
  assert.match((await runCli(d.sb, d.project, ['status', quiet])).stdout, /This order changed what the project's own checks run[\s\S]*package\.json, script generate: was "echo one", is now "true"/);
  await decideOk(d, 'approve', quiet, asked.stateVersion);
  await decideOk(d, 'take', quiet, (await until(d, quiet, 'the result', pendingKind('take_in'))).stateVersion);
  await until(d, quiet, 'closure', inState('closed'));
  assert.match((await runCli(d.sb, d.project, ['report', quiet])).stdout, /^ {2}checks changed: package\.json, script generate: was "echo one", is now "true"$/m);
  await waitFor('the directory of the order to go', async () => (treesOf(d).length === 1 ? true : undefined));
});

test.skipIf(!canTalk)("a tool in the owner's home that the project's tests need is offered once, shown at one word, and the tests pass", async () => {
  const sb = await makeSandbox();
  // Nothing is named for the wall, as on a machine that was just set up; bubblewrap needs nothing shown to work.
  delete sb.env.VIGIVELA_WALL_READ;
  sb.env.VIGIVELA_WALL = MAC ? 'srt' : 'bwrap';
  const [bin, project] = [join(sb.env.HOME ?? '', '.any-sdk/v1/bin'), join(sb.base, 'project')];
  sb.env.PATH = `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`;
  mkdirSync(join(bin, '../lib'), { recursive: true });
  mkdirSync(bin);
  writeFileSync(join(bin, 'any-test'), '#!/bin/sh\ngrep -q good app.txt && cat "$(dirname "$0")/../lib/words"\n', { mode: 0o755 });
  writeFileSync(join(bin, '../lib/words'), '3 passed\n');
  mkdirSync(project);
  await writeFiles(project, { 'app.txt': 'good\n', 'tools/test.sh': 'any-test\n', '.github/workflows/ci.yml': 'on: [push]\njobs:\n  all:\n    runs-on: ubuntu-latest\n    steps:\n      - run: sh tools/test.sh\n' });
  const d: Drill = { sb, project, service: await startService(sb) };
  git(project, 'init', '--quiet', '--initial-branch=main');
  git(project, 'config', 'user.name', 'Owner');
  git(project, 'config', 'user.email', 'owner@example.com');
  commit(d, 'first');
  assert.equal((await runCli(sb, project, ['init', '--accept-discovered', '--deliver', 'branch', '--json'])).code, 0);
  const sdk = realpathSync(join(bin, '..'));

  // Not shown: the owner is told of it then, and the check does not pass.
  const no = await ask(d);
  no.send('\n');
  assert.ok((await no.waitFor('Show them? [Y/n] ')).includes(`  ${sdk}`));
  no.send('n\n');
  await no.waitFor('"any-test" is installed in');
  await no.end();

  const yes = await ask(d);
  yes.send('\n');
  await yes.waitFor('Show them? [Y/n] ');
  yes.send('\n');
  await yes.waitFor('Accepted: tools-test. It is run on the result of every order');
  assert.equal((await yes.end()).code, 0);
  const machine = (await runCli(sb, project, ['setup', '--wall-dir', sdk, '--json'])).json<SetupOutcome>();
  assert.deepEqual(machine.wallDirectories?.directories, [sdk]);
});
