// Person decisions on an order: reply, approve, return, cancel, retry, fail,
// take, and (service only) revoke. Every interface calls the same handler. In one
// transaction it replays a repeated request ID, refuses a decision made on an
// older state version (with the latest state attached), checks that the order
// is waiting for this decision, applies it and records the response.
import {
  SCHEMA_VERSION,
  type Authorization,
  type Budget,
  type DecisionCommand,
  type DecisionResult,
} from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { newId } from '../core/ids.ts';
import type { DecisionMethod, DecisionParams, Interface } from '../core/protocol.ts';
import { briefRows, placeWord, requestWord, statusRow } from '../core/words.ts';
import { digestOf, reachOf } from '../core/workspace.ts';
import { changedSinceReview, takeBaseline, type ChangedFile } from '../engine/checks.ts';
import { endBlocks, isWorkLoop } from '../engine/blocks.ts';
import { attemptsUsed, blockOrder, limitCommands, limitsBlock, remainingLimits } from '../engine/claims.ts';
import { hiddenDeliverableProblems, hiddenPathsOf } from '../engine/holdout.ts';
import { filesOf } from '../engine/ordertree.ts';
import { inSeriesInstead } from '../engine/requests.ts';
import { closeWithCarrier, joinedSeries } from '../engine/series.ts';
import type { TakeResult } from '../engine/repository.ts';
import { draftProblems, restedOn } from '../engine/registered.ts';
import { closeOrder, resultWords } from '../engine/report.ts';
import { goingOnFrom, transition } from '../engine/transitions.ts';
import { latestCheckSet } from '../store/checks.ts';
import { orderRequestOf, orderTreeOf, recordTakenIn, updateOrderRequest } from '../store/deliveries.ts';
import { transaction } from '../store/database.ts';
import { answerQuestion, approveRevision, getRevision, questionReturnStep, saveDraft, supersedeRevision, writingFor } from '../store/engine.ts';
import type { Act } from '../store/journal.ts';
import {
  activeAuthorization,
  endActiveClaim,
  getReport,
  insertAuthorization,
  judgeCriterion,
  listReviews,
  revokeAuthorization,
} from '../store/execution.ts';
import { getOrder, type OrderRow } from '../store/orders.ts';
import { latestPolicySet, recordPersonDecision } from '../store/policy.ts';
import { findRequest, recordRequest } from '../store/requests.ts';
import { digest, requireProject, statusOf, type ServiceContext } from './handlers.ts';

type Taken = Extract<TakeResult, { kind: 'taken' }>;
// `taken` is what git did before a take is written down; null for every other decision.
type Decide = (ctx: ServiceContext, row: OrderRow, params: DecisionParams, actor: string, now: string, taken: Taken | null) => OrderRow;

const COMMAND: Record<DecisionMethod, DecisionCommand | 'revoke'> = {
  'order.reply': 'reply',
  'order.approve': 'approve',
  'order.return': 'return',
  'order.cancel': 'cancel',
  'order.retry': 'retry',
  'order.fail': 'fail',
  'order.take': 'take',
  'order.revoke': 'revoke',
};

export const OPEN_STATES = ['received', 'draft', 'waiting_for_person', 'queued', 'running', 'review', 'waiting_for_executor', 'waiting_for_retry', 'blocked'] as const;

function notPending(row: OrderRow, command: string): VigivelaError {
  const pending = row.pendingDecision;
  return new VigivelaError(
    'decision_not_pending',
    pending
      ? `Order ${row.orderId} is ${row.state} and waits for ${pending.kind} (${pending.commands.join(', ')}), not ${command}.`
      : `Order ${row.orderId} is ${row.state} and waits for no decision; ${command} does not apply.`,
    { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion, pendingDecision: pending },
  );
}

// Later orders of the series may stand on it.
const joinedAlready = (row: OrderRow, series: string, what: string): VigivelaError =>
  new VigivelaError('decision_not_pending', `Order ${row.orderId} cannot be ${what} by itself: it is done, and it goes in together with the other orders of its series. Use ${inSeriesInstead(series)}.`, {
    orderId: row.orderId,
    state: row.state,
    stateVersion: row.stateVersion,
    seriesId: series,
  });

// The artifact versions a person judged, as one string for the criterion record.
function testedVersions(refs: { path: string; digest: string }[]): string {
  return refs.map((r) => `${r.path}@${r.digest}`).join(', ');
}

