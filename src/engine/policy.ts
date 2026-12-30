// What the owner's rules answer at the `start` and `change` gates. Pure
// functions over records: the engine gathers the facts and applies the answer.
//
// The order of every answer is the design's: first the floor (matters that
// are a person's whatever the policy says), then the rules of the policy.
// What neither decides is a person's too: no model is asked in this version.
import { posix } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { AdmissionRule, Budget, PolicyRules, WorkOrder, WorkOrderField } from '../core/contracts.ts';
import { covers } from '../project/checks-file.ts';
import { touchesConfig, within } from '../project/policy-file.ts';
import { givenUpWords, ownCriteria } from './earlier.ts';
import { evaluatorCriteria } from './judging.ts';
import { gateMode, type Rules } from './ladder.ts';

export interface GateVerdict {
  // `allow`: by the rules the system may decide this by itself. `escalate`: a person decides.
  verdict: 'allow' | 'escalate';
  reason: string;
  // The admission rule that covers the order, when one does.
  ruleId: string | null;
  // The matter is a person's whatever the policy lets the system do by itself: something protected, or more money than was agreed.
  persons?: true;
}

const escalate = (reason: string): GateVerdict => ({ verdict: 'escalate', reason, ruleId: null });
const persons = (reason: string): GateVerdict => ({ ...escalate(reason), persons: true });

// Where results are delivered with nobody asked, what the evaluator judges by a procedure agreed before the work is a check like a
// program's: it is given every file of the result, and is asked what is wrong beside its criteria.
const evaluatorChecks = (rules: Rules, draft: WorkOrder): boolean => rules.deliversByItself && evaluatorCriteria({ ...draft, criteria: ownCriteria(draft) }).length > 0;

// What the service computed about a draft before the rules are asked.
export interface DraftFacts {
  // What a check rests on that the deliverables would change.
  restsOn: readonly string[];
  // Why the draft no longer fits the accepted checks.
  problems: readonly string[];
  // The checks file in the project is not the accepted one.
  checksFileDiffers: boolean;
  // Where the result goes to a remote: the deliverables that change what is run there by itself.
  pipelines: readonly string[];
}

// What the project has spent and committed, for the ceilings.
export interface SpendFacts {
  // Known tokens of every call recorded for the project in the last 24 hours.
  usedToday: number;
  // What the other open orders the system admitted may still spend.
  committed: number;
  // Known tokens this order has used.
  spent: number;
  // Orders the system started by itself in the last 24 hours.
  startedToday: number;
}

// The attempts an order gets under these rules where the owner named no number: enough to go the whole way where the rules
// let an order take every step, and never more than a rule that admits orders allows.
const USUAL_ATTEMPTS = 3;
const ATTEMPTS_TO_THE_LAST_STEP = 6;
export function attemptsOf(settings: { budget: Pick<Budget, 'maxAttempts'>; attemptsNamed?: false }, rules: Pick<PolicyRules, 'limits' | 'admission'> | null): number {
  if (settings.attemptsNamed !== false) return settings.budget.maxAttempts;
  const usual = rules?.limits.noProgress === 'last_step' ? ATTEMPTS_TO_THE_LAST_STEP : USUAL_ATTEMPTS;
  return rules && rules.admission.length > 0 ? Math.min(usual, Math.max(...rules.admission.map((r) => r.maxAttempts))) : usual;
}

const list = (items: readonly string[], max = 4): string => (items.length > max ? `${items.slice(0, max).join(', ')} and ${items.length - max} more` : items.join(', '));

// The floor and the state of the checks: reasons a draft is a person's that
// no policy can remove. Null when there is none.
function floor(draft: WorkOrder, facts: DraftFacts): string | null {
  const config = draft.deliverables.map((d) => d.path).filter(touchesConfig);
  if (config.length > 0) return `A deliverable (${list(config)}) is the project's .vigivela directory or lies in it.`;
  if (facts.restsOn.length > 0) return `The order may change what a check rests on: ${list(facts.restsOn)}.`;
  if (facts.pipelines.length > 0) return `The order may change what the service at the remote runs by itself: ${list(facts.pipelines)}.`;
  if (facts.problems.length > 0) return `The draft does not fit the accepted checks: ${list(facts.problems)}.`;
  if (facts.checksFileDiffers) return 'The checks file in the project is not the accepted one.';
  return null;
}

