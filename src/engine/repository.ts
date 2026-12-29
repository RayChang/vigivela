// The git repository a project lies in, and what Vigivela does in it: a
// worktree and a branch of its own for each order, commits of what the order
// delivered, and bringing a branch into the main line when the owner takes it
// in. Nothing here talks to a remote: remote.ts does.
//
// The service runs outside the wall, and an agent may have changed the files
// of the tree. So no hook runs, no file-system monitor is asked, nothing is
// signed, and only named files are added. The owner's directory is written in
// one place only: takeIn(), which leaves the decision to git (a fast-forward
// that would touch what they have not committed is refused by it).
import { execFile } from 'node:child_process';
import { constants, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, readdir, rename, rm, symlink } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { Found } from './secret-search.ts';
import { samePath } from './wall.ts';

const TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

// Set for every call, over what the owner's own configuration says.
const SETTINGS = [
  'core.hooksPath=/dev/null',
  'core.fsmonitor=false',
  'core.quotePath=false',
  'commit.gpgSign=false',
  'gc.auto=0',
  'maintenance.auto=false',
  // With it git would stash what the owner has not committed and lay it back over the merge.
  'merge.autoStash=false',
  'merge.verifySignatures=false',
  'rerere.enabled=false',
  'advice.detachedHead=false',
].flatMap((setting) => ['-c', setting]);

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

// The owner's environment without what points git at another repository.
function gitEnvironment(): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
  return { ...env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_EDITOR: 'true', GIT_PAGER: 'cat', GIT_OPTIONAL_LOCKS: '0' };
}

export interface GitCall {
  input?: string | null;
  // Set over the service's own environment.
  env?: Record<string, string>;
  timeoutMs?: number;
  // Stops git, which is then as if it had run out of time.
  signal?: AbortSignal;
}

// Run git in `cwd`. It resolves for every exit of git itself; it rejects only when git could not be run or was stopped.
export function git(cwd: string, args: readonly string[], { input = null, env = {}, timeoutMs = TIMEOUT_MS, signal }: GitCall = {}): Promise<GitResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      [...SETTINGS, ...args],
      { cwd, env: { ...gitEnvironment(), ...env }, timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'utf8', ...(signal ? { signal } : {}) },
      (error, stdout, stderr) => {
        const code = error === null ? 0 : (error as { code?: unknown }).code;
        if (typeof code === 'number') resolve({ code, stdout, stderr });
        else reject(new Error(code === 'ENOENT' && existsSync(cwd) ? 'git is not installed, or not on the PATH of the service.' : `git ${args[0] ?? ''} did not end: ${error?.message ?? 'unknown'}`));
      },
    );
    child.stdin?.on('error', () => {}); // git may end before it has read its input
    child.stdin?.end(input ?? '');
  });
}

// Run git and return what it printed; a failure is an error that says what git said.
export async function gitOrThrow(cwd: string, args: readonly string[], input: string | null = null): Promise<string> {
  const result = await git(cwd, args, { input });
  if (result.code !== 0) throw new Error(`git ${args.find((a) => !a.startsWith('-')) ?? ''} failed: ${sentence(result) || `exit ${result.code}`}`);
  return result.stdout;
}

const parts = (text: string): string[] => text.split('\0').filter((part) => part !== '');

export const branchRef = (branch: string): string => `refs/heads/${branch}`;

export async function commitOf(cwd: string, ref: string): Promise<string | null> {
  const { code, stdout } = await git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]);
  return code === 0 ? stdout.trim() : null;
}

// The content of a commit, all files together: the same for two commits that hold the same.
export const contentOf = async (cwd: string, commit: string): Promise<string> => (await gitOrThrow(cwd, ['rev-parse', '--verify', '--quiet', `${commit}^{tree}`])).trim();

export async function isAncestor(cwd: string, older: string, newer: string): Promise<boolean> {
  return (await git(cwd, ['merge-base', '--is-ancestor', older, newer])).code === 0;
}

// --- What repository a project lies in ------------------------------------------

export interface Repository {
  // The top directory of the owner's checkout.
  top: string;
  // Where the project lies in it: '' for the top itself, else a relative path without a slash at its end.
  prefix: string;
  // The directory git keeps the repository in, shared by its worktrees.
  gitDir: string;
}

