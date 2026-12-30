// Drills "Setting up a machine": `vigivela setup` and the question `vigivela init` asks after it (tasks/2026-12-14-
// machine-setup/design.md, acceptance criteria 1 to 7 and 10). The programs and the model service are stand-ins
// (test/helpers/claude.ts, fake-claude.ts, model.ts); every key is made up; nothing here uses the network, a login or a
// real model. A person is played through a pseudo-terminal that waits for each question before it answers
// (`openTerminal`), so a key typed at the prompt is typed when the prompt is shown, as a person types it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer, connect as connectSocket } from 'node:net';
import { spawnSync } from 'node:child_process';
import type { DoctorView, ErrorRecord, InitPreview, MachineSettingsView, OrderList, SetupOutcome } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { BILLING, choose, config, doneAnswer, proposalAnswer, SUBSCRIPTION, standInPaths, useFakeClaude, type FakeClaude, type FakeScript } from '../helpers/claude.ts';
import { canTalk, cleanup, makeProject, makeSandbox, queryDb, runCli, startService, type Sandbox, type ServiceHandle } from '../helpers/harness.ts';
import { setupModel } from '../helpers/model.ts';
import { decideOk, inState, pendingKind, serviceRpc, status, submit, until } from '../helpers/orders.ts';
import { bridgePrefix, MAC, wallEnv } from '../helpers/wall.ts';
import { findProgram } from '../../src/engine/wall.ts';
import { openTerminal, type TerminalSession } from '../helpers/harness.ts';

afterEach(cleanup);

// --- What the drills have in common -------------------------------------------------------------------

const TRYOUT: NonNullable<FakeScript['scenarios']> = [{ match: 'single word', tryout: [{ text: 'ready' }] }];
const GREETING = { match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }] };
const KEY = 'made-up-key-4d2c9e7a1b3f-not-real';

interface Machine {
  sb: Sandbox;
  service: ServiceHandle;
  fake: FakeClaude;
}

// A machine with a service that finds the stand-in program: no project yet.
async function machine(script: FakeScript, options: { wall?: 'off' | 'srt'; env?: Record<string, string> } = {}): Promise<Machine> {
  const sb = await makeSandbox();
  if (options.wall === 'srt') Object.assign(sb.env, wallEnv('srt', standInPaths(sb)));
  else sb.env.VIGIVELA_WALL = 'off';
  Object.assign(sb.env, options.env ?? {});
  const fake = await useFakeClaude(sb, script);
  const service = await startService(sb);
  return { sb, service, fake };
}

// The review of the sources of a project that has none: nothing to leave out, nothing to add, confirmed.
async function review(t: TerminalSession): Promise<void> {
  await t.waitFor('Path of a source to add (Enter to finish): ');
  t.send('\n');
  await t.waitFor(/Use these sources for the project [^?]*\? \[Y\/n\] /);
  t.send('\n');
}

const show = async (sb: Sandbox): Promise<MachineSettingsView> => (await serviceRpc<MachineSettingsView>(sb, 'machine.show', {})).body;
const settingsRows = (sb: Sandbox): number => queryDb<{ n: number }>(sb, 'SELECT count(*) AS n FROM machine_settings')[0]?.n ?? -1;
const questions = (text: string): number => (text.match(/\[Y\/n\]|\[y\/N\]|Choose \(no default\)/g) ?? []).length;

// A project of the machine, registered and with no choice of its own.
async function newProject(sb: Sandbox, name: string): Promise<string> {
  const project = await makeProject(sb, name);
  const init = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(init.code, 0, init.stdout + init.stderr);
  return project;
}

// --- 1. A working wall and a signed-in Claude Code: two questions in setup, one confirmation in init ----------

