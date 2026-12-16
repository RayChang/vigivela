// Drill "Machine settings". The service keeps what is true of the machine in
// its database: the executor new projects get by default (with the payer the
// owner agreed to and the limits), and the directories the wall shows besides
// the system's. Every change is a new row with who made it and when; the
// latest is in force. The wall is not changed by a setting: the service looks
// for it again when a person asks, without a restart, and only while no
// process of any call runs.
//
// Every key here is made up; the tools are stand-ins; no network, no real
// model, no real coding agent.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigView, ErrorRecord, MachineSettingsView, WallLookResult } from '../../src/core/contracts.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { findProgram } from '../../src/engine/wall.ts';
import { cleanup, makeSandbox, makeTempDir, queryDb, runCli, startService, waitFor, type Sandbox } from '../helpers/harness.ts';
import { setupClaude, BILLING, SUBSCRIPTION } from '../helpers/claude.ts';
import { filesHolding, scripted, setupModel } from '../helpers/model.ts';
import { decideOk, pendingKind, proposal, script, serviceRpc, setup as wallOnSetup, submit, until } from '../helpers/orders.ts';
import { bridgePrefix, MAC } from '../helpers/wall.ts';

const leftovers: number[] = [];
afterEach(async () => {
  // A failing test must not leave a process behind.
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

const rows = (sb: Sandbox) =>
  queryDb<{ setting_id: string; executor: string | null; settings: string | null; wall_read: string | null; changed: string; changed_by: string; changed_at: string }>(
    sb,
    'SELECT setting_id, executor, settings, wall_read, changed, changed_by, changed_at FROM machine_settings ORDER BY rowid',
  );

const change = (sb: Sandbox, params: Record<string, unknown>, sender?: { token?: string | null; via?: string | null }) =>
  serviceRpc<MachineSettingsView & ErrorRecord>(sb, 'machine.change', { requester: 'ann', ...params }, sender);
const show = (sb: Sandbox) => serviceRpc<MachineSettingsView>(sb, 'machine.show', {});
const look = (sb: Sandbox) => serviceRpc<WallLookResult & ErrorRecord>(sb, 'wall.look', {});
const health = async (sb: Sandbox): Promise<HealthResult> => (await runCli(sb, sb.base, ['service', 'status', '--json'])).json<HealthResult>();

const GREETING = { match: 'greeting', intake: [], execute: [] };

test('a change without the control token is refused and writes no row; reading needs none', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  await startService(sb);

  for (const sender of [{ token: null }, { token: 'not-the-token' }]) {
    const refused = await change(sb, { wallRead: ['/opt/tools'] }, sender);
    assert.equal(refused.status, 403);
    assert.equal(refused.body.error.code, 'not_authorized');
  }
  // The token without the name of an interface is no better.
  const unnamed = await change(sb, { wallRead: ['/opt/tools'] }, { via: null });
  assert.equal(unnamed.status, 400);
  assert.deepEqual(rows(sb), []);

  // Asking the service to look for its wall again acts in a person's name too.
  const looked = await look(sb);
  assert.equal(looked.status, 200);
  const refusedLook = await serviceRpc<ErrorRecord>(sb, 'wall.look', {}, { token: null });
  assert.equal(refusedLook.status, 403);

  // Reading the settings needs no token, and an empty machine has none.
  const read = await serviceRpc<MachineSettingsView>(sb, 'machine.show', {}, { token: null, via: null });
  assert.equal(read.status, 200);
  assert.equal(read.body.defaultExecutor, null);
  assert.equal(read.body.wallDirectories, null);
  assert.equal(read.body.changedBy, null);
  assert.deepEqual(rows(sb), []);
});

test('two changes leave two rows: the latest is in force, the earlier is kept with who and when, and a change of one part keeps the other', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });

  const first = await change(d.sb, { wallRead: ['/opt/tools/', '/srv/more'], requester: 'ann' });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.deepEqual(first.body.wallDirectories?.directories, ['/opt/tools', '/srv/more']);
  assert.equal(first.body.defaultExecutor, null);

  const second = await change(d.sb, { defaultExecutor: { executor: 'claude-code', billing: BILLING, model: 'a-model', maxAttempts: 2, callTimeoutSeconds: 600 }, requester: 'bob' });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  const now = await show(d.sb);
  assert.equal(now.status, 200);
  assert.equal(now.body.defaultExecutor?.executor, 'claude-code');
  assert.equal(now.body.defaultExecutor?.billingSource, BILLING);
  assert.equal(now.body.defaultExecutor?.model, 'a-model');
  assert.deepEqual(now.body.defaultExecutor?.budget, { maxTokens: null, maxAttempts: 2 });
  assert.equal(now.body.defaultExecutor?.callTimeoutSeconds, 600);
  assert.equal(now.body.defaultExecutor?.credential, null);
  // The part that was kept is still there, and still says who set it and when.
  assert.deepEqual(now.body.wallDirectories?.directories, ['/opt/tools', '/srv/more']);
  assert.equal(now.body.wallDirectories?.setBy, 'person:ann');
  assert.equal(now.body.defaultExecutor?.setBy, 'person:bob');
  assert.equal(now.body.changedBy, 'person:bob');

  const kept = rows(d.sb);
  assert.equal(kept.length, 2);
  assert.deepEqual([kept[0]?.changed_by, kept[1]?.changed_by], ['person:ann', 'person:bob']);
  assert.ok(Date.parse(kept[0]?.changed_at ?? '') <= Date.parse(kept[1]?.changed_at ?? ''));
  // The earlier row is as it was: no executor then.
  assert.equal(kept[0]?.executor, null);
  assert.equal(kept[0]?.wall_read, '["/opt/tools","/srv/more"]');
  // The new row carries the part that was kept.
  assert.equal(kept[1]?.wall_read, '["/opt/tools","/srv/more"]');
  assert.equal(kept[1]?.executor, 'claude-code');

  // Changing the directories keeps the executor; the earlier rows stay.
  const third = await change(d.sb, { wallRead: ['/opt/other'], requester: 'cy' });
  assert.equal(third.status, 200, JSON.stringify(third.body));
  const latest = await show(d.sb);
  assert.deepEqual(latest.body.wallDirectories?.directories, ['/opt/other']);
  assert.equal(latest.body.defaultExecutor?.executor, 'claude-code');
  assert.equal(latest.body.defaultExecutor?.setBy, 'person:bob');
  assert.equal(rows(d.sb).length, 3);
  assert.equal(rows(d.sb)[1]?.wall_read, '["/opt/tools","/srv/more"]');

  // Taking the executor away leaves the directories; an empty list is a list.
  const none = await change(d.sb, { defaultExecutor: { executor: 'none' } });
  assert.equal(none.status, 200, JSON.stringify(none.body));
  assert.equal(none.body.defaultExecutor, null);
  assert.deepEqual(none.body.wallDirectories?.directories, ['/opt/other']);

  // A change that changes nothing is not a change.
  const empty = await change(d.sb, {});
  assert.equal(empty.status, 400);
  assert.equal(rows(d.sb).length, 4);

  // A row is never updated or removed, not even by someone who holds the file.
  const { Database } = await import('bun:sqlite');
  const raw = new Database(d.sb.dbPath);
  assert.throws(() => raw.run(`UPDATE machine_settings SET changed_by = 'x'`), /a change is a new row/);
  assert.throws(() => raw.run('DELETE FROM machine_settings'), /a change is a new row/);
  raw.close();
});

