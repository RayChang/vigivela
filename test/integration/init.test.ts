import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import type { ErrorRecord, InitPreview, InitResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import {
  cleanup,
  countRows,
  hasScript,
  makeProject,
  makeSandbox,
  runCli,
  runInTerminal,
  startService,
} from '../helpers/harness.ts';

afterEach(cleanup);

test('--preview shows discoveries without registering the project', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await startService(sb);
  const result = await runCli(sb, project, ['init', '--preview', '--json']);
  assert.equal(result.code, 0, result.stderr);
  const preview = result.json<InitPreview>();
  assert.equal(preview.registered, false);
  assert.equal(preview.projectId, null);
  assert.equal(preview.root, project);
  assert.equal(countRows(sb, 'projects'), 0);
  assert.equal((await runCli(sb, project, ['list', '--json'])).code, EXIT.notRegistered);
});

test('init without --preview or --accept-discovered outside a terminal is a usage error', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await startService(sb);
  const result = await runCli(sb, project, ['init', '--json']);
  assert.equal(result.code, EXIT.usage);
  assert.match(result.json<ErrorRecord>().error.message, /--accept-discovered/);
});

test('init confirms discovered sources, honors --exclude and --add, and executes nothing', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const outside = await makeProject(sb, 'elsewhere');
  await mkdir(join(project, '.agents/skills/demo'), { recursive: true });
  await mkdir(join(project, '.claude/skills'), { recursive: true });
  await mkdir(join(project, 'kb/wiki'), { recursive: true });
  await mkdir(join(project, 'docs'), { recursive: true });
  await mkdir(join(outside, 'foreign'), { recursive: true });
  await writeFile(join(project, 'AGENTS.md'), '# Rules\n');
  await writeFile(join(project, 'CLAUDE.md'), '@AGENTS.md\n');
  await writeFile(join(project, 'kb/wiki/index.md'), '# Index\n');
  await writeFile(join(project, 'docs/rules.md'), 'Extra rules\n');
  await writeFile(join(project, '.agents/skills/demo/SKILL.md'), '---\nname: demo-skill\n---\nDo it.\n');
  await writeFile(join(outside, 'foreign/SKILL.md'), '---\nname: foreign\n---\n');
  await symlink('../../.agents/skills/demo', join(project, '.claude/skills/demo'));
  await symlink(join(outside, 'foreign'), join(project, '.claude/skills/foreign'));
  // A script a careless implementation might run; it must never execute.
  const marker = join(sb.base, 'executed');
  await writeFile(join(project, '.agents/skills/demo/setup.sh'), `#!/bin/sh\ntouch '${marker}'\n`);
  await chmod(join(project, '.agents/skills/demo/setup.sh'), 0o755);
  await startService(sb);

  const preview = (await runCli(sb, project, ['init', '--preview', '--json'])).json<InitPreview>();
  assert.deepEqual(
    preview.toSave.contextSources.map((s) => [s.kind, s.path]),
    [
      ['instructions', 'AGENTS.md'],
      ['instructions', 'CLAUDE.md'],
      ['knowledge', 'kb/wiki/index.md'],
    ],
  );
  assert.deepEqual(
    preview.toSave.skills.map((s) => [s.name, s.path]),
    [['demo-skill', '.agents/skills/demo/SKILL.md']],
  );
  for (const source of [...preview.toSave.contextSources, ...preview.toSave.skills]) {
    assert.match(source.digest, /^sha256:[0-9a-f]{64}$/);
  }
  assert.deepEqual(preview.skipped, [
    { path: '.claude/skills/demo/SKILL.md', reason: 'same file as .agents/skills/demo/SKILL.md' },
    { path: '.claude/skills/foreign/SKILL.md', reason: 'resolves outside the project root' },
  ]);

  const saved = await runCli(sb, project, [
    'init',
    '--accept-discovered',
    '--exclude',
    'CLAUDE.md',
    '--add',
    'docs/rules.md',
    '--json',
  ]);
  assert.equal(saved.code, 0, saved.stdout);
  const result = saved.json<InitResult>();
  assert.deepEqual(
    result.contextSources.map((s) => [s.kind, s.path, s.origin]),
    [
      ['instructions', 'AGENTS.md', 'discovered'],
      ['knowledge', 'docs/rules.md', 'added'],
      ['knowledge', 'kb/wiki/index.md', 'discovered'],
    ],
  );
  assert.deepEqual(
    result.skills.map((s) => s.name),
    ['demo-skill'],
  );

  // Re-running init keeps the project and the source the user added.
  const again = (await runCli(sb, project, ['init', '--accept-discovered', '--json'])).json<InitResult>();
  assert.equal(again.projectId, result.projectId);
  assert.ok(again.contextSources.some((s) => s.path === 'docs/rules.md' && s.origin === 'added'));

  assert.ok(!existsSync(marker), 'discovery must not execute project content');
});

