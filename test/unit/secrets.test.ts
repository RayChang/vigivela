// The key file of a project: what `init` prepares, what a key file may look
// like, and every way in which the service refuses one.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { IGNORE_LINE, isSecretsDir, KEY_FILE, KeyFileProblem, keyFileOf, machineKeyFileOf, machineSecretsDirOf, parseKeyFile, prepareKeyFile, readKey, readMachineKey, secretsDirOf, SECRETS_DIR, trackedByGit } from '../../src/project/secrets.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const VALUE = 'sk-made-up-key-0123';
const MACHINE = "the machine's key file";
const modeOf = (path: string): number => lstatSync(path).mode & 0o777;

// A project directory, and an environment whose PATH holds no git unless one is put there.
async function project(): Promise<{ root: string; env: NodeJS.ProcessEnv; bin: string }> {
  const base = await makeTempDir('vgv-secrets-');
  for (let dir = base; dirname(dir) !== dir; dir = dirname(dir)) {
    assert.equal(existsSync(join(dir, '.git')), false, `the temporary directory of the tests lies inside a git work tree (${dir})`);
  }
  const root = join(base, 'project');
  const bin = join(base, 'bin');
  mkdirSync(root);
  mkdirSync(bin);
  return { root, bin, env: { PATH: bin } };
}

// A key file with the given text, as `init` would have left the place.
function keys(root: string, text: string, mode = 0o600): string {
  mkdirSync(secretsDirOf(root), { recursive: true, mode: 0o700 });
  const file = keyFileOf(root);
  if (existsSync(file)) chmodSync(file, 0o600);
  writeFileSync(file, text, { mode });
  chmodSync(file, mode);
  return file;
}

// A stand-in for git that answers `ls-files --error-unmatch` as told, and records what it was asked.
function fakeGit(bin: string, exit: number): string {
  const log = join(bin, 'git.log');
  writeFileSync(join(bin, 'git'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexit ${exit}\n`);
  chmodSync(join(bin, 'git'), 0o755);
  return log;
}

const refused = async (run: Promise<unknown>, message: RegExp): Promise<void> => {
  try {
    await run;
  } catch (error) {
    assert.ok(error instanceof KeyFileProblem, String(error));
    assert.match(error.message, message);
    assert.equal(error.message.includes(VALUE), false, 'a message never holds a value');
    return;
  }
  assert.fail('the key was read');
};

test('the key file is .vigivela/secrets/keys.env, in a directory that is a secrets directory by its name', () => {
  assert.equal(SECRETS_DIR, '.vigivela/secrets');
  assert.equal(KEY_FILE, '.vigivela/secrets/keys.env');
  assert.equal(IGNORE_LINE, '/.vigivela/secrets/');
  assert.equal(secretsDirOf('/p'), '/p/.vigivela/secrets');
  assert.equal(keyFileOf('/p'), '/p/.vigivela/secrets/keys.env');
  assert.equal(isSecretsDir('/p/.vigivela/secrets'), true);
  for (const dir of ['/p/.vigivela', '/p/secrets', '/p/.vigivela/secrets/keys.env', '/p/x/secrets', '/state']) assert.equal(isSecretsDir(dir), false, dir);
});

test('a key file is lines of NAME=value, with comments, an optional export and optional quotes', () => {
  const entries = parseKeyFile(
    ['# a comment', '', `ANTHROPIC_API_KEY=${VALUE}`, `export TEAM = "${VALUE}-two"`, `  other.key-2='${VALUE}-three'  `, 'LATER=', "EMPTY=''", `CRLF=${VALUE}\r`].join('\n'),
  );
  assert.deepEqual([...entries], [
    ['ANTHROPIC_API_KEY', VALUE],
    ['TEAM', `${VALUE}-two`],
    ['other.key-2', `${VALUE}-three`],
    ['LATER', ''],
    ['EMPTY', ''],
    ['CRLF', VALUE],
  ]);
  assert.deepEqual([...parseKeyFile('')], []);
  const bad = (text: string, message: RegExp): void => {
    assert.throws(() => parseKeyFile(text), (error: unknown) => error instanceof KeyFileProblem && message.test(error.message) && !error.message.includes(VALUE), text);
  };
  // A line that is not NAME=value is not repeated: it may be a key pasted by itself.
  bad(`# keys\n${VALUE}`, /^line 2 of \.vigivela\/secrets\/keys\.env is not NAME=value$/);
  bad(`=${VALUE}`, /^line 1 of .* is not NAME=value$/);
  bad(`A B=${VALUE}`, /^line 1 of .* is not NAME=value$/);
  bad(`-w=${VALUE}`, /^line 1 of .* has a name that is not a plain word/);
  bad(`${'x'.repeat(65)}=${VALUE}`, /has a name that is not a plain word/);
  bad(`KEY=${VALUE} # the team's`, /^line 1 of .* has a value that is not one run of printable characters \(a comment goes on a line of its own\)$/);
  bad(`KEY=${'x'.repeat(4097)}`, /has a value that is not one run of printable characters/);
  bad(`KEY=${VALUE}\n\nKEY=${VALUE}`, /^\.vigivela\/secrets\/keys\.env has the same name on lines 1 and 3$/);
  // A key that holds a "=", pasted by itself on two lines: what stands before the "=" is read as a name,
  // so a message repeats no name of the file either (`bad` looks for the value in it).
  bad(`${VALUE}=\n# again\n${VALUE}==`, /^\.vigivela\/secrets\/keys\.env has the same name on lines 1 and 3$/);
});

test('init makes the directory closed to others and a key file that holds no key, and leaves what is there', async () => {
  const { root, env } = await project();
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: true, gitignore: 'not_git', detail: null });
  assert.equal(modeOf(secretsDirOf(root)), 0o700);
  assert.equal(modeOf(keyFileOf(root)), 0o600);
  const template = readFileSync(keyFileOf(root), 'utf8');
  assert.deepEqual([...parseKeyFile(template)], [], 'every line of the template is a comment');
  assert.match(template, /--credential file:ANTHROPIC_API_KEY/);
  assert.equal(existsSync(join(root, '.gitignore')), false, 'a project that is not under git gets no .gitignore');
  // The name of the template is not a key yet.
  await refused(readKey(root, 'ANTHROPIC_API_KEY', env), /has no line for ANTHROPIC_API_KEY\. Add one: ANTHROPIC_API_KEY=<the key>$/);
  // A second init changes nothing, whatever the file holds by then.
  writeFileSync(keyFileOf(root), `TEAM=${VALUE}\n`);
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: false, gitignore: 'not_git', detail: null });
  assert.equal(readFileSync(keyFileOf(root), 'utf8'), `TEAM=${VALUE}\n`);
  assert.equal(await readKey(root, 'TEAM', env), VALUE);
});

