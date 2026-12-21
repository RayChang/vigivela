// The service's log is bounded: once service.log passes 10 MiB the service copies it to service.log.1, shifts the older
// copies up to service.log.4 (the oldest is dropped) and cuts service.log to nothing. This happens between two of its own
// lines, and only where its standard error is that file (spec of the audit trail, section 8). A copy and a cut, not a
// rename, because the CLI opened the file for appending and the service goes on writing to that open file.
import { copyFileSync, fstatSync, ftruncateSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { testTimes } from '../core/test-times.ts';

export const LOG_CUT_BYTES = 10 * 1024 * 1024;
export const LOG_KEPT = 4;

// The product's bound, or the one a drill set (`log_cut_bytes`, in bytes, src/core/test-times.ts).
export function logCutBytes(env: NodeJS.ProcessEnv): number {
  return testTimes(env).log_cut_bytes ?? LOG_CUT_BYTES;
}

// Whether the open descriptor is the file at `path`: the same device and the same inode. False for a missing file.
export function isLogFile(fd: number, path: string): boolean {
  try {
    const own = fstatSync(fd);
    const file = statSync(path);
    return own.isFile() && own.dev === file.dev && own.ino === file.ino;
  } catch {
    return false;
  }
}

// Copy the log to `<path>.1` after shifting the older copies, then cut the open file to nothing.
export function cutLog(path: string, fd: number): void {
  try {
    unlinkSync(`${path}.${LOG_KEPT}`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  for (let n = LOG_KEPT - 1; n >= 1; n--) {
    try {
      renameSync(`${path}.${n}`, `${path}.${n + 1}`);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  copyFileSync(path, `${path}.1`);
  ftruncateSync(fd, 0);
}

export interface ServiceLogOptions {
  logPath: string;
  // The descriptor the lines go to (the service's standard error).
  fd: number;
  bound: number;
  // Writes one finished line, newline included.
  write: (line: string) => void;
}

// The `log` function of the service. When `fd` is service.log it cuts the file before a line if the file has passed the
// bound. An error while cutting is one line of the log, and the line being written is written all the same; after a
// failure it tries again only when the file has grown by another bound.
export function serviceLog(options: ServiceLogOptions): (message: string) => void {
  const { logPath, fd, bound, write } = options;
  const own = isLogFile(fd, logPath);
  let retryAt = bound;
  const stamp = (message: string): string => `${new Date().toISOString()} ${message}\n`;
  return (message) => {
    if (own) {
      try {
        const size = fstatSync(fd).size;
        if (size >= retryAt) {
          try {
            cutLog(logPath, fd);
            retryAt = bound;
          } catch (error) {
            retryAt = size + bound;
            write(stamp(`could not cut the log: ${(error as NodeJS.ErrnoException).code ?? (error as Error).message}`));
          }
        }
      } catch {
        // The size could not be read: write the line without a cut.
      }
    }
    write(stamp(message));
  };
}
