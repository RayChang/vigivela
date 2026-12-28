// What an executor that reads through the service may see of a project.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, linkSync, mkdirSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { listProjectDir, readProjectFile, replaceCopyFile, VIEW_MAX_ENTRIES, VIEW_MAX_FILE_BYTES, skillToOpen, ViewRefusal } from '../../src/engine/projectview.ts';
import { contextSection, keptRequest } from '../../src/executor/brief.ts';
import { openCanonicalDescriptor, descriptorEntries } from '../../src/engine/view-descriptor.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { secretsDirOf } from '../../src/project/secrets.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// The stores of committed files other than `.git`: Subversion's pristine copy, Mercurial's history, Jujutsu's store.
const STORES = ['.svn/pristine/3f/3f78.svn-base', '.hg/store/data/a.txt.i', '.jj/repo/store/extra/a'];

async function project(): Promise<{ base: string; root: string }> {
  const base = await makeTempDir('vgv-view-');
  const root = join(base, 'project');
  mkdirSync(join(root, 'src/deep'), { recursive: true });
  mkdirSync(join(root, '.git'));
  mkdirSync(join(root, '.vigivela-state'));
  writeFileSync(join(root, 'a.txt'), 'a\n');
  writeFileSync(join(root, 'src/b.txt'), 'bé\n');
  writeFileSync(join(root, 'src/deep/c.txt'), 'c\n');
  writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  for (const path of STORES) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), 'committed text\n');
  }
  writeFileSync(join(root, '.vigivela-state/vigivela.db'), 'the database\n');
  writeFileSync(join(base, 'outside.txt'), 'kept from the executor\n');
  symlinkSync('a.txt', join(root, 'inside-link'));
  symlinkSync(join(base, 'outside.txt'), join(root, 'outside-link'));
  symlinkSync(base, join(root, 'up'));
  return { base, root };
}

const refusal = (run: () => unknown, message: RegExp): void => {
  assert.throws(run, (error: unknown) => error instanceof ViewRefusal && message.test(error.message), String(message));
};

test('a file of the project is read as text, by a path relative to its root', async () => {
  const { root } = await project();
  assert.equal(readProjectFile(root, 'a.txt'), 'a\n');
  assert.equal(readProjectFile(root, 'src/b.txt'), 'bé\n');
  assert.equal(readProjectFile(root, './src/deep/c.txt'), 'c\n');
  // A link that stays inside the project is the file it names.
  assert.equal(readProjectFile(root, 'inside-link'), 'a\n');
});

test('nothing outside the project is read: not by "..", an absolute path, or a link that leaves it', async () => {
  const { base, root } = await project();
  refusal(() => readProjectFile(root, '../outside.txt'), /is not a path inside the project/);
  refusal(() => readProjectFile(root, 'src/../../outside.txt'), /is not a path inside the project/);
  refusal(() => readProjectFile(root, join(base, 'outside.txt')), /is not a path inside the project/);
  refusal(() => readProjectFile(root, '/etc/passwd'), /is not a path inside the project/);
  refusal(() => readProjectFile(root, 'outside-link'), /^outside-link leads outside the project, so it is not read\.$/);
  refusal(() => readProjectFile(root, 'up/outside.txt'), /^up\/outside\.txt leads outside the project, so it is not read\.$/);
  refusal(() => listProjectDir(root, 'up'), /leads outside the project/);
  refusal(() => listProjectDir(root, '..'), /is not a path inside the project/);
  // A refusal names the path as it was asked for, and nothing of where the project is.
  for (const path of ['outside-link', 'up/outside.txt', 'missing.txt']) {
    try {
      readProjectFile(root, path);
      assert.fail(`${path} was read`);
    } catch (error) {
      assert.ok(error instanceof ViewRefusal);
      assert.equal(error.message.includes(base), false, error.message);
    }
  }
});

