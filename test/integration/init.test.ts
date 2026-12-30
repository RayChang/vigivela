import assert from 'node:assert/strict';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { appendFile, chmod, mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, test } from 'bun:test';
import type { ChecksView, ConfigView, ErrorRecord, InitPreview, InitResult, PolicyView } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { BILLING, SUBSCRIPTION, useFakeClaude } from '../helpers/claude.ts';
import { bareRepository, gitAt, httpGit, withoutStoredLogins } from '../helpers/remote.ts';
import {
  cleanup,
  countRows,
  hasScript,
  makeProject,
  makeSandbox,
  openTerminal,
  queryDb,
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
  assert.deepEqual([again.leftOut, again.contextSources.some((s) => s.path === 'CLAUDE.md')], [['CLAUDE.md'], false]);
  assert.match((await runCli(sb, project, ['init', '--preview'])).stdout, /\nLeft out before, and still \(--add <path> takes one back\):\n {2}CLAUDE\.md\n/);

  // Each accepting init added a set with its act: the first stays, and the latest is in force.
  const sets = queryDb<{ act_id: string; sources: string; kind: string; payload: string }>(
    sb,
    'SELECT s.act_id, s.sources, j.kind, j.payload FROM project_source_sets s JOIN journal j ON j.entry_id = s.act_id WHERE s.project_id = ? ORDER BY s.rowid',
    result.projectId,
  );
  assert.equal(sets.length, 2);
  assert.deepEqual(sets.map((s) => s.kind), ['project.init', 'project.init']);
  assert.deepEqual(sets.map((s) => JSON.parse(s.sources)), sets.map((s) => (JSON.parse(s.payload) as { sources: unknown }).sources), 'each set is what its act accepted');
  assert.deepEqual((JSON.parse(sets[0]?.sources ?? '{}') as { contextSources: { path: string }[] }).contextSources.map((c) => c.path).sort(), ['AGENTS.md', 'docs/rules.md', 'kb/wiki/index.md']);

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
  // The shape of the record: the project's record, whether this init registered it, what was done about the key file, and where its results go.
  assert.deepEqual(Object.keys(first.json<InitResult>()).sort(), [
    'allowedCapabilities',
    'budget',
    'contextSources',
    'created',
    'createdAt',
    'delivery',
    'executor',
    'keyFile',
    'page',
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

// --- The machine's default executor, offered to a project ---------------------------------------------------------

test('without a default on the machine init works as before, names vigivela setup, chooses no executor and accepts no checks and no policy', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  await startService(sb);
  const words = await runCli(sb, project, ['init', '--accept-discovered']);
  assert.equal(words.code, 0, words.stderr);
  assert.match(words.stdout, /This machine has no default executor, so no executor is chosen for this project\. "vigivela setup" sets one up for every project/);
  assert.match(words.stdout, /Until you set these, orders ask you:\n {2}checks it may run {9}vigivela checks find\n {2}what it may decide alone {2}vigivela policy/);
  assert.equal((await runCli(sb, project, ['config', '--json'])).json<ConfigView>().executor, null);
  assert.equal((await runCli(sb, project, ['checks', '--json'])).json<ChecksView>().accepted, null);
  assert.equal((await runCli(sb, project, ['policy', '--json'])).json<PolicyView>().accepted, null);
  // The record a script reads is the one it always was: nothing is added to it, and nothing is printed besides.
  const json = await runCli(sb, project, ['init', '--accept-discovered', '--json']);
  assert.equal(json.json<InitResult>().schemaVersion, 1);
  assert.ok(!json.stdout.includes('setup'));
  // --use-default-executor needs a default to take.
  const refused = await runCli(sb, project, ['init', '--accept-discovered', '--use-default-executor', '--billing', BILLING, '--json']);
  assert.equal(refused.code, EXIT.usage, refused.stdout);
  assert.match(refused.json<ErrorRecord>().error.message, /no default executor.*vigivela setup/);
});

test('--use-default-executor with --billing takes the machine\'s default as the project\'s own choice; --accept-discovered alone chooses none; nothing is registered by a refusal', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: [] });
  await startService(sb);
  const set = await runCli(sb, sb.base, ['setup', '--executor', 'claude-code', '--billing', BILLING, '--model', 'a-model', '--max-attempts', '2', '--max-tokens', '900000', '--call-timeout', '600', '--no-try']);
  assert.equal(set.code, 0, set.stdout + set.stderr);

  const project = await makeProject(sb, 'project');
  // Refused before anything is saved: no payer, another payer, a preview.
  for (const args of [['--use-default-executor'], ['--use-default-executor', '--billing', 'subscription:pro'], ['--billing', BILLING], ['--use-default-executor', '--billing', BILLING, '--preview']]) {
    const result = await runCli(sb, project, ['init', '--accept-discovered', ...args, '--json']);
    assert.equal(result.code, EXIT.usage, `${args.join(' ')} -> ${result.stdout}`);
  }
  assert.equal(countRows(sb, 'projects'), 0, 'a refusal registers nothing');

  // Alone, --accept-discovered chooses no executor, and says what the default is.
  const alone = await runCli(sb, project, ['init', '--accept-discovered']);
  assert.equal(alone.code, 0, alone.stderr);
  assert.match(alone.stdout, /The machine's default is Claude Code, paid for by your subscription \(max\)\. To use it here: vigivela init --use-default-executor --billing subscription:max/);
  assert.equal((await runCli(sb, project, ['config', '--json'])).json<ConfigView>().executor, null);

  const taken = await runCli(sb, project, ['init', '--accept-discovered', '--use-default-executor', '--billing', BILLING]);
  assert.equal(taken.code, 0, taken.stdout + taken.stderr);
  assert.match(taken.stdout, /This project's orders are worked by Claude Code, paid for by your subscription \(max\): the machine's default\./);
  const executor = (await runCli(sb, project, ['config', '--json'])).json<ConfigView>().executor;
  assert.deepEqual([executor?.executor, executor?.model, executor?.billingSource, executor?.credential, executor?.budget, executor?.callTimeoutSeconds], ['claude-code', 'a-model', BILLING, null, { maxTokens: 900000, maxAttempts: 2 }, 600]);
  assert.match(executor?.chosenBy ?? '', /^person:/);
  // The same choice asks nothing, and nothing else is changed: checks and policy stay unaccepted.
  const again = await runCli(sb, project, ['init', '--accept-discovered', '--use-default-executor', '--billing', BILLING]);
  assert.equal(again.code, 0);
  assert.doesNotMatch(again.stdout, /worked by|To use it here/);
  assert.equal((await runCli(sb, project, ['checks', '--json'])).json<ChecksView>().accepted, null);
  assert.equal((await runCli(sb, project, ['policy', '--json'])).json<PolicyView>().accepted, null);
  // The machine has no word on the planning's model, nor on who does clear or large work: the project's own stays where the default takes the same agent's place.
  assert.equal((await runCli(sb, project, ['config', 'executor', 'claude-code', '--billing', BILLING, '--model', 'another', '--planning-model', 'fable', '--lighter-work', '--stronger-work'])).code, 0);
  const taking = await runCli(sb, project, ['init', '--accept-discovered', '--use-default-executor', '--billing', BILLING]);
  assert.equal(taking.code, 0);
  assert.match(taking.stderr, /Fable can be billed beyond the plan/, 'said again of what the project keeps');
  const kept = (await runCli(sb, project, ['config', '--json'])).json<ConfigView>().executor;
  assert.deepEqual([kept?.model, kept?.planningModel, kept?.lighterWork, kept?.strongerWork], ['a-model', 'fable', true, true]);
  // With --json the record is the same as ever.
  const json = await runCli(sb, project, ['init', '--accept-discovered', '--use-default-executor', '--billing', BILLING, '--json']);
  assert.equal(json.json<InitResult>().projectId, (await runCli(sb, project, ['init', '--preview', '--json'])).json<InitPreview>().projectId);
});

