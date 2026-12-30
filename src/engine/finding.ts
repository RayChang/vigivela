// Where the checks of a project are looked for (project/find-checks.ts): in the commit its orders start from, as git has
// it, or in the project's own directory where they work in it.
import { readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { inspectFile } from '../project/discovery.ts';
import type { FoundIn } from '../project/find-checks.ts';
import { fileIn, git } from './repository.ts';

const MAX_TEXT_BYTES = 1024 * 1024;

const namesIn = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

// Installed for this project alone; git keeps none of it, so they are looked for where the owner has them.
const toolsOf = (root: string): ReadonlySet<string> => new Set(namesIn(join(root, '.venv/bin')));

// In a project without a repository: what is installed or made is passed over, and so is what lies deep.
const PASSED_OVER = new Set(['node_modules', 'vendor', 'dist', 'build', 'target', 'Pods']);
const DEEPEST = 6;
const MOST_FILES = 20_000;

function filesBelow(root: string): string[] {
  const found: string[] = [];
  const dirs = [''];
  for (let dir = dirs.shift(); dir !== undefined && found.length < MOST_FILES; dir = dirs.shift()) {
    let entries;
    try {
      entries = readdirSync(join(root, dir), { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const path = posix.join(dir, entry.name);
      if (entry.isFile()) found.push(path);
      else if (entry.isDirectory() && !entry.name.startsWith('.') && !PASSED_OVER.has(entry.name) && path.split('/').length < DEEPEST) dirs.push(path);
    }
  }
  return found;
}

export function filesHere(root: string): FoundIn {
  return {
    names: async (dir) => namesIn(join(root, dir)),
    text: async (path) => {
      const seen = inspectFile(root, path);
      return seen.status === 'ok' && seen.content.length <= MAX_TEXT_BYTES ? seen.content : null;
    },
    all: async () => filesBelow(root),
    prefix: '',
    tools: toolsOf(root),
  };
}

export function filesAt(root: string, prefix: string, commit: string): FoundIn {
  const listed = new Map<string, Promise<readonly string[]>>();
  const names = (dir: string): Promise<readonly string[]> => {
    const known = listed.get(dir) ?? git(root, ['ls-tree', '-z', '--name-only', dir === '' ? commit : `${commit}:${dir}`]).then(({ code, stdout }) => (code === 0 ? stdout.split('\0').filter((name) => name !== '') : []));
    listed.set(dir, known);
    return known;
  };
  return {
    names,
    text: async (path) => {
      if (!(await names(posix.dirname(path) === '.' ? '' : posix.dirname(path))).includes(posix.basename(path))) return null;
      const bytes = await fileIn(root, '', commit, path).catch(() => null);
      return bytes === null || bytes.byteLength > MAX_TEXT_BYTES ? null : new TextDecoder().decode(bytes);
    },
    all: async () => {
      const { code, stdout } = await git(root, ['ls-tree', '-r', '-z', '--name-only', prefix === '' ? commit : `${commit}:${prefix}`]);
      return code === 0 ? stdout.split('\0').filter((path) => path !== '') : [];
    },
    prefix,
    tools: toolsOf(root),
  };
}
