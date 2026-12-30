// The evaluator at the `accept` gate: which criteria it judges, what it is told,
// and what each of its verdicts becomes. Pure functions over records, so that a
// later slice can replay a judgment with no order: the request, the verdict
// mapping and the conclusion are functions of the files to read, the agreement
// and a recorder of runs.
import type { ArtifactRef, CheckEvidence, CommandRun, Criterion, CriterionReview, HumanCheck, Review, WorkOrder } from '../core/contracts.ts';
import type { ContextDocument } from '../executor/adapter.ts';
import { normalizeRelativePath } from '../core/workspace.ts';
import type { CriterionVerdict, JudgeAnswer, JudgeArtifact, JudgeCriterion, JudgeFinding, JudgeRequest, JudgeResponse } from '../executor/roles.ts';
import type { CheckRunOutcome } from '../store/checks.ts';
import { workerCriterion } from './holdout.ts';
import { startsWork } from './run-kind.ts';

// The limits of the `run` tool.
export const RUNS_PER_CALL = 20;
export const DEFAULT_RUN_SECONDS = 120;
export const MAX_RUN_SECONDS = 600;

// What the `run` tool says when it refuses.
export const RUN_NOT_ALLOWED = 'The accepted policy does not let the evaluator run commands (acceptance.evaluatorMayRun).';
export const RUN_CAP = `The evaluator may run at most ${RUNS_PER_CALL} commands in one call.`;
export const RUN_EMPTY = 'The command to run is empty: give a program and its arguments.';

// The time limit of one run: the default where none (or no usable one) is
// given, never above the maximum.
export function runSeconds(asked: number | undefined): number {
  if (asked === undefined || !Number.isFinite(asked) || asked <= 0) return DEFAULT_RUN_SECONDS;
  return Math.min(Math.ceil(asked), MAX_RUN_SECONDS);
}

const isHuman = (c: Criterion): c is Criterion & { check: HumanCheck } => c.check.kind === 'human';

// The criteria the evaluator judges (J10): a check of kind `human` that holds
// the evaluator's procedure and is not marked as needing a person.
export function evaluatorCriteria(workOrder: WorkOrder): JudgeCriterion[] {
  return workOrder.criteria.flatMap((c) => (isHuman(c) && c.check.procedure !== undefined && c.check.needsPerson === undefined ? [{ criterionId: c.id, expected: c.expected, procedure: c.check.procedure }] : []));
}

// Why a judgment criterion is not the evaluator's: a person must judge it.
export function leftToPerson(workOrder: WorkOrder): { criterionId: string; why: string }[] {
  return workOrder.criteria.flatMap((c) => {
    if (!isHuman(c)) return [];
    if (c.check.needsPerson !== undefined) return [{ criterionId: c.id, why: 'marked as needing a person' }];
    if (c.check.procedure === undefined) return [{ criterionId: c.id, why: 'no procedure was agreed' }];
    return [];
  });
}

export interface JudgeInput {
  order: { projectId: string; orderId: string; revision: number; originalRequest: string };
  call: number;
  roleCallId: string;
  workOrder: WorkOrder;
  criteria: JudgeCriterion[];
  artifacts: JudgeArtifact[];
  removed?: string[];
  // The results of the review's other criteria.
  evidence: CriterionReview[];
  mayRun: boolean;
  page?: boolean;
  context: ContextDocument[];
  answers: JudgeAnswer[];
}

// What the evaluator is told. Nothing the worker said about its work is in it:
// no summary, no answer text and no text of a question. The answers on record to
// its questions are a person's or a resolver's. The agreement is what a person approved.
export function judgeRequest(input: JudgeInput): JudgeRequest {
  return {
    purpose: 'judge',
    projectId: input.order.projectId,
    orderId: input.order.orderId,
    revision: input.order.revision,
    call: input.call,
    roleCallId: input.roleCallId,
    originalRequest: input.order.originalRequest,
    workOrder: input.workOrder,
    criteria: input.criteria.map((c) => ({ criterionId: c.criterionId, expected: c.expected, procedure: c.procedure })),
    artifacts: input.artifacts.map((a) => ({ path: a.path, digest: a.digest, size: a.size, ...(a.changed ? { changed: a.changed } : {}), ...(a.made ? { made: a.made } : {}) })),
    ...(input.removed?.length ? { removed: input.removed } : {}),
    evidence: input.evidence,
    mayRun: input.mayRun,
    ...(input.page ? { page: true as const } : {}),
    context: input.context,
    answers: input.answers.map((a) => ({ questionId: a.questionId, answer: a.answer, ...(a.answeredBy !== undefined ? { answeredBy: a.answeredBy } : {}) })),
  };
}

