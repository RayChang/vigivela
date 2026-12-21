// What the delivery report lists as the service's own decisions and what it lists
// as referred to a person: every `auto` conclusion of `allow` or `deny` is a
// decision, `escalate` in `auto` and everything in `shadow` is referred.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { autonomyDecisions } from '../../src/engine/report.ts';
import type { SystemDecisionRow } from '../../src/store/policy.ts';

const row = (n: number, mode: 'shadow' | 'auto', verdict: 'allow' | 'deny' | 'escalate'): SystemDecisionRow => ({
  decisionId: `dec_${n}`,
  projectId: 'prj_1',
  orderId: 'ord_1',
  revision: 1,
  gate: 'accept',
  mode,
  decider: 'evaluator:scripted:default',
  verdict,
  reason: `${mode} ${verdict}`,
  policyDigest: 'sha256:p',
  ruleId: null,
  stateVersion: null,
  decidedAt: `2026-01-01T00:00:0${n}Z`,
  personCommand: null,
  personActor: null,
  personAt: null,
  agreed: null,
});

test('an auto allow and an auto deny are decisions with their verdict; an auto escalate and every shadow conclusion are referred', () => {
  const concluded = [row(1, 'auto', 'allow'), row(2, 'auto', 'deny'), row(3, 'auto', 'escalate'), row(4, 'shadow', 'allow'), row(5, 'shadow', 'deny'), row(6, 'shadow', 'escalate')];
  const { decisions, referred } = autonomyDecisions([], concluded);
  assert.deepEqual(decisions.map((d) => [d.mode, d.verdict, d.reason]), [['auto', 'allow', 'auto allow'], ['auto', 'deny', 'auto deny']]);
  assert.deepEqual(referred.map((r) => [r.mode, r.verdict]), [['auto', 'escalate'], ['shadow', 'allow'], ['shadow', 'deny'], ['shadow', 'escalate']]);
  // A retry is counted from its event: the `resume` gate's own rows in `auto` are left out of both lists, those in `shadow` stay referred.
  const resume = (n: number, mode: 'shadow' | 'auto', verdict: 'allow' | 'escalate'): SystemDecisionRow => ({ ...row(n, mode, verdict), gate: 'resume' });
  const withResume = autonomyDecisions([], [...concluded, resume(7, 'auto', 'allow'), resume(8, 'auto', 'escalate'), resume(9, 'shadow', 'allow')]);
  assert.deepEqual(withResume.decisions.map((d) => [d.gate, d.mode, d.verdict]), decisions.map((d) => [d.gate, d.mode, d.verdict]));
  assert.deepEqual(withResume.referred.map((r) => [r.gate, r.mode, r.verdict]), [...referred.map((r) => [r.gate, r.mode, r.verdict]), ['resume', 'shadow', 'allow']]);
});
