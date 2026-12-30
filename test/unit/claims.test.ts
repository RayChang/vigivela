// The claim check and write fence, against a real database file opened by two
// connections: two workers that saw the same state race for one step.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type Authorization, type WorkOrder } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { attemptsUsed, checkWriteClaim, claimStep, limitBeforeApproval, limitCommands, limitUsedUp, remainingLimits, type ExecutorIdentity } from '../../src/engine/claims.ts';
import { transition } from '../../src/engine/transitions.ts';
import type { ExecutorResponse } from '../../src/executor/adapter.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { approveRevision, finishAttempt, insertAttempt, insertEvent, recordUsage, saveDraft } from '../../src/store/engine.ts';
import { endActiveClaim, insertAuthorization, insertClaim, revokeAuthorization } from '../../src/store/execution.ts';
import { getOrderById, insertOrder } from '../../src/store/orders.ts';
import { insertProject } from '../../src/store/projects.ts';

const NOW = '2026-12-11T00:00:00.000Z';
const ORDER = 'ord_test' as OrderId;
const PROJECT = 'prj_test' as ProjectId;
const EXECUTOR: ExecutorIdentity = { name: 'scripted', version: '1', capabilities: ['workspace.write'] };

let dir: string;
let one: Database;
let two: Database;

function workOrder(maxAttempts: number): WorkOrder {
  return {
    schemaVersion: SCHEMA_VERSION,
    projectId: PROJECT,
    orderId: ORDER,
    revision: 1,
    source: { kind: 'direct', interface: 'cli', requester: null },
    originalRequest: 'Do it',
    goal: 'Do it',
    scope: null,
    constraints: [],
    deliverables: [{ path: 'a.txt', description: 'a' }],
    criteria: [{ id: 'A', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } }],
    requiredCapabilities: ['workspace.write'],
    authorization: null,
    budget: { maxTokens: null, maxAttempts },
    stopConditions: [],
    openQuestions: [],
    impactStudy: null,
    contextVersions: [],
    baseline: null,
  };
}

function grant(id: string): Authorization {
  return {
    authorizationId: id,
    revision: 1,
    actor: 'person:test',
    policy: 'explicit_approval',
    policyDigest: null,
    ruleId: null,
    executor: 'scripted',
    grantedCapabilities: ['workspace.write'],
    limits: { maxTokens: null, maxAttempts: 2 },
    grantedAt: NOW,
    revokedAt: null,
    revokeReason: null,
  };
}

// An approved, authorized order in queued.
function queuedOrder(db: Database, maxAttempts = 2): number {
  return transaction(db, () => {
    insertProject(db, PROJECT, dir, NOW);
    insertOrder(db, {
      orderId: ORDER,
      projectId: PROJECT,
      revision: 1,
      stateVersion: 1,
      state: 'waiting_for_person',
      sourceKind: 'direct',
      sourceInterface: 'cli',
      requester: null,
      originalRequest: 'Do it',
      createdAt: NOW,
      updatedAt: NOW,
    });
    saveDraft(db, ORDER, 1, workOrder(maxAttempts), NOW);
    approveRevision(db, ORDER, 1, NOW);
    insertAuthorization(db, ORDER, { ...grant('auth_1'), limits: { maxTokens: null, maxAttempts } });
    return transition(db, { orderId: ORDER, expectedVersion: 1, from: ['waiting_for_person'], to: 'queued', kind: 'approval', actor: 'person:test' }, NOW)
      .stateVersion;
  });
}

function claim(db: Database, seen: number) {
  return transaction(db, () => claimStep(db, { orderId: ORDER, expectedVersion: seen, worker: 'w', executor: EXECUTOR, contextVersions: [] }, NOW));
}

function count(db: Database, sql: string): number {
  return db.query<{ n: number }, []>(sql).get()?.n ?? -1;
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'vgv-claims-'));
  one = openDatabase(join(dir, 'vigivela.db'));
  two = openDatabase(join(dir, 'vigivela.db'));
});

afterEach(() => {
  one.close();
  two.close();
  rmSync(dir, { recursive: true, force: true });
});

test('two workers that saw the same state race for one step: one claim advances, the other is stale', () => {
  const seen = queuedOrder(one);
  const first = claim(one, seen);
  assert.equal(first.kind, 'claimed');
  expect(() => claim(two, seen)).toThrow(expect.objectContaining({ code: 'stale_state' }));
  assert.equal(count(two, 'SELECT count(*) AS n FROM claims'), 1);
  assert.equal(count(two, "SELECT count(*) AS n FROM attempts WHERE purpose = 'execute'"), 1);
  assert.equal(getOrderById(two, ORDER)?.state, 'running');
});

