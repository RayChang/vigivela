import { createHmac, randomBytes } from 'node:crypto';
import { chmodSync, closeSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { VigivelaError } from './errors.ts';

export interface VigivelaPaths {
  stateDir: string;
  runtimeDir: string;
  dbPath: string;
  lockPath: string;
  socketPath: string;
  logPath: string;
  // The control token of the running service (service/control.ts).
  tokenPath: string;
  // Where the running service listens (core/service-address.ts).
  addressPath: string;
  // The key of the accounts' fingerprints (accountFingerprint below).
  accountKeyPath: string;
}

// The longest path a Unix socket may have: `sun_path` holds 108 bytes on Linux
// and 104 on macOS and the BSDs, each with the terminating NUL. A system this
// does not know gets the smaller number: a path refused here names the cause,
// and one the system refuses when the service binds it does not.
export function maxSocketPathBytes(platform: NodeJS.Platform = process.platform): number {
  return platform === 'linux' ? 107 : 103;
}

function absoluteOrUndefined(value: string | undefined): string | undefined {
  // The XDG base directory spec says relative paths in these variables are invalid.
  return value && isAbsolute(value) ? value : undefined;
}

function override(env: NodeJS.ProcessEnv, name: string): string | undefined {
  const value = env[name];
  if (value === undefined || value === '') return undefined;
  if (!isAbsolute(value)) {
    throw new VigivelaError('usage', `${name} must be an absolute path, got "${value}".`);
  }
  return value;
}

function currentUid(): number {
  return process.getuid?.() ?? 0;
}

// Durable data goes under the XDG state directory and the socket under the XDG
// runtime directory. VIGIVELA_STATE_DIR and VIGIVELA_RUNTIME_DIR override both,
// which is how tests run a service with temporary storage.
export function resolvePaths(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): VigivelaPaths {
  const stateDir = stateDirOf(env);

  const xdgRuntime = absoluteOrUndefined(env.XDG_RUNTIME_DIR);
  const runtimeDir =
    override(env, 'VIGIVELA_RUNTIME_DIR') ??
    (xdgRuntime ? join(xdgRuntime, 'vigivela') : join(tmpdir(), `vigivela-${currentUid()}`));

  const socketPath = join(runtimeDir, 'vigivela.sock');
  const limit = maxSocketPathBytes(platform);
  if (Buffer.byteLength(socketPath) > limit) {
    throw new VigivelaError(
      'usage',
      `The socket path ${socketPath} is longer than ${limit} bytes. Set VIGIVELA_RUNTIME_DIR to a shorter directory.`,
    );
  }

  return {
    stateDir,
    runtimeDir,
    dbPath: join(stateDir, 'vigivela.db'),
    lockPath: join(stateDir, 'service.lock'),
    socketPath,
    logPath: join(stateDir, 'service.log'),
    tokenPath: join(stateDir, 'control-token'),
    addressPath: join(stateDir, 'service-address'),
    accountKeyPath: accountKeyPathOf(stateDir),
  };
}

// The service's state directory, for an environment.
export function stateDirOf(env: NodeJS.ProcessEnv): string {
  const stateHome = absoluteOrUndefined(env.XDG_STATE_HOME) ?? join(homedir(), '.local', 'state');
  return override(env, 'VIGIVELA_STATE_DIR') ?? join(stateHome, 'vigivela');
}

// The key of the accounts' fingerprints: 32 random bytes in a file of the state directory, readable by the user alone.
export function accountKeyPathOf(stateDir: string): string {
  return join(stateDir, 'account-key');
}

const ACCOUNT_KEY_BYTES = 32;

// A keyed fingerprint of the name of an account a program is logged in to (the audit trail, decision 4): the HMAC-SHA256
// (hex) of the name, with the key in keyPath, made at its first need. The same account gives the same fingerprint on this
// machine, another account another, and nobody without the key can tell from it which account it was. The name is used
// for this and nothing else: it is never kept, logged or put in an error. Where the key cannot be read or made (no state
// directory, a file that is not the key) there is no fingerprint, and no error: a call is not stopped for its record.
export function accountFingerprint(account: string, keyPath: string): string | null {
  const key = accountKey(keyPath);
  return key === null ? null : createHmac('sha256', key).update(account, 'utf8').digest('hex');
}

function accountKey(keyPath: string): Buffer | null {
  try {
    return readKey(keyPath) ?? makeKey(keyPath);
  } catch {
    return null;
  }
}

// The key as it is kept, or null where there is no file. A file that is not the key (a link, another size) is not used.
function readKey(keyPath: string): Buffer | null {
  let stat;
  try {
    stat = lstatSync(keyPath);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
  if (!stat.isFile() || stat.uid !== currentUid() || stat.size !== ACCOUNT_KEY_BYTES) throw new Error('not the key');
  if ((stat.mode & 0o077) !== 0) chmodSync(keyPath, 0o600);
  const key = readFileSync(keyPath);
  if (key.length !== ACCOUNT_KEY_BYTES) throw new Error('not the key');
  return key;
}

// Made whole beside its place and linked there, so that a reader finds the whole key or none; where another process made
// it first, its key is the one.
function makeKey(keyPath: string): Buffer | null {
  const temporary = `${keyPath}.${process.pid}.${randomBytes(6).toString('hex')}`;
  const key = randomBytes(ACCOUNT_KEY_BYTES);
  let fd: number | null = null;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    chmodSync(temporary, 0o600);
    writeSync(fd, key);
    fsyncSync(fd);
    closeSync(fd);
    fd = null;
    try {
      linkSync(temporary, keyPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') return readKey(keyPath);
      throw error;
    }
    return key;
  } finally {
    if (fd !== null) closeSync(fd);
    try {
      unlinkSync(temporary);
    } catch {
      // Never made, or gone.
    }
  }
}

// Create a directory only the current user can enter, or verify an existing one.
// The runtime directory may sit in a shared /tmp, so a symlink or a directory owned
// by someone else is refused rather than trusted.
export function ensurePrivateDir(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 });
  const stat = lstatSync(path);
  if (!stat.isDirectory()) {
    throw new VigivelaError('unsafe_directory', `${path} is not a directory (symlinks are refused).`);
  }
  if (stat.uid !== currentUid()) {
    throw new VigivelaError('unsafe_directory', `${path} is owned by another user.`);
  }
  if ((stat.mode & 0o077) !== 0) chmodSync(path, 0o700);
}
