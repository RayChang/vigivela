import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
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
