// The work copy of an execution attempt: what is copied, and what the service
// reads back from a directory the executor controlled.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, closeSync, existsSync, linkSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { digestOf } from '../../src/core/workspace.ts';
import { carryExecutable, createWorkCopy, diffWorkCopy, IMPORT_MAX_FILE_BYTES, readManifest, removeWorkCopy, workCopyAt, type WorkCopy } from '../../src/engine/workcopy.ts';
import { secretsDirOf } from '../../src/project/secrets.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// The stores of committed files other than `.git`, each holding the text of a file as committed: Subversion's
// pristine copy, Mercurial's history, Jujutsu's store. What a hidden check committed is there too.
const STORES: Record<string, string> = {
  '.svn/pristine/3f/3f78.svn-base': 'committed text\n',
  '.hg/store/data/a.txt.i': 'committed text\n',
  '.jj/repo/store/extra/a': 'committed text\n',
};

// A project with plain files, an executable, a link, a directory and version control metadata.
async function project(): Promise<{ root: string; copy: WorkCopy; outside: string }> {
  const base = await makeTempDir('vgv-workcopy-');
  const root = join(base, 'project');
  mkdirSync(join(root, 'src/deep'), { recursive: true });
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, 'a.txt'), 'a\n');
  writeFileSync(join(root, 'src/b.txt'), 'b\n');
  writeFileSync(join(root, 'src/deep/c.txt'), 'c\n');
  writeFileSync(join(root, 'run.sh'), '#!/bin/sh\n');
  chmodSync(join(root, 'run.sh'), 0o755);
  symlinkSync('a.txt', join(root, 'link'));
  writeFileSync(join(root, '.git/HEAD'), 'ref: refs/heads/main\n');
  for (const [path, text] of Object.entries(STORES)) {
    mkdirSync(join(root, path, '..'), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const outside = join(base, 'outside.txt');
  writeFileSync(outside, 'kept from the executor\n');
  return { root, copy: workCopyAt(join(base, 'work'), 'att_1'), outside };
}

const paths = (entries: { path: string }[]): string[] => entries.map((e) => e.path);

test('the copy holds the files, the executable bit and the links of the project, and no version control metadata', async () => {
  const { root, copy } = await project();
  const manifest = await createWorkCopy(root, copy);
  assert.deepEqual(Object.keys(manifest).sort(), ['a.txt', 'link', 'run.sh', 'src/b.txt', 'src/deep/c.txt']);
  assert.deepEqual(manifest['a.txt'], { kind: 'file', digest: digestOf('a\n'), executable: false });
  assert.deepEqual(manifest['run.sh'], { kind: 'file', digest: digestOf('#!/bin/sh\n'), executable: true });
  assert.deepEqual(manifest.link, { kind: 'link', target: 'a.txt' });
  assert.equal(readFileSync(join(copy.tree, 'src/deep/c.txt'), 'utf8'), 'c\n');
  assert.equal(readlinkSync(join(copy.tree, 'link')), 'a.txt');
  assert.ok((statSync(join(copy.tree, 'run.sh')).mode & 0o100) !== 0);
  for (const store of ['.git', '.hg', '.jj', '.svn']) assert.equal(existsSync(join(copy.tree, store)), false, `${store} was copied`);
  assert.deepEqual(readManifest(copy), manifest);
  // The copy is the executor's alone: changing it leaves the project as it was.
  writeFileSync(join(copy.tree, 'a.txt'), 'changed\n');
  assert.equal(readFileSync(join(root, 'a.txt'), 'utf8'), 'a\n');
  // Nothing was done yet: an untouched copy shows no change.
  writeFileSync(join(copy.tree, 'a.txt'), 'a\n');
  assert.deepEqual(await diffWorkCopy(copy, manifest), { changed: [], deleted: [], irregular: [], oversized: [] });
  await removeWorkCopy(copy);
  assert.equal(existsSync(copy.dir), false);
  assert.equal(readManifest(copy), null);
});

test('a second copy for the same attempt starts clean', async () => {
  const { root, copy } = await project();
  await createWorkCopy(root, copy);
  writeFileSync(join(copy.tree, 'stray.txt'), 'left by an earlier call\n');
  const manifest = await createWorkCopy(root, copy);
  assert.equal(existsSync(join(copy.tree, 'stray.txt')), false);
  assert.deepEqual((await diffWorkCopy(copy, manifest)).changed, []);
});

test('what changed is the new files, the edited files and a changed executable bit; what is gone is a deletion', async () => {
  const { root, copy } = await project();
  const manifest = await createWorkCopy(root, copy);
  writeFileSync(join(copy.tree, 'a.txt'), 'edited\n');
  mkdirSync(join(copy.tree, 'new/dir'), { recursive: true });
  writeFileSync(join(copy.tree, 'new/dir/n.txt'), 'new\n');
  chmodSync(join(copy.tree, 'src/b.txt'), 0o700);
  rmSync(join(copy.tree, 'src/deep'), { recursive: true });
  rmSync(join(copy.tree, 'link'));
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(
    diff.changed.map((c) => [c.path, new TextDecoder().decode(c.bytes), c.digest, c.executable]),
    [
      ['a.txt', 'edited\n', digestOf('edited\n'), false],
      ['new/dir/n.txt', 'new\n', digestOf('new\n'), false],
      ['src/b.txt', 'b\n', digestOf('b\n'), true],
    ],
  );
  assert.deepEqual(diff.deleted, ['link', 'src/deep/c.txt']);
  assert.deepEqual(diff.irregular, []);
  assert.deepEqual(diff.oversized, []);
});

test('a file that made way for a directory is a deletion, and the files of the directory are new', async () => {
  const { root, copy } = await project();
  const manifest = await createWorkCopy(root, copy);
  rmSync(join(copy.tree, 'a.txt'));
  mkdirSync(join(copy.tree, 'a.txt'));
  writeFileSync(join(copy.tree, 'a.txt/inner.txt'), 'inner\n');
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(diff.deleted, ['a.txt']);
  assert.deepEqual(paths(diff.changed), ['a.txt/inner.txt']);
});

test('nothing is read through a link, a second name, a pipe or version control metadata', async () => {
  const { root, copy, outside } = await project();
  const manifest = await createWorkCopy(root, copy);
  // A link to a file outside, in place of a file and as a new entry.
  rmSync(join(copy.tree, 'a.txt'));
  symlinkSync(outside, join(copy.tree, 'a.txt'));
  symlinkSync(outside, join(copy.tree, 'new-link'));
  // A link to a directory outside is not entered.
  symlinkSync(join(outside, '..'), join(copy.tree, 'dir-link'));
  // A second name for a file outside the copy.
  linkSync(outside, join(copy.tree, 'hard.txt'));
  // A pipe: opening it must not block.
  assert.equal(spawnSync('mkfifo', [join(copy.tree, 'pipe')]).status, 0);
  for (const store of ['.git', '.hg', '.jj', '.svn']) {
    mkdirSync(join(copy.tree, store), { recursive: true });
    writeFileSync(join(copy.tree, store, 'config'), '[core]\n');
  }
  // The link that was copied and not touched is no change.
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(diff.changed, [], 'no content was read');
  assert.deepEqual(diff.deleted, [], 'a.txt holds something else: it is not a deletion');
  assert.deepEqual(
    diff.irregular.map((i) => [i.path, i.detail]),
    [
      ['.git', 'it is version control metadata, which is not part of a work copy'],
      ['.hg', 'it is version control metadata, which is not part of a work copy'],
      ['.jj', 'it is version control metadata, which is not part of a work copy'],
      ['.svn', 'it is version control metadata, which is not part of a work copy'],
      ['a.txt', `it is a link (to ${outside})`],
      ['dir-link', `it is a link (to ${join(outside, '..')})`],
      ['hard.txt', 'it has 2 names (a hard link)'],
      ['new-link', `it is a link (to ${outside})`],
      ['pipe', 'it is not a plain file'],
    ],
  );
  assert.ok(!JSON.stringify(diff).includes('kept from'), 'the content of the file outside is nowhere in the result');
});

test('a link that points elsewhere than before is not followed and not a deletion', async () => {
  const { root, copy, outside } = await project();
  const manifest = await createWorkCopy(root, copy);
  rmSync(join(copy.tree, 'link'));
  symlinkSync(outside, join(copy.tree, 'link'));
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(diff.deleted, []);
  assert.deepEqual(diff.irregular, [{ path: 'link', detail: `it is a link (to ${outside})`, size: null }]);
});

test('a file over the size limit is left unread; one that was that large before and is untouched is no change', async () => {
  const { root, copy } = await project();
  // A sparse file: large in size, small on disk.
  writeFileSync(join(root, 'big.bin'), '');
  truncateSync(join(root, 'big.bin'), IMPORT_MAX_FILE_BYTES + 1);
  const manifest = await createWorkCopy(root, copy);
  assert.equal(manifest['big.bin']?.kind, 'file');
  assert.deepEqual((await diffWorkCopy(copy, manifest)).oversized, [], 'untouched: not reported');

  writeFileSync(join(copy.tree, 'grown.bin'), '');
  truncateSync(join(copy.tree, 'grown.bin'), IMPORT_MAX_FILE_BYTES + 1);
  const fd = openSync(join(copy.tree, 'big.bin'), 'r+');
  writeSync(fd, 'x', 0);
  closeSync(fd);
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(paths(diff.oversized), ['big.bin', 'grown.bin']);
  assert.equal(diff.oversized[0]?.size, IMPORT_MAX_FILE_BYTES + 1);
  assert.match(diff.oversized[0]?.detail ?? '', /^it is \d+ bytes; an imported file may be \d+$/);
  assert.deepEqual(diff.changed, []);
  assert.deepEqual(diff.deleted, [], 'a file too large to read is still there');
});

test('an entry the service cannot read, and a special file, are not copied', async () => {
  const { root, copy } = await project();
  writeFileSync(join(root, 'locked.txt'), 'x\n');
  chmodSync(join(root, 'locked.txt'), 0o000);
  mkdirSync(join(root, 'locked-dir'));
  writeFileSync(join(root, 'locked-dir/in.txt'), 'x\n');
  chmodSync(join(root, 'locked-dir'), 0o000);
  assert.equal(spawnSync('mkfifo', [join(root, 'pipe')]).status, 0);
  try {
    const manifest = await createWorkCopy(root, copy);
    if (process.getuid?.() !== 0) {
      assert.equal('locked.txt' in manifest, false);
      assert.equal(existsSync(join(copy.tree, 'locked-dir')), false);
    }
    assert.equal('pipe' in manifest, false);
    assert.equal(existsSync(join(copy.tree, 'pipe')), false);
    assert.equal(manifest['a.txt']?.kind, 'file');
  } finally {
    chmodSync(join(root, 'locked-dir'), 0o755);
  }
});

test('only the executable bit is carried to a file the service wrote', async () => {
  const base = await makeTempDir('vgv-mode-');
  const file = join(base, 'f');
  const mode = (): number => lstatSync(file).mode & 0o777;
  writeFileSync(file, '');
  chmodSync(file, 0o644);
  carryExecutable(file, true);
  assert.equal(mode(), 0o755, 'executable for those who may read it');
  carryExecutable(file, false);
  assert.equal(mode(), 0o644);
  chmodSync(file, 0o600);
  carryExecutable(file, true);
  assert.equal(mode(), 0o700);
  chmodSync(file, 0o6755);
  carryExecutable(file, false);
  assert.equal(mode(), 0o644);
});

test('a directory of the copy that cannot be read is left unread, hides no deletion, and is removed with the copy', async () => {
  if (process.getuid?.() === 0) return; // nothing is unreadable to root
  const { root, copy } = await project();
  const manifest = await createWorkCopy(root, copy);
  // The executor locks a directory that held project files, and makes a new locked one.
  chmodSync(join(copy.tree, 'src'), 0o000);
  mkdirSync(join(copy.tree, 'locked'));
  writeFileSync(join(copy.tree, 'locked/in.txt'), 'x\n');
  chmodSync(join(copy.tree, 'locked'), 0o000);
  // A directory that can be listed but not entered.
  mkdirSync(join(copy.tree, 'listed'));
  writeFileSync(join(copy.tree, 'listed/in.txt'), 'x\n');
  chmodSync(join(copy.tree, 'listed'), 0o400);
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(diff.changed, []);
  assert.deepEqual(diff.deleted, [], 'what is under a directory that cannot be read is unknown, not deleted');
  assert.deepEqual(paths(diff.irregular), ['listed/in.txt', 'locked', 'src']);
  assert.match(diff.irregular[1]?.detail ?? '', /^it could not be read \(EACCES\)$/);
  await removeWorkCopy(copy);
  assert.equal(existsSync(copy.dir), false);
});

test('a secrets directory is not part of the copy, of this project or of one inside it, and one an executor makes is a change like any other', async () => {
  const { root, copy } = await project();
  const nested = join(root, 'src/deep');
  for (const dir of [root, nested]) {
    mkdirSync(secretsDirOf(dir), { recursive: true });
    writeFileSync(join(secretsDirOf(dir), 'keys.env'), 'TEAM=sk-made-up-key-0123\n');
    writeFileSync(join(secretsDirOf(dir), '.keys.env.swp'), 'TEAM=sk-made-up-key-0123\n');
  }
  writeFileSync(join(root, '.vigivela/policy.json'), '{}\n');
  const manifest = await createWorkCopy(root, copy, [secretsDirOf(root), secretsDirOf(nested)]);
  assert.equal(Object.keys(manifest).some((path) => path.includes('secrets')), false, Object.keys(manifest).join(' '));
  assert.ok(manifest['.vigivela/policy.json'], "the rest of the project's configuration is copied");
  assert.equal(existsSync(join(copy.tree, '.vigivela/secrets')), false);
  assert.equal(existsSync(join(copy.tree, 'src/deep/.vigivela/secrets')), false);
  assert.equal(spawnSync('grep', ['-r', 'sk-made-up-key-0123', copy.dir]).status, 1, 'the value is nowhere in the work copy');
  // Nothing was there, so nothing reads as deleted; what the executor puts there is reported, for the import to refuse.
  mkdirSync(join(copy.tree, '.vigivela/secrets'), { recursive: true });
  writeFileSync(join(copy.tree, '.vigivela/secrets/keys.env'), 'TEAM=sk-made-up-other-456\n');
  const diff = await diffWorkCopy(copy, manifest);
  assert.deepEqual(paths(diff.changed), ['.vigivela/secrets/keys.env']);
  assert.deepEqual(diff.deleted, []);
});

// A file system that ignores case: the directory is the same one whatever case it is named in.
test.skipIf(process.platform !== 'darwin')('the copy holds no secrets directory that is kept under another case on disk', async () => {
  const { root, copy } = await project();
  mkdirSync(join(root, '.Vigivela/Secrets'), { recursive: true });
  writeFileSync(join(root, '.Vigivela/Secrets/keys.env'), 'TEAM=sk-made-up-key-0123\n');
  writeFileSync(join(root, '.Vigivela/policy.json'), '{}\n');
  const manifest = await createWorkCopy(root, copy, [secretsDirOf(root)]);
  assert.deepEqual(Object.keys(manifest).filter((p) => p.toLowerCase().includes('secrets')), []);
  assert.equal(manifest['.Vigivela/policy.json']?.kind, 'file');
});

test('a brokered copy omits multiply linked source files, including aliases of an excluded file', async () => {
  const { root, copy, outside } = await project();
  linkSync(outside, join(root, 'outside-alias'));
  linkSync(join(root, 'a.txt'), join(root, 'inside-alias'));
  const manifest = await createWorkCopy(root, copy, [], true);
  assert.equal(existsSync(join(copy.tree, 'outside-alias')), false);
  assert.equal(existsSync(join(copy.tree, 'inside-alias')), false);
  assert.equal(manifest['outside-alias'], undefined);
  assert.equal(manifest['inside-alias'], undefined);
  assert.equal(manifest['a.txt'], undefined);
  assert.equal(readFileSync(join(copy.tree, 'src/b.txt'), 'utf8'), 'b\n');
});

test('copying and comparing ask at every entry, and between the pieces of a large file, whether to go on; a stop leaves nothing half made in its place', async () => {
  const { root, copy } = await project();
  writeFileSync(join(root, 'large.bin'), new Uint8Array(3 * 1024 * 1024 + 1).fill(7));
  const base = join(copy.dir, '..');
  for (const brokered of [false, true]) {
    let asked = 0;
    const counted = (): undefined => void asked++;
    const manifest = await createWorkCopy(root, copy, [], brokered, counted);
    // Eight entries that are copied and four stores that are not, and the four pieces of the large file.
    assert.ok(asked >= 8 + 4 + 4, `asked ${asked} times`);
    asked = 0;
    assert.deepEqual(await diffWorkCopy(copy, manifest, counted), { changed: [], deleted: [], irregular: [], oversized: [] });
    assert.ok(asked >= 8 + 4, `asked ${asked} times`);
    // Stopped at any of them: the caller hears of it, and what was made is removed by it.
    for (const at of [1, 6, 12]) {
      let left = at;
      const stops = (): undefined => {
        if (--left === 0) throw new Error('stopped');
      };
      await assert.rejects(createWorkCopy(root, copy, [], brokered, stops), /^Error: stopped$/);
      assert.equal(readManifest(copy), null, 'no manifest: it is not taken for a whole copy');
      assert.equal(await removeWorkCopy(copy), true);
    }
    assert.deepEqual(readdirSync(base), []);
  }
  // What is large is copied whole.
  const manifest = await createWorkCopy(root, copy);
  assert.deepEqual(manifest['large.bin'], { kind: 'file', digest: digestOf(readFileSync(join(root, 'large.bin'))), executable: false });
  assert.deepEqual(readFileSync(join(copy.tree, 'large.bin')), readFileSync(join(root, 'large.bin')));
});

test('the place of a removed copy is free at once, for a new copy of the same attempt too', async () => {
  const { root, copy } = await project();
  await createWorkCopy(root, copy);
  const gone = removeWorkCopy(copy);
  assert.equal(existsSync(copy.dir), false);
  const manifest = await createWorkCopy(root, copy);
  assert.equal(await gone, true);
  assert.deepEqual((await diffWorkCopy(copy, manifest)).deleted, [], 'the removal took nothing of the new copy');
  assert.deepEqual(readdirSync(join(copy.dir, '..')), ['att_1']);
  assert.equal(await removeWorkCopy(workCopyAt(join(copy.dir, '..'), 'att_none')), true, 'nothing there is nothing left');
});
