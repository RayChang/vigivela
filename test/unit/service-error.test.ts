// The sentence an order keeps when an error inside the service stopped it twice.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { serviceErrorReason } from '../../src/engine/claims.ts';

test('the reason names the step and the first line of the error', () => {
  assert.equal(serviceErrorReason('intake', new Error('ENOSPC: no space left on device, write\n    at somewhere')), "An error inside Vigivela stopped the drafting of the work order twice (ENOSPC: no space left on device, write). The service's log has the particulars.");
  assert.equal(serviceErrorReason('execute', new Error('  disk I/O error  ')), "An error inside Vigivela stopped the work twice (disk I/O error). The service's log has the particulars.");
  assert.equal(serviceErrorReason('review', 'a text that was thrown'), "An error inside Vigivela stopped the review of the result twice (a text that was thrown). The service's log has the particulars.");
  assert.equal(serviceErrorReason('review', new Error('')), "An error inside Vigivela stopped the review of the result twice. The service's log has the particulars.");
});

test('a key and an address in the error are masked, and a long text is cut', () => {
  const key = `sk-${'a1b2c3d4'.repeat(3)}`;
  const reason = serviceErrorReason('execute', new Error(`refused for someone@example.com with ${key}`));
  assert.ok(!reason.includes(key) && !reason.includes('someone@example.com'), reason);
  assert.match(reason, /refused for <address> with <key>/);
  const long = serviceErrorReason('execute', new Error('x'.repeat(5_000)));
  assert.ok(long.length < 450, String(long.length));
  assert.match(long, /x…\)\. The service's log/);
  // A key that the cut would have split is masked before it is cut.
  const split = serviceErrorReason('execute', new Error(`${'y'.repeat(290)} ${key}`));
  assert.doesNotMatch(split, /sk-/);
});