test('a directory that is not an absolute path is refused with the reason, and writes no row', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  await startService(sb);
  for (const bad of [['relative/dir'], ['/ok', ''], ['/has:colon'], ['/has\0nul'], 'not-a-list']) {
    const refused = await change(sb, { wallRead: bad });
    assert.equal(refused.status, 400, JSON.stringify(bad));
    assert.equal(refused.body.error.code, 'invalid_request');
  }
  assert.deepEqual(rows(sb), []);
});

test('a default executor that "config executor" would refuse is refused here with the same reason, and writes no row', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });
  const asProject = (params: Record<string, unknown>) => serviceRpc<ErrorRecord>(d.sb, 'config.executor', { cwd: d.project, requester: 'ann', ...params });
  const asMachine = (params: Record<string, unknown>) => change(d.sb, { defaultExecutor: params });
  const base = { billing: null, model: null, credential: null, maxTokens: null, maxAttempts: null, callTimeoutSeconds: null };
  const cases: Record<string, unknown>[] = [
    // Who pays is not said.
    { ...base, executor: 'claude-code' },
    // Another payer than the one found.
    { ...base, executor: 'claude-code', billing: 'subscription:pro' },
    // A key for an executor that brings its own login.
    { ...base, executor: 'claude-code', billing: BILLING, credential: 'env:SOME_NAME' },
    // The model API with no key named, with a key that cannot be read, and with a reference that is not one.
    { ...base, executor: 'model-api' },
    { ...base, executor: 'model-api', credential: 'env:NOT_SET_ANYWHERE', billing: 'api_key:env:NOT_SET_ANYWHERE@api.anthropic.com' },
    { ...base, executor: 'model-api', credential: 'nowhere:name', billing: 'x' },
  ];
  for (const params of cases) {
    const project = await asProject(params);
    const machine = await asMachine(params);
    assert.equal(project.status >= 400, true, JSON.stringify(params));
    assert.equal(machine.status, project.status, JSON.stringify(params));
    assert.equal(machine.body.error.code, project.body.error.code, JSON.stringify(params));
    assert.equal(machine.body.error.message, project.body.error.message, JSON.stringify(params));
  }
  assert.deepEqual(rows(d.sb), []);
  // `vigivela setup` asks who pays by sending a change that does not say it: the refusal names the payer
  // and nothing is written. If such a change were ever accepted, setup would save a default unasked.
  const unsaid = await asMachine({ ...base, executor: 'claude-code' });
  assert.equal(unsaid.status >= 400, true, JSON.stringify(unsaid.body));
  assert.equal(unsaid.body.error.details?.billingSource, BILLING, JSON.stringify(unsaid.body));
  assert.deepEqual(rows(d.sb), [], 'a change that does not say who pays writes nothing');
  // And what `config executor` accepts is accepted here, with the same payer.
  const ok = await asMachine({ ...base, executor: 'claude-code', billing: BILLING });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  assert.equal(rows(d.sb).length, 1);
});

