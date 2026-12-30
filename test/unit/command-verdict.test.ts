// From runs to a verdict, and from a proposal to the criteria of a draft.
import { afterAll, afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckSet, CommandCheck, CommandRun, Criterion, RegisteredCheck } from '../../src/core/contracts.ts';
import { commandVerdict, laterVerdict, readOnlyNote, reviewCriteria, takeBaseline, versionLabel } from '../../src/engine/checks.ts';
import { commandCheckFrom, draftProblems, notRunNow, resolveCriteria, stillAccepted } from '../../src/engine/registered.ts';
import type { ProposedCriterion } from '../../src/executor/adapter.ts';
import type { ProjectId } from '../../src/core/ids.ts';
import { openDatabase } from '../../src/store/database.ts';
import { latestCheckSet } from '../../src/store/checks.ts';
import { insertProject } from '../../src/store/projects.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// A project with nothing in it: the paths here are compared as written, since no link leads anywhere.
const EMPTY = mkdtempSync(join(tmpdir(), 'vgv-empty-'));
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

const NOW = '2026-12-12T00:00:00.000Z';
const registered: RegisteredCheck = { name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], timeoutSeconds: 60, unstable: false, appliesTo: ['src'], dependsOn: ['test'], hidden: [] };
const set: CheckSet = { path: '.vigivela/checks.json', digest: `sha256:${'a'.repeat(64)}`, checks: [registered], acceptedBy: 'person:owner', acceptedAt: NOW };
const check: CommandCheck = commandCheckFrom(registered, set.digest, false);
const run = (exitCode: number | null, overrides: Partial<CommandRun> = {}): CommandRun => ({
  runId: 'run_1',
  exitCode,
  signal: null,
  timedOut: false,
  durationMs: 5,
  outputBytes: 0,
  outputDigest: `sha256:${'0'.repeat(64)}`,
  outputTail: '',
  ...overrides,
});

test('exit 0 within the time limit passes; anything else fails', () => {
  const pass = commandVerdict(check, [run(0)], null, NOW);
  assert.equal(pass.unverifiable, null);
  assert.deepEqual(
    { tool: pass.evidence.tool, args: pass.evidence.args, passed: pass.evidence.passed, observed: pass.evidence.observed, testedDigest: pass.evidence.testedDigest },
    { tool: 'command', args: { check: 'unit', run: '["bun","test"]' }, passed: true, observed: 'unit: exit 0.', testedDigest: null },
  );
  assert.equal(commandVerdict(check, [run(1)], null, NOW).evidence.passed, false);
  assert.equal(commandVerdict(check, [run(1)], null, NOW).unverifiable, null);
  const killed = commandVerdict(check, [run(null, { signal: 'SIGSEGV' })], null, NOW);
  assert.deepEqual([killed.evidence.passed, killed.evidence.observed, killed.unverifiable], [false, 'unit: ended by SIGSEGV.', null]);
  // A run that was stopped at the limit fails even if the process then exited 0.
  const late = commandVerdict(check, [run(0, { timedOut: true })], null, NOW);
  assert.deepEqual([late.evidence.passed, late.evidence.observed, late.unverifiable], [false, 'unit: timed out after 60 s.', null]);
});

test('a run that passed is no result where there is a doubt about it, and one that failed is one all the same', () => {
  const doubt = (): string => 'It ran no test.';
  const doubted = commandVerdict(check, [run(0)], null, NOW, undefined, doubt);
  assert.deepEqual([doubted.evidence.passed, doubted.evidence.observed, doubted.unverifiable], [false, 'It ran no test.', 'It ran no test.']);
  assert.equal(commandVerdict(check, [run(1)], null, NOW, undefined, doubt).unverifiable, null);
});

