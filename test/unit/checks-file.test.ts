// The checks file is project content: every field is validated, and a file
// with a mistake is refused as a whole, with the first problem named.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { ChecksFileError, covers, overlaps, parseChecksFile } from '../../src/project/checks-file.ts';

const file = (checks: unknown, extra: Record<string, unknown> = {}): string => JSON.stringify({ schemaVersion: 1, checks, ...extra });
const one = (overrides: Record<string, unknown>): string => file([{ name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], ...overrides }]);

test('a check gets its defaults, and its paths are normalized', () => {
  assert.deepEqual(parseChecksFile(one({})), [
    { name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], timeoutSeconds: 300, unstable: false, appliesTo: [], dependsOn: [], hidden: [] },
  ]);
  assert.deepEqual(parseChecksFile(one({ timeoutSeconds: 20, unstable: true, appliesTo: ['./src/', 'src'], dependsOn: ['test', 'package.json'] })), [
    { name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], timeoutSeconds: 20, unstable: true, appliesTo: ['src'], dependsOn: ['test', 'package.json'], hidden: [] },
  ]);
  assert.deepEqual(parseChecksFile(file([])), []);
});

test('a file with a mistake is refused, and the problem is named', () => {
  const refused: [string, RegExp][] = [
    ['not json', /not valid JSON/],
    ['[]', /must be a JSON object/],
    [JSON.stringify({ checks: [] }), /"schemaVersion" must be 1/],
    [file([], { schemaVersion: 2 }), /"schemaVersion" must be 1/],
    [file({}), /"checks" must be a list/],
    [file([], { commands: [] }), /unknown field "commands"/],
    // A command line is a list of arguments, never one string for a shell.
    [one({ run: 'bun test' }), /checks\[0\]\.run must be the command as a list/],
    [one({ run: [] }), /checks\[0\]\.run must be the command as a list/],
    [one({ run: ['bun', 3] }), /checks\[0\]\.run\[1\] must be a string/],
    [one({ run: ['  ', 'x'] }), /checks\[0\]\.run\[0\] must be a string .* that names the program/],
    [one({ run: ['bun', 'a\0b'] }), /checks\[0\]\.run\[1\] must be a string/],
    [one({ name: 'Unit Tests' }), /checks\[0\]\.name must be/],
    [one({ name: '' }), /checks\[0\]\.name must be/],
    [one({ expected: '  ' }), /checks\[0\]\.expected must say what passing shows/],
    [one({ timeoutSeconds: 0 }), /timeoutSeconds must be a whole number from 1 to 3600/],
    [one({ timeoutSeconds: 3601 }), /timeoutSeconds must be a whole number/],
    [one({ timeoutSeconds: 1.5 }), /timeoutSeconds must be a whole number/],
    [one({ unstable: 'yes' }), /unstable must be true or false/],
    [one({ appliesTo: 'src' }), /appliesTo must be a list/],
    [one({ appliesTo: ['../outside'] }), /appliesTo\[0\] must be a project-relative path/],
    [one({ dependsOn: ['/etc/passwd'] }), /dependsOn\[0\] must be a project-relative path/],
    [one({ hidden: 'test/holdout' }), /hidden must be a list/],
    [one({ hidden: ['/etc/passwd'] }), /hidden\[0\] must be a project-relative path/],
    [one({ hidden: ['ok', '../outside'] }), /hidden\[1\] must be a project-relative path/],
    [one({ hidden: [3] }), /hidden\[0\] must be a project-relative path/],
    [one({ hidden: ['.'] }), /hidden\[0\] must be a project-relative path/],
    [one({ hidden: ['.vigivela/secrets'] }), /hidden\[0\] must not lie in \.vigivela/],
    [one({ hidden: ['./.vigivela/checks.json'] }), /hidden\[0\] must not lie in \.vigivela/],
    [one({ hidden: Array.from({ length: 65 }, (_, i) => `p${i}`) }), /hidden must be a list of at most 64/],
    [one({ env: { TOKEN: 'x' } }), /checks\[0\] has unknown field "env"/],
    [one({ shell: true }), /checks\[0\] has unknown field "shell"/],
    [file([{ name: 'a', expected: 'x', run: ['true'] }, { name: 'a', expected: 'y', run: ['false'] }]), /the check name "a" is used twice/],
    [file(Array.from({ length: 65 }, (_, i) => ({ name: `c${i}`, expected: 'x', run: ['true'] }))), /at most 64 checks/],
  ];
  for (const [content, problem] of refused) {
    assert.throws(() => parseChecksFile(content), (error) => error instanceof ChecksFileError && problem.test(error.message), `${content.slice(0, 80)} must be refused with ${problem}`);
  }
});

test('`hidden` is a list of project paths, normalized as `dependsOn` is; absent means none', () => {
  assert.deepEqual(parseChecksFile(one({ hidden: ['./test/holdout/', 'test/holdout', 'keys/a.key'] }))[0]?.hidden, ['test/holdout', 'keys/a.key']);
  assert.deepEqual(parseChecksFile(one({}))[0]?.hidden, []);
  assert.deepEqual(parseChecksFile(one({ hidden: [] }))[0]?.hidden, []);
});

test('a path covers itself and what lies under it, and nothing that only starts with the same letters', () => {
  assert.equal(covers('src', 'src'), true);
  assert.equal(covers('src', 'src/a/b.ts'), true);
  assert.equal(covers('src', 'src2/a.ts'), false);
  assert.equal(covers('src/a.ts', 'src'), false);
  assert.equal(overlaps('src/a.ts', 'src'), true);
  assert.equal(overlaps('src', 'src/a.ts'), true);
  assert.equal(overlaps('src', 'test'), false);
  assert.equal(overlaps('src', 'srcs'), false);
});