// A person accepts what a review read. When one of those files has changed
// since, the acceptance is refused before anything is recorded: the order keeps
// waiting, and the person can restore the reviewed version, have the files
// reviewed again as they are now (retry), return the work or cancel.
function artifactsChanged(ctx: ServiceContext, row: OrderRow, sequence: number, changed: ChangedFile[]): VigivelaError {
  const files = changed.map((c) => `${c.path} (reviewed ${c.reviewed}, ${c.found ? `now ${c.found}` : 'is missing now'})`).join('; ');
  return new VigivelaError(
    'artifacts_changed',
    `Order ${row.orderId} cannot be accepted: files changed after review ${sequence}: ${files}. Restore the reviewed version and approve again; have the files reviewed as they are now: vigivela retry ${row.orderId} --at ${row.stateVersion}; or send the work back: vigivela return ${row.orderId} "<reason>" --at ${row.stateVersion}.`,
    { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion, changed, latest: statusOf(ctx, row) },
  );
}

// Authorize a draft revision for the configured executor within its budget,
// and mark it approved (immutable from then on). Call inside the decision's transaction.
function grantRevision(ctx: ServiceContext, row: OrderRow, number: number, actor: string, now: string): Authorization {
  const revision = getRevision(ctx.db, row.orderId, number);
  if (!revision || revision.status !== 'draft') throw notPending(row, 'approve');
  const executor = ctx.engine.executorFor(row.projectId);
  if (!executor) throw new VigivelaError('not_authorized', 'No executor is chosen for the project, so nothing can be authorized to run this order.');
  const missing = ctx.engine.missingForDispatch(revision.workOrder);
  if (missing.length > 0 || !revision.workOrder.budget) {
    throw new VigivelaError('not_authorized', `Revision ${number} cannot be dispatched: it lacks ${missing.join(', ') || 'a budget'}.`);
  }
  // A draft carries the checks that were accepted when it was written. If the
  // owner has changed them since, approving would start work that the review
  // could not check as the owner now requires.
  const root = filesOf(ctx.db, row);
  const accepted = latestCheckSet(ctx.db, row.projectId);
  const problems = draftProblems(
    revision.workOrder,
    accepted,
    reachOf(
      root,
      revision.workOrder.deliverables.map((d) => d.path),
    ),
    root,
  );
  // A work order may write what a check rests on when it lists it, because the
  // person approving was told. Told means: it stood in the request they saw.
  const shown = row.waiting?.detail ?? '';
  const unseen = restedOn(revision.workOrder, accepted).filter((item) => !shown.includes(item));
  if (unseen.length > 0) problems.push(`its deliverables now include what a check rests on, which the request for approval did not say: ${unseen.join('; ')}`);
  if (problems.length > 0) {
    // A draft that delivers into a hidden path is not one the checks changed under: it was never allowed, so it is told apart.
    const hiddenOnes = hiddenDeliverableProblems(revision.workOrder.deliverables, hiddenPathsOf(accepted), root);
    const others = problems.filter((p) => !hiddenOnes.includes(p));
    const parts = [
      ...(others.length > 0 ? [`the accepted checks changed after it was written: ${others.join('; ')}. See "vigivela checks". Accept the checks the draft was written with again, or have a new draft written`] : []),
      ...(hiddenOnes.length > 0 ? [`its deliverables reach a path a check keeps hidden: ${hiddenOnes.join('; ')}. Have a new draft written that does not deliver there`] : []),
    ];
    throw new VigivelaError(
      'checks_changed',
      `Revision ${number} cannot be approved: ${parts.join('. Also, ')}: cancel the order and submit it again, or return a proposed change.`,
      { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion, problems },
    );
  }
  const grant = personsGrant(number, actor, executor.name, revision.workOrder.requiredCapabilities, revision.workOrder.budget, now);
  insertAuthorization(ctx.db, row.orderId, grant);
  // Take the baseline again: the project may have changed while the revision
  // waited, and this is the last moment before work starts. It is saved with
  // the draft, which the approval then freezes.
  saveDraft(ctx.db, row.orderId, number, { ...revision.workOrder, baseline: takeBaseline(root, revision.workOrder, now, hiddenPathsOf(latestCheckSet(ctx.db, row.projectId))) }, now);
  approveRevision(ctx.db, row.orderId, number, now);
  return grant;
}

const personsGrant = (revision: number, actor: string, executor: string, grantedCapabilities: string[], limits: Budget, now: string): Authorization => ({
  authorizationId: newId('auth'),
  revision,
  actor,
  policy: 'explicit_approval',
  policyDigest: null,
  ruleId: null,
  executor,
  grantedCapabilities,
  limits,
  grantedAt: now,
  revokedAt: null,
  revokeReason: null,
});

