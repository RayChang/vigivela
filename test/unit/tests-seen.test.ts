// How many tests a command says it ran. The samples are the ends of real outputs where one was at hand
// (tasks/2026-12-30-worker-makes-files/trials), and otherwise what the tool documents.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { testsSeen } from '../../src/engine/tests-seen.ts';

const SEEN: Record<string, [output: string, tests: number | null]> = {
  bun: [' 40 pass\n 1 skip\n 0 fail\nRan 41 tests across 2 files. [4.32s]\n', 40],
  jest: ['Test Suites: 1 passed, 1 total\nTests:       1 skipped, 12 passed, 13 total\nSnapshots:   0 total\n', 12],
  vitest: [' Test Files  3 passed (3)\n      Tests  1 skipped | 25 passed (26)\n', 25],
  playwright: ['Running 7 tests using 2 workers\n\n  1 skipped\n  6 passed (12.3s)\n', 6],
  mocha: ['  14 passing (22ms)\n  1 pending\n', 14],
  'node, for a terminal': ['ℹ tests 5\nℹ suites 0\nℹ pass 5\nℹ fail 0\n', 5],
  'node, as TAP': ['ok 5 - watch\n1..5\n# tests 5\n# suites 0\n# pass 5\n# fail 0\n', 5],
  deno: ['running 2 tests from ./all_test.ts\n\n\u001b[32mok\u001b[0m | 2 passed | 0 failed \u001b[38;5;245m(25ms)\u001b[0m\n', 2],
  unittest: ['......\n----------------------------------------------------------------------\nRan 6 tests in 0.207s\n\nOK\n', 6],
  pytest: ['======================== 31 passed, 2 skipped in 1.24s ========================\n', 31],
  minitest: ['Finished in 0.068785s, 43.6142 runs/s, 29.0761 assertions/s.\n3 runs, 2 assertions, 0 failures, 0 errors, 0 skips\n', 3],
  rspec: ['Finished in 0.02 seconds\n18 examples, 0 failures\n', 18],
  'cargo, several crates': ['test result: ok. 4 passed; 0 failed; 0 ignored; finished in 0.00s\n\ntest result: ok. 3 passed; 0 failed; 0 ignored; finished in 0.10s\n', 7],
  'go, which names packages': ['ok  \texample.com/a\t0.412s\nok  \texample.com/b\t(cached)\n?   \texample.com/c\t[no test files]\n', 2],
  'dart and flutter': ['00:00 +0: loading test/a_test.dart\r00:01 +4: All tests passed!\n', 4],
  maven: ['[INFO] Tests run: 9, Failures: 0, Errors: 0, Skipped: 1\n[INFO] BUILD SUCCESS\n', 9],
  phpunit: ['OK (12 tests, 30 assertions)\n', 12],
  dotnet: ['Passed!  - Failed:     0, Passed:    21, Skipped:     0, Total:    21, Duration: 1 s\n', 21],
  ctest: ['100% tests passed, 0 tests failed out of 8\n', 8],
  'swift, both kinds': ['\t Executed 3 tests, with 0 failures (0 unexpected) in 0.01 (0.01) seconds\n✔ Test run with 2 tests in 1 suite passed after 0.001 seconds.\n', 5],

  // It ended without a fault and ran nothing.
  'bun, its help': ['Usage: bun run [flags] <file or script>\n\nFlags:\n  --silent  Do not print the script command\n', 0],
  'jest that finds none': ['No tests found, exiting with code 0\n', 0],
  'vitest that finds none': ['No test files found, exiting with code 0\n', 0],
  'pytest that finds none': ['collected 0 items\n\n============ no tests ran in 0.01s ============\n', 0],
  'unittest that finds none': ['\nRan 0 tests in 0.000s\n\nOK\n', 0],
  'go without a test': ['?   \texample.com/c\t[no test files]\n', 0],
  'go, none by that name': ['ok  \texample.com/a\t0.412s [no tests to run]\n', 0],
  'cargo without a test': ['running 0 tests\n\ntest result: ok. 0 passed; 0 failed; 0 ignored; finished in 0.00s\n', 0],

  // It does not say, and that is no reason to doubt it.
  gradle: ['> Task :test\n\nBUILD SUCCESSFUL in 7s\n3 actionable tasks: 3 executed\n', null],
  'a script of its own': ['ok   listen on a random port\nok   reach it\n', null],
  'one that tests a program with a help text': ['checking the exit status\nchecking the help\nchecking the version\nusage: tool [options]\nall good\n', null],
  nothing: ['', null],
};

for (const [name, [output, tests]] of Object.entries(SEEN)) {
  test(`the tests that ${name} says it ran: ${tests ?? 'not told'}`, () => assert.equal(testsSeen(output), tests));
}
