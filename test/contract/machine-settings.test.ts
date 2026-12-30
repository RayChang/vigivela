// Contract: the machine's settings and the wall looked for again are public
// records. Their shape is fixed here: a field may be added, never removed or
// renamed, without a new schema version (AGENTS.md, "Public contracts").
// The records are those the built service answers, on a machine with no wall
// (VIGIVELA_WALL=off) and no tool of its own.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ErrorRecord, type MachineSettingsView, type WallLookResult } from '../../src/core/contracts.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { cleanup, makeSandbox, runCli, startService } from '../helpers/harness.ts';
import { BILLING, setupClaude, SUBSCRIPTION } from '../helpers/claude.ts';
import { serviceRpc } from '../helpers/orders.ts';

afterEach(cleanup);

const keys = (value: object): string[] => Object.keys(value).sort();

const WALL = ['changedSince', 'containment', 'directories', 'readFrom', 'remedy'];

test('machine.show, machine.change and wall.look answer records of this shape, with the schema version', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  await startService(sb);

  // Nothing set: every part is absent and says so.
  const empty = (await serviceRpc<MachineSettingsView>(sb, 'machine.show', {})).body;
  assert.equal(empty.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(keys(empty), ['changedAt', 'changedBy', 'dashboard', 'defaultExecutor', 'language', 'notify', 'projectsWithOtherChoice', 'schemaVersion', 'wall', 'wallDirectories']);
  assert.deepEqual([empty.defaultExecutor, empty.wallDirectories, empty.notify, empty.language, empty.changedBy, empty.changedAt], [null, null, null, null, null, null]);
  assert.deepEqual(keys(empty.wall), WALL);
  assert.deepEqual(empty.wall.containment.mode, 'off');
  assert.equal(typeof empty.wall.containment.detail, 'string');
  assert.deepEqual([empty.wall.remedy, empty.wall.readFrom, empty.wall.changedSince], [null, 'environment', false]);
  assert.ok(Array.isArray(empty.wall.directories));
  assert.deepEqual(empty.dashboard, { schemaVersion: SCHEMA_VERSION, port: null, from: 'environment', status: 'off', address: null, detail: null });

  // The directories part, as a person sets it.
  const set = await serviceRpc<MachineSettingsView>(sb, 'machine.change', { wallRead: ['/opt/tools'], requester: 'ann' });
  assert.equal(set.status, 200);
  assert.deepEqual(keys(set.body), ['changedAt', 'changedBy', 'dashboard', 'defaultExecutor', 'language', 'notify', 'projectsWithOtherChoice', 'schemaVersion', 'wall', 'wallDirectories']);
  assert.deepEqual(keys(set.body.wallDirectories ?? {}), ['directories', 'setAt', 'setBy']);
  assert.deepEqual(set.body.wallDirectories?.directories, ['/opt/tools']);
  assert.equal(set.body.wallDirectories?.setBy, 'person:ann');
  assert.equal(set.body.changedBy, 'person:ann');
  assert.match(set.body.changedAt ?? '', /^\d{4}-\d\d-\d\dT/);

  // The language by its tag, which leaves the rest as it was and is taken away again.
  const spoken = (await serviceRpc<MachineSettingsView>(sb, 'machine.change', { language: 'zh-tw', requester: 'ann' })).body;
  assert.deepEqual([spoken.language, spoken.wallDirectories?.directories], ['zh-TW', ['/opt/tools']]);
  const wrong = await runCli(sb, sb.base, ['config', 'language', 'klingon', '--json']);
  assert.deepEqual([wrong.code, wrong.json<ErrorRecord>().error.code], [2, 'invalid_request']);
  assert.equal((await runCli(sb, sb.base, ['config', 'language', 'none', '--json'])).json<MachineSettingsView>().language, null);

  // The wall asked for again.
  const looked = await serviceRpc<WallLookResult>(sb, 'wall.look', {});
  assert.equal(looked.status, 200);
  assert.deepEqual(keys(looked.body), ['schemaVersion', 'wall']);
  assert.equal(looked.body.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(keys(looked.body.wall), WALL);
  assert.equal(looked.body.wall.containment.mode, 'off');

  // Where the wall's directories came from is in the service's status too, beside the wall.
  const health = (await runCli(sb, sb.base, ['service', 'status', '--json'])).json<HealthResult>();
  assert.ok(['environment', 'machine', 'none'].includes(health.wallReadFrom));
  assert.deepEqual(keys(health.containment), ['detail', 'mode']);
});

test('the program that tells of a waiting order is a record of this shape, and one that is not there is an error record', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  const bin = join(sb.base, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'vigivela-notify-me'), '#!/bin/sh\ncat > /dev/null\n', { mode: 0o755 });
  sb.env.PATH = `${bin}:${sb.env.PATH}`;
  await startService(sb);
  const set = await serviceRpc<MachineSettingsView>(sb, 'machine.change', { notify: 'me', requester: 'ann' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.deepEqual(keys(set.body.notify ?? {}), ['ordersWaiting', 'program', 'setAt', 'setBy']);
  assert.deepEqual(set.body.notify && { ...set.body.notify, setAt: 'x' }, { program: 'vigivela-notify-me', setBy: 'person:ann', setAt: 'x', ordersWaiting: 0 });
  assert.match(set.body.notify?.setAt ?? '', /^\d{4}-\d\d-\d\dT/);

  const missing = await serviceRpc<ErrorRecord>(sb, 'machine.change', { notify: 'other', requester: 'ann' });
  assert.equal(missing.status, 409);
  assert.equal(missing.body.error.code, 'notify_failed');
});

test('the default executor is a record of this shape, and its credential is a reference or null', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [] }, {}, { choose: false });
  const set = await serviceRpc<MachineSettingsView>(d.sb, 'machine.change', { requester: 'ann', defaultExecutor: { executor: 'claude-code', billing: BILLING, model: 'a-model', maxTokens: 1000, maxAttempts: 2, callTimeoutSeconds: 300 } });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  const chosen = set.body.defaultExecutor;
  assert.deepEqual(keys(chosen ?? {}), ['attemptsNamed', 'billingSource', 'budget', 'callTimeoutSeconds', 'credential', 'executor', 'model', 'setAt', 'setBy', 'tried']);
  assert.deepEqual(chosen && { ...chosen, setAt: 'x' }, {
    executor: 'claude-code',
    model: 'a-model',
    billingSource: BILLING,
    credential: null,
    budget: { maxTokens: 1000, maxAttempts: 2 },
    attemptsNamed: true,
    callTimeoutSeconds: 300,
    setBy: 'person:ann',
    setAt: 'x',
    // Set by a person's change and not tried out.
    tried: null,
  });
  assert.equal(set.body.wallDirectories, null);
});