// Why an admission rule does not cover a draft; null when it does.
function uncovered(rule: AdmissionRule, draft: WorkOrder): string | null {
  const outside = draft.deliverables.map((d) => d.path).filter((path) => !within(rule.writes, path));
  if (outside.length > 0) return `${list(outside)} is outside its paths`;
  const ungranted = draft.requiredCapabilities.filter((c) => !rule.capabilities.includes(c));
  if (ungranted.length > 0) return `it does not grant ${list(ungranted)}`;
  const budget = draft.budget;
  // A rule that names a token limit covers only an order with one within it; a rule that names none asks for none.
  if (rule.maxTokens !== null) {
    if (!budget || budget.maxTokens === null) return 'the order has no token limit';
    if (budget.maxTokens > rule.maxTokens) return `the token limit of ${budget.maxTokens} is above its ${rule.maxTokens}`;
  }
  if (!budget) return 'the order has no budget';
  if (budget.maxAttempts > rule.maxAttempts) return `the attempt limit of ${budget.maxAttempts} is above its ${rule.maxAttempts}`;
  return null;
}

// Where the policy names a token ceiling, the system decides only for an order with a token limit.
const tokenCeiling = (rules: Rules): string | null =>
  rules.ceilings?.orderTokens != null ? 'ceilings.orderTokens' : rules.ceilings?.dailyTokens != null ? 'ceilings.dailyTokens' : null;
const unbounded = (named: string): string => `The order has no token limit, and the policy bounds tokens (${named}).`;
const tokensText = (limit: number | null): string => (limit === null ? 'no token limit' : `${limit} tokens`);

// The admission rule that covers a draft, or why none does.
function covering(rules: Rules, draft: WorkOrder): { rule: AdmissionRule } | { why: string } {
  if (rules.admission.length === 0) return { why: 'The policy has no admission rule.' };
  const misses: string[] = [];
  for (const rule of rules.admission) {
    const miss = uncovered(rule, draft);
    if (miss === null) return { rule };
    misses.push(`${rule.id}: ${miss}`);
  }
  return { why: `No admission rule covers the order (${list(misses, 3)}).` };
}

// Whether the system may start a drafted order by itself.
export function admissionVerdict(rules: Rules, draft: WorkOrder, facts: DraftFacts, spend: SpendFacts): GateVerdict {
  const person = floor(draft, facts);
  if (person !== null) return persons(person);
  // An order is started by rule only when its checks can show whether the
  // work was done: nothing left to prove, a criterion that cannot be checked
  // and a deliverable no check reads are each for a person to weigh.
  const baseline = draft.baseline;
  const judged = evaluatorChecks(rules, draft);
  if (!baseline) return escalate('No baseline was taken for the draft.');
  if (!judged && baseline.alreadyPassing.length > 0 && baseline.alreadyPassing.length === baseline.criteria.length) {
    return escalate(`Every tool criterion already passes now (${list(baseline.alreadyPassing)}), so the checks would not show whether the work was done.`);
  }
  const unverified = baseline.criteria.filter((c) => c.result === 'unverified').map((c) => c.criterionId);
  if (unverified.length > 0) return escalate(`A criterion cannot be checked as written: ${list(unverified)}.`);
  if (!judged && baseline.uncheckedDeliverables.length > 0) return escalate(`No check reads ${list(baseline.uncheckedDeliverables)}.`);

  const covered = covering(rules, draft);
  if ('why' in covered) return escalate(covered.why);
  const limit = draft.budget?.maxTokens ?? null;
  const named = tokenCeiling(rules);
  if (limit === null && named !== null) return escalate(unbounded(named));
  const ceilings = rules.ceilings;
  if (ceilings) {
    if (limit !== null && ceilings.orderTokens !== null && limit > ceilings.orderTokens) {
      return escalate(`The token limit of ${limit} is above the ceiling for one order (${ceilings.orderTokens}).`);
    }
    if (spend.startedToday >= ceilings.ordersPerDay) {
      return escalate(`The system started ${spend.startedToday} order(s) in the last 24 hours; the ceiling is ${ceilings.ordersPerDay}.`);
    }
    if (limit !== null && ceilings.dailyTokens !== null) {
      const ahead = spend.usedToday + spend.committed + Math.max(0, limit - spend.spent);
      if (ahead > ceilings.dailyTokens) {
        return escalate(
          `With this order the project could reach ${ahead} tokens in 24 hours (${spend.usedToday} used, ${spend.committed} left to other orders the system started); the ceiling is ${ceilings.dailyTokens}.`,
        );
      }
    }
  }
  return {
    verdict: 'allow',
    ruleId: covered.rule.id,
    reason: `Admission rule ${covered.rule.id} covers the order (${draft.deliverables.length} deliverable(s), ${tokensText(limit)}, ${draft.budget?.maxAttempts} attempt(s))${ceilings ? ', inside the ceilings' : ''}.`,
  };
}

