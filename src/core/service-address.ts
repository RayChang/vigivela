// Where the running service is found. Its socket follows the environment it was started in (XDG_RUNTIME_DIR,
// VIGIVELA_RUNTIME_DIR), its data does not. A service started by a script with another environment held the state
// directory, and each command of the owner's terminal looked for it elsewhere, tried to start a second one, and said
// that the service did not start. So the service that holds the lock writes down where it listens, in the state
// directory, which only its user can read, and a client that finds nothing at its own place looks there.
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

export interface ServiceAddress {
  pid: number;
  socketPath: string;
}

// Only the holder of the service lock writes and removes it.
export function writeServiceAddress(path: string, address: ServiceAddress): void {
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  writeFileSync(temporary, `${JSON.stringify(address)}\n`, { flag: 'wx', mode: 0o600 });
  renameSync(temporary, path);
}

export const removeServiceAddress = (path: string): void => rmSync(path, { force: true });

// Null where there is none, and where it cannot be relied on. A service that was killed leaves its address behind, and
// the directory of its socket may be in a shared /tmp: one that is gone by now, or that others can enter, is not used.
export function readServiceAddress(path: string): ServiceAddress | null {
  try {
    // Only a plain file is read: a pipe in its place would hold the command for ever.
    if (!lstatSync(path).isFile()) return null;
    const { pid, socketPath } = JSON.parse(readFileSync(path, 'utf8')) as { pid?: unknown; socketPath?: unknown };
    if (typeof pid !== 'number' || !Number.isInteger(pid) || typeof socketPath !== 'string' || !isAbsolute(socketPath)) return null;
    const directory = lstatSync(dirname(socketPath));
    const own = directory.isDirectory() && directory.uid === process.getuid?.() && (directory.mode & 0o077) === 0;
    return own ? { pid, socketPath } : null;
  } catch {
    return null;
  }
}