// A command the evaluator ran in this call, as the service recorded it.
export interface CallRun {
  runId: string;
  outcome: CheckRunOutcome | null;
  result: CommandRun | null;
  argv?: readonly string[] | null;
}

// A run counts when it ended by itself: not at its time limit, not stopped.
const counts = (run: CallRun): boolean => run.outcome === 'completed' && run.result !== null && !run.result.timedOut;

// What one verdict became.
export type Judged =
  | { criterionId: string; kind: 'pass'; runs: number; note: string }
  | { criterionId: string; kind: 'fail'; note: string }
  | { criterionId: string; kind: 'pending'; why: string; note: string };

// Whether a pass rests on a run of the work or on reading it: the evaluator's word, and "ran" only where a run it cites
// started more than a program that prints files. The service so makes the word more careful and never less; where a run printed
// a file with a program that can do more (an interpreter), the evaluator's word is all there is.
export const howSettled = (verdict: CriterionVerdict, callRuns: readonly CallRun[]): 'ran' | 'read' =>
  verdict.how === 'ran' && callRuns.some((r) => verdict.runs.includes(r.runId) && counts(r) && r.argv != null && startsWork(r.argv)) ? 'ran' : 'read';

export const onlyRead = (c: CriterionReview): boolean => c.evidence?.tool === 'evaluator' && c.evidence.args.how !== 'ran';

export const NO_RUN_CITED = 'the pass cites no run the service recorded';
export const CANNOT_JUDGE = 'the evaluator cannot judge it';

// What a verdict becomes (J9). A `pass` counts only when it cites a run of this
// call that ended by itself; otherwise it waits for a person, as does
// `cannot_judge`. A `fail` returns the work.
export function judgeVerdict(verdict: CriterionVerdict, callRuns: readonly CallRun[]): Judged {
  const { criterionId, note } = verdict;
  switch (verdict.verdict) {
    case 'fail':
      return { criterionId, kind: 'fail', note };
    case 'cannot_judge':
      return { criterionId, kind: 'pending', why: CANNOT_JUDGE, note };
    case 'pass': {
      const cited = new Set(verdict.runs);
      const counted = callRuns.filter((r) => cited.has(r.runId) && counts(r));
      return counted.length > 0 ? { criterionId, kind: 'pass', runs: counted.length, note } : { criterionId, kind: 'pending', why: NO_RUN_CITED, note };
    }
  }
}

// An agent with file tools of its own sees absolute paths and may answer with one: `roots` are the places
// the project stood at for the call. The answer is kept with the path in the project, its words as well: they may be read
// far from this machine.
export function findingsInProject(response: JudgeResponse, roots: readonly string[]): JudgeResponse {
  if (response.kind !== 'verdicts') return response;
  const longest = [...roots].sort((a, b) => b.length - a.length);
  const words = (text: string): string =>
    longest.reduce((left, root) => {
      const [head = '', ...rest] = left.split(root);
      // Only the place itself: "/worker" is not in "/work".
      return rest.reduce((said, next) => (next.startsWith('/') ? said + next.slice(1) : /^[\w-]/.test(next) ? said + root + next : `${said}the project${next}`), head);
    }, text);
  const verdicts = response.verdicts.map((v) => ({ ...v, note: words(v.note) }));
  if (!response.findings) return { ...response, verdicts };
  const inProject = (raw: string): string => {
    const path = raw.trim().replace(/^`(.*)`$/, '$1');
    const root = roots.find((r) => path.startsWith(`${r}/`));
    return root === undefined ? path : path.slice(root.length + 1);
  };
  return { ...response, verdicts, findings: response.findings.map((f) => ({ ...f, path: inProject(f.path), what: words(f.what) })) };
}

// The path of the candidate a finding names, a line number after it left aside; null where it names none.
function candidatePath(path: string, candidate: ReadonlySet<string>): string | null {
  for (const p of [path, path.replace(/:\d+(?:[-:]\d+)*$/, '')]) {
    const normal = normalizeRelativePath(p);
    if (normal !== null && candidate.has(normal)) return normal;
  }
  return null;
}

interface Placed {
  faults: JudgeFinding[];
  older: JudgeFinding[];
  noted: JudgeFinding[];
}