// More attempts for an order that has used up its own: the agreement as it stands with a higher limit, as a revision that
// the person who gives them approves. What the order was told when it stopped goes to the worker with it.
function giveAttempts(ctx: ServiceContext, row: OrderRow, params: DecisionParams, actor: string, now: string): OrderRow {
  const { db } = ctx;
  const old = activeAuthorization(db, row.orderId, row.revision);
  const agreement = getRevision(db, row.orderId, row.revision)?.workOrder;
  const executor = ctx.engine.executorFor(row.projectId);
  if (!old || !agreement?.budget) throw notPending(row, 'retry');
  if (!executor) throw new VigivelaError('not_authorized', 'No executor is chosen for the project, so nothing can be authorized to run this order.');
  if (remainingLimits(db, row.orderId, old).tokensLeft === 0) {
    throw new VigivelaError('decision_not_pending', `The token budget of order ${row.orderId} is used up too, and more attempts would have nothing to work with. Close it with fail or cancel.`, { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion });
  }
  const attempts = params.attempts ?? 1;
  const revision = row.revision + 1;
  const budget = { ...agreement.budget, maxAttempts: Math.max(old.limits.maxAttempts, attemptsUsed(db, row.orderId)) + attempts };
  saveDraft(db, row.orderId, revision, { ...agreement, revision, budget, authorization: null }, now);
  const grant = personsGrant(revision, actor, executor.name, agreement.requiredCapabilities, budget, now);
  insertAuthorization(db, row.orderId, grant);
  approveRevision(db, row.orderId, revision, now);
  supersedeRevision(db, row.orderId, row.revision);
  return transition(
    db,
    {
      orderId: row.orderId,
      expectedVersion: params.at,
      from: ['blocked'],
      to: 'queued',
      kind: 'retry',
      actor,
      reason: `${row.waiting?.detail ?? ''} The owner gave it ${attempts} more.`.trim(),
      payload: { attempts, revision, supersedes: row.revision, authorizationId: grant.authorizationId, executor: grant.executor, limits: grant.limits },
      revision,
      step: 'execute',
    },
    now,
  );
}

