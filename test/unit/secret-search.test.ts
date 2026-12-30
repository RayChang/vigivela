// A secret in what an order would send: found by its value or its shape, told by its place and never by its value; and
// what only looks like one lets the order go.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { envValues, foundWords, searchPatch, searchText, withoutSecrets } from '../../src/engine/secret-search.ts';

// Built here, so that no file of the repository has the shape of a key.
const of = (start: string, length: number, body = 'aB3dE5gH7j'): string => start + body.repeat(Math.ceil(length / body.length)).slice(0, length);

const patch = (path: string, ...added: string[]): string => `diff --git a/${path} b/${path}\nindex 1..2 100644\n--- a/${path}\n+++ b/${path}\n@@ -3,1 +4,${added.length} @@ x\n-old\n${added.map((l) => `+${l}`).join('\n')}\n`;

test('what has the shape of a key is found in an added line, with its place and without its value', () => {
  const shapes: [string, string][] = [
    [`-----BEGIN ${'OPENSSH PRIVATE'} KEY-----`, 'a private key'],
    [`AKIA${'ABCDEFGH12345678'}`, 'an access key of AWS'],
    [of('ghp_', 36), 'a token of GitHub'],
    [of('github_pat_', 60), 'a token of GitHub'],
    [of('glpat-', 20), 'a token of GitLab'],
    [of('sk-ant-', 40), 'a key of Anthropic'],
    [of('sk-proj-', 48), 'a key of OpenAI'],
    [of('AIza', 35), 'a key of Google'],
    [of('xoxb-', 20), 'a token of Slack'],
    [of('sk_live_', 24), 'a live key of Stripe'],
    [of('npm_', 36), 'a token of npm'],
    ['postgres://app:h4rdT0gu3ss@db.prod.acme.io/app', 'an address with a password in it'],
  ];
  for (const [key, what] of shapes) {
    const found = searchPatch(patch('src/config.ts', 'const a = 1;', `const key = "${key}";`), []);
    assert.deepEqual(found, [{ path: 'src/config.ts', line: 5, what: `what looks like ${what}` }], what);
    assert.equal(foundWords(found).includes(key), false);
    assert.deepEqual(searchText(`Use ${key} here`, []).map((f) => f.path), [null], what);
  }
});

test('a value the machine knows is found wherever it stands; what a .env file holds besides is no secret', () => {
  const known = envValues(
    ['# a comment', 'API_KEY="correct horse battery"', "export DB_PASSWORD='twelve-chars'  # yes", 'NEXT_PUBLIC_API_KEY=anybody-may-see-it', 'APP_URL=http://localhost:3000/dashboard', 'MODE=development-mode', 'PORT=3000', `OPAQUE=${of('', 24)}`, 'SHORT_KEY=abc'].join('\n'),
    '.env',
  );
  assert.deepEqual(known.map((k) => k.called), ['the value of API_KEY in .env', 'the value of DB_PASSWORD in .env', 'the value of OPAQUE in .env']);
  const found = searchPatch(patch('a b.txt', 'x', 'use correct horse battery', 'http://localhost:3000/dashboard'), known);
  assert.equal(foundWords(found), 'a b.txt line 5 holds the value of API_KEY in .env');
});

test('what only looks like a secret is let go', () => {
  const harmless = [
    'class="sk-loading-indicator-container-with-a-long-name"',
    'postgres://postgres:password@localhost:5432/app',
    'https://user:<password>@git.acme.io/app.git',
    'const token = process.env.GITHUB_TOKEN;',
    'integrity sha512-aB3dE5gH7jaB3dE5gH7jaB3dE5gH7jaB3dE5gH7j==',
    'https://acme.io/a:b/c@d',
  ];
  assert.deepEqual(searchPatch(patch('a.ts', ...harmless), []), []);
  // A line that goes, or that stood there before, is not sent anew.
  assert.deepEqual(searchPatch(`diff --git a/a b/a\n--- a/a\n+++ b/a\n@@ -1,1 +1,1 @@\n-${of('ghp_', 36)}\n+gone\n`, []), []);
});

test('a secret is taken out of a text, by its value or by its shape, and the rest of the text stays', () => {
  const known = [{ value: 'hunter2-hunter2', called: 'the value of DB_PASSWORD in .env' }, { value: 'hunter2-hunter2-longer', called: 'the value of DB_ROOT in .env' }];
  assert.equal(withoutSecrets('login with hunter2-hunter2 failed', known), 'login with [the value of DB_PASSWORD in .env] failed');
  assert.equal(withoutSecrets('x=hunter2-hunter2-longer', known), 'x=[the value of DB_ROOT in .env]', 'the longer value first');
  const token = of('ghp_', 40);
  assert.equal(withoutSecrets(`one ${token} two ${token}`, []), 'one [a token of GitHub] two [a token of GitHub]');
  const line = (word: string): string => `-----${word} PRIVATE KEY-----`;
  const pem = [line('BEGIN'), of('MII', 40), line('END')].join('\n');
  assert.equal(withoutSecrets(`before\n${pem}\nafter`, []), 'before\n[a private key]\nafter');
  assert.equal(withoutSecrets('expected 3 notes, got 2', known), 'expected 3 notes, got 2');
});
