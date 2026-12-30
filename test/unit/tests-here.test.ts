// What is said of a project's tests from their last trying: whether they run on this machine, and if not, why.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import type { ChecksTried, FailedTry, FoundCheck, TriedCheck } from '../../src/core/contracts.ts';
import type { ProjectId } from '../../src/core/ids.ts';
import { doubtfulPass, fairRuns, needsNoPorts, nextRun, testsHere } from '../../src/engine/tests-here.ts';
import { keepTry, lastTry } from '../../src/store/checks.ts';
import { openDatabase } from '../../src/store/database.ts';
import { cleanup, makeTempDir } from '../helpers/harness.ts';

afterEach(cleanup);

const projectId = 'prj_1' as ProjectId;
const tried = (name: string, kind: FoundCheck['kind'], why: FailedTry['why'] | null): TriedCheck => ({ name, kind, run: [name], from: ['ci.yml'], turn: 1, passed: why === null, writes: false, seconds: 1, tests: null, failed: why === null ? null : { why, say: `Because of ${why}.`, tail: [] } });
const state = (results: TriedCheck[], more: Partial<ChecksTried> = {}): ChecksTried => ({ schemaVersion: 1, projectId, tryId: 'try_1', startedAt: '2026-12-30T10:00:00.000Z', endedAt: '2026-12-30T10:05:00.000Z', now: null, results, problem: null, ...more });

test('tests that cannot run here are told from tests that ran and did not pass, and from those that run', () => {
  const lint = tried('lint', 'lint', null);
  // None passed, and not for a fault of the project alone.
  assert.deepEqual(testsHere(state([lint, tried('test', 'test', 'program')]), ['lint'])?.can, 'not');
  assert.deepEqual(testsHere(state([lint, tried('unit', 'test', 'project'), tried('db', 'test', 'time')]), ['lint'])?.can, 'not');
  // They ran: what is wrong lies in the project, and an order can put it right.
  assert.deepEqual(testsHere(state([tried('test', 'test', 'project')]), [])?.can, 'fail');
  // It ran and holds no test: an order can add some.
  assert.deepEqual(testsHere(state([tried('test', 'test', 'no_tests')]), [])?.can, 'fail');
  // Some do.
  const some = testsHere(state([tried('test', 'test', 'project'), tried('unit', 'test', null), tried('db', 'test', 'no_tests')]), ['unit']);
  assert.deepEqual([some?.can, some?.failed.map((r) => r.name)], ['some', ['test', 'db']]);
  // All do, or its owner accepted by hand what had not passed.
  assert.equal(testsHere(state([lint, tried('test', 'test', null)]), ['lint', 'test']), null);
  assert.equal(testsHere(state([tried('test', 'test', 'program')]), ['test']), null);
  // Nothing was tried that is a test: nothing is known of them.
  assert.equal(testsHere(state([tried('lint', 'lint', 'program')]), []), null);
  assert.equal(testsHere(undefined, []), null);
  // The trying itself broke off.
  assert.deepEqual(testsHere(state([], { problem: 'no room' }), [])?.can, 'not');
  assert.deepEqual(testsHere(state([lint], { problem: 'no room' }), ['lint'])?.can, 'not');
  assert.equal(testsHere(state([lint], { problem: 'no room' }), ['lint', 'unit-tests']), null);
});

test('the last trying of a project is found again, with the reasons, and that of another project is not', async () => {
  const db = openDatabase(join(await makeTempDir('vgv-tries-'), 'test.db'));
  db.run('PRAGMA foreign_keys = OFF');
  assert.equal(lastTry(db, projectId), undefined);
  keepTry(db, state([tried('test', 'test', 'program')]));
  keepTry(db, state([tried('test', 'test', 'time')], { tryId: 'try_2', problem: 'it broke off' }));
  keepTry(db, state([], { tryId: 'try_3', projectId: 'prj_2' as ProjectId }));
  assert.deepEqual(lastTry(db, projectId), state([tried('test', 'test', 'time')], { tryId: 'try_2', problem: 'it broke off' }));
  db.close();
});

