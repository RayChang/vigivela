// The time budget (scripts/test-budget.ts) and the lock of the suite runner (scripts/test-suite.ts): the reader of the
// junit report, the rules of test/budget.json, the verdict before and after the second look, the entry made from
// measured runs, the lock that keeps one whole suite at a time, and what a run left behind. Pure functions, temporary
// directories and one idle process: no clock, no sleep, no test run.
import { afterEach, expect, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type AloneResult,
  type BudgetFile,
  checkBudgetFile,
  judge,
  type LastRun,
  machineKey,
  type MachineBudget,
  parseArgs,
  propose,
  readJunit,
  type Report,
  settle,
  timings,
  TOO_MANY,
} from '../../scripts/test-budget.ts';
import { leftBehind, releaseLock, takeLock } from '../../scripts/test-suite.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vgv-budget-'));
  dirs.push(dir);
  return dir;
}

const XML = `<?xml version="1.0" encoding="UTF-8"?>
<testsuites name="bun test" tests="5" time="12.5">
  <testsuite name="test/unit/a.test.ts" file="test/unit/a.test.ts" tests="1" time="2.5">
    <testcase name="plain &amp; &quot;quoted&quot; &lt;tag&gt; it&apos;s" classname="" time="1.25" file="test/unit/a.test.ts" />
    <testcase name="fails" classname="" time="0.5" file="test/unit/a.test.ts"><failure type="x">&lt;testcase name="not one" time="99" /&gt;</failure></testcase>
  </testsuite>
  <testsuite name="test/integration/b.test.ts" file="test/integration/b.test.ts" tests="3" time="0">
    <testsuite name="first" file="test/integration/b.test.ts" tests="1" time="7">
      <testcase name="same name" classname="first" time="7" file="test/integration/b.test.ts" />
    </testsuite>
    <testsuite name="second" file="test/integration/b.test.ts" tests="2" time="3">
      <testcase name="same name" classname="second" time="2" file="test/integration/b.test.ts" />
      <testcase name="skipped" classname="second" time="0" file="test/integration/b.test.ts"><skipped /></testcase>
    </testsuite>
  </testsuite>
</testsuites>
`;

test('the reader of a junit report: the total, a file as the larger of its own time and its parts, every test with its describe names, entities decoded', () => {
  const report = readJunit(XML);
  assert.equal(report.total, 12.5);
  // a.test.ts: its own 2.5 is larger than 1.25 + 0.5; b.test.ts: its own 0, the nested suites hold 7 + 3.
  assert.deepEqual(report.files, { 'test/unit/a.test.ts': 2.5, 'test/integration/b.test.ts': 10 });
  assert.deepEqual(
    report.tests.map((t) => [t.file, t.name, t.seconds]),
    [
      ['test/unit/a.test.ts', 'plain & "quoted" <tag> it\'s', 1.25],
      ['test/unit/a.test.ts', 'fails', 0.5],
      ['test/integration/b.test.ts', 'first > same name', 7],
      ['test/integration/b.test.ts', 'second > same name', 2],
      ['test/integration/b.test.ts', 'second > skipped', 0],
    ],
  );
});

test('a document that is not a junit report is refused with a clear error', () => {
  expect(() => readJunit('')).toThrow('not a junit report');
  expect(() => readJunit('{"tests": []}')).toThrow('not a junit report');
  expect(() => readJunit('<testsuites name="x"></testsuites>')).toThrow('no valid time');
  expect(() => readJunit('<testsuites time="1"><testsuite name="a" time="1"><testcase name="t" time="1"/></testsuites>')).toThrow('ends inside a <testsuite>');
  expect(() => readJunit('<testsuites time="1"><testsuite name="a" time="x"></testsuite></testsuites>')).toThrow('no valid time');
  expect(() => readJunit('<testsuites time="1"><testcase name="t" time="1"/></testsuites>')).toThrow('outside a suite');
});