const DECISIONS: Record<DecisionMethod, Decide> = {
  'order.reply': (ctx, row, params, actor, now) => {
    const pending = row.pendingDecision;
    if (pending?.kind !== 'answer_question') throw notPending(row, 'reply');
    answerQuestion(ctx.db, pending.questionId, params.text ?? '', actor, now);
    const step = questionReturnStep(ctx.db, pending.questionId);
    return transition(
      ctx.db,
      {
        orderId: row.orderId,
        expectedVersion: params.at,
        from: ['waiting_for_person'],
        to: step === 'execute' ? 'queued' : 'draft',
        kind: 'clarification',
        actor,
        payload: { questionId: pending.questionId },
        step,
      },
      now,
    );
  },

  'order.approve': (ctx, row, params, actor, now) => {
    const pending = row.pendingDecision;
    if (pending?.kind === 'approve_revision') {
      const grant = grantRevision(ctx, row, row.revision, actor, now);
      return transition(
        ctx.db,
        {
          orderId: row.orderId,
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          to: 'queued',
          kind: 'approval',
          actor,
          payload: { approved: 'revision', revision: row.revision, authorizationId: grant.authorizationId, executor: grant.executor, limits: grant.limits },
          step: 'execute',
        },
        now,
      );
    }
    if (pending?.kind === 'approve_change') {
      // The proposed draft becomes the agreement in force, on its own grant;
      // the revision it replaces is kept, marked superseded.
      if (row.revision !== pending.fromRevision) throw notPending(row, 'approve');
      const grant = grantRevision(ctx, row, pending.revision, actor, now);
      // A proposal that was offered without approve (it names a check nobody
      // registered, so the draft left that criterion out) cannot be approved,
      // even when the rest of the draft could be dispatched.
      if (!pending.commands.includes('approve')) throw notPending(row, 'approve');
      supersedeRevision(ctx.db, row.orderId, pending.fromRevision);
      return transition(
        ctx.db,
        {
          orderId: row.orderId,
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          to: 'queued',
          kind: 'approval',
          actor,
          payload: {
            approved: 'change',
            revision: pending.revision,
            supersedes: pending.fromRevision,
            changed: pending.changed,
            authorizationId: grant.authorizationId,
            executor: grant.executor,
            limits: grant.limits,
          },
          revision: pending.revision,
          step: 'execute',
        },
        now,
      );
    }
    if (pending?.kind === 'judge_criteria') {
      const review = listReviews(ctx.db, row.orderId, row.revision).at(-1);
      if (!review) throw notPending(row, 'approve');
      const changed = changedSinceReview(filesOf(ctx.db, row), review);
      if (changed.length > 0) throw artifactsChanged(ctx, row, review.attempt, changed);
      const tested = testedVersions(pending.testedVersions);
      // The person's event keeps the pending results their judgment replaced.
      const replaced = pending.criteria.flatMap((id) => judgeCriterion(ctx.db, review.reviewId, id, 'pass', tested, actor, now) ?? []);
      const judged = listReviews(ctx.db, row.orderId, row.revision).at(-1);
      if (!activeAuthorization(ctx.db, row.orderId, row.revision)) {
        return blockOrder(
          ctx.db,
          row,
          { kind: 'not_authorized', actor, reason: `The grant for revision ${row.revision} was revoked.`, step: 'execute', commands: ['fail', 'cancel'], payload: { replaced } },
          now,
        );
      }
      if (!judged || judged.passed !== judged.total) throw new Error(`Review ${review.reviewId} still has criteria that do not pass.`);
      return ctx.engine.acceptOrder(
        row,
        {
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          kind: 'approval',
          actor,
          reason: `A person accepted ${pending.criteria.join(', ') || 'the result'} on ${tested}; all ${judged.total} criteria pass.`,
          payload: { approved: 'criteria', reviewId: review.reviewId, criteria: pending.criteria, replaced },
        },
        now,
      );
    }
    throw notPending(row, 'approve');
  },

  'order.return': (ctx, row, params, actor, now) => {
    const pending = row.pendingDecision;
    const series = joinedSeries(ctx.db, row.orderId);
    if (series !== null) throw joinedAlready(row, series, 'returned');
    if (pending?.kind === 'approve_change') {
      // Keep the revision in force: the executor continues under it and is told why.
      const reason = params.text ?? '';
      const grant = activeAuthorization(ctx.db, row.orderId, row.revision);
      if (!grant) {
        return blockOrder(ctx.db, row, { kind: 'not_authorized', actor, reason: `${reason} The grant was revoked.`, step: 'execute', commands: ['fail', 'cancel'] }, now);
      }
      const limits = remainingLimits(ctx.db, row.orderId, grant);
      if (limits.exhausted) {
        return blockOrder(ctx.db, row, { kind: 'limit_reached', actor, reason: `Change returned: ${reason} ${limits.exhausted}`, step: 'execute', commands: limitCommands(limits), block: limitsBlock(limits) }, now);
      }
      return transition(
        ctx.db,
        {
          orderId: row.orderId,
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          to: 'queued',
          kind: 'change_rejected',
          actor,
          reason,
          payload: { revision: pending.revision, changed: pending.changed },
          step: 'execute',
        },
        now,
      );
    }
    if (pending?.kind === 'take_in') {
      // The accepted result is worked on again, on the same branch. No criterion is known to have failed, so no canary
      // case is kept. Where it cannot be worked on again it goes on waiting as it is: it may still be taken in.
      const grant = activeAuthorization(ctx.db, row.orderId, row.revision);
      ctx.engine.sentBack(row);
      const spent = grant ? remainingLimits(ctx.db, row.orderId, grant).exhausted : 'The grant was revoked.';
      if (spent) {
        throw new VigivelaError('not_authorized', `Order ${row.orderId} cannot be worked on again: ${spent} Take it in as it is, or cancel it and place a new order; its commit stays on ${pending.branch}.`, {
          orderId: row.orderId,
          state: row.state,
          stateVersion: row.stateVersion,
        });
      }
      return transition(
        ctx.db,
        {
          orderId: row.orderId,
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          to: 'queued',
          kind: 'correction',
          actor,
          reason: params.text ?? '',
          payload: { commit: pending.commit, failed: [] },
          step: 'execute',
        },
        now,
      );
    }
    if (pending?.kind !== 'judge_criteria') throw notPending(row, 'return');
    const review = listReviews(ctx.db, row.orderId, row.revision).at(-1);
    if (!review) throw notPending(row, 'return');
    // The person's event keeps the pending results their judgment replaced.
    const replaced = pending.criteria.flatMap((id) => judgeCriterion(ctx.db, review.reviewId, id, 'fail', testedVersions(pending.testedVersions), actor, now) ?? []);
    // A person returned a judged candidate: it is kept as a canary case (J13),
    // with the criteria they judged as the ones known to fail.
    const returned = getRevision(ctx.db, row.orderId, row.revision);
    if (returned && pending.criteria.length > 0) {
      ctx.engine.keepCanary({
        projectId: row.projectId,
        orderId: row.orderId,
        revision: row.revision,
        reviewId: review.reviewId,
        source: 'returned_by_person',
        contract: { ...returned.workOrder, authorization: activeAuthorization(ctx.db, row.orderId, row.revision) ?? null },
        originalRequest: row.originalRequest,
        failing: [...pending.criteria],
        paths: review.artifacts.map((a) => a.path),
        now,
      });
    }
    ctx.engine.sentBack(row);
    const reason = params.text ?? '';
    const grant = activeAuthorization(ctx.db, row.orderId, row.revision);
    if (!grant) {
      return blockOrder(ctx.db, row, { kind: 'not_authorized', actor, reason: `${reason} The grant was revoked.`, step: 'execute', commands: ['fail', 'cancel'], payload: { replaced } }, now);
    }
    const limits = remainingLimits(ctx.db, row.orderId, grant);
    if (limits.exhausted) {
      return blockOrder(ctx.db, row, { kind: 'limit_reached', actor, reason: `Returned: ${reason} ${limits.exhausted}`, step: 'execute', commands: limitCommands(limits), block: limitsBlock(limits, pending.criteria), payload: { replaced, returned: true } }, now);
    }
    return transition(
      ctx.db,
      {
        orderId: row.orderId,
        expectedVersion: params.at,
        from: ['waiting_for_person'],
        to: 'queued',
        kind: 'correction',
        actor,
        reason,
        payload: { reviewId: review.reviewId, failed: pending.criteria, replaced },
        step: 'execute',
      },
      now,
    );
  },

  // The owner took the result into the main line: git has done it (handleTake), and here the order closes.
  'order.take': (ctx, row, params, actor, now, taken) => {
    const pending = row.pendingDecision;
    const tree = orderTreeOf(ctx.db, row.orderId);
    const request = orderRequestOf(ctx.db, row.orderId);
    if (pending?.kind !== 'take_in' || !tree || (!taken && !params.merged)) throw notPending(row, 'take');
    if (!taken) {
      // On the owner's word alone: the main line there does not show it.
      if (!request || request.sent === null) {
        throw new VigivelaError('decision_not_pending', `The branch of order ${row.orderId} was not sent to a remote, so it cannot have been merged there. To take it in: vigivela take ${row.orderId} --at ${row.stateVersion}.`, { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion });
      }
      updateOrderRequest(ctx.db, row.orderId, { seen: 'said' });
      const saidOf = (of: OrderRow): string => `${resultWords(ctx.db, of).passes}, and the owner said that the result was merged into ${tree.mainLine} at ${placeWord(request.remote)}. Vigivela did not see it there.`;
      const how = { outcome: 'succeeded', kind: 'taken_in', code: 'taken_in', actor } as const;
      const payload = { branch: tree.branch, mainLine: tree.mainLine, commit: tree.delivered, how: 'said' };
      ctx.engine.closedTogether(closeWithCarrier(ctx.db, row, { ...how, reason: saidOf, payload: () => payload }, now), now);
      const said = closeOrder(
        ctx.db,
        {
          orderId: row.orderId,
          expectedVersion: params.at,
          from: ['waiting_for_person'],
          ...how,
          reason: saidOf(row),
          payload,
        },
        now,
      );
      ctx.engine.markForAudit(row, now);
      return said;
    }
    recordTakenIn(ctx.db, row.orderId, taken.commit, taken.merged);
    const how = taken.merged ? ` ${tree.mainLine} had moved on meanwhile: git joined the two without a conflict, and the checks were not run on the joined files.` : '';
    const left = taken.left.length > 0 ? ` Not taken in, because it was changed in the order's directory after the result was delivered: ${taken.left.slice(0, 10).join(', ')}${taken.left.length > 10 ? ` and ${taken.left.length - 10} more` : ''}. It is kept on the branch ${tree.branch}.` : '';
    const closing = { outcome: 'succeeded', kind: 'taken_in', code: 'taken_in', actor } as const;
    const reason = (of: OrderRow): string => `${resultWords(ctx.db, of).passes}, and the owner took the result into ${tree.mainLine}${request ? ' on this machine' : ''} (commit ${taken.commit.slice(0, 12)}).${how}${left}`;
    const payload = { branch: tree.branch, mainLine: tree.mainLine, commit: taken.commit, already: taken.already, merged: taken.merged, left: taken.left };
    ctx.engine.closedTogether(closeWithCarrier(ctx.db, row, { ...closing, reason, payload: () => payload, takenIn: { commit: taken.commit, merged: taken.merged } }, now), now);
    const closed = closeOrder(ctx.db, { orderId: row.orderId, expectedVersion: params.at, from: ['waiting_for_person'], ...closing, reason: reason(row), payload }, now);
    ctx.engine.markForAudit(row, now);
    return closed;
  },

  'order.cancel': (ctx, row, params, actor, now) => {
    const series = joinedSeries(ctx.db, row.orderId);
    if (series !== null) throw joinedAlready(row, series, 'cancelled');
    return closeOrder(
      ctx.db,
      { orderId: row.orderId, expectedVersion: params.at, from: OPEN_STATES, outcome: 'cancelled', kind: 'cancelled', actor, reason: params.text ?? '' },
      now,
    );
  },

  // Resume from the recorded step. At the review step this reviews the
  // submitted candidate again, on the files as they are now: after a block the
  // person resolved, or while a judgment is pending.
  'order.retry': (ctx, row, params, actor, now) => {
    if (!row.pendingDecision?.commands.includes('retry')) throw notPending(row, 'retry');
    if (row.waiting?.cause === 'limit_reached' && row.step === 'execute') return giveAttempts(ctx, row, params, actor, now);
    if (params.attempts !== null) throw new VigivelaError('invalid_request', `Order ${row.orderId} has not used up its attempts, so it is given no more: retry it without a number.`);
    const to = goingOnFrom(row.step);
    return transition(
      ctx.db,
      { orderId: row.orderId, expectedVersion: params.at, from: [row.state], to, kind: 'retry', actor, reason: row.waiting?.detail ?? null, step: row.step },
      now,
    );
  },

  'order.fail': (ctx, row, params, actor, now) => {
    if (!row.pendingDecision?.commands.includes('fail')) throw notPending(row, 'fail');
    return closeOrder(
      ctx.db,
      { orderId: row.orderId, expectedVersion: params.at, from: [row.state], outcome: 'failed', kind: 'failed', actor, reason: params.text ?? '' },
      now,
    );
  },

  'order.revoke': (ctx, row, params, actor, now) => {
    if (row.state === 'closed') throw notPending(row, 'revoke');
    const series = joinedSeries(ctx.db, row.orderId);
    if (series !== null) throw joinedAlready(row, series, 'revoked');
    const grant = activeAuthorization(ctx.db, row.orderId, row.revision);
    if (!grant) throw new VigivelaError('decision_not_pending', `Order ${row.orderId} has no grant in force to revoke.`, { orderId: row.orderId, state: row.state });
    revokeAuthorization(ctx.db, grant.authorizationId, params.text ?? '', now);
    endActiveClaim(ctx.db, row.orderId, 'revoked', now);
    return blockOrder(
      ctx.db,
      row,
      {
        kind: 'authorization_revoked',
        actor,
        reason: `The grant for revision ${row.revision} was revoked: ${params.text ?? ''}`,
        step: 'execute',
        commands: ['fail', 'cancel'],
        payload: { authorizationId: grant.authorizationId },
      },
      now,
    );
  },
};

