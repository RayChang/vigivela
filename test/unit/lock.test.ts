// The single-instance lock of the service, between processes: who gets it,
// who is kept out, and what happens when the holder dies or lets go.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { type Subprocess, spawn } from 'bun';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { VigivelaError } from '../../src/core/errors.ts';
import { acquireServiceLock, type ServiceLock } from '../../src/service/lock.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

type Mode = 'shared' | 'immediate' | 'exclusive';

const children: Subprocess[] = [];
const locks: ServiceLock[] = [];

afterEach(async () => {
  for (const lock of locks.splice(0)) lock.release();
  for (const child of children.splice(0)) {
    child.kill('SIGKILL');
    await child.exited;
  }
  await cleanup();
});

// Another service in its own process; resolves with what it got, `held` or `refused`.
async function holder(dir: string, path: string, mode: Mode): Promise<{ result: string; child: Subprocess }> {
  const ready = join(dir, `ready-${children.length}`);
  const child = spawn([process.execPath, 'test/helpers/lock-holder.ts', path, mode, ready], { stdin: 'pipe', stdout: 'ignore', stderr: 'inherit' });
  children.push(child);
  const result = await waitFor('the lock holder to report', async () => {
    try {
      return readFileSync(ready, 'utf8') || undefined;
    } catch {
      return undefined;
    }
  }, 20_000);
  return { result, child };
}

function take(path: string): ServiceLock {
  const lock = acquireServiceLock(path);
  locks.push(lock);
  return lock;
}

async function lockPath(): Promise<{ dir: string; path: string }> {
  const dir = await makeTempDir('vgv-lock-');
  return { dir, path: join(dir, 'service.lock') };
}

test('a service takes the lock although another process holds only a shared lock on it', async () => {
  const { dir, path } = await lockPath();
  assert.equal((await holder(dir, path, 'shared')).result, 'held');
  take(path);
});

for (const mode of ['immediate', 'exclusive'] as const) {
  test(`a second service is refused at once while another process holds the lock (${mode})`, async () => {
    const { dir, path } = await lockPath();
    assert.equal((await holder(dir, path, mode)).result, 'held');
    assert.throws(
      () => acquireServiceLock(path),
      (error: unknown) => error instanceof VigivelaError && error.code === 'service_already_running' && /already holds/.test(error.message),
    );
  });
}

for (const mode of ['exclusive', 'immediate'] as const) {
  test(`a service of the ${mode} build is kept out while this process holds the lock`, async () => {
    const { dir, path } = await lockPath();
    take(path);
    assert.equal((await holder(dir, path, mode)).result, 'refused');
  });
}

test('a holder that is killed leaves no lock behind', async () => {
  const { dir, path } = await lockPath();
  const { result, child } = await holder(dir, path, 'immediate');
  assert.equal(result, 'held');
  child.kill('SIGKILL');
  await child.exited;
  take(path);
});

test('release gives the lock back', async () => {
  const { dir, path } = await lockPath();
  const first = take(path);
  first.release();
  locks.splice(locks.indexOf(first), 1);
  const second = take(path);
  second.release();
  locks.splice(locks.indexOf(second), 1);
  assert.equal((await holder(dir, path, 'immediate')).result, 'held');
});