test('only the newest active claim can write; a replaced claim is fenced off', () => {
  const seen = queuedOrder(one);
  const first = claim(one, seen);
  assert.equal(first.kind, 'claimed');
  if (first.kind !== 'claimed') return;
  assert.doesNotThrow(() => transaction(one, () => checkWriteClaim(one, first.claim.claimId)));

  // The step is handed to a new worker: the first claim ends, a higher fence takes over.
  const requeued = transaction(one, () => {
    endActiveClaim(one, ORDER, 'released', NOW);
    return transition(one, { orderId: ORDER, expectedVersion: first.row.stateVersion, from: ['running'], to: 'queued', kind: 'requeued', actor: 'service' }, NOW);
  });
  const second = claim(two, requeued.stateVersion);
  assert.equal(second.kind, 'claimed');
  if (second.kind !== 'claimed') return;
  assert.ok(second.claim.fence > first.claim.fence);
  expect(() => transaction(one, () => checkWriteClaim(one, first.claim.claimId))).toThrow(expect.objectContaining({ code: 'claim_obsolete' }));
  assert.doesNotThrow(() => transaction(two, () => checkWriteClaim(two, second.claim.claimId)));

  // Even bypassing the version check, a second active claim cannot be stored.
  expect(() =>
    insertClaim(one, { claimId: 'clm_x', orderId: ORDER, revision: 1, step: 'execute', fence: 99, worker: 'x', authorizationId: 'auth_1', createdAt: NOW }),
  ).toThrow(/UNIQUE/);
});

test('without a valid grant the step is not claimed and the order is blocked with the reason', () => {
  const seen = queuedOrder(one);
  transaction(one, () => revokeAuthorization(one, 'auth_1', 'withdrawn', NOW));
  const outcome = claim(two, seen);
  assert.equal(outcome.kind, 'blocked');
  const row = getOrderById(two, ORDER);
  assert.equal(row?.state, 'blocked');
  assert.match(row?.waiting?.detail ?? '', /No valid grant/);
  assert.deepEqual(row?.pendingDecision, { kind: 'resolve_block', reason: row?.waiting?.detail, commands: ['fail', 'cancel'] });
  assert.equal(count(two, 'SELECT count(*) AS n FROM claims'), 0);

  // A revoked grant also stops a claim that is already running from writing.
  const fresh = 'auth_2';
  transaction(one, () => {
    insertAuthorization(one, ORDER, grant(fresh));
    one.query("UPDATE orders SET state = 'queued', state_version = state_version + 1 WHERE order_id = ?").run(ORDER);
  });
  const running = claim(one, (getOrderById(one, ORDER)?.stateVersion ?? 0));
  assert.equal(running.kind, 'claimed');
  if (running.kind !== 'claimed') return;
  transaction(two, () => revokeAuthorization(two, fresh, 'withdrawn mid-run', NOW));
  expect(() => transaction(one, () => checkWriteClaim(one, running.claim.claimId))).toThrow(expect.objectContaining({ code: 'not_authorized' }));
});

test('a used-up attempt limit blocks the claim with the limit as the reason', () => {
  const seen = queuedOrder(one, 1);
  transaction(one, () =>
    insertAttempt(one, {
      attemptId: 'att_old',
      orderId: ORDER,
      revision: 1,
      purpose: 'execute',
      number: 1,
      claimId: null,
      executor: 'scripted',
      executorVersion: '1',
      contextVersions: [],
      startedAt: NOW,
    }),
  );
  const outcome = claim(one, seen);
  assert.equal(outcome.kind, 'blocked');
  assert.match(getOrderById(one, ORDER)?.waiting?.detail ?? '', /attempt limit of 1 is used up/);
});

