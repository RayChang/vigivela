// What the arbiter is told. The arbiter decides a gate the owner's rules
// leave open, so nothing a worker or a resolver wrote may reach it as text: a
// proposed change is put before it as structure. This module builds that
// request from the agreement in force, the proposed one and what the service
// recorded, and it is the only place that does.
//
// What is copied: paths, criterion identifiers, the kind of each check and the
// name of a check the owner registered or the service defines, numbers, and
// the owner's rules. What is never copied: the goal, the scope, a constraint,
// a deliverable's description, the wording of a criterion, instructions for a
// person, a stop condition, the reason given for the change.
//
// Paths and identifiers are chosen by the worker too, so they are a channel
// that remains. It is kept narrow: an identifier that is not a short plain
// token is replaced by its position, and a path over the limit by its length.
import type { Criterion, Gate, LeftOutReason, WorkOrder } from '../core/contracts.ts';
import type { ArbiterCriterion, ArbitrateRequest } from '../executor/roles.ts';
import type { Rules } from './ladder.ts';

const PLAIN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_PATH_CHARS = 256;

function plainPath(path: string): string {
  return path.length <= MAX_PATH_CHARS ? path : `(a path of ${path.length} characters)`;
}

function structure(criterion: Criterion, position: number): ArbiterCriterion {
  const check = criterion.check;
  return {
    id: PLAIN_ID.test(criterion.id) ? criterion.id : `criterion-${position}`,
    kind: check.kind,
    check: check.kind === 'tool' ? check.tool : check.kind === 'command' ? check.name : null,
  };
}

export interface ArbiterInput {
  order: { projectId: string; orderId: string; revision: number; originalRequest: string };
  call: number;
  gate: Gate;
  rules: Rules;
  // The agreement in force and the one proposed in its place.
  current: WorkOrder;
  proposed: WorkOrder;
  facts: {
    leftOut: readonly { path: string; reason: LeftOutReason }[];
    // IDs of criteria of the agreement in force that the last review failed.
    failedCriteria: readonly string[];
    knownTokens: number;
    attempts: number;
    widenings: number;
    requests: number;
  };
}

export function arbiterRequest(input: ArbiterInput): ArbitrateRequest {
  const { current, proposed } = input;
  const listed = new Set(current.deliverables.map((d) => d.path));
  const agreed = new Map(current.criteria.map((c, i) => [c.id, structure(c, i + 1)]));
  const sameBudget = JSON.stringify(current.budget) === JSON.stringify(proposed.budget);
  return {
    purpose: 'arbitrate',
    projectId: input.order.projectId,
    orderId: input.order.orderId,
    revision: input.order.revision,
    call: input.call,
    gate: input.gate,
    originalRequest: input.order.originalRequest,
    rules: { policyDigest: input.rules.digest, change: input.rules.change, ceilings: input.rules.ceilings },
    agreement: {
      deliverables: current.deliverables.map((d) => plainPath(d.path)),
      criteria: [...agreed.values()],
      budget: current.budget,
    },
    change: {
      pathsAdded: proposed.deliverables.filter((d) => !listed.has(d.path)).map((d) => plainPath(d.path)),
      criteriaAdded: proposed.criteria.map((c, i) => ({ criterion: c, position: i + 1 })).filter(({ criterion }) => !agreed.has(criterion.id)).map(({ criterion, position }) => structure(criterion, position)),
      budget: sameBudget ? null : proposed.budget,
    },
    facts: {
      leftOut: input.facts.leftOut.map((c) => ({ path: plainPath(c.path), reason: c.reason })),
      // Named as the agreement names them; one the agreement does not hold is left out.
      failedCriteria: input.facts.failedCriteria.flatMap((id) => agreed.get(id)?.id ?? []),
      knownTokens: input.facts.knownTokens,
      attempts: input.facts.attempts,
      widenings: input.facts.widenings,
      requests: input.facts.requests,
    },
  };
}
