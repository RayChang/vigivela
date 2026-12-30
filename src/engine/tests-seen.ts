// How many tests a command ran, by what its test tool says at the end of its output. A command can end without a fault
// and have run none: it printed its help, it found no file, the name of the script had changed. Such an end looks like
// tests that passed, and shows nothing.

// The line in which a tool says how many passed. Where a tool says it once for each part, the parts are added up.
const COUNTS: readonly RegExp[] = [
  /^\s*(\d+) pass$/gm, // bun
  /^Tests:[^\n]*?\b(\d+) passed\b/gm, // jest
  /^\s*Tests\s[^\n]*?\b(\d+) passed\b/gm, // vitest
  /^=+ [^\n]*?\b(\d+) passed\b[^\n]* in /gm, // pytest
  /^\s*(\d+) passed \(/gm, // playwright
  /^\s*(\d+) passing\b/gm, // mocha
  /^(?:# |ℹ )pass (\d+)$/gm, // node
  /^ok \| (\d+) passed\b/gm, // deno
  /^Ran (\d+) tests? in /gm, // unittest
  /^(\d+) (?:runs|tests), \d+ assertions,/gm, // minitest
  /^(\d+) examples?, \d+ failures?/gm, // rspec
  /^test result: ok\. (\d+) passed;/gm, // cargo
  /^\d+:\d+ \+(\d+)[^\n]*: All tests passed!/gm, // dart, flutter
  /^\[INFO\] Tests run: (\d+),[^\n]*\d$/gm, // maven, its sum
  /^OK \((\d+) tests?, /gm, // phpunit
  /^Passed!\s+- Failed:\s+\d+, Passed:\s+(\d+),/gm, // dotnet
  /^100% tests passed, 0 tests failed out of (\d+)/gm, // ctest
  /\bExecuted (\d+) tests?, with /gm, // XCTest
  /\bTest run with (\d+) tests? /gm, // Swift Testing
];
// Go names each package that has tests, and not how many.
const GO = /^ok\s+\S+\s+(?:[\d.]+s|\(cached\))(?!.*\[no tests to run\])/gm;
const NONE = /\[no test files\]|\[no tests to run\]|^No tests? (?:files? )?found\b|^collected 0 items\b|\bno tests ran\b/m;
// The help of a program that was called wrongly comes first and is all it says. Further down it may be what a test looks at.
const HELP = /^\s*usage:/i;

// Null where the output does not say: many tools do not, and a script of the project's own seldom does.
export function testsSeen(output: string): number | null {
  // A tool that writes over its last line ends it with a return.
  const text = Bun.stripANSI(output).replace(/\r\n?/g, '\n');
  const said = COUNTS.flatMap((count) => [...text.matchAll(count)].map((match) => Number(match[1])));
  const packages = [...text.matchAll(GO)].length;
  if (said.length > 0 || packages > 0) return said.reduce((sum, n) => sum + n, packages);
  return NONE.test(text) || HELP.test(text) ? 0 : null;
}
