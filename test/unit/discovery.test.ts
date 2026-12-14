import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { discoverSources, inspectFile, skillName } from '../../src/project/discovery.ts';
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

test('a file of the secrets directory is never a context document, by its path or through a link', async () => {
  const root = await makeTempDir('vgv-unit-');
  await mkdir(join(root, '.vigivela/secrets'), { recursive: true });
  await writeFile(join(root, '.vigivela/secrets/keys.env'), 'TEAM=sk-made-up-key-0123\n');
  await writeFile(join(root, '.vigivela/policy.json'), '{}\n');
  await symlink('.vigivela/secrets/keys.env', join(root, 'NOTES.md'));
  await symlink('secrets', join(root, '.vigivela/handy'));
  const kept = { status: 'skipped', reason: "lies in the project's secrets directory, which no executor is given" };
  for (const path of ['.vigivela/secrets/keys.env', 'NOTES.md', '.vigivela/handy/keys.env']) assert.deepEqual(inspectFile(root, path), kept, path);
  assert.equal(inspectFile(root, '.vigivela/policy.json').status, 'ok');
  assert.equal(inspectFile(root, '.vigivela/secrets/absent').status, 'missing');
});

// A file system that ignores case: the directory is the same one whatever case it is named in.
test.skipIf(process.platform !== 'darwin')('a file of the secrets directory is never a context document, named in another case or kept under another case on disk', async () => {
  const kept = { status: 'skipped', reason: "lies in the project's secrets directory, which no executor is given" };
  const shouting = await makeTempDir('vgv-unit-');
  await mkdir(join(shouting, '.vigivela/secrets'), { recursive: true });
  await writeFile(join(shouting, '.vigivela/secrets/keys.env'), 'TEAM=sk-made-up-key-0123\n');
  for (const path of ['.VIGIVELA/SECRETS/keys.env', '.Vigivela/secrets/keys.env', '.vigivela/Secrets/KEYS.ENV']) assert.deepEqual(inspectFile(shouting, path), kept, path);
  // The directory is named in capitals on disk, and asked for by its usual name.
  const disk = await makeTempDir('vgv-unit-');
  await mkdir(join(disk, '.Vigivela/Secrets'), { recursive: true });
  await writeFile(join(disk, '.Vigivela/Secrets/keys.env'), 'TEAM=sk-made-up-key-0123\n');
  for (const path of ['.vigivela/secrets/keys.env', '.Vigivela/Secrets/keys.env', '.VIGIVELA/SECRETS/keys.env']) assert.deepEqual(inspectFile(disk, path), kept, path);
});