test('in a git project init adds the directory to .gitignore once, and leaves a file it cannot change safely', async () => {
  const { root } = await project();
  const ignore = join(root, '.gitignore');
  const lines = (): string[] => readFileSync(ignore, 'utf8').split('\n');
  mkdirSync(join(root, '.git'));
  // No .gitignore yet: one is made.
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: true, gitignore: 'added', detail: null });
  assert.deepEqual(lines(), ['# The keys Vigivela uses for this project stay on this machine.', '/.vigivela/secrets/', '']);
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: false, gitignore: 'present', detail: null });
  assert.equal(lines().filter((line) => line === IGNORE_LINE).length, 1);
  // An existing file keeps its lines; one without a last line break gets one first.
  writeFileSync(ignore, 'node_modules/\ndist');
  assert.equal(prepareKeyFile(root).gitignore, 'added');
  assert.deepEqual(lines(), ['node_modules/', 'dist', '# The keys Vigivela uses for this project stay on this machine.', '/.vigivela/secrets/', '']);
  // Any line that leaves the whole directory out counts.
  for (const line of ['.vigivela/secrets', '/.vigivela/secrets/', '  .vigivela/secrets/  ', '.vigivela/', '/.vigivela', '.vigivela/secrets/*', '/.vigivela/secrets/**']) {
    writeFileSync(ignore, `dist\n${line}\n`);
    assert.equal(prepareKeyFile(root).gitignore, 'present', line);
    assert.equal(readFileSync(ignore, 'utf8'), `dist\n${line}\n`);
  }
  // A line for the file alone leaves what an editor puts beside it in the repository.
  writeFileSync(ignore, '.vigivela/secrets/keys.env\n#/.vigivela/secrets/\n');
  assert.equal(prepareKeyFile(root).gitignore, 'added');
  // A .gitignore that is a link is somebody else's file.
  const elsewhere = join(dirname(root), 'shared-ignore');
  writeFileSync(elsewhere, 'dist\n');
  renameSync(ignore, `${ignore}.old`);
  symlinkSync(elsewhere, ignore);
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: false, gitignore: 'left', detail: '.gitignore is not a plain file, so it was left as it is. Add this line to it: /.vigivela/secrets/' });
  assert.equal(readFileSync(elsewhere, 'utf8'), 'dist\n');
});