test('the machine is named by platform and core count', () => {
  assert.equal(machineKey('linux', 4), 'linux-4');
  assert.equal(machineKey('darwin', 10), 'darwin-10');
});

function machine(over: Partial<MachineBudget> = {}): MachineBudget {
  return {
    run: { measured: 100, ceiling: 125 },
    singleTest: { seconds: 15 },
    files: { 'test/a.test.ts': { measured: 10, ceiling: 15 }, 'test/b.test.ts': { measured: 2, ceiling: 7 } },
    tests: [],
    ...over,
  };
}
function budgetOf(entry: MachineBudget, key = 'linux-4'): BudgetFile {
  return { machines: { [key]: entry } };
}

test('the rules of the budget file: each rule is refused once, and a sound file has no problem', () => {
  assert.deepEqual(checkBudgetFile(budgetOf(machine())), []);
  assert.deepEqual(checkBudgetFile(budgetOf(machine({ files: { 'test/a.test.ts': { measured: 10, ceiling: 15, reason: '' } } }))), []);
  const one = (entry: MachineBudget, key?: string) => checkBudgetFile(budgetOf(entry, key));
  // a file ceiling above max(m x 1.5, m + 5), after rounding up to 0.1 s
  assert.match(one(machine({ files: { 'test/a.test.ts': { measured: 10, ceiling: 15.1 } } })).join(), /file test\/a\.test\.ts.*no reason/);
  assert.deepEqual(one(machine({ files: { 'test/a.test.ts': { measured: 10, ceiling: 15.1, reason: 'waits for a 12 s limit' } } })), []);
  assert.deepEqual(one(machine({ files: { 'test/a.test.ts': { measured: 10.01, ceiling: 15.1 } } })), []);
  assert.match(one(machine({ files: { 'test/a.test.ts': { measured: 10, ceiling: 15.1, reason: '  ' } } })).join(), /no reason/);
  // the run ceiling above measured x 1.25
  assert.match(one(machine({ run: { measured: 100, ceiling: 125.1 } })).join(), /run ceiling/);
  // the single test: 15 s on linux-4, 10 s on darwin-10, 15 s on any other machine
  assert.match(one(machine({ singleTest: { seconds: 15.5 } })).join(), /singleTest/);
  assert.match(one(machine({ singleTest: { seconds: 12 } }), 'darwin-10').join(), /singleTest/);
  assert.deepEqual(one(machine({ singleTest: { seconds: 12, reason: 'a slow disk' } }), 'darwin-10'), []);
  assert.deepEqual(one(machine({ singleTest: { seconds: 15 } }), 'other-2'), []);
  // every exception needs a reason, and TODO is not one
  const exception = { file: 'test/a.test.ts', name: 'slow', measured: 16, ceiling: 24 };
  assert.match(one(machine({ tests: [{ ...exception, reason: '' }] })).join(), /exception for "slow".*no reason/);
  assert.match(one(machine({ tests: [{ ...exception, reason: 'TODO' }] })).join(), /no reason/);
  assert.deepEqual(one(machine({ tests: [{ ...exception, reason: 'waits for the 3 s call limit' }] })), []);
  // the shape
  assert.deepEqual(checkBudgetFile(null), ['the budget is not a JSON object']);
  assert.match(checkBudgetFile({}).join(), /no "machines"/);
  assert.match(checkBudgetFile({ machines: { 'linux-4': { run: {}, singleTest: {}, files: {}, tests: {} } } }).join(), /run needs.*singleTest needs.*tests must be a list/s);
});

test('the real test/budget.json has no problem', () => {
  const budget: unknown = JSON.parse(readFileSync(join(import.meta.dir, '..', 'budget.json'), 'utf8'));
  assert.deepEqual(checkBudgetFile(budget), []);
});

