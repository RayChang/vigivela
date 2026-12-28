// What an order changed of the scripts that the project's checks run.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { changeWords } from '../../src/core/words.ts';
import { changedIn, holdsScripts, runsByName, scriptsPoint } from '../../src/engine/changed-scripts.ts';

const file = (scripts: Record<string, string>, more: Record<string, unknown> = {}): string => JSON.stringify({ name: 'x', scripts, ...more });

test('a script that was changed, taken out or put around another is told; a new one and any other change of the file are not', () => {
  const before = file({ lint: 'eslint .', test: 'bun run test:unit', 'test:unit': 'bun test' });
  const names = (after: string | null): (string | null)[] => changedIn('package.json', before, after).map((c) => c.name);
  assert.deepEqual(names(file({ lint: 'true', test: 'bun run test:unit', 'test:unit': 'bun test' })), ['lint']);
  // The script the check runs is as it was, and the one it calls is emptied.
  assert.deepEqual(names(file({ lint: 'eslint .', test: 'bun run test:unit', 'test:unit': 'true' })), ['test:unit']);
  assert.deepEqual(names(file({ lint: 'eslint .', test: 'bun run test:unit' })), ['test:unit']);
  assert.deepEqual(names(file({ lint: 'eslint .', test: 'bun run test:unit', 'test:unit': 'bun test', pretest: 'rm -r test' })), ['pretest']);
  assert.deepEqual(names(file({ lint: 'eslint .', test: 'bun run test:unit', 'test:unit': 'bun test', dev: 'vite', prepare: 'x' }, { dependencies: { a: '1' } })), []);
  assert.deepEqual(names(null), ['lint', 'test', 'test:unit']);
  assert.deepEqual(names('no JSON'), [null]);
  assert.deepEqual(changedIn('package.json', null, before), [], 'a file the order made');
  assert.deepEqual(changedIn('app/Makefile', 'test:\n\tpytest\n', 'test:\n\ttrue\n'), [{ path: 'app/Makefile', name: null, before: null, after: null }]);
  assert.equal(changeWords({ path: 'package.json', name: 'lint', before: 'eslint .', after: 'true' }), 'package.json, script lint: was "eslint .", is now "true"');
});

test('it matters where an accepted check runs something by name, or a script file that may', () => {
  const by = (...run: string[]): boolean => runsByName({ run });
  assert.deepEqual([by('bun', 'run', 'lint'), by('make', 'test'), by('bash', '-c', "cd 'app' && npm test"), by('sh', 'tools/test.sh'), by('./check.sh')], [true, true, true, true, true]);
  assert.deepEqual([by('npx', 'turbo', 'run', 'test'), by('pnpm', 'exec', 'nx', 'test'), by('deno', 'task', 'test'), by('node', '--run', 'test'), by('bash', '-c', 'CI=1 npm test')], [true, true, true, true, true]);
  // Behind words that only start it.
  for (const line of ['if true; then npm test; fi', 'time npm test', 'timeout 60 make test', 'env CI=1 npm test', '{ ! npm test; }']) assert.equal(by('bash', '-c', line), true, line);
  for (const run of [['pytest', '-q'], ['go', 'test', './...'], ['.venv/bin/ruff', 'check'], ['bun', 'test'], ['npx', 'eslint', '.'], ['bun', 'x', 'vitest'], ['pnpm', 'exec', 'eslint'], ['pytest', 'tests/make'], ['bash', '-c', "cd 'app' && pytest"], ['deno', 'test'], ['bun', 'run', 'tools/check.ts']]) assert.equal(by(...run), false, run.join(' '));
  assert.deepEqual(['package.json', 'apps/a/package.json', 'Makefile', '.justfile', 'tsconfig.json', 'package.json.md'].map(holdsScripts), [true, true, true, true, false, false]);
  const point = scriptsPoint([{ path: 'package.json', name: 'lint', before: 'eslint .', after: 'true' }], ['lint']);
  assert.equal(point.id, 'check:SCRIPTS');
  assert.ok(point.check.kind === 'human' && point.check.procedure?.includes('- package.json, script lint: was "eslint .", is now "true"'));
});
