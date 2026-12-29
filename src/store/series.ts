// Storage for a series of orders: the orders of one feature, and which of them depend on which. What follows from it is
// decided in engine/series.ts.
import type { ProjectRemote, SeriesPlaceView } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';
import { stillThere } from './removals.ts';

export interface SeriesRow {
  seriesId: string;
  projectId: ProjectId;
  title: string;
  requester: string | null;
  // The name its results are sent under, all on one branch.
  branch: string;
  mainLine: string;
  // Where that branch is sent; null where results stay on this machine.
  remote: ProjectRemote | null;
  createdAt: string;
}

export interface SeriesPlace {
  seriesId: string;
  orderId: string;
  // The number it is called by. It says nothing about when the order is worked.
  place: number;
  // The orders that have to be done before it can begin.
  after: string[];
  // The owner wants to see how far the series is once this order has passed.
  lookAfter: boolean;
  // When the order's result had passed and was committed at the end of the series' line of results.
  joinedAt: string | null;
  // The number of its result in that line, also where it found everything there and changed nothing; null until then.
  line: number | null;
  // The last number of the line that its own work stands on; 0 for the main line.
  upto: number;
  // When the owner had the series go on past the order.
  passedAt: string | null;
}

interface RawSeries {
  series_id: string;
  project_id: string;
  title: string;
  requester: string | null;
  branch: string;
  main_line: string;
  remote: string | null;
  created_at: string;
}

interface RawPlace {
  series_id: string;
  order_id: string;
  place: number;
  look_after: number;
  joined_at: string | null;
  line: number | null;
  upto: number;
  passed_at: string | null;
}

const toSeries = (r: RawSeries): SeriesRow => ({
  seriesId: r.series_id,
  projectId: r.project_id as ProjectId,
  title: r.title,
  requester: r.requester,
  branch: r.branch,
  mainLine: r.main_line,
  remote: r.remote === null ? null : (JSON.parse(r.remote) as ProjectRemote),
  createdAt: r.created_at,
});

const toPlace = (db: Database, r: RawPlace): SeriesPlace => ({
  seriesId: r.series_id,
  orderId: r.order_id,
  place: r.place,
  after: db.query<{ after_id: string }, [string]>('SELECT a.after_id FROM series_after a JOIN series_orders o ON o.order_id = a.after_id WHERE a.order_id = ? ORDER BY o.place').all(r.order_id).map((a) => a.after_id),
  lookAfter: r.look_after === 1,
  joinedAt: r.joined_at,
  line: r.line,
  upto: r.upto,
  passedAt: r.passed_at,
});

export function insertSeries(db: Database, s: SeriesRow): void {
  stillThere(db, s.projectId);
  db.query('INSERT INTO series (series_id, project_id, title, requester, branch, main_line, remote, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    s.seriesId,
    s.projectId,
    s.title,
    s.requester,
    s.branch,
    s.mainLine,
    s.remote === null ? null : JSON.stringify(s.remote),
    s.createdAt,
  );
}

// Put an order into a series. What it depends on is there already. Call inside transaction().
export function insertPlace(db: Database, p: Pick<SeriesPlace, 'seriesId' | 'orderId' | 'place' | 'after' | 'lookAfter'>): void {
  db.query('INSERT INTO series_orders (order_id, series_id, place, look_after) VALUES (?, ?, ?, ?)').run(p.orderId, p.seriesId, p.place, p.lookAfter ? 1 : 0);
  for (const after of p.after) insertAfter(db, p.orderId, after);
}

export const insertAfter = (db: Database, orderId: string, afterId: string): void => void db.query('INSERT OR IGNORE INTO series_after (order_id, after_id) VALUES (?, ?)').run(orderId, afterId);

export function getSeries(db: Database, seriesId: string): SeriesRow | undefined {
  const row = db.query<RawSeries, [string]>('SELECT * FROM series WHERE series_id = ?').get(seriesId);
  return row ? toSeries(row) : undefined;
}

// Newest first.
export function listSeries(db: Database, projectId: string): SeriesRow[] {
  return db.query<RawSeries, [string]>('SELECT * FROM series WHERE project_id = ? ORDER BY created_at DESC, rowid DESC').all(projectId).map(toSeries);
}

// The place of an order; undefined for one of no series.
export function placeInSeries(db: Database, orderId: string): SeriesPlace | undefined {
  const row = db.query<RawPlace, [string]>('SELECT * FROM series_orders WHERE order_id = ?').get(orderId);
  return row ? toPlace(db, row) : undefined;
}

export function placesOf(db: Database, seriesId: string): SeriesPlace[] {
  return db.query<RawPlace, [string]>('SELECT * FROM series_orders WHERE series_id = ? ORDER BY place').all(seriesId).map((r) => toPlace(db, r));
}

// An order's place as it is shown beside the order; nothing for an order by itself.
export function withSeries(db: Database, orderId: string): { series?: SeriesPlaceView } {
  const place = placeInSeries(db, orderId);
  const series = place && getSeries(db, place.seriesId);
  return place && series ? { series: { seriesId: series.seriesId, title: series.title, place: place.place, of: placesOf(db, series.seriesId).length } } : {};
}

// The work of an order stands on the line of results up to there.
export const markUpto = (db: Database, orderId: string, upto: number): void => void db.query('UPDATE series_orders SET upto = ? WHERE order_id = ?').run(upto, orderId);

// The result of an order takes the next number of the line; `joinedAt` null where it changed nothing. Call inside transaction().
export const markInLine = (db: Database, orderId: string, joinedAt: string | null): void =>
  void db
    .query('UPDATE series_orders SET joined_at = ?, line = (SELECT COALESCE(MAX(o.line), 0) + 1 FROM series_orders o WHERE o.series_id = series_orders.series_id) WHERE order_id = ? AND line IS NULL')
    .run(joinedAt, orderId);

export const markPassed = (db: Database, orderId: string, at: string): void => void db.query('UPDATE series_orders SET passed_at = ? WHERE order_id = ? AND passed_at IS NULL').run(at, orderId);