test('--add and --exclude refuse paths they cannot honor', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const outside = await makeProject(sb, 'outside');
  await writeFile(join(outside, 'notes.md'), 'x');
  await startService(sb);
  for (const args of [
    ['--exclude', 'AGENTS.md'],
    ['--add', 'missing.md'],
    ['--add', join(outside, 'notes.md')],
  ]) {
    const result = await runCli(sb, project, ['init', '--accept-discovered', ...args, '--json']);
    assert.equal(result.code, EXIT.usage, `${args.join(' ')} -> ${result.stdout}`);
  }
  assert.equal(countRows(sb, 'projects'), 0);
});

// Needs util-linux script(1) for a pseudo-terminal; reported as skipped without it.
test.skipIf(!hasScript)('interactive init lets a person leave sources out, even with answers typed ahead', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await mkdir(join(project, '.agents/skills/demo'), { recursive: true });
  await writeFile(join(project, 'AGENTS.md'), '# Rules\n');
  await writeFile(join(project, '.agents/skills/demo/SKILL.md'), '---\nname: demo-skill\n---\n');
  await startService(sb);

  // Ctrl+D before answering ends the input: nothing is saved. (script(1) does not
  // forward the end of its own stdin, so the terminal's EOF character is sent.)
  const cancelled = await runInTerminal(sb, project, ['init'], '\x04');
  assert.equal(cancelled.code, EXIT.failure, cancelled.stdout);
  assert.match(cancelled.stdout, /Nothing was saved\./);
  assert.equal(countRows(sb, 'projects'), 0);

  // Leave out source 1 (AGENTS.md), add nothing, confirm.
  const saved = await runInTerminal(sb, project, ['init'], '1\n\ny\n');
  assert.equal(saved.code, 0, saved.stdout);
  assert.match(saved.stdout, /Registered project prj_/);
  const preview = (await runCli(sb, project, ['init', '--preview', '--json'])).json<InitPreview>();
  assert.deepEqual(preview.saved?.contextSources, []);
  assert.deepEqual(
    preview.saved?.skills.map((s) => s.name),
    ['demo-skill'],
  );
});

test('init <path> registers exactly that directory, and the nearest root wins', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const nested = join(project, 'packages', 'tool');
  await mkdir(join(nested, 'src'), { recursive: true });
  await startService(sb);
  const outer = (await runCli(sb, project, ['init', '--accept-discovered', '--json'])).json<InitResult>();
  const inner = (
    await runCli(sb, project, ['init', 'packages/tool', '--accept-discovered', '--json'])
  ).json<InitResult>();
  assert.notEqual(inner.projectId, outer.projectId);
  assert.equal(inner.root, nested);
  const fromSrc = (await runCli(sb, join(nested, 'src'), ['init', '--preview', '--json'])).json<InitPreview>();
  assert.equal(fromSrc.projectId, inner.projectId);
  const fromPackages = (
    await runCli(sb, join(project, 'packages'), ['init', '--preview', '--json'])
  ).json<InitPreview>();
  assert.equal(fromPackages.projectId, outer.projectId);
});

const modeOf = (path: string): number => lstatSync(path).mode & 0o777;
const KEY_FILE = '.vigivela/secrets/keys.env';

test('init makes the place for the project\'s keys: a closed directory and a key file without a key; a preview makes nothing, and a second init leaves what is there', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await startService(sb);

  const preview = await runCli(sb, project, ['init', '--preview', '--json']);
  assert.equal(preview.code, 0, preview.stderr);
  assert.deepEqual(readdirSync(project), [], 'a preview writes nothing into the project');

  const first = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(first.code, 0, first.stderr);
  // Not under git: no .gitignore is made.
  assert.deepEqual(first.json<InitResult>().keyFile, { path: KEY_FILE, created: true, gitignore: 'not_git', detail: null });
  // The shape of the record: the project's record, whether this init registered it, and what was done about the key file.
  assert.deepEqual(Object.keys(first.json<InitResult>()).sort(), [
    'allowedCapabilities',
    'budget',
    'contextSources',
    'created',
    'createdAt',
    'executor',
    'keyFile',
    'projectId',
    'root',
    'schemaVersion',
    'skills',
    'updatedAt',
  ]);
  assert.deepEqual(Object.keys(first.json<InitResult>().keyFile).sort(), ['created', 'detail', 'gitignore', 'path']);
  assert.equal(first.json<InitResult>().schemaVersion, 1);
  assert.deepEqual(readdirSync(project), ['.vigivela']);
  assert.deepEqual(readdirSync(join(project, '.vigivela')), ['secrets']);
  assert.deepEqual(readdirSync(join(project, '.vigivela/secrets')), ['keys.env']);
  assert.equal(modeOf(join(project, '.vigivela/secrets')), 0o700);
  assert.equal(modeOf(join(project, KEY_FILE)), 0o600);
  const template = readFileSync(join(project, KEY_FILE), 'utf8');
  assert.deepEqual(template.split('\n').filter((line) => line !== '' && !line.startsWith('#')), [], 'every line is a comment: the file holds no key');
  assert.match(template, /--credential file:ANTHROPIC_API_KEY/);

  // The owner puts a key there. A second init, and a preview, leave the file as it is.
  await appendFile(join(project, KEY_FILE), 'TEAM=sk-made-up-key-0123\n');
  const before = readFileSync(join(project, KEY_FILE), 'utf8');
  const again = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(again.json<InitResult>().created, false);
  assert.deepEqual(again.json<InitResult>().keyFile, { path: KEY_FILE, created: false, gitignore: 'not_git', detail: null });
  assert.equal((await runCli(sb, project, ['init', '--preview', '--json'])).code, 0);
  assert.equal(readFileSync(join(project, KEY_FILE), 'utf8'), before);
  assert.equal(modeOf(join(project, KEY_FILE)), 0o600);
  // Nothing of the file is in what init prints or in what the service keeps.
  assert.equal((first.stdout + again.stdout).includes('sk-made-up-key-0123'), false);

  // In words.
  const other = await makeProject(sb, 'other');
  const words = await runCli(sb, other, ['init', '--accept-discovered']);
  assert.equal(words.code, 0, words.stderr);
  assert.match(words.stdout, /^ {2}key file: \.vigivela\/secrets\/keys\.env \(made now; it holds no key yet\)$/m);
  assert.doesNotMatch(words.stdout, /gitignore/);
  assert.match((await runCli(sb, other, ['init', '--accept-discovered'])).stdout, /^ {2}key file: \.vigivela\/secrets\/keys\.env \(left as it is\)$/m);
});

