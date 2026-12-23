// The secrets directory of a project, and the reading rules for the machine's key file too.
//
// A project may keep the keys the service uses for it in a file of its own,
// `.vigivela/secrets/keys.env`: lines of `NAME=value`, named by a credential
// reference `file:<NAME>`. The file lies inside the project, where an
// executor works, so the directory as a whole is kept from every executor:
// it is not part of a work copy, not read or listed for a model, covered
// behind a wall, and never a context document. The directory, and not the
// file alone, because what an editor leaves beside a file while it is edited
// holds the key too.
//
// The file holds a key in the clear. The mistakes that give such a file away
// stop the service: a mode that lets others read it, a link, a commit.
import { execFile } from 'node:child_process';
import { appendFileSync, closeSync, constants, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import type { KeyFileSetup } from '../core/contracts.ts';
import { findProgram, samePath } from '../engine/wall.ts';

const CONFIG_DIR = '.vigivela';
export const SECRETS_DIR = `${CONFIG_DIR}/secrets`;
export const KEY_FILE = `${SECRETS_DIR}/keys.env`;
// The line of a .gitignore that leaves the directory out of a repository.
export const IGNORE_LINE = `/${SECRETS_DIR}/`;

export const secretsDirOf = (root: string): string => join(root, CONFIG_DIR, 'secrets');
export const keyFileOf = (root: string): string => join(secretsDirOf(root), 'keys.env');

// Whether a directory is some project's secrets directory, by its name.
export const isSecretsDir = (dir: string): boolean => samePath(basename(dir), 'secrets') && samePath(basename(dirname(dir)), CONFIG_DIR);

// The key file cannot be used. The message names the file and the reason,
// never a value, and ends up on an order that waits.
export class KeyFileProblem extends Error {}

// There is no key file (or no directory for it) yet. A reader refuses it; the
// writer of the machine's key file makes it.
export class KeyFileMissing extends KeyFileProblem {}

// A name is a plain word: it is also the name part of a credential reference.
export const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
// A key is one run of printable characters.
export const VALUE = /^[\x21-\x7e]{1,4096}$/;
export const MAX_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 15_000;

const TEMPLATE = `# Keys Vigivela may use for this project. One per line: NAME=value
#
# Name a key where you choose an executor that needs one:
#   vigivela config executor model-api --credential file:ANTHROPIC_API_KEY
#
# This directory stays on this machine. It is not copied for a coding agent,
# not shown to a model, and left out of git. Vigivela refuses this file when
# others than you can read it, and when git tracks it.
#
# ANTHROPIC_API_KEY=
`;

// A place a key file lies in, with the words a message uses for it. One set of
// rules reads every place (readKeyText, parseKeyFile, readKeyAt); a place only
// says where the file is and how it is called.
export interface KeyPlace {
  // How a message calls the file. It names no directory of the machine for the machine's file.
  label: string;
  dir: string;
  file: string;
  // A directory above the secrets directory that must be no link, with the message when it is one.
  above: { path: string; link: string } | null;
  // The message when the secrets directory is a link or not a directory.
  dirNot: (isLink: boolean) => string;
  // The message when the file is a link.
  fileLink: string;
  missing: string;
  noLine: (name: string) => string;
  close: (mode: string) => string;
  tracked: string;
  // Where git is asked: the directory and the file in it.
  gitRoot: string;
  gitFile: string;
}

const projectDirNot = (isLink: boolean): string => `${SECRETS_DIR} is ${isLink ? 'a link' : 'not a directory'}: the keys of a project are kept in a directory of the project itself`;

export function projectPlace(root: string): KeyPlace {
  return {
    label: KEY_FILE,
    dir: secretsDirOf(root),
    file: keyFileOf(root),
    above: { path: join(root, CONFIG_DIR), link: `${CONFIG_DIR} is a link: the keys of a project are kept in a directory of the project itself` },
    dirNot: projectDirNot,
    fileLink: `${KEY_FILE} is a link: the service reads a key from a plain file of the project itself`,
    missing: `${KEY_FILE} does not exist in the project. Run "vigivela init" there to make it`,
    noLine: (name) => `${KEY_FILE} has no line for ${name}. Add one: ${name}=<the key>`,
    close: (mode) => `${KEY_FILE} can be read or changed by others than its owner (mode ${mode}). Close it: chmod 600 ${KEY_FILE}`,
    tracked: `${KEY_FILE} is tracked by git, so the key goes wherever the repository goes. Take the file out of the repository (git rm --cached ${KEY_FILE}) and replace the key: it is in the history`,
    gitRoot: root,
    gitFile: KEY_FILE,
  };
}

// The machine's key file: `secrets/keys.env` in the service's state directory,
// which `vigivela service status` shows. No message names the directory itself.
export const MACHINE_KEY_FILE = 'secrets/keys.env';
export const machineSecretsDirOf = (stateDir: string): string => join(stateDir, 'secrets');
export const machineKeyFileOf = (stateDir: string): string => join(machineSecretsDirOf(stateDir), 'keys.env');
const MACHINE_LABEL = "the machine's key file";
const MACHINE_WHERE = `the file is ${MACHINE_KEY_FILE} in the state directory that "vigivela service status" shows`;

export function machinePlace(stateDir: string): KeyPlace {
  return {
    label: MACHINE_LABEL,
    dir: machineSecretsDirOf(stateDir),
    file: machineKeyFileOf(stateDir),
    above: null,
    dirNot: (isLink) => `the directory of ${MACHINE_LABEL} is ${isLink ? 'a link' : 'not a directory'}: the keys of a machine are kept in a directory of the service itself (${MACHINE_WHERE})`,
    fileLink: `${MACHINE_LABEL} is a link: the service reads a key from a plain file of its own (${MACHINE_WHERE})`,
    missing: `${MACHINE_LABEL} does not exist yet. Add a line to it: NAME=<the key> (${MACHINE_WHERE})`,
    noLine: (name) => `${MACHINE_LABEL} has no line for ${name}. Add one: ${name}=<the key> (${MACHINE_WHERE})`,
    close: (mode) => `${MACHINE_LABEL} can be read or changed by others than its owner (mode ${mode}). Close it: chmod 600 on it (${MACHINE_WHERE})`,
    tracked: `${MACHINE_LABEL} is tracked by git, so the key goes wherever the repository goes. Take the file out of the repository and replace the key: it is in the history (${MACHINE_WHERE})`,
    gitRoot: stateDir,
    gitFile: MACHINE_KEY_FILE,
  };
}

// The lines of a key file, by name. A name without a value is kept as an
// empty one: it is a line somebody has yet to fill in. `label` is how a
// message calls the file.
export function parseKeyFile(text: string, label: string = KEY_FILE): Map<string, string> {
  const entries = new Map<string, string>();
  const at = new Map<string, number>();
  text.split(/\r?\n/).forEach((raw, i) => {
    const n = i + 1;
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) return;
    const match = /^(?:export\s+)?([^=\s]+)\s*=\s*(.*)$/.exec(line);
    // The line is never repeated: it may be a key somebody pasted by itself.
    if (!match) throw new KeyFileProblem(`line ${n} of ${label} is not NAME=value`);
    const name = match[1] ?? '';
    if (!NAME.test(name)) throw new KeyFileProblem(`line ${n} of ${label} has a name that is not a plain word (letters, digits, ".", "_" and "-")`);
    let value = (match[2] ?? '').trim();
    const quote = value[0];
    if (value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote)) value = value.slice(1, -1);
    if (value !== '' && !VALUE.test(value)) {
      throw new KeyFileProblem(`line ${n} of ${label} has a value that is not one run of printable characters (a comment goes on a line of its own)`);
    }
    const first = at.get(name);
    // The name is not repeated either: of a key pasted by itself, what stands before a "=" is read as one.
    if (first !== undefined) throw new KeyFileProblem(`${label} has the same name on lines ${first} and ${n}`);
    at.set(name, n);
    entries.set(name, value);
  });
  return entries;
}

