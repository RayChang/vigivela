// Credential references: a key is named by where it is kept, and read from
// that store's own program when it is needed.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CREDENTIAL_STORES, CredentialError, credentialReader, parseCredentialReference, storesFound } from '../../src/executor/credentials.ts';
import { installFakeSecurity } from '../helpers/fake-security.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const VALUE = 'made-up-not-a-key';
const fakeSecurity = new Map<string, ReturnType<typeof installFakeSecurity>>();

// A directory with stand-ins for the stores' programs. Each records its
// arguments, its variables and where it was run, and answers as its script says.
async function stores(programs: Record<string, string>): Promise<{ dir: string; env: NodeJS.ProcessEnv; seen: (program: string) => string }> {
  const dir = await makeTempDir('vgv-cred-');
  mkdirSync(join(dir, 'bin'));
  for (const [name, body] of Object.entries(programs)) {
    writeFileSync(join(dir, 'bin', name), `#!/bin/sh\n{ printf '%s\\n' "$*"; env; echo "RUN_IN=$(pwd -P)"; } >> "${dir}/${name}.seen"\n${body}\n`);
    chmodSync(join(dir, 'bin', name), 0o755);
  }
  // On a Mac the real `security` is on /usr/bin: a stand-in comes first, so no test reaches a keychain.
  if (process.platform === 'darwin' && !('security' in programs)) fakeSecurity.set(dir, installFakeSecurity(join(dir, 'fake-security')));
  return {
    dir,
    env: { PATH: `${process.platform === 'darwin' && !('security' in programs) ? `${join(dir, 'fake-security', 'bin')}:` : ''}${join(dir, 'bin')}:/usr/bin:/bin`, MARKER: 'from-the-service' },
    seen: (program) => (existsSync(join(dir, `${program}.seen`)) ? readFileSync(join(dir, `${program}.seen`), 'utf8') : ''),
  };
}

// The reader as the stores that are not a file of the project see it: the
// project named is one that does not exist.
const readerOf = (env: NodeJS.ProcessEnv, root = '/nonexistent/project', stateDir = '/nonexistent/state'): ((reference: string) => Promise<string>) => {
  const read = credentialReader(env, stateDir);
  return (reference) => read(reference, root);
};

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
  assert.deepEqual(CREDENTIAL_STORES, ['file', 'machine', 'env', 'command', 'secret-service', 'keychain']);
  assert.deepEqual(parseCredentialReference('secret-service:anthropic'), { store: 'secret-service', name: 'anthropic' });
  assert.deepEqual(parseCredentialReference('keychain:team.key_2-b'), { store: 'keychain', name: 'team.key_2-b' });
  const refused = (reference: string, message: RegExp): void => {
    assert.throws(() => parseCredentialReference(reference), (error: unknown) => error instanceof CredentialError && message.test(error.message), reference);
  };
  refused('anthropic', /is not a credential reference, and is not repeated here in case it is a key\. Give <store>:<name>, with one of these stores: file, machine, env, command, secret-service, keychain\./);
  refused('vault:anthropic', /names the store "vault", which the service cannot read\. The stores it can read: file, machine, env, command, secret-service, keychain\./);
  // The three stores that need nothing installed.
  assert.deepEqual(parseCredentialReference('file:ANTHROPIC_API_KEY'), { store: 'file', name: 'ANTHROPIC_API_KEY' });
  assert.deepEqual(parseCredentialReference('env:ANTHROPIC_API_KEY'), { store: 'env', name: 'ANTHROPIC_API_KEY' });
  assert.deepEqual(parseCredentialReference('command:team-key'), { store: 'command', name: 'team-key' });
  // A variable has a variable's name.
  for (const name of ['9KEY', 'MY-KEY', 'my.key']) refused(`env:${name}`, /cannot be used: a variable of the environment is named with letters, digits and "_", and does not start with a digit\.$/);
  // A name is one word: it becomes an argument of the store's program.
  for (const name of ['', '-w', 'a b', 'a;b', '$(id)', 'a/b', '../x', 'x'.repeat(65), 'a\nb']) refused(`secret-service:${name}`, /is not a credential reference/);
  refused('constructor:x', /names the store "constructor", which the service cannot read/);
  // A key pasted where a reference belongs is not repeated in the message, which may be shown, logged or sent on.
  for (const pasted of ['sk-made-up-pasted-key-7c1e', 'made-up key with spaces']) {
    assert.throws(() => parseCredentialReference(pasted), (error: unknown) => error instanceof CredentialError && /is not a credential reference/.test(error.message) && !error.message.includes(pasted), pasted);
  }
});

