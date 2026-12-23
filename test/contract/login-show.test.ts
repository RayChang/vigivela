// Contract: `login.show` answers where Vigivela's own login of Claude Code is kept and whether the place may be used
// (login renewal, task 6). A field may be added, never removed or renamed, without a new schema version.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION } from '../../src/core/contracts.ts';
import type { LoginShowResult } from '../../src/core/protocol.ts';
import { setupClaude, SUBSCRIPTION } from '../helpers/claude.ts';
import { cleanup } from '../helpers/harness.ts';
import { serviceRpc } from '../helpers/orders.ts';

afterEach(cleanup);

const KEYS = ['dir', 'ok', 'present', 'program', 'reason', 'schemaVersion', 'walled'];

test('login.show answers a record of this shape: the place, whether it is usable, whether a login is there, and the program', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, login: 'none', scenarios: [] }, {}, { wall: 'srt', choose: false });
  const own = join(d.sb.base, 'vigivela-claude', 'login');
  const none = (await serviceRpc<LoginShowResult>(d.sb, 'login.show', {}, { token: null })).body;
  assert.deepEqual(Object.keys(none).sort(), KEYS);
  assert.deepEqual([none.schemaVersion, none.ok, none.dir, none.reason, none.present, none.program, none.walled], [SCHEMA_VERSION, true, own, null, false, d.fake.program, true]);
  const codex = (await serviceRpc<LoginShowResult>(d.sb, 'login.show', { agent: 'codex-cli' }, { token: null })).body;
  assert.deepEqual([codex.ok, codex.dir, codex.present], [false, null, false]);
  // Codex is released; the sandbox names a Codex that does not exist (test/helpers/harness.ts).
  assert.match(codex.reason ?? '', /^VIGIVELA_CODEX names a path that is not a program the service can start\.$/);
  mkdirSync(own, { recursive: true });
  writeFileSync(join(own, '.credentials.json'), '{}\n');
  assert.equal((await serviceRpc<LoginShowResult>(d.sb, 'login.show', {}, { token: null })).body.present, true);
});

test('login.show answers the check\'s reason, and no directory, where the place is refused', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [] }, {}, { wall: 'srt', choose: false, env: { VIGIVELA_CLAUDE_LOGIN_DIR: 'relative/login' } });
  const refused = (await serviceRpc<LoginShowResult>(d.sb, 'login.show', {}, { token: null })).body;
  assert.deepEqual([refused.ok, refused.dir, refused.present], [false, null, false]);
  assert.match(refused.reason ?? '', /not an absolute path/);
});
