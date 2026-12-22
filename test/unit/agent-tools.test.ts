import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { AgentBroker, brokeredTools, type AgentChild } from '../../src/executor/agent-tools.ts';

const fixtureChild = (): AgentChild => ({
  pid: 1,
  exited: new Promise(() => {}),
  stop: async () => {},
  channel: { send: async () => {}, receive: async () => null, closeInput: () => {} },
});

test('a role receives only its permitted functions and repeated callbacks do not duplicate effects', async () => {
  let writes = 0;
  const broker = new AgentBroker({
    read: async () => 'text',
    replace: () => { writes++; return 'digest'; },
  }, () => {}, async () => fixtureChild());
  assert.deepEqual(broker.functions.map(tool => tool.name), ['read_file', 'replace_file']);
  const edit = { id: 'one', name: 'replace_file', arguments: { path: 'file.txt', content: 'written', expectedDigest: null } };
  assert.equal((await broker.call(edit)).ok, false);
  await broker.start(['/bin/true']);
  await assert.rejects(broker.start(['/bin/true']), /already/);
  const first = await broker.call(edit);
  assert.deepEqual(first, { ok: true, value: { digest: 'digest' } });
  assert.deepEqual(await broker.call(edit), first);
  assert.equal(writes, 1);
  assert.equal((await broker.call({ ...edit, arguments: { ...edit.arguments, content: 'changed' } })).ok, false);
  assert.equal((await broker.call({ id: 'two', name: 'run_check', arguments: {} })).ok, false);
  for (const [index, path] of ['a/../b', 'a\0b', 'a\\b', '\ud800'].entries()) {
    assert.equal((await broker.call({ ...edit, id: `invalid-${index}`, arguments: { ...edit.arguments, path } })).ok, false);
  }
  assert.equal(writes, 1);
  await broker.close();
  assert.equal((await broker.call(edit)).ok, false);
});

test('queued actions recheck the claim before operating and native tools cannot bypass the broker', async () => {
  let release!: (value: string) => void;
  const firstRead = new Promise<string>(resolve => { release = resolve; });
  let live = true;
  let writes = 0;
  const broker = new AgentBroker({ read: () => firstRead, replace: () => { writes++; return 'ok'; } }, () => {
    if (!live) throw new Error('claim ended');
  }, async () => fixtureChild());
  await broker.start(['/bin/true']);
  const read = broker.call({ id: 'read', name: 'read_file', arguments: { path: 'file' } });
  const edit = broker.call({ id: 'edit', name: 'replace_file', arguments: { path: 'file', content: 'new', expectedDigest: null } });
  await Promise.resolve();
  live = false;
  release('old');
  await read;
  assert.equal((await edit).ok, false);
  assert.equal(writes, 0);
  const tools = brokeredTools({ spawn: async () => fixtureChild(), read: async () => 'native' }, broker);
  await assert.rejects(tools.spawn(), /service-owned/);
  await assert.rejects(tools.read(), /service-owned/);
  await broker.close();
});

test('each call of the broker is in the way of its call: a tool call with its input as given, and of its result only the size and whether it failed; a refusal is a failed result', async () => {
  const steps: unknown[] = [];
  const broker = new AgentBroker({ read: async () => 'text of the file' }, () => {}, async () => fixtureChild(), { step: (step) => void steps.push(step) });
  await broker.start(['/bin/true']);
  const read = await broker.call({ id: 'one', name: 'read_file', arguments: { path: 'a.txt' } });
  assert.equal(read.ok, true);
  await broker.call({ id: 'two', name: 'run_check', arguments: {} });
  assert.deepEqual(steps, [
    { kind: 'tool_call', id: 'one', name: 'read_file', input: '{"path":"a.txt"}' },
    { kind: 'tool_result', id: 'one', bytes: Buffer.byteLength(JSON.stringify(read.ok ? read.value : null)), failed: false },
    { kind: 'tool_call', id: 'two', name: 'run_check', input: '{}' },
    { kind: 'tool_result', id: 'two', bytes: Buffer.byteLength('The call does not permit that tool.'), failed: true },
  ]);
  // What the tool returned is not in the way.
  assert.equal(JSON.stringify(steps).includes('text of the file'), false);
  await broker.close();
});
