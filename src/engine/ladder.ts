// The rules of the ladder: the mode of each gate, the caps, and what follows
// from them for a failed review, a failed call and a person's brief. Pure
// functions over records; the engine applies what they answer.
//
// The rules in force for a project are its accepted policy
// (src/project/policy-file.ts). A project whose owner accepted none has no
// rules: every gate is a person's and no cap applies, as before this module existed.
import { failureName } from './judging.ts';
import { BLOCK_KINDS, type BlockKind, type BlockStep, type Brief, type BriefOption, type DecisionCommand, type Gate, type GateMode, type PendingDecision, type PolicyLimits, type PolicyRules, type Review } from '../core/contracts.ts';
import type { BlockRow } from '../store/blocks.ts';

export { DEFAULT_LIMITS } from '../project/policy-file.ts';

export type LadderLimits = PolicyLimits;

// The accepted policy as the engine uses it: its rules, and the digest every
// decision taken under it names.
export interface Rules extends PolicyRules {
  digest: string;
}

// Where the engine reads the rules in force for a project; null when none are.
export type RulesSource = (projectId: string) => Rules | null;

export const NO_RULES: RulesSource = () => null;

// The mode a gate is in. A gate is the system's only where rules are in force
// and a wall is: without a wall every gate is a person's, whatever the rules say.
export function gateMode(rules: Rules | null, gate: Gate, wallInForce: boolean): GateMode {
  if (!rules || !wallInForce) return 'person';
  return rules.gates[gate];
}

// The owner's rules where an order has no place of its own. A result that is written straight into the project is taken in
// by nobody afterwards, so rules that deliver by themselves let nothing start, change or pass there without the owner.
export function withoutPlace(rules: Rules): Rules {
  if (!rules.deliversByItself) return rules;
  const asks = (mode: GateMode): GateMode => (mode === 'auto' ? 'shadow' : mode);
  const { start, change, accept } = rules.gates;
  return { ...rules, deliversByItself: false, gates: { ...rules.gates, start: asks(start), change: asks(change), accept: asks(accept) } };
}

// What the canaries say about the `accept` gate of a project (J12).
export interface CanaryFacts {
  // When the policy in force was accepted.
  acceptedAt: string;
  // The digest of the accepted check set now, null where none is accepted.
  checkSetDigest: string | null;
  // The evaluator now, as a role actor; null where the executor does not play it.
  evaluator: string | null;
  // The project's holds of the gate, newest first.
  holds: readonly { reason: string; heldAt: string }[];
  // The project's newest canary run, open or ended.
  newestRun: { runId: string; startedAt: string; outcome: 'clean' | 'miss' | 'inconclusive' | 'interrupted' | null; checkSetDigest: string | null; evaluator: string } | null;
  // This evaluator's newest trial with the cases that ship with Vigivela.
  trial: { runId: string; startedAt: string; outcome: 'clean' | 'miss' | 'inconclusive' | 'interrupted' } | null;
}

