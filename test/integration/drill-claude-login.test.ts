// Drill "Claude Code uses a login of Vigivela's own" (login renewal, task 3; design D11).
// Whichever directory the service's own environment names, the program is asked in Vigivela's login
// directory, the enclosing directory is made private, and a place that fails its checks is no login.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { choose, config, doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION, type ClaudeDrill } from '../helpers/claude.ts';
import { cleanup, startService } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, script, setup, submit, until, writeFiles } from '../helpers/orders.ts';
import { ENGINES, engineMissing, wallEnv } from '../helpers/wall.ts';

afterEach(cleanup);

const LOGIN = '{"fake":true,"marker":"made-up","freshUntil":null,"ended":false}\n';
const CHECKS = '.vigivela/checks.json';
const TOKENS = { lifetimeMs: 3_600_000 };

async function withLogin(dir: string): Promise<void> {
  await mkdir(dir, { recursive: true });
  await chmod(dirname(dir), 0o700);
  await writeFile(join(dir, '.credentials.json'), LOGIN);
}

test('the program is asked in Vigivela\'s own login directory, not in the one the service\'s environment names', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [] }, {}, { choose: false });
  const own = join(d.sb.base, 'owner-login');
  const ours = join(d.sb.base, 'vigivela-claude', 'login');
  await withLogin(own);
  await d.service.stop();
  d.sb.env.CLAUDE_CONFIG_DIR = own;
  d.service = await startService(d.sb);
  const before = snapshot(own);

  // The enclosing directory was made, private, and `login` itself was not.
  assert.equal(statSync(join(d.sb.base, 'vigivela-claude')).mode & 0o777, 0o700);
  assert.equal(existsSync(ours), false);
  const without = await choose(d, 'claude-code', ['--billing', 'subscription:max']);
  assert.notEqual(without.code, 0, 'the owner\'s own login is not used');
  assert.match(without.stdout + without.stderr, /run .{1,2}vigivela setup.{1,2} to sign in\./);
  assert.ok(d.fake.configDirs().length > 0, 'the program was asked');
  assert.deepEqual([...new Set(d.fake.configDirs())], [ours], 'every start of the program named Vigivela\'s directory, never the service\'s own');

  await withLogin(ours);
  const withIt = await choose(d, 'claude-code', ['--billing', 'subscription:max']);
  assert.equal(withIt.code, 0, withIt.stdout + withIt.stderr);
  assert.equal((await config(d)).connections[0]?.billingSource, 'subscription:max');
  assert.deepEqual([...new Set(d.fake.configDirs())], [ours]);
  assert.deepEqual(snapshot(own), before, 'the service\'s own login directory was not touched');
});

// What a directory holds: each entry with its content and modification time, and whether a lock lies beside it.
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = { lock: String(existsSync(`${dir}.lock`)) };
  for (const name of readdirSync(dir).sort()) out[name] = `${readFileSync(join(dir, name), 'utf8')}@${statSync(join(dir, name)).mtimeMs}`;
  return out;
}

test('a directory named by VIGIVELA_CLAUDE_LOGIN_DIR is used, and the agent behind a wall finds its login file there and nothing else of the enclosing directory', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [] }, {}, { choose: false, wall: 'srt' });
  const enclosing = join(d.sb.env.HOME ?? '', 'agent');
  const own = join(enclosing, 'login');
  await withLogin(own);
  await writeFile(join(own, 'history.jsonl'), 'what the user asked before\n');
  await writeFile(join(own, 'marker.txt'), 'MARKER-IN-LOGIN\n');
  await writeFile(`${own}.lock`, 'MARKER-AT-LOCK\n');
  const look = {
    match: 'greeting',
    intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'greeting.txt', description: 'The greeting.' }, { path: 'seen.json', description: 'What the agent could see.' }, { path: 'peeked.json', description: 'What it found.' }] }) }],
    execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }], look: 'seen.json', reach: [], peek: [enclosing, join(own, '.credentials.json'), join(own, 'marker.txt'), `${own}.lock`], peekInto: 'peeked.json' }],
  };
  await d.fake.set({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [look] });
  await d.service.stop();
  d.sb.env.VIGIVELA_CLAUDE_LOGIN_DIR = own;
  d.sb.env.CLAUDE_CONFIG_DIR = join(d.sb.base, 'elsewhere');
  d.service = await startService(d.sb);
  assert.equal(statSync(enclosing).mode & 0o777, 0o700);
  const chosen = await choose(d, 'claude-code', ['--billing', 'subscription:max']);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);

  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const saw = JSON.parse(readFileSync(join(d.project, 'seen.json'), 'utf8')) as { own: string[]; loginReadable: boolean; loginWritable: boolean; variables: string[] };
  assert.deepEqual(saw.own, ['.credentials.json'], 'only the login file of the directory is shown');
  assert.deepEqual([saw.loginReadable, saw.loginWritable], [true, false]);
  assert.ok(saw.variables.includes('CLAUDE_CONFIG_DIR'));
  const peeked = JSON.parse(readFileSync(join(d.project, 'peeked.json'), 'utf8')) as Record<string, string[] | string>;
  const text = JSON.stringify(peeked);
  assert.ok(!text.includes('MARKER-IN-LOGIN') && !text.includes('MARKER-AT-LOCK'), 'no marker could be read');
  assert.equal(peeked[join(own, '.credentials.json')], LOGIN, 'the login file is shown');
  assert.match(String(peeked[join(own, 'marker.txt')]), /^\(E/, 'the file beside the login file is not shown');
  assert.match(String(peeked[`${own}.lock`]), /^\(E/, 'the lock is not shown');
  assert.ok(!JSON.stringify(peeked[enclosing]).includes('lock'), 'the enclosing directory shows no lock');
  assert.deepEqual(readdirSync(own).sort(), ['.credentials.json', 'history.jsonl', 'marker.txt']);
});

