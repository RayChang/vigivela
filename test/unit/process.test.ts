// Executor processes: stopping one stops its whole process group, and a record
// whose start time does not match the running process (a reused PID) is never
// signalled.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRunning, startChild, startToken, stopGroup } from '../../src/executor/process.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

const started: number[] = [];
afterEach(async () => {
  for (const pid of started.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  await cleanup();
});

test('stopping a recorded process stops its group; a record with another start time is left alone', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', 'sleep 30 & echo $! > grandchild; wait'], { cwd: dir, env: process.env }, new Date().toISOString());
  started.push(child.record.pid);
  assert.equal(child.record.pgid, child.record.pid, 'the child leads its own process group');
  assert.ok(child.record.startToken, 'the start time is recorded');
  assert.equal(child.record.executable, '/bin/sh', 'only the executable is recorded, not its arguments');
  const grandchild = await waitFor('the grandchild PID', async () => {
    const text = readFileSync(join(dir, 'grandchild'), 'utf8').trim();
    return text === '' ? undefined : Number(text);
  });

  const impostor = { ...child.record, startToken: 'not-this-process' };
  assert.equal(isRunning(impostor), false);
  assert.equal(await stopGroup(impostor), true);
  assert.ok(isRunning(child.record), 'a PID with another start time was not signalled');
  assert.equal(isRunning({ ...child.record, startToken: null }), false, 'an unconfirmed identity is not ours');

  assert.equal(await stopGroup(child.record), true);
  const exit = await child.exited;
  assert.equal(exit.signal, 'SIGTERM');
  await waitFor('the grandchild to end', async () => (startToken(grandchild) === null ? true : undefined), 5_000);
});

test('a group whose leader has exited is still stopped through its remaining members', async () => {
  const dir = await makeTempDir('vgv-proc-');
  const child = startChild(['/bin/sh', '-c', 'sleep 30 >/dev/null 2>&1 & echo $! > grandchild'], { cwd: dir, env: process.env }, new Date().toISOString());
  started.push(child.record.pid);
  const grandchild = await waitFor('the grandchild PID', async () => {
    const text = readFileSync(join(dir, 'grandchild'), 'utf8').trim();
    return text === '' ? undefined : Number(text);
  });
  await child.exited;
  assert.equal(startToken(child.record.pid), null, 'the leader has exited');
  assert.ok(isRunning(child.record), 'its group still has a running member');
  assert.ok(isRunning({ ...child.record, startToken: null }), 'also when the leader exited before its start time was read');
  assert.equal(await stopGroup(child.record), true);
  await waitFor('the grandchild to end', async () => (startToken(grandchild) === null ? true : undefined), 5_000);
  assert.equal(isRunning(child.record), false);
});

test('a command that cannot start is refused', () => {
  assert.throws(() => startChild([], { cwd: '/', env: {} }, new Date().toISOString()), /needs a command/);
});
