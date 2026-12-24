// Storage for a series of orders: orders that build on each other, with their places. What follows from it is decided in
// engine/series.ts.
import type { ProjectRemote, SeriesPlaceView } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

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
  place: number;
  // The owner wants to see how far the series is once this order has passed.
  lookAfter: boolean;
  // When the order's result had passed and was committed, for the next one to start from.
  joinedAt: string | null;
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

const toPlace = (r: RawPlace): SeriesPlace => ({ seriesId: r.series_id, orderId: r.order_id, place: r.place, lookAfter: r.look_after === 1, joinedAt: r.joined_at, passedAt: r.passed_at });

export function insertSeries(db: Database, s: SeriesRow): void {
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

// Put an order at a place; those from there on move back by one. Call inside transaction().
export function insertPlace(db: Database, p: Pick<SeriesPlace, 'seriesId' | 'orderId' | 'place' | 'lookAfter'>): void {
  db.query('UPDATE series_orders SET place = place + 1 WHERE series_id = ? AND place >= ?').run(p.seriesId, p.place);
  db.query('INSERT INTO series_orders (order_id, series_id, place, look_after) VALUES (?, ?, ?, ?)').run(p.orderId, p.seriesId, p.place, p.lookAfter ? 1 : 0);
}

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
  return row ? toPlace(row) : undefined;
}

export function placesOf(db: Database, seriesId: string): SeriesPlace[] {
  return db.query<RawPlace, [string]>('SELECT * FROM series_orders WHERE series_id = ? ORDER BY place').all(seriesId).map(toPlace);
}

// An order's place as it is shown beside the order; nothing for an order by itself.
export function withSeries(db: Database, orderId: string): { series?: SeriesPlaceView } {
  const place = placeInSeries(db, orderId);
  const series = place && getSeries(db, place.seriesId);
  return place && series ? { series: { seriesId: series.seriesId, title: series.title, place: place.place, of: placesOf(db, series.seriesId).length } } : {};
}

export const markJoined = (db: Database, orderId: string, at: string): void => void db.query('UPDATE series_orders SET joined_at = ? WHERE order_id = ? AND joined_at IS NULL').run(at, orderId);

export const markPassed = (db: Database, orderId: string, at: string): void => void db.query('UPDATE series_orders SET passed_at = ? WHERE order_id = ? AND passed_at IS NULL').run(at, orderId);
