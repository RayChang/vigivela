import type { ContextSource, SourceSet } from '../core/contracts.ts';
import { newId, type ProjectId } from '../core/ids.ts';
import { ancestors } from '../project/resolve.ts';
import type { Database } from './database.ts';

export interface ProjectRow {
  projectId: ProjectId;
  root: string;
  allowedCapabilities: string[];
  // The command that starts the project's page: '' for a project without one, null where nobody was asked.
  page: string | null;
  createdAt: string;
  updatedAt: string;
}

interface RawProjectRow {
  project_id: string;
  root: string;
  allowed_capabilities: string;
  page_command: string | null;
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
    page: row.page_command,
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

// Every registered project, by its directory.
export function listProjects(db: Database): ProjectRow[] {
  return db.query<RawProjectRow, []>('SELECT * FROM projects ORDER BY root').all().map(toProject);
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
  // Its keys are hidden as a registered project's again (src/store/removals.ts).
  db.query('DELETE FROM hidden_keys WHERE root = ?').run(root);
}

export function touchProject(db: Database, projectId: ProjectId, now: string): void {
  db.query('UPDATE projects SET updated_at = ? WHERE project_id = ?').run(now, projectId);
}

export function setPageCommand(db: Database, projectId: ProjectId, command: string): void {
  db.query('UPDATE projects SET page_command = ? WHERE project_id = ?').run(command, projectId);
}

// The sources in force for a project: its latest set (project_source_sets), or, for a project none was added to since
// migration 26, the sources accepted before it (project_sources). Ordered as the table read them: by kind, then path.
export function getSources(db: Database, projectId: ProjectId): SourceSet {
  const latest = db
    .query<{ sources: string }, [string]>('SELECT sources FROM project_source_sets WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  if (latest) return ordered(JSON.parse(latest.sources) as SourceSet);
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

// Compare as SQLite's ORDER BY compares text, so that a set reads as the rows of project_sources did.
const byText = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

// A set with each source as the rows of project_sources held it, and nothing more.
function shaped(set: SourceSet): SourceSet {
  return {
    contextSources: set.contextSources.map((s) => ({ kind: s.kind, path: s.path, digest: s.digest, origin: s.origin })),
    skills: set.skills.map((s) => ({ kind: s.kind, name: s.name, path: s.path, digest: s.digest, origin: s.origin })),
    ...(set.leftOut?.length ? { leftOut: [...set.leftOut] } : {}),
  };
}

function ordered(set: SourceSet): SourceSet {
  const shown = shaped(set);
  return {
    contextSources: shown.contextSources.sort((a, b) => byText(a.kind, b.kind) || byText(a.path, b.path)),
    skills: shown.skills.sort((a, b) => byText(a.path, b.path)),
    ...(shown.leftOut ? { leftOut: shown.leftOut.sort(byText) } : {}),
  };
}

// A set of sources a person accepted, with the act of the journal that accepted it.
export interface SourceSetRecord {
  setId: string;
  projectId: ProjectId;
  actId: string | null;
  sources: SourceSet;
  acceptedAt: string;
}

// Every set accepted for a project since migration 26, oldest first, each as it was accepted.
export function listSourceSets(db: Database, projectId: string): SourceSetRecord[] {
  return db
    .query<{ set_id: string; project_id: string; act_id: string | null; sources: string; accepted_at: string }, [string]>(
      'SELECT * FROM project_source_sets WHERE project_id = ? ORDER BY rowid',
    )
    .all(projectId)
    .map((r) => ({
      setId: r.set_id,
      projectId: r.project_id as ProjectId,
      actId: r.act_id,
      // Written by the service from a validated set.
      sources: JSON.parse(r.sources) as SourceSet,
      acceptedAt: r.accepted_at,
    }));
}

// An accepting init: the set accepted is added, with its act (whose entry is written first, in the same transaction),
// and is in force from then on. The sets before it stay as they were.
export function replaceSources(db: Database, projectId: ProjectId, set: SourceSet, now: string, actId: string | null = null): void {
  const kept = shaped(set);
  db.query('INSERT INTO project_source_sets (set_id, project_id, act_id, sources, accepted_at) VALUES (?, ?, ?, ?, ?)').run(
    newId('src'),
    projectId,
    actId,
    JSON.stringify(kept),
    now,
  );
}