export type RepositoryLook = { ok: true; repository: Repository; mainLine: string } | { ok: false; reason: string };

// Whether orders of the project at `root` can have a directory and a branch of
// their own, and which branch is its main line: the one asked for, else what
// the remote calls its main branch, else `main` or `master`. Every reason why
// not is a sentence for the owner.
export async function lookAtRepository(root: string, asked: string | null = null): Promise<RepositoryLook> {
  const no = (reason: string): RepositoryLook => ({ ok: false, reason });
  const version = /(\d+)\.(\d+)/.exec((await git(root, ['--version'])).stdout);
  // `rev-parse --path-format` and what a worktree needs are there since 2.31.
  if (!version || Number(version[1]) * 1000 + Number(version[2]) < 2031) return no(`git ${version?.[0] ?? 'of an unknown version'} is too old: 2.31 or later is needed.`);
  const found = await git(root, ['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--show-prefix', '--path-format=absolute', '--git-common-dir']);
  if (found.code !== 0) return no(/dubious ownership/.test(found.stderr) ? 'git refuses the repository because another user owns it.' : `${root} is not in a git repository.`);
  const [inside, top = '', prefix = '', gitDir = ''] = found.stdout.split('\n');
  if (inside !== 'true') return no(`${root} is not in the files of a git repository.`);
  const repository: Repository = { top, prefix: prefix.replace(/\/$/, ''), gitDir };

  const mainLine = await mainLineOf(root, asked);
  if (mainLine === null) return no(asked === null ? 'The main line was not found: there is no branch main or master. Name it with --main-line <branch>.' : `There is no branch ${asked} on this machine with a commit.`);

  if ((await commitOf(root, branchRef('vigivela'))) !== null) return no('The repository has a branch named vigivela, so git cannot make branches named vigivela/<order>. Rename it first.');
  if ((await git(root, ['config', 'user.name'])).code !== 0 || (await git(root, ['config', 'user.email'])).code !== 0) return no('git does not know who you are, and the commits of an order carry your name. Set user.name and user.email with git config.');
  if ((await git(root, ['config', '--type=bool', 'core.sparseCheckout'])).stdout.trim() === 'true') return no('The repository is checked out in part (a sparse checkout), which is not supported yet.');
  const listed = parts(await gitOrThrow(root, ['ls-tree', '-r', '-z', '--full-tree', branchRef(mainLine)]));
  if (listed.some((line) => line.startsWith('160000 '))) return no('The repository has submodules, which are not supported yet.');
  if (listed.some((line) => /(^|\/)\.gitattributes$/.test(line.slice(line.indexOf('\t') + 1))) && (await git(root, ['grep', '-q', '-E', 'filter=lfs', branchRef(mainLine), '--', '.gitattributes', '**/.gitattributes'])).code === 0) {
    return no('The repository keeps files in Git LFS, which is not supported yet.');
  }
  if (repository.prefix !== '' && !(await holds(root, mainLine, repository.prefix))) return no(`The main line ${mainLine} does not hold ${repository.prefix}, where the project lies.`);
  return { ok: true, repository, mainLine };
}

async function holds(cwd: string, branch: string, path: string): Promise<boolean> {
  const { code, stdout } = await git(cwd, ['cat-file', '-t', `${branchRef(branch)}:${path}`]);
  return code === 0 && stdout.trim() === 'tree';
}