function report(total: number, files: Record<string, number>, tests: Report['tests'] = []): Report {
  return { total, files, tests };
}
const LINUX = 'linux-4';
const fine = { 'test/a.test.ts': 9, 'test/b.test.ts': 2 };
const verdictOf = (r: Report, m = machine(), last?: LastRun) => judge(r, m, last, LINUX);

test('a run within every ceiling is green and has nothing to look at again', () => {
  const verdict = verdictOf(report(100, fine));
  const final = settle(verdict, {});
  assert.deepEqual([verdict.over, verdict.second, final.red, final.warnings, final.notices], [[], [], [], [], []]);
  assert.equal(final.run.state, 'ok');
});

test('a file over its ceiling is run alone: red only if it is over alone too', () => {
  const verdict = verdictOf(report(100, { ...fine, 'test/a.test.ts': 20 }));
  assert.deepEqual(verdict.second, ['test/a.test.ts']);
  assert.equal(verdict.over[0]?.kind, 'file');
  const alone = (seconds: number): Record<string, AloneResult> => ({ 'test/a.test.ts': { report: report(seconds, { 'test/a.test.ts': seconds }) } });
  const cleared = settle(verdict, alone(9));
  assert.deepEqual(cleared.red, []);
  assert.match(cleared.notices.join(), /9 s alone: the machine was busy/);
  const still = settle(verdict, alone(16));
  assert.equal(still.red.length, 1);
  assert.match(still.red[0]?.text ?? '', /test\/a\.test\.ts.*over alone too \(16 s\)/);
  // a file that does not finish alone is red, and so is every file when no second look is made
  assert.match(settle(verdict, { 'test/a.test.ts': { failed: 'bun test exited 1' } }).red[0]?.text ?? '', /did not pass: bun test exited 1/);
  assert.equal(settle(verdict, {}).red.length, 1);
});

test('a test over its ceiling is red when it is over alone too; a named exception has its own ceiling', () => {
  const slow = { file: 'test/a.test.ts', name: 'waits', seconds: 16 };
  const verdict = verdictOf(report(100, fine, [slow, { file: 'test/b.test.ts', name: 'quick', seconds: 1 }]));
  assert.deepEqual(verdict.over.map((f) => [f.kind, f.name, f.ceiling]), [['test', 'waits', 15]]);
  const alone: Record<string, AloneResult> = { 'test/a.test.ts': { report: report(20, { 'test/a.test.ts': 20 }, [{ ...slow, seconds: 17 }]) } };
  assert.match(settle(verdict, alone).red[0]?.text ?? '', /test "waits" in test\/a\.test\.ts.*over alone too/);
  const excused = machine({ tests: [{ file: 'test/a.test.ts', name: 'waits', measured: 16, ceiling: 24, reason: 'waits for a limit' }] });
  assert.deepEqual(verdictOf(report(100, fine, [slow]), excused).over, []);
  const over = verdictOf(report(100, fine, [{ ...slow, seconds: 24.5 }]), excused);
  assert.deepEqual(over.over.map((f) => f.ceiling), [24]);
  // the same name in another file is not excused
  assert.equal(verdictOf(report(100, fine, [{ ...slow, file: 'test/b.test.ts' }]), excused).over.length, 1);
});

test('a file with no entry is red at once; an entry whose file is gone is only a notice', () => {
  const verdict = verdictOf(report(100, { 'test/a.test.ts': 9, 'test/new.test.ts': 1.234 }));
  assert.deepEqual(verdict.red.map((r) => r.text), ['add test/new.test.ts to test/budget.json with its measured time (1.23 s in this run)']);
  assert.match(verdict.notices.join(), /entry for test\/b\.test\.ts, which is not in this report/);
  assert.equal(settle(verdict, {}).red.length, 1);
});