// A finding counts when it lies in a file of the candidate. The worker may not
// change another file, so a fault there would send the work back without end: it is only noted.
// So is one that the evaluator says is older than the work, in a file that was there before it (`existed`).
function placed(findings: readonly JudgeFinding[], candidate: ReadonlySet<string>, existed: ReadonlySet<string>): Placed {
  const own = findings.map((f) => ({ ...f, path: candidatePath(f.path, candidate) ?? f.path }));
  const older = (f: JudgeFinding): boolean => f.before === true && existed.has(f.path);
  const inside = own.filter((f) => candidate.has(f.path));
  return { faults: inside.filter((f) => !older(f)), older: inside.filter(older), noted: own.filter((f) => !candidate.has(f.path)) };
}

const told = (findings: readonly JudgeFinding[]): string => findings.map((f) => `${f.path}: ${f.what}`).join(' ');

// Whether a criterion failed only for a finding beside it: its own verdict was not `fail`.
export const failedBeside = (c: CriterionReview): boolean => c.result === 'fail' && c.evidence?.tool === 'evaluator' && c.evidence.args.verdict !== 'fail';

// What a review says of a criterion that failed, so that two reviews can be compared. A finding beside the criterion is told
// apart by the files at fault, and what only the second look failed by that: after another failure it is a new fault.
export const failureName = (c: CriterionReview): string =>
  `${failedBeside(c) ? `${c.criterionId} (beside it, in ${c.evidence?.args.beside})` : c.criterionId}${bySecondLook(c) ? ' (at the second look)' : ''}`;

export const bySecondLook = (c: CriterionReview): boolean => c.evidence?.tool === 'evaluator' && c.evidence.args.look === 'second';

// The points of an accepted result that nothing confirmed.
export const openPoints = (review: Pick<Review, 'criteria'> | null | undefined): string[] => (review?.criteria ?? []).filter((c) => c.result !== 'pass').map((c) => c.criterionId);

// The points that pass though a look at them could settle nothing, by the look: two looks were made, and one says nothing of them.
export const halfSettled = (review: Pick<Review, 'criteria' | 'looks'> | null | undefined): { look: 1 | 2; points: string[] }[] =>
  (review?.looks ?? []).flatMap((l) => {
    const points = (l.unsettled ?? []).filter((id) => review?.criteria.find((c) => c.criterionId === id)?.result === 'pass');
    return points.length > 0 ? [{ look: l.look, points }] : [];
  });

export const halfSeen = (review: Parameters<typeof halfSettled>[0], named: (id: string) => string = (id) => id): string[] =>
  halfSettled(review).map(({ look, points }) => `the ${look === 1 ? 'first' : 'second'} look could not settle ${points.map(named).join(', ')}`);

// How an accepted result is spoken of, in the two forms the sentences take. A point is told in the words of `criteria`:
// its letter says nothing to the owner.
export const acceptedWords = (review: Accepted['review'], criteria: Accepted['criteria']): { passes: string; passed: string } => acceptedTogether([{ review, criteria }]);

export interface Accepted {
  review: Pick<Review, 'criteria' | 'looks'> | null | undefined;
  criteria: readonly Pick<Criterion, 'id' | 'expected'>[];
}

// The same for results that are offered as one. `since`: what held once and was not looked at again.
export function acceptedTogether(results: readonly Accepted[], since: readonly string[] = []): { passes: string; passed: string } {
  const quoted = (expected: string): string => `"${expected.trim().replace(/\s+/g, ' ').replace(/[.。]$/, '')}"`;
  const each = results.map(({ review, criteria }) => {
    const named = (id: string): string => {
      const expected = criteria.find((c) => c.id === id)?.expected ?? '';
      return expected.trim() === '' ? id : quoted(expected);
    };
    return { open: openPoints(review).map(named), once: halfSeen(review, named) };
  });
  const open = [...each.flatMap((e) => e.open), ...since.map((expected) => `${quoted(expected)} after the later orders`)];
  const once = each.flatMap((e) => e.once);
  if (open.length === 0) {
    const but = once.length > 0 ? ` (${once.join('; ')})` : '';
    return { passes: `Every criterion passes${but}`, passed: `The result passed every criterion${but}` };
  }
  const but = `(not confirmed: ${[open.join(', '), ...once].join('; ')})`;
  return { passes: `Everything that could be checked passes ${but}`, passed: `The result passed everything that could be checked ${but}` };
}

