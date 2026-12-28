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

export function filesHere(root: string): FoundIn {
  return {
    names: async (dir) => namesIn(join(root, dir)),
    text: async (path) => {
      const seen = inspectFile(root, path);
      return seen.status === 'ok' && seen.content.length <= MAX_TEXT_BYTES ? seen.content : null;
    },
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
    prefix,
    tools: toolsOf(root),
  };
}
