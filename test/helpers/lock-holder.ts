// A stand-in for another vigivela service, run as its own process:
//   <bun> test/helpers/lock-holder.ts <lock path> <shared|immediate|exclusive> <ready file>
// It takes the lock the way the named build does, tells the test what it got by
// writing `held` or `refused` to the ready file, and, while it holds a lock,
// stays alive until its standard input closes or it is killed.
import { Database } from 'bun:sqlite';
import { writeFileSync } from 'node:fs';

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

const [lockPath, mode, readyFile] = process.argv.slice(2);
if (!lockPath || !readyFile || (mode !== 'shared' && mode !== 'immediate' && mode !== 'exclusive')) {
  console.error('usage: lock-holder.ts <lock path> <shared|immediate|exclusive> <ready file>');
  process.exit(2);
}

const db = new Database(lockPath);
try {
  db.run('PRAGMA busy_timeout = 0');
  if (mode === 'shared') {
    // A read inside a transaction leaves a shared lock behind.
    db.run('BEGIN');
    db.query('SELECT count(*) FROM sqlite_schema').get();
  } else {
    // `exclusive` is what a service of the build before the fix does.
    db.run(`PRAGMA locking_mode = EXCLUSIVE; BEGIN ${mode === 'immediate' ? 'IMMEDIATE' : 'EXCLUSIVE'};`);
  }
} catch (error) {
  const errno = (error as { errno?: number }).errno;
  if (errno === SQLITE_BUSY || errno === SQLITE_LOCKED) {
    db.close();
    writeFileSync(readyFile, 'refused');
    process.exit(0);
  }
  throw error;
}
writeFileSync(readyFile, 'held');

// Hold the lock until the test's side of the pipe closes.
for await (const _chunk of Bun.stdin.stream()) {
  // nothing to read; waiting for the end of the stream
}
db.close();
