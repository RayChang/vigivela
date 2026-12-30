// Claims: the right of one worker to carry out one step of an order.
//
// claimStep() is the only way work starts. In one transaction it checks the
// state version, the approved revision, the grant for that revision, the
// capabilities, the attempt and token limits, and that no other claim is
// active; then it records the claim (with a fence higher than any before it),
// the attempt, and the queued → running transition. A check that fails for a
// reason a person must resolve blocks the order with that reason.
//
// checkWriteClaim() fences writes: only the active claim with the highest
// fence, on a running order whose grant still stands, may publish.
import type { Authorization, Budget, ContextVersion, DecisionCommand, OrderState } from '../core/contracts.ts';
import type { WaitingCause } from '../core/causes.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import { masked } from '../executor/masking.ts';
import type { Database } from '../store/database.ts';
import { getAttempt, getRevision, insertAttempt, listAttempts, listEvents, listOrderAttempts, listUsage, type AttemptRow } from '../store/engine.ts';
import {
  activeAuthorization,
  activeClaim,
  getClaim,
  insertClaim,
  listReviews,
  nextFence,
  type ClaimRow,
} from '../store/execution.ts';
import type { OrderRow } from '../store/orders.ts';
import { facts, openBlock, supersedeWorkLoop, type BlockInput } from './blocks.ts';
import { otherModelsEnded, usesNoAttempt } from './limit-wait.ts';
import { loadOrder, staleState, transition } from './transitions.ts';
import { summarizeUsage } from './usage.ts';

export const SERVICE_ACTOR = 'service';

export interface ExecutorIdentity {
  name: string;
  version: string;
  capabilities: readonly string[];
}

// How many times a worker may ask for another agreement at no cost to the attempts of the order, and how many questions it
// may ask. Those after them count, so that a worker that only asks comes to an end. The worker is told of the first and
// not of the second: it should decide what it can decide.
const FREE_REQUESTS = 3;
const FREE_QUESTIONS = 3;

// The execute attempts of an order, by whether each counts against the attempt limit. The limit holds across every
// revision (an approved change does not reset it). Not counted: an attempt cut short by a restart and rerun, one that met
// a used-up quota, one that asked for another agreement and handed nothing in, whatever became of the request, one that
// ended in a question, whoever answers it, the one that ended a lighter model's try, and one whose stronger model was not to
// be had.
function countAttempts(db: Database, orderId: string): { used: number; refused: number; asked: number; questions: number; lighter: number; stronger: number } {
  const events = listEvents(db, orderId);
  const ended = otherModelsEnded(events);
  const lighter = new Set(ended.flatMap((e) => (e.use === 'lighter' ? [e.attemptId] : [])));
  const stronger = new Set(ended.flatMap((e) => (e.use === 'stronger' ? [e.callId] : [])));
  const handedIn = new Set(events.flatMap((e) => (e.kind === 'submitted' ? [(e.payload as { attemptId?: string } | null)?.attemptId] : [])));
  const n = { used: 0, refused: 0, asked: 0, questions: 0, lighter: 0, stronger: 0 };
  for (const a of listOrderAttempts(db, orderId, 'execute')) {
    if (lighter.has(a.attemptId)) n.lighter += 1;
    else if (stronger.has(a.attemptId)) n.stronger += 1;
    else if (usesNoAttempt(a)) n.refused += a.outcome === 'interrupted' ? 0 : 1;
    else if (n.asked < FREE_REQUESTS && a.response?.kind === 'result' && a.response.proposal && !handedIn.has(a.attemptId)) n.asked += 1;
    else if (n.questions < FREE_QUESTIONS && a.response?.kind === 'needsDecision') n.questions += 1;
    else n.used += 1;
  }
  return n;
}

export const attemptsUsed = (db: Database, orderId: string): number => countAttempts(db, orderId).used;

