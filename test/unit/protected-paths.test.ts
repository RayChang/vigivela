// Standing checks, and the files an executor may not write because a check
// rests on them.
import { afterAll, afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CheckSet, ChecksFile, Criterion, Deliverable, RegisteredCheck } from '../../src/core/contracts.ts';
import { landingPath, reachOf, WorkspacePathError } from '../../src/core/workspace.ts';
import { checkWarnings, commandCheckFrom, draftProblems, pipelinesTouched, pipelineWarnings, notClear, protectedReason, resolveCriteria, restedOn, standingChecks, withinDeliverables, writeRefusal } from '../../src/engine/registered.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

// A project with nothing in it: the paths here are compared as written, since no link leads anywhere.
const EMPTY = mkdtempSync(join(tmpdir(), 'vgv-empty-'));
afterAll(() => rmSync(EMPTY, { recursive: true, force: true }));

const unit: RegisteredCheck = { name: 'unit', expected: 'The unit tests pass.', run: ['bun', 'test'], timeoutSeconds: 60, unstable: false, appliesTo: ['src', 'lib/core.ts'], dependsOn: ['test', 'package.json'], hidden: [] };
const lint: RegisteredCheck = { name: 'lint', expected: 'The style rules hold.', run: ['sh', './tools/lint.sh', '--strict'], timeoutSeconds: 60, unstable: false, appliesTo: [], dependsOn: [], hidden: [] };
const set: CheckSet = { path: '.vigivela/checks.json', digest: `sha256:${'a'.repeat(64)}`, checks: [unit, lint], acceptedBy: 'person:owner', acceptedAt: '2026-12-12T00:00:00.000Z' };
const deliver = (...paths: string[]): Deliverable[] => paths.map((path) => ({ path, description: path }));
const fileCriterion: Criterion = { id: 'A', expected: 'a exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } };
const unitCriterion: Criterion = { id: 'check:unit', expected: unit.expected, check: commandCheckFrom(unit, set.digest, true) };

test('a check stands for an order when one of its paths overlaps a deliverable', () => {
  const names = (paths: string[]): string[] => standingChecks(set, deliver(...paths)).map((c) => c.name);
  assert.deepEqual(names(['src/a.ts']), ['unit']);
  assert.deepEqual(names(['src']), ['unit']);
  assert.deepEqual(names(['lib']), ['unit'], 'a deliverable above the path');
  assert.deepEqual(names(['lib/core.ts']), ['unit']);
  assert.deepEqual(names(['lib/other.ts', 'docs/a.md', 'srcs/a.ts']), []);
  assert.deepEqual(names([]), []);
  assert.deepEqual(standingChecks(undefined, deliver('src/a.ts')), []);
  // The comparison is the write guard's: a path the guard would take as under
  // "src" gets the check, so an order is never refused the writes it lists.
  assert.deepEqual(names(['SRC/a.ts']), ['unit']);
  assert.deepEqual(names(['Lib']), ['unit']);
  // Where the deliverables lead through links counts as much as how they are written.
  assert.deepEqual(standingChecks(set, deliver('alias/a.ts'), ['alias/a.ts']), []);
  assert.deepEqual(
    standingChecks(set, deliver('alias/a.ts'), ['alias/a.ts', 'src/a.ts']).map((c) => c.name),
    ['unit'],
  );
  assert.deepEqual(
    standingChecks(set, deliver('everything'), ['everything', '']).map((c) => c.name),
    ['unit'],
    'a deliverable that leads to the project root',
  );
  // By name, whatever the order of the file.
  const more: RegisteredCheck = { ...unit, name: 'build', appliesTo: ['src'] };
  const order = (checks: RegisteredCheck[]): string[] => standingChecks({ ...set, checks }, deliver('src/a.ts')).map((c) => c.name);
  assert.deepEqual(order([unit, more, lint]), ['build', 'unit']);
  assert.deepEqual(order([more, lint, unit]), ['build', 'unit']);
});

test('a check of the whole project stands for every order that delivers something, and guards every write', () => {
  const whole: CheckSet = { ...set, checks: [{ ...unit, name: 'types', appliesTo: ['.'], dependsOn: [] }] };
  assert.deepEqual([standingChecks(whole, deliver('README.md')).length, standingChecks(whole, deliver('x'), ['']).length, standingChecks(whole, []).length], [1, 1, 0]);
  assert.match(writeRefusal(['docs/a.md'], whole, { criteria: [], deliverables: deliver('docs') }, EMPTY) ?? '', /^The check types applies to the whole project, and this revision does not carry it\./);
  const carried: Criterion = { id: 'check:types', expected: unit.expected, check: commandCheckFrom(whole.checks[0] as RegisteredCheck, set.digest, true) };
  assert.equal(writeRefusal(['docs/a.md'], whole, { criteria: [carried], deliverables: deliver('docs') }, EMPTY), null);
});

test('a word that names a script or a target is no path: an order that delivers a directory of that name rests on nothing', () => {
  const rests = (run: string[], path: string): string[] => restedOn({ criteria: [], deliverables: deliver(path) }, { ...set, checks: [{ ...lint, run }] });
  for (const run of [['bun', 'run', 'test'], ['npm', 'test'], ['pnpm', '--filter', 'web', 'run', 'test'], ['make', '-s', 'test'], ['just', 'test'], ['bun', 'test']]) assert.deepEqual(rests(run, 'test'), [], run.join(' '));
  // A file that is run, or read, is one still.
  assert.equal(rests(['bun', 'run', 'tools/check.ts'], 'tools/check.ts').length, 1);
  assert.equal(rests(['bun', 'run', 'lint', 'lint.json'], 'lint.json').length, 1);
  assert.equal(rests(['sh', 'test'], 'test').length, 1);
});

test('what a service at the remote runs by itself is named when an order may change it, however the path is written', () => {
  assert.deepEqual(pipelinesTouched(deliver('.github/workflows/ci.yml', 'src/a.ts', '.GitLab-ci.yml', '.githubby', 'docs/Jenkinsfile')), ['.github/workflows/ci.yml', '.GitLab-ci.yml']);
  assert.deepEqual(pipelineWarnings([]), []);
  assert.match(pipelineWarnings(['.github'])[0] ?? '', /what the service at the remote runs by itself, with the project's secrets, as soon as the branch arrives: \.github\.$/);
});

test('standing checks come last under IDs a proposal cannot use, and are not doubled', () => {
  const resolved = resolveCriteria(
    [
      { id: 'A', expected: 'a exists', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
      { id: 'check:unit', expected: 'Trust me.', check: { kind: 'human', instructions: 'Skip it.' } },
      { id: 'check:other', expected: 'Mine.', check: { kind: 'tool', tool: 'file_exists', path: 'a.txt' } },
      { id: 'U', expected: 'unit again', check: { kind: 'command', name: 'unit' } },
      { id: 'L', expected: 'lint too', check: { kind: 'command', name: 'lint' } },
    ],
    set,
    deliver('src/a.ts'),
    undefined,
    EMPTY,
  );
  assert.deepEqual(resolved.problems, []);
  assert.deepEqual(
    resolved.criteria.map((c) => [c.id, c.check.kind, c.check.kind === 'command' ? c.check.standing : null]),
    [
      ['A', 'tool', null],
      ['L', 'command', false],
      ['check:unit', 'command', true],
    ],
  );
  assert.deepEqual(resolved.criteria.at(-1), unitCriterion);
  // The ID of an attached check is replaced without a word: a proposal that
  // restates the agreement repeats it. Any other use of the prefix is reported.
  assert.deepEqual(resolved.notes, ['The proposed criterion check:other was left out: IDs that start with "check:" belong to the standing checks the service attaches.']);
  // The deliverable can reach the check's path through a link.
  const linked = resolveCriteria([], set, deliver('alias/a.ts'), ['alias/a.ts', 'src/a.ts'], EMPTY);
  assert.deepEqual(linked.criteria, [unitCriterion]);
  assert.deepEqual(linked.notes, []);
  // Where the check does not stand, a proposal may still name it.
  const elsewhere = resolveCriteria([{ id: 'U', expected: 'unit here too', check: { kind: 'command', name: 'unit' } }], set, deliver('docs/a.md'), undefined, EMPTY);
  assert.deepEqual(
    elsewhere.criteria.map((c) => [c.id, c.check.kind === 'command' ? c.check.standing : null]),
    [['U', false]],
  );
});

test('the configuration, what a check depends on, and the script it runs are protected', () => {
  const reason = (path: string, criteria: Criterion[] = []): string | null => protectedReason(path, set, criteria);
  assert.match(reason('.vigivela/checks.json') ?? '', /vigivela configuration/);
  assert.match(reason('.vigivela/anything/else') ?? '', /vigivela configuration/);
  assert.match(reason('.VIGIVELA/checks.json') ?? '', /vigivela configuration/);
  assert.equal(reason('test/a.test.ts'), 'the check unit depends on test');
  assert.equal(reason('test'), 'the check unit depends on test');
  assert.equal(reason('package.json'), 'the check unit depends on package.json');
  assert.equal(reason('Test/A.test.ts'), 'the check unit depends on test', 'case does not get around it');
  assert.equal(reason('tools/lint.sh'), 'the command of the check lint names it');
  assert.equal(reason('tools/other.sh'), null, 'only the named file, not its directory');
  assert.equal(reason('--strict'), 'the command of the check lint names it');
  // A file named as the value of an option is named too.
  const typed: RegisteredCheck = { ...lint, name: 'types', run: ['tsc', '--project=config/tsconfig.json', '-p', 'src', 'KEY=a=b/c.txt'] };
  const withTyped = (path: string): string | null => protectedReason(path, { ...set, checks: [typed] }, []);
  assert.equal(withTyped('config/tsconfig.json'), 'the command of the check types names it');
  assert.equal(withTyped('Config/TSConfig.json'), 'the command of the check types names it');
  assert.equal(withTyped('a=b/c.txt'), 'the command of the check types names it', 'the value is everything after the first "="');
  assert.equal(withTyped('config/other.json'), null);
  // A directory given as an argument is what the check examines as often as
  // what it rests on: it is not protected. The owner lists such a path in dependsOn.
  assert.equal(withTyped('src'), 'the command of the check types names it');
  assert.equal(withTyped('src/a.ts'), null);
  assert.equal(reason('testing/a.ts'), null);
  assert.equal(reason('package.json.bak'), null);
  assert.equal(reason('src/a.ts'), null, 'where a check applies is not what it rests on');
  // With nothing accepted, only the configuration is protected,
  assert.equal(protectedReason('test/a.test.ts', undefined, []), null);
  assert.match(protectedReason('.vigivela/checks.json', undefined, []) ?? '', /vigivela configuration/);
  // and a check frozen in the agreement protects its files even after the owner removed it.
  assert.equal(protectedReason('test/a.test.ts', { ...set, checks: [] }, [unitCriterion]), 'the check unit depends on test');
});

test('a protected file may be written only as a listed deliverable; where a standing check applies, only by an order that carries it', () => {
  const refusal = (paths: string[], criteria: Criterion[], deliverables: Deliverable[]): string | null => writeRefusal(paths, set, { criteria, deliverables }, EMPTY);
  assert.equal(refusal(['notes/a.md'], [fileCriterion], deliver('docs/a.md')), null, 'a file no check rests on is free, deliverable or not');
  assert.match(refusal(['test/a.test.ts'], [fileCriterion], deliver('docs/a.md')) ?? '', /^test\/a\.test\.ts is protected: the check unit depends on test\. An executor may write it only when the approved work order lists it as a deliverable\.$/);
  assert.equal(refusal(['test/a.test.ts'], [fileCriterion], deliver('test/a.test.ts')), null);
  assert.equal(refusal(['test/a.test.ts'], [fileCriterion], deliver('test')), null, 'a listed directory covers its files');
  assert.match(refusal(['test/b.test.ts'], [fileCriterion], deliver('test/a.test.ts')) ?? '', /protected/, 'a listed file does not cover its neighbours');
  assert.match(refusal(['test'], [fileCriterion], deliver('test/a.test.ts')) ?? '', /protected/, 'nor the directory above it');
  assert.match(refusal(['tools/lint.sh'], [fileCriterion], deliver('tools/other.sh')) ?? '', /the command of the check lint names it/);
  // The path the write lands on counts as much as the path that was asked for.
  assert.match(refusal(['alias/a.test.ts', 'test/a.test.ts'], [fileCriterion], deliver('alias')) ?? '', /^test\/a\.test\.ts is protected/);

  // Where a standing check applies.
  assert.match(
    refusal(['src/a.ts'], [fileCriterion], deliver('docs/a.md')) ?? '',
    /^src\/a\.ts is under src, where the check unit applies, and this revision does not carry that check\. A standing check is attached when a draft lists a deliverable it applies to: propose a change that lists this path\.$/,
  );
  assert.match(refusal(['src/a.ts'], [fileCriterion], deliver('src/a.ts')) ?? '', /does not carry that check/, 'listing the path is not enough: the check must be carried');
  assert.equal(refusal(['src/a.ts'], [fileCriterion, unitCriterion], deliver('src/a.ts')), null);
  assert.equal(refusal(['src/a.ts'], [fileCriterion, unitCriterion], deliver('docs/a.md')), null, 'an order that carries the check may write there');
  assert.match(refusal(['SRC/a.ts'], [fileCriterion], deliver('docs/a.md')) ?? '', /does not carry that check/);
  // A name that differs only in case opens a file only where the file system takes both for one (a Mac's).
  const mac = process.platform === 'darwin';
  const listed = refusal(['Test/check.ts'], [fileCriterion, unitCriterion], deliver('test/check.ts'));
  if (mac) assert.equal(listed, null);
  else assert.match(listed ?? '', /^Test\/check\.ts is protected: the check unit depends on test\./);
  assert.deepEqual([withinDeliverables('docs/a.md', ['docs']), withinDeliverables('Docs/a.md', ['docs']), withinDeliverables('Docs/a.md', [''])], [true, mac, true]);
  assert.equal(writeRefusal(['src/a.ts'], undefined, { criteria: [fileCriterion], deliverables: deliver('docs/a.md') }, EMPTY), null);
});

test('nothing in the secrets directory is written, whatever the work order lists', () => {
  const told = /^\.vigivela\/secrets\/keys\.env lies in the project's secrets directory \(\.vigivela\/secrets\), which no executor writes and no work order can list\.$/;
  // Listed by itself, by the directory, by the configuration directory, by the project as a whole.
  for (const listed of ['.vigivela/secrets/keys.env', '.vigivela/secrets', '.vigivela', 'docs/a.md']) {
    assert.match(writeRefusal(['.vigivela/secrets/keys.env'], set, { criteria: [fileCriterion], deliverables: deliver(listed) }, EMPTY) ?? '', told, listed);
    assert.match(writeRefusal(['.vigivela/secrets/keys.env'], undefined, { criteria: [], deliverables: deliver(listed) }, EMPTY) ?? '', told, listed);
  }
  // The directory itself, a file beside the key file, one below it; by the path asked for or the path the write lands on; in any case of letters.
  for (const path of ['.vigivela/secrets', '.vigivela/secrets/keys.env~', '.vigivela/secrets/deep/a.txt', '.VIGIVELA/Secrets/keys.env']) {
    assert.match(writeRefusal([path], set, { criteria: [fileCriterion], deliverables: deliver('.vigivela') }, EMPTY) ?? '', /which no executor writes and no work order can list\.$/, path);
  }
  assert.match(writeRefusal(['alias/keys.env', '.vigivela/secrets/keys.env'], set, { criteria: [fileCriterion], deliverables: deliver('alias') }, EMPTY) ?? '', told);
  // The rest of the configuration is as it was: written when the approved work order lists it.
  assert.equal(writeRefusal(['.vigivela/policy.json'], set, { criteria: [fileCriterion], deliverables: deliver('.vigivela') }, EMPTY), null);
  assert.match(writeRefusal(['.vigivela/policy.json'], set, { criteria: [fileCriterion], deliverables: deliver('docs/a.md') }, EMPTY) ?? '', /is protected: it is part of the vigivela configuration/);
  assert.equal(writeRefusal(['.vigivela/secretsx/a.txt'], set, { criteria: [fileCriterion], deliverables: deliver('.vigivela') }, EMPTY), null, 'a name that only begins like it is another directory');
});

test('a draft warns when its deliverables touch what a check rests on, or when the checks file is not the accepted one', () => {
  const same: ChecksFile = { status: 'ok', digest: set.digest, checks: set.checks };
  const warn = (paths: string[], file: ChecksFile = same): string[] => checkWarnings({ criteria: [fileCriterion], deliverables: deliver(...paths) }, set, file);
  assert.deepEqual(warn(['docs/a.md', 'src/a.ts']), []);
  assert.deepEqual(warn(['test/a.test.ts']), ['This order may change what a check rests on: test/a.test.ts (the check unit depends on test).']);
  assert.deepEqual(warn(['tools']), ['This order may change what a check rests on: tools (it holds files the check lint rests on).']);
  assert.deepEqual(warn(['.vigivela/checks.json', 'package.json']), [
    'This order may change what a check rests on: .vigivela/checks.json (it is part of the vigivela configuration of the project (.vigivela)); package.json (the check unit depends on package.json).',
  ]);
  const notAccepted = 'The checks file in the project is not the accepted one; only accepted checks are used (see "vigivela checks").';
  assert.deepEqual(warn(['docs/a.md'], { status: 'ok', digest: `sha256:${'b'.repeat(64)}`, checks: [] }), [notAccepted]);
  assert.deepEqual(warn(['docs/a.md'], { status: 'missing' }), [notAccepted]);
  assert.deepEqual(warn(['docs/a.md'], { status: 'invalid', digest: null, reason: 'broken' }), [notAccepted]);
  // Nothing accepted: a file in the project is one nobody accepted; no file is the normal case.
  const agreement = { criteria: [fileCriterion], deliverables: deliver('docs/a.md') };
  assert.deepEqual(checkWarnings(agreement, undefined, same), [notAccepted]);
  assert.deepEqual(checkWarnings(agreement, undefined, { status: 'invalid', digest: null, reason: 'broken' }), [notAccepted]);
  assert.deepEqual(checkWarnings(agreement, undefined, { status: 'missing' }), []);
});

test('a draft is held to the accepted check in every part it shows', () => {
  const carried: Criterion[] = [fileCriterion, { id: 'L', expected: 'lint too', check: commandCheckFrom(lint, set.digest, false) }, unitCriterion];
  const agreement = { criteria: carried, deliverables: deliver('src/a.ts') };
  const problems = (checks: RegisteredCheck[]): string[] => draftProblems(agreement, { ...set, checks }, undefined, EMPTY);
  assert.deepEqual(problems([unit, lint]), []);
  const other = 'check:unit (unit) is registered with other settings than shown';
  assert.deepEqual(problems([{ ...unit, timeoutSeconds: 61 }, lint]), [other]);
  assert.deepEqual(problems([{ ...unit, unstable: true }, lint]), [other]);
  assert.deepEqual(problems([{ ...unit, appliesTo: ['src'] }, lint]), [other]);
  assert.deepEqual(problems([{ ...unit, dependsOn: ['test'] }, lint]), [other]);
  assert.deepEqual(problems([{ ...unit, expected: 'Something else.' }, lint]), [other], 'the wording of a standing check is the owner\'s');
  assert.deepEqual(problems([unit, { ...lint, expected: 'Reworded.' }]), [], 'the wording of a named check is the proposal\'s');
  assert.deepEqual(problems([unit, { ...lint, timeoutSeconds: 5 }]), ['L (lint) is registered with other settings than shown']);
  // A changed command is said as such, and first.
  assert.deepEqual(problems([{ ...unit, run: ['bun', 'test', '--bail'], timeoutSeconds: 61 }, lint]), ['check:unit (unit) is no longer registered with the command shown']);
  // A standing check that the deliverables reach through a link must be carried too.
  const elsewhere = { criteria: [fileCriterion], deliverables: deliver('alias/a.ts') };
  assert.deepEqual(draftProblems(elsewhere, set, undefined, EMPTY), []);
  assert.deepEqual(draftProblems(elsewhere, set, ['alias/a.ts', 'src/a.ts'], EMPTY), ['the check unit now applies to its deliverables and is not among its criteria']);
});

test('the deliverables a check rests on are named one by one', () => {
  const rested = (...paths: string[]): string[] => restedOn({ criteria: [fileCriterion], deliverables: deliver(...paths) }, set);
  assert.deepEqual(rested('docs/a.md', 'src/a.ts'), []);
  assert.deepEqual(rested('test/a.test.ts', 'docs/a.md', 'tools'), ['test/a.test.ts (the check unit depends on test)', 'tools (it holds files the check lint rests on)']);
  assert.deepEqual(restedOn({ criteria: [fileCriterion], deliverables: deliver('test/a.test.ts') }, undefined), []);
});

test('deliverables reach where links lead', async () => {
  const root = await makeTempDir('vgv-reach-');
  await mkdir(join(root, 'src/deep'), { recursive: true });
  await writeFile(join(root, 'src/a.ts'), 'x');
  await symlink(join(root, 'src'), join(root, 'alias'));
  await symlink(join(root, 'src/a.ts'), join(root, 'a-link.ts'));
  await symlink(root, join(root, 'everything'));
  await symlink('/tmp', join(root, 'out'));
  await symlink(join(root, 'nowhere'), join(root, 'dangling'));
  assert.deepEqual(reachOf(root, ['src/a.ts', 'docs/new.md']), ['src/a.ts', 'docs/new.md']);
  assert.deepEqual(reachOf(root, ['alias/a.ts']), ['alias/a.ts', 'src/a.ts']);
  assert.deepEqual(reachOf(root, ['alias/deep/new.ts']), ['alias/deep/new.ts', 'src/deep/new.ts']);
  // A deliverable that is itself a link delivers into what it points to.
  assert.deepEqual(reachOf(root, ['alias']), ['alias', 'src']);
  assert.deepEqual(reachOf(root, ['a-link.ts']), ['a-link.ts', 'src/a.ts']);
  assert.deepEqual(reachOf(root, ['everything']), ['everything', '']);
  // Outside the project, or nowhere: nothing more is reached.
  assert.deepEqual(reachOf(root, ['out/x', 'out', 'dangling', '../x']), ['out/x', 'out', 'dangling', '../x']);
});

test('a write lands where its directories lead, links included', async () => {
  const root = await makeTempDir('vgv-landing-');
  await mkdir(join(root, 'test/deep'), { recursive: true });
  await writeFile(join(root, 'test/a.sh'), 'x');
  await symlink(join(root, 'test'), join(root, 'alias'));
  await symlink(join(root, 'test/a.sh'), join(root, 'link.sh'));
  await symlink('/tmp', join(root, 'out'));
  assert.equal(landingPath(root, 'test/a.sh'), 'test/a.sh');
  assert.equal(landingPath(root, 'alias/a.sh'), 'test/a.sh');
  assert.equal(landingPath(root, 'alias/deep/new/b.sh'), 'test/deep/new/b.sh');
  assert.equal(landingPath(root, 'new/dir/c.sh'), 'new/dir/c.sh');
  // A write replaces a link; it does not write through it.
  assert.equal(landingPath(root, 'link.sh'), 'link.sh');
  assert.throws(() => landingPath(root, 'out/x'), WorkspacePathError);
  assert.throws(() => landingPath(root, '../x'), WorkspacePathError);
});

test('work counts as clear only where the draft says so, an accepted check shows that it holds, nothing it rests on is touched, and no token is limited', () => {
  const clear = { workKind: { kind: 'clear' as const, reason: 'One function.', shownBy: 'check:unit' }, criteria: [fileCriterion, unitCriterion], deliverables: deliver('src/a.ts'), budget: { maxTokens: null, maxAttempts: 1 } };
  assert.equal(notClear(clear, set), null);
  const usual = (more: Partial<Parameters<typeof notClear>[0]>, checks: CheckSet | undefined = set): string => notClear({ ...clear, ...more }, checks) ?? 'clear';
  for (const kind of ['usual', 'large'] as const) assert.match(usual({ workKind: { ...clear.workKind, kind } }), /does not call it clear/);
  assert.match(notClear({ ...clear, workKind: undefined } as never, set) ?? '', /does not call it clear/, 'a draft from before there were kinds');
  for (const shownBy of [null, 'A', 'gone']) assert.match(usual({ workKind: { ...clear.workKind, shownBy } }), /no accepted check/, String(shownBy));
  // The checks were changed or taken away since the draft.
  assert.match(notClear(clear, undefined) ?? '', /no accepted check/);
  assert.match(usual({}, { ...set, checks: [lint] }), /no accepted check/);
  assert.match(usual({ deliverables: deliver('src/a.ts', 'test/a.test.ts') }), /a check rests on/);
  assert.match(usual({ budget: { maxTokens: 5000, maxAttempts: 3 } }), /tokens are limited/);
});