// A check command, run behind the wall with a directory of the machine that holds the enclosing directory.
for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`a check command behind the wall (${engine}) cannot read the login, though VIGIVELA_WALL_READ names the directory around its enclosing directory`, async () => {
    const check = { name: 'peek', expected: 'The check runs.', run: ['sh', 'tools/peek.sh'], dependsOn: ['tools'] };
    const d = await setup(
      script([
        {
          match: 'count report',
          intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [{ id: 'A', expected: 'report.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'report.txt' } }, { id: 'T', expected: 'the check peek passes', check: { kind: 'command', name: 'peek' } }] }) }],
          execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }],
        },
      ]),
      { [CHECKS]: checksFile([check]) },
      'project',
      wallEnv(engine),
    );
    const enclosing = join(d.sb.base, 'vigivela-claude');
    const login = join(enclosing, 'login');
    // The directory of the machine is the one around the enclosing directory: the sandbox's base.
    await d.service.stop();
    Object.assign(d.sb.env, wallEnv(engine, [dirname(enclosing)]));
    d.service = await startService(d.sb);
    await mkdir(login, { recursive: true });
    await writeFile(join(login, '.credentials.json'), 'SECRET-OF-THE-LOGIN\n');
    await writeFiles(d.project, { 'tools/peek.sh': `echo "login: [$(cat ${login}/.credentials.json 2>&1)]"\necho "listing: [$(ls -A ${enclosing} 2>&1 | tr '\\n' ' ')]"\ngrep -q "total: 3" report.txt\n` });
    await acceptChecks(d);
    const orderId = await submit(d, 'Write the count report');
    const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, proposed.stateVersion);
    const settled = await until(d, orderId, 'the review', (s) => s.state === 'closed' || s.state === 'blocked');
    const t = settled.latestReview?.criteria.find((c) => c.criterionId === 'T');
    const output = t?.evidence?.runs?.[0]?.outputTail ?? '';
    assert.equal(t?.result, 'pass', output);
    assert.ok(!output.includes('SECRET-OF-THE-LOGIN'), 'the login could not be read');
    assert.match(output, /^login: \[cat: .*(No such file or directory|Permission denied|Operation not permitted)\]$/m);
    assert.ok(!/\.credentials|login\b.*\.lock/.test((/^listing: .*$/m.exec(output) ?? [''])[0]), 'the enclosing directory shows nothing of the login');
  });
}

test('a place that fails its checks is no login: the service starts, the check says login, and the message names no directory', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: [] }, {}, { choose: false });
  const enclosing = join(d.sb.base, 'crowded');
  await mkdir(join(enclosing, 'stranger'), { recursive: true });
  await withLogin(join(enclosing, 'login'));
  await d.service.stop();
  d.sb.env.VIGIVELA_CLAUDE_LOGIN_DIR = join(enclosing, 'login');
  d.service = await startService(d.sb);
  const chosen = await choose(d, 'claude-code', ['--billing', 'subscription:max']);
  assert.notEqual(chosen.code, 0);
  const said = chosen.stdout + chosen.stderr;
  assert.match(said, /vigivela setup/);
  assert.ok(!said.includes(enclosing), 'no directory is named');
});