test.skipIf(!canTalk)('(1) a working wall and a signed-in Claude Code: setup asks two questions, init in a new project one confirmation, and the next order is worked with no further configuration', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: [...TRYOUT, GREETING] }, { wall: 'srt' });

  const setup = openTerminal(m.sb, m.sb.base, ['setup']);
  await setup.waitFor('1 of 3  Sandbox');
  await setup.waitFor('in force (sandbox runtime)');
  await setup.waitFor('2 of 3  Which AI does the work?');
  const list = await setup.waitFor('Choose (no default): ');
  // Found, and still not chosen: the list names who pays and whether it works behind the wall here.
  assert.match(list, /1 {2}Claude Code {3}signed in, paid for by your subscription \(max\); works behind the wall here/);
  assert.equal(settingsRows(m.sb), 0, 'nothing is chosen before the owner answers');
  setup.send('1\n');
  // The second choice: who pays. A subscription is signed in for Vigivela, with the stand-in's own sign-in.
  await setup.waitFor('3 of 3  Try it');
  const ask = await setup.waitFor('Send it? [Y/n] ');
  assert.match(ask, /One short message to Claude Code, behind the wall\. It uses a little of your subscription\./);
  assert.equal(settingsRows(m.sb), 0, 'nothing is saved before the try-out is agreed to');
  setup.send('\n');
  const done = await setup.end();
  assert.equal(done.code, EXIT.ok, done.stdout);
  assert.match(done.stdout, /This machine is ready\./);
  assert.match(done.stdout, /^ {2}sandbox {5}in force \(sandbox runtime\)\r?$/m);
  assert.match(done.stdout, /^ {2}AI {10}Claude Code\r?$/m);
  assert.match(done.stdout, /^ {2}paid by {5}your subscription \(max\)\r?$/m);
  assert.match(done.stdout, /^ {2}each order {2}as many attempts as the project's rules give it, 30 minutes a call, no token limit \(vigivela config changes them\)\r?$/m);
  assert.match(done.stdout, /Next, in a project: vigivela init/);
  assert.equal(questions(done.stdout), 2, 'two questions');
  const view = await show(m.sb);
  assert.equal(view.defaultExecutor?.executor, 'claude-code');
  assert.equal(view.defaultExecutor?.billingSource, BILLING);
  assert.notEqual(view.defaultExecutor?.tried, null, 'ready is said after an answer');

  // A new project: one confirmation besides the review of the sources.
  const project = await makeProject(m.sb, 'project');
  // Its CI runs a script, which init finds, asks about and makes a check of.
  mkdirSync(join(project, '.github', 'workflows'), { recursive: true });
  writeFileSync(join(project, '.github', 'workflows', 'ci.yml'), 'on: push\njobs:\n  all:\n    steps:\n      - run: sh test.sh\n');
  writeFileSync(join(project, 'test.sh'), 'test -e test.sh\n');
  const init = openTerminal(m.sb, project, ['init']);
  await review(init);
  const use = await init.waitFor('Use it? [Y/n] ');
  assert.match(use, /Who works this project's orders\?\r?\n {2}Claude Code, paid for by your subscription \(max\): this machine's default/);
  init.send('\n');
  assert.match(await init.waitFor('Run them now, and use those that pass? [Y/n] '), /look like its checks\. They were found by reading its files; nothing was run\.\r?\n {2}test {2}sh test\.sh\r?\n +from \.github\/workflows\/ci\.yml, job all\r?\n/);
  init.send('\n');
  const inited = await init.end();
  assert.equal(inited.code, EXIT.ok, inited.stdout);
  assert.equal(questions(inited.stdout), 3, 'the review confirms; one question is the executor, and one the checks');
  assert.match(inited.stdout, /Accepted: test\. It is run on the result of every order from now on/);
  assert.match(inited.stdout, /Until you set these, orders ask you:\r?\n {2}what it may decide alone {2}vigivela policy/);
  assert.match(inited.stdout, /in Claude Code or Codex CLI: vigivela skill\r?\n$/);
  const d = { sb: m.sb, project };
  assert.equal((await config(d)).executor?.billingSource, BILLING);
  // The machine's default names no number of attempts, and is handed on as one that names none.
  const chosen = (await config(d)).executor;
  assert.deepEqual([chosen?.budget.maxAttempts, chosen?.attemptsNamed], [3, false]);

  // The next order is worked at once.
  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(readFileSync(join(project, 'greeting.txt'), 'utf8'), 'hello\n');
});

// --- 2. No wall: the remedy, "not ready", nothing run as another user ---------------------------------------

// The tools a wall needs are all on the PATH but socat.
async function withoutSocat(): Promise<Machine> {
  const sb = await makeSandbox();
  delete sb.env.VIGIVELA_WALL_READ;
  const bin = join(sb.base, 'bin');
  mkdirSync(bin);
  for (const tool of ['sh', 'ps', 'bwrap', 'rg']) symlinkSync(findProgram(tool, process.env.PATH) ?? `/usr/bin/${tool}`, join(bin, tool));
  // This system's package manager and sudo, as stand-ins that note any run: the remedy names them, and nothing runs them.
  for (const tool of ['apt-get', 'sudo']) writeFileSync(join(bin, tool), `#!/bin/sh\necho "${tool} $*" >> '${join(sb.base, 'ran-as-installer')}'\n`, { mode: 0o755 });
  sb.env.PATH = bin;
  const fake = await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: TRYOUT });
  const service = await startService(sb);
  return { sb, service, fake };
}

test.skipIf(!canTalk || MAC)('(2) with socat missing, setup shows the remedy, looks again on Enter, and when the owner goes on without a wall ends "not ready" with a non-zero exit; it runs nothing as another user and installs nothing', async () => {
  const m = await withoutSocat();
  assert.equal((await show(m.sb)).wall.containment.mode, 'unavailable');

  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const first = await t.waitFor('(type s to go on without a wall): ');
  assert.match(first, /problem {2}No wall can be set up \(socat is not installed\)\./);
  assert.match(first, /Install socat \(on this system: sudo apt-get install socat\)/, 'the command that installs it here');
  assert.doesNotMatch(first, /VIGIVELA_WALL=off/, 'it never offers to turn the wall off');
  // Enter: the service looks again; socat is still missing, and the owner is told so.
  t.send('\n');
  const again = await t.waitFor('(type s to go on without a wall): ');
  assert.match(again, /No wall can be set up \(socat is not installed\)/);
  t.send('s\n');
  const gone = await t.waitFor('Choose (no default): ');
  assert.match(gone, /Without a wall, a coding agent, a check and a comparison will not run, and this machine will not be ready\./);
  t.send('1\n');
  await t.waitFor('3 of 3  Try it');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure, done.stdout);
  assert.equal(m.fake.logins().length, 1, 'Vigivela\'s login is used with no wall too, so the sign-in is started');
  assert.match(done.stdout, /This machine is not ready\./);
  assert.match(done.stdout, /Without a wall, a coding agent, a check and a comparison will not run\./);
  // Nothing was run by it: the command is named for the owner, and neither the package manager nor sudo ran.
  assert.equal(existsSync(join(m.sb.base, 'ran-as-installer')), false, 'no install, no command as another user');
  assert.equal(existsSync(join(m.sb.base, 'bin', 'socat')), false);
  assert.equal(m.fake.prints().length, 0, 'the agent was not started: there is no wall to start it behind');
  const view = await show(m.sb);
  assert.equal(view.wall.containment.mode, 'unavailable');
  assert.equal(view.defaultExecutor?.tried, null, 'saved as set, not tried');
});