// What the person was shown: the brief of the pending decision as `status` prints it at the order's state version
// now, and the digest of that text; null where the pending decision has no brief (an approval of a revision or a
// change, a judgment) or there is none. The brief is computed when it is read and never stored, so this is its only
// copy. The rest of the view is not kept.
function briefShown(ctx: ServiceContext, row: OrderRow): { text: string; digest: string } | null {
  const pending = statusOf(ctx, row).pendingDecision;
  const brief = pending && 'brief' in pending ? pending.brief : undefined;
  if (!brief) return null;
  const text = briefRows(brief).map(statusRow).join('\n');
  return { text, digest: digestOf(text) };
}

// `act` is the person's act in the journal (src/store/journal.ts): its entry is written in the decision's transaction,
// before the decision's events, which name it. Its payload is the decision's parameters without its text, which stays
// where the decision keeps it (the answer, the event's reason), and the brief the person was shown at the state
// version they decided on. A decision on a stale state version is refused before it, and keeps no brief.
export function handleDecision(ctx: ServiceContext, method: DecisionMethod, params: DecisionParams, via: Interface, act: Act | null = null): DecisionResult | Promise<DecisionResult> {
  if (method === 'order.take' && !params.merged) return handleTake(ctx, params, via, act);
  if (method === 'order.return') return handleReturn(ctx, params, via, act);
  if (method === 'order.cancel') return handleCancel(ctx, params, via, act);
  return decide(ctx, method, params, via, act, null);
}