test('an attempt that only asked for another agreement, or asked a question, is not counted, the first three times of each; one that handed work in is', () => {
  const seen = queuedOrder(one, 2);
  const proposal = { goal: 'Do more' };
  const attempt = (n: number, response: object): void => {
    insertAttempt(one, { attemptId: `att_${n}`, orderId: ORDER, revision: 1, purpose: 'execute', number: n, claimId: null, executor: 'scripted', executorVersion: '1', contextVersions: [], startedAt: `2026-12-11T00:0${n}:00.000Z` });
    finishAttempt(one, `att_${n}`, 'result', { kind: 'result', summary: '', usage: [], ...response } as unknown as ExecutorResponse, NOW);
  };
  const said = (): string | null => remainingLimits(one, ORDER, { ...grant('auth_1'), limits: { maxTokens: null, maxAttempts: 2 } }).exhausted;
  transaction(one, () => {
    attempt(1, { proposal });
    assert.equal(attemptsUsed(one, ORDER), 0);
    // The proposal that came with a candidate restated the agreement, so the candidate was reviewed.
    attempt(2, { proposal });
    transition(one, { orderId: ORDER, expectedVersion: seen, from: ['queued'], to: 'queued', kind: 'submitted', actor: 'scripted', payload: { attemptId: 'att_2' } }, NOW);
    attempt(3, {});
    assert.equal(attemptsUsed(one, ORDER), 2);
    assert.equal(said(), 'The attempt limit of 2 is used up. 1 request to change the agreement is not counted.');
    for (const n of [4, 5, 6]) attempt(n, { proposal });
    assert.equal(attemptsUsed(one, ORDER), 3, 'a worker that only asks comes to an end');
    assert.equal(said(), 'The attempt limit of 2 is used up. 3 requests to change the agreement are not counted.');
    // Questions are counted apart from the requests, and those after the third count.
    const question = (n: number): void => attempt(n, { kind: 'needsDecision', question: 'Which?', evidence: [], expectedDecision: 'One of them', category: null, categoryGiven: null });
    for (const n of [7, 8, 9]) question(n);
    assert.equal(attemptsUsed(one, ORDER), 3);
    assert.equal(said(), 'The attempt limit of 2 is used up. 3 requests to change the agreement are not counted. 3 questions asked during work are not counted.');
    question(10);
    assert.equal(attemptsUsed(one, ORDER), 4);
    // A stop condition that was met and an error count as before.
    attempt(11, { kind: 'stopConditionMet', condition: 'x', evidence: [] });
    attempt(12, { kind: 'error', message: 'broke', retryable: false });
    assert.equal(attemptsUsed(one, ORDER), 6);
    // The try of a lighter model is not counted once it is over, whatever ended it.
    insertEvent(one, { orderId: ORDER, revision: 1, stateVersion: 1, fromState: 'queued', toState: 'queued', kind: 'other_model_ended', actor: 'service', reason: 'x', payload: { use: 'lighter', model: 'small', attemptId: 'att_12', reason: 'x' }, createdAt: NOW });
    assert.equal(attemptsUsed(one, ORDER), 5);
    assert.match(said() ?? '', / The try of a lighter model is not counted\.$/);
    // Nor is the call for a stronger model that was not to be had, named by the call itself.
    insertEvent(one, { orderId: ORDER, revision: 1, stateVersion: 1, fromState: 'queued', toState: 'queued', kind: 'other_model_ended', actor: 'service', reason: 'x', payload: { use: 'stronger', model: 'big', callId: 'att_11', reason: 'x' }, createdAt: NOW });
    assert.equal(attemptsUsed(one, ORDER), 4);
    assert.match(said() ?? '', / The try of a lighter model is not counted\. The call for a stronger model that was not to be had is not counted\.$/);
    // What the owner can do about it: more attempts, where there are tokens for them.
    const left = { attemptsLeft: 0, tokensLeft: null, exhausted: '' };
    assert.deepEqual([left, { ...left, tokensLeft: 5 }, { ...left, tokensLeft: 0 }, { ...left, attemptsLeft: 1, tokensLeft: 0 }].map((l) => limitCommands(l).includes('retry')), [true, true, false, false]);
  });
});

test('before an approval the limit is the draft\'s where it has a budget, otherwise the one the executor was chosen with; what the order is known to have used is taken off', () => {
  const order = { orderId: ORDER, revision: 1 };
  transaction(one, () => {
    insertProject(one, PROJECT, dir, NOW);
    insertOrder(one, { orderId: ORDER, projectId: PROJECT, revision: 1, stateVersion: 1, state: 'draft', sourceKind: 'direct', sourceInterface: 'cli', requester: null, originalRequest: 'Do it', createdAt: NOW, updatedAt: NOW });
  });
  const use = (callId: string, totalTokens: number | null): void => {
    transaction(one, () => recordUsage(one, ORDER, null, { callId, phase: 'intake', source: 'x', inputTokens: totalTokens, outputTokens: 0, totalTokens, models: null, turns: null, durationMs: null, end: null }, NOW));
  };
  const draft = (budget: WorkOrder['budget']): void => transaction(one, () => saveDraft(one, ORDER, 1, { ...workOrder(2), budget }, NOW));
  const chosen = { maxTokens: 1000, maxAttempts: 2 };

  // No draft yet: the executor's limit.
  assert.deepEqual(limitBeforeApproval(one, order, chosen), { limit: 1000, used: 0, left: 1000, from: 'executor' });
  use('a', 300);
  // A request of unknown size cannot be counted.
  use('b', null);
  assert.deepEqual(limitBeforeApproval(one, order, chosen), { limit: 1000, used: 300, left: 700, from: 'executor' });
  // A draft without a budget changes nothing; one with a budget has its own limit, also where that is none.
  draft(null);
  assert.deepEqual(limitBeforeApproval(one, order, chosen), { limit: 1000, used: 300, left: 700, from: 'executor' });
  draft({ maxTokens: 250, maxAttempts: 2 });
  const spent = limitBeforeApproval(one, order, chosen);
  assert.deepEqual(spent, { limit: 250, used: 300, left: 0, from: 'draft' });
  assert.equal(spent && limitUsedUp(spent), 'The token limit of 250 is used up (300 tokens recorded)');
  draft({ maxTokens: null, maxAttempts: 2 });
  assert.equal(limitBeforeApproval(one, order, chosen), null);
  // An executor chosen without a limit, and one that does not keep to a limit before an approval.
  draft(null);
  assert.equal(limitBeforeApproval(one, order, { maxTokens: null, maxAttempts: 2 }), null);
  draft({ maxTokens: 250, maxAttempts: 2 });
  assert.equal(limitBeforeApproval(one, order, undefined), null);
});