test('version control metadata and a directory of the service are neither read nor listed', async () => {
  const { root } = await project();
  const hidden = [join(root, '.vigivela-state')];
  refusal(() => readProjectFile(root, '.git/HEAD', hidden), /^\.git\/HEAD is version control metadata, which an executor does not read\.$/);
  refusal(() => listProjectDir(root, '.git', hidden), /version control metadata/);
  for (const path of STORES) {
    const store = path.split('/')[0] ?? '';
    refusal(() => readProjectFile(root, path, hidden), /is version control metadata, which an executor does not read\.$/);
    refusal(() => listProjectDir(root, store, hidden), /version control metadata/);
  }
  refusal(() => readProjectFile(root, '.vigivela-state/vigivela.db', hidden), /lies in a directory of the service, which an executor does not read\.$/);
  refusal(() => listProjectDir(root, '.vigivela-state', hidden), /lies in a directory of the service/);
  assert.deepEqual(
    listProjectDir(root, '.', hidden).entries.map((e) => e.name),
    ['a.txt', 'inside-link', 'outside-link', 'src', 'up'],
  );
  // Without the service's word for it, the directory is one of the project's.
  assert.ok(listProjectDir(root, '').entries.some((e) => e.name === '.vigivela-state'));
  // A directory named .git below the top is the project's own.
  mkdirSync(join(root, 'src/.git'));
  writeFileSync(join(root, 'src/.git/x'), 'x\n');
  assert.equal(readProjectFile(root, 'src/.git/x'), 'x\n');
});

test('what is not a text file of a size the service sends on is not read', async () => {
  const { root } = await project();
  writeFileSync(join(root, 'binary.bin'), new Uint8Array([0x50, 0x4b, 0x00, 0x01]));
  writeFileSync(join(root, 'latin1.txt'), new Uint8Array([0x63, 0x61, 0x66, 0xe9]));
  writeFileSync(join(root, 'big.txt'), 'x'.repeat(VIEW_MAX_FILE_BYTES + 1));
  writeFileSync(join(root, 'just.txt'), 'x'.repeat(VIEW_MAX_FILE_BYTES));
  assert.equal(spawnSync('mkfifo', [join(root, 'pipe')]).status, 0);
  refusal(() => readProjectFile(root, 'binary.bin'), /^binary\.bin is not a text file\.$/);
  refusal(() => readProjectFile(root, 'latin1.txt'), /^latin1\.txt is not a text file\.$/);
  refusal(() => readProjectFile(root, 'big.txt'), new RegExp(`^big\\.txt has ${VIEW_MAX_FILE_BYTES + 1} bytes; a file of more than ${VIEW_MAX_FILE_BYTES} bytes is not read\\.$`));
  assert.equal(readProjectFile(root, 'just.txt').length, VIEW_MAX_FILE_BYTES);
  // A pipe is not opened at all: opening one waits for a writer that never comes.
  refusal(() => readProjectFile(root, 'pipe'), /^pipe is not a plain file\.$/);
  refusal(() => readProjectFile(root, 'src'), /^src is a directory: list it instead\.$/);
  refusal(() => readProjectFile(root, '.'), /The project root is a directory: list it instead\./);
  refusal(() => readProjectFile(root, 'missing.txt'), /^missing\.txt does not exist\.$/);
  refusal(() => readProjectFile(root, 'a.txt/below'), /^a\.txt\/below does not exist\.$/);
  refusal(() => listProjectDir(root, 'a.txt'), /^a\.txt is not a directory: read it instead\.$/);
  refusal(() => listProjectDir(root, 'missing'), /^missing does not exist\.$/);
});

test('a directory is listed by name and kind, in order, up to a cap', async () => {
  const { root } = await project();
  assert.deepEqual(listProjectDir(root, 'src'), {
    entries: [
      { name: 'b.txt', kind: 'file' },
      { name: 'deep', kind: 'directory' },
    ],
    more: 0,
  });
  assert.deepEqual(listProjectDir(root, 'src/'), listProjectDir(root, 'src'));
  const top = listProjectDir(root, './');
  assert.deepEqual(top.entries.find((e) => e.name === 'inside-link'), { name: 'inside-link', kind: 'link' });
  assert.equal(top.entries.some((e) => e.name === '.git'), false);
  mkdirSync(join(root, 'many'));
  for (let i = 0; i < VIEW_MAX_ENTRIES + 3; i += 1) writeFileSync(join(root, 'many', `f${String(i).padStart(4, '0')}`), '');
  const many = listProjectDir(root, 'many');
  assert.equal(many.entries.length, VIEW_MAX_ENTRIES);
  assert.equal(many.more, 3);
  assert.equal(many.entries[0]?.name, 'f0000');
});