// What the second look is asked about: the evaluator's criteria, as at the first. Where there is none, what programs
// checked, with what they found; and where there is none of that either, what is left to a person, of which only a fault counts.
export function secondLookCriteria(workOrder: WorkOrder, checked: readonly CriterionReview[], hides: boolean): JudgeCriterion[] {
  const judged = evaluatorCriteria(workOrder);
  const own = workOrder.criteria.filter((c) => c.from === undefined);
  if (judged.some((j) => own.some((c) => c.id === j.criterionId))) return judged;
  const byProgram = own.filter((c) => !isHuman(c));
  // Only what the worker may know of a check, where one hides a path.
  const shownOf = (c: Criterion): CriterionReview | undefined => checked.filter((r) => r.criterionId === c.id).map((r) => workerCriterion(r, c, hides))[0];
  const mine = (byProgram.length > 0 ? byProgram : own).map((c) => ({
    criterionId: c.id,
    expected: c.expected,
    procedure: isHuman(c)
      ? c.check.instructions
      : `A program checked this and reported: ${shownOf(c)?.evidence?.observed ?? 'it passes'} Find out whether the work does what was expected, and not only what the program looked at.`,
  }));
  return [...mine, ...judged];
}

// A point that failed already and that the second look fails as well: the worker hears both. Whether two texts tell of
// the same fault the service cannot know. The point stays the first's; beside it stand the files at fault of either.
function failedTwice(base: CriterionReview, second: CriterionReview): CriterionReview {
  const [own, other] = [base.evidence, second.evidence];
  if (!own || !other) return base;
  if (own.tool !== 'evaluator') return { ...base, evidence: { ...own, observed: `${own.observed} An evaluator that looked at it says: ${other.observed}` } };
  const beside = [...new Set([own, other].flatMap((e) => (typeof e.args.beside === 'string' ? e.args.beside.split(', ') : [])))].join(', ');
  return {
    ...base,
    evidence: {
      ...own,
      args: { ...own.args, ...(other.args.verdict === 'fail' ? { verdict: 'fail' } : {}), ...(beside === '' ? {} : { beside }) },
      observed: `${own.observed} A second look, which did not know of the first, says: ${other.observed}`,
      runs: [...(own.runs ?? []), ...(other.runs ?? [])],
    },
  };
}

// A review's criteria after both looks. `before` is the review before it of the same agreement. `firstWeaker`: the first look
// was made by a model weaker than the work's.
//   - What the second look fails goes back like any other failure, though the first passed it.
//   - What failed already keeps that, with what the second look says of it where it fails it too.
//   - What it failed in the review before as well, and the first passes, the two cannot settle: with nothing else at fault the
//     point stays open (`pending`), with what the second saw.
//   - What the first could not judge takes the second's pass, and so does what the first only read and the second ran.
//   - What only a weaker first look passed, the second having left it unsettled or not spoken of it, is not confirmed.
export function afterBothLooks(checked: readonly CriterionReview[], first: readonly CriterionReview[], second: readonly CriterionReview[], agreed: WorkOrder, before: Pick<Review, 'criteria'> | null, firstWeaker = false): CriterionReview[] {
  const mayPass = new Set(evaluatorCriteria(agreed).map((c) => c.criterionId));
  const failedBefore = new Set((before?.criteria ?? []).filter((c) => c.result === 'fail' && bySecondLook(c)).map(failureName));
  const merged = checked.map((own): { review: CriterionReview; again: CriterionReview | null } => {
    const base = first.find((r) => r.criterionId === own.criterionId) ?? own;
    const found = second.find((r) => r.criterionId === own.criterionId);
    const onTheWeaker = firstWeaker && base.result === 'pass' && first.includes(base) && (!found?.evidence || found.result === 'pending');
    if (onTheWeaker) return { review: { ...base, result: 'pending', testedVersion: null, reviewer: 'person' }, again: null };
    if (!found?.evidence) return { review: base, again: null };
    if (base.result === 'fail') return { review: found.result === 'fail' ? failedTwice(base, found) : base, again: null };
    const said: CriterionReview = { ...found, evidence: { ...found.evidence, args: { ...found.evidence.args, look: 'second' } } };
    if (said.result === 'fail') return { review: said, again: base.result === 'pass' && failedBefore.has(failureName(said)) ? { ...said, result: 'pending', testedVersion: null, reviewer: 'person' } : null };
    const settles = base.result === 'pending' || (base.result === 'pass' && onlyRead(base) && !onlyRead(said));
    return { review: said.result === 'pass' && settles && mayPass.has(own.criterionId) ? said : base, again: null };
  });
  const settled = merged.some(({ review, again }) => review.result === 'fail' && again === null);
  return merged.map(({ review, again }) => (settled ? review : (again ?? review)));
}

