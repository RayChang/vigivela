// The sampled audit (J14): of the orders of a project that close with no
// person judging a criterion, an exact share is marked for a person to look at.
// Whole-number arithmetic only, so no share is off by one through binary fractions.

// The share in ten-thousandths, rounded once (when the policy is read). The policy file
// refuses a share with more than four decimals, so the rounding only removes the binary error.
export function shareInTenThousandths(share: number): number {
  return Math.round(share * 10_000);
}

// floor(n × share), the share in ten-thousandths: integers throughout.
function floorOf(n: number, tenThousandths: number): number {
  const product = n * tenThousandths;
  return (product - (product % 10_000)) / 10_000;
}

// Whether the `n`-th counted order of a project (this one included) is marked:
// `floor(n × share)` is greater than `floor((n − 1) × share)`.
export function isMarkedForAudit(n: number, tenThousandths: number): boolean {
  if (!Number.isInteger(n) || n < 1 || !Number.isInteger(tenThousandths) || tenThousandths < 0 || tenThousandths > 10_000) {
    throw new RangeError('The audit count must be a whole number from 1, and the share a whole number of ten-thousandths from 0 to 10000.');
  }
  return floorOf(n, tenThousandths) > floorOf(n - 1, tenThousandths);
}
