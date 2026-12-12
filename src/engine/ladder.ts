// The rules of the ladder: the mode of each gate, the caps, and what follows
// from them for a failed review, a failed call and a person's brief. Pure
// functions over records; the engine applies what they answer.
//
// The rules in force for a project come from its accepted policy. Until the
// policy file is built (stage 3 of the autonomous delivery design) there is no
// such source for a real project, so no rules are in force: every gate is a
// person's and no cap applies, as before this module existed.
import { BLOCK_KINDS, GATE_MODES, GATES, type BlockKind, type BlockStep, type Brief, type BriefOption, type DecisionCommand, type Gate, type GateMode, type PendingDecision, type Review } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { BlockRow } from '../store/blocks.ts';

export interface LadderLimits {
  // Refused writes in a row, and in one call, after which the service ends the call.
  refusalsInARow: number;
  refusalsPerAttempt: number;
  // Reviews of one order, across its revisions.
  reviewRounds: number;
  // Calls the service retries by itself for one order, and how long it waits for them in all.
  resumeAttempts: number;
  resumeMaxWaitHours: number;
  // The wait before the first retry; each later wait is twice the one before.
  resumeFirstDelaySeconds: number;
}

export const DEFAULT_LIMITS: LadderLimits = {
  refusalsInARow: 3,
  refusalsPerAttempt: 20,
  reviewRounds: 3,
  resumeAttempts: 6,
  resumeMaxWaitHours: 24,
  resumeFirstDelaySeconds: 30,
};

export interface Rules {
  gates: Record<Gate, GateMode>;
  limits: LadderLimits;
}

// Where the engine reads the rules in force for a project; null when none are.
export type RulesSource = (projectId: string) => Rules | null;

export const NO_RULES: RulesSource = () => null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Read rules from parsed JSON: `{ "gates": { <gate>: <mode> }, "limits": {
// <cap>: <number> } }`. A gate left out is `person`, a cap left out has its
// default. Anything it does not know is refused, so a misspelt gate cannot be
// taken for a rule that is in force.
export function parseRules(value: unknown, where: string): Rules {
  const bad = (message: string): never => {
    throw new VigivelaError('invalid_request', `${where}: ${message}`);
  };
  if (!isRecord(value)) return bad('must be a JSON object');
  for (const key of Object.keys(value)) if (key !== 'gates' && key !== 'limits') bad(`unknown field "${key}"`);
  const gates = Object.fromEntries(GATES.map((g) => [g, 'person'])) as Record<Gate, GateMode>;
  const givenGates = value.gates ?? {};
  if (!isRecord(givenGates)) return bad('gates must be an object');
  for (const [gate, mode] of Object.entries(givenGates)) {
    const known = GATES.find((g) => g === gate);
    if (!known) return bad(`unknown gate "${gate}"`);
    const knownMode = GATE_MODES.find((m) => m === mode);
    if (!knownMode) return bad(`gates.${gate} must be one of ${GATE_MODES.join(', ')}`);
    gates[known] = knownMode;
  }
  const limits: LadderLimits = { ...DEFAULT_LIMITS };
  const givenLimits = value.limits ?? {};
  if (!isRecord(givenLimits)) return bad('limits must be an object');
  const whole: (keyof LadderLimits)[] = ['refusalsInARow', 'refusalsPerAttempt', 'reviewRounds', 'resumeAttempts'];
  for (const [name, given] of Object.entries(givenLimits)) {
    const key = (Object.keys(DEFAULT_LIMITS) as (keyof LadderLimits)[]).find((k) => k === name);
    if (!key) return bad(`unknown limit "${name}"`);
    if (typeof given !== 'number' || !Number.isFinite(given) || given <= 0) return bad(`limits.${name} must be a number above 0`);
    if (whole.includes(key) && !Number.isInteger(given)) return bad(`limits.${name} must be a whole number`);
    limits[key] = given;
  }
  return { gates, limits };
}

// The mode a gate is in. A gate is the system's only where rules are in force
// and a wall is: without a wall every gate is a person's, whatever the rules say.
export function gateMode(rules: Rules | null, gate: Gate, wallInForce: boolean): GateMode {
  if (!rules || !wallInForce) return 'person';
  return rules.gates[gate];
}

const failures = (review: Review): string[] => review.criteria.filter((c) => c.result === 'fail').map((c) => c.criterionId).sort();

// Whether a failed review stops the work loop. `reviews` are the reviews of the
// order, across its revisions, oldest first, the failed one last. The count is
// never reset: after a person's retry the next failed review stops it again.
export function reviewStop(reviews: readonly Review[], limits: LadderLimits): { kind: Extract<BlockKind, 'no_progress' | 'rounds'>; detail: string } | null {
  const last = reviews.at(-1);
  const before = reviews.at(-2);
  if (!last) return null;
  // The same criteria failed twice in a row under the same agreement, so no criterion newly passes.
  if (before && before.revision === last.revision) {
    const failed = failures(last);
    if (failed.length > 0 && failed.join('\n') === failures(before).join('\n')) {
      return { kind: 'no_progress', detail: `Two reviews in a row failed the same criteria (${failed.join(', ')}): the last attempt made no progress.` };
    }
  }
  if (reviews.length >= limits.reviewRounds) {
    return { kind: 'rounds', detail: `The order was reviewed ${reviews.length} time(s); the cap is ${limits.reviewRounds}.` };
  }
  return null;
}

