// Drill "A check outside the wall". An end-to-end test needs what the wall keeps away: a database, a browser, the network.
// The owner may accept a command as one that runs outside. The service then runs it at the review by itself, once every
// other check has passed, from the owner's login shell, in a copy of the order's files; no agent can start it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ChecksFound, ChecksView, ErrorRecord } from '../../src/core/contracts.ts';
import { canTalk, cleanup, isAlive, openTerminal, queryDb, runCli, type TerminalSession } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, submit, until, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const CHECKS = '.vigivela/checks.json';
const E2E = { name: 'e2e', expected: 'A person can add a note.', run: ['sh', 'tools/e2e.sh'], appliesTo: ['src'], outside: true };
const UNIT = { name: 'unit', expected: 'The unit tests pass.', run: ['sh', 'tools/unit.sh'], appliesTo: ['src'] };
// The witnesses lie in the owner's home, where nothing behind the wall can write.
const E2E_SH = [
  'echo "$FROM_PROFILE CI=$CI" >> "$HOME/e2e-ran"',
  'echo made > made-by-the-test',
  `VIGIVELA_NOTHING=1 "$BUN" -e 'const c = require("node:child_process").spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { detached: true, stdio: "ignore" }); require("node:fs").writeFileSync(process.env.HOME + "/server-pid", String(c.pid)); c.unref()'`,
  'echo "signed in with $API_TOKEN"',
  'if grep -q works src/a.txt; then echo "1 passed (0.1s)"; else echo "expected a note, found none"; exit 1; fi',
  '',
].join('\n');
const FILES = { [CHECKS]: checksFile([UNIT, E2E]), 'tools/unit.sh': 'echo unit >> "$HOME/unit-ran" 2>/dev/null\n! grep -q broken src/a.txt\n', 'tools/e2e.sh': E2E_SH, 'src/a.txt': 'old\n' };
const SECRET = 'q7Rt2Lw9Zx4Kp8Vn';

const deliver = (...contents: string[]): Record<string, unknown> => ({
  match: 'notes',
  intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'src/a.txt', description: 'The notes.' }], criteria: [], budget: { maxTokens: null, maxAttempts: 4 } }) }],
  execute: contents.map((content) => ({ respond: 'artifacts', files: [{ path: 'src/a.txt', content }] })),
});

const home = (d: Drill): string => d.sb.env.HOME as string;
const ran = (d: Drill): string[] => (existsSync(join(home(d), 'e2e-ran')) ? readFileSync(join(home(d), 'e2e-ran'), 'utf8').trim().split('\n') : []);

async function begin(scenario: Record<string, unknown>): Promise<Drill> {
  const d = await setup(script([scenario]), FILES, 'project', { SHELL: '/bin/sh' });
  await writeFile(join(home(d), '.profile'), `export FROM_PROFILE=from-the-login-shell API_TOKEN=${SECRET} BUN='${process.execPath}'\n`);
  await acceptChecks(d);
  return d;
}