test('more than three files over their ceilings is red at once, with no second look', () => {
  const files = Object.fromEntries(['a', 'b', 'c', 'd'].map((n) => [`test/${n}.test.ts`, { measured: 1, ceiling: 6 }]));
  const verdict = verdictOf(report(100, Object.fromEntries(Object.keys(files).map((f) => [f, 30]))), machine({ files }));
  assert.deepEqual(verdict.second, []);
  assert.equal(verdict.red[0]?.text, TOO_MANY);
  assert.equal(settle(verdict, {}).red.length, 5);
  // three are still looked at again
  const three = verdictOf(report(100, Object.fromEntries(Object.keys(files).map((f, i) => [f, i < 3 ? 30 : 1]))), machine({ files }));
  assert.equal(three.second.length, 3);
  assert.deepEqual(three.red, []);
});

test('the whole run: over its ceiling once is a warning, twice in a row red, far over red at once; another machine\'s last run does not count', () => {
  const over: LastRun = { machine: LINUX, commit: 'abc1234', total: 130, over: true };
  const first = verdictOf(report(130, fine));
  assert.equal(first.run.state, 'warning');
  assert.equal(first.warnings.length, 1);
  assert.deepEqual(settle(first, {}).red, []);
  assert.equal(verdictOf(report(130, fine), machine(), { ...over, over: false }).run.state, 'warning');
  const twice = verdictOf(report(130, fine), machine(), over);
  assert.equal(twice.run.state, 'red');
  assert.match(settle(twice, {}).red[0]?.text ?? '', /the run before on this machine \(abc1234, 130 s\) was over too/);
  assert.equal(verdictOf(report(130, fine), machine(), { ...over, machine: 'darwin-10' }).run.state, 'warning');
  const far = verdictOf(report(151, fine));
  assert.equal(far.run.state, 'red');
  assert.match(far.red[0]?.text ?? '', /more than 1.5 times/);
  assert.equal(verdictOf(report(150, fine)).run.state, 'warning');
});

test('an entry from measured runs: medians, ceilings by the formulas, an exception for every test past four fifths of the limit in any run', () => {
  const run = (total: number, a: number, b: number, slow: number): Report =>
    report(total, { 'test/a.test.ts': a, 'test/b.test.ts': b }, [
      { file: 'test/a.test.ts', name: 'slow', seconds: slow },
      { file: 'test/a.test.ts', name: 'quick', seconds: 1 },
    ]);
  const entry = propose(LINUX, [run(800, 10, 2, 14), run(840, 11, 3, 16), run(900, 12, 4, 15)], 15);
  assert.deepEqual(entry.run, { measured: 840, ceiling: 1050 });
  assert.deepEqual(entry.singleTest, { seconds: 15 });
  assert.deepEqual(entry.files, {
    'test/a.test.ts': { measured: 11, ceiling: 16.5 },
    'test/b.test.ts': { measured: 3, ceiling: 8 },
  });
  // over the limit in one run only (16): still an exception, with the median 15 and a reason to be written
  assert.deepEqual(entry.tests, [{ file: 'test/a.test.ts', name: 'slow', measured: 15, ceiling: 22.5, reason: 'TODO' }]);
  assert.match(checkBudgetFile(budgetOf(entry)).join(), /exception for "slow".*no reason/);
  assert.deepEqual(propose(LINUX, [run(800, 10, 2, 9)], 15).tests, []);
  // A test that came near the limit (past four fifths of it) in a run is an exception too, so that the next run's
  // ordinary spread does not put it over: 12.5 s against 15 s is one, 11.9 s is not.
  assert.deepEqual(propose(LINUX, [run(800, 10, 2, 12.5)], 15).tests, [{ file: 'test/a.test.ts', name: 'slow', measured: 12.5, ceiling: 18.8, reason: 'TODO' }]);
  assert.deepEqual(propose(LINUX, [run(800, 10, 2, 11.9)], 15).tests, []);
  assert.deepEqual(propose(LINUX, [run(10, 1, 1, 1), run(11, 1, 1, 1)], 15).run, { measured: 10.5, ceiling: 13.2 });
  expect(() => propose(LINUX, [], 15)).toThrow('at least one report');
});