// Where the limit is told, so are the attempts that do not count.
function notCounted(db: Database, orderId: string): string {
  const { refused, asked, questions, lighter, stronger } = countAttempts(db, orderId);
  return [
    refused === 0 ? '' : refused === 1 ? ' 1 try that a used-up quota refused is not counted.' : ` ${refused} tries that a used-up quota refused are not counted.`,
    asked === 0 ? '' : asked === 1 ? ' 1 request to change the agreement is not counted.' : ` ${asked} requests to change the agreement are not counted.`,
    questions === 0 ? '' : questions === 1 ? ' 1 question asked during work is not counted.' : ` ${questions} questions asked during work are not counted.`,
    lighter === 0 ? '' : ' The try of a lighter model is not counted.',
    stronger === 0 ? '' : ' The call for a stronger model that was not to be had is not counted.',
  ].join('');
}

export interface Limits {
  attemptsLeft: number;
  tokensLeft: number | null;
  // Why no further attempt may start, or null.
  exhausted: string | null;
}

// What is left of a token limit of an order, by everything recorded for it: the one place that says in which unit an
// order's limit is counted. Requests of unknown size cannot be counted.
function leftOf(db: Database, orderId: string, limit: number): { left: number; used: number } {
  const used = summarizeUsage(listUsage(db, orderId)).knownTokens;
  return { left: Math.max(0, limit - used), used };
}

// The token limit of an order that has no approval yet, for the intake and the review of the draft.
export interface LimitBeforeApproval {
  limit: number;
  used: number;
  left: number;
  // Whose limit it is: the draft's on record, or the one the executor was chosen with.
  from: 'draft' | 'executor';
}

// The limit the proposal will carry (see toResponse): the draft's where it has a budget, otherwise the one the owner chose
// the executor with. Null where nothing limits the call: no limit was set, or the executor does not keep to one before an
// approval (it names no `chosenBudget`).
export function limitBeforeApproval(db: Database, order: Pick<OrderRow, 'orderId' | 'revision'>, chosen: Budget | undefined): LimitBeforeApproval | null {
  if (chosen === undefined) return null;
  const draft = getRevision(db, order.orderId, order.revision)?.workOrder?.budget ?? null;
  const limit = (draft ?? chosen).maxTokens;
  return limit === null ? null : { limit, ...leftOf(db, order.orderId, limit), from: draft === null ? 'executor' : 'draft' };
}

// The same words wherever a limit that is used up is told.
export const limitUsedUp = (tokens: LimitBeforeApproval): string => `The token limit of ${tokens.limit} is used up (${tokens.used} tokens recorded)`;

export function remainingLimits(db: Database, orderId: string, grant: Authorization): Limits {
  const used = attemptsUsed(db, orderId);
  const attemptsLeft = Math.max(0, grant.limits.maxAttempts - used);
  const tokens = grant.limits.maxTokens === null ? null : leftOf(db, orderId, grant.limits.maxTokens);
  const tokensLeft = tokens?.left ?? null;
  let exhausted: string | null = null;
  if (attemptsLeft === 0) exhausted = `The attempt limit of ${grant.limits.maxAttempts} is used up.${notCounted(db, orderId)}`;
  else if (tokens?.left === 0) exhausted = `The token budget of ${grant.limits.maxTokens} is used up (${tokens.used} tokens recorded).`;
  return { attemptsLeft, tokensLeft, exhausted };
}

// What the owner can do about an order whose limits are used up. More attempts can be given; more tokens cannot, so
// where those ran out the order can only be closed.
export const limitCommands = (limits: Limits): DecisionCommand[] => (limits.attemptsLeft === 0 && limits.tokensLeft !== 0 ? ['retry', 'fail', 'cancel'] : ['fail', 'cancel']);

// The block record of an order stopped because the attempts or tokens of its
// agreement are used up. `what` is the one step of the rung it is on: a person's
// unless the caller says why it is not (see the extension of a budget by rule).
export function limitsBlock(limits: Limits, criteria: string[] = [], what = 'The budget of the agreement is used up. A person decides.'): BlockInput {
  return {
    kind: 'limits',
    attempt: null,
    step: 'execute',
    facts: facts(limits.exhausted ?? 'The limits of the agreement are used up.', { cause: limits.attemptsLeft === 0 ? 'attempts' : 'tokens', criteria }),
    rung: 4,
    what,
  };
}

