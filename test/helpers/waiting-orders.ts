// Seeds a database with projects and orders that wait for a login or for the limit of a subscription, as the engine leaves
// them, without running an engine: unit tests of the retries that a sign-in makes (src/engine/login-retries.ts).
import { newId } from '../../src/core/ids.ts';
import { facts, openBlock } from '../../src/engine/blocks.ts';
import type { Database } from '../../src/store/database.ts';
import { insertExecutorChoice } from '../../src/store/executors.ts';
import { setBlockResume } from '../../src/store/blocks.ts';
import { insertSystemDecision } from '../../src/store/policy.ts';

const AT = '2026-12-21T09:00:00.000Z';

export function seedProject(db: Database, root: string, executor: 'claude-code' | 'model-api' | 'codex-cli', billingSource: string): string {
  const projectId = newId('prj');
  db.run('INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, ?, ?, ?)', [projectId, root, AT, AT]);
  insertExecutorChoice(db, { choiceId: newId('chc'), projectId, executor, settings: { model: null, billingSource, budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 60 }, chosenBy: 'person:ray', chosenAt: AT });
  return projectId;
}

export interface SeedOrder {
  // The cause of the open `unavailable` block, or 'question' for an order that waits for an answer and has no such block.
  cause: 'quota' | 'login' | 'billing_hold' | 'not_installed' | 'question';
  // Where the service planned its own retry (an automatic try pending); null where a person's retry is waited for.
  resumeAt?: string | null;
  // Whether the project's rules are in `shadow` at `resume`: a conclusion is recorded at the order's state version.
  shadow?: 'allow' | 'escalate';
  state?: string;
  step?: string;
  passes?: boolean;
}

export function seedOrder(db: Database, projectId: string, o: SeedOrder): string {
  const orderId = newId('ord');
  const question = o.cause === 'question';
  const pending = question ? { kind: 'answer_question', questionId: 'q1', commands: ['reply', 'cancel'] } : { kind: 'resolve_block', reason: 'waits', commands: ['retry', 'fail', 'cancel'] };
  const state = o.state ?? (question ? 'waiting_for_person' : o.resumeAt ? 'waiting_for_retry' : 'waiting_for_executor');
  db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at, pending_decision, step) VALUES (?, ?, 1, 3, ?, 'person', 'cli', 'x', ?, ?, ?, ?)",
    [orderId, projectId, state, AT, AT, JSON.stringify(pending), o.step ?? 'execute'],
  );
  if (!question) {
    const block = openBlock(
      db,
      { orderId, revision: 1 },
      {
        kind: 'unavailable',
        attempt: 1,
        step: 'execute',
        facts: facts('waits', { cause: o.cause, ...(o.passes === false ? {} : o.cause === 'quota' ? { passes: { until: null } } : {}) }),
        rung: o.resumeAt ? 1 : 4,
        what: 'waits',
      },
      AT,
    );
    if (o.resumeAt) setBlockResume(db, block.blockId, o.resumeAt, 3);
  }
  if (o.shadow !== undefined) {
    insertSystemDecision(db, {
      decisionId: newId('dec'),
      projectId,
      orderId,
      revision: 1,
      gate: 'resume',
      mode: 'shadow',
      decider: 'rules',
      verdict: o.shadow,
      reason: 'concluded',
      policyDigest: 'd',
      ruleId: null,
      stateVersion: 3,
      decidedAt: AT,
    });
  }
  return orderId;
}