// --- The contract before work -------------------------------------------------------

// How the evaluator's review of a draft ended, where one is asked for.
export type Negotiation = { agreed: true; round: number; rounds: number } | { agreed: false; sentence: string };

// The `start` verdict after negotiation. Where the policy asks the evaluator
// (`limits.negotiationRounds` of at least 1), an `allow` stands only with its
// agreement; without one a person decides. A verdict that is already a
// person's keeps its own reason.
// `givenUp`: what the draft gives up of the earlier orders of its series, in
// words. Whether the request means that is for the evaluator to say, or a person.
export function negotiatedVerdict(verdict: GateVerdict, rounds: number, negotiation: Negotiation | null, givenUp: string | null = null): GateVerdict {
  if (verdict.verdict !== 'allow') return verdict;
  if (givenUp !== null && !negotiation?.agreed) return persons(givenUp);
  if (rounds < 1 || negotiation === null) return verdict;
  if (negotiation.agreed) return { ...verdict, reason: `${verdict.reason} ${agreedSentence(negotiation)}` };
  return escalate(`The evaluator did not agree to the contract: ${negotiation.sentence}`);
}

export const agreedSentence = (n: { round: number; rounds: number }): string => `The evaluator agreed to the contract (round ${n.round} of ${n.rounds}).`;

// The agreement fields an autonomous change may differ in.
const WIDENABLE: readonly WorkOrderField[] = ['deliverables', 'criteria'];

// Of a request that rewords the agreement and also adds to it: the agreement as it stands, word for word, with what the
// request adds, and the fields in which it asked for more than that. A worker that needs another file often tidies the
// words of the order on the way, and nothing is lost by leaving those as agreed. Null where there is nothing to set
// aside, where nothing is added, and where the request gives a point up or costs more, which only a person may decide.
export function additionsOf(current: WorkOrder, asked: WorkOrder, changed: readonly WorkOrderField[]): { proposed: WorkOrder; kept: WorkOrderField[] } | null {
  if (changed.includes('replaces') || changed.includes('budget')) return null;
  const deliverables = asked.deliverables.filter((d) => !current.deliverables.some((old) => old.path === d.path));
  const criteria = asked.criteria.filter((c) => !current.criteria.some((old) => old.id === c.id));
  if (deliverables.length === 0 && criteria.length === 0) return null;
  const kept = changed.filter((field) => {
    if (field === 'deliverables') return !current.deliverables.every((old) => asked.deliverables.some((d) => isDeepStrictEqual(d, old)));
    if (field === 'criteria') return !current.criteria.every((old) => asked.criteria.some((c) => isDeepStrictEqual(c, old)));
    return true;
  });
  if (kept.length === 0) return null;
  const { goal, context, scope, constraints, doNotTouch, requiredCapabilities, stopConditions, impactStudy } = current;
  return {
    proposed: {
      ...asked,
      goal,
      ...(context === undefined ? {} : { context }),
      scope,
      constraints,
      ...(doNotTouch === undefined ? {} : { doNotTouch }),
      requiredCapabilities,
      stopConditions,
      impactStudy,
      deliverables: [...current.deliverables, ...deliverables],
      criteria: [...current.criteria, ...criteria],
    },
    kept,
  };
}

// True when `path` lies beside what the order already delivers: in a directory
// that directly holds a deliverable (never the project root), or inside a
// deliverable that is a directory.
function beside(path: string, delivered: readonly string[]): boolean {
  const parent = posix.dirname(path);
  return delivered.some((d) => covers(d, path) || (parent !== '.' && posix.dirname(d) === parent));
}