test.skipIf(!hasScript)('the requests are made with the program that is ready: proposed in a terminal, named in a script, and refused before anything is saved where it does not work', async () => {
  const sb = await makeSandbox();
  const project = await makeProject(sb, 'project');
  const bin = join(sb.base, 'bin');
  await mkdir(bin);
  // A `gh` that is logged in once the file says so, and a `glab` that never is: no real one is asked.
  const loggedIn = join(bin, 'logged-in');
  for (const name of ['gh', 'glab']) {
    await writeFile(join(bin, name), `#!/bin/sh\nif [ "$1" = auth ]; then [ ${name} = gh ] && [ -f '${loggedIn}' ] && exit 0; echo 'You are not logged into any hosts' >&2; exit 1; fi\n[ "$1" = config ] && exit 0\necho '[]'\n`);
    await chmod(join(bin, name), 0o755);
  }
  sb.env.PATH = `${bin}:${sb.env.PATH}`;
  bareRepository(join(sb.base, 'srv/owner/app.git'));
  const server = httpGit(join(sb.base, 'srv'), null);
  try {
    gitAt(project, 'init', '-q', '-b', 'main');
    gitAt(project, 'config', 'user.name', 'Owner');
    gitAt(project, 'config', 'user.email', 'one@example.com');
    withoutStoredLogins(project);
    await writeFile(join(project, 'app.txt'), 'one\n');
    gitAt(project, 'add', '-A');
    gitAt(project, 'commit', '-q', '-m', 'first');
    gitAt(project, 'remote', 'add', 'origin', join(sb.base, 'srv/owner/app.git'));
    gitAt(project, 'push', '-q', 'origin', 'main');
    gitAt(project, 'remote', 'set-url', 'origin', `${server.web}/owner/app.git`);
    await startService(sb);
    const request = ['init', '--accept-discovered', '--deliver', 'request', '--service', 'github'];
    const refused = await runCli(sb, project, [...request, '--with', 'gh', '--json']);
    assert.equal(refused.code, EXIT.usage, refused.stdout);
    assert.match(refused.json<ErrorRecord>().error.message, /Nothing was saved: gh is not logged in .* Run: gh auth login --hostname 127\.0\.0\.1/);
    assert.match((await runCli(sb, project, [...request, '--with', 'glab', '--json'])).json<ErrorRecord>().error.message, /glab makes requests at GitLab/);
    assert.equal(countRows(sb, 'projects'), 0);

    await writeFile(loggedIn, '');
    const preview = (await runCli(sb, project, ['init', '--preview'])).stdout;
    assert.match(preview, /gh is ready for origin: .*--with gh/);
    const plain = await runCli(sb, project, request);
    assert.equal(plain.code, 0, plain.stderr);
    assert.match(plain.stdout, /gh is ready here, and was not named/);
    const named = (await runCli(sb, project, [...request, '--with', 'gh', '--json'])).json<InitResult>();
    assert.equal(named.delivery.way === 'request' && named.delivery.with, 'gh');

    // Another remote is another choice: asked again, with the program proposed. Sources kept, the remote, GitHub, gh, no page.
    gitAt(project, 'remote', 'rename', 'origin', 'upstream');
    const terminal = openTerminal(sb, project, ['init']);
    for (const [question, answer] of [[/source to add/, ''], [/Use these sources/, 'y'], [/Enter takes 1/, '1'], [/Which service is[\s\S]*Number/, '1'], [/Make the requests with gh\?/, ''], [/Command/, '']] as const) {
      await terminal.waitFor(question);
      terminal.send(`${answer}\n`);
    }
    await terminal.waitFor(/requests are made with: gh/);
    // The last question is answered too: an end of the input that comes before it is asked is lost on a Mac.
    await terminal.waitFor(/work[\s\S]*\[Y\/n\]/);
    terminal.send('n\n');
    assert.equal((await terminal.end()).code, 0);
  } finally {
    server.stop();
  }
});