test('the value is what the store\'s program prints for the entry filed under vigivela, asked in the service\'s environment', async () => {
  const s = await stores({ 'secret-tool': `printf '%s\\n' '${VALUE}'`, security: `printf '%s' 'other-made-up-value'` });
  const read = readerOf(s.env);
  assert.deepEqual(storesFound(s.env), ['file', 'machine', 'env', 'command', 'secret-service', 'keychain']);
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
  const read = readerOf(s.env);
  const missing = await rejects(
    read('secret-service:team'),
    /^The key at secret-service:team cannot be read: the Secret Service of this desktop session gave no entry for it\. To put it there: secret-tool store --label "Vigivela team" service vigivela account team$/,
  );
  assert.equal(missing.message.includes(s.dir), false);
  if (process.platform === 'darwin') {
    // The stand-in `security` is first on the PATH and answers "no entry".
    assert.deepEqual(storesFound(s.env), ['file', 'machine', 'env', 'command', 'secret-service', 'keychain']);
    await rejects(read('keychain:team'), /^The key at keychain:team cannot be read: the macOS Keychain gave no entry for it\. To put it there: security add-generic-password -s vigivela -a team -w$/);
    assert.deepEqual(fakeSecurity.get(s.dir)?.calls(), [['find-generic-password', '-s', 'vigivela', '-a', 'team', '-w']], 'the stand-in answered');
  } else {
    // The other store's program is not on this machine.
    assert.deepEqual(storesFound(s.env), ['file', 'machine', 'env', 'command', 'secret-service']);
    await rejects(read('keychain:team'), /^The key at keychain:team cannot be read: the macOS Keychain is not on this machine \(the program "security" is not on the PATH of the service\)\.$/);
  }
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
    await rejects(readerOf(s.env)('secret-service:team'), message);
  }
  // One line break at the end is the program's, not the key's.
  for (const body of [`printf '%s' '${VALUE}'`, `printf '%s\\n' '${VALUE}'`, `printf '%s\\r\\n' '${VALUE}'`]) {
    const s = await stores({ 'secret-tool': body });
    assert.equal(await readerOf(s.env)('secret-service:team'), VALUE);
  }
});

test('env:<NAME> is that variable of the service\'s own environment, and only when a reference names it', async () => {
  const env = { PATH: '/usr/bin:/bin', TEAM_KEY: VALUE, EMPTY: '', SPACED: `${VALUE} with a space`, ANTHROPIC_API_KEY: 'made-up-other-key' };
  const read = readerOf(env);
  assert.equal(await read('env:TEAM_KEY'), VALUE);
  await rejects(
    read('env:MISSING'),
    /^The key at env:MISSING cannot be read: the environment of the service has no variable MISSING\. The service keeps the environment it was started with: stop it \(vigivela service stop\) and start it where the variable is set\.$/,
  );
  await rejects(read('env:EMPTY'), /has no variable EMPTY/);
  await rejects(read('env:SPACED'), /^The key at env:SPACED cannot be used: the variable SPACED is not one line of printable characters\.$/);
  // A reference to another store reads nothing of the environment.
  await rejects(read('command:team'), /cannot be read/);
});