test('projectsWithOtherChoice lists the projects whose own choice is not the default: all with a choice when there is no default, then those that differ', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [] });
  const none = (await serviceRpc<MachineSettingsView>(d.sb, 'machine.show', {})).body;
  assert.equal(none.projectsWithOtherChoice.length, 1);
  const [one] = none.projectsWithOtherChoice;
  assert.deepEqual(keys(one ?? {}), ['billingSource', 'credential', 'executor', 'model', 'projectId', 'root']);
  assert.deepEqual(one && { ...one, projectId: 'x' }, { projectId: 'x', root: d.project, executor: 'claude-code', billingSource: BILLING, model: null, credential: null });
  assert.match(one?.projectId ?? '', /^prj_/);

  // A default that is the project's own choice: nobody keeps another one.
  const same = await serviceRpc<MachineSettingsView>(d.sb, 'machine.change', { requester: 'ann', defaultExecutor: { executor: 'claude-code', billing: BILLING } });
  assert.equal(same.status, 200, JSON.stringify(same.body));
  assert.deepEqual(same.body.projectsWithOtherChoice, []);
  // Another model: the project keeps what it had, and is named.
  const other = await serviceRpc<MachineSettingsView>(d.sb, 'machine.change', { requester: 'ann', defaultExecutor: { executor: 'claude-code', billing: BILLING, model: 'a-model' } });
  assert.equal(other.body.projectsWithOtherChoice.length, 1);
  assert.deepEqual((await serviceRpc<MachineSettingsView>(d.sb, 'machine.show', {})).body.projectsWithOtherChoice, other.body.projectsWithOtherChoice);
});