const needsPrefix = MAC || bridgePrefix().length === 0;
test.skipIf(!canTalk || needsPrefix)('(2, 6) a tool the wall does not show: setup offers that one directory, saves it as a machine wall directory with a yes, looks again, and a run broken off afterwards shows it', async () => {
  const sb = await makeSandbox();
  delete sb.env.VIGIVELA_WALL_READ;
  const bin = join(sb.base, 'bin');
  mkdirSync(bin);
  for (const tool of ['sh', 'ps', 'bwrap', 'rg', 'socat']) symlinkSync(findProgram(tool, process.env.PATH) ?? `/usr/bin/${tool}`, join(bin, tool));
  sb.env.PATH = bin;
  await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: TRYOUT });
  await startService(sb);
  assert.equal((await show(sb)).wall.containment.detail, 'socat is installed outside what the wall shows');

  const t = openTerminal(sb, sb.base, ['setup']);
  const offer = await t.waitFor('Let the wall show that directory? [Y/n] ');
  assert.match(offer, new RegExp(`socat lies under ${bridgePrefix()[0]?.replaceAll('/', '\\/')}\\.`));
  t.send('y\n');
  // The PATH of this owner names one more directory of their own, which is asked about once.
  const saved = await t.waitFor('Show them? [Y/n] ');
  t.send('\n');
  const ok = saved + (await t.waitFor('2 of 3  Which AI does the work?'));
  assert.match(ok, /saved {3}the wall shows /);
  assert.match(ok, /ok {4}in force \(sandbox runtime\)/);
  // Broken off after step 1 (Ctrl+D at the question of step 2).
  await t.waitFor('Choose (no default): ');
  t.send('\x04');
  const broken = await t.end();
  assert.equal(broken.code, EXIT.failure, broken.stdout);
  assert.match(broken.stdout, /Stopped\. What was saved stays; run "vigivela setup" again to go on\./);
  const view = await show(sb);
  assert.deepEqual(view.wallDirectories?.directories, [...bridgePrefix(), realpathSync(bin)]);
  assert.equal(view.wall.containment.mode, 'srt');
  assert.equal(view.defaultExecutor, null);

  // The next run shows what was saved, and goes on from the next step.
  const next = openTerminal(sb, sb.base, ['setup']);
  const shown = await next.waitFor('Choose (no default): ');
  assert.match(shown, /ok {4}in force \(sandbox runtime\)\r?\n {8}also shown to it: /);
  assert.doesNotMatch(shown, /Let the wall show|Show them/);
  next.send('\x04');
  await next.end();
});

// --- 3. No executor is chosen without the owner's answer ---------------------------------------------------

test.skipIf(!canTalk)('(3) one AI found, signed in: it is listed with its payer and nothing is chosen until the owner answers; Ctrl+D leaves the machine as it was', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: TRYOUT }, { wall: 'srt' });
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /signed in, paid for by your subscription \(max\)/);
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(settingsRows(m.sb), 0);
  assert.equal((await show(m.sb)).defaultExecutor, null);
  assert.equal(m.fake.prints().length, 0, 'no message was sent');
  // Not an answer either: a number that is no choice is asked again, and only a choice goes on.
  const again = openTerminal(m.sb, m.sb.base, ['setup']);
  await again.waitFor('Choose (no default): ');
  again.send('7\n');
  await again.waitFor('Type 1, 2 or 3: ');
  again.send('\x04');
  await again.end();
  assert.equal(settingsRows(m.sb), 0);
});

test.skipIf(!canTalk)('(3) a key in the environment is named as found and is not chosen for being there', async () => {
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false, env: { ANTHROPIC_API_KEY: KEY } });
  const t = openTerminal(d.sb, d.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /A key is in this shell's environment \(ANTHROPIC_API_KEY\)\. It is used only if you name it: env:ANTHROPIC_API_KEY/);
  assert.match(list, /1 {2}Claude Code {3}not installed/);
  assert.equal(list.includes(KEY), false, 'the key is named, not shown');
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(done.stdout.includes(KEY), false);
  assert.equal(settingsRows(d.sb), 0);
  assert.equal(d.model.requests.length, 0, 'nothing was sent to the model');
  assert.equal((await show(d.sb)).defaultExecutor, null);
});

// --- 4, 10. The machine's default changes: every project keeps what it has ---------------------------------