test('a pass is doubted where it ran no test, far fewer than when it was tried, or ended in a small part of that time and says nothing', () => {
  const check = { name: 'test', run: ['test'] };
  const run = (outputTail: string, seconds = 20): { outputTail: string; durationMs: number } => ({ outputTail, durationMs: seconds * 1000 });
  const before = (more: Partial<TriedCheck>): ChecksTried => state([{ ...tried('test', 'test', null), seconds: 30, ...more }]);
  assert.match(doubtfulPass(check, run(' 0 pass\n 0 fail\n'), undefined) ?? '', /^test ended without a fault and ran no test/);
  assert.match(doubtfulPass(check, run(' 4 pass\n 0 fail\n'), before({ tests: 400 })) ?? '', /ran 4 tests.* 400 when it was tried on 2026-12-30/);
  assert.match(doubtfulPass(check, run('done\n', 1), before({ tests: null })) ?? '', /ended after 1 s.* 30 s when it was tried on 2026-12-30/);
  // Where a hidden file could be read, nothing of what the output says is told.
  const hidden = ['ended without a fault and may not have run its tests', /\d/] as const;
  for (const said of [doubtfulPass(check, run(' 0 pass\n 0 fail\n'), undefined, true), doubtfulPass(check, run(' 4 pass\n 0 fail\n'), before({ tests: 400 }), true)]) {
    assert.ok(said?.includes(hidden[0]));
    assert.doesNotMatch(said ?? '', hidden[1]);
  }
  assert.equal(doubtfulPass(check, run(' 400 pass\n 0 fail\n'), before({ tests: 400 }), true), null);
  // Fewer, or faster, is no reason by itself.
  assert.equal(doubtfulPass(check, run(' 300 pass\n 0 fail\n', 1), before({ tests: 400 })), null);
  assert.equal(doubtfulPass(check, run('done\n', 10), before({ tests: null })), null);
  assert.equal(doubtfulPass(check, run('done\n', 0.1), before({ tests: null, seconds: 2 })), null);
  assert.equal(doubtfulPass(check, run('done\n', 0.1), undefined), null);
  // Another command by that name, and one that is no test.
  assert.equal(doubtfulPass(check, run('done\n', 1), before({ tests: null, run: ['other'] })), null);
  assert.equal(doubtfulPass({ name: 'lint', run: ['lint'] }, run('Usage: lint [files]\n'), undefined), null);
});

test('a check that passed without the ports starts without them; a failure then is no evidence, and one with them is', () => {
  const check = { name: 'test', run: ['test'], unstable: false };
  const without = state([{ ...tried('test', 'test', null), ports: false }]);
  assert.equal(needsNoPorts(check, without), true);
  assert.equal(needsNoPorts(check, state([tried('test', 'test', null)])), false);
  // Another command under the same name, and one that is run twice to be compared.
  assert.equal(needsNoPorts({ ...check, run: ['test', '--all'] }, without), false);
  assert.equal(needsNoPorts({ ...check, unstable: true }, without), false);
  assert.equal(needsNoPorts(check, undefined), false);
  type Outcome = { exitCode: number | null; timedOut: boolean };
  const bad: Outcome = { exitCode: 1, timedOut: false };
  const good: Outcome = { exitCode: 0, timedOut: false };
  const late: Outcome = { exitCode: null, timedOut: true };
  // What runs next, and what the runs come to: each outcome in turn, until nothing more is to be run.
  const course = (outcomes: Outcome[], withoutPorts: boolean, unstable = false): { ports: boolean[]; count: Outcome[] } => {
    const runs: Outcome[] = [];
    const ports: boolean[] = [];
    for (let next = nextRun(runs, withoutPorts, unstable); next !== null; next = nextRun(runs, withoutPorts, unstable)) {
      ports.push(next.ports);
      runs.push(outcomes[runs.length] ?? assert.fail('one run too many'));
    }
    return { ports, count: fairRuns(runs, withoutPorts) };
  };
  assert.deepEqual(course([good], false), { ports: [true], count: [good] });
  assert.deepEqual(course([bad, good], false), { ports: [true, true], count: [bad, good] });
  assert.deepEqual(course([bad, bad], false), { ports: [true, true], count: [bad, bad] });
  assert.deepEqual(course([late], false), { ports: [true], count: [late] });
  assert.deepEqual(course([good, bad], false, true), { ports: [true, true], count: [good, bad] });
  assert.deepEqual(course([good], true), { ports: [false], count: [good] });
  assert.deepEqual(course([bad, bad], true), { ports: [false, true], count: [bad] });
  assert.deepEqual(course([late, late], true), { ports: [false, true], count: [late] });
  // It needs the ports now, or it fails now and then: a third run without them tells the two apart.
  assert.deepEqual(course([bad, good, bad], true), { ports: [false, true, false], count: [good] });
  assert.deepEqual(course([bad, good, good], true), { ports: [false, true, false], count: [bad, good] });
});