test('a secrets directory is neither read nor listed, by its own path or through a link, in this project or one inside it', async () => {
  const { root } = await project();
  const nested = join(root, 'src/deep');
  for (const dir of [root, nested]) {
    mkdirSync(secretsDirOf(dir), { recursive: true });
    writeFileSync(join(secretsDirOf(dir), 'keys.env'), 'TEAM=sk-made-up-key-0123\n');
    writeFileSync(join(secretsDirOf(dir), 'keys.env~'), 'TEAM=sk-made-up-key-0123\n');
  }
  writeFileSync(join(root, '.vigivela/policy.json'), '{}\n');
  symlinkSync('.vigivela/secrets/keys.env', join(root, 'handy-link'));
  symlinkSync('.vigivela/secrets', join(root, 'handy-dir'));
  const hidden = [join(root, '.vigivela-state'), secretsDirOf(root), secretsDirOf(nested)];
  const kept = /lies in a project's secrets directory, which no executor reads\.$/;
  for (const path of ['.vigivela/secrets/keys.env', '.vigivela/secrets/keys.env~', 'handy-link', 'handy-dir/keys.env', 'src/deep/.vigivela/secrets/keys.env', 'up/project/.vigivela/secrets/keys.env']) {
    refusal(() => readProjectFile(root, path, hidden), kept);
  }
  for (const path of ['.vigivela/secrets', '.vigivela/secrets/', 'handy-dir', 'src/deep/.vigivela/secrets']) refusal(() => listProjectDir(root, path, hidden), kept);
  // The rest of the project's configuration is the project's: only the secrets are left out of it.
  assert.deepEqual(listProjectDir(root, '.vigivela', hidden).entries.map((e) => e.name), ['policy.json']);
  assert.deepEqual(listProjectDir(root, 'src/deep/.vigivela', hidden).entries, []);
  assert.equal(readProjectFile(root, '.vigivela/policy.json', hidden), '{}\n');
  // A directory of the service keeps its own words.
  refusal(() => readProjectFile(root, '.vigivela-state/vigivela.db', hidden), /lies in a directory of the service, which an executor does not read\.$/);
});

// A file system that ignores case: the directory is the same one whatever case it is named in.
test.skipIf(process.platform !== 'darwin')('a secrets directory is neither read nor listed when it is named in another case, or kept under another case on disk', async () => {
  const { root } = await project();
  const disk = join(root, '.Vigivela/Secrets');
  mkdirSync(disk, { recursive: true });
  writeFileSync(join(disk, 'keys.env'), 'TEAM=sk-made-up-key-0123\n');
  writeFileSync(join(root, '.Vigivela/policy.json'), '{}\n');
  const hidden = [secretsDirOf(root)];
  const kept = /lies in a project's secrets directory, which no executor reads\.$/;
  for (const path of ['.vigivela/secrets/keys.env', '.VIGIVELA/SECRETS/keys.env', '.Vigivela/Secrets/keys.env']) refusal(() => readProjectFile(root, path, hidden), kept);
  for (const path of ['.vigivela/secrets', '.VIGIVELA/SECRETS', '.Vigivela/Secrets/']) refusal(() => listProjectDir(root, path, hidden), kept);
  // Listed: the directory is left out whatever its name on disk.
  assert.deepEqual(listProjectDir(root, '.vigivela', hidden).entries.map((e) => e.name), ['policy.json']);
  assert.deepEqual(listProjectDir(root, '.VIGIVELA', hidden).entries.map((e) => e.name), ['policy.json']);
});


test('a copy-only replacement requires the digest, protects hidden and aliased paths, and creates only new files', async () => {
  const { root } = await project();
  const hidden = [join(root, '.vigivela-state')];
  const holdout = [join(root, 'src/deep')];
  assert.equal(replaceCopyFile(root, 'a.txt', 'new', digestOf('a\n'), hidden, holdout), digestOf('new'));
  assert.equal(readProjectFile(root, 'a.txt'), 'new');
  assert.equal(replaceCopyFile(root, 'new/path.txt', 'create', null, hidden, holdout), digestOf('create'));
  assert.equal(readProjectFile(root, 'new/path.txt'), 'create');
  for (const path of ['inside-link', 'outside-link', 'up/elsewhere', '.git/HEAD', '.vigivela/secrets/new', '.vigivela-state/file', 'src/deep/new', 'src/../file']) {
    refusal(() => replaceCopyFile(root, path, 'denied', null, hidden, holdout), /path|link|file|metadata|relative/i);
  }
  refusal(() => replaceCopyFile(root, 'a.txt', 'lost', digestOf('a\n'), hidden, holdout), /digest/);
  refusal(() => replaceCopyFile(root, 'a.txt', 'lost', null, hidden, holdout), /digest/);
  linkSync(join(root, 'a.txt'), join(root, 'alias.txt'));
  refusal(() => replaceCopyFile(root, 'alias.txt', 'lost', digestOf('new'), hidden, holdout), /unlinked/);
  assert.equal(readProjectFile(root, 'a.txt'), 'new');
});