test.skipIf(!canTalk)('(4, 10) after the default changes every project keeps its executor and payer, setup names them, init asks once, Enter keeps, yes records the default and nothing else of the project changes', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: TRYOUT }, { wall: 'srt' });
  const old = await newProject(m.sb, 'old');
  assert.equal((await choose({ sb: m.sb, project: old }, 'claude-code', ['--billing', BILLING, '--model', 'old-model'])).code, 0);
  const own = (await config({ sb: m.sb, project: old })).executor;
  assert.equal(own?.model, 'old-model');
  const orderId = await submit({ sb: m.sb, project: old }, 'Write a greeting file');
  const before = {
    preview: (await runCli(m.sb, old, ['init', '--preview', '--json'])).json<InitPreview>(),
    checks: (await runCli(m.sb, old, ['checks', '--json'])).stdout,
    policy: (await runCli(m.sb, old, ['policy', '--json'])).stdout,
    orders: (await runCli(m.sb, old, ['list', '--json'])).json<OrderList>(),
  };

  // The owner changes the machine's default: another model than the project has.
  const changed = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--model', 'new-model', '--no-try']);
  assert.equal(changed.code, 0, changed.stdout + changed.stderr);
  assert.match(changed.stdout, /This machine is set, but the AI was not tried/);
  assert.match(changed.stdout, new RegExp(`These projects keep their own choice, which is not the machine's default:\\n {2}${old}: Claude Code, paid for by your subscription \\(max\\)`));
  assert.deepEqual((await show(m.sb)).projectsWithOtherChoice.map((p) => [p.root, p.executor, p.billingSource, p.model]), [[old, 'claude-code', BILLING, 'old-model']]);
  assert.deepEqual((await config({ sb: m.sb, project: old })).executor, own, 'the project has the executor and the payer it had');

  // init asks once; Enter keeps the project's choice.
  const keep = openTerminal(m.sb, old, ['init']);
  await review(keep);
  const both = await keep.waitFor('Change to the default? [y/N] ');
  assert.match(both, /This project's AI: {7}Claude Code, paid for by your subscription \(max\)\r?\nThis machine's default: {2}Claude Code, paid for by your subscription \(max\)/);
  keep.send('\n');
  const kept = await keep.end();
  assert.equal(kept.code, 0, kept.stdout);
  assert.equal((kept.stdout.match(/Change to the default\?/g) ?? []).length, 1, 'asked once');
  assert.match(kept.stdout, /Kept: the project's own choice\./);
  assert.deepEqual((await config({ sb: m.sb, project: old })).executor, own);

  // yes records the default as the project's own choice.
  const take = openTerminal(m.sb, old, ['init']);
  await review(take);
  await take.waitFor('Change to the default? [y/N] ');
  take.send('y\n');
  const taken = await take.end();
  assert.equal(taken.code, 0, taken.stdout);
  const now = (await config({ sb: m.sb, project: old })).executor;
  assert.equal(now?.model, 'new-model');
  assert.equal(now?.billingSource, BILLING);
  assert.equal(now?.executor, 'claude-code');
  assert.deepEqual((await show(m.sb)).projectsWithOtherChoice, []);
  // The same choice asks nothing.
  const same = openTerminal(m.sb, old, ['init']);
  await review(same);
  const quiet = await same.end();
  assert.doesNotMatch(quiet.stdout, /Use it\?|Change to the default\?/);

  // The project is the same project.
  const after = {
    preview: (await runCli(m.sb, old, ['init', '--preview', '--json'])).json<InitPreview>(),
    checks: (await runCli(m.sb, old, ['checks', '--json'])).stdout,
    policy: (await runCli(m.sb, old, ['policy', '--json'])).stdout,
    orders: (await runCli(m.sb, old, ['list', '--json'])).json<OrderList>(),
  };
  assert.equal(after.preview.projectId, before.preview.projectId);
  assert.deepEqual(after.preview.saved, before.preview.saved);
  assert.equal(after.checks, before.checks);
  assert.equal(after.policy, before.policy);
  assert.deepEqual(after.orders.orders.map((o) => o.orderId), before.orders.orders.map((o) => o.orderId));
  assert.equal((await status({ sb: m.sb, project: old }, orderId)).orderId, orderId);
});

// --- 5. A key typed at the prompt is in no argument, log, record, message or file -----------------------------

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    const info = lstatSync(path);
    if (info.isDirectory()) out.push(...filesUnder(path));
    else if (info.isFile()) out.push(path);
  }
  return out;
}

test.skipIf(!canTalk)('(5) a key typed at the prompt reaches the machine\'s key file and the model, and is in no other file, in the service log, the database, the CLI\'s output, a request to the service or a process\'s arguments; it is shown nowhere', async () => {
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false });
  // Every byte the CLI sends to the service passes a relay that keeps it: the CLI is given the relay's socket.
  const relayDir = join(d.sb.base, 'relay');
  mkdirSync(relayDir, { mode: 0o700 });
  const sent: Buffer[] = [];
  const relay = createServer((client) => {
    const upstream = connectSocket(join(d.sb.runtimeDir, 'vigivela.sock'));
    client.on('data', (chunk: Buffer) => sent.push(Buffer.from(chunk)));
    client.pipe(upstream);
    upstream.pipe(client);
    client.on('error', () => upstream.destroy());
    upstream.on('error', () => client.destroy());
  });
  await new Promise<void>((resolve) => relay.listen(join(relayDir, 'vigivela.sock'), resolve));
  const t = openTerminal({ ...d.sb, env: { ...d.sb.env, VIGIVELA_RUNTIME_DIR: relayDir } }, d.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /3 {2}Model API {5}needs an Anthropic key, the one provider the model API speaks to in this version; paid for by use of that key/);
  t.send('3\n');
  await t.waitFor('or press Enter to type the key itself: ');
  t.send('\n');
  await t.waitFor('(Enter: ANTHROPIC_API_KEY): ');
  t.send('\n');
  await t.waitFor('Key (it is not shown): ');
  // The prompt has put the terminal in raw mode before a key is typed.
  await new Promise((resolve) => setTimeout(resolve, 200));
  t.send(`${KEY}\n`);
  const saved = await t.waitFor('Agree to that payer? [Y/n] ');
  assert.match(saved, /saved {3}the key is in this machine's key file \(/);
  assert.ok(saved.includes(`(${join(d.sb.stateDir, 'secrets', 'keys.env')}) as ANTHROPIC_API_KEY (added); the service keeps only the reference machine:ANTHROPIC_API_KEY`), 'the place of the key is named');
  // While the CLI waits with the key typed, no process of the machine has it among its arguments.
  const processes = spawnSync('ps', ['axww', '-o', 'args='], { encoding: 'utf8' });
  assert.equal(processes.status, 0, processes.stderr);
  assert.match(processes.stdout, /vigivela/, 'the list of processes was read');
  assert.equal(processes.stdout.includes(KEY), false, 'not in the arguments of any process');
  assert.match(saved, /The model API, with the key at machine:ANTHROPIC_API_KEY, is paid for by api_key:machine:ANTHROPIC_API_KEY@/);
  t.send('\n');
  await t.waitFor('Send it? [Y/n] ');
  t.send('\n');
  const done = await t.end();
  assert.equal(done.code, EXIT.ok, done.stdout);
  assert.match(done.stdout, /This machine is ready\./);
  assert.match(done.stdout, /key at machine:ANTHROPIC_API_KEY/);
  await new Promise<void>((resolve) => relay.close(() => resolve()));
  // The CLI's requests went through the relay, and none of them carried the key: only its reference.
  const requests = Buffer.concat(sent).toString('utf8');
  assert.match(requests, /tryout\.run/, 'the requests passed the relay');
  assert.match(requests, /machine:ANTHROPIC_API_KEY/);
  assert.equal(requests.includes(KEY), false, 'not in any request to the service');

  // The key was used: the model service got it in the call of the try-out.
  assert.equal(d.model.requests.length, 1);
  assert.ok(JSON.stringify(d.model.requests[0]?.headers).includes(KEY), 'the key reached the model service');
  // And it lies in the machine's key file, closed, and nowhere else.
  const keyFile = join(d.sb.stateDir, 'secrets', 'keys.env');
  assert.ok(readFileSync(keyFile, 'utf8').includes(`ANTHROPIC_API_KEY=${KEY}`));
  assert.equal(statSync(keyFile).mode & 0o777, 0o600);
  assert.equal(done.stdout.includes(KEY), false, 'not in what the terminal showed');
  assert.equal(d.service.log().includes(KEY), false, 'not in the service log');
  assert.equal(d.service.out().includes(KEY), false);
  const holding = filesUnder(d.sb.base).filter((file) => file !== keyFile && readFileSync(file).includes(KEY));
  assert.deepEqual(holding, [], 'in no file under the sandbox but the machine\'s key file (the database included)');
  assert.equal(JSON.stringify(await show(d.sb)).includes(KEY), false);
  assert.equal(readFileSync(d.sb.dbPath).includes(KEY), false);
  const view = await show(d.sb);
  assert.equal(view.defaultExecutor?.credential, 'machine:ANTHROPIC_API_KEY');
  assert.notEqual(view.defaultExecutor?.tried, null);
});

