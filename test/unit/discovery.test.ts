import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { discoverSources, skillName } from '../../src/project/discovery.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

test('an empty directory has no sources', async () => {
  const root = await makeTempDir('vgv-unit-');
  assert.deepEqual(discoverSources(root), { contextSources: [], skills: [], skipped: [] });
});

test('skillName reads the front matter name and falls back to the directory', () => {
  assert.equal(skillName('---\nname: kb-wiki\ndescription: x\n---\nbody', 'dir'), 'kb-wiki');
  assert.equal(skillName('---\nname: "quoted name"\n---\n', 'dir'), 'quoted name');
  assert.equal(skillName('no front matter\nname: nope', 'dir'), 'dir');
  assert.equal(skillName('---\ndescription: x\n---\n', 'dir'), 'dir');
});

test('broken links, directories named like files and identical files are reported, not saved', async () => {
  const root = await makeTempDir('vgv-unit-');
  await mkdir(join(root, 'CLAUDE.md'));
  await symlink(join(root, 'missing.md'), join(root, 'AGENTS.md'));
  await mkdir(join(root, 'kb/wiki'), { recursive: true });
  await writeFile(join(root, 'kb/wiki/index.md'), '# Index\n');
  await symlink('wiki/index.md', join(root, 'kb/index.md'));
  await mkdir(join(root, '.agents/skills/not-a-skill'), { recursive: true });

  const found = discoverSources(root);
  assert.deepEqual(found.contextSources.map((s) => s.path), ['kb/wiki/index.md']);
  assert.deepEqual(found.skills, []);
  assert.deepEqual(found.skipped, [
    { path: 'AGENTS.md', reason: 'broken symbolic link' },
    { path: 'CLAUDE.md', reason: 'not a regular file' },
    { path: 'kb/index.md', reason: 'same file as kb/wiki/index.md' },
  ]);
});

test('a digest changes with the content', async () => {
  const root = await makeTempDir('vgv-unit-');
  await writeFile(join(root, 'AGENTS.md'), 'one');
  const before = discoverSources(root).contextSources[0]?.digest;
  await writeFile(join(root, 'AGENTS.md'), 'two');
  const after = discoverSources(root).contextSources[0]?.digest;
  assert.ok(before && after && before !== after);
});
