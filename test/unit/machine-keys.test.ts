// Writing a key into the machine's key file, and reading a key from a terminal
// without showing it. Every key here is made up.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { EventEmitter } from 'node:events';
import { dirname, join } from 'node:path';
import { promptSecret, type SecretInput, type SecretOutput } from '../../src/cli/secret-prompt.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { machineKeyFileOf, machineSecretsDirOf, writeMachineKey } from '../../src/project/machine-keys.ts';
import { KeyFileProblem, readMachineKey } from '../../src/project/secrets.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const VALUE = 'sk-made-up-key-0123';
const OTHER = 'sk-made-up-other-456';
const modeOf = (path: string): number => lstatSync(path).mode & 0o777;

async function state(): Promise<{ dir: string; file: string; env: NodeJS.ProcessEnv }> {
  const base = await makeTempDir('vgv-machine-keys-');
  const dir = join(base, 'state');
  mkdirSync(dir);
  // PATH without git: nothing tracks the file.
  return { dir, file: machineKeyFileOf(dir), env: { PATH: join(base, 'no-bin') } };
}

const refuses = async (run: Promise<unknown>, message: RegExp, secrets: string[] = [VALUE, OTHER]): Promise<void> => {
  try {
    await run;
  } catch (error) {
    assert.ok(error instanceof KeyFileProblem, String(error));
    assert.match(error.message, message);
    for (const secret of secrets.filter((x) => x !== '')) assert.equal(error.message.includes(secret), false, 'an error carries no value');
    return;
  }
  assert.fail('the write was made');
};

