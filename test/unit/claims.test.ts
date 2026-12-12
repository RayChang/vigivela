// The claim check and write fence, against a real database file opened by two
// connections: two workers that saw the same state race for one step.
import { afterEach, beforeEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHEMA_VERSION, type Authorization, type WorkOrder } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import { checkWriteClaim, claimStep, type ExecutorIdentity } from '../../src/engine/claims.ts';
import { transition } from '../../src/engine/transitions.ts';
import { openDatabase, transaction, type Database } from '../../src/store/database.ts';
import { approveRevision, insertAttempt, saveDraft } from '../../src/store/engine.ts';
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
