// Judging a result that nobody is asked about: the evaluator looks as at every
// review, and the same agent looks once more, with a stronger model where it
// has one. Both look whatever a check or the first look found, so that the
// worker gets everything at once; the second is not told what the first found.
// Who is asked, in which order, and what becomes of a look that fails. The
// engine makes the calls (`ask`).
import type { CriterionReview, Review, ReviewLook, WorkOrder } from '../core/contracts.ts';
import { writersOf } from '../executor/looks.ts';
import type { JudgeCriterion, JudgeResponse } from '../executor/roles.ts';
import type { RoleCallRow } from '../store/roles.ts';
import { afterBothLooks, evaluatorCriteria, halfSeen, judgeFailureSentence, secondLookCriteria, type JudgmentConclusion } from './judging.ts';
import { passingOf } from './limit-wait.ts';
import { evaluatorActor, type Evaluator, type Standing } from './trials.ts';

export interface Looker {
  adapter: Evaluator;
  effort: string | null;
  // Whether an answer of this model is no look, since it is weaker than the one that did the work.
  weaker: (answered: string | null) => boolean;
}

export interface LooksInput {
  workOrder: WorkOrder;
  // What the checks that need no judgment gave. Some may have failed; none is `unverified`.
  checked: readonly CriterionReview[];
  // Whether an accepted check of the project hides a path (see workerCriterion).
  hides: boolean;
  // The review before this one of the same agreement.
  before: Pick<Review, 'criteria'> | null;
  first: Looker;
  // The ways to look a second time, in the order they are tried.
  second: () => Promise<Looker[]>;
  standing: (who: Looker, answered: readonly string[]) => Promise<Standing>;
  // One call; null where the order was decided meanwhile, a sentence where it may make none.
  ask: (look: 1 | 2, who: Looker, asked: JudgeCriterion[]) => Promise<RoleCallRow | string | null>;
  // What the answer of a call makes of the criteria it was asked about.
  reviews: (call: RoleCallRow, response: Extract<JudgeResponse, { kind: 'verdicts' }>, who: Looker) => CriterionReview[];
  // Record that the limit of the subscription stopped a trial made for this look, as a call that was refused.
  refused: (look: 1 | 2, who: Looker, standing: Extract<Standing, { kind: 'limit' }>) => RoleCallRow;
}

export type Looks =
  // The order was decided while a call ran.
  | { kind: 'overtaken'; calls: RoleCallRow[] }
  // The limit of the subscription: the order waits for its end, and the review is made anew.
  | { kind: 'waits'; calls: RoleCallRow[]; on: RoleCallRow }
  | {
      kind: 'looked';
      calls: RoleCallRow[];
      criteria: CriterionReview[];
      looks: ReviewLook[];
      // A person decides: nobody looked, or one of the two evaluators let a known fault through in its trial.
      asks: boolean;
      conclusion: JudgmentConclusion;
      // The call the conclusion rests on last.
      by: RoleCallRow | null;
    };

interface Done {
  look: ReviewLook;
  call: RoleCallRow | null;
  reviews: CriterionReview[] | null;
  // Not made because no evaluator for it had a clean trial.
  unfit: boolean;
}