// Work on a result that is at a remote goes on with what somebody else added to its branch there: that comes in first.
function handleReturn(ctx: ServiceContext, params: DecisionParams, via: Interface, act: Act | null): DecisionResult | Promise<DecisionResult> {
  const project = requireProject(ctx.db, params);
  const row = getOrder(ctx.db, project.projectId, params.orderId);
  const request = row && orderRequestOf(ctx.db, row.orderId);
  const pending = row?.stateVersion === params.at ? row.pendingDecision : null;
  if (!row || !request || request.there === null || pending?.kind !== 'take_in' || !pending.commands.includes('return') || findRequest(ctx.db, project.projectId, params.requestId)) return decide(ctx, 'order.return', params, via, act, null);
  return ctx.engine.requests.bringIn(row).then((why) => {
    if (why === null) return decide(ctx, 'order.return', params, via, act, null, true);
    if (act) Object.assign(act, { projectId: project.projectId, orderId: row.orderId });
    throw new VigivelaError('not_taken_in', `Order ${row.orderId} was not returned, and nothing was changed: what somebody added to ${pending.branch} at ${placeWord(request.remote)} could not be brought in first: ${why}. Join the two yourself in ${filesOf(ctx.db, row)}, commit, and return it again; or cancel it.`, {
      orderId: row.orderId,
      state: row.state,
      stateVersion: row.stateVersion,
    });
  });
}

