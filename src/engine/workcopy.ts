// The work copy of an execution attempt. An executor that edits files itself
// never works in the project: the service copies the project for the claim,
// notes what it copied (the manifest), and after the call compares the copy
// with the manifest. What changed is what the executor did. The service then
// decides, change by change, what it brings into the project (the import in
// engine.ts); the executor itself writes nothing there.
//
// After the call the service reads a directory the executor controlled, so
// every entry is treated as hostile: nothing is followed, and only the bytes
// of a plain file with one name are ever read.
//
// A project can hold tens of thousands of files, and the service answers
// commands on the same thread: copying and comparing pause as they go
// (core/pauses.ts), and a removal goes on beside other work.
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, constants, copyFileSync, fchmodSync, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, realpathSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { copyFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pauses, type Pause } from '../core/pauses.ts';
import { samePath } from './wall.ts';
import { descriptorEntries, openCanonicalDescriptor, readCanonicalLink } from './view-descriptor.ts';

// Version control metadata is not part of the copy and is never imported: a
// copy of it would act on the project's own repository state, and a change to
// it is not a deliverable. Each of these stores holds the files as committed
// (Subversion's pristine copies hold their text), so a hidden path of a check
// that was committed would reach a role through it. Only at the project's
// root: a directory of that name below it is the project's own.
export const NOT_COPIED = new Set(['.git', '.hg', '.jj', '.svn']);

// Limits of one import. Larger files are left out and recorded.
export const IMPORT_MAX_FILE_BYTES = 32 * 1024 * 1024;
export const IMPORT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;

export type ManifestEntry = { kind: 'file'; digest: string; executable: boolean } | { kind: 'link'; target: string };

// What the copy held when it was made, by project-relative path.
export type Manifest = Record<string, ManifestEntry>;

export interface WorkCopy {
  // The directory of this work copy: holds `tree` and the manifest.
  dir: string;
  // The copied project. The executor works here.
  tree: string;
}

const MANIFEST = 'manifest.json';

export function workCopyAt(base: string, attemptId: string): WorkCopy {
  const dir = join(base, attemptId);
  return { dir, tree: join(dir, 'tree') };
}

const isExecutable = (mode: number): boolean => (mode & 0o111) !== 0;

function listed(dir: string): string[] {
  return readdirSync(dir).sort();
}

const PIECE_BYTES = 1024 * 1024;

// The digest of an open file, read in pieces: a file may be too large to hold.
export function digestOfOpen(fd: number): string {
  const hash = createHash('sha256');
  const piece = new Uint8Array(PIECE_BYTES);
  let at = 0;
  for (;;) {
    const n = readSync(fd, piece, 0, piece.length, at);
    if (n === 0) break;
    hash.update(piece.subarray(0, n));
    at += n;
  }
  return `sha256:${hash.digest('hex')}`;
}

// The same with pauses, into `bytes` where they are to be held as well (then no
// more than fits). The file stays open meanwhile, so what was looked at is what is read.
async function readOpen(fd: number, pause: Pause, bytes: Uint8Array | null): Promise<{ digest: string; read: number }> {
  const hash = createHash('sha256');
  const piece = bytes === null ? new Uint8Array(PIECE_BYTES) : null;
  let at = 0;
  for (;;) {
    const into = piece ?? (bytes as Uint8Array).subarray(at, at + PIECE_BYTES);
    const n = into.length === 0 ? 0 : readSync(fd, into, 0, into.length, at);
    if (n === 0) break;
    hash.update(into.subarray(0, n));
    at += n;
    const wait = pause();
    if (wait) await wait;
  }
  return { digest: `sha256:${hash.digest('hex')}`, read: at };
}

// The service cannot read the entry, or it went away while the copy was made.
function unreadable(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === 'EACCES' || code === 'EPERM' || code === 'ENOENT';
}

