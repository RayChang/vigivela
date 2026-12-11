import assert from 'node:assert/strict';
import { test } from 'bun:test';
import { ancestors, isWithin, toProjectRelative } from '../../src/project/resolve.ts';

test('isWithin compares path segments, not string prefixes', () => {
  assert.equal(isWithin('/work/app', '/work/app'), true);
  assert.equal(isWithin('/work/app', '/work/app/src/x.ts'), true);
  assert.equal(isWithin('/work/app', '/work/app2'), false);
  assert.equal(isWithin('/work/app', '/work'), false);
  assert.equal(isWithin('/work/app', '/work/app/..foo'), true);
  assert.equal(isWithin('/', '/anything'), true);
});

test('ancestors walks up to the filesystem root', () => {
  assert.deepEqual(ancestors('/a/b/c'), ['/a/b/c', '/a/b', '/a', '/']);
  assert.deepEqual(ancestors('/'), ['/']);
});

test('toProjectRelative resolves against cwd and rejects paths outside the root', () => {
  assert.equal(toProjectRelative('/p', '/p/sub', 'notes.md'), 'sub/notes.md');
  assert.equal(toProjectRelative('/p', '/p/sub', '../AGENTS.md'), 'AGENTS.md');
  assert.equal(toProjectRelative('/p', '/p', '/p/kb/index.md'), 'kb/index.md');
  assert.equal(toProjectRelative('/p', '/p', '../q/x.md'), undefined);
});
