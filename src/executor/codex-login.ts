// Metadata-only validation of Vigivela's separate file-backed Codex login.
// The auth file is never read by the service.
import { lstatSync, mkdirSync, realpathSync, readdirSync, type Stats } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { within } from '../engine/wall.ts';

export const CODEX_LOGIN_DIR_VARIABLE = 'VIGIVELA_CODEX_LOGIN_DIR';
export const CODEX_AUTH_ARGS = ['-c', 'cli_auth_credentials_store="file"', '-c', 'forced_login_method="chatgpt"', '-c', 'model_provider="openai"'] as const;
export const CODEX_LOGIN_PENDING = 'Codex CLI has not passed the live login and isolation qualification yet.';

export function codexLoginDir(env: NodeJS.ProcessEnv, stateDir: string): string {
  return env[CODEX_LOGIN_DIR_VARIABLE] || join(dirname(stateDir), 'vigivela-codex', 'login');
}

// Resolve the existing ancestor even when the private place does not yet exist.
function canonical(path: string): string {
  try { return realpathSync(path); }
  catch {
    const parent = dirname(path);
    return parent === path ? path : join(canonical(parent), basename(path));
  }
}

export type CodexHome = { ok: true; dir: string; enclosing: string; present: boolean } | { ok: false; reason: string };
const refuse = (reason: string): CodexHome => ({ ok: false, reason });
const absent = (error: unknown): boolean => (error as NodeJS.ErrnoException).code === 'ENOENT';

export function privateCodexAuth(dir: string): boolean {
  try {
    const owner = process.getuid?.();
    const home = lstatSync(dir);
    const auth = lstatSync(join(dir, 'auth.json'));
    return home.isDirectory() && (home.mode & 0o777) === 0o700 && (owner === undefined || home.uid === owner) &&
      auth.isFile() && (auth.mode & 0o777) === 0o600 && auth.nlink === 1 && auth.uid === home.uid;
  } catch { return false; }
}

export function checkCodexHome(env: NodeJS.ProcessEnv, paths: { stateDir: string; runtimeDir: string }, otherPlaces: readonly string[], create = false): CodexHome {
  const named = codexLoginDir(env, paths.stateDir);
  if (!isAbsolute(named)) return refuse('The Codex login directory must be absolute.');
  const lexical = resolve(named);
  const lexicalEnclosing = dirname(lexical);
  // Canonicalize the leading path, while checking the actual enclosing and
  // login entries themselves without following links.
  const enclosing = join(canonical(dirname(lexicalEnclosing)), basename(lexicalEnclosing));
  const dir = join(enclosing, basename(lexical));
  if (enclosing === dir || dirname(enclosing) === enclosing) return refuse('The Codex login needs a private enclosing directory.');
  const stage = join(dirname(enclosing), basename(enclosing) + '-new');
  const ownerHome = env.HOME || homedir();
  const forbidden = [paths.stateDir, paths.runtimeDir, join(ownerHome, '.codex'), join(ownerHome, '.claude'), ...(env.CODEX_HOME ? [env.CODEX_HOME] : []), ...otherPlaces];
  for (const candidate of [enclosing, stage]) {
    if (forbidden.some(path => within(canonical(candidate), canonical(path)) || within(canonical(path), canonical(candidate)))) {
      return refuse('The Codex login overlaps another login or a service directory.');
    }
  }
  const ownedPrivate = (stat: Stats): boolean => stat.isDirectory() && (stat.mode & 0o777) === 0o700 && stat.uid === (process.getuid?.() ?? stat.uid);
  try {
    try {
      if (!ownedPrivate(lstatSync(enclosing))) return refuse('The Codex enclosing directory must be an owned, private directory.');
    } catch (error) {
      if (!absent(error)) throw error;
      if (!create) return { ok: true, dir, enclosing, present: false };
      mkdirSync(enclosing, { recursive: true, mode: 0o700 });
      if (!ownedPrivate(lstatSync(enclosing))) return refuse('The Codex enclosing directory is not private.');
    }
    if (readdirSync(enclosing).some(entry => entry !== basename(dir) && entry !== basename(dir) + '.lock')) return refuse('The Codex enclosing directory holds unrelated files.');
    try {
      if (!ownedPrivate(lstatSync(dir))) return refuse('The Codex login must be an owned, private directory.');
    } catch (error) {
      if (absent(error)) return { ok: true, dir, enclosing, present: false };
      throw error;
    }
    try { lstatSync(join(dir, 'auth.json')); }
    catch (error) {
      if (absent(error)) return { ok: true, dir, enclosing, present: false };
      throw error;
    }
    if (!privateCodexAuth(dir)) return refuse('The Codex auth file must be a private, owned, unlinked file.');
    return { ok: true, dir, enclosing, present: true };
  } catch {
    return refuse('The private Codex login place could not be checked.');
  }
}

// The interactive program receives only the owner's terminal settings and the
// candidate Codex home. In particular, ambient API and provider settings are
// never passed through.
export function codexLoginEnvironment(env: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const kept: NodeJS.ProcessEnv = {};
  for (const name of ['PATH', 'HOME', 'LANG', 'LC_ALL', 'TERM', 'COLORTERM', 'TMPDIR', 'USER', 'LOGNAME']) {
    if (env[name] !== undefined) kept[name] = env[name];
  }
  return { ...kept, CODEX_HOME: dir };
}
