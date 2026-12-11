import { Database } from 'bun:sqlite';
import { VigivelaError } from '../core/errors.ts';

export interface ServiceLock {
  release(): void;
}

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

// One service per state directory. SQLite's exclusive lock is a POSIX advisory
// lock, which the kernel releases when the holder dies, so a crashed service
// never leaves a stale lock behind and a second service fails fast.
export function acquireServiceLock(path: string): ServiceLock {
  const db = new Database(path);
  try {
    db.run('PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;');
  } catch (error) {
    db.close();
    const errno = (error as { errno?: number }).errno;
    if (errno === SQLITE_BUSY || errno === SQLITE_LOCKED) {
      throw new VigivelaError('service_already_running', `Another vigivela service already holds ${path}.`);
    }
    throw error;
  }
  return {
    release: () => {
      if (db.inTransaction) db.run('ROLLBACK');
      db.close();
    },
  };
}
