// What the client takes for "no service here", after which it starts one. On Linux, Bun reports a connection the kernel
// refused for want of permission as ENOENT, the code of a socket that is not there (Bun 1.3.11); on a Mac it reports it as
// a failure of its own (Bun 1.4.5). Either way a process that may not reach the service must not take that for a missing
// service and start one of its own beside it.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, symlinkSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { trialUnsettled } from '../../src/cli/setup.ts';
import { whyAway } from '../../src/cli/wait.ts';
import { probe, rpc, ServiceUnreachable } from '../../src/client/client.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import type { VigivelaPaths } from '../../src/core/paths.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';

const servers: Server[] = [];
const locked: string[] = [];

afterEach(async () => {
  for (const path of locked.splice(0)) chmodSync(path, 0o700);
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((resolve) => s.close(() => resolve()))));
  await cleanup();
});

const pathsAt = (socketPath: string, stateDir: string): VigivelaPaths => ({ socketPath, stateDir }) as VigivelaPaths;

async function listening(socketPath: string): Promise<void> {
  const server = createServer((c) => c.end());
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(socketPath, () => resolve()));
}

const asRoot = process.getuid?.() === 0;

test('a service that does not answer in time is said to be late, not to have closed the connection', async () => {
  const socketPath = join(await makeTempDir('vgv-reach-'), 'vigivela.sock');
  const server = createServer((c) => c.resume());
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(socketPath, () => resolve()));
  await assert.rejects(rpc(socketPath, 'health', {}, 50), /did not answer within 50 ms/);
});

test('no socket at the path is no service, and the client may start one', async () => {
  const dir = await makeTempDir('vgv-reach-');
  assert.equal(await probe(pathsAt(join(dir, 'vigivela.sock'), dir)), undefined);
});

test('a socket left by a service that ended is no service, and the client may start one', async () => {
  const dir = await makeTempDir('vgv-reach-');
  const socketPath = join(dir, 'vigivela.sock');
  const listener = Bun.spawn([process.execPath, '-e', `require('node:net').createServer(() => {}).listen(${JSON.stringify(socketPath)})`], { stdout: 'ignore', stderr: 'ignore' });
  await waitFor('the listener', async () => (existsSync(socketPath) ? true : undefined), 5000);
  listener.kill('SIGKILL');
  await listener.exited;
  assert.equal(existsSync(socketPath), true, 'the socket is left behind');
  assert.equal(await probe(pathsAt(socketPath, dir)), undefined);
});

test('a link at the place of the socket to nothing is no service, and the client may start one', async () => {
  const dir = await makeTempDir('vgv-reach-');
  const socketPath = join(dir, 'vigivela.sock');
  symlinkSync(join(dir, 'gone.sock'), socketPath);
  assert.equal(await probe(pathsAt(socketPath, dir)), undefined);
});

test.skipIf(asRoot)('a socket in a directory this process may not enter is not taken for no service', async () => {
  const dir = await makeTempDir('vgv-reach-');
  const run = join(dir, 'run');
  mkdirSync(run, { mode: 0o700 });
  const socketPath = join(run, 'vigivela.sock');
  await listening(socketPath);
  chmodSync(run, 0o000);
  locked.push(run);
  await assert.rejects(probe(pathsAt(socketPath, dir)), (error: Error) => error.name !== 'ServiceUnreachable');
});

test.skipIf(asRoot)('a socket this process may not connect to is not taken for no service', async () => {
  const dir = await makeTempDir('vgv-reach-');
  const socketPath = join(dir, 'vigivela.sock');
  await listening(socketPath);
  chmodSync(socketPath, 0o000);
  await assert.rejects(probe(pathsAt(socketPath, dir)), (error: Error) => error.name !== 'ServiceUnreachable');
});

// `vigivela wait` goes on while the service is away, as it may be restarted. A fault of the wait itself never passes by
// that, and was told as "The service has not answered for 30 seconds".
test('the wait takes for an absent service only what the connection says, and tells a fault of its own as one', () => {
  const reset = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  for (const away of [new ServiceUnreachable('/run/v.sock', 'ENOENT'), new VigivelaError('service_unavailable', 'The service did not answer within 50 ms.'), reset]) assert.equal(whyAway(away), away.message);
  const refused = new VigivelaError('project_not_registered', 'no project');
  assert.throws(() => whyAway(refused), (error) => error === refused, 'the service answered: its refusal ends the wait as it is');
  for (const own of [new TypeError('list.orders is undefined'), Object.assign(new TypeError('bad argument'), { code: 'ERR_INVALID_ARG_TYPE' }), 'thrown words']) {
    assert.throws(() => whyAway(own), (error: unknown) => error instanceof VigivelaError && error.code === 'internal' && /fault of its own, not of the service/.test(error.message) && error.message.includes(own instanceof Error ? own.message : own));
  }
});

test('a trial of the owner\'s program whose answer did not come says that the program may still be set', () => {
  const late = trialUnsettled(new VigivelaError('service_unavailable', 'The service did not answer within 40000 ms.'));
  assert.ok(late instanceof VigivelaError && late.code === 'service_unavailable');
  assert.match(late.message, /^The service did not answer within 40000 ms\. Whether the program is set now is not known/);
  const failed = new VigivelaError('notify_failed', 'The trial failed.');
  assert.equal(trialUnsettled(failed), failed, 'an answer that came is told as it is');
});
