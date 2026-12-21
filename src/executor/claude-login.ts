// Claude Code's login of Vigivela's own (decision D11): where it is, and whether that place may be used.
//
// The login is a directory named `login` inside an enclosing directory that holds nothing else but that
// directory and its lock. The enclosing directory is kept from every walled process; a path inside it that
// a process needs is shown by the wall as any needed path is. Nothing here opens the login.
import { chmodSync, lstatSync, mkdirSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { within } from '../engine/wall.ts';

export const CLAUDE_LOGIN_DIR_VARIABLE = 'VIGIVELA_CLAUDE_LOGIN_DIR';

export type ClaudeLoginCheck =
  | { ok: true; dir: string; enclosing: string }
  // `reason` names no directory, so that a message made from it may be shown and kept.
  | { ok: false; reason: string };

// Where the login is: the variable's value, else `vigivela-claude/login` beside the state directory.
export function claudeLoginDir(env: NodeJS.ProcessEnv, stateDir: string): string {
  const named = env[CLAUDE_LOGIN_DIR_VARIABLE];
  if (named !== undefined && named !== '') return named;
  return join(dirname(stateDir), 'vigivela-claude', 'login');
}

const real = (path: string): string => {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
};

// Check the place, and make its enclosing directory (0700) where it is missing; never `login` itself.
// Safe to run again: the service does so at its start and before each renewal.
//
// `create: false` is for a look that changes nothing (doctor, `login.show`): a missing enclosing directory is then
// no login yet, not a refused place, and nothing is made.
export function checkClaudeLogin(env: NodeJS.ProcessEnv, paths: { stateDir: string; runtimeDir: string }, options: { create?: boolean } = {}): ClaudeLoginCheck {
  const named = claudeLoginDir(env, paths.stateDir);
  const refused = (reason: string): ClaudeLoginCheck => ({ ok: false, reason });
  if (!isAbsolute(named)) return refused('The directory for the login is not an absolute path.');
  const dir = resolve(named);
  const enclosing = dirname(dir);
  const leaf = basename(dir);
  if (dir === enclosing || leaf === '') return refused('The directory for the login has no directory around it of its own.');
  for (const own of [paths.stateDir, paths.runtimeDir]) {
    for (const [a, b] of [[dir, own], [own, dir], [real(dir), real(own)], [real(own), real(dir)]] as const) {
      if (within(a, b)) return refused("The directory for the login lies in, or around, the service's own directories.");
    }
  }
  try {
    let made = false;
    try {
      lstatSync(enclosing);
    } catch {
      if (options.create === false) return { ok: true, dir, enclosing };
      mkdirSync(enclosing, { recursive: true, mode: 0o700 });
      made = true;
    }
    const stat = lstatSync(enclosing);
    if (!stat.isDirectory()) return refused('The directory around the login is not a directory (a link is refused).');
    if (stat.uid !== (process.getuid?.() ?? stat.uid)) return refused('The directory around the login is owned by another user.');
    if (made && (stat.mode & 0o777) !== 0o700) chmodSync(enclosing, 0o700);
    else if ((stat.mode & 0o777) !== 0o700) return refused('The directory around the login is not private to its owner (mode 0700).');
    // `login` itself, where it exists, is a real directory: a link or a file is refused.
    try {
      if (!lstatSync(dir).isDirectory()) return refused('The login is not a directory (a link or a file is refused).');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    const allowed = new Set([leaf, `${leaf}.lock`]);
    if (readdirSync(enclosing).some((entry) => !allowed.has(entry))) {
      return refused('The directory around the login holds something other than the login and its lock.');
    }
  } catch {
    return refused('The directory around the login could not be made or looked at.');
  }
  return { ok: true, dir, enclosing };
}

// What a check before a run says where there is no login of Vigivela's own.
export const NO_OWN_LOGIN = 'Vigivela has no login of its own for Claude Code here. Run "vigivela login" to sign in.';
