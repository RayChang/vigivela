// Contract: the outcome of `vigivela setup --json` is a public record. Its shape is fixed here: a field may be
// added, never removed or renamed, without a new schema version (AGENTS.md, "Public contracts").
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION, type SetupOutcome } from '../../src/core/contracts.ts';
import { BILLING, SUBSCRIPTION, useFakeClaude } from '../helpers/claude.ts';
import { cleanup, makeSandbox, runCli, startService } from '../helpers/harness.ts';

afterEach(cleanup);

const keys = (value: object): string[] => Object.keys(value).sort();

test('the outcome of setup is a record of this shape: not ready with nothing set, set, not tried, and ready with the try-out', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ text: 'ready' }] }] });
  await startService(sb);
  const shape = ['defaultExecutor', 'notify', 'projectsWithOtherChoice', 'result', 'schemaVersion', 'tryout', 'wall', 'wallDirectories', 'wontRun'];

  // Directories only: no default, so not ready (exit 1), and the record says so.
  const empty = await runCli(sb, sb.base, ['setup', '--wall-dir', '/opt/tools', '--json']);
  assert.equal(empty.code, 1, empty.stdout);
  const none = empty.json<SetupOutcome>();
  assert.deepEqual(keys(none), shape);
  assert.equal(none.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual([none.result, none.defaultExecutor, none.notify, none.tryout, none.wontRun, none.projectsWithOtherChoice], ['not_ready', null, null, null, [], []]);
  assert.deepEqual(keys(none.wall), ['changedSince', 'containment', 'directories', 'readFrom', 'remedy']);
  assert.deepEqual(none.wallDirectories?.directories, ['/opt/tools']);

  const set = (await runCli(sb, sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--no-try', '--json'])).json<SetupOutcome>();
  assert.deepEqual(keys(set), shape);
  assert.deepEqual([set.result, set.tryout, set.defaultExecutor?.tried], ['set_not_tried', null, null]);

  const tried = (await runCli(sb, sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--try', '--json'])).json<SetupOutcome>();
  assert.deepEqual(keys(tried), shape);
  assert.equal(tried.result, 'ready');
  assert.deepEqual(keys(tried.tryout ?? {}), ['answer', 'billingSource', 'durationMs', 'endedAt', 'executor', 'failure', 'limitSeconds', 'outcome', 'savedAsDefault', 'schemaVersion', 'startedAt', 'tokens', 'tryoutId', 'usage']);
  assert.equal(tried.tryout?.savedAsDefault, true);
  assert.equal(tried.defaultExecutor?.tried?.tryoutId, tried.tryout?.tryoutId);
});
