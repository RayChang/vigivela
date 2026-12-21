// Block records: what stopped an order, what was tried on each rung of the
// ladder and how it ended. They observe the order; they decide nothing. Every
// function here is called inside the transaction that changes the order.
import type { BlockEnding, BlockFacts, BlockKind, BlockPath, BlockRecord, BlockStep, DecisionCommand } from '../core/contracts.ts';
import { newId } from '../core/ids.ts';
import { endBlock, getBlock, insertBlock, listOpenBlocks, updateBlock, type BlockRow, type StoredStep } from '../store/blocks.ts';
import type { Database } from '../store/database.ts';

// Blocks of the work loop: the order keeps working while they are open (the
// worker is told and tries again). Once such a block reached a person, and for
// every other kind, the order waits on the block.
export const WORK_LOOP_KINDS: readonly BlockKind[] = ['out_of_scope', 'protected'];

export function isWorkLoop(block: Pick<BlockRecord, 'kind' | 'rung'>): boolean {
  return WORK_LOOP_KINDS.includes(block.kind) && block.rung < 4;
}

export function facts(detail: string, more: Partial<Omit<BlockFacts, 'detail'>> = {}): BlockFacts {
  return { detail, paths: [], criteria: [], cause: null, category: null, questionId: null, condition: null, ...more };
}

// What a further occurrence adds to the facts of an open block: the latest
// sentence and values, and every path and criterion seen so far. Whether the
// cause passes by itself is said of the latest occurrence alone.
function mergeFacts(before: BlockFacts, now: BlockFacts): BlockFacts {
  const paths = new Map<string, BlockPath>();
  for (const p of [...before.paths, ...now.paths]) paths.set(`${p.change}:${p.path}`, p);
  return {
    detail: now.detail,
    paths: [...paths.values()],
    criteria: [...new Set([...before.criteria, ...now.criteria])],
    cause: now.cause ?? before.cause,
    category: now.category ?? before.category,
    questionId: now.questionId ?? before.questionId,
    condition: now.condition ?? before.condition,
    ...(now.passes ? { passes: now.passes } : {}),
  };
}

// Whether two sets of facts say the same: as stored, they are JSON.
function sameFacts(a: BlockFacts, b: BlockFacts): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface BlockInput {
  kind: BlockKind;
  // The attempt it arose in (its number within the revision and step), if any.
  attempt: number | null;
  step: BlockRecord['step'];
  facts: BlockFacts;
  // The rung this occurrence is on, and what happens there.
  rung: number;
  what: string;
  // How many refused tries in a row the step stands for (see BlockStep).
  tries?: number;
}

// Record a block. A block of the same kind that is still open for the order is
// the same block: this occurrence is added to it as a further step, which keeps
// the facts it replaced where it changed them. Of a row of tries at a limit the
// block keeps the first step and the last.
export function openBlock(db: Database, order: { orderId: string; revision: number }, input: BlockInput, now: string): BlockRow {
  const step: BlockStep = { rung: input.rung, at: now, what: input.what, ...(input.tries === undefined ? {} : { tries: input.tries }) };
  const open = listOpenBlocks(db, order.orderId).find((b) => b.kind === input.kind);
  const blockId = open?.blockId ?? newId('blk');
  const replaced = input.tries !== undefined && open?.steps.at(-1)?.tries !== undefined && open.steps.at(-2)?.tries !== undefined;
  if (open) {
    const merged = mergeFacts(open.facts, input.facts);
    const kept: StoredStep = sameFacts(open.facts, merged) ? step : { ...step, replacedFacts: open.facts };
    updateBlock(db, {
      blockId,
      revision: order.revision,
      attempt: input.attempt ?? open.attempt,
      facts: merged,
      rung: Math.max(open.rung, input.rung),
      steps: [...(replaced ? open.storedSteps.slice(0, -1) : open.storedSteps), kept],
    });
  } else {
    insertBlock(db, { blockId, orderId: order.orderId, revision: order.revision, kind: input.kind, attempt: input.attempt, step: input.step, facts: input.facts, rung: input.rung, steps: [step], openedAt: now });
  }
  const stored = getBlock(db, blockId);
  if (!stored) throw new Error(`Block ${blockId} was not stored.`);
  return stored;
}

// Add a step to an open block without changing what it is about.
export function addBlockStep(db: Database, block: BlockRow, rung: number, what: string, now: string): void {
  updateBlock(db, { blockId: block.blockId, revision: block.revision, attempt: block.attempt, facts: block.facts, rung: Math.max(block.rung, rung), steps: [...block.storedSteps, { rung, at: now, what }] });
}

export interface BlockEnd {
  ending: BlockEnding;
  // Who ended it: the service, the reviewer or a person.
  by: string;
  command?: DecisionCommand | null;
  what: string;
  supersededBy?: string;
}

// End the open blocks of the order that `which` selects. A person's decision
// is the last rung, so it is recorded as one. Returns how many were ended.
export function endBlocks(db: Database, orderId: string, which: (block: BlockRow) => boolean, end: BlockEnd, now: string): number {
  const ended = listOpenBlocks(db, orderId).filter(which);
  for (const block of ended) {
    const rung = end.ending === 'person' ? 4 : block.rung;
    endBlock(
      db,
      block.blockId,
      { ending: end.ending, by: end.by, command: end.command ?? null, supersededBy: end.supersededBy ?? null, rung: Math.max(block.rung, rung), steps: [...block.storedSteps, { rung, at: now, what: end.what }] },
      now,
    );
  }
  return ended.length;
}

// A block that stops the work loop takes over from the blocks the loop was
// working on: they end here, and the brief of the new block lists what they tried.
export function supersedeWorkLoop(db: Database, orderId: string, by: BlockRow, now: string): void {
  endBlocks(
    db,
    orderId,
    (b) => isWorkLoop(b) && b.blockId !== by.blockId,
    { ending: 'superseded', by: 'service', what: `The work was stopped (${by.kind}); block ${by.blockId} carries on from here.`, supersededBy: by.blockId },
    now,
  );
}