// --- The wall, looked for again ------------------------------------------------

// A PATH of its own with the tools the sandbox runtime needs. The bridge
// program is installed where the wall shows nothing, unless its directory is
// listed: as on a machine whose package manager has a prefix of its own.
async function walledMachine(extra: Record<string, string | undefined> = {}): Promise<{ sb: Sandbox; bin: string }> {
  const sb = await makeSandbox();
  delete sb.env.VIGIVELA_WALL_READ;
  for (const [name, value] of Object.entries(extra)) {
    if (value === undefined) delete sb.env[name];
    else sb.env[name] = value;
  }
  const bin = join(sb.base, 'bin');
  mkdirSync(bin);
  for (const tool of ['sh', 'ps', 'bwrap', 'rg', 'socat']) symlinkSync(findProgram(tool, process.env.PATH) ?? `/usr/bin/${tool}`, join(bin, tool));
  sb.env.PATH = bin;
  return { sb, bin };
}

const needsPrefix = MAC || bridgePrefix().length === 0;
// Skipped on a Mac (no bridge program) and where socat lies in the system's own directories (nothing to list): the drill needs a tool that is installed outside them.
test.skipIf(needsPrefix)('with the wall directories in the machine settings and no VIGIVELA_WALL_READ, a tool outside the system directories makes the wall available once the service is asked to look again, with no restart', async () => {
  const { sb } = await walledMachine();
  const service = await startService(sb);
  const before = await health(sb);
  assert.deepEqual(before.containment, { mode: 'unavailable', detail: 'socat is installed outside what the wall shows' });

  // The setting is kept; the wall is the one the service started with.
  const set = await change(sb, { wallRead: bridgePrefix() });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.wall.containment.mode, 'unavailable');
  assert.equal(set.body.wall.changedSince, true, 'the answer says that the wall in force was built from other directories');
  assert.equal(set.body.wall.readFrom, 'none');
  assert.deepEqual((await health(sb)).containment, before.containment);

  const looked = await look(sb);
  assert.equal(looked.status, 200, JSON.stringify(looked.body));
  assert.deepEqual(looked.body.wall.containment, { mode: 'srt', detail: null });
  assert.equal(looked.body.wall.readFrom, 'machine');
  assert.equal(looked.body.wall.changedSince, false);
  assert.equal(looked.body.wall.remedy, null);
  // Everything that answers about the wall says the same, and it is the same service.
  const after = await health(sb);
  assert.deepEqual(after.containment, { mode: 'srt', detail: null });
  assert.equal(after.wallReadFrom, 'machine');
  assert.equal(after.pid, before.pid);
  assert.equal(after.pid, service.pid);
  assert.deepEqual((await show(sb)).body.wall.containment, { mode: 'srt', detail: null });
  assert.match(service.log(), /wall: in force \(sandbox runtime\)/);

  // The setting is not what the wall is: take the directory away, and the wall stays until it is asked for again.
  await change(sb, { wallRead: [] });
  assert.deepEqual((await health(sb)).containment, { mode: 'srt', detail: null });
  assert.equal((await show(sb)).body.wall.changedSince, true);
  const gone = await look(sb);
  assert.deepEqual(gone.body.wall.containment, { mode: 'unavailable', detail: 'socat is installed outside what the wall shows' });
  assert.match(gone.body.wall.remedy ?? '', /VIGIVELA_WALL_READ|wall directories/);
  assert.doesNotMatch(gone.body.wall.remedy ?? '', /VIGIVELA_WALL=off/);
  assert.deepEqual((await health(sb)).containment, gone.body.wall.containment);
});

