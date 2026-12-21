// Version-only proof of the production staging path with the installed native
// executable. It has no account, login, logout, thread or turn operations.
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { resolvePaths } from '../../src/core/paths.ts';
import { codexOwnerPaths, stageNativeCodexPolicy } from '../../src/executor/codex-launch.ts';
import { detectWall, findProgram } from '../../src/engine/wall.ts';
import { bridgePrefix } from '../../test/helpers/wall.ts';

const paths = resolvePaths();
const hidden = [...codexOwnerPaths(process.env), join(homedir(), '.claude'), paths.stateDir, paths.runtimeDir];
const source = findProgram('codex', process.env.PATH);
if (source === null) throw new Error('The native Codex executable is unavailable.');
const native = realpathSync(source);
const facts = () => {
  const stat = lstatSync(native);
  return [stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeMs];
};
const before = facts();
const root = realpathSync(mkdtempSync('/tmp/vgv-codex-stage-proof-'));
let wall: Awaited<ReturnType<typeof detectWall>> | undefined;
try {
  wall = await detectWall({ mode: 'srt', read: bridgePrefix().join(':'), hidden, path: process.env.PATH, helperDir: join(root, 'wall'), log: () => {} });
  const policy = await stageNativeCodexPolicy(native, hidden, wall);
  try {
    assert.notEqual(policy.program, native);
    assert.deepEqual(facts(), before);
    console.log(`Pinned native staging: ${policy.version}; installed executable metadata unchanged.`);
  } finally { policy.release(); }
  assert.equal(existsSync(policy.program), false);
  console.log('Disposable executable removed.');
} finally {
  await wall?.close();
  rmSync(root, { recursive: true, force: true });
}
