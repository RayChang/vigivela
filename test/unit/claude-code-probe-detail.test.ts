import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { probeClaudeCode } from '../../src/executor/claude-code.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

test('when the program is not logged in, the detail points to vigivela login and not to a login of the owner', async () => {
  const dir = await makeTempDir('vgv-cc-detail-');
  const path = join(dir, 'claude');
  await writeFile(path, `#!/bin/sh\ncase "$1" in --version) echo "2.1.346 (Claude Code)";; auth) echo '{"loggedIn":false}'; exit 1;; esac\n`);
  await chmod(path, 0o755);
  const host = await probeClaudeCode({ PATH: '/usr/bin:/bin', HOME: dir, VIGIVELA_CLAUDE: path });
  assert.equal(host.status, 'login_required');
  const detail = host.detail ?? '';
  assert.match(detail, /vigivela login/);
  assert.match(detail, /Vigivela's own login/);
  assert.equal(detail.includes('as that user'), false, detail);
  assert.equal(detail.includes('(/login)'), false, detail);
});

test('when the program is logged in but not in a file, the detail points to vigivela login and proposes neither another executor nor a run without the wall', async () => {
  const dir = await makeTempDir('vgv-cc-detail-');
  const path = join(dir, 'claude');
  await writeFile(path, `#!/bin/sh\ncase "$1" in --version) echo "2.1.346 (Claude Code)";; auth) echo '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}';; esac\n`);
  await chmod(path, 0o755);
  // The Mac wall asks for a login that is a file: after "vigivela logout" the program can still name the owner's own, in the keychain.
  const host = await probeClaudeCode({ PATH: '/usr/bin:/bin', HOME: dir, CLAUDE_CONFIG_DIR: join(dir, 'login'), VIGIVELA_CLAUDE: path }, undefined, { loginAsFile: true });
  assert.equal(host.status, 'login_required');
  const detail = host.detail ?? '';
  assert.match(detail, /run "vigivela login" to sign in/);
  assert.match(detail, /keychain/, 'setup reads this word: the sign-in is not started again and again');
  assert.doesNotMatch(detail, /model-api|model API|VIGIVELA_WALL/);
});