test.skipIf(!canTalk)('(5) a key pasted where its reference is asked for is not sent to the service and not shown again', async () => {
  const pasted = 'sk-made-up-pasted-at-reference-4d2a';
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false });
  const t = openTerminal(d.sb, d.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('3\n');
  await t.waitFor('or press Enter to type the key itself: ');
  t.send(`${pasted}\n`);
  const told = await t.waitFor('Choose (no default): ');
  assert.match(told, /What was given is not a credential reference, and is not repeated here in case it is a key\./);
  assert.match(told, /If that was the key itself, it was not saved or sent anywhere/);
  t.send('\x04');
  const done = await t.end();
  // Once: the terminal's own echo of what was typed, and nothing after it.
  assert.equal(done.stdout.split(pasted).length - 1, 1, done.stdout);
  assert.equal(d.service.log().includes(pasted), false, 'not in the service log');
  assert.equal(d.model.requests.length, 0);
  const holding = filesUnder(d.sb.base).filter((file) => readFileSync(file).includes(pasted));
  assert.deepEqual(holding, [], 'in no file under the sandbox');
  assert.equal((await show(d.sb)).defaultExecutor, null);
});

// --- 6. Broken off: the next run shows what was saved and goes on ----------------------------------------------

test.skipIf(!canTalk)('(6) broken off after the key is typed, the next setup shows the key that was saved and goes on; broken off at the try-out, the default is not saved', async () => {
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false });
  const t = openTerminal(d.sb, d.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('3\n');
  await t.waitFor('press Enter to type the key itself: ');
  t.send('\n');
  await t.waitFor('(Enter: ANTHROPIC_API_KEY): ');
  t.send('anthropic-main\n');
  await t.waitFor('Key (it is not shown): ');
  await new Promise((resolve) => setTimeout(resolve, 200));
  t.send(`${KEY}\n`);
  await t.waitFor('Agree to that payer? [Y/n] ');
  t.send('\x04');
  const broken = await t.end();
  assert.equal(broken.code, EXIT.failure);
  assert.match(broken.stdout, /Stopped\. What was saved stays/);
  assert.equal(settingsRows(d.sb), 0, 'the default is saved only once it is agreed to');
  assert.ok(readFileSync(join(d.sb.stateDir, 'secrets', 'keys.env'), 'utf8').includes(`anthropic-main=${KEY}`), 'the key is kept');

  const next = openTerminal(d.sb, d.sb.base, ['setup']);
  const list = await next.waitFor('Choose (no default): ');
  assert.match(list, /Kept in this machine's key file: machine:anthropic-main/);
  assert.equal(list.includes(KEY), false);
  next.send('3\n');
  await next.waitFor('press Enter to type the key itself: ');
  next.send('machine:anthropic-main\n');
  await next.waitFor('Agree to that payer? [Y/n] ');
  next.send('\n');
  await next.waitFor('Send it? [Y/n] ');
  next.send('n\n');
  const done = await next.end();
  assert.equal(done.code, EXIT.ok, done.stdout);
  assert.match(done.stdout, /saved {3}set, not tried/);
  assert.match(done.stdout, /This machine is set, but the AI was not tried/);
  const view = await show(d.sb);
  assert.equal(view.defaultExecutor?.credential, 'machine:anthropic-main');
  assert.equal(view.defaultExecutor?.tried, null);
  assert.equal(d.model.requests.length, 0, 'declined: no message was sent');

  // Run again: it shows what is set and lets the owner keep it.
  const again = openTerminal(d.sb, d.sb.base, ['setup']);
  const shown = await again.waitFor('Keep it? [Y/n] ');
  assert.match(shown, /Set now: the model API, paid for by use of a key \(api_key:machine:anthropic-main@.*\), key at machine:anthropic-main; not tried\./);
  again.send('\n');
  await again.waitFor('Send it? [Y/n] ');
  again.send('\n');
  const tried = await again.end();
  assert.equal(tried.code, EXIT.ok, tried.stdout);
  assert.match(tried.stdout, /This machine is ready\./);
  assert.notEqual((await show(d.sb)).defaultExecutor?.tried, null);
});