test('a project in a directory of a repository is under git too, and its .gitignore lies in the project', async () => {
  const { root } = await project();
  mkdirSync(join(dirname(root), '.git'));
  assert.equal(prepareKeyFile(root).gitignore, 'added');
  assert.equal(readFileSync(join(root, '.gitignore'), 'utf8').includes(`\n${IGNORE_LINE}\n`), true);
  assert.equal(existsSync(join(dirname(root), '.gitignore')), false);
});

test('init does not fail where the place cannot be made: it says what was left', async () => {
  const { root } = await project();
  // The directory's place is taken by a file.
  mkdirSync(join(root, '.vigivela'));
  writeFileSync(join(root, '.vigivela', 'secrets'), 'not a directory');
  assert.deepEqual(prepareKeyFile(root), { path: KEY_FILE, created: false, gitignore: 'left', detail: '.vigivela/secrets is not a directory of the project itself, so no key file was made' });
  // By a link that leads nowhere.
  const other = join(dirname(root), 'other');
  mkdirSync(join(other, '.vigivela'), { recursive: true });
  symlinkSync(join(other, 'nowhere'), join(other, '.vigivela', 'secrets'));
  const left = prepareKeyFile(other);
  assert.equal(left.created, false);
  assert.match(left.detail ?? '', /^\.vigivela\/secrets\/keys\.env could not be made \(EEXIST\)$/);
  // The configuration directory is a link: nothing is made where it leads.
  const third = join(dirname(root), 'third');
  const elsewhere = join(dirname(root), 'elsewhere');
  mkdirSync(third);
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(third, '.vigivela'));
  assert.deepEqual(prepareKeyFile(third), { path: KEY_FILE, created: false, gitignore: 'left', detail: '.vigivela is not a directory of the project itself, so no key file was made' });
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('a key is read from a plain file of the project that only its owner can read', async () => {
  const { root, env } = await project();
  const file = keys(root, `TEAM=${VALUE}\nLATER=\n`);
  assert.equal(await readKey(root, 'TEAM', env), VALUE);
  await refused(readKey(root, 'LATER', env), /^the line for LATER in \.vigivela\/secrets\/keys\.env has nothing after the "="$/);
  await refused(readKey(root, 'ABSENT', env), /^\.vigivela\/secrets\/keys\.env has no line for ABSENT\. Add one: ABSENT=<the key>$/);
  // Anyone but the owner.
  for (const mode of [0o640, 0o604, 0o620, 0o602, 0o666, 0o644]) {
    chmodSync(file, mode);
    await refused(readKey(root, 'TEAM', env), new RegExp(`^\\.vigivela/secrets/keys\\.env can be read or changed by others than its owner \\(mode ${mode.toString(8)}\\)\\. Close it: chmod 600 \\.vigivela/secrets/keys\\.env$`));
  }
  chmodSync(file, 0o400);
  assert.equal(await readKey(root, 'TEAM', env), VALUE, 'a file its owner may only read is closed too');
  // Not text, too large.
  keys(root, 'TEAM=\u0000');
  await refused(readKey(root, 'TEAM', env), /has a value that is not one run of printable characters/);
  chmodSync(file, 0o600);
  writeFileSync(file, Buffer.from([0x54, 0x3d, 0xff, 0xfe]));
  await refused(readKey(root, 'T', env), /^\.vigivela\/secrets\/keys\.env is not a text file$/);
  keys(root, `TEAM=${VALUE}\n${'#'.repeat(64 * 1024)}\n`);
  await refused(readKey(root, 'TEAM', env), /^\.vigivela\/secrets\/keys\.env has \d+ bytes; a key file of more than 65536 is not read$/);
  // A file of another user than the one the service runs as: the service is made to run as someone else.
  keys(root, `TEAM=${VALUE}\n`);
  assert.equal(await readKey(root, 'TEAM', env), VALUE);
  const getuid = process.getuid;
  assert.equal(typeof getuid, 'function');
  process.getuid = () => (getuid?.() ?? 0) + 1;
  try {
    await refused(readKey(root, 'TEAM', env), /^\.vigivela\/secrets\/keys\.env belongs to another user than the one the service runs as$/);
  } finally {
    process.getuid = getuid;
  }
  assert.equal(await readKey(root, 'TEAM', env), VALUE);
});

test('a key file that is missing, a link or a pipe is refused, and the service does not wait on it', async () => {
  const { root, env } = await project();
  await refused(readKey(root, 'TEAM', env), /^\.vigivela\/secrets\/keys\.env does not exist in the project\. Run "vigivela init" there to make it$/);
  mkdirSync(secretsDirOf(root), { recursive: true });
  await refused(readKey(root, 'TEAM', env), /does not exist in the project/);
  // A link to a file that would otherwise do.
  const real = join(dirname(root), 'real-keys.env');
  writeFileSync(real, `TEAM=${VALUE}\n`, { mode: 0o600 });
  symlinkSync(real, keyFileOf(root));
  await refused(readKey(root, 'TEAM', env), /^\.vigivela\/secrets\/keys\.env is a link: the service reads a key from a plain file of the project itself$/);
  // A pipe nobody writes to: opening it must not wait for a writer.
  renameSync(keyFileOf(root), `${keyFileOf(root)}.link`);
  assert.equal(spawnSync('mkfifo', ['-m', '600', keyFileOf(root)]).status, 0);
  const started = Date.now();
  await refused(readKey(root, 'TEAM', env), /^\.vigivela\/secrets\/keys\.env is not a plain file$/);
  assert.ok(Date.now() - started < 2000, 'the pipe was not waited on');
  // The directory itself is a link, or a file.
  const other = join(dirname(root), 'other');
  const kept = join(dirname(root), 'kept');
  mkdirSync(kept, { mode: 0o700 });
  writeFileSync(join(kept, 'keys.env'), `TEAM=${VALUE}\n`, { mode: 0o600 });
  mkdirSync(join(other, '.vigivela'), { recursive: true });
  symlinkSync(kept, secretsDirOf(other));
  await refused(readKey(other, 'TEAM', env), /^\.vigivela\/secrets is a link: the keys of a project are kept in a directory of the project itself$/);
  const third = join(dirname(root), 'third');
  mkdirSync(join(third, '.vigivela'), { recursive: true });
  writeFileSync(secretsDirOf(third), '');
  await refused(readKey(third, 'TEAM', env), /^\.vigivela\/secrets is not a directory: the keys/);
  // The configuration directory is a link to one that holds a key file that would otherwise do.
  const fourth = join(dirname(root), 'fourth');
  const config = join(dirname(root), 'config');
  mkdirSync(fourth);
  mkdirSync(join(config, 'secrets'), { recursive: true, mode: 0o700 });
  writeFileSync(join(config, 'secrets', 'keys.env'), `TEAM=${VALUE}\n`, { mode: 0o600 });
  symlinkSync(config, join(fourth, '.vigivela'));
  await refused(readKey(fourth, 'TEAM', env), /^\.vigivela is a link: the keys of a project are kept in a directory of the project itself$/);
});

test('a key file that git tracks is refused; git is asked about that file and nothing else, and only its yes counts', async () => {
  const { root, env, bin } = await project();
  keys(root, `TEAM=${VALUE}\n`);
  // No git on this machine: nothing tracks the file.
  assert.equal(await trackedByGit(root, env), false);
  assert.equal(await readKey(root, 'TEAM', env), VALUE);
  // Git says the file is tracked.
  const log = fakeGit(bin, 0);
  assert.equal(await trackedByGit(root, env), true);
  await refused(
    readKey(root, 'TEAM', env),
    /^\.vigivela\/secrets\/keys\.env is tracked by git, so the key goes wherever the repository goes\. Take the file out of the repository \(git rm --cached \.vigivela\/secrets\/keys\.env\) and replace the key: it is in the history$/,
  );
  assert.deepEqual([...new Set(readFileSync(log, 'utf8').trim().split('\n'))], [`-c core.fsmonitor=false -C ${root} ls-files --error-unmatch -- .vigivela/secrets/keys.env`]);
  // Not tracked (1), not a repository (128): the key is read.
  for (const exit of [1, 128]) {
    fakeGit(bin, exit);
    assert.equal(await trackedByGit(root, env), false, String(exit));
    assert.equal(await readKey(root, 'TEAM', env), VALUE);
  }
});

test.skipIf(process.platform !== 'darwin')('a directory is some project\'s secrets directory in any case of letters, where the file system ignores case', () => {
  for (const dir of ['/p/.vigivela/secrets', '/p/.VIGIVELA/SECRETS', '/p/.Vigivela/Secrets']) assert.equal(isSecretsDir(dir), true, dir);
  assert.equal(isSecretsDir('/p/.vigivela/other'), false);
});

test.skipIf(process.platform === 'darwin')('elsewhere a directory is the secrets directory by its exact name only', () => {
  assert.equal(isSecretsDir('/p/.VIGIVELA/SECRETS'), false);
  assert.equal(isSecretsDir('/p/.vigivela/secrets'), true);
});

// --- The machine's key file: the same rules, in a place of its own -------------------

// A state directory whose `secrets` directory is made as the writer would make it.
async function machine(text: string | null, mode = 0o600): Promise<{ state: string; file: string; env: NodeJS.ProcessEnv; bin: string; base: string }> {
  const { root, env, bin } = await project();
  const state = join(dirname(root), 'state');
  mkdirSync(state);
  const file = machineKeyFileOf(state);
  if (text !== null) {
    mkdirSync(machineSecretsDirOf(state), { mode: 0o700 });
    writeFileSync(file, text, { mode });
    chmodSync(file, mode);
  }
  return { state, file, env, bin, base: dirname(root) };
}

test('the machine\'s key file is secrets/keys.env in the state directory, and is read as a project\'s is', async () => {
  assert.equal(machineSecretsDirOf('/s'), '/s/secrets');
  assert.equal(machineKeyFileOf('/s'), '/s/secrets/keys.env');
  const m = await machine(`# keys\nTEAM=${VALUE}\nexport OTHER = "${VALUE}-2"\nLATER=\n`);
  assert.equal(await readMachineKey(m.state, 'TEAM', m.env), VALUE);
  assert.equal(await readMachineKey(m.state, 'OTHER', m.env), `${VALUE}-2`);
  await refused(readMachineKey(m.state, 'LATER', m.env), /^the line for LATER in the machine's key file has nothing after the "="$/);
  const none = await machine(null);
  await refused(readMachineKey(none.state, 'TEAM', none.env), /^the machine's key file does not exist yet\. Add a line to it: NAME=<the key> \(the file is secrets\/keys\.env in the state directory that "vigivela service status" shows\)$/);
});

test('one damaged file is refused in the project\'s place and in the machine\'s, with the words of each place', async () => {
  const cases: { what: string; text: string; mode?: number; project: RegExp; machine: RegExp }[] = [
    { what: 'a line that is no NAME=value', text: `${VALUE}\n`, project: /^line 1 of \.vigivela\/secrets\/keys\.env is not NAME=value$/, machine: /^line 1 of the machine's key file is not NAME=value$/ },
    { what: 'a bad name', text: `-w=${VALUE}\n`, project: /^line 1 of \.vigivela.* has a name that is not a plain word/, machine: /^line 1 of the machine's key file has a name that is not a plain word/ },
    { what: 'a bad value', text: `TEAM=${VALUE} # no\n`, project: /^line 1 of \.vigivela.* has a value that is not one run of printable characters/, machine: /^line 1 of the machine's key file has a value that is not one run/ },
    { what: 'the same name twice', text: `TEAM=${VALUE}\nTEAM=${VALUE}\n`, project: /^\.vigivela\/secrets\/keys\.env has the same name on lines 1 and 2$/, machine: /^the machine's key file has the same name on lines 1 and 2$/ },
    { what: 'others can read it', text: `TEAM=${VALUE}\n`, mode: 0o644, project: /^\.vigivela\/secrets\/keys\.env can be read or changed by others than its owner \(mode 644\)\. Close it: chmod 600 \.vigivela\/secrets\/keys\.env$/, machine: /^the machine's key file can be read or changed by others than its owner \(mode 644\)\. Close it: chmod 600 on it \(/ },
    { what: 'it is not text', text: '\u00ff\u00fe', project: /is not a text file$/, machine: /^the machine's key file is not a text file$/ },
  ];
  for (const c of cases) {
    const p = await project();
    keys(p.root, c.text, c.mode);
    if (c.what === 'it is not text') writeFileSync(keyFileOf(p.root), Buffer.from([0x54, 0x3d, 0xff, 0xfe]));
    const m = await machine(c.text, c.mode);
    if (c.what === 'it is not text') writeFileSync(m.file, Buffer.from([0x54, 0x3d, 0xff, 0xfe]));
    await refused(readKey(p.root, 'TEAM', p.env), c.project);
    await refused(readMachineKey(m.state, 'TEAM', m.env), c.machine);
  }
  // Too large.
  const big = await machine(`TEAM=${VALUE}\n${'#'.repeat(64 * 1024)}\n`);
  await refused(readMachineKey(big.state, 'TEAM', big.env), /^the machine's key file has \d+ bytes; a key file of more than 65536 is not read$/);
  // Of another user.
  const other = await machine(`TEAM=${VALUE}\n`);
  const getuid = process.getuid;
  process.getuid = () => (getuid?.() ?? 0) + 1;
  try {
    await refused(readMachineKey(other.state, 'TEAM', other.env), /^the machine's key file belongs to another user than the one the service runs as$/);
  } finally {
    process.getuid = getuid;
  }
});

test('the machine\'s key file is no link, nor is its directory, and a pipe is not waited on', async () => {
  const m = await machine(`TEAM=${VALUE}\n`);
  const real = join(m.base, 'real-keys.env');
  renameSync(m.file, real);
  symlinkSync(real, m.file);
  await refused(readMachineKey(m.state, 'TEAM', m.env), /^the machine's key file is a link: the service reads a key from a plain file of its own \(/);
  renameSync(m.file, `${m.file}.link`);
  assert.equal(spawnSync('mkfifo', ['-m', '600', m.file]).status, 0);
  const started = Date.now();
  await refused(readMachineKey(m.state, 'TEAM', m.env), /^the machine's key file is not a plain file$/);
  assert.ok(Date.now() - started < 2000, 'the pipe was not waited on');
  // The directory is a link, or a file.
  const linked = await machine(null);
  const kept = join(linked.base, 'kept');
  mkdirSync(kept, { mode: 0o700 });
  writeFileSync(join(kept, 'keys.env'), `TEAM=${VALUE}\n`, { mode: 0o600 });
  symlinkSync(kept, machineSecretsDirOf(linked.state));
  await refused(readMachineKey(linked.state, 'TEAM', linked.env), /^the directory of the machine's key file is a link: the keys of a machine are kept in a directory of the service itself \(/);
  const plain = await machine(null);
  writeFileSync(machineSecretsDirOf(plain.state), '');
  await refused(readMachineKey(plain.state, 'TEAM', plain.env), /^the directory of the machine's key file is not a directory: /);
});

test('git is asked about the machine\'s key file in the state directory, and only its yes refuses it', async () => {
  const m = await machine(`TEAM=${VALUE}\n`);
  assert.equal(await readMachineKey(m.state, 'TEAM', m.env), VALUE);
  const log = fakeGit(m.bin, 0);
  await refused(readMachineKey(m.state, 'TEAM', m.env), /^the machine's key file is tracked by git, so the key goes wherever the repository goes\. Take the file out of the repository and replace the key: it is in the history \(/);
  assert.deepEqual([...new Set(readFileSync(log, 'utf8').trim().split('\n'))], [`-c core.fsmonitor=false -C ${m.state} ls-files --error-unmatch -- secrets/keys.env`]);
  for (const exit of [1, 128]) {
    fakeGit(m.bin, exit);
    assert.equal(await readMachineKey(m.state, 'TEAM', m.env), VALUE, String(exit));
  }
  // No message names a directory of the machine.
  for (const text of ['NO LINE', '']) {
    const x = await machine(text);
    try {
      await readMachineKey(x.state, 'TEAM', x.env);
    } catch (error) {
      assert.equal((error as Error).message.includes(x.base), false);
      assert.equal((error as Error).message.includes(MACHINE), true);
    }
  }
});
