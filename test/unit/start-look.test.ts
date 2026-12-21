// A start asks the program of Claude Code for its version (src/service/server.ts, `lookAtPrograms`). The look must end
// at its limit whatever the program does: a start waits on it before the socket listens.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { lookAtPrograms } from '../../src/service/server.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

let lingering: number | null = null;
afterEach(async () => {
  if (lingering !== null) {
    try {
      process.kill(lingering, 'SIGKILL');
    } catch {
      // Already gone.
    }
    lingering = null;
  }
  await cleanup();
});

async function standIn(body: string): Promise<string> {
  const dir = await makeTempDir('start-look-');
  const program = join(dir, 'claude');
  writeFileSync(program, `#!/bin/sh\n${body}\n`);
  chmodSync(program, 0o755);
  return program;
}

test('a program that answers is recorded with its version', async () => {
  const program = await standIn('echo "9.9.9 (Claude Code)"');
  const [claude] = await lookAtPrograms({ VIGIVELA_CLAUDE: program }, {}, true, 2000);
  assert.deepEqual(claude && { version: claude.version, detail: claude.detail }, { version: '9.9.9', detail: null });
});

test('a program that ignores the stop signal, and a child of it that keeps its output open, hold the start no longer than the limit', async () => {
  const pidFile = join(await makeTempDir('start-look-pid-'), 'pid');
  const program = await standIn(`trap '' TERM\nsleep 30 &\necho $! > '${pidFile}'\nwait`);
  const started = Date.now();
  const [claude] = await lookAtPrograms({ VIGIVELA_CLAUDE: program }, {}, true, 300);
  const took = Date.now() - started;
  lingering = Number(readFileSync(pidFile, 'utf8').trim()) || null;
  assert.deepEqual(claude && { version: claude.version, detail: claude.detail }, { version: null, detail: 'no answer within 0.3 s' });
  assert.ok(took < 2000, `the look took ${took} ms`);
});