test.skipIf(!canTalk)('(6) a try-out that fails shows the reason, goes back to the choice of the AI, and leaves the former default as it was', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: TRYOUT }, { wall: 'srt' });
  const first = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--model', 'former', '--no-try']);
  assert.equal(first.code, 0, first.stdout + first.stderr);
  // Now the agent's login is gone.
  await m.fake.set({ auth: { loggedIn: false }, scenarios: TRYOUT });
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  await t.waitFor('Keep it? [Y/n] ');
  t.send('\n');
  await t.waitFor('Send it? [Y/n] ');
  t.send('\n');
  const failed = await t.waitFor('Choose again.');
  assert.match(failed, /problem {2}It did not answer \(login\)/);
  assert.equal((await show(m.sb)).defaultExecutor?.model, 'former');
  const back = await t.waitFor('Keep it? [Y/n] ');
  assert.match(back, /2 of 3  Which AI does the work\?/);
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(settingsRows(m.sb), 1, 'the former default is the only row');
});

// --- 7. Outside a terminal: flags -------------------------------------------------------------------------------

test('(7) outside a terminal setup without its flags changes nothing, names them and exits non-zero; with them it sets the machine as asked', async () => {
  const m = await machine({ auth: SUBSCRIPTION, scenarios: TRYOUT }, { wall: 'srt' });
  const bare = await runCli(m.sb, m.sb.base, ['setup']);
  assert.equal(bare.code, EXIT.usage, bare.stdout + bare.stderr);
  assert.match(bare.stderr, /--executor/);
  assert.match(bare.stderr, /--billing/);
  assert.match(bare.stderr, /--try \| --no-try|\(--try \| --no-try\)/);
  assert.match(bare.stderr, /--wall-dir/);
  const json = await runCli(m.sb, m.sb.base, ['setup', '--json']);
  assert.equal(json.code, EXIT.usage);
  assert.match(json.json<ErrorRecord>().error.message, /needs flags/);
  assert.equal(settingsRows(m.sb), 0);
  assert.equal(existsSync(join(m.sb.stateDir, 'secrets')), false);
  // Half of what it needs changes nothing either.
  for (const args of [['--executor', 'claude-code', '--no-try'], ['--executor', 'claude-code', '--billing', BILLING], ['--billing', BILLING], ['--try'], ['--executor', 'claude-code', '--billing', BILLING, '--try', '--no-try'], ['--executor', 'other', '--billing', 'x', '--try']]) {
    const result = await runCli(m.sb, m.sb.base, ['setup', ...args]);
    assert.equal(result.code, EXIT.usage, `${args.join(' ')} -> ${result.stdout}${result.stderr}`);
  }
  assert.equal(settingsRows(m.sb), 0);
  // A key is not taken in a flag.
  assert.equal((await runCli(m.sb, m.sb.base, ['setup', '--executor', 'model-api', '--billing', 'x', '--try', '--key', KEY])).code, EXIT.usage);
  assert.equal(settingsRows(m.sb), 0);
  assert.equal(m.fake.prints().length, 0);

  // With the flags: tried, and the machine is ready.
  const tried = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--max-attempts', '2', '--try', '--json']);
  assert.equal(tried.code, 0, tried.stdout + tried.stderr);
  const outcome = tried.json<SetupOutcome>();
  assert.equal(outcome.result, 'ready');
  assert.equal(outcome.tryout?.outcome, 'answered');
  assert.equal(outcome.defaultExecutor?.budget.maxAttempts, 2);
  assert.notEqual(outcome.defaultExecutor?.tried, null);
  // Not tried: set, not tried; and exit 0. The entry of the change keeps the findings `doctor` gave at that moment, which
  // are those it gives just before when nothing changed in between.
  const doctor = (await serviceRpc<DoctorView>(m.sb, 'doctor.show', { cwd: '/' })).body;
  assert.ok(doctor.findings.length > 0, JSON.stringify(doctor));
  const set = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--no-try', '--json']);
  assert.equal(set.code, 0);
  const changes = queryDb<{ payload: string; outcome: string }>(m.sb, "SELECT payload, outcome FROM journal WHERE kind = 'machine.change' ORDER BY at DESC, rowid DESC");
  assert.equal(changes.length, 1, 'one change: the try-outs saved the default by themselves');
  assert.equal(changes[0]?.outcome, 'done');
  assert.deepEqual((JSON.parse(changes[0]?.payload ?? '{}') as { doctorFindings?: unknown }).doctorFindings, doctor.findings);
  assert.equal(set.json<SetupOutcome>().result, 'set_not_tried');
  assert.equal(set.json<SetupOutcome>().tryout, null);
  // A try-out that fails (the payer is not the one agreed to): non-zero, and the default stays.
  const wrong = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', 'subscription:other', '--model', 'wrong', '--try', '--json']);
  assert.equal(wrong.code, EXIT.failure, wrong.stdout);
  const failed = wrong.json<SetupOutcome>();
  assert.equal(failed.result, 'not_ready');
  assert.equal(failed.tryout?.failure?.kind, 'billing');
  assert.equal(failed.defaultExecutor?.model, null, 'the former default stays');
  // The default taken away; wall directories added, kept as a list.
  const none = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'none', '--wall-dir', '/opt/one', '--wall-dir', '/opt/two', '--json']);
  assert.equal(none.code, EXIT.failure, 'no default: not ready');
  assert.equal(none.json<SetupOutcome>().defaultExecutor, null);
  assert.deepEqual(none.json<SetupOutcome>().wallDirectories?.directories, ['/opt/one', '/opt/two']);
  const more = await runCli(m.sb, m.sb.base, ['setup', '--wall-dir', '/opt/three', '--json']);
  assert.deepEqual(more.json<SetupOutcome>().wallDirectories?.directories, ['/opt/one', '/opt/two', '/opt/three'], 'the ones already there are kept');
  // In words.
  const words = await runCli(m.sb, m.sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--model', 'fable', '--no-try']);
  assert.equal(words.code, 0);
  assert.match(words.stderr, /Fable can be billed beyond the plan/);
  assert.doesNotMatch(more.stderr, /Fable/);
  assert.match(words.stdout, /This machine is set, but the AI was not tried/);
  assert.match(words.stdout, /Next, in a project: vigivela init/);
});

