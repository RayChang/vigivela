// Token totals: each distinct call counts once, and one unmeasured call makes
// the total unknown while the measured part stays visible.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { UsageEntry } from '../../src/core/contracts.ts';
import { summarizeUsage } from '../../src/engine/usage.ts';

const call = (callId: string, totalTokens: number | null, phase: UsageEntry['phase'] = 'execution'): UsageEntry => ({
  callId,
  phase,
  source: 'scripted',
  inputTokens: null,
  outputTokens: null,
  totalTokens,
});

test('calls of 400, 250 and 100 tokens total 750, and a duplicate callback adds nothing', () => {
  const usage = summarizeUsage([call('a', 400, 'intake'), call('b', 250), call('c', 100), call('c', 100)]);
  assert.equal(usage.totalTokens, 750);
  assert.equal(usage.calls, 3);
  assert.equal(usage.byPhase.intake.knownTokens, 400);
  assert.equal(usage.byPhase.execution.knownTokens, 350);
});

test('one call without a count makes the total unknown and keeps the known part', () => {
  const usage = summarizeUsage([call('a', 400), call('b', null), call('c', 100)]);
  assert.equal(usage.totalTokens, null);
  assert.equal(usage.knownTokens, 500);
  assert.equal(usage.unmeasuredCalls, 1);
});

test('without a provider total, disjoint input and output counts are added', () => {
  const usage = summarizeUsage([{ ...call('a', null), inputTokens: 30, outputTokens: 12 }]);
  assert.equal(usage.totalTokens, 42);
});
