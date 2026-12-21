import { Database as SqliteDatabase } from 'bun:sqlite';
import { VigivelaError } from '../core/errors.ts';
import { LATEST_MIGRATION, MIGRATIONS } from './migrations.ts';

export type Database = SqliteDatabase;

function readUserVersion(db: SqliteDatabase): number {
  return db.query<{ user_version: number }, []>('PRAGMA user_version').get()?.user_version ?? 0;
}

// The database opened, with SQLite's user_version before and after the migrations this opening applied.
export interface OpenedDatabase {
  db: Database;
  before: number;
  after: number;
}

// The database, with its migration version (SQLite's user_version) before and after the migrations this start ran: the
// two are the same where none ran, and before is 0 for a new state directory.
export function openMigrated(path: string): OpenedDatabase {
  const db = openWith(path);
  return { db: db.db, before: db.before, after: readUserVersion(db.db) };
}

// Open the service database. The version check runs before anything that could
// write to the file, so a database from a newer build is left exactly as it was.
export function openDatabase(path: string): Database {
  return openWith(path).db;
}

function openWith(path: string): { db: Database; before: number } {
  // strict: a missing query parameter throws instead of binding NULL.
  const db = new SqliteDatabase(path, { strict: true });
  try {
    db.run('PRAGMA busy_timeout = 5000');
    db.run('PRAGMA foreign_keys = ON');
    const current = readUserVersion(db);
    if (current > LATEST_MIGRATION) {
      throw new VigivelaError(
        'unsupported_database_version',
        `The database at ${path} has migration version ${current}, but this build of vigivela supports up to ${LATEST_MIGRATION}. Install a newer vigivela; the database was not changed.`,
        { databaseVersion: current, supportedVersion: LATEST_MIGRATION },
      );
    }
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA synchronous = FULL');
    migrate(db, current);
    return { db, before: current };
  } catch (error) {
    db.close();
    throw error;
  }
}

function migrate(db: SqliteDatabase, current: number): void {
  for (const migration of MIGRATIONS) {
    if (migration.version <= current) continue;
    transaction(db, () => {
      db.run(migration.sql);
      db.run(`PRAGMA user_version = ${migration.version}`);
    });
  }
}

// BEGIN IMMEDIATE takes the write lock up front, so a transaction never fails
// halfway through on a lock upgrade.
export function transaction<T>(db: SqliteDatabase, fn: () => T): T {
  db.run('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.run('COMMIT');
    return result;
  } catch (error) {
    if (db.inTransaction) db.run('ROLLBACK');
    throw error;
  }
}
