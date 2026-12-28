// What an executor with no file access of its own may read of a project.
//
// A coding agent reads a copy of the project. A model that is called by the
// service reads through the service instead, and gets what such a copy would
// hold: files inside the project, not version control metadata, not a
// directory of the service, not a project's secrets directory, and never
// through a link that leaves the project.
// A file is text and has a size the service is willing to send on.
import { closeSync, fstatSync, linkSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import { digestOf, normalizeRelativePath, resolveForRead, WorkspacePathError } from '../core/workspace.ts';
import type { ContextDocument } from '../executor/adapter.ts';
import { skillDescription } from '../project/discovery.ts';
import { isSecretsDir } from '../project/secrets.ts';
import { realPath, samePath, within } from './wall.ts';
import { NOT_COPIED } from './workcopy.ts';
import { descriptorEntries, openCanonicalDescriptor } from './view-descriptor.ts';

export const VIEW_MAX_FILE_BYTES = 256 * 1024;
export const VIEW_MAX_ENTRIES = 500;

// What was asked for is not something an executor may see. The message is
// written for the executor, and names project-relative paths only.
export class ViewRefusal extends Error {}

export interface ViewEntry {
  name: string;
  kind: 'file' | 'directory' | 'link' | 'other';
}

export interface ViewListing {
  entries: ViewEntry[];
  // Entries beyond the first VIEW_MAX_ENTRIES, which are not listed.
  more: number;
}

const isRoot = (path: string): boolean => path === '' || path === '.' || path === './';

// Where the path really is, after the checks that it may be seen.
function locate(root: string, path: string, hidden: readonly string[], holdout: readonly string[]): string {
  const realRoot = realpathSync(root);
  if (isRoot(path)) return realRoot;
  const rel = normalizeRelativePath(path.endsWith('/') ? path.slice(0, -1) : path);
  if (rel === null) throw new ViewRefusal(`"${path}" is not a path inside the project. Give it relative to the project root, without "..".`);
  let real: string;
  try {
    real = realpathSync(resolveForRead(root, rel));
  } catch (error) {
    if (error instanceof WorkspacePathError) throw new ViewRefusal(`${rel} leads outside the project, so it is not read.`);
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') throw new ViewRefusal(`${rel} does not exist.`);
    throw new ViewRefusal(`${rel} cannot be read by the service.`);
  }
  if (!within(real, realRoot)) throw new ViewRefusal(`${rel} leads outside the project, so it is not read.`);
  const first = relative(realRoot, real).split(sep)[0] ?? '';
  if ([...NOT_COPIED].some(name => samePath(first, name))) throw new ViewRefusal(`${rel} is version control metadata, which an executor does not read.`);
  const kept = hidden.find((dir) => within(real, realPath(dir)));
  if (kept !== undefined) {
    throw new ViewRefusal(isSecretsDir(kept) ? `${rel} lies in a project's secrets directory, which no executor reads.` : `${rel} lies in a directory of the service, which an executor does not read.`);
  }
  // What a holdout check keeps from this reader, by where it really lies.
  if (holdout.some((h) => within(real, realPath(h)))) throw new ViewRefusal(`${rel} is kept from you: a check keeps it hidden.`);
  return real;
}

// The text of one file of the project.
// `holdout` lists the absolute paths a check keeps hidden from this reader.
export function readProjectFile(root: string, path: string, hidden: readonly string[] = [], holdout: readonly string[] = [], brokered = false): string {
  if (isRoot(path)) throw new ViewRefusal('The project root is a directory: list it instead.');
  const real = locate(root, path, hidden, holdout);
  // Only a plain file is opened: opening a pipe would wait for a writer that
  // never comes, and the service with it. Opened without waiting all the
  // same, for an entry that is swapped between the look and the opening.
  const plain = (stat: { isDirectory(): boolean; isFile(): boolean }): void => {
    if (stat.isDirectory()) throw new ViewRefusal(`${path} is a directory: list it instead.`);
    if (!stat.isFile()) throw new ViewRefusal(`${path} is not a plain file.`);
  };
  let fd: number;
  try {
    plain(lstatSync(real));
    fd = openCanonicalDescriptor(real, false);
  } catch (error) {
    if (error instanceof ViewRefusal) throw error;
    throw new ViewRefusal(`${path} cannot be read by the service.`);
  }
  try {
    const stat = fstatSync(fd);
    plain(stat);
    if (brokered && stat.nlink !== 1) throw new ViewRefusal(`${path} is multiply linked, so it is not read.`);
    if (stat.size > VIEW_MAX_FILE_BYTES) throw new ViewRefusal(`${path} has ${stat.size} bytes; a file of more than ${VIEW_MAX_FILE_BYTES} bytes is not read.`);
    const bytes = new Uint8Array(stat.size);
    let at = 0;
    while (at < bytes.length) {
      const n = readSync(fd, bytes, at, bytes.length - at, at);
      if (n === 0) break;
      at += n;
    }
    if (brokered && fstatSync(fd).nlink !== 1) throw new ViewRefusal(`${path} became multiply linked, so it is not read.`);
    const read = bytes.subarray(0, at);
    if (read.includes(0)) throw new ViewRefusal(`${path} is not a text file.`);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(read);
    } catch {
      throw new ViewRefusal(`${path} is not a text file.`);
    }
  } finally {
    closeSync(fd);
  }
}