// A broker's copy may be read by model-directed service tools. Do not turn an
// alias to an excluded inode into a fresh regular file, and never copy through
// a symlink that replaced a source ancestor in between inspecting and opening.
async function copyBrokerFile(source: string, target: string, pause: Pause): Promise<ManifestEntry | undefined> {
  const fd = openCanonicalDescriptor(source, false);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1) return undefined;
    const executable = isExecutable(stat.mode);
    const mode = executable ? 0o700 : 0o600;
    const out = openSync(target, 'wx', mode);
    let keep = false;
    try {
      const hash = createHash('sha256');
      const piece = new Uint8Array(PIECE_BYTES);
      let at = 0;
      while (at < stat.size) {
        const count = readSync(fd, piece, 0, Math.min(piece.length, stat.size - at), at);
        if (count === 0) break;
        hash.update(piece.subarray(0, count));
        let sent = 0;
        while (sent < count) {
          const n = writeSync(out, piece, sent, count - sent);
          if (n === 0) throw new Error('A work-copy write made no progress.');
          sent += n;
        }
        at += count;
        const wait = pause();
        if (wait) await wait;
      }
      if (fstatSync(fd).nlink !== 1) return undefined;
      fchmodSync(out, mode);
      keep = true;
      return { kind: 'file', digest: `sha256:${hash.digest('hex')}`, executable };
    } finally {
      try { closeSync(out); } finally { if (!keep) rmSync(target, { force: true }); }
    }
  } finally {
    closeSync(fd);
  }
}

// Copy the project into a fresh work copy and write its manifest. Plain files
// are copied with their executable bit, links are recreated as links without
// being followed, directories are recreated. Not copied: anything else (a
// socket, a pipe, a device), and an entry the service cannot read. The digest
// in the manifest is that of the copy, the version the executor starts from.
// `hidden` lists directories that are never copied wherever they lie: the
// service's own state and runtime directories, should a project contain them.
// It throws where `pause` does (the call was stopped), and leaves what it made to the caller.
export async function createWorkCopy(root: string, copy: WorkCopy, hidden: readonly string[] = [], brokered = false, pause: Pause = pauses()): Promise<Manifest> {
  if (!(await removeWorkCopy(copy))) throw new Error(`an earlier work copy at ${copy.dir} could not be removed`);
  mkdirSync(copy.tree, { recursive: true, mode: 0o700 });
  const manifest: Manifest = {};
  const namesIn = (dir: string): string[] => brokered
    ? descriptorEntries(openCanonicalDescriptor(dir, true)).map(entry => entry.name).sort()
    : listed(dir);
  const walk = async (from: string, to: string, rel: string): Promise<void> => {
    for (const name of namesIn(from)) {
      const wait = pause();
      if (wait) await wait;
      if (rel === '' && (brokered ? [...NOT_COPIED].some(excluded => samePath(excluded, name)) : NOT_COPIED.has(name))) continue;
      const source = join(from, name);
      // Nor the copy itself, should it lie inside the project: it would be copied without end.
      if (hidden.some((dir) => samePath(dir, source)) || source === copy.dir) continue;
      const target = join(to, name);
      const path = rel === '' ? name : `${rel}/${name}`;
      try {
        const stat = lstatSync(source);
        if (stat.isDirectory()) {
          const names = namesIn(source); // before the directory is made: an unreadable one is not copied
          mkdirSync(target, { mode: 0o700 });
          if (names.length > 0) await walk(source, target, path);
        } else if (stat.isSymbolicLink()) {
          const link = brokered ? readCanonicalLink(source) : readlinkSync(source);
          symlinkSync(link, target);
          manifest[path] = { kind: 'link', target: link };
        } else if (stat.isFile()) {
          if (brokered) {
            const entry = await copyBrokerFile(source, target, pause);
            if (entry) manifest[path] = entry;
            continue;
          }
          const executable = isExecutable(stat.mode);
          if (stat.size > PIECE_BYTES) await copyFile(source, target);
          else copyFileSync(source, target);
          chmodSync(target, executable ? 0o700 : 0o600);
          const fd = openSync(target, constants.O_RDONLY | constants.O_NOFOLLOW);
          try {
            manifest[path] = { kind: 'file', digest: (await readOpen(fd, pause, null)).digest, executable };
          } finally {
            closeSync(fd);
          }
        }
      } catch (error) {
        if (!unreadable(error)) throw error;
      }
    }
  };
  // A hidden path that leads at the project's root itself (a link to ".") keeps all of it.
  const sourceRoot = brokered ? realpathSync(root) : root;
  if (!hidden.some(dir => brokered ? samePath(dir, sourceRoot) : dir === root)) await walk(sourceRoot, copy.tree, '');
  writeFileSync(join(copy.dir, MANIFEST), JSON.stringify(manifest), { mode: 0o600 });
  return manifest;
}

