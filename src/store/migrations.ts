// Database migrations, applied in order and tracked with SQLite's user_version.
// A migration that has shipped is immutable: add a new one instead.
// The order states listed here match ORDER_STATES in core/contracts.ts.

export interface Migration {
  version: number;
  sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    sql: `
      CREATE TABLE projects (
        project_id TEXT PRIMARY KEY,
        root TEXT NOT NULL UNIQUE,
        executor TEXT,
        allowed_capabilities TEXT NOT NULL DEFAULT '[]',
        budget TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE project_sources (
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        kind TEXT NOT NULL CHECK (kind IN ('instructions', 'knowledge', 'skill')),
        path TEXT NOT NULL,
        name TEXT,
        digest TEXT NOT NULL,
        origin TEXT NOT NULL CHECK (origin IN ('discovered', 'added')),
        confirmed_at TEXT NOT NULL,
        PRIMARY KEY (project_id, path)
      );

      CREATE TABLE orders (
        order_id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        revision INTEGER NOT NULL CHECK (revision >= 1),
        state_version INTEGER NOT NULL CHECK (state_version >= 1),
        state TEXT NOT NULL CHECK (state IN (
          'received', 'draft', 'waiting_for_person', 'queued', 'running', 'review',
          'waiting_for_executor', 'waiting_for_retry', 'blocked', 'closed'
        )),
        source_kind TEXT NOT NULL,
        source_interface TEXT NOT NULL,
        requester TEXT,
        original_request TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX orders_by_project ON orders (project_id, created_at);

      CREATE TABLE client_requests (
        project_id TEXT NOT NULL REFERENCES projects(project_id),
        request_id TEXT NOT NULL,
        operation TEXT NOT NULL,
        params_digest TEXT NOT NULL,
        response TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (project_id, request_id)
      );
    `,
  },
];

export const LATEST_MIGRATION: number = MIGRATIONS.at(-1)?.version ?? 0;