// What an order has asked for and been given so far, for the caps on changes.
export interface ChangeFacts extends DraftFacts {
  // Why the proposal cannot be approved as it stands (a missing field, a check nobody registered).
  obstacles: readonly string[];
  // Change requests the order made before this one, and changes the system made for it by itself.
  requests: number;
  widenings: number;
}

// Whether a change an executor proposes during work is an autonomous change:
// the one change to an agreement the system may make by itself. It is told by
// structure: everything agreed is still there, word for word, and what is added
// lies inside the bounds the owner accepted. The system can add obligations
// and room to work; it cannot take an obligation away.
export function changeVerdict(rules: Rules, current: WorkOrder, proposed: WorkOrder, changed: readonly WorkOrderField[], facts: ChangeFacts): GateVerdict {
  if (facts.obstacles.length > 0) return escalate(`The proposal cannot be approved as it stands: ${list(facts.obstacles)}.`);
  if (changed.includes('replaces')) return persons(givenUpWords((proposed.replaces ?? []).filter((r) => !current.replaces?.some((old) => old.criterion === r.criterion))));
  const other = changed.filter((field) => !WIDENABLE.includes(field));
  if (other.length > 0) return (other.includes('budget') ? persons : escalate)(`It changes ${other.join(', ')}; the system may only add deliverables and criteria.`);

  const paths = current.deliverables.map((d) => d.path);
  const kept = current.deliverables.every((old) => proposed.deliverables.some((d) => isDeepStrictEqual(d, old)));
  if (!kept) return escalate('It removes or alters a deliverable of the agreement.');
  const altered = current.criteria.filter((old) => !proposed.criteria.some((c) => isDeepStrictEqual(c, old))).map((c) => c.id);
  if (altered.length > 0) return escalate(`It removes or alters a criterion of the agreement: ${list(altered)}.`);
  const added = proposed.deliverables.map((d) => d.path).filter((path) => !paths.includes(path));

  const person = floor(proposed, facts);
  if (person !== null) return persons(person);
  const change = rules.change;
  const beyond = added.filter((path) => !within(change.widenWithin, path) && !(change.widenBeside && beside(path, paths)));
  if (beyond.length > 0) return escalate(`${list(beyond)} is outside what the policy lets an order widen to.`);
  if (facts.requests >= change.maxRequests) return escalate(`The order has made ${facts.requests} change request(s) before this one; the cap is ${change.maxRequests}.`);
  if (facts.widenings >= change.maxWidenings) return escalate(`The system has changed this order's agreement ${facts.widenings} time(s) by itself; the cap is ${change.maxWidenings}.`);

  // What is added must be checkable, as at admission. Work may be under way,
  // so criteria that already pass are no objection here.
  const baseline = proposed.baseline;
  if (!baseline) return escalate('No baseline was taken for the proposed revision.');
  const unverified = baseline.criteria.filter((c) => c.result === 'unverified').map((c) => c.criterionId);
  if (unverified.length > 0) return escalate(`A criterion cannot be checked as written: ${list(unverified)}.`);
  const unread = baseline.uncheckedDeliverables.filter((path) => added.includes(path));
  if (unread.length > 0 && !evaluatorChecks(rules, proposed)) return escalate(`No check reads the added ${list(unread)}.`);

  // The widened order passes the same admission as a new one. Its budget is
  // unchanged, so it adds nothing to what the day may cost.
  const covered = covering(rules, proposed);
  if ('why' in covered) return escalate(covered.why);
  const limit = proposed.budget?.maxTokens ?? null;
  const named = tokenCeiling(rules);
  if (limit === null && named !== null) return escalate(unbounded(named));
  const orderCeiling = rules.ceilings?.orderTokens ?? null;
  if (limit !== null && orderCeiling !== null && limit > orderCeiling) return escalate(`The token limit of ${limit} is above the ceiling for one order (${orderCeiling}).`);
  const more = proposed.criteria.length - current.criteria.length;
  return {
    verdict: 'allow',
    ruleId: covered.rule.id,
    reason: `An autonomous change: it adds ${added.length > 0 ? list(added) : 'no deliverable'}${more > 0 ? ` and ${more} criterion(s)` : ''} and alters nothing agreed. Admission rule ${covered.rule.id} covers the widened order.`,
  };
}