test('a new file is made closed, with a header of comments and the one line', async () => {
  const s = await state();
  assert.equal(await writeMachineKey(s.dir, 'ANTHROPIC_API_KEY', VALUE, s.env), 'added');
  assert.equal(modeOf(machineSecretsDirOf(s.dir)), 0o700);
  assert.equal(modeOf(s.file), 0o600);
  const text = readFileSync(s.file, 'utf8');
  assert.match(text, /^# Keys Vigivela may use on this machine/);
  assert.match(text, /--credential machine:ANTHROPIC_API_KEY/);
  assert.equal(text.endsWith(`ANTHROPIC_API_KEY=${VALUE}\n`), true);
  assert.equal(text.split('\n').filter((line) => line !== '' && !line.startsWith('#')).length, 1);
  assert.equal(await readMachineKey(s.dir, 'ANTHROPIC_API_KEY', s.env), VALUE);
  assert.deepEqual(readdirSync(machineSecretsDirOf(s.dir)), ['keys.env']);
});

test('a line is added, then replaced; every other line and comment stays as it was', async () => {
  const s = await state();
  mkdirSync(machineSecretsDirOf(s.dir), { mode: 0o700 });
  const before = `# my keys\n\nFIRST=${VALUE}\n  # indented note\nexport SECOND = "${OTHER}"\nEMPTY=\n# last note`;
  writeFileSync(s.file, before, { mode: 0o600 });
  assert.equal(await writeMachineKey(s.dir, 'THIRD', 'sk-made-up-third', s.env), 'added');
  assert.equal(readFileSync(s.file, 'utf8'), `${before}\nTHIRD=sk-made-up-third\n`, 'a missing last line break is put first');
  assert.equal(await writeMachineKey(s.dir, 'FIRST', 'sk-made-up-new', s.env), 'replaced');
  assert.equal(readFileSync(s.file, 'utf8'), `# my keys\n\nFIRST=sk-made-up-new\n  # indented note\nexport SECOND = "${OTHER}"\nEMPTY=\n# last note\nTHIRD=sk-made-up-third\n`);
  // A name without a value is a line to fill in.
  assert.equal(await writeMachineKey(s.dir, 'EMPTY', VALUE, s.env), 'replaced');
  assert.equal(readFileSync(s.file, 'utf8').split('\n')[5], `EMPTY=${VALUE}`);
  // A line with an export is replaced where it stands.
  assert.equal(await writeMachineKey(s.dir, 'SECOND', VALUE, s.env), 'replaced');
  assert.equal(readFileSync(s.file, 'utf8').split('\n')[4], `SECOND=${VALUE}`);
  assert.equal(modeOf(s.file), 0o600);
  assert.equal(await readMachineKey(s.dir, 'FIRST', s.env), 'sk-made-up-new');
  assert.deepEqual(readdirSync(machineSecretsDirOf(s.dir)), ['keys.env']);
  // A comment that mentions a name is no line of it.
  writeFileSync(s.file, `# NAME=old\n`, { mode: 0o600 });
  assert.equal(await writeMachineKey(s.dir, 'NAME', VALUE, s.env), 'added');
  assert.equal(readFileSync(s.file, 'utf8'), `# NAME=old\nNAME=${VALUE}\n`);
});

test('a file that is closed to others but only readable by its owner is replaced by one the owner can use', async () => {
  const s = await state();
  await writeMachineKey(s.dir, 'A', VALUE, s.env);
  chmodSync(s.file, 0o400);
  assert.equal(await writeMachineKey(s.dir, 'B', OTHER, s.env), 'added');
  assert.equal(modeOf(s.file), 0o600);
  assert.equal(await readMachineKey(s.dir, 'A', s.env), VALUE);
});

test('a name or a value the reader would not take is refused before anything is touched', async () => {
  const s = await state();
  for (const name of ['', '-w', 'a b', 'a=b', 'x'.repeat(65), 'a\nb']) await refuses(writeMachineKey(s.dir, name, VALUE, s.env), /^a name is a plain word/);
  for (const value of ['', 'two words', 'tab\there', 'line\nbreak', 'x'.repeat(4097), 'é', '\u0000']) {
    await refuses(writeMachineKey(s.dir, 'A', value, s.env), /^a key is one run of printable characters/, [value]);
  }
  assert.equal(existsSync(machineSecretsDirOf(s.dir)), false, 'not even the directory was made');
});

test('a file the reader would refuse is refused, and its bytes stay as they were, with no temporary file beside it', async () => {
  const s = await state();
  const dir = machineSecretsDirOf(s.dir);
  mkdirSync(dir, { mode: 0o700 });
  const damaged: { text: string | Buffer; mode: number; message: RegExp }[] = [
    { text: `${VALUE}\n`, mode: 0o600, message: /^line 1 of the machine's key file is not NAME=value$/ },
    { text: `A=${VALUE}\nA=${OTHER}\n`, mode: 0o600, message: /has the same name on lines 1 and 2$/ },
    { text: `A=${VALUE} # note\n`, mode: 0o600, message: /has a value that is not one run of printable characters/ },
    { text: `A=${VALUE}\n`, mode: 0o644, message: /can be read or changed by others than its owner \(mode 644\)/ },
    { text: Buffer.from([0x54, 0x3d, 0xff, 0xfe]), mode: 0o600, message: /is not a text file$/ },
    { text: `A=${VALUE}\n${'#'.repeat(64 * 1024)}\n`, mode: 0o600, message: /a key file of more than 65536 is not read$/ },
  ];
  for (const d of damaged) {
    writeFileSync(s.file, d.text, { mode: d.mode });
    chmodSync(s.file, d.mode);
    const before = readFileSync(s.file);
    await refuses(writeMachineKey(s.dir, 'B', 'sk-made-up-new', s.env), d.message);
    assert.deepEqual(readFileSync(s.file), before);
    assert.equal(modeOf(s.file), d.mode);
    assert.deepEqual(readdirSync(dir), ['keys.env']);
  }
  // A link, and a directory that is a link.
  const real = join(dirname(s.dir), 'real.env');
  writeFileSync(real, `A=${VALUE}\n`, { mode: 0o600 });
  renameSync(s.file, `${s.file}.old`);
  symlinkSync(real, s.file);
  await refuses(writeMachineKey(s.dir, 'B', OTHER, s.env), /^the machine's key file is a link/);
  assert.equal(readFileSync(real, 'utf8'), `A=${VALUE}\n`);
  assert.deepEqual(readdirSync(dir).sort(), ['keys.env', 'keys.env.old']);
  const kept = join(dirname(s.dir), 'kept');
  mkdirSync(kept, { mode: 0o700 });
  const other = join(dirname(s.dir), 'state2');
  mkdirSync(other);
  symlinkSync(kept, machineSecretsDirOf(other));
  await refuses(writeMachineKey(other, 'B', OTHER, s.env), /^the directory of the machine's key file is a link/);
  assert.deepEqual(readdirSync(kept), []);
});

test('a line that would make the file too large to be read is not written', async () => {
  const s = await state();
  mkdirSync(machineSecretsDirOf(s.dir), { mode: 0o700 });
  const before = `A=${VALUE}\n#${'-'.repeat(64 * 1024 - VALUE.length - 6)}\n`;
  writeFileSync(s.file, before, { mode: 0o600 });
  assert.equal(await readMachineKey(s.dir, 'A', s.env), VALUE, 'full, and still read');
  await refuses(writeMachineKey(s.dir, 'B', OTHER, s.env), /^the machine's key file would have more than 65536 bytes with this line/);
  assert.equal(readFileSync(s.file, 'utf8'), before);
  assert.deepEqual(readdirSync(machineSecretsDirOf(s.dir)), ['keys.env']);
});

test('a file that git tracks is refused and left as it is', async () => {
  const s = await state();
  await writeMachineKey(s.dir, 'A', VALUE, s.env);
  const bin = join(dirname(s.dir), 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'git'), '#!/bin/sh\nexit 0\n');
  chmodSync(join(bin, 'git'), 0o755);
  const before = readFileSync(s.file);
  await refuses(writeMachineKey(s.dir, 'B', OTHER, { PATH: bin }), /is tracked by git/);
  assert.deepEqual(readFileSync(s.file), before);
});

test('no temporary file is left when the write fails', async () => {
  const s = await state();
  await writeMachineKey(s.dir, 'A', VALUE, s.env);
  const dir = machineSecretsDirOf(s.dir);
  // The file cannot be replaced: a directory stands where the rename lands, so the rename fails after the temporary file was written.
  renameSync(s.file, join(dirname(s.dir), 'aside.env'));
  mkdirSync(s.file);
  // The reader sees a directory where the file should be: refused before anything is written.
  await refuses(writeMachineKey(s.dir, 'B', OTHER, s.env), /is not a plain file$/);
  assert.deepEqual(readdirSync(dir), ['keys.env']);
  // A directory that cannot be written into.
  const ro = await state();
  await writeMachineKey(ro.dir, 'A', VALUE, ro.env);
  chmodSync(machineSecretsDirOf(ro.dir), 0o500);
  try {
    if (process.getuid?.() !== 0) {
      await refuses(writeMachineKey(ro.dir, 'B', OTHER, ro.env), /^the machine's key file could not be written \(EACCES\)$/);
      assert.deepEqual(readdirSync(machineSecretsDirOf(ro.dir)), ['keys.env']);
      assert.equal(readFileSync(ro.file, 'utf8').includes(OTHER), false);
    }
  } finally {
    chmodSync(machineSecretsDirOf(ro.dir), 0o700);
  }
});

test('the reader gives back exactly the value that was written, awkward ones too', async () => {
  const s = await state();
  const values = [
    VALUE,
    'a=b=c',
    '=leading',
    'trailing=',
    'with#hash',
    '#starts-with-hash',
    '"double"',
    "'single'",
    '"',
    "'",
    '""',
    "''",
    '"mixed\'',
    '\'"nested"\'',
    '"""',
    'export',
    'NAME=value',
    'a'.repeat(4096),
    '$HOME`id`\\n\\',
  ];
  for (const [i, value] of values.entries()) {
    const name = `K${i}`;
    assert.equal(await writeMachineKey(s.dir, name, value, s.env), 'added', value);
    // Again over itself, and with a neighbour.
    assert.equal(await writeMachineKey(s.dir, name, value, s.env), 'replaced', value);
  }
  for (const [i, value] of values.entries()) assert.equal(await readMachineKey(s.dir, `K${i}`, s.env), value, value);
});

// --- The prompt -----------------------------------------------------------------------

class FakeInput extends EventEmitter implements SecretInput {
  isTTY: boolean | undefined = true;
  isRaw = false;
  modes: boolean[] = [];
  resumed = 0;
  paused = 0;
  setRawMode = (mode: boolean): void => {
    this.modes.push(mode);
    this.isRaw = mode;
  };
  resume = (): void => {
    this.resumed += 1;
  };
  pause = (): void => {
    this.paused += 1;
  };
}

class FakeOutput implements SecretOutput {
  isTTY: boolean | undefined = true;
  written: string[] = [];
  write = (text: string): void => {
    this.written.push(text);
  };
  all = (): string => this.written.join('');
}

// Types what is given, one chunk after the other, once the prompt listens.
async function typed(chunks: (string | Buffer)[], question = 'Key: '): Promise<{ answer: string | null; input: FakeInput; output: FakeOutput }> {
  const input = new FakeInput();
  const output = new FakeOutput();
  const run = promptSecret(question, { input, output });
  await Promise.resolve();
  for (const chunk of chunks) input.emit('data', chunk);
  return { answer: await run, input, output };
}

test('a key is read from one line; the question is shown and nothing of the input is written', async () => {
  const r = await typed([`${VALUE}\r`]);
  assert.equal(r.answer, VALUE);
  assert.equal(r.output.all(), 'Key: \n', 'the question and a line break, not a character of the key, not its length');
  assert.deepEqual(r.input.modes, [true, false], 'raw while reading, as it was after');
  assert.equal(r.input.listenerCount('data'), 0);
  assert.equal(r.input.paused, 1);
  // Enter as a line feed, and typed key by key.
  assert.equal((await typed([`${VALUE}\n`])).answer, VALUE);
  const keys = [...VALUE, '\r'];
  const byKey = await typed(keys);
  assert.equal(byKey.answer, VALUE);
  assert.equal(byKey.output.all(), 'Key: \n');
});

test('backspace takes the last character, Ctrl-U the whole line, and blanks at both ends are trimmed', async () => {
  assert.equal((await typed(['abcX', '\x7f', 'd', '\r'])).answer, 'abcd');
  assert.equal((await typed(['abc', '\b', '\b', 'z\r'])).answer, 'az');
  assert.equal((await typed(['\x7f\x7f', 'ab\r'])).answer, 'ab', 'a backspace on an empty line is nothing');
  assert.equal((await typed(['wrong', '\x15', `${VALUE}\r`])).answer, VALUE);
  assert.equal((await typed([`  ${VALUE} \t\r`])).answer, VALUE);
  assert.equal((await typed(['   \r'])).answer, '');
  // A backspace takes a whole character, not half of one.
  assert.equal((await typed(['a€', '\x7f', 'b\r'])).answer, 'ab');
});

test('Ctrl-C and Ctrl-D cancel, and the terminal is put back with a line break', async () => {
  for (const key of ['\x03', '\x04']) {
    const r = await typed([`${VALUE}`, key, 'more\r']);
    assert.equal(r.answer, null);
    assert.equal(r.output.all(), 'Key: \n');
    assert.deepEqual(r.input.modes, [true, false]);
    assert.equal(r.input.listenerCount('data'), 0);
  }
  // The input ends.
  const input = new FakeInput();
  const output = new FakeOutput();
  const run = promptSecret('Key: ', { input, output });
  await Promise.resolve();
  input.emit('end');
  assert.equal(await run, null);
  assert.equal(output.all(), 'Key: \n');
});

test('arrow keys, other escape sequences and the markers of a bracketed paste are ignored', async () => {
  assert.equal((await typed([`ab\x1b[D\x1b[Ac\x1b[3~d\x1bOPe\x1b[1;5C\r`])).answer, 'abcde');
  assert.equal((await typed([`\x1b[200~${VALUE}\x1b[201~\r`])).answer, VALUE);
  // A sequence cut between two chunks.
  assert.equal((await typed(['ab\x1b', '[', '200', '~cd\x1b[201', '~\r'])).answer, 'abcd');
  assert.equal((await typed(['ab\x1b', 'Oc', 'd\r'])).answer, 'abd', 'ESC O takes the one character after it');
});

test('a key pasted in one chunk with its line break is read, and what follows the line break is not', async () => {
  const r = await typed([`${VALUE}\nignored after the line break`]);
  assert.equal(r.answer, VALUE);
  assert.equal(r.output.all(), 'Key: \n');
  assert.equal((await typed([`${VALUE}\r\n`])).answer, VALUE);
});

test('a multi-byte character split over two chunks arrives whole', async () => {
  const bytes = Buffer.from('k€y\r');
  const euro = bytes.indexOf(0xe2);
  const r = await typed([bytes.subarray(0, euro + 1), bytes.subarray(euro + 1, euro + 2), bytes.subarray(euro + 2)]);
  assert.equal(r.answer, 'k€y');
  const smile = Buffer.from('a😀b\r');
  const at = smile.indexOf(0xf0);
  assert.equal((await typed([smile.subarray(0, at + 2), smile.subarray(at + 2)])).answer, 'a😀b');
});

test('control characters other than the ones it knows are not part of the key', async () => {
  assert.equal((await typed([`a\x01b\x07c\x00d\r`])).answer, 'abcd');
});

test('no character of the key reaches the output, on any way out', async () => {
  const runs = [[`${VALUE}\r`], [`${VALUE}\x03`], [`${VALUE}\x15${VALUE}\x7f\r`], [`\x1b[200~${VALUE}\x1b[201~\r`]];
  for (const chunks of runs) {
    const r = await typed(chunks, 'Anthropic key: ');
    assert.equal(r.output.all(), 'Anthropic key: \n');
  }
});

test('the terminal is put back, and a line break written, when the input fails', async () => {
  const input = new FakeInput();
  const output = new FakeOutput();
  const run = promptSecret('Key: ', { input, output });
  await Promise.resolve();
  input.emit('data', 'abc');
  input.emit('error', new Error('the terminal went away'));
  await assert.rejects(run, /the terminal went away/);
  assert.deepEqual(input.modes, [true, false]);
  assert.equal(output.all(), 'Key: \n');
  assert.equal(input.listenerCount('data'), 0);
  assert.equal(input.listenerCount('error'), 0);
  // Raw mode that was on before stays on.
  const raw = new FakeInput();
  raw.isRaw = true;
  const out = new FakeOutput();
  const second = promptSecret('Key: ', { input: raw, output: out });
  await Promise.resolve();
  raw.emit('data', 'k\r');
  assert.equal(await second, 'k');
  assert.deepEqual(raw.modes, [true, true]);
  assert.equal(raw.paused, 0);
});

test('where input or output is no terminal the prompt throws a usage error and reads nothing', async () => {
  for (const which of ['input', 'output'] as const) {
    const input = new FakeInput();
    const output = new FakeOutput();
    (which === 'input' ? input : output).isTTY = undefined;
    await assert.rejects(promptSecret('Key: ', { input, output }), (error: unknown) => error instanceof VigivelaError && error.code === 'usage');
    assert.equal(input.listenerCount('data'), 0);
    assert.deepEqual(input.modes, []);
    assert.equal(input.resumed, 0);
    assert.equal(output.all(), '', 'not even the question is written');
  }
});
