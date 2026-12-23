// A git repository for a project that has none, or the first commit of one that has no commit: what a branch for each
// order needs. The owner is asked at `vigivela init`. Everything that is there goes into the first commit, except what
// can be fetched again and what holds keys; where something else looks like a key, nothing is made.
import { lstatSync, readFileSync, statSync } from 'node:fs';
import { appendFile, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join, parse } from 'node:path';
import type { RepositoryMade, RepositoryState } from '../core/contracts.ts';
import { ignoreSecrets, SECRETS_DIR } from '../project/secrets.ts';
import { git, gitOrThrow, lookAtRepository } from './repository.ts';
import { samePath } from './wall.ts';
import { envValues, foundWords, searchPatch, type KnownValue } from './secret-search.ts';

// Why nothing was made, as a sentence for the owner.
export class NotMade extends Error {}

const MAIN_LINE = 'main';
// No hosting service takes a larger file.
const MAX_FILE_BYTES = 100 * 1024 * 1024;
const MAX_NAMED = 10;

// Directories that a package manager or a build makes again, and what a computer leaves behind.
const MADE_AGAIN = ['node_modules', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.turbo', '.DS_Store'];
const isEnv = (path: string): boolean => /^\.env(?:\..+)?$/.test(basename(path));
const isExample = (path: string): boolean => /example|sample|template|\.dist$/i.test(basename(path));

// The lines that leave out what is among `paths`, and the paths that stay. Pure.
export function leaveOut(paths: readonly string[]): { lines: string[]; stay: string[]; keys: string[] } {
  const lines = new Set<string>();
  const examples = new Set<string>();
  const keys: string[] = [];
  const stay = paths.filter((path) => {
    // The place of the project's keys: its line in .gitignore is written with it (ignoreSecrets).
    if (path.startsWith(`${SECRETS_DIR}/`)) {
      keys.push(path);
      return false;
    }
    const again = path.split('/').find((part) => MADE_AGAIN.includes(part));
    if (again !== undefined) lines.add(again === '.DS_Store' ? again : `${again}/`);
    else if (isEnv(path) && isExample(path)) examples.add(`!${basename(path)}`);
    else if (isEnv(path)) keys.push(path);
    return again === undefined && (!isEnv(path) || isExample(path));
  });
  if (keys.some(isEnv)) for (const line of ['.env', '.env.*', ...[...examples].sort()]) lines.add(line);
  return { lines: [...lines], stay, keys };
}

// What there is of a repository at the root of a project, for the owner to be asked about it.
export async function repositoryAt(root: string, asked: string | null = null): Promise<RepositoryState> {
  try {
    const look = await lookAtRepository(root, asked);
    if (look.ok) return { status: 'ok', mainLine: look.mainLine };
    const found = await git(root, ['rev-parse', '--show-toplevel']);
    const none = found.code !== 0 && /not a git repository/.test(found.stderr);
    if (!none && (found.code !== 0 || (await git(root, ['rev-parse', '--show-prefix'])).stdout.trim() !== '' || (await gitOrThrow(root, ['for-each-ref', '--count=1'])) !== '')) return { status: 'unusable', reason: look.reason };
    if (none && (samePath(root, process.env.HOME || homedir()) || root === parse(root).root)) return { status: 'unusable', reason: `${root} is not in a git repository, and one that holds all of it is not made.` };
    if ((await git(root, ['config', 'user.name'])).code !== 0 || (await git(root, ['config', 'user.email'])).code !== 0) {
      return { status: 'unusable', reason: 'There is no git repository with a commit yet, and git does not know who you are, whose name a commit carries. Set user.name and user.email with git config --global.' };
    }
    return { status: none ? 'none' : 'empty' };
  } catch (error) {
    return { status: 'unusable', reason: (error as Error).message };
  }
}

const parts = (text: string): string[] => text.split('\0').filter((part) => part !== '');
const named = (list: readonly string[]): string => `${list.slice(0, MAX_NAMED).join(', ')}${list.length > MAX_NAMED ? ` and ${list.length - MAX_NAMED} more` : ''}`;

function sizeOf(path: string): number {
  try {
    const stat = lstatSync(path);
    return stat.isFile() ? stat.size : 0;
  } catch {
    return 0;
  }
}

function valuesIn(root: string, paths: readonly string[]): KnownValue[] {
  return paths.flatMap((path) => {
    try {
      return statSync(join(root, path)).size > 256 * 1024 ? [] : envValues(readFileSync(join(root, path), 'utf8'), path);
    } catch {
      return [];
    }
  });
}

// Make it. Null where there is a repository with a commit already.
export async function makeRepository(root: string): Promise<RepositoryMade | null> {
  const state = await repositoryAt(root);
  if (state.status === 'unusable') throw new NotMade(state.reason);
  if (state.status === 'ok') return null;
  // A link would have the lines written into a file of something else.
  if (lstatSync(join(root, '.gitignore'), { throwIfNoEntry: false })?.isFile() === false) throw new NotMade('.gitignore is not a plain file, and what is to be left out is written there. Put a file of the project\'s own in its place, and run vigivela init again.');
  const made = state.status === 'none';
  if (made) await gitOrThrow(root, ['init', '--quiet', `--initial-branch=${MAIN_LINE}`]);
  const place = (await gitOrThrow(root, ['rev-parse', '--absolute-git-dir'])).trim();
  // Everything is looked at in an index of its own: until it is known that nothing speaks against it, what the owner has stays as it is.
  const index = join(place, 'vigivela-first-commit');
  const apart = { env: { GIT_INDEX_FILE: index } };
  const ran = async (args: string[], options: { env?: Record<string, string>; input?: string } = {}): Promise<string> => {
    const result = await git(root, args, options);
    if (result.code !== 0) throw new NotMade(`git ${args.find((a) => !a.startsWith('-')) ?? ''} failed: ${result.stderr.trim().split('\n')[0] ?? ''}`);
    return result.stdout;
  };
  const adding = ['--literal-pathspecs', 'add', '--pathspec-from-file=-', '--pathspec-file-nul'];
  try {
    const visible = parts(await ran(['ls-files', '--others', '--exclude-standard', '-z'], apart));
    const { lines, stay, keys } = leaveOut(visible);
    const inner = stay.filter((path) => path.endsWith('/'));
    if (inner.length > 0) throw new NotMade(`${named(inner)}: a git repository of its own lies there, and one inside another is not supported yet.`);
    const large = stay.filter((path) => sizeOf(join(root, path)) > MAX_FILE_BYTES);
    if (large.length > 0) throw new NotMade(`${named(large)}: larger than 100 MB, which no hosting service takes. Name them in .gitignore first.`);
    const hidden = parts(await ran(['ls-files', '--others', '--ignored', '--exclude-standard', '-z', '--', ':(glob)**/.env*', ':(exclude,glob)**/node_modules/**'], apart));
    if (stay.length > 0) {
      await ran(adding, { ...apart, input: stay.join('\0') });
      const patch = await ran(['diff', '--cached', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames'], apart).catch((error: Error) => {
        throw new NotMade(`What is here could not be looked through for keys: ${error.message}`);
      });
      const found = searchPatch(patch, valuesIn(root, [...keys, ...hidden.filter((path) => !isExample(path))]));
      if (found.length > 0) throw new NotMade(`There are keys among the files: ${foundWords(found)}. Take them out, or name the files in .gitignore, and run vigivela init again.`);
    }
    if (lines.length > 0) await appendFile(join(root, '.gitignore'), `${endsOpen(join(root, '.gitignore')) ? '\n' : ''}# Not in the repository: what can be fetched again, and what holds keys.\n${lines.join('\n')}\n`);
    ignoreSecrets(root);
    const files = [...new Set([...stay, '.gitignore'])];
    await ran(adding, { input: files.join('\0') });
    await ran(['commit', '--quiet', '--no-verify', '-m', 'first commit']);
    const mainLine = (await gitOrThrow(root, ['symbolic-ref', '--short', 'HEAD'])).trim();
    return { made: made ? 'repository' : 'first_commit', mainLine, files: files.length, leftOut: lines.filter((line) => !line.startsWith('!')) };
  } catch (error) {
    // Made by this call and without a commit: nothing of the owner's is in it.
    if (made) await rm(join(root, '.git'), { recursive: true, force: true });
    throw error instanceof NotMade ? error : new NotMade((error as Error).message);
  } finally {
    await rm(index, { force: true });
  }
}

function endsOpen(file: string): boolean {
  try {
    const text = readFileSync(file, 'utf8');
    return text !== '' && !text.endsWith('\n');
  } catch {
    return false;
  }
}
