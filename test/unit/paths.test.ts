// The length a socket path may have depends on the system: `sun_path` holds
// 108 bytes on Linux and 104 on macOS, each with the terminating NUL. A path
// the check lets through and the system refuses fails only when the service
// binds it, with a message that names no cause.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { VigivelaError } from '../../src/core/errors.ts';
import { maxSocketPathBytes, resolvePaths, type VigivelaPaths } from '../../src/core/paths.ts';

const SOCKET = '/vigivela.sock';
// A runtime directory whose socket path has exactly `bytes` bytes.
const runtimeFor = (bytes: number): string => `/${'r'.repeat(bytes - 1 - SOCKET.length)}`;
const pathsFor = (bytes: number, platform: NodeJS.Platform): VigivelaPaths => resolvePaths({ VIGIVELA_STATE_DIR: '/state', VIGIVELA_RUNTIME_DIR: runtimeFor(bytes) }, platform);

test('a socket path may have 103 bytes on macOS and 107 on Linux', () => {
  assert.equal(maxSocketPathBytes('darwin'), 103);
  assert.equal(maxSocketPathBytes('linux'), 107);
});

test('a socket path of 104 bytes is refused for macOS, with the limit and what to set, and taken for Linux', () => {
  assert.equal(Buffer.byteLength(pathsFor(104, 'linux').socketPath), 104);
  assert.throws(
    () => pathsFor(104, 'darwin'),
    (error: unknown) => error instanceof VigivelaError && error.code === 'usage' && /is longer than 103 bytes/.test(error.message) && /VIGIVELA_RUNTIME_DIR/.test(error.message),
  );
});

test('the longest path each system takes is taken, and one byte more is refused', () => {
  assert.equal(Buffer.byteLength(pathsFor(103, 'darwin').socketPath), 103);
  assert.equal(Buffer.byteLength(pathsFor(107, 'linux').socketPath), 107);
  assert.throws(() => pathsFor(108, 'linux'), /is longer than 107 bytes/);
});

// The tripwire of test/helpers/isolate-home.ts: what Vigivela finds by default lies in the run's own home.
test('a test finds its default places in a home of its own, not in the owner\'s', () => {
  const home = process.env.VIGIVELA_TEST_HOME ?? '';
  assert.ok(home !== '' && home === process.env.HOME, 'the preload set the home');
  const paths = resolvePaths();
  assert.ok(paths.stateDir.startsWith(`${home}/`), paths.stateDir);
  assert.ok(paths.socketPath.startsWith(`${home}/`) || paths.socketPath.startsWith('/tmp/'), paths.socketPath);
});
