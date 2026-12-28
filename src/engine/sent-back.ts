// What the executor is told of a review that failed: the reason kept with the
// event that sent the work back, and the same reason as the worker may know it
// later, when a check that hides a path was accepted in between.
import type { Criterion, CriterionReview, LeftOutChange, Review } from '../core/contracts.ts';
import { workerCriterion } from './holdout.ts';

const FAILURE_OUTPUT_CHARS = 800;

// What a failed criterion says to the executor that must correct the work. A
// failed command adds the end of its output: the exit status alone does not
// say what to fix.
function failureDetail(c: CriterionReview): string {
  const observed = c.evidence?.observed ?? 'no evidence';
  const output = c.evidence?.runs?.at(-1)?.outputTail.trim() ?? '';
  return output === '' ? observed : `${observed} Its output ends: ${output.slice(-FAILURE_OUTPUT_CHARS)}`;
}

const LEFT_OUT_WORDS: Record<LeftOutChange['reason'], string> = {
  out_of_scope: 'outside the deliverables',
  protected: 'protected',
  not_regular: 'not a plain file',
  too_large: 'too large',
  conflict: 'the project file changed meanwhile',
};

// What the candidate changed that was not brought into the project, as a
// sentence for the executor; empty when nothing was left out.
function leftOutNote(leftOut: readonly LeftOutChange[]): string {
  if (leftOut.length === 0) return '';
  const shown = leftOut.slice(0, 20).map((c) => `${c.path} (${c.change === 'delete' ? 'its removal: ' : ''}${LEFT_OUT_WORDS[c.reason]})`);
  const more = leftOut.length > shown.length ? ` and ${leftOut.length - shown.length} more` : '';
  return `. Not brought into the project from the work copy: ${shown.join('; ')}${more}`;
}

// Why the work comes back after a review: what failed and what stayed out. `hides`: whether an accepted check hides a path.
export function failedReview(review: Review, criteria: readonly Criterion[], leftOut: readonly LeftOutChange[], hides: boolean): string {
  const failed = review.criteria
    .filter((c) => c.result === 'fail')
    .map((c) => `${c.criterionId} (${failureDetail(workerCriterion(c, criteria.find((x) => x.id === c.criterionId), hides))})`);
  return `Review ${review.attempt}: ${review.passed}/${review.total} criteria pass. Failed: ${failed.join('; ')}${leftOutNote(leftOut)}`;
}

// A kept reason, now that a check hides a path. It is made anew from its review. What was added after it (why the work
// loop stopped) stays, where the kept text is one this function knows; from any other text nothing is taken over.
export function withoutOutput(kept: string, review: Review, criteria: readonly Criterion[], leftOut: readonly LeftOutChange[]): string {
  const now = failedReview(review, criteria, leftOut, true);
  const known = [now, failedReview(review, criteria, leftOut, false)].find((text) => kept.startsWith(text));
  return known === undefined ? now : now + kept.slice(known.length);
}