// Why an executor could not be used, as a block records it.
export type UnavailableCause = 'temporary_failure' | 'quota' | 'login' | 'not_installed' | 'other';

// A missing login is a person's (a credential), and so is a missing
// installation: neither passes by waiting.
export function mayResume(cause: UnavailableCause): boolean {
  return cause === 'temporary_failure' || cause === 'quota' || cause === 'other';
}

// Whether the service retries a call by itself once more, and after what wait.
// `made` and `waitedMs` count every retry it made for the order so far.
export function resumePlan(limits: LadderLimits, made: number, waitedMs: number): { delayMs: number } | { stop: string } {
  if (made >= limits.resumeAttempts) return { stop: `The service retried ${made} time(s) by itself, which is the cap.` };
  const delayMs = Math.round(limits.resumeFirstDelaySeconds * 1000 * 2 ** made);
  const allowanceMs = limits.resumeMaxWaitHours * 3_600_000;
  if (waitedMs + delayMs > allowanceMs) {
    return { stop: `The service waited ${Math.round(waitedMs / 1000)} s over ${made} retr${made === 1 ? 'y' : 'ies'}; the next wait would pass the allowance of ${limits.resumeMaxWaitHours} h.` };
  }
  return { delayMs };
}

export function isBlockKind(value: string): value is BlockKind {
  return (BLOCK_KINDS as readonly string[]).includes(value);
}

// --- The brief ------------------------------------------------------------------

function optionFor(command: DecisionCommand, order: { orderId: string; stateVersion: number }, step: string | null): BriefOption {
  const at = `--at ${order.stateVersion}`;
  const id = order.orderId;
  switch (command) {
    case 'reply':
      return { command, does: 'Answers the question; the work goes on with the answer.', run: `vigivela reply ${id} "<answer>" ${at}` };
    case 'retry':
      return {
        command,
        does: step === 'intake' ? 'Runs intake again.' : step === 'review' ? 'Reviews the files again as they are now.' : 'Grants one further round: one attempt and its review. The counters of the order are not reset.',
        run: `vigivela retry ${id} ${at}`,
      };
    case 'fail':
      return { command, does: 'Closes the order as failed. What was brought into the project stays there.', run: `vigivela fail ${id} "<reason>" ${at}` };
    case 'cancel':
      return { command, does: 'Closes the order as cancelled. What was brought into the project stays there.', run: `vigivela cancel ${id} "<reason>" ${at}` };
    case 'approve':
      return { command, does: 'Accepts what is proposed.', run: `vigivela approve ${id} ${at}` };
    case 'return':
      return { command, does: 'Sends it back with a reason.', run: `vigivela return ${id} "<reason>" ${at}` };
  }
}

// The option the rules recommend for a block, and why; null when no rule
// does. A recommendation is made only where a command is the one way on.
function recommend(block: BlockRow | null, commands: readonly DecisionCommand[]): { recommended: DecisionCommand | null; why: string } {
  const pick = (command: DecisionCommand, why: string): { recommended: DecisionCommand | null; why: string } =>
    commands.includes(command) ? { recommended: command, why } : { recommended: null, why: `No rule recommends an option: ${command} does not apply here.` };
  if (!block) return { recommended: null, why: 'No rule recommends an option for this cause.' };
  switch (block.kind) {
    case 'needs_decision':
      return pick('reply', 'Only an answer lets the work go on.');
    case 'unavailable':
      if (block.facts.cause === 'login') return pick('retry', 'After you logged the executor in.');
      if (block.facts.cause === 'not_installed') return pick('retry', 'After you installed the executor.');
      return pick('retry', 'Once the executor works again. It grants one further try.');
    case 'unverified':
      return pick('retry', 'After you restored what the check needs. It reviews the files again as they are.');
    case 'limits':
      return pick('fail', 'The attempts or tokens of the agreement are used up. Failing records what was reached; cancel is for work that is no longer wanted.');
    case 'stop_condition':
      return { recommended: null, why: 'You wrote this condition to be stopped. Retry goes on for one round although it is met.' };
    case 'no_progress':
    case 'rounds':
      return { recommended: null, why: 'The same work was tried and reviewed already. Another round helps only if something changed; no rule can tell.' };
    case 'out_of_scope':
    case 'protected':
      return { recommended: null, why: 'The executor kept writing where the agreement does not allow. If the goal needs those paths, close this order and submit one whose deliverables list them.' };
    case 'ambiguous_effect':
      return { recommended: null, why: 'Look at the project first: the service cannot tell what was written.' };
  }
}

// What a person needs to decide the pending item: what stopped the order,
// what was tried (the steps of the block and of the blocks it took over from),
// each command with what it leads to, and the one the rules recommend.
export function briefFor(
  order: { orderId: string; stateVersion: number; step: string | null },
  pending: Extract<PendingDecision, { kind: 'resolve_block' | 'answer_question' }>,
  block: BlockRow | null,
  takenOver: readonly BlockRow[],
): Brief {
  const tried: BlockStep[] = [...takenOver.flatMap((b) => b.steps), ...(block?.steps ?? [])].sort((a, b) => a.at.localeCompare(b.at));
  return {
    blockId: block?.blockId ?? null,
    kind: block?.kind ?? null,
    summary: block?.facts.detail ?? (pending.kind === 'resolve_block' ? pending.reason : pending.question),
    tried,
    options: pending.commands.map((command) => optionFor(command, order, order.step)),
    ...recommend(block, pending.commands),
  };
}
