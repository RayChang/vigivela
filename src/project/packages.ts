// Whether the packages installed in a project are the ones its lock file names. An order works with the packages that are
// installed in the project, on files that may have moved on since: then a check fails for a reason that is in no file of
// the order. Only what a package of the project asks for itself is compared, and only by version. It stops nothing: a
// lock file that cannot be read, or one of another kind, says nothing.
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { StalePackage, StalePackages } from '../core/contracts.ts';
import { isRecord } from '../executor/adapter.ts';

// The lock files that can be read, each with the command that installs what it says.
const LOCKS = {
  'bun.lock': { install: 'bun install', read: ofBun },
  'package-lock.json': { install: 'npm install', read: ofNpm },
  'pnpm-lock.yaml': { install: 'pnpm install', read: ofPnpm },
} as const;
export type LockName = keyof typeof LOCKS;
export const LOCK_NAMES = Object.keys(LOCKS) as LockName[];
export type LockFiles = Partial<Record<LockName, string>>;

const MAX_LOCK_BYTES = 32 * 1024 * 1024;
const SHOWN = 5;

interface Locked extends Pick<StalePackage, 'name' | 'in' | 'wanted'> {
  // Not installed on every system: that it is missing says nothing.
  optional: boolean;
}

const NAME = /^(?:@[a-z0-9~_-][\w.~-]*\/)?[a-z0-9~_-][\w.~-]*$/i;
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/;
const DEPENDENCIES = ['dependencies', 'devDependencies', 'optionalDependencies'] as const;
const isPlace = (dir: string): boolean => dir === '' || (!/\p{Cc}/u.test(dir) && !dir.startsWith('/') && !dir.includes('\\') && !dir.split('/').some((part) => part === '' || part === '.' || part === '..'));

// What each package of the project asks for, with the version that `versionOf` finds for it in the lock.
function asked(places: Iterable<[dir: string, asks: unknown]>, versionOf: (dir: string, name: string, asks: Record<string, unknown>, entry: unknown) => unknown): Locked[] {
  const locked: Locked[] = [];
  for (const [dir, asks] of places) {
    if (!isRecord(asks) || !isPlace(dir)) continue;
    for (const kind of DEPENDENCIES) {
      const of = asks[kind];
      if (!isRecord(of)) continue;
      for (const [name, entry] of Object.entries(of)) {
        const wanted = NAME.test(name) ? versionOf(dir, name, asks, entry) : null;
        if (typeof wanted === 'string' && VERSION.test(wanted)) locked.push({ name, in: dir, wanted, optional: kind === 'optionalDependencies' });
      }
    }
  }
  return locked;
}

// `packages` names what a package of the project has for itself by that package's name: "@app/web/react".
function ofBun(text: string): Locked[] {
  const lock: unknown = Bun.JSONC.parse(text);
  if (!isRecord(lock) || !isRecord(lock.workspaces) || !isRecord(lock.packages)) return [];
  const { packages } = lock;
  return asked(Object.entries(lock.workspaces), (_dir, name, asks) => {
    const found = packages[`${String(asks.name)}/${name}`] ?? packages[name];
    const id: unknown = Array.isArray(found) ? found[0] : null;
    return typeof id === 'string' ? id.slice(id.lastIndexOf('@') + 1) : null;
  });
}

// `packages` is by the place in the project; one that is installed for everybody is found further up.
function ofNpm(text: string): Locked[] {
  const lock: unknown = JSON.parse(text);
  if (!isRecord(lock) || !isRecord(lock.packages)) return [];
  const { packages } = lock;
  return asked(Object.entries(packages).filter(([place]) => !place.split('/').includes('node_modules')), (dir, name) => {
    const found = upwards(dir).map((at) => packages[at === '' ? `node_modules/${name}` : `${at}/node_modules/${name}`]).find(isRecord);
    return found === undefined || found.link === true ? null : found.version;
  });
}

// `importers` are the packages of the project; a project of one package may have its dependencies at the top.
function ofPnpm(text: string): Locked[] {
  const lock: unknown = Bun.YAML.parse(text);
  if (!isRecord(lock)) return [];
  const places = isRecord(lock.importers) ? Object.entries(lock.importers) : ([['.', lock]] as [string, unknown][]);
  return asked(places.map(([dir, asks]) => [dir === '.' ? '' : dir, asks]), (_dir, _name, _asks, entry) => {
    const version = isRecord(entry) ? entry.version : entry;
    if (typeof version !== 'string' || version.startsWith('link:') || version.startsWith('file:')) return null;
    // "19.0.0(peer@1.0.0)", and "is-odd@3.0.1" for one that is installed under another name.
    const own = version.split('(')[0] ?? '';
    return own.slice(own.lastIndexOf('@') + 1);
  });
}

// The directory itself and each above it, up to the project.
function upwards(dir: string): string[] {
  const all = [dir];
  for (let at = dir; at !== ''; ) {
    at = dirname(at) === '.' ? '' : dirname(at);
    all.push(at);
  }
  return all;
}

function installedVersion(root: string, { in: dir, name }: Locked): string | null {
  for (const at of upwards(dir)) {
    try {
      const found: unknown = JSON.parse(readFileSync(join(root, at, 'node_modules', name, 'package.json'), 'utf8'));
      return isRecord(found) && typeof found.version === 'string' && VERSION.test(found.version) ? found.version : 'of an unknown version';
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' && (error as NodeJS.ErrnoException).code !== 'ENOTDIR') return null;
    }
  }
  return null;
}

// The lock files in a directory of the project.
export function locksIn(root: string): LockFiles {
  const locks: LockFiles = {};
  for (const name of LOCK_NAMES) {
    try {
      const path = join(root, name);
      if (statSync(path).size <= MAX_LOCK_BYTES) locks[name] = readFileSync(path, 'utf8');
    } catch {
      // None of this kind.
    }
  }
  return locks;
}

// What is installed in `root` and is not as `locks` say; null where it is, or where nothing can be told. With more than
// one lock file the project goes by the one that fits best: the others are left over.
export function staleIn(locks: LockFiles, root: string): StalePackages | null {
  let best: StalePackages | null = null;
  for (const lock of LOCK_NAMES) {
    const text = locks[lock];
    if (text === undefined) continue;
    let locked: Locked[];
    try {
      locked = LOCKS[lock].read(text);
    } catch {
      continue;
    }
    const stale = locked.flatMap((of): StalePackage[] => {
      const installed = installedVersion(root, of);
      return installed === of.wanted || (installed === null && of.optional) ? [] : [{ name: of.name, in: of.in, wanted: of.wanted, installed }];
    });
    if (locked.length === 0) continue;
    if (stale.length === 0) return null;
    if (best === null || stale.length < best.count) best = { lock, install: LOCKS[lock].install, count: stale.length, packages: stale.slice(0, SHOWN) };
  }
  return best;
}