// This journal lives beside the manifest, outside the agent's work view. It
// records a private copy edit's intent and outcome without keeping its text or
// raw callback identity. Existing recovery discards an interrupted attempt's
// whole copy; a completed attempt imports only through the normal manifest.
export function recordCopyEdit(copy: WorkCopy, entry: { action: string; pathDigest: string; expected: string | null; contentDigest: string; phase: 'intent' | 'done' | 'failed' }): void {
  const fd = openSync(join(copy.dir, 'agent-edits.jsonl'), constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(fd, JSON.stringify(entry) + '\n');
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

// The manifest of a work copy, or null when the copy is missing or unreadable
// (the service was stopped while it made the copy).
export function readManifest(copy: WorkCopy): Manifest | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(copy.dir, MANIFEST), 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    // Written by the service itself, outside the executor's tree.
    return parsed as Manifest;
  } catch {
    return null;
  }
}

// Give the owner back every directory under `dir`, without following a link.
async function unlock(dir: string, pause: Pause): Promise<void> {
  let names: string[];
  try {
    chmodSync(dir, 0o700);
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    const wait = pause();
    if (wait) await wait;
    const file = join(dir, name);
    try {
      if (lstatSync(file).isDirectory()) await unlock(file, pause);
    } catch {
      // Gone, or not ours: the removal below reports it.
    }
  }
}

const GOING = /\.going-[0-9a-f]+$/;

// Remove a work copy. Its place is free as soon as this returns: the directory
// gets another name beside it, and what is under that is removed meanwhile. An
// executor can leave directories that nobody may enter; the service owns them,
// so it opens them and tries again. Tells whether the copy is gone, and never
// fails: a copy that stays must not stop an order, and is found at the next
// start, as one is that a stopped service left half removed.
export function removeWorkCopy(copy: WorkCopy): Promise<boolean> {
  let dir = `${copy.dir.replace(GOING, '')}.going-${randomBytes(6).toString('hex')}`;
  try {
    renameSync(copy.dir, dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return Promise.resolve(true);
    dir = copy.dir;
  }
  return emptied(dir);
}

// Where a place of the service is a link, only the link is removed, never what it leads to. Whether it was one.
export function dropLink(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) return false;
  unlinkSync(path);
  return true;
}

// Remove a directory with everything in it, also what nobody may enter.
export async function emptied(dir: string): Promise<boolean> {
  for (const opened of [false, true]) {
    if (opened) await unlock(dir, pauses());
    try {
      await rm(dir, { recursive: true, force: true });
      return true;
    } catch {
      // Opened and tried again below.
    }
  }
  return false;
}

export interface ChangedFile {
  path: string;
  bytes: Uint8Array;
  digest: string;
  executable: boolean;
}

export interface Irregular {
  path: string;
  // Why the entry is not read: a sentence fragment for the record.
  detail: string;
  size: number | null;
}

export interface WorkCopyDiff {
  // Plain files that are new, or differ from the manifest in content or in the executable bit.
  changed: ChangedFile[];
  // Paths of the manifest where the work copy now holds nothing, or a
  // directory. A path that holds something else is a change or an irregular
  // entry, never a deletion.
  deleted: string[];
  // Entries that are new or changed and are not read.
  irregular: Irregular[];
  // Files left unread for their size, with the size.
  oversized: Irregular[];
}

// Read a plain file without following a link in the last place. Returns the
// reason as a string when the entry is not a plain file with a single name. A
// file over a size limit is not held, but its digest is taken, so that a large
// file the executor did not touch is not taken for a change.
async function readPlain(file: string, remaining: number, pause: Pause): Promise<{ bytes: Uint8Array; digest: string } | { refused: string; size: number | null; oversized?: string }> {
  let fd: number;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    return { refused: `it could not be opened as a plain file (${(error as NodeJS.ErrnoException).code ?? 'error'})`, size: null };
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) return { refused: 'it is not a plain file', size: null };
    // A second name may be a file outside the work copy; its content is not the executor's.
    if (stat.nlink > 1) return { refused: `it has ${stat.nlink} names (a hard link)`, size: stat.size };
    if (stat.size > IMPORT_MAX_FILE_BYTES) return { refused: `it is ${stat.size} bytes; an imported file may be ${IMPORT_MAX_FILE_BYTES}`, size: stat.size, oversized: (await readOpen(fd, pause, null)).digest };
    if (stat.size > remaining) return { refused: `the import would pass ${IMPORT_MAX_TOTAL_BYTES} bytes in all`, size: stat.size, oversized: (await readOpen(fd, pause, null)).digest };
    const bytes = new Uint8Array(stat.size);
    const { digest, read } = await readOpen(fd, pause, bytes);
    return { bytes: read === bytes.length ? bytes : bytes.subarray(0, read), digest };
  } finally {
    closeSync(fd);
  }
}

