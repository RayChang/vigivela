// The four observations of a usage entry (models, turns, duration, end): how they are read from outside, and how
// the store keeps and returns them.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { USAGE_ENDS, type UsageEntry } from '../../src/core/contracts.ts';
import { newOrderId, newProjectId } from '../../src/core/ids.ts';
import { parseUsageEntry } from '../../src/executor/adapter.ts';
import { parseRoleUsage } from '../../src/executor/roles.ts';
import { readModels, readUsageFacts } from '../../src/executor/usage-facts.ts';
import { openDatabase } from '../../src/store/database.ts';
import { listUsage, recordUsage } from '../../src/store/engine.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const good = { model: 'claude-opus-5-5', freshInputTokens: 10, outputTokens: 20, cacheReadTokens: 30, cacheWriteTokens: 40 };
const NONE = { models: null, turns: null, durationMs: null, end: null };

test('a record without the four fields reads null in all four, and one that is not an object does too', () => {
  assert.deepEqual(readUsageFacts({}), NONE);
  assert.deepEqual(readUsageFacts(undefined), NONE);
  assert.deepEqual(readUsageFacts('x'), NONE);
  assert.deepEqual(readUsageFacts(null), NONE);
});

test('good fields are read as they are, and every end kind of the list is accepted', () => {
  assert.deepEqual(readUsageFacts({ models: [good], turns: 3, durationMs: 1500, end: 'max_turns' }), { models: [good], turns: 3, durationMs: 1500, end: 'max_turns' });
  assert.equal(USAGE_ENDS.length, 12);
  for (const end of USAGE_ENDS) assert.equal(readUsageFacts({ end }).end, end);
});

test('the long-kept cache and the cost of a model are kept where they are said, and left out where not or out of shape', () => {
  assert.deepEqual(readModels([{ ...good, cacheWriteLongTokens: 40, costUsd: 0.25 }]), [{ ...good, cacheWriteLongTokens: 40, costUsd: 0.25 }]);
  for (const [cacheWriteLongTokens, costUsd] of [[41, -1], [-1, Infinity], ['3', '0.2'], [null, NaN]]) assert.deepEqual(readModels([{ ...good, cacheWriteLongTokens, costUsd }]), [good]);
});

test('an end outside the closed list is null, whatever the program said', () => {
  for (const end of ['error_max_turns', 'Success', '', 7, null, {}]) assert.equal(readUsageFacts({ end }).end, null);
});

test('turns and duration are nonnegative safe integers, or null', () => {
  for (const bad of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '3', null, {}]) {
    assert.equal(readUsageFacts({ turns: bad }).turns, null, String(bad));
    assert.equal(readUsageFacts({ durationMs: bad }).durationMs, null, String(bad));
  }
  assert.deepEqual(readUsageFacts({ turns: 0, durationMs: 0 }), { ...NONE, turns: 0, durationMs: 0 });
});

test('a list that is not a list, an item that is not an object, or more than 20 items makes the whole list null; an empty list stays empty', () => {
  assert.equal(readModels({}), null);
  assert.equal(readModels('x'), null);
  assert.equal(readModels([good, 'x']), null);
  assert.equal(readModels([good, null]), null);
  assert.equal(readModels([good, [good]]), null);
  assert.deepEqual(readModels([]), []);
  assert.equal(readModels(Array.from({ length: 21 }, (_, i) => ({ ...good, model: `m${i}` }))), null);
  assert.equal(readModels(Array.from({ length: 20 }, (_, i) => ({ ...good, model: `m${i}` })))?.length, 20);
});

test('one bad name makes the whole list null: 201 characters, empty, a control character, or not text', () => {
  for (const model of ['x'.repeat(201), '', 'a\nb', 'a\u0000b', 'a\u007fb', 7, null, undefined]) assert.equal(readModels([good, { ...good, model }]), null, String(model));
  assert.equal(readModels([{ ...good, model: 'x'.repeat(200) }])?.[0]?.model.length, 200);
  assert.equal(readModels([{ ...good, model: 'x' }])?.[0]?.model, 'x');
});

test('names are masked first: an address or a key in a name is not kept', () => {
  const read = readModels([{ ...good, model: 'me@example.com' }, { ...good, model: 'model-sk-abcdefghij' }, { ...good, model: 'Bearer secret123' }, { ...good, model: 'sk-abcdefghijkl' }]);
  assert.deepEqual(read?.map((m) => m.model), ['<address>', 'model-<key>', 'Bearer <key>', '<key>']);
  // One far too long is not masked at all, which would hold the service up.
  assert.equal(readModels([{ ...good, model: `${'a'.repeat(2_000)}@example.com` }]), null);
  // A name that is long only before masking is judged after it.
  assert.equal(readModels([{ ...good, model: `${'a'.repeat(190)}@example.com` }])?.[0]?.model.endsWith('<address>'), true);
});