// What one directory of the project holds, by name.
export function listProjectDir(root: string, path: string, hidden: readonly string[] = [], holdout: readonly string[] = []): ViewListing {
  const real = locate(root, path, hidden, holdout);
  const top = real === realpathSync(root);
  let listed: ViewEntry[];
  try {
    if (!lstatSync(real).isDirectory()) throw new ViewRefusal(`${path} is not a directory: read it instead.`);
    listed = descriptorEntries(openCanonicalDescriptor(real, true));
  } catch (error) {
    if (error instanceof ViewRefusal) throw error;
    throw new ViewRefusal(`${path} cannot be read by the service.`);
  }
  // Left out by where an entry really lies, and a hidden path that is a link by its own name too.
  const hiddenReal = [...hidden, ...hidden.map(realPath), ...holdout, ...holdout.map(realPath)];
  const entries: ViewEntry[] = [];
  for (const entry of listed) {
    if (top && [...NOT_COPIED].some(excluded => samePath(excluded, entry.name))) continue;
    const file = join(real, entry.name);
    if (hiddenReal.some(dir => samePath(dir, file))) continue;
    entries.push(entry);
  }
  // Preserve the existing deterministic, code-unit ordering.
  entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  return { entries: entries.slice(0, VIEW_MAX_ENTRIES), more: Math.max(0, entries.length - VIEW_MAX_ENTRIES) };
}

// Only for a disposable work copy exclusively edited by the service. A brokered
// adapter receives no native access to this tree, and the broker serializes all
// its actions. Do not use this for an original project or a copy with a native
// writer. A failed/cancelled attempt is discarded, not imported. The digest is
// the digest of the UTF-8 text returned by readProjectFile.
export function replaceCopyFile(root: string, path: string, content: string, expected: string | null, hidden: readonly string[], holdout: readonly string[]): string {
  const rel = normalizeRelativePath(path);
  if (rel === null || path.split('/').some(part => part === '..' || part === '.')) throw new ViewRefusal('Give a project-relative file path without traversal.');
  if (Buffer.byteLength(content) > VIEW_MAX_FILE_BYTES || content.includes('\0') || Buffer.from(content).toString('utf8') !== content) throw new ViewRefusal('The replacement must be bounded UTF-8 text.');
  const realRoot = realpathSync(root);
  const parts = rel.split('/');
  if ([...NOT_COPIED].some(name => samePath(parts[0]!, name))) throw new ViewRefusal('Version control metadata cannot be edited.');
  const excluded = [...hidden.map(realPath), ...holdout.map(realPath)];
  const missing: string[] = [];
  let target = realRoot;
  let mode = 0o600;
  let present = false;
  try {
    for (const [index, part] of parts.entries()) {
      target = join(target, part);
      if (isSecretsDir(target) || excluded.some(dir => within(target, dir))) throw new ViewRefusal('This path is outside the work you may edit.');
      let stat: ReturnType<typeof lstatSync>;
      try { stat = lstatSync(target); }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        if (index < parts.length - 1) missing.push(target);
        continue;
      }
      if (stat.isSymbolicLink() || !within(realpathSync(target), realRoot)) throw new ViewRefusal('A link cannot be edited through this tool.');
      if (index < parts.length - 1) {
        if (!stat.isDirectory()) throw new ViewRefusal('A parent of the file is not a directory.');
      } else {
        if (!stat.isFile() || stat.nlink !== 1) throw new ViewRefusal('The destination must be a plain, unlinked file.');
        present = true;
        mode = stat.mode & 0o777;
      }
    }
    if (present ? expected === null || expected !== digestOf(readProjectFile(realRoot, rel, hidden, holdout)) : expected !== null) {
      throw new ViewRefusal('The file changed or does not match the expected digest. Read it again before replacing it.');
    }
    for (const dir of missing) mkdirSync(dir, { mode: 0o700 });
    const temporary = join(dirname(target), '.vigivela-edit-' + randomBytes(12).toString('hex'));
    const fd = openSync(temporary, 'wx', mode);
    try {
      try { writeFileSync(fd, content); } finally { closeSync(fd); }
      if (present) renameSync(temporary, target);
      else linkSync(temporary, target); // A new file must never overwrite one that appeared.
    } finally {
      rmSync(temporary, { force: true });
    }
    return digestOf(content);
  } catch (error) {
    if (error instanceof ViewRefusal) throw error;
    throw new ViewRefusal('The work-copy file could not be replaced.');
  }
}

// A skill told by what it is for, which the executor opens when it does work of that kind: what goes into its call in
// place of the text. Null where that would not do and the whole text is given: the skill does not say what it is for, or
// the executor, who reads `files`, would not find this very text at that place there (the directory of an order lacks
// what its owner did not commit).
export function skillToOpen(name: string, content: string, at: string, files: string, hidden: readonly string[]): Required<Pick<ContextDocument, 'content' | 'toOpen'>> | null {
  const description = skillDescription(content);
  if (description === null) return null;
  try {
    // As an executor that reads through the service is given it, which is the narrowest way there is.
    return readProjectFile(files, at, hidden, [], true) === content ? { content: description, toOpen: { name, at } } : null;
  } catch (error) {
    if (!(error instanceof ViewRefusal)) throw error;
    return null;
  }
}