// The order is cancelled first. Its request is then closed where the owner named a program for that, and else the note says that it is still there.
function handleCancel(ctx: ServiceContext, params: DecisionParams, via: Interface, act: Act | null): DecisionResult | Promise<DecisionResult> {
  const result = decide(ctx, 'order.cancel', params, via, act, null);
  const row = getOrder(ctx.db, result.projectId, result.orderId);
  const request = row && orderRequestOf(ctx.db, row.orderId);
  if (!row || !request || request.sent === null) return result;
  return ctx.engine.requests.closeThere(row).then((address) => (address === null ? result : { ...result, note: `Its ${requestWord(request.remote.service)} at ${placeWord(request.remote)} is closed: ${address}. Its branch is still there.` }));
}

// What a decision leaves open at the remote.
export function leftThere(ctx: ServiceContext, orderId: string): string | undefined {
  const request = orderRequestOf(ctx.db, orderId);
  const tree = orderTreeOf(ctx.db, orderId);
  if (!request || !tree || request.sent === null || request.seen !== null || request.gone) return undefined;
  const place = placeWord(request.remote);
  const what = request.opens === 'request' ? `its ${requestWord(request.remote.service)} (${request.address ?? ''})` : `its branch ${tree.goesTo}`;
  return tree.takenIn !== null ? `Still at ${place}: ${what}. It counts as merged there once ${tree.mainLine} is pushed.` : `Still at ${place}: ${what}. Close it there if nobody is to merge it.`;
}

// Taking an order in: git first, then the record. When the service stops in
// between, the main line holds the order and the order still waits; taken in
// again, git finds it there and the record follows. Where git does not do it,
// nothing has changed, and the order goes on waiting.
async function handleTake(ctx: ServiceContext, params: DecisionParams, via: Interface, act: Act | null): Promise<DecisionResult> {
  const project = requireProject(ctx.db, params);
  const row = getOrder(ctx.db, project.projectId, params.orderId);
  const pending = row?.stateVersion === params.at ? row.pendingDecision : null;
  // Repeated, seen at an older state, or not waiting for this: answered or refused as every decision is.
  if (!row || pending?.kind !== 'take_in' || findRequest(ctx.db, project.projectId, params.requestId)) return decide(ctx, 'order.take', params, via, act, null);
  return ctx.engine.takeIn(row, (result) => {
    if (result.kind === 'taken') return decide(ctx, 'order.take', params, via, act, result);
    if (act) Object.assign(act, { projectId: project.projectId, orderId: row.orderId });
    const { branch, mainLine } = pending;
    const series = joinedSeries(ctx.db, row.orderId);
    const files = filesOf(ctx.db, row);
    const clash = result.kind !== 'conflict' ? '' : `${mainLine} has moved on, and it and the ${series === null ? 'order' : 'series'} changed the same place in ${result.files.join(', ')}.`;
    const why =
      result.kind === 'conflict'
        ? series === null
          ? `${clash} The simplest way: vigivela cancel ${row.orderId} "it clashes with ${mainLine}" --at ${row.stateVersion}, and then place the same order again; it starts from ${mainLine} as it is now. Whoever knows git can bring ${mainLine} into ${branch} in ${files} instead, commit, and take the order in again.`
          : `${clash} Bring ${mainLine} into ${branch} in ${files}, commit, and take it in again: a coding agent can do that for you there. Or give the series up (vigivela series cancel ${series} "it clashes with ${mainLine}") and place its orders again; they start from ${mainLine} as it is now.`
        : `git did not do it: ${result.detail.replace(/[.\s]*$/, '')}. Put that right and take the order in again; or ${series === null ? 'return it, or cancel it' : inSeriesInstead(series)}.`;
    throw new VigivelaError('not_taken_in', `Order ${row.orderId} was not taken into ${mainLine}, and nothing was changed. ${why} Its commit stays on ${branch} either way.`, {
      orderId: row.orderId,
      state: row.state,
      stateVersion: row.stateVersion,
      ...(result.kind === 'conflict' ? { conflicts: result.files } : { detail: result.detail }),
    });
  });
}