test('in a git project init adds the secrets directory to .gitignore once; the key file is never a context source', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  // A work tree, as far as init looks: the directory holds .git.
  await mkdir(join(project, '.git'));
  await writeFile(join(project, '.gitignore'), 'node_modules/\ndist');
  await writeFile(join(project, 'AGENTS.md'), '# Rules\n');
  await startService(sb);

  const first = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(first.json<InitResult>().keyFile, { path: KEY_FILE, created: true, gitignore: 'added', detail: null });
  const ignored = readFileSync(join(project, '.gitignore'), 'utf8');
  assert.equal(ignored, 'node_modules/\ndist\n# The keys Vigivela uses for this project stay on this machine.\n/.vigivela/secrets/\n');
  const again = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.deepEqual(again.json<InitResult>().keyFile, { path: KEY_FILE, created: false, gitignore: 'present', detail: null });
  assert.equal(readFileSync(join(project, '.gitignore'), 'utf8'), ignored, 'the line is added once');
  const words = (await runCli(sb, project, ['init', '--accept-discovered'])).stdout;
  assert.match(words, /^ {2}key file: \.vigivela\/secrets\/keys\.env \(left as it is\)$/m);
  assert.match(words, /^ {2}\.gitignore: already keeps the key file out of git$/m);
  // A project in a directory of a repository, with a .gitignore that cannot be changed safely: said, and left.
  const inner = join(project, 'packages/inner');
  await mkdir(inner, { recursive: true });
  const fresh = (await runCli(sb, inner, ['init', inner, '--accept-discovered'])).stdout;
  assert.match(fresh, /^ {2}key file: \.vigivela\/secrets\/keys\.env \(made now; it holds no key yet\)$/m);
  assert.match(fresh, /^ {2}\.gitignore: a line was added that keeps the key file out of git$/m);
  assert.equal(readFileSync(join(inner, '.gitignore'), 'utf8'), '# The keys Vigivela uses for this project stay on this machine.\n/.vigivela/secrets/\n');
  const linked = join(project, 'packages/linked');
  await mkdir(linked, { recursive: true });
  await symlink('../inner/.gitignore', join(linked, '.gitignore'));
  const left = await runCli(sb, linked, ['init', linked, '--accept-discovered', '--json']);
  assert.deepEqual(left.json<InitResult>().keyFile, {
    path: KEY_FILE,
    created: true,
    gitignore: 'left',
    detail: '.gitignore is not a plain file, so it was left as it is. Add this line to it: /.vigivela/secrets/',
  });
  assert.match((await runCli(sb, linked, ['init', linked, '--accept-discovered'])).stdout, /^ {2}\.gitignore is not a plain file, so it was left as it is\. Add this line to it: \/\.vigivela\/secrets\/$/m);

  // The key file cannot be made a context source, by its path or through a link, and is not among what is saved.
  await appendFile(join(project, KEY_FILE), 'TEAM=sk-made-up-key-0123\n');
  await symlink(KEY_FILE, join(project, 'NOTES.md'));
  for (const path of [KEY_FILE, 'NOTES.md']) {
    const refused = await runCli(sb, project, ['init', '--accept-discovered', '--add', path, '--json']);
    assert.equal(refused.code, EXIT.usage, `${path} -> ${refused.stdout}`);
    assert.match(refused.json<ErrorRecord>().error.message, /lies in the project's secrets directory, which no executor is given/);
    assert.equal(refused.stdout.includes('sk-made-up-key-0123'), false);
  }
  const saved = (await runCli(sb, project, ['init', '--preview', '--json'])).json<InitPreview>();
  assert.deepEqual(saved.saved?.contextSources.map((source) => source.path), ['AGENTS.md']);
});