test('a write that was refused is told of only where the output speaks of one', () => {
  const refused = process.platform === 'darwin' ? 'mkdir: made: Operation not permitted' : "mkdir: cannot create directory 'made': Read-only file system";
  assert.match(readOnlyNote(`one\n${refused}\n`) ?? '', /"writes": true/);
  assert.equal(readOnlyNote('1 test failed\n'), null);
  // What git says on a Mac at each run behind the wall.
  assert.equal(readOnlyNote("git: error: couldn't create cache file '/var/folders/x/T/xcrun_db-hNCA4Ih' (errno=Operation not permitted)\n"), null);
});

test('runs that disagree, no run, and a command that could not run settle nothing', () => {
  const disagree = commandVerdict(check, [run(0), run(1)], null, NOW);
  assert.equal(disagree.unverifiable, 'The 2 runs of unit disagree (exit 0, exit 1). It fails now and then.');
  assert.equal(disagree.evidence.passed, false);
  assert.equal(disagree.evidence.runs?.length, 2);
  assert.equal(commandVerdict(check, [run(1), run(0)], null, NOW).unverifiable, 'The 2 runs of unit disagree (exit 1, exit 0). It fails now and then.');
  // Two runs that agree are a result, in either direction.
  assert.deepEqual([commandVerdict(check, [run(0), run(0)], null, NOW).evidence.passed, commandVerdict(check, [run(0), run(0)], null, NOW).unverifiable], [true, null]);
  assert.deepEqual([commandVerdict(check, [run(2), run(3)], null, NOW).evidence.passed, commandVerdict(check, [run(2), run(3)], null, NOW).unverifiable], [false, null]);
  assert.equal(commandVerdict(check, [], null, NOW).unverifiable, 'The command of unit was not run.');
  // A stated problem wins over a passing run.
  const problem = commandVerdict(check, [run(0)], 'report.txt changed while the checks ran.', NOW);
  assert.deepEqual([problem.evidence.passed, problem.unverifiable], [false, 'report.txt changed while the checks ran.']);
});

