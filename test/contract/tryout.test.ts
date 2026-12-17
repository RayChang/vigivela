// Contract: the answer to `tryout.run` is a public record, and the default executor that a try-out saved says so
// in `machine.show`. Their shape is fixed here: a field may be added, never removed or renamed, without a new
// schema version (AGENTS.md, "Public contracts"). The records are those the built service answers, with the
// stand-in program in the place of `claude` and no wall (VIGIVELA_WALL=off).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { SCHEMA_VERSION, TRYOUT_FAILURE_LIST, type MachineSettingsView, type TryoutResult } from '../../src/core/contracts.ts';
import { BILLING, SUBSCRIPTION, useFakeClaude } from '../helpers/claude.ts';
import { cleanup, makeSandbox, startService } from '../helpers/harness.ts';
import { serviceRpc } from '../helpers/orders.ts';

afterEach(cleanup);

const keys = (value: object): string[] => Object.keys(value).sort();

const RECORD = ['answer', 'billingSource', 'durationMs', 'endedAt', 'executor', 'failure', 'limitSeconds', 'outcome', 'savedAsDefault', 'schemaVersion', 'startedAt', 'tokens', 'tryoutId', 'usage'];

test('tryout.run answers a record of this shape, for an answer and for a failure, and the default it saved says it was tried', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  const fake = await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ text: 'ready' }] }] });
  await startService(sb);
  const ask = (params: Record<string, unknown>) => serviceRpc<TryoutResult>(sb, 'tryout.run', { requester: 'ann', ...params });

  const answered = await ask({ defaultExecutor: { executor: 'claude-code', billing: BILLING }, saveAsDefault: true });
  assert.equal(answered.status, 200, JSON.stringify(answered.body));
  const r = answered.body;
  assert.deepEqual(keys(r), RECORD);
  assert.equal(r.schemaVersion, SCHEMA_VERSION);
  assert.match(r.tryoutId, /^try_/);
  assert.deepEqual([r.executor, r.billingSource, r.outcome, r.failure, r.answer, r.savedAsDefault, r.limitSeconds], ['claude-code', BILLING, 'answered', null, 'ready', true, 120]);
  assert.match(r.startedAt, /^\d{4}-\d\d-\d\dT/);
  assert.match(r.endedAt, /^\d{4}-\d\d-\d\dT/);
  assert.equal(Number.isInteger(r.durationMs), true);
  assert.deepEqual(keys(r.tokens ?? {}), ['inputTokens', 'outputTokens', 'totalTokens']);
  assert.deepEqual(r.usage, []);

  const shown = (await serviceRpc<MachineSettingsView>(sb, 'machine.show', {})).body;
  assert.deepEqual(keys(shown.defaultExecutor?.tried ?? {}), ['at', 'durationMs', 'outcome', 'totalTokens', 'tryoutId']);
  assert.deepEqual(shown.defaultExecutor?.tried && { ...shown.defaultExecutor.tried, at: 'x', durationMs: 0 }, { tryoutId: r.tryoutId, at: 'x', outcome: 'answered', durationMs: 0, totalTokens: r.tokens?.totalTokens ?? null });

  // A failure has the same fields, with the kind and the reason where an answer has the word.
  await fake.set({ auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ failure: { status: 429, text: 'usage limit reached' } }] }] });
  const failed = (await ask({ defaultExecutor: { executor: 'claude-code', billing: BILLING } })).body;
  assert.deepEqual(keys(failed), RECORD);
  assert.deepEqual([failed.outcome, failed.answer, failed.savedAsDefault], ['failed', null, false]);
  assert.deepEqual(keys(failed.failure ?? {}), ['kind', 'reason']);
  assert.equal(failed.failure?.kind, 'quota');
  assert.equal(typeof failed.failure?.reason, 'string');
  assert.ok((TRYOUT_FAILURE_LIST as readonly string[]).includes(failed.failure?.kind ?? ''));
  // The kinds are a fixed list: a word may be added, never taken away or renamed.
  assert.deepEqual([...TRYOUT_FAILURE_LIST], ['login', 'quota', 'billing', 'confinement', 'timeout', 'not_installed', 'error', 'other']);
});