test('it runs outside once the other checks have passed; what fails goes back to the worker without the secrets, and what passes is delivered', async () => {
  const d = await begin(deliver('broken\n', 'half\n', 'works\n'));
  const shown = await runCli(d.sb, d.project, ['checks']);
  assert.match(shown.stdout, /e2e: A person can add a note\.\n +runs: +sh tools\/e2e\.sh\n +outside: +the wall, with your own rights/);

  const id = await submit(d, 'The notes');
  const proposed = await until(d, id, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(proposed.workOrder?.criteria.map((c) => [c.id, c.check.kind === 'command' ? c.check.outside === true : null]), [['check:e2e', true], ['check:unit', false]]);
  assert.match((await runCli(d.sb, d.project, ['status', id])).stdout, /check:e2e: .*\[runs sh tools\/e2e\.sh outside the wall; check e2e, standing\]/);
  await decideOk(d, 'approve', id, proposed.stateVersion);
  assert.equal((await until(d, id, 'closure', inState('closed'))).outcome, 'succeeded');

  const reviews = queryDb<{ criterion_id: string; result: string; evidence: string | null }>(d.sb, 'SELECT criterion_id, result, evidence FROM criterion_results ORDER BY rowid');
  assert.deepEqual(reviews.map((r) => [r.criterion_id, r.result]), [
    ['check:e2e', 'pending'], ['check:unit', 'fail'],
    ['check:e2e', 'fail'], ['check:unit', 'pass'],
    ['check:e2e', 'pass'], ['check:unit', 'pass'],
  ]);
  // Not at the first review; twice where it failed, as any check; once where it passed. Each time from the login shell.
  assert.deepEqual(ran(d), Array(3).fill('from-the-login-shell CI=1'));

  // What the worker was told.
  const [first, second] = queryDb<{ reason: string }>(d.sb, "SELECT reason FROM order_events WHERE order_id = ? AND kind = 'correction' ORDER BY rowid", id).map((e) => e.reason);
  assert.match(first ?? '', /check:unit/);
  assert.doesNotMatch(first ?? '', /check:e2e/);
  assert.match(second ?? '', /check:e2e .*signed in with \[the value of API_TOKEN in your login shell\]\nexpected a note, found none/s);
  const kept = JSON.stringify([reviews, queryDb(d.sb, 'SELECT * FROM check_runs'), queryDb(d.sb, 'SELECT * FROM order_events')]);
  assert.equal(kept.includes(SECRET), false);

  // It ran in a copy, and what it started and left in a group of its own has ended with it.
  assert.equal(existsSync(join(d.project, 'made-by-the-test')), false);
  assert.equal(isAlive(Number(readFileSync(join(home(d), 'server-pid'), 'utf8'))), false);
  assert.equal(existsSync(join(home(d), 'unit-ran')), false, 'the other check stayed behind the wall');
  const final = (await report(d, id)).report?.finalReview?.criteria.find((c) => c.criterionId === 'check:e2e');
  assert.equal(final?.evidence?.args.outside, 'yes');
});

test('the yes is the owner\'s: taken back after the approval, it is not run and the order waits for a person', async () => {
  const d = await begin(deliver('works\n'));
  const id = await submit(d, 'The notes');
  const proposed = await until(d, id, 'the approval decision', pendingKind('approve_revision'));
  await writeFile(join(d.project, CHECKS), checksFile([UNIT, { ...E2E, outside: false }]));
  await acceptChecks(d);
  // The draft shows a check that is another one now.
  const refused = await runCli(d.sb, d.project, ['approve', id, '--at', String(proposed.stateVersion), '--json']);
  assert.notEqual(refused.code, 0);
  assert.match(refused.stdout + refused.stderr, /e2e/);
  assert.deepEqual(ran(d), []);
});

test.skipIf(!canTalk)('what is found and does not pass behind the wall is asked about once, with no as the proposed answer, and tried outside only after a yes', async () => {
  // It needs a database that only a terminal of the owner's knows of.
  const files = {
    '.gitignore': '.vigivela/\n',
    '.github/workflows/ci.yml': ['on: [push]', 'jobs:', '  all:', '    runs-on: ubuntu-latest', '    steps:', '      - run: sh tools/check.sh', '      - run: sh tools/e2e.sh', ''].join('\n'),
    'tools/check.sh': 'true\n',
    'tools/e2e.sh': 'if [ -z "$DATABASE" ]; then echo "no database"; exit 1; fi\necho "$DATABASE CI=$CI" >> "$HOME/e2e-ran"\necho "2 passed (0.1s)"\n',
    'playwright.config.ts': 'export default {};\n',
  };
  const d = await setup(script([]), files, 'project', { SHELL: '/bin/sh' });
  await writeFile(join(home(d), '.profile'), 'export DATABASE=there\n');
  const ask = async (answer: string): Promise<TerminalSession> => {
    const t = openTerminal(d.sb, d.project, ['checks', 'find']);
    await t.waitFor('Run them now, and use those that pass? [Y/n] ');
    t.send('\n');
    const said = await t.waitFor('Let it run outside the wall, and try it now? [y/N] ');
    assert.match(said, /tools-e2e\s+did not pass \([\d.]+ s\)[\s\S]*no database[\s\S]*with nobody asked again:\r?\n +sh tools\/e2e\.sh\r?\n[\s\S]*written by an AI and read by nobody/);
    t.send(answer);
    return t;
  };
  // The word belongs to an end-to-end test and to nothing else.
  const found = (await runCli(d.sb, d.project, ['checks', 'find', '--json'])).json<ChecksFound>();
  assert.deepEqual(found.found.map((c) => [c.name, c.kind, c.settings]), [['tools-check', 'all', undefined], ['tools-e2e', 'e2e', ['playwright.config.ts']]]);
  const refused = await serviceRpc<ErrorRecord>(d.sb, 'checks.try', { cwd: d.project, digest: found.digest, outside: ['tools-check'] });
  assert.match(refused.body.error.message, /only end-to-end tests that were found can be tried outside the wall, and tools-check is none/);

  const no = await ask('\n');
  await no.waitFor('Left out: tools-e2e. No result is held to it.');
  await no.waitFor('Accepted: tools-check.');
  assert.equal((await no.end()).code, 0);
  assert.deepEqual(ran(d), []);

  const yes = await ask('y\n');
  assert.match(await yes.waitFor('Accepted: tools-e2e.'), /tools-e2e\s+passed outside the wall/);
  assert.equal((await yes.end()).code, 0);
  assert.deepEqual(ran(d), ['there CI=1']);
  const accepted = (await runCli(d.sb, d.project, ['checks', '--json'])).json<ChecksView>().accepted?.checks ?? [];
  assert.deepEqual(accepted.map((c) => [c.name, c.outside ?? false, c.dependsOn]), [['tools-check', false, []], ['tools-e2e', true, ['playwright.config.ts']]]);
});
