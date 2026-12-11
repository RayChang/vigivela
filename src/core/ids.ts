import { randomBytes } from 'node:crypto';

// IDs are opaque strings. The brands keep a project ID from being passed where an
// order ID belongs; nothing outside this module should parse their contents.
export type ProjectId = string & { readonly __brand: 'ProjectId' };
export type OrderId = string & { readonly __brand: 'OrderId' };

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

// ULID layout: 48-bit millisecond time (10 chars) + 80 random bits (16 chars).
// Time first keeps IDs roughly sortable, which helps people scanning a list.
function ulid(now: number = Date.now()): string {
  let time = '';
  let t = now;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[t % 32] + time;
    t = Math.floor(t / 32);
  }
  const bytes = randomBytes(10);
  let bits = 0n;
  for (const byte of bytes) bits = (bits << 8n) | BigInt(byte);
  let random = '';
  for (let i = 0; i < 16; i++) {
    random = CROCKFORD[Number(bits & 31n)] + random;
    bits >>= 5n;
  }
  return time + random;
}

export function newProjectId(): ProjectId {
  return `prj_${ulid()}` as ProjectId;
}

export function newOrderId(): OrderId {
  return `ord_${ulid()}` as OrderId;
}

// IDs for engine records (questions, attempts, claims, reviews, ...): a short
// prefix names the kind, as in qst_..., att_..., clm_....
export function newId(prefix: string): string {
  return `${prefix}_${ulid()}`;
}

// Client-supplied IDs (order IDs typed by a person, request IDs from scripts) are
// opaque too. Bound their size and character set so they are safe to store and print.
const CLIENT_ID = /^[A-Za-z0-9_.:-]{1,128}$/;

export function isClientIdShape(value: string): boolean {
  return CLIENT_ID.test(value);
}
