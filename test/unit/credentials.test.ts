// Credential references: a key is named by where it is kept, and read from
// that store's own program when it is needed.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CREDENTIAL_STORES, CredentialError, credentialReader, parseCredentialReference, storesFound } from '../../src/executor/credentials.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const VALUE = 'made-up-not-a-key';

// A directory with stand-ins for the stores' programs. Each records its
// arguments and its variables, and answers as its script says.
async function stores(programs: Record<string, string>): Promise<{ dir: string; env: NodeJS.ProcessEnv; seen: (program: string) => string }> {
  const dir = await makeTempDir('vgv-cred-');
  mkdirSync(join(dir, 'bin'));
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(dir, 'bin', name), `#!/bin/sh\n{ printf '%s\\n' "$*"; env; } >> "${dir}/${name}.seen"\n${body}\n`);
    chmodSync(join(dir, 'bin', name), 0o755);
  }
  return {
    dir,
    env: { PATH: `${join(dir, 'bin')}:/usr/bin:/bin`, MARKER: 'from-the-service' },
    seen: (program) => (existsSync(join(dir, `${program}.seen`)) ? readFileSync(join(dir, `${program}.seen`), 'utf8') : ''),
  };
}

const rejects = async (run: Promise<unknown>, message: RegExp): Promise<CredentialError> => {
  try {
    await run;
  } catch (error) {
    assert.ok(error instanceof CredentialError, String(error));
    assert.match(error.message, message);
    assert.equal(error.message.includes(VALUE), false, 'a message never holds a value');
    return error;
  }
  return assert.fail('the reference was read');
};

test('a reference is <store>:<name>, with a store the service can read and a plain name', () => {
  assert.deepEqual(CREDENTIAL_STORES, ['secret-service', 'keychain']);
  assert.deepEqual(parseCredentialReference('secret-service:anthropic'), { store: 'secret-service', name: 'anthropic' });
  assert.deepEqual(parseCredentialReference('keychain:team.key_2-b'), { store: 'keychain', name: 'team.key_2-b' });
  const refused = (reference: string, message: RegExp): void => {
    assert.throws(() => parseCredentialReference(reference), (error: unknown) => error instanceof CredentialError && message.test(error.message), reference);
  };
  refused('anthropic', /is not a credential reference\. Give <store>:<name>, with one of these stores: secret-service, keychain\./);
  refused('vault:anthropic', /names the store "vault", which the service cannot read\. The stores it can read: secret-service, keychain\./);
  refused('env:ANTHROPIC_API_KEY', /names the store "env", which the service cannot read/);
  // A name is one word: it becomes an argument of the store's program.
  for (const name of ['', '-w', 'a b', 'a;b', '$(id)', 'a/b', '../x', 'x'.repeat(65), 'a\nb']) refused(`secret-service:${name}`, /is not a credential reference/);
  refused('constructor:x', /names the store "constructor", which the service cannot read/);
});

test('the value is what the store\'s program prints for the entry filed under vigivela, asked in the service\'s environment', async () => {
  const s = await stores({ 'secret-tool': `printf '%s\\n' '${VALUE}'`, security: `printf '%s' 'other-made-up-value'` });
  const read = credentialReader(s.env);
  assert.deepEqual(storesFound(s.env), ['secret-service', 'keychain']);
  assert.equal(await read('secret-service:team'), VALUE);
  assert.match(s.seen('secret-tool'), /^lookup service vigivela account team\n/);
  assert.match(s.seen('secret-tool'), /^MARKER=from-the-service$/m, 'a store is reached through the session the service runs in');
  assert.equal(await read('keychain:team'), 'other-made-up-value');
  assert.match(s.seen('security'), /^find-generic-password -s vigivela -a team -w\n/);
  // Read again each time: nothing is kept between calls.
  await read('secret-service:team');
  assert.equal(s.seen('secret-tool').match(/^lookup service/gm)?.length, 2);
});

test('a reference that cannot be read is refused with the reference, the store and how to fill it, never with what the program printed', async () => {
  const s = await stores({ 'secret-tool': `printf '%s\\n' '${VALUE}' >&2; printf '%s\\n' '${VALUE}'; exit 1` });
  const read = credentialReader(s.env);
  const missing = await rejects(
    read('secret-service:team'),
    /^The key at secret-service:team cannot be read: the Secret Service of this desktop session gave no entry for it\. To put it there: secret-tool store --label "Vigivela team" service vigivela account team$/,
  );
  assert.equal(missing.message.includes(s.dir), false);
  // The other store's program is not on this machine.
  assert.deepEqual(storesFound(s.env), ['secret-service']);
  await rejects(read('keychain:team'), /^The key at keychain:team cannot be read: the macOS Keychain is not on this machine \(the program "security" is not on the PATH of the service\)\.$/);
  await rejects(read('vault:team'), /names the store "vault"/);
  await rejects(read('nonsense'), /is not a credential reference/);
});

test('what a store holds is a key only if it is one line of printable characters', async () => {
  const cases: [string, RegExp][] = [
    [`printf ''`, /cannot be used: what the Secret Service of this desktop session holds for it is empty\.$/],
    [`printf '\\n'`, /holds for it is empty\.$/],
    [`printf '%s\\n%s\\n' '${VALUE}' second`, /is not one line of printable characters\.$/],
    [`printf '%s\\n' '${VALUE} with a space'`, /is not one line of printable characters\.$/],
    [`printf '%s\\n' "$(printf 'x%.0s' $(seq 1 4097))"`, /is not one line of printable characters\.$/],
  ];
  for (const [body, message] of cases) {
    const s = await stores({ 'secret-tool': body });
    await rejects(credentialReader(s.env)('secret-service:team'), message);
  }
  // One line break at the end is the program's, not the key's.
  for (const body of [`printf '%s' '${VALUE}'`, `printf '%s\\n' '${VALUE}'`, `printf '%s\\r\\n' '${VALUE}'`]) {
    const s = await stores({ 'secret-tool': body });
    assert.equal(await credentialReader(s.env)('secret-service:team'), VALUE);
  }
});