// Blocks that end the work loop: they take over from the blocks the loop was working on.
const STOPS_THE_LOOP: readonly string[] = ['no_progress', 'rounds', 'limits'];

// Put an order in blocked with a reason, the step to resume and the commands
// that resolve it. Ends any active claim. `block` records it as a block of
// one of the known kinds. Call inside transaction().
export function blockOrder(
  db: Database,
  row: OrderRow,
  input: { kind: WaitingCause; reason: string; step: string; commands: DecisionCommand[]; actor?: string; payload?: unknown; from?: OrderState[]; block?: BlockInput },
  now: string,
): OrderRow {
  if (activeClaim(db, row.orderId)) {
    db.query("UPDATE claims SET status = 'released', ended_at = ? WHERE order_id = ? AND status = 'active'").run(now, row.orderId);
  }
  if (input.block) {
    const block = openBlock(db, row, input.block, now);
    if (STOPS_THE_LOOP.includes(block.kind)) supersedeWorkLoop(db, row.orderId, block, now);
  }
  return transition(
    db,
    {
      orderId: row.orderId,
      expectedVersion: row.stateVersion,
      from: input.from ?? [row.state],
      to: 'blocked',
      kind: input.kind,
      actor: input.actor ?? SERVICE_ACTOR,
      reason: input.reason,
      payload: input.payload,
      pendingDecision: { kind: 'resolve_block', reason: input.reason, commands: input.commands },
      waiting: { cause: input.kind, detail: input.reason },
      step: input.step,
    },
    now,
  );
}

// An error inside the service that a second try met again: the cause the order waits on, and its one sentence.
export const SERVICE_ERROR = 'service_error';
const STOPPED: Record<'intake' | 'execute' | 'review', string> = { intake: 'the drafting of the work order', execute: 'the work', review: 'the review of the result' };
const MAX_ERROR_TEXT = 300;

// The error's first line only, with keys and addresses masked: the service's log has the rest.
export function serviceErrorReason(step: 'intake' | 'execute' | 'review', error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  const line = masked(text.trim().split('\n')[0]?.trim() ?? '');
  const shown = line.length > MAX_ERROR_TEXT ? `${line.slice(0, MAX_ERROR_TEXT)}…` : line;
  return `An error inside Vigivela stopped ${STOPPED[step]} twice${shown === '' ? '' : ` (${shown})`}. The service's log has the particulars.`;
}

export type ClaimOutcome =
  | { kind: 'claimed'; row: OrderRow; claim: ClaimRow; attempt: AttemptRow; grant: Authorization; limits: Limits }
  | { kind: 'blocked'; row: OrderRow };