test.skipIf(needsPrefix)('with VIGIVELA_WALL_READ set in the service environment the machine directories are not used, and the answer says where the directories come from', async () => {
  const { sb } = await walledMachine({ VIGIVELA_WALL_READ: '/nonexistent-made-up-directory' });
  await startService(sb);
  assert.equal((await health(sb)).containment.mode, 'unavailable');
  assert.equal((await health(sb)).wallReadFrom, 'environment');

  const set = await change(sb, { wallRead: bridgePrefix() });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  // The environment decides: the machine's list is kept, and not merged with it.
  assert.equal(set.body.wall.readFrom, 'environment');
  assert.equal(set.body.wall.changedSince, false);
  assert.deepEqual(set.body.wallDirectories?.directories, bridgePrefix());

  const looked = await look(sb);
  assert.equal(looked.status, 200, JSON.stringify(looked.body));
  assert.deepEqual(looked.body.wall.containment, { mode: 'unavailable', detail: 'socat is installed outside what the wall shows' });
  assert.equal(looked.body.wall.readFrom, 'environment');
});

test('looking again is refused while a process of a call runs, with the wall in force unchanged, and succeeds once the process has ended', async () => {
  const release = join(await makeTempDir('vgv-release-'), 'release');
  const wait = ['/bin/sh', '-c', `i=0; while [ ! -e ${release} ] && [ $i -lt 600 ]; do sleep 0.1; i=$((i+1)); done`];
  const d = await wallOnSetup(
    script([{ match: 'process file', intake: [{ respond: 'proposal', proposal: proposal() }], execute: [{ respond: 'artifacts', spawn: wait, files: [{ path: 'result.txt', content: 'done\n' }] }] }]),
    {},
    'project',
    { VIGIVELA_WALL: 'off' },
  );
  const orderId = await submit(d, 'Write the process file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const recorded = await waitFor('the process to be recorded', async () => queryDb<{ process: string | null }>(d.sb, 'SELECT process FROM attempts WHERE order_id = ? AND process IS NOT NULL', orderId)[0]?.process ?? undefined);
  leftovers.push((JSON.parse(recorded) as { pid: number }).pid);

  const wallBefore = (await health(d.sb)).containment;
  await change(d.sb, { wallRead: ['/opt/tools'] });
  const refused = await look(d.sb);
  assert.equal(refused.status, 409);
  assert.equal(refused.body.error.code, 'claim_conflict');
  assert.match(refused.body.error.message, /try again when the running work ends/i);
  assert.deepEqual((await health(d.sb)).containment, wallBefore);
  assert.equal(d.service.log().includes('wall: looked for again'), false, 'the wall in force was not built again');

  writeFileSync(release, 'go\n');
  await waitFor('the process to have ended', async () => (queryDb<{ ended: string | null }>(d.sb, 'SELECT process_ended_at AS ended FROM attempts WHERE order_id = ? AND process IS NOT NULL', orderId)[0]?.ended ? true : undefined));
  const accepted = await look(d.sb);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.wall.containment.mode, 'off');
  assert.match(d.service.log(), /wall: looked for again/, 'the wall was built again');
});

