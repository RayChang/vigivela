// For tests that fake records as an older version, or an older day, would have left them. Since migration 26 an event
// of an order is never changed in place (two triggers on order_events). A test that rewrites events drops the two
// triggers, writes and makes them again in one transaction, so that they are never missing outside it, and then checks
// that both stand again. The service never does this: its events are only added to.
import { Database } from 'bun:sqlite';

export const EVENT_GUARDS = ['order_events_are_not_deleted', 'order_events_are_not_changed'] as const;

function guardsOf(db: Database): Map<string, string> {
  const rows = db.query<{ name: string; sql: string }, []>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'order_events'").all();
  return new Map(rows.map((r) => [r.name, r.sql]));
}

// Run one statement that changes events, with the database's service stopped.
export function rewriteEvents(dbPath: string, sql: string, ...values: (string | number)[]): void {
  const db = new Database(dbPath);
  try {
    const before = guardsOf(db);
    const missing = EVENT_GUARDS.filter((name) => !before.has(name));
    if (missing.length > 0) throw new Error(`The guards of order_events are not there before the write: ${missing.join(', ')}.`);
    db.run('BEGIN IMMEDIATE');
    try {
      for (const name of EVENT_GUARDS) db.run(`DROP TRIGGER ${name}`);
      db.query(sql).run(...values);
      for (const name of EVENT_GUARDS) db.run(before.get(name) ?? '');
      db.run('COMMIT');
    } catch (error) {
      db.run('ROLLBACK');
      throw error;
    }
    const after = guardsOf(db);
    const gone = EVENT_GUARDS.filter((name) => after.get(name) !== before.get(name));
    if (gone.length > 0) throw new Error(`The guards of order_events do not stand again after the write: ${gone.join(', ')}.`);
  } finally {
    db.close();
  }
}