// Call inside transaction().
export function claimStep(
  db: Database,
  input: { orderId: string; expectedVersion: number; worker: string; executor: ExecutorIdentity; contextVersions: ContextVersion[] },
  now: string,
): ClaimOutcome {
  const row = loadOrder(db, input.orderId);
  if (row.stateVersion !== input.expectedVersion) throw staleState(row, input.expectedVersion);
  if (row.state !== 'queued') {
    throw new VigivelaError('claim_conflict', `Order ${row.orderId} is ${row.state}; only a queued order can be claimed.`, {
      orderId: row.orderId,
      state: row.state,
      stateVersion: row.stateVersion,
    });
  }
  const existing = activeClaim(db, row.orderId);
  if (existing) {
    throw new VigivelaError('claim_conflict', `Order ${row.orderId} already has an active claim (fence ${existing.fence}).`, {
      orderId: row.orderId,
      claimId: existing.claimId,
    });
  }
  const block = (kind: WaitingCause, reason: string, record?: BlockInput, commands: DecisionCommand[] = ['fail', 'cancel']): ClaimOutcome => ({
    kind: 'blocked',
    row: blockOrder(db, row, { kind, reason, step: 'execute', commands, block: record }, now),
  });

  const revision = getRevision(db, row.orderId, row.revision);
  if (!revision || revision.status !== 'approved') return block('not_authorized', `Revision ${row.revision} is not approved.`);
  const grant = activeAuthorization(db, row.orderId, row.revision);
  if (!grant) return block('not_authorized', `No valid grant covers revision ${row.revision}: it was revoked or never given.`);
  if (grant.executor !== input.executor.name) {
    return block('not_authorized', `The grant names executor ${grant.executor}, but ${input.executor.name} is configured.`);
  }
  const required = revision.workOrder.requiredCapabilities;
  const ungranted = required.filter((c) => !grant.grantedCapabilities.includes(c));
  if (ungranted.length > 0) return block('not_authorized', `The grant does not include ${ungranted.join(', ')}.`);
  const unavailable = required.filter((c) => !input.executor.capabilities.includes(c));
  if (unavailable.length > 0) return block('capability_unavailable', `The executor cannot provide ${unavailable.join(', ')}.`);
  const limits = remainingLimits(db, row.orderId, grant);
  if (limits.exhausted) return block('limit_reached', limits.exhausted, limitsBlock(limits), limitCommands(limits));

  const claim = {
    claimId: newId('clm'),
    orderId: row.orderId,
    revision: row.revision,
    step: 'execute',
    fence: nextFence(db, row.orderId),
    worker: input.worker,
    authorizationId: grant.authorizationId,
    createdAt: now,
  };
  insertClaim(db, claim);
  const attemptId = newId('att');
  const number = listAttempts(db, row.orderId, row.revision, 'execute').length + 1;
  insertAttempt(db, {
    attemptId,
    orderId: row.orderId,
    revision: row.revision,
    purpose: 'execute',
    number,
    claimId: claim.claimId,
    executor: input.executor.name,
    executorVersion: input.executor.version,
    contextVersions: input.contextVersions,
    startedAt: now,
  });
  // Work after a returned review is rework.
  const rework = listReviews(db, row.orderId, row.revision).length > 0;
  const written = transition(
    db,
    {
      orderId: row.orderId,
      expectedVersion: row.stateVersion,
      from: ['queued'],
      to: 'running',
      kind: 'claimed',
      actor: SERVICE_ACTOR,
      payload: { claimId: claim.claimId, fence: claim.fence, attempt: number, authorizationId: grant.authorizationId, rework },
      step: 'execute',
    },
    now,
  );
  const attempt = getAttempt(db, attemptId);
  const stored = getClaim(db, claim.claimId);
  if (!attempt || !stored) throw new Error('The claim was not stored.');
  return { kind: 'claimed', row: written, claim: stored, attempt, grant, limits };
}

// Throws unless claimId may write now. Call inside transaction().
export function checkWriteClaim(db: Database, claimId: string): { row: OrderRow; claim: ClaimRow } {
  const claim = getClaim(db, claimId);
  if (!claim) throw new VigivelaError('claim_obsolete', `Claim ${claimId} does not exist.`);
  const row = loadOrder(db, claim.orderId);
  const current = activeClaim(db, claim.orderId);
  if (claim.status !== 'active' || !current || current.claimId !== claim.claimId || current.fence !== nextFence(db, claim.orderId) - 1) {
    throw new VigivelaError('claim_obsolete', `Claim ${claimId} (fence ${claim.fence}) is ${claim.status}; it can no longer write.`, {
      orderId: claim.orderId,
      claimId,
      fence: claim.fence,
      status: claim.status,
    });
  }
  if (row.state !== 'running' || row.revision !== claim.revision) {
    throw new VigivelaError('claim_obsolete', `Order ${row.orderId} is ${row.state} at revision ${row.revision}; claim ${claimId} can no longer write.`, {
      orderId: row.orderId,
      claimId,
    });
  }
  if (!activeAuthorization(db, row.orderId, row.revision)) {
    throw new VigivelaError('not_authorized', `The grant for revision ${row.revision} of order ${row.orderId} was revoked.`, { orderId: row.orderId });
  }
  return { row, claim };
}

