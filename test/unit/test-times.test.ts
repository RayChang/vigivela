// The times a drill may shorten (src/core/test-times.ts): the product keeps its own unless the scripted test executor is
// named as well, and a setting that is not understood is refused.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { waitTimes } from '../../src/cli/wait.ts';
import { testTimes } from '../../src/core/test-times.ts';
import { secondTryMs } from '../../src/engine/engine.ts';
import { noticeTimes } from '../../src/service/notices.ts';

const EXECUTOR = { VIGIVELA_TEST_EXECUTOR: '/nowhere/script.json' };
const ALL = 'notice_look_ms=100,notice_limit_ms=2000,wait_look_ms=50,wait_gone_ms=1500,second_try_ms=200';

// These are what drill-notify and drill-wait checked by sitting them out: a notice is looked for every 5 seconds, the
// owner's program has 15 seconds, and `vigivela wait` asks every 2 seconds and goes on for 30 without an answer, so
// that a restart of the service has time to finish. drill-service-error sat out the 5 seconds before the second try
// after an error nobody foresaw; one of its drills still does (a service stopped before the second try).
test('without a test setting the product keeps its times: 5 and 15 seconds for the notices, 2 and 30 for vigivela wait, 5 for the second try', () => {
  for (const env of [{}, EXECUTOR]) {
    assert.deepEqual(noticeTimes(env), { lookEveryMs: 5_000, limitMs: 15_000 });
    assert.deepEqual(waitTimes(env), { lookEveryMs: 2_000, goneAfterMs: 30_000 });
    assert.equal(secondTryMs(env), 5_000);
  }
});

test('the test times are honored only together with the scripted test executor', () => {
  for (const env of [{ VIGIVELA_TEST_TIMES: ALL }, { VIGIVELA_TEST_TIMES: ALL, VIGIVELA_TEST_EXECUTOR: '' }]) {
    assert.deepEqual(noticeTimes(env), { lookEveryMs: 5_000, limitMs: 15_000 });
    assert.deepEqual(waitTimes(env), { lookEveryMs: 2_000, goneAfterMs: 30_000 });
    assert.equal(secondTryMs(env), 5_000);
  }
  assert.deepEqual(noticeTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), { lookEveryMs: 100, limitMs: 2_000 });
  assert.equal(secondTryMs({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), 200);
  assert.deepEqual(waitTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: ALL }), { lookEveryMs: 50, goneAfterMs: 1_500 });
  // A time that is not set keeps the product's.
  assert.deepEqual(waitTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: 'wait_gone_ms=1500' }), { lookEveryMs: 2_000, goneAfterMs: 1_500 });
});

test('an unknown time, or one that is not a whole number of milliseconds above 0, is refused', () => {
  for (const bad of ['notice_look=100', 'wait_gone_ms', 'wait_gone_ms=', 'wait_gone_ms=0', 'wait_gone_ms=-5', 'wait_gone_ms=1.5', 'wait_gone_ms=2s', 'wait_gone_ms=1=2', 'wait_gone_ms=1e3', 'wait_gone_ms= 100']) {
    assert.throws(() => testTimes({ ...EXECUTOR, VIGIVELA_TEST_TIMES: bad }), /test time/, bad);
  }
});
