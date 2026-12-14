// Storage for the sampled audit: the orders marked for a person to look at.
import { AUDIT_FINDINGS, SCHEMA_VERSION, type Audit, type AuditFinding } from '../core/contracts.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

interface RawAudit {
  order_id: string;
  project_id: string;
  count: number;
  marked_at: string;
  looked_at: string | null;
  finding: string | null;
}

function toAudit(r: RawAudit): Audit {
  const finding = r.finding === null ? null : (AUDIT_FINDINGS.find((f) => f === r.finding) ?? null);
  if (r.finding !== null && finding === null) throw new Error(`The audit of ${r.order_id} has an unknown finding "${r.finding}".`);
  return {
    schemaVersion: SCHEMA_VERSION,
    orderId: r.order_id as OrderId,
    projectId: r.project_id as ProjectId,
    count: r.count,
    markedAt: r.marked_at,
    lookedAt: r.looked_at,
    finding,
  };
}

// Orders of the project that closed as succeeded with no person judging a
// criterion of the final review (the newest review of the order). Call after
// the order has closed to have it counted.
export function countUnjudgedOrders(db: Database, projectId: string): number {
  return (
    db
      .query<{ n: number }, [string]>(
        `SELECT COUNT(*) AS n FROM orders o
         WHERE o.project_id = ? AND o.state = 'closed' AND o.outcome = 'succeeded'
           AND NOT EXISTS (
             SELECT 1 FROM criterion_results c
             WHERE c.reviewer LIKE 'person:%'
               AND c.review_id = (SELECT r.review_id FROM reviews r WHERE r.order_id = o.order_id ORDER BY r.revision DESC, r.sequence DESC LIMIT 1)
           )`,
      )
      .get(projectId)?.n ?? 0
  );
}

export function insertAudit(db: Database, a: Pick<Audit, 'orderId' | 'projectId' | 'count' | 'markedAt'>): void {
  db.query('INSERT INTO audits (order_id, project_id, count, marked_at) VALUES (?, ?, ?, ?)').run(a.orderId, a.projectId, a.count, a.markedAt);
}

export function getAudit(db: Database, orderId: string): Audit | undefined {
  const row = db.query<RawAudit, [string]>('SELECT * FROM audits WHERE order_id = ?').get(orderId);
  return row ? toAudit(row) : undefined;
}

// The project's marked orders nobody looked at, oldest first.
export function listOpenAudits(db: Database, projectId: string): Audit[] {
  return db.query<RawAudit, [string]>('SELECT * FROM audits WHERE project_id = ? AND looked_at IS NULL ORDER BY rowid').all(projectId).map(toAudit);
}

// Record a look. `replaceNothing` lets a finding replace `nothing`; otherwise
// a look already recorded stays. Returns whether the record changed.
export function recordLook(db: Database, orderId: string, finding: AuditFinding, now: string, replaceNothing: boolean): boolean {
  const result = db
    .query(`UPDATE audits SET looked_at = ?, finding = ? WHERE order_id = ? AND (finding IS NULL${replaceNothing ? " OR finding = 'nothing'" : ''})`)
    .run(now, finding, orderId);
  return result.changes > 0;
}
