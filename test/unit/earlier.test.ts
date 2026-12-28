// The earlier checks of a series: which points of the orders before it an order is held to, and what a proposal can do
// about them.
import { afterAll, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckSet, Criterion, RegisteredCheck, WorkOrder } from '../../src/core/contracts.ts';
import { criteriaOf, heldTo, notSeenSince, pointsOf, type EarlierPoint, type Shown } from '../../src/engine/earlier.ts';
import type { Member } from '../../src/engine/series.ts';
import { takeBaseline } from '../../src/engine/checks.ts';
import type { ProposedCriterion, WorkOrderProposal } from '../../src/executor/adapter.ts';

const ROOT = mkdtempSync(join(tmpdir(), 'vgv-earlier-'));
afterAll(() => rmSync(ROOT, { recursive: true, force: true }));

const says = (id: string, path: string, text = id): Criterion & ProposedCriterion => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const judged = (id: string): Criterion => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: 'Look.', procedure: 'Print it.' } });
const registered = (name: string, appliesTo: string[] = []): RegisteredCheck => ({ name, expected: `${name} passes`, run: ['true'], timeoutSeconds: 10, unstable: false, appliesTo, dependsOn: [], hidden: [] });
const setOf = (...checks: RegisteredCheck[]): CheckSet => ({ digest: 'now', path: '.vigivela/checks.json', checks }) as unknown as CheckSet;
const runs = (id: string, name: string, standing = false): Criterion => ({ id, expected: `${name} passes`, check: { kind: 'command', ...registered(name), registration: 'then', standing } as Criterion['check'] });
const deliverables = (...paths: string[]) => paths.map((path) => ({ path, description: path }));

const shown = (place: number, criteria: Criterion[], paths: string[], more: Partial<WorkOrder> = {}, failed: string[] = []): Shown => ({
  orderId: `ord_${place}`,
  place,
  workOrder: { criteria, deliverables: deliverables(...paths), ...more } as WorkOrder,
  passed: new Set(criteria.map((c) => c.id).filter((id) => !failed.includes(id))),
});
const ids = (points: readonly EarlierPoint[]): string[] => points.map((p) => p.criterion.id);
const made = (points: readonly EarlierPoint[], proposal: Partial<WorkOrderProposal>, set?: CheckSet, current: WorkOrder | null = null) =>
  criteriaOf({ criteria: [], deliverables: deliverables('new.txt'), ...proposal }, points, current, set, (proposal.deliverables ?? deliverables('new.txt')).map((d) => d.path), ROOT);

test('what a program checked is a point for every later order, what the evaluator judged only for the last; what did not pass, was left to a person or was given up is none', () => {
  const person: Criterion = { id: 'P', expected: 'feels right', check: { kind: 'human', instructions: 'Try it.', needsPerson: { by: 'worker', reason: 'Taste.' } } };
  const one = shown(1, [says('A', 'a.txt'), says('OPEN', 'a.txt'), judged('J'), person, runs('check:unit', 'unit', true)], ['a.txt'], {}, ['OPEN']);
  assert.deepEqual(ids(pointsOf([one], false)), ['earlier:1:A', 'earlier:1:check:unit']);
  assert.deepEqual(ids(pointsOf([one], true)), ['earlier:1:A', 'earlier:1:J', 'earlier:1:check:unit']);
  assert.deepEqual(ids(pointsOf([shown(1, [judged('check:SCRIPTS')], ['package.json'])], true)), [], 'it speaks of the change of that order');
  assert.deepEqual(pointsOf([one], false)[0]?.criterion.from, { orderId: 'ord_1', place: 1, criterionId: 'A' });

  // The second carries the first's and gives one up: the third gets each point once, under the first's place.
  const again = { ...says('A', 'a.txt'), id: 'earlier:1:A', from: { orderId: 'ord_1', place: 1, criterionId: 'A' } };
  const two = shown(2, [says('B', 'b.txt'), again], ['b.txt']);
  assert.deepEqual(ids(pointsOf([one, two], false)), ['earlier:1:A', 'earlier:1:check:unit', 'earlier:2:B']);
  const undoes = shown(2, [says('B', 'b.txt')], ['b.txt'], { replaces: [{ criterion: 'earlier:1:A', expected: 'a.txt says A', reason: 'Asked for.' }] });
  assert.deepEqual(ids(pointsOf([one, undoes], false)), ['earlier:1:check:unit', 'earlier:2:B']);
});

