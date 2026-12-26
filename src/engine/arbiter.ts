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
import type { ArbiterCriterion, ArbitrateRequest, ArbitrateResponse } from '../executor/roles.ts';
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
  roleCallId: string;
  gate: Gate;
  rules: Rules;
  // The agreement in force and the one proposed in its place.
  current: WorkOrder;
  proposed: WorkOrder;
  facts: {
    leftOut: readonly { path: string; reason: LeftOutReason }[];
    // IDs of criteria of the agreement in force that the last review failed.
    failedCriteria: readonly string[];
    // What that review observed of them. Read here for the added paths it names, and never copied.
    failures: readonly string[];
    knownTokens: number;
    attempts: number;
    widenings: number;
    requests: number;
  };
}

// Whether what a review observed names `path`: in full or, as one who worked in a part of the project wrote it, by its
// name and the directory that holds it.
function namedIn(observed: readonly string[], path: string): boolean {
  const parts = path.split('/');
  const end = parts.slice(-2).join('/');
  const before = parts.length > 1 ? /[\w.-]$/ : /[\w./-]$/;
  return observed.some((text) => {
    for (let at = text.indexOf(end); at >= 0; at = text.indexOf(end, at + 1)) {
      if (!before.test(text.slice(0, at)) && !/^(?:[\w/-]|\.\w)/.test(text.slice(at + end.length))) return true;
    }
    return false;
  });
}

export function arbiterRequest(input: ArbiterInput): ArbitrateRequest {
  const { current, proposed } = input;
  const listed = new Set(current.deliverables.map((d) => d.path));
  const added = proposed.deliverables.map((d) => d.path).filter((path) => !listed.has(path));
  const agreed = new Map(current.criteria.map((c, i) => [c.id, structure(c, i + 1)]));
  const sameBudget = JSON.stringify(current.budget) === JSON.stringify(proposed.budget);
  return {
    purpose: 'arbitrate',
    projectId: input.order.projectId,
    orderId: input.order.orderId,
    revision: input.order.revision,
    call: input.call,
    roleCallId: input.roleCallId,
    gate: input.gate,
    originalRequest: input.order.originalRequest,
    rules: { policyDigest: input.rules.digest, change: input.rules.change, ceilings: input.rules.ceilings },
    agreement: {
      deliverables: current.deliverables.map((d) => plainPath(d.path)),
      criteria: [...agreed.values()],
      budget: current.budget,
    },
    change: {
      pathsAdded: added.map(plainPath),
      criteriaAdded: proposed.criteria.map((c, i) => ({ criterion: c, position: i + 1 })).filter(({ criterion }) => !agreed.has(criterion.id)).map(({ criterion, position }) => structure(criterion, position)),
      budget: sameBudget ? null : proposed.budget,
    },
    facts: {
      leftOut: input.facts.leftOut.map((c) => ({ path: plainPath(c.path), reason: c.reason })),
      // Named as the agreement names them; one the agreement does not hold is left out.
      failedCriteria: input.facts.failedCriteria.flatMap((id) => agreed.get(id)?.id ?? []),
      addedPathsNamed: added.filter((path) => namedIn(input.facts.failures, path)).map(plainPath),
      knownTokens: input.facts.knownTokens,
      attempts: input.facts.attempts,
      widenings: input.facts.widenings,
      requests: input.facts.requests,
    },
  };
}

// --- What the service says of the arbiter's answer ---------------------------------

// The arbiter is not asked, and a person decides.
export function arbiterNotPlayed(executor: string): string {
  return `The executor chosen for the project (${executor}) does not play the arbiter.`;
}

export const ARBITER_NO_TOKENS = 'The order has no tokens left, so the arbiter was not asked.';

// What the service concluded from an answer of the arbiter (or from its
// absence): the verdict and the sentence recorded for it. Only a well-formed
// decision of the arbiter can be `allow` or `deny`; whatever else came back
// leaves the change to a person.
export interface ArbiterConclusion {
  verdict: 'allow' | 'deny' | 'escalate';
  // `allow`: the clause added to what the rule said. `deny`: the reason of the
  // return. `escalate`: what the person is told.
  sentence: string;
}

export function arbiterConclusion(response: ArbitrateResponse, changed: readonly string[]): ArbiterConclusion {
  switch (response.kind) {
    case 'decision':
      switch (response.verdict) {
        case 'allow':
          return { verdict: 'allow', sentence: `The arbiter allowed it: ${response.reason}` };
        case 'deny':
          return { verdict: 'deny', sentence: `The arbiter denied the change (${changed.join(', ')}): ${response.reason}` };
        case 'escalate':
          return { verdict: 'escalate', sentence: `The rules allow it; the arbiter left it to a person: ${response.reason}` };
      }
      break;
    case 'unavailable':
      return { verdict: 'escalate', sentence: `The arbiter could not be asked (${response.reason}: ${response.detail}).` };
    case 'error':
      return { verdict: 'escalate', sentence: `The arbiter gave no usable answer (${response.message}).` };
  }
  return { verdict: 'escalate', sentence: 'The arbiter gave no usable answer (an answer of an unknown kind).' };
}
