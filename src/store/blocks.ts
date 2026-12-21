// Storage for blocks: what stopped an order, the rungs of the ladder it went
// up and how it ended. Callers run these inside a transaction when several
// writes must land together.
import type { BlockEnding, BlockFacts, BlockKind, BlockRecord, BlockStep, DecisionCommand } from '../core/contracts.ts';
import type { Database } from './database.ts';

// A step as stored. A later occurrence of the same kind keeps in its step the facts it replaced (the block's facts just
// before it), where it changed them. They stay on record and out of sight: `steps` of a row, the public record, the
// brief and a role's request show a step without them.
export interface StoredStep extends BlockStep {
  replacedFacts?: BlockFacts;
}

// A block as stored: the public record, and what only the service uses.
export interface BlockRow extends BlockRecord {
  orderId: string;
  // The order's state version while it waits for the service to retry.
  waitVersion: number | null;
  // The block that took over when the work loop was stopped.
  supersededBy: string | null;
  // The steps as stored, with what each kept; a write of the steps starts from these.
  storedSteps: StoredStep[];
}

interface RawBlock {
  block_id: string;
  order_id: string;
  revision: number;
  kind: string;
  attempt: number | null;
  step: string;
  facts: string;
  rung: number;
  steps: string;
  opened_at: string;
  resume_at: string | null;
  wait_version: number | null;
  superseded_by: string | null;
  ended_at: string | null;
  ending: string | null;
  ended_by: string | null;
  command: string | null;
}

function toBlock(r: RawBlock): BlockRow {
  const storedSteps = JSON.parse(r.steps) as StoredStep[];
  return {
    blockId: r.block_id,
    orderId: r.order_id,
    kind: r.kind as BlockKind,
    revision: r.revision,
    attempt: r.attempt,
    step: r.step as BlockRecord['step'],
    facts: JSON.parse(r.facts) as BlockFacts,
    rung: r.rung,
    steps: storedSteps.map(({ replacedFacts: _replaced, ...step }) => step),
    storedSteps,
    openedAt: r.opened_at,
    resumeAt: r.resume_at,
    waitVersion: r.wait_version,
    supersededBy: r.superseded_by,
    endedAt: r.ended_at,
    ending: r.ending as BlockEnding | null,
    endedBy: r.ended_by,
    command: r.command as DecisionCommand | null,
  };
}

// The public record of a stored block.
export function blockRecord(row: BlockRow): BlockRecord {
  const { orderId: _orderId, waitVersion: _waitVersion, supersededBy: _supersededBy, storedSteps: _storedSteps, ...record } = row;
  return record;
}

export function insertBlock(db: Database, b: Pick<BlockRow, 'blockId' | 'orderId' | 'revision' | 'kind' | 'attempt' | 'step' | 'facts' | 'rung' | 'openedAt'> & { steps: StoredStep[] }): void {
  db.query(
    `INSERT INTO blocks (block_id, order_id, revision, kind, attempt, step, facts, rung, steps, opened_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(b.blockId, b.orderId, b.revision, b.kind, b.attempt, b.step, JSON.stringify(b.facts), b.rung, JSON.stringify(b.steps), b.openedAt);
}

// Write what a further occurrence added to an open block. `steps` are the stored steps, each with what it kept.
export function updateBlock(db: Database, b: Pick<BlockRow, 'blockId' | 'revision' | 'attempt' | 'facts' | 'rung'> & { steps: StoredStep[] }): void {
  db.query('UPDATE blocks SET revision = ?, attempt = ?, facts = ?, rung = ?, steps = ? WHERE block_id = ? AND ended_at IS NULL').run(
    b.revision,
    b.attempt,
    JSON.stringify(b.facts),
    b.rung,
    JSON.stringify(b.steps),
    b.blockId,
  );
}

// Set or clear the time at which the service retries by itself.
export function setBlockResume(db: Database, blockId: string, resumeAt: string | null, waitVersion: number | null): void {
  db.query('UPDATE blocks SET resume_at = ?, wait_version = ? WHERE block_id = ? AND ended_at IS NULL').run(resumeAt, waitVersion, blockId);
}

export function endBlock(
  db: Database,
  blockId: string,
  end: { ending: BlockEnding; by: string; command: DecisionCommand | null; supersededBy?: string | null; steps: StoredStep[]; rung: number },
  now: string,
): void {
  db.query(
    `UPDATE blocks SET ended_at = ?, ending = ?, ended_by = ?, command = ?, superseded_by = ?, steps = ?, rung = ?, resume_at = NULL, wait_version = NULL
     WHERE block_id = ? AND ended_at IS NULL`,
  ).run(now, end.ending, end.by, end.command, end.supersededBy ?? null, JSON.stringify(end.steps), end.rung, blockId);
}

export function getBlock(db: Database, blockId: string): BlockRow | undefined {
  const row = db.query<RawBlock, [string]>('SELECT * FROM blocks WHERE block_id = ?').get(blockId);
  return row ? toBlock(row) : undefined;
}

// Every block of the order, oldest first.
export function listBlocks(db: Database, orderId: string): BlockRow[] {
  return db.query<RawBlock, [string]>('SELECT * FROM blocks WHERE order_id = ? ORDER BY opened_at, rowid').all(orderId).map(toBlock);
}

export function listOpenBlocks(db: Database, orderId: string): BlockRow[] {
  return listBlocks(db, orderId).filter((b) => b.endedAt === null);
}

// Open blocks for which the service waits to retry a call.
export function listPendingResumes(db: Database): BlockRow[] {
  return db.query<RawBlock, []>('SELECT * FROM blocks WHERE ended_at IS NULL AND resume_at IS NOT NULL ORDER BY resume_at, rowid').all().map(toBlock);
}