test('a review never passes a command criterion it has no verdict for', async () => {
  const root = await makeTempDir('vgv-verdict-');
  writeFileSync(join(root, 'a.txt'), 'x');
  const criteria: Criterion[] = [
    { id: 'A', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
    { id: 'U', expected: 'unit passes', check },
    { id: 'H', expected: 'reads well', check: { kind: 'human', instructions: 'Read it.' } },
  ];
  const without = reviewCriteria(root, criteria, NOW, new Map(), null, []);
  assert.deepEqual(
    without.criteria.map((c) => [c.criterionId, c.result]),
    [
      ['A', 'pass'],
      ['U', 'unverified'],
      ['H', 'pending'],
    ],
  );
  assert.deepEqual(without.unverifiable, [{ criterionId: 'U', reason: 'The command of unit was not run.' }]);

  const label = versionLabel([{ path: 'a.txt', digest: 'sha256:1' }, { path: 'b.txt', digest: 'sha256:2' }]);
  assert.equal(label, 'a.txt@sha256:1, b.txt@sha256:2');
  assert.equal(versionLabel([]), null);
  const withVerdict = reviewCriteria(root, criteria, NOW, new Map([['U', commandVerdict(check, [run(0)], null, NOW)]]), label, []);
  const u = withVerdict.criteria.find((c) => c.criterionId === 'U');
  assert.deepEqual([u?.result, u?.testedVersion, u?.reviewer], ['pass', label, 'reviewer:vigivela']);
  assert.deepEqual(withVerdict.unverifiable, []);
  const failing = reviewCriteria(root, criteria, NOW, new Map([['U', commandVerdict(check, [run(1)], null, NOW)]]), label, []);
  assert.equal(failing.criteria.find((c) => c.criterionId === 'U')?.result, 'fail');
});

test('the baseline runs no command, and a deliverable a command applies to counts as checked', async () => {
  const root = await makeTempDir('vgv-verdict-');
  const baseline = takeBaseline(
    root,
    {
      criteria: [{ id: 'U', expected: 'unit passes', check }],
      deliverables: [
        { path: 'src/a.ts', description: 'Code.' },
        { path: 'docs/a.md', description: 'Words.' },
      ],
    },
    NOW,
    [],
  );
  assert.deepEqual(baseline.criteria, []);
  assert.deepEqual(baseline.alreadyPassing, []);
  assert.deepEqual(baseline.uncheckedDeliverables, ['docs/a.md']);
});

test('a proposal can only name a registered check; the definition comes from the accepted set', () => {
  const proposed: ProposedCriterion[] = [
    { id: 'A', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
    { id: 'U', expected: 'the executor says: unit passes', check: { kind: 'command', name: 'unit' } },
    { id: 'X', expected: 'made up', check: { kind: 'command', name: 'made-up' } },
  ];
  const resolved = resolveCriteria(proposed, set, [], undefined, EMPTY);
  assert.deepEqual(resolved.criteria, [
    { id: 'A', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
    {
      id: 'U',
      expected: 'the executor says: unit passes',
      check: { kind: 'command', name: 'unit', run: ['bun', 'test'], timeoutSeconds: 60, unstable: false, appliesTo: ['src'], dependsOn: ['test'], hidden: [], registration: set.digest, standing: false },
    },
  ]);
  assert.deepEqual(resolved.problems, ['criterion X names the check "made-up", which is not registered for this project (registered: unit)']);
  // With nothing accepted, no command criterion resolves.
  const none = resolveCriteria(proposed, undefined, [], undefined, EMPTY);
  assert.deepEqual(
    none.criteria.map((c) => c.id),
    ['A'],
  );
  assert.equal(none.problems.length, 2);
  assert.match(none.problems[0] ?? '', /no check is registered; see "vigivela checks"/);
});

test('a frozen command stays usable only while the accepted checks carry the same command under its name', () => {
  assert.equal(stillAccepted(check, set), true);
  assert.equal(stillAccepted(check, undefined), false);
  assert.equal(stillAccepted(check, { ...set, checks: [] }), false);
  assert.equal(stillAccepted(check, { ...set, checks: [{ ...registered, run: ['bun', 'test', '--bail'] }] }), false);
  assert.equal(stillAccepted(check, { ...set, checks: [{ ...registered, name: 'other' }] }), false);
  // A change to anything but the command (the time limit, the paths) keeps it usable.
  assert.equal(stillAccepted(check, { ...set, digest: `sha256:${'b'.repeat(64)}`, checks: [{ ...registered, timeoutSeconds: 5, dependsOn: [] }] }), true);
  const criteria: Criterion[] = [
    { id: 'U', expected: 'unit passes', check },
    { id: 'A', expected: 'a.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
  ];
  assert.deepEqual(draftProblems({ criteria, deliverables: [] }, set, undefined, EMPTY), []);
  assert.deepEqual(draftProblems({ criteria, deliverables: [] }, undefined, undefined, EMPTY), ['U (unit) is no longer registered with the command shown']);
  // A standing check that applies to the deliverables must be among the criteria.
  const fileOnly = criteria.filter((c) => c.id === 'A');
  assert.deepEqual(draftProblems({ criteria: fileOnly, deliverables: [{ path: 'docs/a.md', description: '' }] }, set, undefined, EMPTY), []);
  assert.deepEqual(draftProblems({ criteria: fileOnly, deliverables: [{ path: 'src/a.ts', description: '' }] }, set, undefined, EMPTY), [
    'the check unit now applies to its deliverables and is not among its criteria',
  ]);
  assert.deepEqual(draftProblems({ criteria, deliverables: [{ path: 'src/a.ts', description: '' }] }, set, undefined, EMPTY), []);
});

test('outside: the yes is part of what was approved, so a check that gains or loses it is another one', () => {
  const beyond: RegisteredCheck = { ...registered, outside: true };
  const frozen = commandCheckFrom(beyond, set.digest, false);
  assert.equal(frozen.outside, true);
  assert.equal(Object.hasOwn(check, 'outside'), false);
  const withYes: CheckSet = { ...set, checks: [beyond] };
  assert.equal(stillAccepted(frozen, withYes), true);
  assert.equal(stillAccepted(frozen, set), false, 'the owner took the yes back');
  assert.equal(stillAccepted(check, withYes), false, 'agreed as one behind the wall');
  assert.match(notRunNow(registered, withYes, false) ?? '', /changed or removed the check unit/);
});

test('a check that waits for the others is open, and neither passed nor failed', () => {
  const waiting = laterVerdict({ ...check, outside: true }, NOW);
  assert.deepEqual([waiting.evidence.passed, waiting.unverifiable, waiting.later], [false, null, true]);
  const { criteria, unverifiable } = reviewCriteria(EMPTY, [{ id: 'E', expected: 'It works.', check: { ...check, outside: true } }], NOW, new Map([['E', waiting]]), null, []);
  assert.deepEqual([criteria[0]?.result, criteria[0]?.testedVersion, unverifiable], ['pending', null, []]);
  assert.match(criteria[0]?.evidence?.observed ?? '', /^unit was not run: it runs outside the wall, once every other check has passed\.$/);
});

test('doesNotCover: copied into the command check, and a draft is held to it like the other settings', () => {
  const withText: RegisteredCheck = { ...registered, doesNotCover: 'Says nothing about the screen.' };
  const accepted: CheckSet = { ...set, checks: [withText] };
  const frozen = commandCheckFrom(withText, accepted.digest, false);
  assert.equal(frozen.doesNotCover, 'Says nothing about the screen.');
  assert.equal('doesNotCover' in commandCheckFrom(registered, set.digest, false), false);
  const draft = (c: CommandCheck): { criteria: Criterion[]; deliverables: [] } => ({ criteria: [{ id: 'U', expected: 'unit passes', check: c }], deliverables: [] });
  assert.deepEqual(draftProblems(draft(frozen), accepted, undefined, EMPTY), []);
  const other = ['U (unit) is registered with other settings than shown'];
  // The draft lacks the text the accepted check has, or carries another one, or carries one the accepted check lacks.
  assert.deepEqual(draftProblems(draft(commandCheckFrom(registered, set.digest, false)), accepted, undefined, EMPTY), other);
  assert.deepEqual(draftProblems(draft({ ...frozen, doesNotCover: 'Another text.' }), accepted, undefined, EMPTY), other);
  assert.deepEqual(draftProblems(draft(frozen), set, undefined, EMPTY), other);
  // Both lack it: equal.
  assert.deepEqual(draftProblems(draft(commandCheckFrom(registered, set.digest, false)), set, undefined, EMPTY), []);
});

test('doesNotCover: a check set stored before the field reads back without it, and a draft made from it still fits', async () => {
  const base = await makeTempDir('vgv-notcovered-db-');
  const db = openDatabase(join(base, 'v.db'));
  const project = 'prj_old' as ProjectId;
  insertProject(db, project, base, NOW);
  const old = { name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], timeoutSeconds: 60, unstable: false, appliesTo: ['src'], dependsOn: ['test'], hidden: [] };
  db.query('INSERT INTO project_check_sets (set_id, project_id, path, digest, checks, accepted_by, accepted_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run('set_1', project, 'p', set.digest, JSON.stringify([old]), 'person:x', NOW);
  const stored = latestCheckSet(db, project);
  assert.equal(stored?.checks[0]?.doesNotCover, undefined);
  assert.equal('doesNotCover' in (stored?.checks[0] ?? {}), false);
  const copied = commandCheckFrom(stored?.checks[0] as RegisteredCheck, set.digest, false);
  assert.equal('doesNotCover' in copied, false);
  assert.deepEqual(draftProblems({ criteria: [{ id: 'U', expected: 'unit passes', check: copied }], deliverables: [] }, stored, undefined, EMPTY), []);
  db.close();
});