test('one bad count makes only that count null', () => {
  const read = readModels([{ model: 'm', freshInputTokens: -1, outputTokens: 2.5, cacheReadTokens: 'x', cacheWriteTokens: 4 }, good]);
  assert.deepEqual(read, [{ model: 'm', freshInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: 4 }, good]);
  assert.deepEqual(readModels([{ model: 'm' }]), [{ model: 'm', freshInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null }]);
});

const RAW = { callId: 'c1', source: 's', inputTokens: 100, outputTokens: 20, totalTokens: 120 };

test('parseUsageEntry and parseRoleUsage use the answer and keep the tokens when a field is out of shape', () => {
  const bad = { ...RAW, phase: 'execution', models: { not: 'a list' }, turns: -2, durationMs: 'slow', end: 'whatever' };
  assert.deepEqual(parseUsageEntry(bad), { callId: 'c1', phase: 'execution', source: 's', inputTokens: 100, outputTokens: 20, totalTokens: 120, ...NONE });
  assert.deepEqual(parseRoleUsage(bad, 'negotiation'), { callId: 'c1', phase: 'negotiation', source: 's', inputTokens: 100, outputTokens: 20, totalTokens: 120, ...NONE });
  const long = [{ ...good, model: 'ok' }, { ...good, model: 'y'.repeat(201) }];
  assert.equal(parseUsageEntry({ ...RAW, phase: 'intake', models: long, turns: 4 }).models, null);
  assert.equal(parseUsageEntry({ ...RAW, phase: 'intake', models: long, turns: 4 }).turns, 4);
  assert.equal(parseRoleUsage({ ...RAW, models: Array.from({ length: 21 }, () => good) }, 'evaluation').models, null);
  const fine = { ...RAW, phase: 'execution', models: [good], turns: 2, durationMs: 90, end: 'success' };
  assert.deepEqual(parseUsageEntry(fine), { ...RAW, phase: 'execution', models: [good], turns: 2, durationMs: 90, end: 'success' });
  assert.deepEqual(parseRoleUsage(fine, 'arbitration'), { ...RAW, phase: 'arbitration', models: [good], turns: 2, durationMs: 90, end: 'success' });
});

test('token counts are still checked as before', () => {
  assert.throws(() => parseUsageEntry({ ...RAW, phase: 'execution', inputTokens: -1 }));
  assert.throws(() => parseRoleUsage({ ...RAW, totalTokens: 1.5 }, 'resolution'));
});

async function store(): Promise<{ db: ReturnType<typeof openDatabase>; orderId: string }> {
  const db = openDatabase(join(await makeTempDir('vgv-usage-'), 'test.db'));
  const projectId = newProjectId();
  const orderId = newOrderId();
  const at = '2026-12-19T00:00:00.000Z';
  db.run("INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, '/tmp/p', ?, ?)", [projectId, at, at]);
  db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, 'running', 'person', 'cli', 'x', ?, ?)",
    [orderId, projectId, at, at],
  );
  return { db, orderId };
}

const entry = (callId: string, extra: Partial<UsageEntry> = {}): UsageEntry => ({ callId, phase: 'execution', source: 's', inputTokens: 1, outputTokens: 2, totalTokens: 3, ...NONE, ...extra });

test('the store returns what it was given, a repeated call ID keeps the first, and an entry without the four stores null', async () => {
  const { db, orderId } = await store();
  const full = entry('a', { models: [good, { ...good, model: 'second', cacheWriteTokens: null }], turns: 5, durationMs: 1234, end: 'success' });
  assert.equal(recordUsage(db, orderId, null, full, 't'), true);
  assert.equal(recordUsage(db, orderId, null, entry('a', { turns: 99, end: 'error' }), 't'), false);
  // A callback may hand over an entry without the four.
  const bare = { callId: 'b', phase: 'execution', source: 's', inputTokens: 1, outputTokens: 2, totalTokens: 3 } as unknown as UsageEntry;
  assert.equal(recordUsage(db, orderId, null, bare, 't'), true);
  assert.equal(recordUsage(db, orderId, null, entry('c', { models: [], end: 'cut_short' }), 't'), true);
  assert.deepEqual(listUsage(db, orderId), [full, entry('b'), entry('c', { models: [], end: 'cut_short' })]);
  db.close();
});

test('what cannot be read from the store gives null, not an exception', async () => {
  const { db, orderId } = await store();
  recordUsage(db, orderId, null, entry('a'), 't');
  for (const [i, bad] of ['{not json', '{"a":1}', '[1]', '[{"model":""}]'].entries()) {
    db.run("INSERT INTO usage_records (order_id, call_id, phase, source, recorded_at, models, turns, duration_ms, end_kind) VALUES (?, ?, 'intake', 's', 't', ?, -3, 1.5, 'bogus')", [orderId, `bad${i}`, bad]);
  }
  const read = listUsage(db, orderId);
  assert.equal(read.length, 5);
  assert.deepEqual(read.slice(1).map((u) => [u.models, u.turns, u.durationMs, u.end]), Array.from({ length: 4 }, () => [null, null, null, null]));
  db.close();
});
