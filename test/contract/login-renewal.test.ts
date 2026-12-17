// The public shapes of the renewal of Claude Code's login: the event of an attempt, the usage phase and the
// usage field of the try-out record (that one is covered with the try-out's record in tryout.test.ts).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { RENEWAL_EVENT_KIND, RENEWAL_OUTCOMES, USAGE_PHASES } from '../../src/core/contracts.ts';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { openDatabase } from '../../src/store/database.ts';
import { listEvents } from '../../src/store/engine.ts';
import { recordRenewalEvent, renewalEventPayload } from '../../src/store/login-holds.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const AT = '2026-12-17T10:00:00.000Z';

test('the usage phases are the earlier eight and renewal, in that order', () => {
  assert.deepEqual([...USAGE_PHASES], ['intake', 'execution', 'review', 'retry', 'negotiation', 'evaluation', 'arbitration', 'resolution', 'renewal']);
});

test('the renewal outcomes are the six of the design', () => {
  assert.deepEqual([...RENEWAL_OUTCOMES], ['renewed', 'current', 'login_ended', 'reached_model', 'failed', 'held']);
});

test('the renewal event of an attempt has this shape, and keeps an excerpt only for an outcome that is not renewed or current', async () => {
  const keys = ['durationMs', 'loginChanged', 'outcome', 'programVersion', 'stderrExcerpt'];
  const excerpt = 'unauthorized: Bearer abc.def.ghi sk-ant-api03-SECRETSECRET token';
  const failed = renewalEventPayload({ outcome: 'failed', programVersion: '2.1.323', loginChanged: false, durationMs: 1200, stderr: excerpt });
  assert.deepEqual(Object.keys(failed).sort(), keys);
  assert.deepEqual([failed.outcome, failed.programVersion, failed.loginChanged, failed.durationMs], ['failed', '2.1.323', false, 1200]);
  assert.match(failed.stderrExcerpt ?? '', /unauthorized/);
  assert.doesNotMatch(failed.stderrExcerpt ?? '', /SECRETSECRET|abc\.def\.ghi/);
  assert.ok((failed.stderrExcerpt ?? '').length <= 300);
  assert.equal(renewalEventPayload({ outcome: 'failed', programVersion: null, loginChanged: false, durationMs: 1, stderr: 'word '.repeat(1000) }).stderrExcerpt?.length, 300);
  assert.equal(renewalEventPayload({ outcome: 'failed', programVersion: null, loginChanged: false, durationMs: 1, stderr: '' }).stderrExcerpt, null);
  for (const outcome of ['renewed', 'current'] as const) assert.equal(renewalEventPayload({ outcome, programVersion: null, loginChanged: true, durationMs: 1, stderr: excerpt }).stderrExcerpt, null);

  const db = openDatabase(join(await makeTempDir('vgv-ev-'), 'test.db'));
  const projectId = newProjectId();
  const orderId = newOrderId();
  db.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, '/tmp/p', ?, ?)", [projectId, AT, AT]);
  db.run("INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, 'running', 'person', 'cli', 'x', ?, ?)", [orderId, projectId, AT, AT]);
  recordRenewalEvent(db, { orderId, revision: 1, stateVersion: 1, state: 'running' }, failed, AT);
  const [event] = listEvents(db, orderId);
  assert.equal(event?.kind, RENEWAL_EVENT_KIND);
  assert.equal(RENEWAL_EVENT_KIND, 'login_renewal');
  assert.deepEqual([event?.fromState, event?.toState, event?.actor], ['running', 'running', 'service']);
  assert.deepEqual(event?.payload, failed);
  db.close();
});
