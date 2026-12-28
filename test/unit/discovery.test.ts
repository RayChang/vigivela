import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { numbersLeftOut } from '../../src/cli/interactive.ts';
import type { SourceSet } from '../../src/core/contracts.ts';
import { discoverSources, inspectFile, skillDescription, skillName } from '../../src/project/discovery.ts';
import { selectSources } from '../../src/project/selection.ts';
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

test('what a skill is for is read from its front matter, on one line, or not at all', () => {
  const of = (...lines: string[]): string | null => skillDescription(`---\nname: x\n${lines.join('\n')}\n---\nbody\n`);
  assert.equal(of('description: How refunds are made.'), 'How refunds are made.');
  assert.equal(of('description: "Quoted: with a colon"', 'license: MIT'), 'Quoted: with a colon');
  assert.equal(of('description: >-', '  Folded over', '  two lines.', 'other: 1'), 'Folded over two lines.');
  assert.equal(of('description: Use when: the text is no YAML'), 'Use when: the text is no YAML');
  for (const lines of [['license: MIT'], ['description:'], ['description: 3'], [`description: ${'x'.repeat(2_001)}`]]) assert.equal(of(...lines), null);
  assert.equal(skillDescription('description: no front matter\n'), null);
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

test('what was left out stays out until it is added again, and one that was left out may be left out again', async () => {
  const root = await makeTempDir('vgv-unit-');
  await writeFile(join(root, 'AGENTS.md'), 'a\n');
  await writeFile(join(root, 'CLAUDE.md'), 'c\n');
  await writeFile(join(root, 'notes.md'), 'n\n');
  await mkdir(join(root, '.agents/skills/one'), { recursive: true });
  await writeFile(join(root, '.agents/skills/one/SKILL.md'), '---\nname: one\n---\n');
  const select = (saved: SourceSet | null, over: { add?: string[]; exclude?: string[] } = {}): SourceSet =>
    selectSources({ root, cwd: root, discovered: discoverSources(root), saved, add: over.add ?? [], exclude: over.exclude ?? [] }).toSave;
  const paths = (s: SourceSet): unknown => [[...s.contextSources, ...s.skills].map((x) => x.path), s.leftOut];
  const first = select(null, { add: ['notes.md'], exclude: ['CLAUDE.md', '.agents/skills/one'] });
  assert.deepEqual(paths(first), [['AGENTS.md', 'notes.md'], ['.agents/skills/one/SKILL.md', 'CLAUDE.md']]);
  assert.deepEqual(paths(select(first)), paths(first));
  assert.deepEqual(paths(select(first, { exclude: ['CLAUDE.md'] })), paths(first), 'a script that names it each time');
  const back = select(first, { add: ['CLAUDE.md'] });
  assert.deepEqual(paths(back), [['AGENTS.md', 'CLAUDE.md', 'notes.md'], ['.agents/skills/one/SKILL.md']]);
  assert.equal(select(back, { add: ['.agents/skills/one'] }).leftOut, undefined);
  // One that was added by hand is gone with that: nothing finds it again.
  assert.deepEqual(paths(select(first, { exclude: ['notes.md'] })), [['AGENTS.md'], ['.agents/skills/one/SKILL.md', 'CLAUDE.md']]);
});

test('the numbers to leave out are single ones, ranges, or all but some', () => {
  assert.deepEqual(numbersLeftOut('', 9), []);
  assert.deepEqual(numbersLeftOut('2, 5-7 9', 9), [2, 5, 6, 7, 9]);
  assert.deepEqual(numbersLeftOut('only 3 7', 9), [1, 2, 4, 5, 6, 8, 9]);
  assert.deepEqual(numbersLeftOut('Only 2-8', 9), [1, 9]);
  for (const wrong of ['0', '10', '7-5', '3-12', 'x', 'only', '2 - 4', '3.5']) assert.throws(() => numbersLeftOut(wrong, 9), /is not a number from the list|"only" needs/);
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
