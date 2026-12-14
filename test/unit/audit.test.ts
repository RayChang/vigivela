// The sampled audit (J14): the marking is whole-number arithmetic, and the
// share is a policy rule from 0 to 1.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { isMarkedForAudit, shareInTenThousandths } from '../../src/engine/audit.ts';
import { parsePolicyValue, PolicyFileError } from '../../src/project/policy-file.ts';

const markedOf = (share: number, orders: number): number[] => {
  const tenThousandths = shareInTenThousandths(share);
  const marked: number[] = [];
  for (let n = 1; n <= orders; n++) if (isMarkedForAudit(n, tenThousandths)) marked.push(n);
  return marked;
};

test('the share is taken in ten-thousandths, rounded once', () => {
  assert.equal(shareInTenThousandths(0.57), 5700);
  assert.equal(shareInTenThousandths(0.07), 700);
  assert.equal(shareInTenThousandths(0.0001), 1);
  assert.equal(shareInTenThousandths(0.2), 2000);
  assert.equal(shareInTenThousandths(1), 10_000);
  assert.equal(shareInTenThousandths(0), 0);
});

test('with a share of 0 nothing is marked, with 1 every order is, with 0.2 every fifth', () => {
  assert.deepEqual(markedOf(0, 100), []);
  assert.deepEqual(markedOf(1, 5), [1, 2, 3, 4, 5]);
  assert.deepEqual(markedOf(0.2, 20), [5, 10, 15, 20]);
});

test('over 100 orders exactly floor(100 x share) are marked, also where binary fractions go wrong (0.57, 0.07, 0.0001)', () => {
  assert.equal(markedOf(0.57, 100).length, 57);
  assert.equal(markedOf(0.07, 100).length, 7);
  assert.equal(markedOf(0.0001, 10_000).length, 1);
  assert.deepEqual(markedOf(0.0001, 10_000), [10_000]);
  // 0.07 x 100 is 7.000000000000001 in binary floating point; 0.57 x 100 is 56.99999999999999.
  assert.equal(markedOf(0.57, 100).at(-1), 100);
  // Every share of up to four decimals marks floor(n x share) of the first n orders, for every n up to 200.
  for (let tenThousandths = 0; tenThousandths <= 10_000; tenThousandths += 7) {
    const share = tenThousandths / 10_000;
    const marked = markedOf(share, 200);
    for (const n of [1, 10, 57, 100, 200]) {
      assert.equal(marked.filter((m) => m <= n).length, Math.floor((n * tenThousandths) / 10_000), `${share} over ${n}`);
    }
  }
});

test('a count or a share out of range is refused', () => {
  assert.throws(() => isMarkedForAudit(0, 100), RangeError);
  assert.throws(() => isMarkedForAudit(1.5, 100), RangeError);
  assert.throws(() => isMarkedForAudit(1, -1), RangeError);
  assert.throws(() => isMarkedForAudit(1, 10_001), RangeError);
});

test('acceptance.auditSample is a number from 0 to 1, default 0; anything else is refused', () => {
  assert.equal(parsePolicyValue({ schemaVersion: 1 }).acceptance.auditSample, 0);
  assert.equal(parsePolicyValue({ schemaVersion: 1, acceptance: { auditSample: 0.2 } }).acceptance.auditSample, 0.2);
  assert.equal(parsePolicyValue({ schemaVersion: 1, acceptance: { auditSample: 1 } }).acceptance.auditSample, 1);
  for (const bad of [-0.1, 1.01, 2, '0.5', null, Number.NaN, Number.POSITIVE_INFINITY, true]) {
    assert.throws(() => parsePolicyValue({ schemaVersion: 1, acceptance: { auditSample: bad } }), (e: unknown) => e instanceof PolicyFileError && /acceptance\.auditSample must be a number from 0 to 1/.test(e.message), String(bad));
  }
});