test('(7) outside a terminal the model API is set by a reference and never by a key; the outcome names the key by its reference', async () => {
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false, env: { MODEL_KEY: KEY } });
  const result = await runCli(d.sb, d.sb.base, ['setup', '--executor', 'model-api', '--credential', 'env:MODEL_KEY', '--billing', `api_key:env:MODEL_KEY@${d.model.host}`, '--try', '--json']);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  assert.equal(result.json<SetupOutcome>().result, 'ready');
  assert.equal(result.json<SetupOutcome>().defaultExecutor?.credential, 'env:MODEL_KEY');
  assert.equal(result.stdout.includes(KEY), false);
  assert.equal(d.model.requests.length, 1);
});

// --- Step 2 and Claude Code's sign-in for Vigivela (login renewal, task 6, criterion 13) -------------------------

const TOKENS = { lifetimeMs: 3_600_000 };
const loginDirOf = (sb: Sandbox): string => join(sb.base, 'vigivela-claude', 'login');
// The program's own sign-in runs into the new place, and the service exchanges it with the login in force (`vigivela login`).
const signInDirOf = (sb: Sandbox): string => join(sb.base, 'vigivela-claude-new', 'login');

test.skipIf(!canTalk)('(13) the choice has two levels: what is found, then who pays; a key leads to the key questions, and nothing is saved before an answer', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  writeLogin(m.sb);
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /1 {2}Claude Code {3}signed in, paid for by your subscription \(max\)/);
  assert.match(list, /3 {2}Model API {5}needs an Anthropic key/);
  t.send('3\n');
  assert.equal(settingsRows(m.sb), 0);
  await t.waitFor('or press Enter to type the key itself: ');
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(settingsRows(m.sb), 0);
  assert.equal(m.fake.logins().length, 0, 'the login was there: no sign-in');
});

function writeLogin(sb: Sandbox): void {
  mkdirSync(loginDirOf(sb), { recursive: true });
  writeFileSync(join(loginDirOf(sb), '.credentials.json'), '{"fake":true,"marker":"made-up-login-marker","freshUntil":null,"ended":false}\n');
}

test.skipIf(!canTalk)('(13) a subscription with Vigivela\'s login missing: setup starts the program\'s sign-in in the terminal with Vigivela\'s directory, looks again, names the place and the credits note, and reads nothing of it', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  const own = loginDirOf(m.sb);
  assert.equal(existsSync(own), false);
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /1 {2}Claude Code {3}not signed in/);
  t.send('1\n');
  assert.equal(m.fake.logins().length, 0, 'nothing starts before the owner chooses a subscription');
  const signed = await t.waitFor('3 of 3  Try it');
  assert.ok(signed.includes(`Claude Code's own sign-in starts now, in this terminal, for Vigivela. It keeps the login at ${own}`), signed);
  assert.match(signed, /fake claude: open https:\/\/example\.invalid\/oauth\/authorize to sign in/, 'the program\'s own words reached the terminal');
  assert.ok(signed.includes(`ok    signed in for Vigivela; the login is kept at ${own}`), signed);
  assert.match(signed, /If the account has usage credits turned on, work past the plan's limits is paid for, and Vigivela cannot tell when\./);
  assert.match(signed, /Turn the credits off, or give them a monthly limit, at claude\.ai\./);
  // The stand-in ran once, with Vigivela's directory, and its login is a file there.
  const logins = m.fake.logins();
  assert.equal(logins.length, 1);
  assert.equal(logins[0]?.configDir, signInDirOf(m.sb), 'the program signed in into the new place, which the service then exchanged');
  assert.equal(existsSync(join(m.sb.base, 'vigivela-claude-new')), false);
  assert.ok(existsSync(join(own, '.credentials.json')));
  assert.equal(statSync(join(m.sb.base, 'vigivela-claude')).mode & 0o777, 0o700);
  assert.equal(signed.includes('made-up-login-marker'), false, 'setup shows nothing of the login');
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(done.stdout.includes('made-up-login-marker'), false);
  assert.equal(m.service.log().includes('made-up-login-marker'), false);
  assert.equal(settingsRows(m.sb), 0, 'nothing is saved before the try-out question is answered');
});

test.skipIf(!canTalk)('(13) a sign-in that fails: setup says so, changes nothing and goes back to the choice', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT, authLogin: { fail: true } }, { wall: 'srt' });
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  const failed = await t.waitFor('Choose (no default): ');
  assert.match(failed, /fake claude: the sign-in failed/);
  assert.match(failed, /problem {2}The sign-in did not finish, so nothing was changed\./);
  assert.equal(m.fake.logins().length, 1);
  assert.equal(existsSync(join(loginDirOf(m.sb), '.credentials.json')), false);
  t.send('\x04');
  const done = await t.end();
  assert.equal(done.code, EXIT.failure);
  assert.equal(settingsRows(m.sb), 0);
  assert.equal((await show(m.sb)).defaultExecutor, null);
});