async function mainLineOf(root: string, asked: string | null): Promise<string | null> {
  const candidates: string[] = [];
  if (asked !== null) candidates.push(asked);
  else {
    const remote = await git(root, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD']);
    if (remote.code === 0) candidates.push(remote.stdout.trim().replace(/^origin\//, ''));
    candidates.push('main', 'master');
  }
  for (const branch of candidates) if ((await commitOf(root, branchRef(branch))) !== null) return branch;
  return null;
}

// The branches of this machine that can be a main line, the one with the newest commit first; none without a repository.
// The branches of orders are left out.
export async function branchesHere(root: string): Promise<string[]> {
  const { code, stdout } = await git(root, ['for-each-ref', '--sort=-committerdate', '--format=%(refname:lstrip=2)', 'refs/heads']);
  return code === 0 ? stdout.split('\n').filter((name) => name !== '' && !name.startsWith('vigivela/')) : [];
}

// The branch the owner is on; '' on none.
async function branchOn(root: string): Promise<string> {
  const on = await git(root, ['symbolic-ref', '--quiet', '--short', 'HEAD']);
  return on.code === 0 ? on.stdout.trim() : '';
}

const commitsAhead = async (root: string, ref: string, base: string): Promise<number> => Number((await gitOrThrow(root, ['rev-list', '--count', `${base}..${ref}`])).trim());

// The branch the owner is on where it is another one than the main line, and how many commits it has that the main line
// lacks. Null on the main line, on none, and on a branch without a commit.
export async function besideMainLine(root: string, mainLine: string): Promise<{ name: string; commits: number } | null> {
  const name = await branchOn(root);
  if (name === '' || name === mainLine || (await commitOf(root, branchRef(name))) === null) return null;
  return { name, commits: await commitsAhead(root, branchRef(name), branchRef(mainLine)) };
}

// --- What the owner has that an order does not ------------------------------------

export interface NotInOrder {
  // Files of the project changed or new and not committed, relative to the project, at most `limit` of them.
  files: string[];
  fileCount: number;
  // The branch the owner is on where it is not the main line; null on the main line. '' when they are on no branch.
  otherBranch: string | null;
  // How many commits of the main line on this machine the order's start lacks.
  commits: number;
}

// What of the owner's work an order that starts from the commit `base` does not see. Vigivela's own
// files are not named: they are read in the project itself.
export async function notInOrder(root: string, mainLine: string, base: string, limit = 20): Promise<NotInOrder> {
  const listed = parts(await gitOrThrow(root, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=normal', '--', '.', ':(exclude).vigivela']));
  const prefix = (await gitOrThrow(root, ['rev-parse', '--show-prefix'])).trim();
  const files = listed.map((line) => line.slice(3)).map((path) => (path.startsWith(prefix) ? path.slice(prefix.length) : path));
  const branch = await branchOn(root);
  const commits = await commitsAhead(root, branchRef(mainLine), base);
  return { files: files.slice(0, limit), fileCount: files.length, otherBranch: branch === mainLine ? null : branch, commits };
}

// --- The directory of an order ----------------------------------------------------

export interface OrderTree {
  // The worktree: the whole repository, as every worktree is.
  tree: string;
  // Its branch.
  branch: string;
}

// Where the project lies in the worktree of an order.
export const projectIn = (tree: string, prefix: string): string => (prefix === '' ? tree : join(tree, prefix));

// Make the worktree of an order from `base`, on a new branch. What an earlier try
// left (the service stopped in between) is removed first; a branch of the
// name that has commits of its own is never thrown away.
export async function addOrderTree(root: string, at: OrderTree, base: string): Promise<void> {
  await removeOrderTree(root, at.tree);
  const left = await commitOf(root, branchRef(at.branch));
  if (left !== null && left !== base) throw new Error(`the branch ${at.branch} exists already with other commits`);
  await mkdir(dirname(at.tree), { recursive: true, mode: 0o700 });
  await gitOrThrow(root, ['worktree', 'add', '--quiet', ...(left === null ? ['--no-track', '-b', at.branch, at.tree, base] : [at.tree, at.branch])]);
}

// A worktree on no branch, for what is looked at and thrown away.
export async function addTreeAside(root: string, tree: string, commit: string): Promise<void> {
  await mkdir(dirname(tree), { recursive: true, mode: 0o700 });
  await gitOrThrow(root, ['worktree', 'add', '--quiet', '--detach', tree, commit]);
}

export async function mainLineCommit(root: string, mainLine: string): Promise<string> {
  const commit = await commitOf(root, branchRef(mainLine));
  if (commit === null) throw new Error(`the main line ${mainLine} does not exist any more`);
  return commit;
}

// Remove the worktree of an order; its branch stays. Whether it is gone.
export async function removeOrderTree(root: string, tree: string): Promise<boolean> {
  const known = (await worktrees(root)).some((w) => samePlace(w.path, tree));
  if (known) await git(root, ['worktree', 'remove', '--force', '--force', tree]);
  await rm(tree, { recursive: true, force: true }).catch(() => {});
  // Files git could not remove left it registered: now that they are gone it can forget this one, and no other.
  if (known && (await worktrees(root)).some((w) => samePlace(w.path, tree))) await git(root, ['worktree', 'remove', '--force', '--force', tree]);
  return !existsSync(tree);
}

const samePlace = (a: string, b: string): boolean => {
  const real = (path: string): string => {
    try {
      return realpathSync(path);
    } catch {
      // A directory that is gone: by where its parent really lies.
      try {
        return join(realpathSync(dirname(path)), basename(path));
      } catch {
        return path;
      }
    }
  };
  return a === b || real(a) === real(b);
};

// Delete the branch of an order that holds nothing of its own: it is where the order
// started, one of `lines` (refs of the main line) holds all of it, or it is at `merged`, a commit whose changes the main
// line was seen to hold under another ID. Whether it was deleted.
export async function dropEmptyBranch(root: string, branch: string, base: string, lines: readonly string[], merged: string | null = null): Promise<boolean> {
  const at = await commitOf(root, branchRef(branch));
  if (at === null) return true;
  let held = at === base || at === merged;
  for (const line of lines) {
    const main = held ? null : await commitOf(root, line);
    held ||= main !== null && (await isAncestor(root, at, main));
  }
  if (!held) return false;
  // With the commit that was looked at: a branch that moved meanwhile stays.
  return (await git(root, ['update-ref', '-d', branchRef(branch), at])).code === 0;
}

// Copy what git ignores from the project into the project in an order's tree:
// installed packages, `.env`. Without it neither a test nor the page starts.
// Left out: what lies in `hidden`, any directory that is a repository or a
// worktree of its own, what is not a file, a link or a directory, and what the
// tree holds already. Returns how many files were copied. `halt` is asked at
// each directory: it throws where the copy is no longer wanted.
export async function copyIgnored(root: string, into: string, hidden: readonly string[], halt: () => void = () => {}, listed?: readonly string[]): Promise<number> {
  const entries = listed ?? (await ignoredIn(root));
  let copied = 0;
  halt();
  const walk = async (from: string, to: string): Promise<void> => {
    if (hidden.some((dir) => samePath(dir, from))) return;
    let stat;
    try {
      stat = await lstat(from);
    } catch {
      return; // gone since it was listed
    }
    try {
      if (stat.isDirectory()) {
        const names = await readdir(from);
        if (names.includes('.git')) return;
        halt();
        await mkdir(to, { recursive: true });
        for (const name of names) await walk(join(from, name), join(to, name));
      } else if (existsAsEntry(to)) {
        return;
      } else if (stat.isSymbolicLink()) {
        await mkdir(dirname(to), { recursive: true });
        await symlink(readlinkSync(from), to);
        copied += 1;
      } else if (stat.isFile()) {
        await mkdir(dirname(to), { recursive: true });
        // A clone where the file system can: no second copy of the bytes until one of them changes.
        await copyFile(from, to, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
        await chmod(to, stat.mode & 0o777);
        copied += 1;
      }
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'EACCES' && code !== 'EPERM' && code !== 'ENOENT') throw error;
    }
  };
  for (const path of entries) await walk(join(root, path), join(into, path));
  return copied;
}

// What git ignores in a project, by path: a directory that is ignored as a whole is one entry.
async function ignoredIn(root: string): Promise<string[]> {
  const listed = parts(await gitOrThrow(root, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z', '--', '.']));
  return listed.map((entry) => entry.replace(/\/$/, '')).filter((path) => path !== '' && !isAbsolute(path) && !path.split('/').includes('..'));
}

// Put the packages that are installed in the project now in the place of those an order's tree was made with. The copy
// is made in `beside` first, so that a tree keeps what it has where one cannot be made.
export async function renewPackages(root: string, into: string, beside: string, hidden: readonly string[], halt: () => void = () => {}): Promise<void> {
  const packagesIn = async (dir: string): Promise<string[]> => (await ignoredIn(dir)).filter((path) => basename(path) === 'node_modules');
  await rm(beside, { recursive: true, force: true });
  try {
    const now = await packagesIn(root);
    await copyIgnored(root, beside, hidden, halt, now);
    for (const path of await packagesIn(into)) await rm(join(into, path), { recursive: true, force: true });
    for (const path of now) {
      // Not where the order has no such directory, nor through a link that stands there.
      const parent = join(into, dirname(path));
      if (!existsAsEntry(join(beside, path)) || !existsSync(parent) || realpathSync(parent) !== join(realpathSync(into), dirname(path))) continue;
      await rename(join(beside, path), join(into, path));
    }
  } finally {
    await rm(beside, { recursive: true, force: true });
  }
}

const existsAsEntry = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

// --- The commit of an order -------------------------------------------------------

export interface CommitResult {
  // The commit the branch is at now.
  commit: string;
  // False when there was nothing new to commit.
  made: boolean;
  // Files among them that git ignores, which are therefore not in the branch.
  ignored: string[];
  // What `inspect` found in the change; nothing was committed then.
  found: Found[];
}

export type Inspect = (patch: string) => Promise<Found[]>;

// Commit `paths` (relative to the project, written or removed by the order) on
// the order's branch, and nothing else that may lie in the tree. A second call
// with nothing new makes no commit. `inspect` is shown the change first (as a patch), and may stop it.
export async function commitPaths(project: string, paths: readonly string[], message: string, inspect: Inspect | null = null): Promise<CommitResult> {
  const wanted = [...new Set(paths)].sort();
  const ignored = wanted.length === 0 ? [] : parts((await git(project, ['check-ignore', '-z', '--stdin'], { input: wanted.map((p) => `${p}\0`).join('') })).stdout);
  const tracked = new Set(wanted.length === 0 ? [] : parts(await gitOrThrow(project, ['--literal-pathspecs', 'ls-files', '-z', '--', ...wanted])));
  // A path that was never there and is not there now is nothing to git, which would refuse the whole call for it.
  const known = wanted.filter((path) => !ignored.includes(path) && (existsAsEntry(join(project, path)) || tracked.has(path)));
  if (known.length > 0) {
    await gitOrThrow(project, ['--literal-pathspecs', 'add', '--all', '--pathspec-from-file=-', '--pathspec-file-nul'], known.map((p) => `${p}\0`).join(''));
  }
  const staged = (await git(project, ['diff', '--cached', '--quiet'])).code !== 0;
  const found = staged && inspect !== null ? await inspect(await gitOrThrow(project, ['diff', '--cached', '--unified=0', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--relative'])) : [];
  if (found.length > 0) await gitOrThrow(project, ['reset', '--quiet']);
  else if (staged) await gitOrThrow(project, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '--cleanup=whitespace', '--file=-'], message);
  return { commit: (await gitOrThrow(project, ['rev-parse', 'HEAD'])).trim(), made: staged && found.length === 0, ignored: ignored.filter((path) => existsAsEntry(join(project, path))), found };
}

// Take back the commits of an order's branch that nobody else has, down to `to`, and have `commit` make one of them and
// of what is new: nothing that was put right later is sent along. Where one of them is a merge, it holds work of others
// too, and nothing is taken back. One commit that would only be made again stays the one it was.
export async function rolledUp(tree: string, to: string, commit: () => Promise<CommitResult>): Promise<CommitResult> {
  const head = await commitOf(tree, 'HEAD');
  if (head === null || head === to || !(await isAncestor(tree, to, head))) return commit();
  if ((await gitOrThrow(tree, ['rev-list', '--merges', '--max-count=1', `${to}..${head}`])).trim() !== '') return commit();
  await gitOrThrow(tree, ['reset', '--soft', to]);
  const made = await commit();
  const [was, is, before] = await Promise.all([contentOf(tree, head), contentOf(tree, made.commit), commitOf(tree, `${head}^`)]);
  if (made.found.length > 0 || was !== is || before !== to) return made;
  await gitOrThrow(tree, ['reset', '--soft', head]);
  return { ...made, commit: head, made: false };
}

// What the commits of an order after `base` come to on top of `onto`, as one commit. `clash`: files that both changed at
// the same place, relative to the project. The commit has them as `onto` does, and the rest of the order's change.
export interface PutOnto {
  commit: string;
  clash: string[];
}

// Worked out in a directory of its own, `scratch`, so that the order's stays as it is until the result is on record.
export async function putOnto(root: string, scratch: string, { base, commit, onto, prefix }: { base: string; commit: string; onto: string; prefix: string }): Promise<PutOnto> {
  await removeOrderTree(root, scratch);
  await mkdir(dirname(scratch), { recursive: true, mode: 0o700 });
  const read = async (cwd: string, ...args: string[]): Promise<string> => (await gitOrThrow(cwd, args)).trim();
  const message = `${(await gitOrThrow(root, ['log', '-1', '--format=%B', commit])).trimEnd()}\n`;
  const asOne = async (tree: string, parent: string): Promise<string> => (await gitOrThrow(root, ['commit-tree', '-p', parent, '-F', '-', tree], message)).trim();
  const own = await asOne(await read(root, 'rev-parse', `${commit}^{tree}`), base);
  await gitOrThrow(root, ['worktree', 'add', '--quiet', '--detach', scratch, onto]);
  try {
    // A file that one of them moved and the other changed is a clash: git would follow it to its new name, and what the
    // other one changed would be gone with the old name wherever the two do not fit together. The strategy is named
    // because the usual one of older versions of git (2.34) does not hear the option.
    const pick = await git(scratch, ['cherry-pick', '--no-commit', '--strategy=recursive', '--strategy-option=no-renames', own]);
    const unmerged = pick.code === 0 ? [] : [...new Set(parts((await git(scratch, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout))];
    if (pick.code !== 0 && unmerged.length === 0) throw new Error(`it could not be put on top of what was done meanwhile: ${sentence(pick)}`);
    const clash: string[] = [];
    for (const path of unmerged) clash.push(await nameBefore(root, path, [onto, own]));
    clash.sort();
    if (clash.length > 0) await gitOrThrow(scratch, ['--literal-pathspecs', 'reset', '--quiet', onto, '--', ...unmerged, ...clash]);
    const tree = await read(scratch, 'write-tree');
    const inProject = (path: string): string => (prefix !== '' && path.startsWith(`${prefix}/`) ? path.slice(prefix.length + 1) : path);
    return { commit: tree === (await read(root, 'rev-parse', `${onto}^{tree}`)) ? onto : await asOne(tree, onto), clash: clash.map(inProject) };
  } finally {
    await removeOrderTree(root, scratch);
  }
}

// Where one side has a file and the other a directory of the same name, git sets the file aside under a name of its own
// (`name~HEAD`). The name it has in one of the commits; the path itself where it is no such name.
async function nameBefore(root: string, path: string, commits: readonly string[]): Promise<string> {
  const there = async (name: string): Promise<boolean> => {
    for (const commit of commits) if ((await git(root, ['cat-file', '-e', `${commit}:${name}`])).code === 0) return true;
    return false;
  };
  if (await there(path)) return path;
  for (let at = path.lastIndexOf('~'); at > 0; at = path.lastIndexOf('~', at - 1)) if (await there(path.slice(0, at))) return path.slice(0, at);
  return path;
}

// Set an order's worktree and its branch to a commit. What lies there in no commit and is in the way goes: it is what the
// checks left, since the order's own work is in the commit.
export const setTree = async (tree: string, commit: string): Promise<void> => void (await gitOrThrow(tree, ['reset', '--quiet', '--hard', commit]));

// What the commits after `base` changed in some files of the project, as a patch; empty where git does not know the commits any more.
export async function changeIn(root: string, base: string, commit: string, files: readonly string[]): Promise<string> {
  return (await git(root, ['--literal-pathspecs', 'diff', '--no-color', '--no-ext-diff', '--no-textconv', '--no-renames', '--relative', base, commit, '--', ...files])).stdout;
}

export interface ChangedFiles {
  files: { path: string; executable: boolean }[];
  removed: string[];
  // Links and other repositories: no plain files.
  other: string[];
}

// Which files of the project the commits after `base` changed or removed. `root` is the project.
export async function filesChanged(root: string, base: string, commit: string): Promise<ChangedFiles> {
  const out = parts(await gitOrThrow(root, ['diff', '--raw', '-z', '--no-renames', '--no-ext-diff', '--ignore-submodules=none', '--relative', base, commit]));
  const changed: ChangedFiles = { files: [], removed: [], other: [] };
  const plain = (mode: string | undefined): boolean => mode === '100644' || mode === '100755';
  for (let i = 0; i + 1 < out.length; i += 2) {
    const [before, after, , , status] = (out[i] as string).slice(1).split(' ');
    const path = out[i + 1] as string;
    if (status === 'D' && plain(before)) changed.removed.push(path);
    else if (status !== 'D' && plain(after)) changed.files.push({ path, executable: after === '100755' });
    else changed.other.push(path);
  }
  return changed;
}

// A file of the project as a commit has it, and as git would write it into a directory.
export function fileIn(root: string, prefix: string, commit: string, path: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...SETTINGS, 'cat-file', '--filters', `${commit}:${prefix === '' ? path : `${prefix}/${path}`}`],
      { cwd: root, env: gitEnvironment(), timeout: TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES, encoding: 'buffer' },
      (error, stdout, stderr) => (error === null ? resolve(new Uint8Array(stdout)) : reject(new Error(`git could not read ${path}: ${stderr.toString('utf8').trim() || error.message}`))),
    ).stdin?.end();
  });
}

// The last commit of a branch that an order made; what else lay in its directory when it closed (commitLeft) is not its
// work. Null where the branch is gone.
export async function ownCommit(root: string, branch: string): Promise<string | null> {
  const last = await commitOf(root, branchRef(branch));
  if (last === null) return null;
  const subject = (await gitOrThrow(root, ['log', '-1', '--format=%s', last])).trim();
  return subject === LEFT_BEHIND ? commitOf(root, `${last}^`) : last;
}

// What was changed in an order's tree and is in no commit: the owner may have
// tried something there. Relative to the top of the repository; what git ignores is not named.
export async function leftInTree(tree: string): Promise<string[]> {
  return parts(await gitOrThrow(tree, ['status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all'])).map((line) => line.slice(3));
}

const LEFT_BEHIND = 'Left in the directory of the order when it closed';

// Commit all of that on the order's branch, before the tree is removed.
export async function commitLeft(tree: string, orderId: string): Promise<void> {
  if ((await leftInTree(tree)).length === 0) return;
  await gitOrThrow(tree, ['add', '--all']);
  await gitOrThrow(tree, ['commit', '--quiet', '--no-verify', '--no-gpg-sign', '--cleanup=whitespace', '--file=-'], `${LEFT_BEHIND}\n\nVigivela-Order: ${orderId}\n`);
}

// --- Into the main line -----------------------------------------------------------

export type TakeResult =
  // The main line holds the order now (`already`: it did before this call).
  // `left` names what was changed in the order's tree and is in no commit, and so not in the main line.
  | { kind: 'taken'; commit: string; already: boolean; merged: boolean; left: string[] }
  // The order and the main line changed the same place. Nothing was changed.
  | { kind: 'conflict'; files: string[] }
  // git refused to move the main line. Nothing was changed.
  | { kind: 'refused'; detail: string };

export type JoinResult = { kind: 'joined'; commit: string } | { kind: 'conflict'; files: string[] } | { kind: 'refused'; detail: string };

// Merge a commit into an order's branch, in the order's own directory. A conflict is undone.
export async function joinInto(at: OrderTree, commit: string, called: string): Promise<JoinResult> {
  const merge = await git(at.tree, ['merge', '--no-edit', '--ff', '--no-gpg-sign', '--no-verify', '-m', `Merge ${called} into ${at.branch}`, commit]);
  if (merge.code === 0) return { kind: 'joined', commit: (await gitOrThrow(at.tree, ['rev-parse', 'HEAD'])).trim() };
  const files = parts((await git(at.tree, ['diff', '--name-only', '--diff-filter=U', '-z'])).stdout);
  await git(at.tree, ['merge', '--abort']);
  return files.length > 0 ? { kind: 'conflict', files } : { kind: 'refused', detail: `${called} could not be brought into the order: ${sentence(merge)}` };
}

// The files in which two commits clash, asked of git without a directory to try it in; none where it cannot tell.
// git before 2.38 tells only of clashes inside a file.
export async function clashBetween(root: string, ours: string, theirs: string): Promise<string[]> {
  const full = await git(root, ['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]);
  if (full.code === 0) return [];
  if (full.code === 1) return [...new Set(parts(full.stdout).slice(1))];
  const base = await git(root, ['merge-base', ours, theirs]);
  if (base.code !== 0) return [];
  const old = await git(root, ['merge-tree', base.stdout.trim(), ours, theirs]);
  const files = new Set<string>();
  let path = '';
  for (const line of old.code === 0 ? old.stdout.split('\n') : []) {
    path = /^ {2}(?:base|our|their|result) +\d+ [0-9a-f]+ (.+)$/.exec(line)?.[1] ?? path;
    if (/^[ +]<<<<<<< /.test(line)) files.add(path);
  }
  return [...files];
}

// Bring the order's branch into the main line on this machine. If the main line
// moved on since the order began, it is merged into the order's branch first,
// in the order's own directory; a conflict there is undone. Then the main line
// is moved forward, never otherwise than forward: in the directory that has it
// checked out, wherever that is, so that its files follow; and by its name
// alone where none has.
export async function takeIn(root: string, at: OrderTree, mainLine: string, base: string): Promise<TakeResult> {
  const main = await mainLineCommit(root, mainLine);
  let head = await commitOf(root, branchRef(at.branch));
  if (head === null) throw new Error(`the branch ${at.branch} does not exist any more`);
  // Also where an earlier try joined the two and went no further: the order itself makes no merge.
  const joined = async (tip: string): Promise<boolean> => (await gitOrThrow(root, ['rev-list', '--first-parent', '--merges', '--max-count=1', `${base}..${tip}`])).trim() !== '';
  const left = existsSync(at.tree) ? await leftInTree(at.tree) : [];
  if (await isAncestor(root, head, main)) return { kind: 'taken', commit: main, already: true, merged: await joined(head), left };

  const held = await heldByRebase(root, mainLine);
  if (held !== null) return { kind: 'refused', detail: `${mainLine} is being rebased in ${held}. Finish or abort that first.` };

  if (!(await isAncestor(root, main, head))) {
    const join = await joinInto(at, main, mainLine);
    if (join.kind !== 'joined') return join;
    head = join.commit;
  }

  const merged = await joined(head);
  const checkout = (await worktrees(root)).find((w) => w.branch === branchRef(mainLine) && existsSync(w.path));
  const moved = checkout
    ? // Without the option git writes over a file of the owner's that it ignores, and says nothing.
      await git(checkout.path, ['merge', '--ff-only', '--quiet', '--no-verify-signatures', '--no-overwrite-ignore', head])
    : // Only from the commit that was looked at: another move of the main line meanwhile is not lost.
      await git(root, ['update-ref', '-m', `vigivela: take in ${at.branch}`, branchRef(mainLine), head, main]);
  if (moved.code !== 0) return { kind: 'refused', detail: sentence(moved) };
  return { kind: 'taken', commit: head, already: false, merged, left };
}

// What git said, as one line: its first line, and the files it names under it.
export function sentence(result: GitResult): string {
  const lines = (result.stderr.trim() || result.stdout.trim()).split('\n');
  const named = lines.filter((line) => line.startsWith('\t')).map((line) => line.trim());
  const first = (lines.find((line) => /^(error|fatal):/.test(line)) ?? lines[0] ?? '').replace(/^(error|fatal): /, '').trim();
  return named.length > 0 ? `${first} ${named.join(', ')}` : first;
}

interface Worktree {
  path: string;
  // The full ref checked out there; null where none is.
  branch: string | null;
}

async function worktrees(root: string): Promise<Worktree[]> {
  const found: Worktree[] = [];
  for (const line of (await gitOrThrow(root, ['worktree', 'list', '--porcelain'])).split('\n')) {
    if (line.startsWith('worktree ')) found.push({ path: line.slice('worktree '.length), branch: null });
    const last = found.at(-1);
    if (last && line.startsWith('branch ')) last.branch = line.slice('branch '.length);
  }
  return found;
}

// A rebase of the main line leaves no worktree on it, and sets it from what it
// kept when it ends: a move in between would be lost. The directory of one under way, or null.
async function heldByRebase(root: string, mainLine: string): Promise<string | null> {
  for (const { path } of await worktrees(root)) {
    if (!existsSync(path)) continue;
    for (const state of ['rebase-merge', 'rebase-apply']) {
      const at = await git(path, ['rev-parse', '--path-format=absolute', '--git-path', `${state}/head-name`]);
      if (at.code !== 0) continue;
      try {
        if (readFileSync(at.stdout.trim(), 'utf8').trim() === branchRef(mainLine)) return path;
      } catch {
        // No rebase there.
      }
    }
  }
  return null;
}