// The review's entries for the criteria the evaluator judged. Each carries
// evidence of tool `evaluator`; a criterion left pending keeps reviewer `person`.
// A finding beside the criteria fails the criterion it stands nearest to, whatever
// that one's verdict is: the evidence keeps the verdict and names the files at fault.
export function judgedReviews(
  verdicts: readonly CriterionVerdict[],
  callRuns: readonly CallRun[],
  by: { actor: string; version: string | null; now: string },
  beside: { findings: readonly JudgeFinding[]; candidate: readonly string[]; existed?: readonly string[] } = { findings: [], candidate: [] },
): { reviews: CriterionReview[]; judged: Judged[] } {
  const candidate = new Set(beside.candidate);
  const existed = new Set(beside.existed ?? []);
  // One that names a criterion with no verdict here goes to the first: the fault is there whatever it was filed under.
  const judgedIds = new Set(verdicts.map((v) => v.criterionId));
  const found = verdicts.map((v, i) => placed(beside.findings.filter((f) => f.criterionId === v.criterionId || (i === 0 && !judgedIds.has(f.criterionId))), candidate, existed));
  const judged = verdicts.map((v, i): Judged => {
    const own = judgeVerdict(v, callRuns);
    const { faults, older, noted } = found[i] as Placed;
    const aside = `${older.length > 0 ? ` There before this work, and not held against it: ${told(older)}` : ''}${noted.length > 0 ? ` Seen outside the files of this work: ${told(noted)}` : ''}`;
    if (faults.length === 0) return { ...own, note: `${own.note}${aside}` };
    return { criterionId: v.criterionId, kind: 'fail', note: `${own.kind === 'fail' ? `${v.note} ` : ''}Broken beside the criterion: ${told(faults)}${aside}` };
  });
  const filesAtFault = (i: number): string => [...new Set(found[i]?.faults.map((f) => f.path))].join(', ');
  const reviews = verdicts.map((v, i): CriterionReview => {
    const outcome = judged[i] as Judged;
    const cited = new Set(v.runs);
    const evidence: CheckEvidence = {
      tool: 'evaluator',
      args: { verdict: v.verdict, ...(outcome.kind === 'pass' ? { how: howSettled(v, callRuns) } : {}), ...(filesAtFault(i) === '' ? {} : { beside: filesAtFault(i) }) },
      passed: outcome.kind === 'pass',
      observed: outcome.note,
      testedDigest: null,
      checkedAt: by.now,
      runs: callRuns.filter((r) => cited.has(r.runId) && r.result !== null).map((r) => r.result as CommandRun),
    };
    if (outcome.kind === 'pending') return { criterionId: v.criterionId, result: 'pending', testedVersion: null, evidence, reviewer: 'person' };
    return { criterionId: v.criterionId, result: outcome.kind, testedVersion: by.version, evidence, reviewer: by.actor };
  });
  return { reviews, judged };
}

export interface JudgmentConclusion {
  verdict: 'allow' | 'deny' | 'escalate';
  reason: string;
}

// The conclusion at `accept` from what the verdicts became and the criteria no
// evaluator was asked about. `allow`: nothing is left to a person and nothing
// failed. `deny`: a criterion the evaluator failed returns the work.
// `escalate`: a person must judge.
export function judgmentConclusion(judged: readonly Judged[], unasked: readonly { criterionId: string; why: string }[]): JudgmentConclusion {
  const failed = judged.flatMap((j) => (j.kind === 'fail' ? [j] : []));
  if (failed.length > 0) return { verdict: 'deny', reason: `The evaluator failed ${failed.map((f) => `${f.criterionId}: ${f.note}`).join('; ')}` };
  const waits = [...judged.flatMap((j) => (j.kind === 'pending' ? [{ criterionId: j.criterionId, why: j.why }] : [])), ...unasked];
  if (waits.length > 0) return { verdict: 'escalate', reason: `A person must judge ${waits.map((w) => `${w.criterionId}: ${w.why}`).join('; ')}.` };
  return {
    verdict: 'allow',
    reason: `The evaluator judged every criterion left to a judgment: ${judged.flatMap((j) => (j.kind === 'pass' ? [`${j.criterionId} pass (${j.runs} run(s))`] : [])).join('; ')}`,
  };
}

// The sentence for a role that gave no verdict, from its response.
export function judgeFailureSentence(response: { kind: 'unavailable'; reason: string; detail: string } | { kind: 'error'; message: string }): string {
  return response.kind === 'unavailable' ? `The evaluator could not be asked (${response.reason}: ${response.detail}).` : `The evaluator gave no usable answer (${response.message}).`;
}