test('command:<name> is what the owner\'s program vigivela-key-<name> prints, run without arguments in the service\'s environment', async () => {
  const s = await stores({ 'vigivela-key-team': `printf '%s\\n' '${VALUE}'`, 'vigivela-key-broken': `printf '%s\\n' '${VALUE}'; exit 3`, 'vigivela-key-chatty': `printf 'The key is %s\\n' '${VALUE}'` });
  const read = readerOf(s.env);
  assert.equal(await read('command:team'), VALUE);
  assert.match(s.seen('vigivela-key-team'), /^\n/, 'the program gets no argument');
  assert.match(s.seen('vigivela-key-team'), /^MARKER=from-the-service$/m);
  // Not where the service was started, which may be a project: in the temporary directory.
  const ranIn = /^RUN_IN=(.*)$/m.exec(s.seen('vigivela-key-team'))?.[1];
  assert.equal(ranIn, realpathSync(tmpdir()));
  assert.notEqual(realpathSync(process.cwd()), realpathSync(tmpdir()), 'the test itself does not run there');
  await rejects(
    read('command:absent'),
    /^The key at command:absent cannot be read: it is what a program of yours named "vigivela-key-absent" prints, and there is none \(the program "vigivela-key-absent" is not on the PATH of the service\)\.$/,
  );
  await rejects(
    read('command:broken'),
    /^The key at command:broken cannot be read: the program "vigivela-key-broken" gave no entry for it\. The program "vigivela-key-broken" prints the key and nothing else, and ends without an error\.$/,
  );
  await rejects(read('command:chatty'), /^The key at command:chatty cannot be used: what the program "vigivela-key-chatty" holds for it is not one line of printable characters\.$/);
});

test('file:<NAME> is the line NAME=value of the key file of the project the reference is read for', async () => {
  const s = await stores({});
  const project = join(s.dir, 'project');
  mkdirSync(join(project, '.vigivela', 'secrets'), { recursive: true, mode: 0o700 });
  writeFileSync(join(project, '.vigivela', 'secrets', 'keys.env'), `# the team's\nTEAM_KEY=${VALUE}\n`, { mode: 0o600 });
  assert.equal(await readerOf(s.env, project)('file:TEAM_KEY'), VALUE);
  await rejects(readerOf(s.env, project)('file:OTHER'), /^The key at file:OTHER cannot be read: \.vigivela\/secrets\/keys\.env has no line for OTHER\. Add one: OTHER=<the key>\.$/);
  // Another project has its own file, or none.
  await rejects(readerOf(s.env, join(s.dir, 'elsewhere'))('file:TEAM_KEY'), /^The key at file:TEAM_KEY cannot be read: \.vigivela\/secrets\/keys\.env does not exist in the project\. Run "vigivela init" there to make it\.$/);
});

test('machine:<NAME> is the line NAME=value of the machine\'s key file in the state directory, for a project of any place', async () => {
  const s = await stores({});
  assert.deepEqual(parseCredentialReference('machine:TEAM_KEY'), { store: 'machine', name: 'TEAM_KEY' });
  assert.equal(storesFound(s.env).includes('machine'), true, 'the store is always found');
  const state = join(s.dir, 'state');
  const read = (reference: string, root = '/nonexistent/project'): Promise<string> => credentialReader(s.env, state)(reference, root);
  const wasMissing = /^The key at machine:TEAM_KEY cannot be read: the machine's key file does not exist yet\. Add a line to it: NAME=<the key> \(the file is secrets\/keys\.env in the state directory that "vigivela service status" shows\)\.$/;
  await rejects(read('machine:TEAM_KEY'), wasMissing);
  mkdirSync(join(state, 'secrets'), { recursive: true, mode: 0o700 });
  await rejects(read('machine:TEAM_KEY'), wasMissing);
  writeFileSync(join(state, 'secrets', 'keys.env'), `# the machine's\nTEAM_KEY=${VALUE}\n`, { mode: 0o600 });
  assert.equal(await read('machine:TEAM_KEY'), VALUE);
  assert.equal(await read('machine:TEAM_KEY', join(s.dir, 'another-project')), VALUE, 'the project does not matter');
  await rejects(read('machine:OTHER'), /^The key at machine:OTHER cannot be read: the machine's key file has no line for OTHER\. Add one: OTHER=<the key> \(the file is secrets\/keys\.env in the state directory that "vigivela service status" shows\)\.$/);
  // The project's own file is not the machine's.
  await rejects(read('file:TEAM_KEY'), /does not exist in the project/);
  // A message names no directory of the machine.
  chmodSync(join(state, 'secrets', 'keys.env'), 0o644);
  const closed = await rejects(read('machine:TEAM_KEY'), /^The key at machine:TEAM_KEY cannot be read: the machine's key file can be read or changed by others than its owner \(mode 644\)\./);
  assert.equal(closed.message.includes(s.dir), false);
});
