import type { ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

// Recorded responses for client request IDs, so a retried submission returns the
// original result instead of creating a second order.
export interface RecordedRequest {
  operation: string;
  paramsDigest: string;
  response: string;
}

export function findRequest(db: Database, projectId: ProjectId, requestId: string): RecordedRequest | undefined {
  const row = db
    .query<{ operation: string; params_digest: string; response: string }, [string, string]>(
      'SELECT operation, params_digest, response FROM client_requests WHERE project_id = ? AND request_id = ?',
    )
    .get(projectId, requestId);
  return row ? { operation: row.operation, paramsDigest: row.params_digest, response: row.response } : undefined;
}

export function recordRequest(
  db: Database,
  projectId: ProjectId,
  requestId: string,
  operation: string,
  paramsDigest: string,
  response: string,
  now: string,
): void {
  db.query(
    `INSERT INTO client_requests (project_id, request_id, operation, params_digest, response, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(projectId, requestId, operation, paramsDigest, response, now);
}