test('the command line refuses an unknown or incomplete argument with a clear message', () => {
  const ok = parseArgs(['--check', 'r.xml', '--no-rerun', '--load', '2.5', '--machine', 'linux-4']);
  assert.equal(ok.mode, 'check');
  if (ok.mode === 'check') assert.deepEqual([ok.rerun, ok.load, ok.machine], [false, 2.5, 'linux-4']);
  expect(() => parseArgs([])).toThrow('no mode given');
  expect(() => parseArgs(['--check'])).toThrow('--check needs a value');
  expect(() => parseArgs(['--check', 'r.xml', '--load', 'x'])).toThrow('--load needs a number');
  expect(() => parseArgs(['--check', 'r.xml', '--machine', 'a b'])).toThrow('--machine needs a key');
  expect(() => parseArgs(['--check', 'r.xml', '--bogus'])).toThrow('unknown argument "--bogus"');
  expect(() => parseArgs(['--propose', 'linux-4', 'r.xml'])).toThrow('--single-test');
  expect(() => parseArgs(['--propose', 'linux-4', '--single-test', '15'])).toThrow('at least one junit report');
});

test('the lock: a live process refuses a second run, a dead one\'s lock is replaced, an unreadable one is refused, release removes only its own', () => {
  const dir = join(temp(), 'dist');
  takeLock(dir);
  const path = join(dir, 'test-run.lock');
  const held = JSON.parse(readFileSync(path, 'utf8')) as { pid: number; startedAt: string };
  assert.equal(held.pid, process.pid);
  expect(() => takeLock(dir)).toThrow(`process ${process.pid}`);
  expect(() => takeLock(dir)).toThrow('one whole suite at a time on a machine');
  releaseLock(dir);
  assert.equal(existsSync(path), false);
  // a process that cannot exist
  writeFileSync(path, JSON.stringify({ pid: 2_147_483_646, startedAt: 'long ago' }));
  takeLock(dir);
  assert.equal((JSON.parse(readFileSync(path, 'utf8')) as { pid: number }).pid, process.pid);
  releaseLock(dir);
  for (const bad of ['not json', '{"pid":"12"}', '{"pid":0}', '{"pid":-4}', '{"pid":1.5}', '{}']) {
    writeFileSync(path, bad);
    expect(() => takeLock(dir)).toThrow(/unreadable|no valid process number/);
    assert.equal(readFileSync(path, 'utf8'), bad, 'a lock that cannot be read is left as it is');
  }
  // a lock of another process is not removed by a release
  writeFileSync(path, JSON.stringify({ pid: 2_147_483_646, startedAt: 'long ago' }));
  releaseLock(dir);
  assert.equal(existsSync(path), true);
});

test('the measured times go to Bun in milliseconds, so that it starts the slow files first', () => {
  assert.deepEqual(timings({ files: { 'test/a.test.ts': { measured: 1.234, ceiling: 6.3 }, 'test/b.test.ts': { measured: 60.71, ceiling: 91.1 } } }), {
    version: 1,
    files: { 'test/a.test.ts': 1234, 'test/b.test.ts': 60710 },
  });
});

test.skipIf(process.platform !== 'linux')('a process is left behind once the directory of its test is gone, and not before', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'vgv-left-'));
  dirs.push(dir);
  const child = spawn('sh', ['-c', 'echo ready; read end'], { cwd: dir, stdio: ['pipe', 'pipe', 'ignore'] });
  try {
    // Until it runs its own program, it has the name of this one.
    await new Promise((resolve) => child.stdout.once('data', resolve));
    const found = () => leftBehind().filter((one) => one.pid === child.pid).map((one) => one.command);
    expect(found()).toEqual([]);
    rmSync(dir, { recursive: true });
    expect(found()).toEqual(['sh -c echo ready; read end']);
  } finally {
    child.kill('SIGKILL');
  }
});