// The text of a key file, once it is seen to be a file the service may
// trust with a key. Nothing is followed and nothing is waited for.
export function readKeyText(place: KeyPlace): string {
  let dirStat;
  try {
    // Every step the service owns is no link: the secrets directory and the file.
    if (place.above !== null && lstatSync(place.above.path).isSymbolicLink()) throw new KeyFileProblem(place.above.link);
    dirStat = lstatSync(place.dir);
  } catch (error) {
    if (error instanceof KeyFileProblem) throw error;
    throw new KeyFileMissing(place.missing);
  }
  if (!dirStat.isDirectory()) throw new KeyFileProblem(place.dirNot(dirStat.isSymbolicLink()));
  let fd: number;
  try {
    fd = openSync(place.file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new KeyFileMissing(place.missing);
    if (code === 'ELOOP' || code === 'EMLINK') throw new KeyFileProblem(place.fileLink);
    throw new KeyFileProblem(`${place.label} cannot be opened by the service (${code ?? 'error'})`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new KeyFileProblem(`${place.label} is not a plain file`);
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (uid !== null && stat.uid !== uid) throw new KeyFileProblem(`${place.label} belongs to another user than the one the service runs as`);
    if ((stat.mode & 0o077) !== 0) throw new KeyFileProblem(place.close((stat.mode & 0o777).toString(8).padStart(3, '0')));
    if (stat.size > MAX_BYTES) throw new KeyFileProblem(`${place.label} has ${stat.size} bytes; a key file of more than ${MAX_BYTES} is not read`);
    const bytes = new Uint8Array(stat.size);
    let read = 0;
    while (read < bytes.length) {
      const n = readSync(fd, bytes, read, bytes.length - read, read);
      if (n === 0) break;
      read += n;
    }
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, read));
    } catch {
      throw new KeyFileProblem(`${place.label} is not a text file`);
    }
  } finally {
    closeSync(fd);
  }
}