// --- The budget, extended by a rule ----------------------------------------------------

export type ExtensionVerdict = { verdict: 'allow'; reason: string; budget: Budget; ruleId: null } | { verdict: 'escalate'; reason: string };

// What the engine established about an order whose budget is used up.
export interface ExtensionFacts extends DraftFacts {
  // The rules in force, if any, and whether a wall is.
  rules: Rules | null;
  wallInForce: boolean;
  // The agreement in force; it has a budget.
  current: WorkOrder;
  // What ran out first.
  ran: 'attempts' | 'tokens';
  // Extensions made for this order so far.
  extended: number;
  // The failed review (its number within the revision) and the criteria it
  // passes that the review before it, or the baseline, did not.
  review: number;
  gained: readonly string[];
  spend: SpendFacts;
}

const stop = (reason: string): ExtensionVerdict => ({ verdict: 'escalate', reason });

// Whether the system may raise the budget of an agreement that is used up while
// the work still gains criteria. The extension is a change to the agreement made
// by a rule, so the `change` gate governs it: it needs that gate in `auto`.
export function extensionVerdict(f: ExtensionFacts): ExtensionVerdict {
  const used = 'The budget of the agreement is used up.';
  if (!f.rules) return stop(`${used} No rules are in force that could extend it. A person decides.`);
  const rules = f.rules;
  if (!f.wallInForce) return stop(`${used} The change gate is a person's here: no wall is in force. A person decides.`);
  if (gateMode(rules, 'change', f.wallInForce) !== 'auto') return stop(`${used} The change gate is a person's under the accepted policy. A person decides.`);
  const rule = rules.limits.budgetExtension;
  if (!rule) return stop(`${used} The accepted policy has no rule to extend it (limits.budgetExtension). A person decides.`);
  if (f.extended >= rule.times) {
    return stop(`The budget was extended ${f.extended} time(s) for this order, which is the cap (limits.budgetExtension.times). A person decides.`);
  }
  if (f.gained.length === 0) {
    return stop(`The budget is not extended by the rule: review ${f.review} passed no criterion that the review before it did not. A person decides.`);
  }
  const old = f.current.budget;
  if (!old) return stop(`${used} The agreement has no budget to extend. A person decides.`);
  const ceiling = rules.ceilings?.orderTokens ?? null;
  const tokens = old.maxTokens === null ? null : Math.min(Math.ceil(old.maxTokens * (1 + rule.factor)), ceiling ?? Number.MAX_SAFE_INTEGER);
  const budget: Budget = { maxTokens: tokens, maxAttempts: old.maxAttempts + Math.max(1, Math.ceil(old.maxAttempts * rule.factor)) };
  const person = floor({ ...f.current, budget }, f);
  if (person !== null) return stop(`${person} A person decides.`);
  if (old.maxTokens === null || tokens === null) return stop('The order has no token limit, so the system does not extend its budget. A person decides.');
  if (tokens < old.maxTokens || (f.ran === 'tokens' && tokens <= old.maxTokens)) {
    return stop(`The token limit of ${old.maxTokens} cannot rise: the ceiling for one order is ${ceiling}. A person decides.`);
  }
  const daily = rules.ceilings?.dailyTokens ?? null;
  const ahead = f.spend.usedToday + f.spend.committed + Math.max(0, tokens - f.spend.spent);
  if (daily !== null && ahead > daily) {
    return stop(
      `With the extension the project could reach ${ahead} tokens in 24 hours (${f.spend.usedToday} used, ${f.spend.committed} left to other orders the system started); the ceiling is ${daily}. A person decides.`,
    );
  }
  const ranOut = f.ran === 'attempts' ? `the attempt limit of ${old.maxAttempts} is used up` : `the token budget of ${old.maxTokens} is used up`;
  return {
    verdict: 'allow',
    ruleId: null,
    budget,
    reason: `The budget is extended (${f.extended + 1} of ${rule.times}): review ${f.review} gained ${f.gained.join(', ')}, and ${ranOut}. From ${old.maxTokens} tokens and ${old.maxAttempts} attempt(s) to ${tokens} and ${budget.maxAttempts}, inside the ceiling for one order (${ceiling ?? 'none'}).`,
  };
}