test('the broker cannot read a multiply linked file that aliases an excluded file', async () => {
  const { root } = await project();
  const kept = join(root, '.vigivela-state');
  linkSync(join(kept, 'vigivela.db'), join(root, 'alias-secret.txt'));
  refusal(() => readProjectFile(root, 'alias-secret.txt', [kept], [], true), /linked/);
});


test('a resolved descriptor path refuses an ancestor replaced by a symlink', async () => {
  const { base, root } = await project();
  const approvedDirectory = join(root, 'src');
  const approvedFile = join(approvedDirectory, 'b.txt');
  const outside = join(base, 'outside');
  mkdirSync(outside);
  writeFileSync(join(outside, 'b.txt'), 'outside');
  const opened = openCanonicalDescriptor(approvedFile, false);
  closeSync(opened);
  renameSync(approvedDirectory, join(root, 'former-src'));
  symlinkSync(outside, approvedDirectory);
  assert.throws(() => openCanonicalDescriptor(approvedFile, false), /could not be opened/);
  assert.throws(() => descriptorEntries(openCanonicalDescriptor(approvedDirectory, true)), /could not be opened/);
});

test('a skill is told by what it is for where the executor finds its text, and is given whole where it would not', async () => {
  const { root } = await project();
  const at = '.agents/skills/refunds/SKILL.md';
  const text = '---\nname: refunds\ndescription: How refunds are made.\n---\n\nKeep 15 cents.\n';
  const write = (content: string): void => { mkdirSync(join(root, at, '..'), { recursive: true }); writeFileSync(join(root, at), content); };
  const told = (content = text, hidden: string[] = []): unknown => skillToOpen('refunds', content, at, root, hidden);
  assert.equal(told(), null, 'not in the files of the order');
  write(`${text}More.\n`);
  assert.equal(told(), null, 'another text there');
  write(text);
  const named = { content: 'How refunds are made.', toOpen: { name: 'refunds', at } };
  assert.deepEqual(told(), named);
  assert.equal(told(text, [join(root, '.agents')]), null, 'kept from the executor');
  const plain = '# Refunds\n';
  write(plain);
  assert.equal(told(plain), null, 'it does not say what it is for');
  const long = `${text}${'x'.repeat(VIEW_MAX_FILE_BYTES)}`;
  write(long);
  assert.equal(told(long), null, 'more than the service reads out');

  // In the text of a call: the documents whole, then the skills, one line each. The copy that is kept holds neither text.
  const digest = `sha256:${'0'.repeat(64)}`;
  const context = [
    { kind: 'skill' as const, path: at, digest, ...named },
    { kind: 'instructions' as const, path: 'AGENTS.md', digest, content: '# Rules\n' },
    { kind: 'skill' as const, path: 'old/SKILL.md', digest, content: plain },
  ];
  const [section = ''] = contextSection({ context });
  assert.match(section, /## AGENTS\.md \(instructions\)\n\n# Rules\n\n## old\/SKILL\.md \(skill\)\n\n# Refunds\n\n## Skills to open when you need them\n\n[^\n]*open its file and read it whole[^\n]*\n\n- refunds, in `\.agents\/skills\/refunds\/SKILL\.md`: How refunds are made\./);
  const [kept = ''] = contextSection(keptRequest({ context }));
  assert.match(kept, /- refunds, in `\.agents\/skills\/refunds\/SKILL\.md`: \[What it says it is for is not kept here, and its content was not sent/);
  assert.doesNotMatch(kept, /How refunds are made|# Rules/);
  assert.doesNotMatch(contextSection({ context: context.slice(1) })[0] ?? '', /Skills to open/);
});