// Whether git tracks a key file. Git is asked when it is installed; only
// its plain "yes" counts. Anything else (no git, no repository, a repository
// git will not open) is not a commit of the file.
function trackedAt(gitRoot: string, gitFile: string, env: NodeJS.ProcessEnv): Promise<boolean> {
  const git = findProgram('git', env.PATH);
  if (git === null) return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile(
      git,
      ['-c', 'core.fsmonitor=false', '-C', gitRoot, 'ls-files', '--error-unmatch', '--', gitFile],
      { env: { ...env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }, timeout: GIT_TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (error) => resolve(error === null),
    );
  });
}

export const trackedByGit = (root: string, env: NodeJS.ProcessEnv): Promise<boolean> => trackedAt(root, KEY_FILE, env);

// Whether git tracks the key file of a place.
export const placeTrackedByGit = (place: KeyPlace, env: NodeJS.ProcessEnv): Promise<boolean> => trackedAt(place.gitRoot, place.gitFile, env);

// The text of a key file that is fit to be written to: what the reader would
// refuse, this refuses, git included. Null where there is no file yet.
export async function checkedKeyText(place: KeyPlace, env: NodeJS.ProcessEnv): Promise<string | null> {
  let text: string;
  try {
    text = readKeyText(place);
  } catch (error) {
    if (error instanceof KeyFileMissing) return null;
    throw error;
  }
  parseKeyFile(text, place.label);
  if (await placeTrackedByGit(place, env)) throw new KeyFileProblem(place.tracked);
  return text;
}

// The value of one name in a key file. Rejects with a KeyFileProblem that says
// what to put right.
export async function readKeyAt(place: KeyPlace, name: string, env: NodeJS.ProcessEnv): Promise<string> {
  const value = parseKeyFile(readKeyText(place), place.label).get(name);
  if (value === undefined) throw new KeyFileProblem(place.noLine(name));
  if (value === '') throw new KeyFileProblem(`the line for ${name} in ${place.label} has nothing after the "="`);
  if (await placeTrackedByGit(place, env)) throw new KeyFileProblem(place.tracked);
  return value;
}