function decide(ctx: ServiceContext, method: DecisionMethod, params: DecisionParams, via: Interface, act: Act | null, taken: Taken | null, begun = taken !== null): DecisionResult {
  const { db } = ctx;
  if (act) act.orderId = params.orderId;
  const project = requireProject(db, params, begun);
  if (act) act.projectId = project.projectId;
  const paramsDigest = digest([method, params.orderId, params.at, params.text, ...(params.merged ? ['merged'] : []), ...(params.attempts === null ? [] : [params.attempts])]);
  const payload = { requestId: params.requestId, at: params.at, text: params.text !== null, ...(params.merged ? { merged: true } : {}), ...(params.attempts === null ? {} : { attempts: params.attempts }) };
  const result = transaction(db, () => {
    const prior = findRequest(db, project.projectId, params.requestId);
    if (prior) {
      if (prior.operation !== method || prior.paramsDigest !== paramsDigest) {
        throw new VigivelaError(
          'request_id_conflict',
          `Request ID ${params.requestId} was already used for a different request in this project.`,
          { requestId: params.requestId },
        );
      }
      act?.record(db, { ...payload, replayed: true });
      return JSON.parse(prior.response) as DecisionResult;
    }
    const row = getOrder(db, project.projectId, params.orderId);
    if (!row) {
      throw new VigivelaError('order_not_found', `No order ${params.orderId} in this project.`, { projectId: project.projectId });
    }
    if (row.stateVersion !== params.at) {
      throw new VigivelaError(
        'stale_state',
        `Order ${row.orderId} has moved on: you decided on state version ${params.at}, it is now ${row.stateVersion} (${row.state}). Review the current state and decide again.`,
        { latest: statusOf(ctx, row) },
      );
    }
    if (row.state === 'closed') throw notPending(row, COMMAND[method]);
    if (taken === null && ctx.engine.beingTakenIn(row.orderId)) {
      throw new VigivelaError('decision_not_pending', `Order ${row.orderId} is being taken in at this moment. Look at it again: vigivela status ${row.orderId}.`, { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion });
    }
    const now = ctx.now();
    const actor = `person:${params.requester ?? 'unknown'}`;
    // The policy in force when the person decided (the audit trail, slice 5): its digest, or null where none was accepted.
    // A grant a person makes still names no policy (grantRevision).
    if (act) act.record(db, { ...payload, brief: briefShown(ctx, row), policyDigest: latestPolicySet(db, project.projectId)?.digest ?? null });
    // Every event the decision writes names its act and the interface it came through.
    const writes = <T>(write: () => T): T => writingFor(db, { actId: act?.entryId ?? null, via }, write);
    // The blocks the order waited on end with this decision: a person is the
    // last rung. They are ended first, so that a block the decision itself
    // leads to (a limit reached on a return) stays open. A refused decision
    // throws below and takes this back with it.
    const command = COMMAND[method];
    const written = writes(() => {
      endBlocks(
        db,
        row.orderId,
        (block) => !isWorkLoop(block),
        {
          ending: 'person',
          by: actor,
          command: command === 'revoke' ? null : command,
          what:
            command === 'revoke'
              ? 'A person revoked the grant.'
              : `A person chose ${command}.`,
        },
        now,
      );
      // Where the service had concluded on this gate too, the person's command is
      // written beside its conclusion. First, so that a decision that closes the
      // order is in the report it writes; a refused decision takes it back.
      if (command !== 'revoke') recordPersonDecision(db, row.orderId, row.stateVersion, command, actor, now);
      return DECISIONS[method](ctx, row, params, actor, now, taken);
    });
    const note = [method === 'order.take' ? getReport(db, written.orderId)?.reason : undefined, method === 'order.take' || method === 'order.cancel' ? leftThere(ctx, written.orderId) : undefined].filter((s) => s !== undefined).join(' ');
    const response: DecisionResult = {
      schemaVersion: SCHEMA_VERSION,
      projectId: written.projectId,
      orderId: written.orderId,
      revision: written.revision,
      stateVersion: written.stateVersion,
      state: written.state,
      ...(note !== '' ? { note } : {}),
    };
    recordRequest(db, project.projectId, params.requestId, method, paramsDigest, JSON.stringify(response), now);
    return response;
  });
  // A cancelled or revoked run stops writing: its claim is already ended.
  if (method === 'order.cancel' || method === 'order.revoke') ctx.engine.abortOrder(result.orderId);
  ctx.engine.kick(result.orderId);
  return result;
}

