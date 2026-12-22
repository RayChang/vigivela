// The times a drill may shorten (src/core/test-times.ts): the product keeps its own unless the scripted test executor or
// the test stand-in of Claude Code is named as well, and a setting that is not understood is refused.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { waitTimes } from '../../src/cli/wait.ts';
import { isStandIn, testTimes } from '../../src/core/test-times.ts';
import { renewalLimitMs, secondTryMs } from '../../src/engine/engine.ts';
import { callLimitSeconds } from '../../src/executor/claude-code.ts';
import { noticeTimes } from '../../src/service/notices.ts';
import { tryoutLimitSeconds } from '../../src/service/tryout.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const EXECUTOR = { VIGIVELA_TEST_EXECUTOR: '/nowhere/script.json' };
const ALL = 'notice_look_ms=100,notice_limit_ms=2000,wait_look_ms=50,wait_gone_ms=1500,second_try_ms=200,renewal_limit_ms=2000,call_limit_ms=300';

// These are what drill-notify and drill-wait checked by sitting them out: a notice is looked for every 5 seconds, the
// owner's program has 15 seconds, and `vigivela wait` asks every 2 seconds and goes on for 30 without an answer, so
// that a restart of the service has time to finish. drill-service-error sat out the 5 seconds before the second try
// after an error nobody foresaw; one of its drills still does (a service stopped before the second try).
test('without a test setting the product keeps its times: 5 and 15 seconds for the notices, 2 and 30 for vigivela wait, 5 for the second try, the renewal\'s own limit', () => {
  for (const env of [{}, EXECUTOR]) {
    assert.deepEqual(noticeTimes(env), { lookEveryMs: 5_000, limitMs: 15_000 });
    assert.deepEqual(waitTimes(env), { lookEveryMs: 2_000, goneAfterMs: 30_000 });
    assert.equal(secondTryMs(env), 5_000);
    assert.equal(renewalLimitMs(60, env), 60_000);
    assert.equal(callLimitSeconds(600, env), 600);
  }
});

test('the test times are honored only together with the scripted test executor', () => {
  for (const env of [{ VIGIVELA_TEST_TIMES: ALL }, { VIGIVELA_TEST_TIMES: ALL, VIGIVELA_TEST_EXECUTOR: '' }]) {
    assert.deepEqual(noticeTimes(env), { lookEveryMs: 5_000, limitMs: 15_000 });
    assert.deepEqual(waitTimes(env), { lookEveryMs: 2_000, goneAfterMs: 30_000 });
    assert.equal(secondTryMs(env), 5_000);
    assert.equal(renewalLimitMs(60, env), 60_000);
    assert.equal(callLimitSeconds(3, env), 3);
  }
  assert.deepEqual(noticeTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), { lookEveryMs: 100, limitMs: 2_000 });
  assert.equal(secondTryMs({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), 200);
  assert.equal(renewalLimitMs(60, { ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), 2_000);
  assert.deepEqual(waitTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), { lookEveryMs: 50, goneAfterMs: 1_500 });
  // A time that is not set keeps the product's.
  assert.deepEqual(waitTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: 'wait_gone_ms=1500' }), { lookEveryMs: 2_000, goneAfterMs: 1_500 });
});

// The renewal drill runs the real adapter of Claude Code against its stand-in, a program with a `script.json` beside it,
// and cannot name the scripted executor: a service that names it works every project with it.
test('the test times are honored with the stand-in of Claude Code too, and with neither it nor the scripted executor named the gate stays shut', async () => {
  const dir = await makeTempDir('vgv-stand-in-');
  const program = join(dir, 'claude');
  writeFileSync(program, '#!/bin/sh\n');
  const times = { VIGIVELA_TEST_TIMES: ALL };
  // No stand-in: nothing named, an empty name, a name that is not absolute, a program with no script beside it.
  for (const env of [times, { ...times, VIGIVELA_CLAUDE: '' }, { ...times, VIGIVELA_CLAUDE: 'claude' }, { ...times, VIGIVELA_CLAUDE: program }]) {
    assert.equal(isStandIn(env), false, JSON.stringify(env));
    assert.deepEqual(testTimes(env), {}, JSON.stringify(env));
    assert.deepEqual(noticeTimes(env), { lookEveryMs: 5_000, limitMs: 15_000 });
    assert.equal(secondTryMs(env), 5_000);
    assert.equal(renewalLimitMs(60, env), 60_000);
    assert.equal(callLimitSeconds(3, env), 3);
  }
  writeFileSync(join(dir, 'script.json'), '{}\n');
  const standIn = { ...times, VIGIVELA_CLAUDE: program };
  assert.equal(isStandIn(standIn), true);
  assert.equal(testTimes(standIn).renewal_limit_ms, 2_000);
  assert.equal(secondTryMs(standIn), 200);
  // The renewal stops at the smaller of the request's limit and the drill's.
  assert.equal(renewalLimitMs(60, standIn), 2_000);
  assert.equal(renewalLimitMs(1, standIn), 1_000);
  // A call of Claude Code, whether work, a role, a judgment or a try-out, stops at the smaller of the executor's limit
  // and the drill's, in seconds, so that a drill shows the limit without sitting out whole seconds of it.
  assert.equal(callLimitSeconds(3, standIn), 0.3);
  assert.equal(callLimitSeconds(0.1, standIn), 0.1);
  // A try-out takes its limit from the candidate, at most 120 seconds; for Claude Code the drill's limit applies there too,
  // and not to another executor, whose calls this test time does not name.
  assert.equal(tryoutLimitSeconds({ executor: 'claude-code', callTimeoutSeconds: 2 }, standIn), 0.3);
  assert.equal(tryoutLimitSeconds({ executor: 'claude-code', callTimeoutSeconds: 600 }, {}), 120);
  assert.equal(tryoutLimitSeconds({ executor: 'claude-code', callTimeoutSeconds: 2 }, {}), 2);
  assert.equal(tryoutLimitSeconds({ executor: 'model-api', callTimeoutSeconds: 2 }, standIn), 2);
  // Not absolute: the same program named by a relative path does not open the gate.
  assert.equal(isStandIn({ ...times, VIGIVELA_CLAUDE: 'claude' }), false);
  assert.throws(() => testTimes({ ...standIn, VIGIVELA_TEST_TIMES: 'renewal_limit=2000' }), /Unknown test time/);
});

test('an unknown time, or one that is not a whole number of milliseconds above 0, is refused', () => {
  for (const bad of ['notice_look=100', 'wait_gone_ms', 'wait_gone_ms=', 'wait_gone_ms=0', 'wait_gone_ms=-5', 'wait_gone_ms=1.5', 'wait_gone_ms=2s', 'wait_gone_ms=1=2', 'wait_gone_ms=1e3', 'wait_gone_ms= 100']) {
    assert.throws(() => testTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: bad }), /test time/, bad);
  }
});
