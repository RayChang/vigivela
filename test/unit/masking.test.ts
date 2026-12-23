// What is taken out of the words of a program before they are repeated or kept, and that it takes no long time: the
// service does nothing else while it masks, and a program can print a long text with no space in it.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { masked, maskedError } from '../../src/executor/masking.ts';
import { masked as maskedWithKey } from '../../src/executor/model-api.ts';
import { renewalEventPayload } from '../../src/store/login-holds.ts';

// The words of a renewal that failed, as its event keeps them (cut at 300 characters).
const excerpt = (words: string): string | null => renewalEventPayload({ outcome: 'failed', programVersion: null, loginChanged: false, durationMs: 1, stderr: words }).stderrExcerpt;

// Every text of up to `most` pieces.
function* texts(pieces: readonly string[], most: number, start = ''): Generator<string> {
  yield start;
  if (most > 0) for (const piece of pieces) yield* texts(pieces, most - 1, start + piece);
}

test('an address, a bearer token and a key are taken out, also where they stand next to each other', () => {
  assert.equal(masked('mail someone@example.invalid, or x+y@a.b.example.invalid.'), 'mail <address>, or <address>.');
  assert.equal(masked('a@b.com1x@c.com'), '<address><address>', 'the second begins where the first ends');
  assert.equal(masked('no address: a@b, @b.com, a@b.c, 50% off'), 'no address: a@b, @b.com, a@b.c, 50% off');
  assert.equal(masked('Bearer abc.def and sk-abcdef123456'), 'Bearer <key> and <key>');
});

// Made up, in the shapes the providers' tokens have.
const JWT = 'eyJhbGciOiJub25lIn0.eyJzdWIiOiJtYWRlLXVwIn0.c2lnbmF0dXJlLW1hZGUtdXA';
const OPAQUE = 'rt_Zk3vQ9xLm2Tn7Wb4Hs8Yc1Jd6Rf5Pg0Ka';

test('a signed token is taken out wherever a text is kept, without "Bearer" before it', () => {
  assert.equal(masked(`the token ${JWT}, it says, has expired`), 'the token <key>, it says, has expired');
  assert.equal(masked(`{"access_token":"${JWT}"}`), '{"access_token":"<key>"}');
  assert.equal(masked('eyJ alone, and keyJar.get(name).value'), 'eyJ alone, and keyJar.get(name).value');
});

test('a provider\'s error is kept without a key of any shape, and with what a person needs of it', () => {
  assert.equal(maskedError(`refresh token ${OPAQUE} was revoked`), 'refresh token <key> was revoked');
  assert.equal(maskedError('Incorrect API key provided: 0a1b2c3d4e5f60718293a4b5c6d7e8f9.'), 'Incorrect API key provided: <key>.');
  assert.equal(maskedError(`{"refresh_token":"${OPAQUE}","id_token":"${JWT}"}`), '{"refresh_token":"<key>","id_token":"<key>"}');
  assert.equal(maskedError(`authorization: bearer ${OPAQUE}`), 'authorization: bearer <key>');
  assert.equal(maskedError('Bearer abc.def, sk-abcdef123456, someone@example.invalid'), 'Bearer <key> <key>, <address>');
  for (const told of [
    'request id: 3f2b8c1e-9d47-4a6b-8e21-5c7d9a0b1f34',
    '(req_0a1b2c3d4e5f60718293a4b5c6d7e8f9)',
    'the model claude-sonnet-4-5-20250929-with-a-longer-name is not in the plan',
    'no login at /home/someone/.config/a-directory-with-a-long-name-of-words/auth.json',
    'https://api.example.invalid/v1/organization/usage?limit=5-hour',
  ]) assert.equal(maskedError(told), told);
  // The rule for every text leaves such a run alone: it may be the digest of a file.
  assert.equal(masked('0a1b2c3d4e5f60718293a4b5c6d7e8f9'), '0a1b2c3d4e5f60718293a4b5c6d7e8f9');
});

test('the rule for an address takes out exactly what the plain pattern does, for every short text', () => {
  const plain = (words: string): string => words.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<address>');
  let changed = 0;
  for (const words of texts(['a', '1', '.', '@', 'a.co', ' ', '%'], 6)) {
    const expected = plain(words);
    if (expected !== words) changed += 1;
    if (masked(words) !== expected) assert.equal(masked(words), expected, JSON.stringify(words));
  }
  assert.ok(changed > 1_000, `${changed} of the texts hold an address`);
});

test('the rule for a token in a renewal\'s words takes out exactly what the plain pattern does, for every short text', () => {
  const plain = (words: string): string => words.replace(/\b[A-Za-z0-9_-]{16,}(?:\.[A-Za-z0-9_-]{2,})+/g, '<token>').replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, '<token>');
  let changed = 0;
  for (const inner of texts(['a', '-', '.', 'b'.repeat(15), '.cc', ' ', '+'], 6)) {
    const words = `[${inner}]`;
    const expected = plain(words);
    if (expected !== words) changed += 1;
    if (excerpt(words) !== expected) assert.equal(excerpt(words), expected, JSON.stringify(words));
  }
  assert.ok(changed > 1_000, `${changed} of the texts hold a token`);
});

test('a long text with no space in it is masked at once, whatever it is made of', () => {
  const LONG = 40_000;
  const shapes: Array<[string, string]> = [
    ['letters', 'a'], ['letters and dashes', 'a-'], ['letters and dots', 'a.'], ['at signs', 'a@'], ['percent signs', '%'], ['the start of a key', 'sk-'], ['short keys', 'sk-a '], ['bearer', 'Bearer '], ['the start of a signed token', 'eyJ-'], ['signed tokens', 'eyJa.'], ['long runs', `${'a1'.repeat(16)} `], ['base64', 'aB3+/'], ['short segments', 'aaaaaaaaaaaaaaaa.b'],
  ];
  const all: Array<[string, string]> = [
    ...shapes.map(([name, piece]): [string, string] => [name, piece.repeat(Math.ceil(LONG / piece.length))]),
    ['an address that never ends', `a@${'a.'.repeat(LONG / 2)}`],
    ['spaces after bearer', `Bearer${' '.repeat(LONG)}`],
  ];
  const slow: string[] = [];
  for (const [rule, run] of [['program', masked], ['error', maskedError], ['model API', (words: string) => maskedWithKey(words, 'KEY')], ['renewal', excerpt]] as const) {
    for (const [name, words] of all) {
      const at = performance.now();
      run(words);
      const took = performance.now() - at;
      if (took > 1_000) slow.push(`${rule}, ${name}: ${Math.round(took)} ms`);
    }
  }
  assert.deepEqual(slow, []);
});