// The value of one name in the project's key file.
export const readKey = (root: string, name: string, env: NodeJS.ProcessEnv): Promise<string> => readKeyAt(projectPlace(root), name, env);

// The value of one name in the machine's key file.
export const readMachineKey = (stateDir: string, name: string, env: NodeJS.ProcessEnv): Promise<string> => readKeyAt(machinePlace(stateDir), name, env);

// Whether the directory is inside a git work tree: it or a directory above
// it holds `.git`.
function underGit(root: string): boolean {
  for (let dir = root; ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return true;
    if (dirname(dir) === dir) return false;
  }
}

// The lines of a .gitignore that already leave the whole directory out.
const IGNORED_BY = new Set(['secrets', 'secrets/', 'secrets/*', 'secrets/**'].flatMap((tail) => [`${CONFIG_DIR}/${tail}`, `/${CONFIG_DIR}/${tail}`]).concat([CONFIG_DIR, `${CONFIG_DIR}/`, `/${CONFIG_DIR}`, `/${CONFIG_DIR}/`]));

// Keep the directory of the project's keys out of git.
export function ignoreSecrets(root: string): { gitignore: KeyFileSetup['gitignore']; detail: string | null } {
  if (!underGit(root)) return { gitignore: 'not_git', detail: null };
  const file = join(root, '.gitignore');
  let text = '';
  try {
    const stat = lstatSync(file);
    if (!stat.isFile()) return { gitignore: 'left', detail: `.gitignore is not a plain file, so it was left as it is. Add this line to it: ${IGNORE_LINE}` };
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return { gitignore: 'left', detail: `.gitignore could not be read (${(error as NodeJS.ErrnoException).code ?? 'error'}). Add this line to it: ${IGNORE_LINE}` };
  }
  if (text.split(/\r?\n/).some((line) => IGNORED_BY.has(line.trim()))) return { gitignore: 'present', detail: null };
  try {
    appendFileSync(file, `${text === '' || text.endsWith('\n') ? '' : '\n'}# The keys Vigivela uses for this project stay on this machine.\n${IGNORE_LINE}\n`);
  } catch (error) {
    return { gitignore: 'left', detail: `.gitignore could not be changed (${(error as NodeJS.ErrnoException).code ?? 'error'}). Add this line to it: ${IGNORE_LINE}` };
  }
  return { gitignore: 'added', detail: null };
}

// Make the place for a project's keys: the directory, a key file that holds
// no key, and the line that keeps the directory out of git. What exists is
// left as it is. It does not throw: a project is registered all the same.
export function prepareKeyFile(root: string): KeyFileSetup {
  const dir = secretsDirOf(root);
  const file = keyFileOf(root);
  let created = false;
  try {
    mkdirSync(join(root, CONFIG_DIR), { recursive: true });
    if (!lstatSync(join(root, CONFIG_DIR)).isDirectory()) return { path: KEY_FILE, created, gitignore: 'left', detail: `${CONFIG_DIR} is not a directory of the project itself, so no key file was made` };
    if (!existsSync(dir)) mkdirSync(dir, { mode: 0o700 });
    if (!lstatSync(dir).isDirectory()) return { path: KEY_FILE, created, gitignore: 'left', detail: `${SECRETS_DIR} is not a directory of the project itself, so no key file was made` };
    try {
      lstatSync(file);
    } catch {
      // Made closed, and only where nothing is: an existing file is never opened for writing.
      writeFileSync(file, TEMPLATE, { mode: 0o600, flag: 'wx' });
      created = true;
    }
  } catch (error) {
    return { path: KEY_FILE, created, gitignore: 'left', detail: `${KEY_FILE} could not be made (${(error as NodeJS.ErrnoException).code ?? 'error'})` };
  }
  return { path: KEY_FILE, created, ...ignoreSecrets(root) };
}
