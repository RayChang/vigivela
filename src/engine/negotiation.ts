// The contract before work: what the evaluator's answer does to a draft, and
// what a change during work keeps of it. Pure functions over records.
import type { Criterion, HumanCheck, WorkOrder } from '../core/contracts.ts';
import type { NegotiateResponse, Objection } from '../executor/roles.ts';

export const WORKER_MARK = 'The worker said a person must judge it.';

// A judgment criterion: only a person or the evaluator can settle it.
const isJudgment = (c: Criterion): c is Criterion & { check: HumanCheck } => c.check.kind === 'human';

// The IDs of the criteria the evaluator may name: those only a judgment settles.
export function judgmentIds(draft: WorkOrder): Set<string> {
  return new Set(draft.criteria.filter(isJudgment).map((c) => c.id));
}

// "FIELD: MUST SAY; FIELD: MUST SAY", as the evaluator's objections are recorded and shown.
export function objectionText(objections: readonly Objection[]): string {
  return objections.map((o) => `${o.field}: ${o.mustSay}`).join('; ');
}

// The draft with what the evaluator agreed to written into its criteria: each
// procedure into its criterion's check, each mark as the evaluator's. A mark
// the worker set stays, and a marked criterion gets no procedure.
export function withAgreement(draft: WorkOrder, response: Extract<NegotiateResponse, { kind: 'agree' }>): WorkOrder {
  const procedures = new Map(response.procedures.map((p) => [p.criterionId, p.procedure]));
  const marks = new Map(response.needsPerson.map((m) => [m.criterionId, m.reason]));
  return {
    ...draft,
    criteria: draft.criteria.map((c): Criterion => {
      if (!isJudgment(c)) return c;
      const mark = c.check.needsPerson ?? (marks.has(c.id) ? { by: 'evaluator' as const, reason: marks.get(c.id) ?? '' } : undefined);
      const { procedure: _earlier, needsPerson: _mark, ...base } = c.check;
      if (mark) return { ...c, check: { ...base, needsPerson: mark } };
      const procedure = procedures.get(c.id);
      return { ...c, check: procedure === undefined ? base : { ...base, procedure } };
    }),
  };
}

// The criteria a change during work proposes, with what the agreement in force
// holds of each judgment criterion. One whose ID, expected and instructions are
// unchanged keeps its procedure and its mark; a changed or added one has no
// procedure (a person judges it); a mark its predecessor of the same ID had is
// kept, and the proposal cannot take a mark away.
export function carryOver(current: readonly Criterion[], proposed: readonly Criterion[]): Criterion[] {
  return proposed.map((c): Criterion => {
    const before = current.find((x) => x.id === c.id);
    if (!isJudgment(c) || !before || !isJudgment(before)) return c;
    const unchanged = before.expected === c.expected && before.check.instructions === c.check.instructions;
    const mark = before.check.needsPerson ?? c.check.needsPerson;
    const { procedure: _p, needsPerson: _m, ...base } = c.check;
    if (mark) return { ...c, check: { ...base, needsPerson: mark } };
    return { ...c, check: unchanged && before.check.procedure !== undefined ? { ...base, procedure: before.check.procedure } : base };
  });
}
