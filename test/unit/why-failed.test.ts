// What is said of a command that did not pass when it was tried (src/engine/why-failed.ts).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { dirToShow, whyFailed, type Ended, type Machine } from '../../src/engine/why-failed.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const ended = (of: Partial<Ended>): Ended => ({ run: ['npm', 'run', 'lint'], refused: null, exitCode: 1, timedOut: false, output: '', limitSeconds: 600, stale: null, ...of });
const program = (file: string): void => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, '#!/bin/sh\n');
  chmodSync(file, 0o755);
};

// A home with a Node of the owner's own, under a version manager, and one the wall shows.
async function machine(): Promise<Machine & { home: string; versions: string }> {
  const home = await makeTempDir('vgv-why-');
  const versions = join(home, '.manager', 'v24');
  program(join(versions, 'bin', 'node'));
  mkdirSync(join(versions, 'lib'));
  symlinkSync(versions, join(home, 'session'));
  program(join(home, 'tools', 'node'));
  program(join(home, '.local', 'bin', 'ruff'));
  mkdirSync(join(home, '.local', 'lib'));
  return { home, versions, path: `${join(home, 'session', 'bin')}:${join(home, 'tools')}:${join(home, '.local', 'bin')}`, shown: [join(home, 'tools')], bySetup: true, hidden: [join(home, 'state')], versionOf: async (file) => (file.startsWith(join(home, 'tools')) ? '20.1.0' : '24.2.0') };
}

test('a program that is not there is named, with where the owner has it', async () => {
  const m = await machine();
  for (const [output, exitCode] of [
    ['sh: 1: eslint: not found\n', 127],
    ['/usr/bin/bash: line 1: eslint: command not found\n\u001b[31merror\u001b[0m: script "lint" exited with code 127\n', 1],
    ["/usr/bin/env: ‘eslint’: No such file or directory\n", 127],
    ['make: eslint: No such file or directory\nmake: *** [Makefile:2: lint] Error 127\n', 2],
  ] as const) assert.deepEqual([(await whyFailed(ended({ output, exitCode }), m)).why, (await whyFailed(ended({ output, exitCode }), m)).say], ['program', 'The program "eslint" is not installed.'], output);
  assert.equal((await whyFailed(ended({ run: ['python3', '-m', 'pytest'], output: '/usr/bin/python3: No module named pytest\n' }), m)).say, 'The program "pytest" is not installed.');
  assert.equal((await whyFailed(ended({ run: ['go', 'test'], refused: 'Cannot start go: it is not on the PATH.', exitCode: null }), m)).say, 'The program "go" is not installed.');
  // The owner has it, in a directory the wall does not show; the rest of what lies there is not asked for.
  assert.equal((await whyFailed(ended({ output: 'sh: 1: ruff: not found', exitCode: 127 }), m)).say, `The program "ruff" is installed in ${join(m.home, '.local', 'bin')}, which the wall does not show. To show it: vigivela setup --wall-dir ${join(m.home, 'tools')} --wall-dir ${join(m.home, '.local', 'bin')}`);
  assert.match((await whyFailed(ended({ output: 'sh: 1: ruff: not found', exitCode: 127 }), { ...m, bySetup: false })).say, /start the service with VIGIVELA_WALL_READ=/);
  // A test that prints the words is no missing program.
  assert.equal((await whyFailed(ended({ output: 'GET /x: not found\n1 failed\n' }), { ...m, path: join(m.home, 'tools') })).why, 'project');
});

// Seen on a Mac: git, make and python3 of the system are names that start Apple's tools, which lie elsewhere.
test("where Apple's own tools are not shown it is said with the command that shows them, and nobody is offered an order for it", async () => {
  const m = await machine();
  const output = '$ make lint\nxcode-select: error: No developer tools were found and no install could be requested (possibly because there is no active GUI session).\nerror: script "lint" exited with code 1\n';
  const tools = join(m.home, 'CommandLineTools');
  const absent = await whyFailed(ended({ output }), { ...m, appleTools: null });
  assert.deepEqual([absent.why, absent.say], ['program', "Apple's command line tools (git, make, python3) are not installed. To install them: xcode-select --install"]);
  const hidden = await whyFailed(ended({ output }), { ...m, appleTools: tools });
  assert.deepEqual([hidden.why, hidden.say], ['program', `Apple's command line tools (git, make, python3) are in ${tools}, which the wall does not show. To show it: vigivela setup --wall-dir ${join(m.home, 'tools')} --wall-dir ${tools}`]);
  assert.equal((await whyFailed(ended({ output }), { ...m, appleTools: tools, shown: [tools] })).why, 'project');
});

test('another version behind the wall is told, with the whole command that shows the own one', async () => {
  const m = await machine();
  const seen = await whyFailed(ended({ run: ['bun', 'run', 'build'], output: 'needs at least Node.js v22\n' }), m);
  assert.deepEqual([seen.why, seen.tail], ['version', ['needs at least Node.js v22']]);
  assert.equal(seen.say, `Behind the wall "node" is 20.1.0 (${join(m.home, 'tools', 'node')}); yours is 24.2.0. That may be why. To show it: vigivela setup --wall-dir ${join(m.home, 'tools')} --wall-dir ${m.versions}`);
  assert.equal((await whyFailed(ended({}), { ...m, versionOf: async () => '20.1.0' })).why, 'project');
  // One that has nothing to do with it is not spoken of.
  assert.equal((await whyFailed(ended({ run: ['ruff', 'check'] }), m)).why, 'project');
  assert.equal(dirToShow(join(m.home, 'session', 'bin', 'node'), { home: m.home, hidden: [join(m.versions, 'state')] }), join(m.versions, 'bin'));
  assert.equal(dirToShow(join(m.home, 'run'), { home: m.home, hidden: [] }), null);
});

test('packages and time come before what the project may be at fault for, whose last lines are shown', async () => {
  const m = await machine();
  const stale = { lock: 'bun.lock', install: 'bun install', count: 1, packages: [{ name: 'react', in: '', wanted: '19.0.0', installed: null }] };
  const packages = await whyFailed(ended({ output: 'sh: 1: eslint: not found', exitCode: 127, stale }), m);
  assert.deepEqual([packages.why, /To install them: bun install$/.test(packages.say)], ['packages', true]);
  assert.deepEqual(await whyFailed(ended({ timedOut: true, exitCode: null, stale }), m), { why: 'time', say: 'It did not end within 600 seconds.', tail: [] });
  const output = `${Array.from({ length: 9 }, (_, i) => `line ${i}`).join('\r\n')}\n\n\u001b[1m${'x'.repeat(300)}\u001b[0m\n`;
  assert.deepEqual((await whyFailed(ended({ run: ['make', 'test'], output }), m)).tail, ['line 4', 'line 5', 'line 6', 'line 7', 'line 8', `${'x'.repeat(199)}…`]);
});