test('a judged point is looked at again only where files of its order may have changed since', () => {
  const one = shown(1, [judged('J')], ['src/store']);
  const last = (points: readonly EarlierPoint[], path: string): string[] => made(points, { deliverables: deliverables(path) }).criteria.map((c) => c.id);
  assert.deepEqual(last(pointsOf([one], true), 'src/page.ts'), []);
  assert.deepEqual(last(pointsOf([one], true), 'src/store/db.ts'), ['earlier:1:J']);
  // An order between them changed it, whatever the last one does.
  assert.deepEqual(last(pointsOf([one, shown(2, [says('B', 'b.txt')], ['src/store/db.ts'])], true), 'src/page.ts'), ['earlier:1:J', 'earlier:2:B']);
});

test('a point counts from the orders since the last merge that the work stands on, and from one that found everything there; not from one that ended without a result', () => {
  const at = (place: number, line: number | null, state: string, more: Partial<Member> = {}): Member => ({ orderId: `ord_${place}`, place, line, joined: false, state, ...more }) as Member;
  const places = (upto: number, ...members: Member[]): number[] => heldTo(members, upto).map((m) => m.place);
  const joined = { joined: true };
  assert.deepEqual(places(2, at(1, 1, 'closed'), at(2, 2, 'waiting_for_person', joined), at(3, null, 'closed'), at(4, null, 'draft')), [1, 2]);
  assert.deepEqual(places(3, at(1, 1, 'closed'), at(2, 2, 'closed', joined), at(3, 3, 'closed'), at(4, null, 'draft')), [3], 'what came before the merge is in the main line');
  const both = [at(1, 1, 'waiting_for_person', joined), at(2, 3, 'waiting_for_person', joined), at(3, 2, 'waiting_for_person', joined), at(4, null, 'draft')];
  assert.deepEqual([places(3, ...both), places(1, ...both), places(0, ...both)], [[1, 3, 2], [1], []], 'in the order they joined, up to where the work stands');
});

test('what held once is named where nothing looked at it after a later order may have changed it', () => {
  const store = shown(1, [judged('J'), says('A', 'a.txt'), runs('U', 'unit')], ['src/store']);
  const later = (place: number, path: string, ...carries: Criterion[]): Shown => shown(place, [says(`N${place}`, 'n.txt'), ...carries], [path]);
  const [a, unit, look] = [{ ...says('A', 'a.txt'), id: 'earlier:1:A', from: {} }, { ...runs('U', 'unit'), id: 'earlier:1:U', from: {} }, { ...judged('J'), id: 'earlier:1:J', from: {} }] as unknown as [Criterion, Criterion, Criterion];
  const stale = (...results: Shown[]): string[] => [...notSeenSince(results)];
  assert.deepEqual(stale(store), []);
  // The last one was cancelled, so the evaluator was never asked again; the second had changed the same files.
  assert.deepEqual(stale(store, later(2, 'src/store/db.ts', a, unit)), ['earlier:1:J']);
  assert.deepEqual(stale(store, later(2, 'src/store/db.ts', a, unit, look)), []);
  assert.deepEqual(stale(store, later(2, 'src/page.ts', a, unit)), [], 'no later order worked on its files');
  // One more was added after the last look.
  assert.deepEqual(stale(store, later(2, 'src/store/db.ts', a, unit, look), later(3, 'src/store/db.ts', a, unit, says('N2', 'n.txt'))), ['earlier:1:J']);
  // The owner took the check away. One that an order runs under a name of its own is the same check.
  assert.deepEqual(stale(store, later(2, 'src/page.ts', a)), ['earlier:1:U']);
  assert.deepEqual(stale(store, later(2, 'src/page.ts', a, runs('mine', 'unit'))), []);
  // Given up on purpose, or looked at again and not confirmed there: that is said where it happened.
  const undoes = shown(2, [unit, look], ['src/store'], { replaces: [{ criterion: 'earlier:1:A', expected: 'a.txt says A', reason: 'Asked for.' }] });
  assert.deepEqual(stale(store, undoes, later(3, 'src/page.ts', unit)), []);
  assert.deepEqual(stale(store, shown(2, [a, unit, look], ['src/store'], {}, ['earlier:1:J']), later(3, 'src/store', a, unit)), []);
});

