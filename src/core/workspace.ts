// Paths inside a project's authorized workspace. Executor output and criteria
// name files by project-relative path; these helpers are the only way such a
// path turns into a file location, and they refuse anything that would land
// outside the project root (absolute paths, "..", or a symlinked directory
// pointing elsewhere).
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, realpathSync } from 'node:fs';
import { dirname, join, posix, sep } from 'node:path';

export function digestOf(bytes: Uint8Array | string): string {
  return `sha256:${createHash('sha256').update(bytes).digest('hex')}`;
}

// Accept "sha256:<hex>" or bare hex; return the canonical form, or null.
export function canonicalDigest(value: string): string | null {
  const hex = value.startsWith('sha256:') ? value.slice('sha256:'.length) : value;
  return /^[0-9a-f]{64}$/i.test(hex) ? `sha256:${hex.toLowerCase()}` : null;
}

// A normalized relative path with "/" separators, or null if the path is not
// a plain project-relative file path.
export function normalizeRelativePath(path: string): string | null {
  if (path === '' || path.includes('\0') || path.includes('\\') || posix.isAbsolute(path)) return null;
  const normalized = posix.normalize(path);
  if (normalized === '.' || normalized === '..' || normalized.startsWith('../') || normalized.endsWith('/')) return null;
  return normalized;
}

function inside(root: string, candidate: string): boolean {
  return candidate === root || candidate.startsWith(root.endsWith(sep) ? root : root + sep);
}

// The nearest existing ancestor of path, resolved through symlinks.
function realAncestor(path: string): string {
  let current = path;
  while (!existsSync(current)) {
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return realpathSync(current);
}

export class WorkspacePathError extends Error {}

// Where to read a project file. Throws WorkspacePathError for a path outside the root.
export function resolveForRead(root: string, relPath: string): string {
  const rel = normalizeRelativePath(relPath);
  if (rel === null) throw new WorkspacePathError(`"${relPath}" is not a project-relative path.`);
  const realRoot = realpathSync(root);
  const target = join(realRoot, rel);
  if (!inside(realRoot, realAncestor(target))) throw new WorkspacePathError(`"${relPath}" resolves outside the project.`);
  return target;
}

// Where to write a project file; creates missing parent directories. The
// final component must not be a symlink that leads outside the root either.
export function resolveForWrite(root: string, relPath: string): string {
  const target = resolveForRead(root, relPath);
  mkdirSync(dirname(target), { recursive: true });
  const realRoot = realpathSync(root);
  if (!inside(realRoot, realpathSync(dirname(target)))) throw new WorkspacePathError(`"${relPath}" resolves outside the project.`);
  if (existsSync(target) && !inside(realRoot, realpathSync(target))) {
    throw new WorkspacePathError(`"${relPath}" resolves outside the project.`);
  }
  return target;
}