// What changed in the work copy since the manifest. Directories are entered
// only when they are directories themselves (never through a link), in name
// order, so the result does not depend on the file system. It does not throw
// for anything an executor can do to its copy: an entry that cannot be read
// (a directory it closed to everyone) is reported as irregular, and what was
// at or under it is unknown, so it is not reported as deleted. It does throw
// where `pause` does (the order was stopped).
export async function diffWorkCopy(copy: WorkCopy, manifest: Manifest, pause: Pause = pauses()): Promise<WorkCopyDiff> {
  const diff: WorkCopyDiff = { changed: [], deleted: [], irregular: [], oversized: [] };
  const seen = new Set<string>();
  const unknown: string[] = [];
  const unread = (path: string, error: unknown): void => {
    diff.irregular.push({ path: path === '' ? '.' : path, detail: `it could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'})`, size: null });
    unknown.push(path);
  };
  let total = 0;
  const walk = async (dir: string, rel: string): Promise<void> => {
    let names: string[];
    try {
      names = listed(dir);
    } catch (error) {
      unread(rel, error);
      return;
    }
    for (const name of names) {
      const wait = pause();
      if (wait) await wait;
      const file = join(dir, name);
      const path = rel === '' ? name : `${rel}/${name}`;
      if (rel === '' && NOT_COPIED.has(name)) {
        diff.irregular.push({ path, detail: 'it is version control metadata, which is not part of a work copy', size: null });
        continue;
      }
      let stat;
      try {
        stat = lstatSync(file);
      } catch (error) {
        unread(path, error);
        continue;
      }
      if (stat.isDirectory()) {
        await walk(file, path);
        continue;
      }
      const before = manifest[path];
      if (stat.isSymbolicLink()) {
        let target: string;
        try {
          target = readlinkSync(file);
        } catch (error) {
          unread(path, error);
          continue;
        }
        // Something is still at the path: whatever was there before is not "deleted".
        if (before) seen.add(path);
        if (!(before?.kind === 'link' && before.target === target)) diff.irregular.push({ path, detail: `it is a link (to ${target})`, size: null });
        continue;
      }
      if (before) seen.add(path);
      if (!stat.isFile()) {
        diff.irregular.push({ path, detail: 'it is not a plain file', size: null });
        continue;
      }
      const read = await readPlain(file, IMPORT_MAX_TOTAL_BYTES - total, pause);
      const executable = isExecutable(stat.mode);
      if ('refused' in read) {
        if (read.oversized === undefined) diff.irregular.push({ path, detail: read.refused, size: read.size });
        else if (!(before?.kind === 'file' && before.digest === read.oversized && before.executable === executable)) diff.oversized.push({ path, detail: read.refused, size: read.size });
        continue;
      }
      const { digest } = read;
      if (before?.kind === 'file' && before.digest === digest && before.executable === executable) continue;
      total += read.bytes.length;
      diff.changed.push({ path, bytes: read.bytes, digest, executable });
    }
  };
  await walk(copy.tree, '');
  const isUnknown = (path: string): boolean => unknown.some((u) => u === '' || path === u || path.startsWith(`${u}/`));
  for (const path of Object.keys(manifest).sort()) if (!seen.has(path) && !isUnknown(path)) diff.deleted.push(path);
  return diff;
}

// Set the executable bit of a file the service wrote, and nothing else of its mode.
export function carryExecutable(file: string, executable: boolean): void {
  const mode = lstatSync(file).mode & 0o777;
  const next = executable ? mode | 0o100 | ((mode & 0o040) >> 2) | ((mode & 0o004) >> 2) : mode & ~0o111;
  if (next !== mode) chmodSync(file, next);
}
