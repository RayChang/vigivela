import { Database } from 'bun:sqlite';
import { VigivelaError } from '../core/errors.ts';

export interface ServiceLock {
  release(): void;
}

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

// One service per state directory. The lock is a POSIX advisory lock, which
// the kernel releases when the holder dies, so a crashed service never leaves
// a stale lock behind. BEGIN IMMEDIATE asks for the one lock that a single
// process can hold, in one step. BEGIN EXCLUSIVE needs every other process to
// let go of its shared lock first, so services that started at the same moment
// each refused the others and none was left. A second service still fails at once.
export function acquireServiceLock(path: string): ServiceLock {
  const db = new Database(path);
  try {
    db.run('PRAGMA busy_timeout = 0; PRAGMA locking_mode = EXCLUSIVE; BEGIN IMMEDIATE;');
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