// The mode of the `accept` gate and why. The only place that reads
// `gates.accept`: the evaluator judges at a review only where rules and a wall
// are in force and the owner let it (`acceptance.evaluatorMayJudge`), and acts
// by itself (`auto`) only after a clean canary run (J12):
//   - `person` while a hold of the gate is newer than the policy in force;
//   - `auto` only when the policy says `auto` and the newest run, started since
//     the policy was accepted, with the same check set and the same evaluator, is clean;
//   - `shadow` where the policy says `auto` and there is no such run, and where it says `shadow`.
// Where orders are delivered without the owner, the evaluator's trial with the shipped cases stands in for that run.
// Anything else is a person's.
export function acceptStanding(rules: Rules | null, wallInForce: boolean, canaries: CanaryFacts): { mode: GateMode; reason: string } {
  if (!rules) return { mode: 'person', reason: 'No policy is accepted.' };
  if (!wallInForce) return { mode: 'person', reason: 'No wall is in force, so every gate is a person\'s.' };
  if (!rules.acceptance.evaluatorMayJudge) return { mode: 'person', reason: 'The accepted policy does not let the evaluator judge (acceptance.evaluatorMayJudge).' };
  const held = canaries.holds.find((h) => h.heldAt >= canaries.acceptedAt);
  if (held) return { mode: 'person', reason: `The gate is held at person: ${held.reason} Accepting a policy again lifts the hold.` };
  const mode = rules.gates.accept;
  if (mode === 'person') return { mode, reason: 'The accepted policy leaves the accept gate to a person.' };
  if (mode === 'shadow') return { mode, reason: 'The accepted policy puts the accept gate in shadow.' };
  if (rules.deliversByItself) {
    const { trial } = canaries;
    if (trial?.outcome === 'clean') return { mode: 'auto', reason: `The policy says auto, and this evaluator failed every known fault of the cases that ship with Vigivela (${trial.runId}, ${trial.startedAt}).` };
    const until = 'The policy says auto, but the gate acts as shadow until this evaluator has a clean trial with the cases that ship with Vigivela.';
    return { mode: 'shadow', reason: `${until} ${trial ? `The newest (${trial.runId}) ended as ${trial.outcome}.` : 'It has none yet: one is made after these rules were accepted, or when an order is to be judged.'}` };
  }
  const run = canaries.newestRun;
  const needed = 'The policy says auto, but the gate acts as shadow until a canary run is clean (vigivela canaries run).';
  if (!run || run.startedAt <= canaries.acceptedAt) return { mode: 'shadow', reason: `${needed} No run was made since the policy was accepted.` };
  if (run.outcome === null) return { mode: 'shadow', reason: `${needed} The newest run (${run.runId}) has not ended.` };
  if (run.outcome !== 'clean') return { mode: 'shadow', reason: `${needed} The newest run (${run.runId}) ended as ${run.outcome}.` };
  if (run.checkSetDigest !== canaries.checkSetDigest) return { mode: 'shadow', reason: `${needed} The accepted checks changed since the newest clean run (${run.runId}).` };
  if (run.evaluator !== canaries.evaluator) return { mode: 'shadow', reason: `${needed} The evaluator changed since the newest clean run (${run.runId}).` };
  return { mode: 'auto', reason: `The policy says auto, and the canary run ${run.runId} (${run.startedAt}) was clean with the accepted checks and this evaluator.` };
}

// The mode of the `accept` gate.
export function acceptMode(rules: Rules | null, wallInForce: boolean, canaries: CanaryFacts): GateMode {
  return acceptStanding(rules, wallInForce, canaries).mode;
}

const failures = (review: Review): string[] => review.criteria.filter((c) => c.result === 'fail').map(failureName).sort();