// --- A key is a reference ---------------------------------------------------------

test('a credential reference is stored and answered as a reference: no key value is in the database, the log or an answer', async () => {
  const KEY = 'sk-made-up-machine-key-9f41';
  const ENV_KEY = 'sk-made-up-env-key-77c2';
  const d = await setupModel(scripted([]), {}, { choose: false, env: { MADE_UP_MODEL_KEY: ENV_KEY } });
  const keyFile = join(d.sb.stateDir, 'secrets', 'keys.env');
  mkdirSync(join(d.sb.stateDir, 'secrets'), { recursive: true, mode: 0o700 });
  appendFileSync(keyFile, `TEAM=${KEY}\n`, { mode: 0o600 });
  chmodSync(keyFile, 0o600);

  const answers: string[] = [];
  for (const credential of ['machine:TEAM', 'env:MADE_UP_MODEL_KEY']) {
    // Who pays is told by the service, as for a project: the key at the reference, sent to the address called.
    const unsaid = await change(d.sb, { defaultExecutor: { executor: 'model-api', credential } });
    assert.equal(unsaid.status, 400);
    const billing = String((unsaid.body.error.details as { billingSource?: unknown }).billingSource);
    assert.match(billing, new RegExp(`^api_key:${credential}@`));
    const ok = await change(d.sb, { defaultExecutor: { executor: 'model-api', credential, billing } });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.defaultExecutor?.credential, credential);
    assert.equal(ok.body.defaultExecutor?.billingSource, billing);
    answers.push(JSON.stringify(ok.body), JSON.stringify(unsaid.body));
  }
  answers.push(JSON.stringify((await show(d.sb)).body));
  answers.push((await runCli(d.sb, d.sb.base, ['service', 'status', '--json'])).stdout);
  // A refused change says why and quotes no value either.
  const unreadable = await change(d.sb, { defaultExecutor: { executor: 'model-api', credential: 'machine:MISSING', billing: 'x' } });
  assert.equal(unreadable.status, 409);
  answers.push(JSON.stringify(unreadable.body));

  const stored = rows(d.sb);
  assert.deepEqual(
    stored.map((r) => (JSON.parse(r.settings ?? 'null') as { credential: string }).credential),
    ['machine:TEAM', 'env:MADE_UP_MODEL_KEY'],
  );
  for (const value of [KEY, ENV_KEY]) {
    assert.deepEqual(
      filesHolding(d.sb, value).filter((file) => file !== keyFile),
      [],
      'no file of the sandbox but the key file holds the value',
    );
    assert.equal(d.service.log().includes(value), false, 'the log');
    assert.equal(d.service.out().includes(value), false, 'the standard output');
    for (const answer of answers) assert.equal(answer.includes(value), false, 'an answer');
    assert.equal(readFileSync(d.sb.dbPath).includes(value), false, 'the database');
  }
});

