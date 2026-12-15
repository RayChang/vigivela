import { chmodSync, lstatSync, mkdirSync } from 'node:fs';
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
  const stateHome = absoluteOrUndefined(env.XDG_STATE_HOME) ?? join(homedir(), '.local', 'state');
  const stateDir = override(env, 'VIGIVELA_STATE_DIR') ?? join(stateHome, 'vigivela');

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
  };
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
