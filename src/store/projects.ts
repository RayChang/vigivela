import type { ContextSource, ProjectSource, SourceSet } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import { ancestors } from '../project/resolve.ts';
import type { Database } from './database.ts';

export interface ProjectRow {
  projectId: ProjectId;
  root: string;
  allowedCapabilities: string[];
  createdAt: string;
  updatedAt: string;
}

interface RawProjectRow {
  project_id: string;
  root: string;
  allowed_capabilities: string;
  created_at: string;
  updated_at: string;
}

interface RawSourceRow {
  kind: string;
  path: string;
  name: string | null;
  digest: string;
  origin: string;
}

function toProject(row: RawProjectRow): ProjectRow {
  return {
    projectId: row.project_id as ProjectId,
    root: row.root,
    allowedCapabilities: JSON.parse(row.allowed_capabilities) as string[],
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function byRoot(db: Database) {
  return db.query<RawProjectRow, [string]>('SELECT * FROM projects WHERE root = ?');
}

export function findProjectByRoot(db: Database, root: string): ProjectRow | undefined {
  const row = byRoot(db).get(root);
  return row ? toProject(row) : undefined;
}

// The nearest registered root that contains dir (dir itself included).
export function findEnclosingProject(db: Database, dir: string): ProjectRow | undefined {
  const stmt = byRoot(db);
  for (const candidate of ancestors(dir)) {
    const row = stmt.get(candidate);
    if (row) return toProject(row);
  }
  return undefined;
}

// The root of every registered project.
export function projectRoots(db: Database): string[] {
  return db.query<{ root: string }, []>('SELECT root FROM projects ORDER BY root').all().map((row) => row.root);
}

export function getProjectById(db: Database, projectId: string): ProjectRow | undefined {
  const row = db.query<RawProjectRow, [string]>('SELECT * FROM projects WHERE project_id = ?').get(projectId);
  return row ? toProject(row) : undefined;
}

export function insertProject(db: Database, projectId: ProjectId, root: string, now: string): void {
  db.query('INSERT INTO projects (project_id, root, created_at, updated_at) VALUES (?, ?, ?, ?)').run(
    projectId,
    root,
    now,
    now,
  );
}

export function touchProject(db: Database, projectId: ProjectId, now: string): void {
  db.query('UPDATE projects SET updated_at = ? WHERE project_id = ?').run(now, projectId);
}

export function getSources(db: Database, projectId: ProjectId): SourceSet {
  const rows = db
    .query<RawSourceRow, [string]>(
      'SELECT kind, path, name, digest, origin FROM project_sources WHERE project_id = ? ORDER BY kind, path',
    )
    .all(projectId);
  const set: SourceSet = { contextSources: [], skills: [] };
  for (const row of rows) {
    const origin = row.origin === 'added' ? 'added' : 'discovered';
    if (row.kind === 'skill') {
      set.skills.push({ kind: 'skill', name: row.name ?? row.path, path: row.path, digest: row.digest, origin });
    } else {
      const kind: ContextSource['kind'] = row.kind === 'instructions' ? 'instructions' : 'knowledge';
      set.contextSources.push({ kind, path: row.path, digest: row.digest, origin });
    }
  }
  return set;
}

export function replaceSources(db: Database, projectId: ProjectId, set: SourceSet, now: string): void {
  db.query('DELETE FROM project_sources WHERE project_id = ?').run(projectId);
  const insert = db.query(
    'INSERT INTO project_sources (project_id, kind, path, name, digest, origin, confirmed_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  const all: ProjectSource[] = [...set.contextSources, ...set.skills];
  for (const source of all) {
    const name = source.kind === 'skill' ? source.name : null;
    insert.run(projectId, source.kind, source.path, name, source.digest, source.origin, now);
  }
}