// Whether a failed review stops the work loop. `reviews` are the reviews of the
// order, across its revisions, oldest first, the failed one last. The count is
// never reset: after a person's retry the next failed review stops it again.
// `higherStep`: the next attempt would be asked at a higher level than this one.
export function reviewStop(reviews: readonly Review[], limits: LadderLimits, higherStep = false): { kind: Extract<BlockKind, 'no_progress' | 'rounds'>; detail: string } | null {
  const last = reviews.at(-1);
  const before = reviews.at(-2);
  if (!last) return null;
  // The same criteria failed twice in a row under the same agreement, so no criterion newly passes.
  // Where the rules say so, a higher step is not more of the same and is taken first.
  if (before && before.revision === last.revision && !(limits.noProgress === 'last_step' && higherStep)) {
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

// Whether the resolver may be asked once more for an order. `asked` counts the
// calls already made (an interrupted one does not count); `usedTokens` is what
// the resolver's calls of the order used so far; `maxTokens` the limit of the
// agreement, null where it has none (then only the number of runs caps it).
export function resolverCaps(
  limits: Pick<LadderLimits, 'resolutionRuns' | 'resolutionShare'>,
  asked: number,
  usedTokens: number,
  maxTokens: number | null,
  // What closes a sentence of a cap: the person's part at the gate.
  person = 'A person decides.',
): { ask: { run: number; of: number } } | { stop: string } {
  if (asked >= limits.resolutionRuns) {
    return { stop: `The resolver was asked ${asked} time(s) for this order, which is the cap (limits.resolutionRuns). ${person}` };
  }
  if (maxTokens !== null) {
    const share = Math.floor(maxTokens * limits.resolutionShare);
    if (usedTokens >= share) {
      return { stop: `The resolver used ${usedTokens} token(s); its share of the order's ${maxTokens} is ${share} (limits.resolutionShare ${limits.resolutionShare}). ${person}` };
    }
  }
  return { ask: { run: asked + 1, of: limits.resolutionRuns } };
}

// Why an executor could not be used, as a block records it.
export type UnavailableCause = 'temporary_failure' | 'quota' | 'login' | 'not_installed' | 'billing' | 'confinement' | 'other';

// A missing login is a person's (a credential), and so are a missing
// installation, a change of who pays and a wall that cannot hold the
// executor: none passes by waiting.
export function mayResume(cause: UnavailableCause): boolean {
  return cause === 'temporary_failure' || cause === 'quota' || cause === 'other';
}

// Why a cause that waiting cannot cure is a person's.
export function personsBecause(cause: UnavailableCause): string {
  switch (cause) {
    case 'login':
      return "A login is a person's to give.";
    case 'not_installed':
      return 'Only a person can install the executor.';
    case 'billing':
      return 'Who pays for the work changed, and a change of billing source needs its owner to agree.';
    case 'confinement':
      return 'How the service confines what it starts is its owner\'s to change.';
    default:
      return 'Only a person can resolve this.';
  }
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

// `branch` is the order's own branch, null where it works in the project itself.
function optionFor(command: DecisionCommand, order: { orderId: string; stateVersion: number; branch?: string | null }, step: string | null, kind: BlockKind | null = null): BriefOption {
  const left = (order.branch ?? null) === null ? 'What was brought into the project stays there.' : `What it made stays on the branch ${order.branch}, and a new order can go on from there (--from ${order.orderId}).`;
  const at = `--at ${order.stateVersion}`;
  const id = order.orderId;
  switch (command) {
    case 'reply':
      return { command, does: 'Answers the question; the work goes on with the answer.', run: `vigivela reply ${id} "<answer>" ${at}` };
    case 'retry':
      if (kind === 'limits' && step === 'execute') {
        return { command, does: 'Gives the order one more attempt (with --attempts <n> as many as you say) under the same agreement. It goes on from what it has made.', run: `vigivela retry ${id} ${at}` };
      }
      return {
        command,
        does: step === 'intake' ? 'Runs intake again.' : step === 'deliver' ? "Commits the accepted result on the order's branch again." : step === 'review' ? 'Reviews the files again as they are now.' : 'Grants one further round: one attempt and its review. The counters of the order are not reset.',
        run: `vigivela retry ${id} ${at}`,
      };
    case 'fail':
      return { command, does: `Closes the order as failed. ${left}`, run: `vigivela fail ${id} "<reason>" ${at}` };
    case 'cancel':
      return { command, does: `Closes the order as cancelled. ${left}`, run: `vigivela cancel ${id} "<reason>" ${at}` };
    case 'approve':
      return { command, does: 'Accepts what is proposed.', run: `vigivela approve ${id} ${at}` };
    case 'return':
      return { command, does: 'Sends it back with a reason.', run: `vigivela return ${id} "<reason>" ${at}` };
    case 'take':
      return { command, does: 'Brings the result into the main line on this machine.', run: `vigivela take ${id} ${at}` };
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
      if (block.facts.cause === 'billing_hold') {
        return pick(
          'retry',
          "A renewal of Claude Code's login reached a model (the order or try-out named in the summary), so the login is held and no renewal is made. A retry allows one more renewal; if that one also reaches a model, the login is held again. This version of Claude Code needs a changed Vigivela.",
        );
      }
      if (block.facts.cause === 'billing') return pick('retry', 'After you restored the billing source, or chose the executor again with the new one (vigivela config executor).');
      if (block.facts.cause === 'confinement') return pick('retry', 'After the service runs with a wall the executor can work behind, or with none.');
      return pick('retry', 'Once the executor works again. It grants one further try.');
    case 'unverified':
      if (block.facts.cause === 'changed') return { recommended: null, why: 'What the order changed would run outside the wall, with your own rights. The summary says what it is; retry lets it run as it is now.' };
      return pick('retry', 'After you restored what the check needs. It reviews the files again as they are.');
    case 'limits':
      if (commands.includes('retry')) return { recommended: null, why: 'The summary says what is still missing. More attempts help where that is little; where the agreement itself is in the way, fail the order and place another.' };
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
  order: { orderId: string; stateVersion: number; step: string | null; branch?: string | null },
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
    options: pending.commands.map((command) => optionFor(command, order, order.step, block?.kind ?? null)),
    ...recommend(block, pending.commands),
  };
}