test('the service adds the points to a draft: no check runs twice, none runs that the owner no longer has, and no proposal can take their IDs', () => {
  const points = pointsOf([shown(1, [says('A', 'a.txt'), says('SAME', 'b.txt'), runs('U', 'unit'), runs('OLD', 'gone'), runs('L', 'lint')], ['a.txt']), shown(2, [runs('L', 'lint')], ['b.txt'])], false);
  const set = setOf(registered('unit', ['new.txt']), registered('lint'));
  const draft = made(points, { criteria: [says('B', 'new.txt'), { ...says('SAME', 'b.txt'), id: 'C' }, { ...says('X', 'x.txt'), id: 'earlier:9:X' }, { ...says('A', 'other.txt'), id: 'earlier:1:A' }] }, set);
  assert.deepEqual(draft.criteria.map((c) => c.id), ['B', 'C', 'check:unit', 'earlier:1:A', 'earlier:1:L']);
  assert.deepEqual(draft.criteria[3]?.check, says('A', 'a.txt').check, 'the point itself, not what the proposal made of it');
  const lint = draft.criteria[4]?.check;
  assert.equal(lint?.kind === 'command' && lint.registration, 'now');
  assert.deepEqual(draft.problems, []);
  assert.match(draft.notes.join('\n'), /^The proposed criterion earlier:9:X was left out[^\n]+\nearlier:1:OLD is not checked again: the check gone is no longer registered\.$/);
  assert.equal(draft.replaces.length, 0);
  // They hold already, so they say nothing of what is to be done.
  assert.deepEqual(takeBaseline(ROOT, { criteria: draft.criteria, deliverables: deliverables('a.txt') }, 'now', []).criteria.map((c) => c.criterionId), ['B', 'C']);
  assert.deepEqual(takeBaseline(ROOT, { criteria: draft.criteria, deliverables: deliverables('a.txt') }, 'now', []).uncheckedDeliverables, ['a.txt']);
});

test('a draft gives a point up by naming it, with the reason and in its words; a name that is no point gives nothing up', () => {
  const points = pointsOf([shown(1, [says('A', 'a.txt'), says('B', 'a.txt')], ['a.txt'])], false);
  const draft = made(points, { criteria: [says('N', 'new.txt')], replaces: [{ criterion: 'earlier:1:A', reason: 'The request takes it out.' }, { criterion: 'earlier:7:A', reason: 'No such.' }] });
  assert.deepEqual(draft.criteria.map((c) => c.id), ['N', 'earlier:1:B']);
  assert.deepEqual(draft.replaces, [{ criterion: 'earlier:1:A', expected: 'a.txt says A', reason: 'The request takes it out.' }]);
  assert.match(draft.notes.join(), /^earlier:7:A was named under "replaces" and is no point/);
});

test('a change during the work keeps the points that were agreed, whatever the series is by then, unless it gives one up', () => {
  const agreed = made(pointsOf([shown(1, [says('A', 'a.txt'), runs('U', 'unit')], ['a.txt'])], false), { criteria: [says('N', 'new.txt')] }, setOf(registered('unit')));
  const current = { ...agreed, deliverables: deliverables('new.txt') } as unknown as WorkOrder;
  // The proposal says nothing of them, and widens to where the check of the first order stands.
  const set = setOf(registered('unit', ['b.txt']));
  const wider = made([], { criteria: [says('N', 'new.txt'), says('M', 'b.txt')], deliverables: deliverables('new.txt', 'b.txt') }, set, current);
  assert.deepEqual(wider.criteria.map((c) => c.id), ['N', 'M', 'earlier:1:A', 'earlier:1:U']);
  assert.deepEqual(wider.replaces, []);
  const less = made([], { criteria: [says('N', 'new.txt')], replaces: [{ criterion: 'earlier:1:A', reason: 'It cannot be kept.' }] }, setOf(registered('unit')), current);
  assert.deepEqual([less.criteria.map((c) => c.id), less.replaces.map((r) => r.criterion)], [['N', 'earlier:1:U'], ['earlier:1:A']]);
});