// `config` of a project is untouched by a machine setting: a later change of the machine's default does not reach it.
test('a machine default changes no project: its own choice stays as it was', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const before = (await runCli(d.sb, d.project, ['config', '--json'])).json<ConfigView>().executor;
  assert.equal(before?.executor, 'claude-code');
  const set = await change(d.sb, { defaultExecutor: { executor: 'claude-code', billing: BILLING, maxAttempts: 5 } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.deepEqual((await runCli(d.sb, d.project, ['config', '--json'])).json<ConfigView>().executor, before);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM project_executor_choices')[0]?.n, 1);
});

// --- A look that fails ----------------------------------------------------------------

// The service's own checks keep a relative directory out of the settings, so the one way to meet a wall that cannot be made again is a row
// that was put into the database by other means (a hand, another build) after the service started: detection refuses it.
test.skipIf(MAC)('when the wall cannot be made again, the wall in force is an unavailable one and everything that reports the wall says so, with the cause; a later look mends it', async () => {
  const sb = await makeSandbox();
  delete sb.env.VIGIVELA_WALL_READ;
  sb.env.VIGIVELA_WALL = 'bwrap';
  await startService(sb);
  assert.deepEqual((await health(sb)).containment, { mode: 'bwrap', detail: null });

  // Directories are in force from the machine's settings before the look that fails, so that a stale source of them
  // could not pass for a true one: both the wall's status and the service's health say where they came from.
  const set = await change(sb, { wallRead: ['/opt/tools'] });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const first = await look(sb);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  assert.equal(first.body.wall.readFrom, 'machine');
  assert.deepEqual(first.body.wall.directories, ['/opt/tools']);
  assert.equal((await health(sb)).wallReadFrom, 'machine');
  assert.equal((await show(sb)).body.wall.readFrom, 'machine');

  const { Database } = await import('bun:sqlite');
  const put = (id: string, wallRead: string): void => {
    const raw = new Database(sb.dbPath);
    raw.run('INSERT INTO machine_settings (setting_id, executor, settings, wall_read, changed, changed_by, changed_at) VALUES (?, NULL, NULL, ?, ?, ?, ?)', [id, wallRead, '["wall_directories"]', 'person:hand', new Date().toISOString()]);
    raw.close();
  };
  put('mst_by_hand', '["relative/dir"]');

  const failed = await look(sb);
  assert.equal(failed.status, 500, JSON.stringify(failed.body));
  assert.match(failed.body.error.message, /could not be set up again/);
  assert.match(failed.body.error.message, /relative\/dir/, 'the cause');
  assert.match(failed.body.error.message, /look for the wall again/, 'and what to do');

  // The wall in force is one that starts nothing, and every report says that.
  const after = await health(sb);
  assert.equal(after.containment.mode, 'unavailable');
  assert.match(after.containment.detail ?? '', /could not be set up again.*relative\/dir/);
  const shown = (await show(sb)).body.wall;
  assert.deepEqual(shown.containment, after.containment);
  assert.match(shown.remedy ?? '', /look for the wall again/);
  assert.equal(shown.readFrom, 'none', 'it was built from nothing');
  assert.deepEqual(shown.directories, []);
  assert.equal(after.wallReadFrom, 'none', 'the health says the same: the directories of before are not what the wall is built from');
  const doctor = (await runCli(sb, sb.base, ['doctor', '--json'])).json<{ ready: boolean; findings: { check: string; level: string; summary: string }[] }>();
  const wallLine = doctor.findings.find((f) => f.check === 'wall');
  assert.equal(wallLine?.level, 'problem');
  assert.equal(doctor.ready, false);

  // Mended: a good list in place of the bad one, and a look.
  const mended = await change(sb, { wallRead: ['/opt/tools'] });
  assert.equal(mended.status, 200);
  const again = await look(sb);
  assert.equal(again.status, 200, JSON.stringify(again.body));
  assert.deepEqual(again.body.wall.containment, { mode: 'bwrap', detail: null });
  assert.deepEqual(again.body.wall.directories, ['/opt/tools']);
  assert.equal(again.body.wall.readFrom, 'machine');
  assert.deepEqual((await health(sb)).containment, { mode: 'bwrap', detail: null });
  assert.equal((await health(sb)).wallReadFrom, 'machine');
});
