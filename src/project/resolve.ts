import { realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { VigivelaError } from '../core/errors.ts';

// The canonical form of a directory: absolute, symlinks resolved.
export function canonicalDir(path: string): string {
  let real: string;
  try {
    real = realpathSync.native(path);
  } catch {
    throw new VigivelaError('path_not_found', `${path} does not exist.`);
  }
  if (!statSync(real).isDirectory()) {
    throw new VigivelaError('path_not_found', `${path} is not a directory.`);
  }
  return real;
}

// dir, its parent, ..., up to the filesystem root. dir must be absolute.
export function ancestors(dir: string): string[] {
  const out: string[] = [];
  let current = dir;
  for (;;) {
    out.push(current);
    const parent = dirname(current);
    if (parent === current) return out;
    current = parent;
  }
}

// True when path is root or lies below it. Compares path segments, so
// /work/app2 is not inside /work/app.
export function isWithin(root: string, path: string): boolean {
  const rel = relative(root, path);
  if (rel === '') return true;
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

// Resolve user input (relative to cwd, or absolute) to a project-relative path.
export function toProjectRelative(root: string, cwd: string, input: string): string | undefined {
  const abs = resolve(cwd, input);
  if (!isWithin(root, abs)) return undefined;
  return relative(root, abs).split(sep).join('/');
}