export async function lookTwice(input: LooksInput): Promise<Looks> {
  const calls: RoleCallRow[] = [];

  // One look: the first of `ways` that has a clean trial and answers.
  const look = async (number: 1 | 2, ways: readonly Looker[], asked: JudgeCriterion[]): Promise<Done | Extract<Looks, { kind: 'overtaken' | 'waits' }>> => {
    let last: { who: Looker | null; model: string | null; why: string; call: RoleCallRow | null; unfit?: boolean } = { who: null, model: null, why: 'The agent has no model to look with.', call: null };
    // Null where its trial is clean; the refused call where the limit stopped the trial.
    const fit = async (who: Looker, answered: readonly string[]): Promise<{ why: string; unfit: boolean } | RoleCallRow | null> => {
      const standing = await input.standing(who, answered);
      if (standing.kind === 'clean') return null;
      if (standing.kind === 'limit') return input.refused(number, who, standing);
      if (standing.kind === 'not_offered') return { why: standing.why, unfit: false };
      if (standing.kind === 'other_model') return { why: standing.why, unfit: true };
      return { why: `Its trial with the cases that ship with Vigivela was not clean (${standing.trial.runId}): ${standing.trial.reason}`, unfit: true };
    };
    ways: for (const who of ways) {
      const unfit = await fit(who, []);
      if (unfit !== null) {
        if ('callId' in unfit) return { kind: 'waits', calls: [...calls, unfit], on: unfit };
        last = { who, model: null, call: last.call, ...unfit };
        continue;
      }
      // A call that fails is made once more.
      for (let tries = 0; tries < 2; tries++) {
        const call = await input.ask(number, who, asked);
        if (call === null) return { kind: 'overtaken', calls };
        if (typeof call === 'string') {
          last = { who, model: null, why: call, call: last.call };
          break ways;
        }
        calls.push(call);
        const response = call.response as JudgeResponse | null;
        const wrote = writersOf(response?.usage ?? []);
        const model = wrote[0] ?? null;
        if (response?.kind === 'verdicts') {
          const not = who.weaker(model) ? { why: `${model} answered, which is weaker than the model that did the work.`, unfit: false } : await fit(who, wrote);
          if (not === null) {
            const reviews = input.reviews(call, response, who);
            const unsettled = reviews.filter((r) => r.result === 'pending').map((r) => r.criterionId);
            return { look: { look: number, evaluator: evaluatorActor(who.adapter, who.effort), model, why: null, ...(unsettled.length > 0 ? { unsettled } : {}) }, call, reviews, unfit: false };
          }
          if ('callId' in not) return { kind: 'waits', calls: [...calls, not], on: not };
          last = { who, model, call, ...not };
          continue ways;
        }
        last = { who, model, why: response ? judgeFailureSentence(response) : 'The evaluator gave no usable answer.', call };
        if (response?.notOffered) continue ways;
        if (passingOf(response) !== null) return { kind: 'waits', calls, on: call };
      }
      break;
    }
    return { look: { look: number, evaluator: last.who ? evaluatorActor(last.who.adapter, last.who.effort) : null, model: last.model, why: last.why }, call: last.call, reviews: null, unfit: last.unfit === true };
  };

  const own = evaluatorCriteria(input.workOrder);
  const first = own.length > 0 ? await look(1, [input.first], own) : null;
  if (first && 'kind' in first) return first;
  const second = await look(2, await input.second(), secondLookCriteria(input.workOrder, input.checked, input.hides));
  if ('kind' in second) return second;

  const made = [first, second].flatMap((d) => (d?.reviews ? [d] : []));
  const criteria = afterBothLooks(input.checked, first?.reviews ?? [], second.reviews ?? [], input.workOrder, input.before);
  // What failed goes back to the worker, whoever looked: a person is asked about a result that nothing speaks against.
  const asks = !criteria.some((c) => c.result === 'fail') && (made.length === 0 || first?.unfit === true || second.unfit);
  const looks = [first, second].flatMap((d) => (d ? [d.look] : []));
  return {
    kind: 'looked',
    calls,
    criteria,
    looks,
    asks,
    conclusion: conclusionOf({ criteria, looks }, asks, made.length, looks.flatMap((l) => (l.why ? [`${l.look === 1 ? 'First' : 'Second'} look: ${l.why}`] : []))),
    by: made.at(-1)?.call ?? second.call ?? first?.call ?? null,
  };
}

// What is not confirmed does not keep the result back; what fails does, and so does a look nobody fit could make.
function conclusionOf(review: Pick<Review, 'criteria' | 'looks'>, asks: boolean, made: number, missing: readonly string[]): JudgmentConclusion {
  const { criteria } = review;
  const failed = criteria.filter((c) => c.result === 'fail');
  if (failed.length > 0) {
    const byCheck = failed.filter((c) => c.evidence?.tool !== 'evaluator').map((c) => c.criterionId);
    const byLook = failed.filter((c) => c.evidence?.tool === 'evaluator').map((c) => `${c.criterionId}: ${c.evidence?.observed ?? ''}`);
    const looked = byLook.length > 0 ? `An evaluator failed ${byLook.join('; ')}` : made > 0 ? 'No evaluator found another fault.' : `No evaluator looked at the result. ${missing.join(' ')}`;
    return { verdict: 'deny', reason: `${byCheck.length > 0 ? `A check failed ${byCheck.join(', ')}. ` : ''}${looked}` };
  }
  if (asks) return { verdict: 'escalate', reason: `${made === 0 ? 'No evaluator looked at the result' : 'Only one of the two evaluators may look at the result'}, so a person decides. ${missing.join(' ')}` };
  const open = criteria.filter((c) => c.result !== 'pass').map((c) => c.criterionId);
  return {
    verdict: 'allow',
    reason: `No fault was found${missing.length > 0 ? ', by one evaluator only' : ' at either look'}.${open.length > 0 ? ` Not confirmed: ${open.join(', ')}.` : ''}${halfSeen(review).map((words) => ` T${words.slice(1)}.`).join('')}${missing.length > 0 ? ` ${missing.join(' ')}` : ''}`,
  };
}
