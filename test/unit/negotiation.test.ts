// The contract before work: what the evaluator's agreement writes into a draft,
// and what a change during work keeps of it.
import { afterAll, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Criterion, WorkOrder } from '../../src/core/contracts.ts';
import { carryOver, objectionText, withAgreement } from '../../src/engine/negotiation.ts';
import { parseProposal } from '../../src/executor/adapter.ts';
import { judgmentIds } from '../../src/executor/roles.ts';
import { resolveCriteria } from '../../src/engine/registered.ts';

// A project with nothing in it: no criterion here reads a file.
const EMPTY = mkdtempSync(join(tmpdir(), 'vgv-empty-'));
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

const human = (id: string, instructions = `Look at ${id}.`, extra: Record<string, unknown> = {}): Criterion => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions, ...extra } }) as Criterion;
const tool: Criterion = { id: 'T', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } };
const draftOf = (criteria: Criterion[]): WorkOrder => ({ criteria }) as WorkOrder;
const agree = (procedures: { criterionId: string; procedure: string }[], needsPerson: { criterionId: string; reason: string }[] = []) => ({ kind: 'agree' as const, procedures, needsPerson, usage: [] });

test('only the criteria a judgment settles can be named by the evaluator, and not one whose procedure an earlier order of the series agreed', () => {
  const earlier = { ...human('earlier:1:H', 'Look.', { procedure: 'As agreed.' }), from: { orderId: 'ord_1', place: 1, criterionId: 'H' } };
  const draft = draftOf([tool, human('H'), human('J'), earlier]);
  assert.deepEqual([...judgmentIds(draft)], ['H', 'J']);
  assert.deepEqual(withAgreement(draft, agree([{ criterionId: 'H', procedure: 'Read.' }])).criteria[3], earlier);
});

test('objections are written as field and what it must say', () => {
  assert.equal(objectionText([{ field: 'criteria', mustSay: 'Name the file.' }, { field: 'scope', mustSay: 'Say what is out.' }]), 'criteria: Name the file.; scope: Say what is out.');
});

test('an agreement writes each procedure and each mark; a mark the worker set stays and the mark wins over a procedure', () => {
  const worker = { by: 'worker', reason: 'The worker said a person must judge it.' };
  const draft = draftOf([tool, human('H'), human('W', 'Look at W.', { needsPerson: worker }), human('M'), human('N')]);
  const agreed = withAgreement(draft, agree([{ criterionId: 'H', procedure: 'Read the page.' }, { criterionId: 'W', procedure: 'Ignored.' }], [{ criterionId: 'M', reason: 'Taste.' }]));
  assert.deepEqual(
    agreed.criteria.map((c) => c.check),
    [
      tool.check,
      { kind: 'human', instructions: 'Look at H.', procedure: 'Read the page.' },
      { kind: 'human', instructions: 'Look at W.', needsPerson: worker },
      { kind: 'human', instructions: 'Look at M.', needsPerson: { by: 'evaluator', reason: 'Taste.' } },
      // Named in neither list: a person judges it.
      { kind: 'human', instructions: 'Look at N.' },
    ],
  );
  assert.equal(draft.criteria[1]?.check.kind === 'human' && draft.criteria[1].check.procedure, undefined, 'the draft itself is not changed');
});

test('a change during work keeps the procedure and the mark of an unchanged criterion, drops the procedure of a changed one and never drops a mark', () => {
  const mark = { by: 'evaluator', reason: 'Taste.' };
  const current = [human('H', 'Look at H.', { procedure: 'Read the page.' }), human('C', 'Look at C.', { procedure: 'Read C.' }), human('M', 'Look at M.', { needsPerson: mark }), tool];
  // The proposal restates the criteria as the worker writes them: no procedure, no mark.
  const proposed = [human('H'), { ...human('C', 'Look at C more closely.') }, human('M', 'Look at M differently.'), human('NEW'), tool];
  const kept = carryOver(current, proposed);
  assert.deepEqual(
    kept.map((c) => c.check),
    [
      { kind: 'human', instructions: 'Look at H.', procedure: 'Read the page.' },
      { kind: 'human', instructions: 'Look at C more closely.' },
      { kind: 'human', instructions: 'Look at M differently.', needsPerson: mark },
      { kind: 'human', instructions: 'Look at NEW.' },
      tool.check,
    ],
  );
  // A criterion whose expected text changed has no procedure either.
  const [reworded] = carryOver(current, [{ ...human('H'), expected: 'H reads better' }]);
  assert.deepEqual(reworded?.check, { kind: 'human', instructions: 'Look at H.' });
});

test('a proposal may mark a human criterion as a person\'s; the service stores who said it', () => {
  const resolved = resolveCriteria(
    [
      { id: 'A', expected: 'reads well', check: { kind: 'human', instructions: 'Look.', needsPerson: true } },
      { id: 'B', expected: 'reads well too', check: { kind: 'human', instructions: 'Look again.' } },
    ],
    undefined,
    [],
    undefined,
    EMPTY,
  );
  assert.deepEqual(
    resolved.criteria.map((c) => c.check),
    [
      { kind: 'human', instructions: 'Look.', needsPerson: { by: 'worker', reason: 'The worker said a person must judge it.' } },
      { kind: 'human', instructions: 'Look again.' },
    ],
  );
});

const proposalWith = (check: Record<string, unknown>): unknown => ({
  goal: 'g',
  scope: null,
  constraints: [],
  deliverables: [{ path: 'a.txt', description: 'a' }],
  criteria: [{ id: 'A', expected: 'e', check }],
  requiredCapabilities: [],
  budget: { maxTokens: null, maxAttempts: 2 },
  stopConditions: [],
  impactStudy: null,
});

test('a proposal may carry needsPerson: true on a human check, and never a procedure or another value', () => {
  assert.deepEqual(parseProposal(proposalWith({ kind: 'human', instructions: 'Look.', needsPerson: true })).criteria[0]?.check, { kind: 'human', instructions: 'Look.', needsPerson: true });
  assert.deepEqual(parseProposal(proposalWith({ kind: 'human', instructions: 'Look.' })).criteria[0]?.check, { kind: 'human', instructions: 'Look.' });
  for (const value of [false, 'yes', 1, null]) {
    assert.throws(() => parseProposal(proposalWith({ kind: 'human', instructions: 'Look.', needsPerson: value })), /needsPerson must be true when given/, JSON.stringify(value));
  }
  assert.throws(() => parseProposal(proposalWith({ kind: 'human', instructions: 'Look.', procedure: 'Do this.' })), /procedure is written by the evaluator: a proposal cannot set it/);
});