test('(13) outside a terminal setup starts no sign-in: it names the one it would start and exits non-zero, changing nothing', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  const own = loginDirOf(m.sb);
  const bare = await runCli(m.sb, m.sb.base, ['setup']);
  assert.equal(bare.code, EXIT.usage, bare.stdout + bare.stderr);
  assert.match(bare.stderr, /It starts no sign-in without a terminal\./);
  assert.ok(bare.stderr.includes(`CLAUDE_CONFIG_DIR=${own} ${m.fake.program} auth login`), bare.stderr);
  assert.match(bare.stderr, /--executor/, 'the flags are still named');
  assert.equal(m.fake.logins().length, 0, 'no sign-in was started');
  assert.equal(existsSync(join(own, '.credentials.json')), false);
  assert.equal(settingsRows(m.sb), 0);
  // With the login in place there is nothing to name.
  writeLogin(m.sb);
  const again = await runCli(m.sb, m.sb.base, ['setup']);
  assert.equal(again.code, EXIT.usage);
  assert.doesNotMatch(again.stderr, /sign-in/);
});

test.skipIf(!MAC || !canTalk)('(6, 13) on a Mac the sign-in runs under a profile that closes the keychain: the stand-in\'s try at the keychain folder is refused', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT, authLogin: { tryKeychain: true } }, { wall: 'srt' });
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  await t.waitFor('3 of 3  Try it');
  const [login] = m.fake.logins();
  assert.notEqual(login?.keychain, 'ok', 'the write under Library/Keychains was refused');
  assert.ok(existsSync(join(loginDirOf(m.sb), '.credentials.json')));
  t.send('\x04');
  await t.end();
});

test.skipIf(!canTalk)('(13) the sign-in is started with the wall off too: Vigivela\'s login is the one Claude Code uses', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT });
  const own = loginDirOf(m.sb);
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  const signed = await t.waitFor('3 of 3  Try it');
  assert.ok(signed.includes(`ok    signed in for Vigivela; the login is kept at ${own}`), signed);
  assert.deepEqual(m.fake.logins().map((l) => l.configDir), [signInDirOf(m.sb)]);
  assert.ok(existsSync(join(own, '.credentials.json')));
  t.send('\x04');
  await t.end();
});

test.skipIf(!canTalk)('(13) a login whose file is there while the program says it is not logged in is signed in again by setup', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  const own = loginDirOf(m.sb);
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, '.credentials.json'), '{"fake":true,"marker":"made-up-login-marker","freshUntil":null,"ended":true}\n');
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /1 {2}Claude Code {3}not signed in/);
  t.send('1\n');
  const signed = await t.waitFor('3 of 3  Try it');
  assert.ok(signed.includes(`ok    signed in for Vigivela; the login is kept at ${own}`), signed);
  assert.equal(m.fake.logins().length, 1, 'the login file existed, and the sign-in was started all the same');
  assert.equal(JSON.parse(readFileSync(join(own, '.credentials.json'), 'utf8')).ended, false);
  assert.doesNotMatch(signed, /Sign in as it says/);
  t.send('\x04');
  await t.end();
});

test.skipIf(!canTalk)('(13) the model API is the third choice: its line names Anthropic, and setup asks where the key is kept, with no word about Claude Code', async () => {
  const d = await setupModel(() => ({ say: 'ready' }), {}, { choose: false, env: { MODEL_KEY: KEY } });
  const t = openTerminal(d.sb, d.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  assert.match(list, /3 {2}Model API {5}needs an Anthropic key, the one provider the model API speaks to in this version/);
  assert.match(list, /Results may be poorer than with 1 or 2/);
  t.send('3\n');
  const told = await t.waitFor('or press Enter to type the key itself: ');
  assert.doesNotMatch(told, /not Claude Code|Who pays for Claude Code/);
  t.send('env:MODEL_KEY\n');
  await t.waitFor('Agree to that payer? [Y/n] ');
  t.send('\n');
  await t.waitFor('Send it? [Y/n] ');
  t.send('n\n');
  const done = await t.end();
  assert.equal(done.code, EXIT.ok, done.stdout);
  const view = await show(d.sb);
  assert.equal(view.defaultExecutor?.executor, 'model-api');
  assert.equal(view.defaultExecutor?.credential, 'env:MODEL_KEY');
});


test.skipIf(!canTalk)('(13) the Codex CLI is the second choice: one the service cannot use is listed with its reason, choosing it says so and asks again, and a valid answer then goes on', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  writeLogin(m.sb);
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  const list = await t.waitFor('Choose (no default): ');
  // The sandbox names a Codex that does not exist (test/helpers/harness.ts).
  assert.match(list, /2 {2}Codex CLI {5}cannot be used now\r?\n {19}VIGIVELA_CODEX names a path that is not a program the service can start\./);
  assert.doesNotMatch(list, /not available in this version/);
  t.send('2\n');
  const told = await t.waitFor('Type 1, 2 or 3: ');
  assert.match(told, /Codex CLI cannot be used now: VIGIVELA_CODEX names a path that is not a program the service can start\./);
  assert.equal(settingsRows(m.sb), 0);
  t.send('1\n');
  await t.waitFor('3 of 3  Try it');
  t.send('\x04');
  await t.end();
  assert.equal(settingsRows(m.sb), 0);
});

test.skipIf(!canTalk)('(13) choosing Claude Code goes to the subscription with no question about a key', async () => {
  const m = await machine({ auth: SUBSCRIPTION, tokens: TOKENS, scenarios: TRYOUT }, { wall: 'srt' });
  writeLogin(m.sb);
  const t = openTerminal(m.sb, m.sb.base, ['setup']);
  await t.waitFor('Choose (no default): ');
  t.send('1\n');
  const next = await t.waitFor('3 of 3  Try it');
  assert.doesNotMatch(next, /Who pays for Claude Code|A key|go back/);
  t.send('\x04');
  const done = await t.end();
  assert.doesNotMatch(done.stdout, /Who pays for Claude Code|Choose \(b: go back\)|With a key Vigivela calls the model itself/);
});