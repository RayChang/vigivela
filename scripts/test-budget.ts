// The time budget of the test suite (guard G3 of tasks/2026-12-22-test-overhaul). It reads the junit report of a whole
// run, compares each file, each test and the whole run with the ceilings in test/budget.json, and is red only where a
// slowness is real: a file or a test over its ceiling is run once more alone, and the whole run needs two overruns in
// a row (or one far over). The functions up to `propose` are pure: no clock, no process, no file. The command line at
// the end reads and writes the files.
//
//   bun run scripts/test-budget.ts --check <junit> [--budget <path>] [--machine <key>] [--last-run <path>]
//                                  [--no-rerun] [--load <n>]
//   bun run scripts/test-budget.ts --propose <machine> --single-test <seconds> [--measured-at <commit>] <junit>...
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, platform } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dir, '..');

// ---------------------------------------------------------------------------------------------------------------
// The junit report

export interface ReportTest {
  file: string;
  /** The names of the `describe` blocks the test sits in and its own name, joined with " > ". */
  name: string;
  seconds: number;
}

export interface Report {
  total: number;
  /** The time of each test file, by its path from the repository root. */
  files: Record<string, number>;
  tests: ReportTest[];
}

interface SuiteNode {
  name: string;
  time: number;
  tests: { name: string; time: number }[];
  children: SuiteNode[];
}

const ENTITIES: Record<string, string> = { quot: '"', amp: '&', lt: '<', gt: '>', apos: "'" };

function decode(value: string): string {
  return value.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-z]+));/g, (whole, hex?: string, dec?: string, named?: string) => {
    if (hex !== undefined) return String.fromCodePoint(Number.parseInt(hex, 16));
    if (dec !== undefined) return String.fromCodePoint(Number.parseInt(dec, 10));
    return (named === undefined ? undefined : ENTITIES[named]) ?? whole;
  });
}

function attributes(text: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const match of text.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
    found[match[1] ?? ''] = decode(match[2] ?? match[3] ?? '');
  }
  return found;
}

function seconds(value: string | undefined, what: string): number {
  const number = Number(value);
  if (value === undefined || value.trim() === '' || !Number.isFinite(number) || number < 0) {
    throw new Error(`not a junit report: ${what} has no valid time (${JSON.stringify(value)})`);
  }
  return number;
}

// A file's time is the larger of its own `time` and what its parts add up to: on Linux (Bun 1.3.14) a file's suite can
// carry time 0 while the `describe` suites inside it hold the time.
function suiteSeconds(node: SuiteNode): number {
  const parts = node.children.reduce((sum, child) => sum + suiteSeconds(child), 0) + node.tests.reduce((sum, test) => sum + test.time, 0);
  return Math.max(node.time, parts);
}

export function readJunit(xml: string): Report {
  if (typeof xml !== 'string' || !/<testsuites[\s>]/.test(xml)) throw new Error('not a junit report: there is no <testsuites> element');
  const text = xml.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const tag = /<(\/?)([A-Za-z][\w:-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const stack: SuiteNode[] = [];
  const outer: SuiteNode[] = [];
  const tests: ReportTest[] = [];
  let total: number | undefined;
  for (const match of text.matchAll(tag)) {
    const closing = match[1] === '/';
    const element = match[2];
    const attrs = attributes(match[3] ?? '');
    const selfClosing = match[4] === '/';
    if (element === 'testsuites') {
      if (!closing && total === undefined) total = seconds(attrs.time, 'the <testsuites> element');
    } else if (element === 'testsuite') {
      if (total === undefined) throw new Error('not a junit report: a <testsuite> comes before <testsuites>');
      if (closing) {
        if (stack.pop() === undefined) throw new Error('not a junit report: a </testsuite> has no start');
        continue;
      }
      const name = attrs.name;
      if (name === undefined || name === '') throw new Error('not a junit report: a <testsuite> has no name');
      const node: SuiteNode = { name, time: seconds(attrs.time, `the suite ${name}`), tests: [], children: [] };
      const parent = stack[stack.length - 1];
      if (parent === undefined) outer.push(node);
      else parent.children.push(node);
      if (!selfClosing) stack.push(node);
    } else if (element === 'testcase' && !closing) {
      const parent = stack[stack.length - 1];
      if (parent === undefined || attrs.name === undefined) throw new Error('not a junit report: a <testcase> sits outside a suite or has no name');
      parent.tests.push({ name: attrs.name, time: seconds(attrs.time, `the test ${attrs.name}`) });
      const file = outer[outer.length - 1]?.name ?? '';
      const describes = stack.slice(1).map((suite) => suite.name);
      tests.push({ file, name: [...describes, attrs.name].join(' > '), seconds: seconds(attrs.time, `the test ${attrs.name}`) });
    }
  }
  if (total === undefined) throw new Error('not a junit report: there is no <testsuites> element');
  if (stack.length > 0) throw new Error('not a junit report: it ends inside a <testsuite>');
  const files: Record<string, number> = {};
  for (const node of outer) files[node.name] = (files[node.name] ?? 0) + suiteSeconds(node);
  return { total, files, tests };
}

// ---------------------------------------------------------------------------------------------------------------
// The budget file

export interface TestException {
  file: string;
  name: string;
  measured: number;
  ceiling: number;
  reason: string;
}

export interface MachineBudget {
  measuredAt?: string;
  run: { measured: number; ceiling: number };
  singleTest: { seconds: number; reason?: string };
  files: Record<string, { measured: number; ceiling: number; reason?: string }>;
  tests: TestException[];
}

export interface BudgetFile {
  about?: string;
  machines: Record<string, MachineBudget>;
}

export interface LastRun {
  machine: string;
  commit: string;
  total: number;
  over: boolean;
}

export function machineKey(platformName: string, cpuCount: number): string {
  return `${platformName}-${cpuCount}`;
}

// Ceilings are compared in tenths of a second, rounded up.
function tenths(value: number): number {
  return Math.ceil(value * 10 - 1e-6);
}

function roundUp(value: number): number {
  return tenths(value) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** What each file took when it was measured, as `bun test --timings` reads it: the slow ones are started first. */
export function timings(budget: Pick<MachineBudget, 'files'>): { version: 1; files: Record<string, number> } {
  return { version: 1, files: Object.fromEntries(Object.entries(budget.files).map(([file, { measured }]) => [file, Math.round(measured * 1000)])) };
}

export function fileCeiling(measured: number): number {
  return roundUp(Math.max(measured * 1.5, measured + 5));
}

export function runCeiling(measured: number): number {
  return roundUp(measured * 1.25);
}

/** The longest one test may take without a reason: the owner's decision, 15 s on Linux and 10 s on the Mac. */
export function singleTestLimit(machine: string): number {
  return machine === 'darwin-10' ? 10 : 15;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function hasReason(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '' && value.trim().toUpperCase() !== 'TODO';
}

/** The rules of the budget file. Returns the problems, none when the file is sound. */
export function checkBudgetFile(budget: unknown): string[] {
  const problems: string[] = [];
  if (!isRecord(budget)) return ['the budget is not a JSON object'];
  if (!isRecord(budget.machines)) return ['the budget has no "machines" object'];
  for (const [machine, entry] of Object.entries(budget.machines)) {
    const at = `machine ${machine}`;
    if (!isRecord(entry)) {
      problems.push(`${at}: not an object`);
      continue;
    }
    const run = entry.run;
    if (!isRecord(run) || !isNumber(run.measured) || !isNumber(run.ceiling)) problems.push(`${at}: run needs numbers "measured" and "ceiling"`);
    else if (tenths(run.ceiling) > tenths(runCeiling(run.measured)) && !hasReason(run.reason)) {
      problems.push(`${at}: the run ceiling ${run.ceiling} is above ${runCeiling(run.measured)} (measured ${run.measured} times 1.25) and has no reason`);
    }
    const single = entry.singleTest;
    if (!isRecord(single) || !isNumber(single.seconds)) problems.push(`${at}: singleTest needs a number "seconds"`);
    else if (single.seconds > singleTestLimit(machine) && !hasReason(single.reason)) {
      problems.push(`${at}: singleTest ${single.seconds} s is above ${singleTestLimit(machine)} s and has no reason`);
    }
    if (!isRecord(entry.files)) problems.push(`${at}: files must be an object`);
    else {
      for (const [file, figures] of Object.entries(entry.files)) {
        if (!isRecord(figures) || !isNumber(figures.measured) || !isNumber(figures.ceiling)) {
          problems.push(`${at}: file ${file} needs numbers "measured" and "ceiling"`);
        } else if (tenths(figures.ceiling) > tenths(fileCeiling(figures.measured)) && !hasReason(figures.reason)) {
          problems.push(`${at}: file ${file} has ceiling ${figures.ceiling}, above ${fileCeiling(figures.measured)} (measured ${figures.measured}), and no reason`);
        }
      }
    }
    if (!Array.isArray(entry.tests)) problems.push(`${at}: tests must be a list`);
    else {
      entry.tests.forEach((test: unknown, index: number) => {
        if (!isRecord(test) || typeof test.file !== 'string' || typeof test.name !== 'string' || !isNumber(test.measured) || !isNumber(test.ceiling)) {
          problems.push(`${at}: tests[${index}] needs "file", "name", "measured" and "ceiling"`);
        } else if (!hasReason(test.reason)) {
          problems.push(`${at}: the exception for "${test.name}" in ${test.file} has no reason (an entry that says TODO is refused)`);
        }
      });
    }
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------
// The judgment

export interface Finding {
  kind: 'test' | 'file';
  file: string;
  /** The test's full name, for a test. */
  name?: string;
  seconds: number;
  ceiling: number;
}

export interface Red {
  kind: 'item' | 'entry' | 'run' | 'many';
  text: string;
}

export interface Verdict {
  run: { total: number; ceiling: number; measured: number; state: 'ok' | 'warning' | 'red' };
  /** Tests and files over their ceilings in the run; each is red unless the second look clears it. */
  over: Finding[];
  /** The files to run once more alone: empty when more than three are over. */
  second: string[];
  red: Red[];
  warnings: string[];
  notices: string[];
}

export type AloneResult = { report: Report } | { failed: string };

export interface Final {
  run: Verdict['run'];
  red: Red[];
  warnings: string[];
  notices: string[];
}

export const TOO_MANY =
  'more than three files are over their ceilings: either the machine was busy, or something shared became slow; run the whole suite again on an idle machine';

const MAX_SECOND_LOOKS = 3;

function describeFinding(finding: Finding): string {
  return finding.kind === 'test'
    ? `test "${finding.name}" in ${finding.file}: ${finding.seconds} s, ceiling ${finding.ceiling} s`
    : `file ${finding.file}: ${finding.seconds} s, ceiling ${finding.ceiling} s`;
}

export function judge(report: Report, budget: MachineBudget, lastRun: LastRun | undefined, machine: string): Verdict {
  const over: Finding[] = [];
  const red: Red[] = [];
  const warnings: string[] = [];
  const notices: string[] = [];
  const exceptions = new Map(budget.tests.map((test) => [`${test.file}\n${test.name}`, test.ceiling]));
  for (const test of report.tests) {
    const ceiling = exceptions.get(`${test.file}\n${test.name}`) ?? budget.singleTest.seconds;
    if (test.seconds > ceiling) over.push({ kind: 'test', file: test.file, name: test.name, seconds: round2(test.seconds), ceiling });
  }
  for (const [file, seconds] of Object.entries(report.files)) {
    const entry = Object.hasOwn(budget.files, file) ? budget.files[file] : undefined;
    if (entry === undefined) {
      red.push({ kind: 'entry', text: `add ${file} to test/budget.json with its measured time (${round2(seconds)} s in this run)` });
    } else if (seconds > entry.ceiling) {
      over.push({ kind: 'file', file, seconds: round2(seconds), ceiling: entry.ceiling });
    }
  }
  const inReport = new Set(Object.keys(report.files));
  for (const file of Object.keys(budget.files)) {
    if (!inReport.has(file)) notices.push(`test/budget.json has an entry for ${file}, which is not in this report: remove it if the file is gone`);
  }
  for (const test of budget.tests) {
    if (!inReport.has(test.file)) notices.push(`test/budget.json has an exception for a test in ${test.file}, which is not in this report`);
  }

  const files = [...new Set(over.map((finding) => finding.file))];
  let second = files;
  if (files.length > MAX_SECOND_LOOKS) {
    second = [];
    red.push({ kind: 'many', text: TOO_MANY });
  }

  const { measured, ceiling } = budget.run;
  let state: Verdict['run']['state'] = 'ok';
  if (report.total > measured * 1.5) {
    state = 'red';
    red.push({ kind: 'run', text: `the whole run took ${round2(report.total)} s, more than 1.5 times the measured ${measured} s (ceiling ${ceiling} s)` });
  } else if (report.total > ceiling) {
    if (lastRun !== undefined && lastRun.machine === machine && lastRun.over) {
      state = 'red';
      red.push({ kind: 'run', text: `the whole run took ${round2(report.total)} s, over its ceiling of ${ceiling} s, and the run before on this machine (${lastRun.commit}, ${round2(lastRun.total)} s) was over too` });
    } else {
      state = 'warning';
      warnings.push(`the whole run took ${round2(report.total)} s, over its ceiling of ${ceiling} s: the first time is a warning`);
    }
  }
  return { run: { total: round2(report.total), ceiling, measured, state }, over, second, red, warnings, notices };
}

/** The verdict after the second look. A file or a test is red only if it is over in its run alone as well. */
export function settle(verdict: Verdict, alone: Record<string, AloneResult>): Final {
  const red = [...verdict.red];
  const notices = [...verdict.notices];
  for (const finding of verdict.over) {
    const result = Object.hasOwn(alone, finding.file) ? alone[finding.file] : undefined;
    if (result === undefined) {
      red.push({ kind: 'item', text: describeFinding(finding) });
    } else if ('failed' in result) {
      red.push({ kind: 'item', text: `${describeFinding(finding)}; run alone it did not pass: ${result.failed}` });
    } else {
      const secondsAlone =
        finding.kind === 'file'
          ? result.report.files[finding.file]
          : result.report.tests.find((test) => test.file === finding.file && test.name === finding.name)?.seconds;
      if (secondsAlone === undefined) {
        red.push({ kind: 'item', text: `${describeFinding(finding)}; it was not in the report of its run alone` });
      } else if (secondsAlone > finding.ceiling) {
        red.push({ kind: 'item', text: `${describeFinding(finding)}; over alone too (${round2(secondsAlone)} s)` });
      } else {
        notices.push(`${describeFinding(finding)} in the run, but ${round2(secondsAlone)} s alone: the machine was busy`);
      }
    }
  }
  return { run: verdict.run, red, warnings: verdict.warnings, notices };
}

// ---------------------------------------------------------------------------------------------------------------
// A new entry from measured runs

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const low = sorted[middle - 1] ?? 0;
  const high = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? high : (low + high) / 2;
}

function collect(entries: [string, number][]): Map<string, number[]> {
  const by = new Map<string, number[]>();
  for (const [key, value] of entries) by.set(key, [...(by.get(key) ?? []), value]);
  return by;
}

/** How near the single-test limit a measured test may come before it gets an exception of its own. */
export const NEAR_LIMIT = 0.8;

/** A machine's entry from several reports: medians, ceilings by the formulas, an exception for each slow test. */
export function propose(machine: string, reports: Report[], singleTest: number): MachineBudget {
  void machine;
  if (reports.length === 0) throw new Error('propose needs at least one report');
  const runMeasured = round2(median(reports.map((report) => report.total)));
  const files: MachineBudget['files'] = {};
  const byFile = collect(reports.flatMap((report) => Object.entries(report.files)));
  for (const file of [...byFile.keys()].sort()) {
    const measured = round2(median(byFile.get(file) ?? []));
    files[file] = { measured, ceiling: fileCeiling(measured) };
  }
  // Per report, one time for each test (the longest, if a name repeats in a file); a test is an exception when it came
  // past four fifths of the limit in any report, so that one near the limit does not go red by chance. (Over the limit
  // alone was too tight: a test measured at 9.99 s against 10 s was left out and went red on the next run.)
  const perReport = reports.map((report) => {
    const times = new Map<string, number>();
    for (const test of report.tests) {
      const key = `${test.file}\n${test.name}`;
      times.set(key, Math.max(times.get(key) ?? 0, test.seconds));
    }
    return times;
  });
  const byTest = collect(perReport.flatMap((times) => [...times.entries()]));
  const tests: TestException[] = [];
  for (const [key, times] of byTest) {
    if (!times.some((seconds) => seconds > singleTest * NEAR_LIMIT)) continue;
    const [file = '', name = ''] = key.split('\n');
    const measured = round2(median(times));
    tests.push({ file, name, measured, ceiling: fileCeiling(measured), reason: 'TODO' });
  }
  tests.sort((a, b) => a.file.localeCompare(b.file) || a.name.localeCompare(b.name));
  return { run: { measured: runMeasured, ceiling: runCeiling(runMeasured) }, singleTest: { seconds: singleTest }, files, tests };
}

// ---------------------------------------------------------------------------------------------------------------
// What a person or an agent reads

export function render(final: Final, machine: string, load: number | undefined): string {
  const lines: string[] = [];
  const run = final.run;
  lines.push(
    `time budget (${machine}${load === undefined ? '' : `, one-minute load at the start ${load}`}): whole run ${run.total} s against ceiling ${run.ceiling} s (measured ${run.measured} s): ${run.state}`,
  );
  for (const red of final.red) lines.push(`  RED: ${red.text}`);
  for (const warning of final.warnings) lines.push(`  warning: ${warning}`);
  for (const notice of final.notices) lines.push(`  notice: ${notice}`);
  const kinds = new Set(final.red.map((red) => red.kind));
  if (kinds.has('item')) {
    lines.push('For a file or a test over its ceiling: read the times above, find what waits or what was added, and mend it; if the cost is deliberate, raise the ceiling in test/budget.json with a reason, in the same commit.');
  }
  if (kinds.has('entry')) lines.push('A new test file needs its entry: measure it in a whole run and add it to test/budget.json (bun run scripts/test-budget.ts --propose prints the figures).');
  if (kinds.has('run')) {
    lines.push('For the whole run red with every file within its ceiling: the suite has grown by many small additions; fold or move tests before adding more (test/drills.json shows where the services are).');
  }
  if (final.warnings.length > 0) lines.push('For a warning: run the whole suite once more on an idle machine before the merge.');
  return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// The command line

type Options =
  | { mode: 'check'; junit: string; budget: string; machine: string; lastRun: string; rerun: boolean; load: number | undefined }
  | { mode: 'propose'; machine: string; singleTest: number; measuredAt: string | undefined; junits: string[] };

const USAGE =
  'usage: bun run scripts/test-budget.ts --check <junit> [--budget <path>] [--machine <key>] [--last-run <path>] [--no-rerun] [--load <n>]\n' +
  '       bun run scripts/test-budget.ts --propose <machine> --single-test <seconds> [--measured-at <commit>] <junit>...';

export function parseArgs(argv: string[]): Options {
  const fail = (message: string): never => {
    throw new Error(`${message}\n${USAGE}`);
  };
  const value = (index: number, flag: string): string => {
    const next = argv[index + 1];
    if (next === undefined || next.startsWith('--')) return fail(`${flag} needs a value`);
    return next;
  };
  const machinePattern = /^[A-Za-z0-9_.-]+$/;
  const positive = (text: string, flag: string): number => {
    const number = Number(text);
    if (text.trim() === '' || !Number.isFinite(number) || number < 0) return fail(`${flag} needs a number, got "${text}"`);
    return number;
  };
  const first = argv[0];
  if (first === '--check') {
    const junit = value(0, '--check');
    let budget = join(ROOT, 'test', 'budget.json');
    let machine = machineKey(platform(), cpus().length);
    let lastRun = join(ROOT, 'dist', 'test-last-run.json');
    let rerun = true;
    let load: number | undefined;
    for (let i = 2; i < argv.length; i++) {
      const flag = argv[i];
      if (flag === '--no-rerun') rerun = false;
      else if (flag === '--budget') budget = resolve(value(i++, flag));
      else if (flag === '--machine') {
        machine = value(i++, flag);
        if (!machinePattern.test(machine)) fail(`--machine needs a key like linux-4, got "${machine}"`);
      } else if (flag === '--last-run') lastRun = resolve(value(i++, flag));
      else if (flag === '--load') load = positive(value(i++, flag), flag);
      else fail(`unknown argument "${flag}"`);
    }
    return { mode: 'check', junit: resolve(junit), budget, machine, lastRun, rerun, load };
  }
  if (first === '--propose') {
    const machine = value(0, '--propose');
    if (!machinePattern.test(machine)) fail(`--propose needs a machine key like linux-4, got "${machine}"`);
    let singleTest: number | undefined;
    let measuredAt: string | undefined;
    const junits: string[] = [];
    for (let i = 2; i < argv.length; i++) {
      const arg = argv[i] ?? '';
      if (arg === '--single-test') singleTest = positive(value(i++, arg), arg);
      else if (arg === '--measured-at') measuredAt = value(i++, arg);
      else if (arg.startsWith('--')) fail(`unknown argument "${arg}"`);
      else junits.push(resolve(arg));
    }
    if (singleTest === undefined) fail('--propose needs --single-test <seconds>');
    if (junits.length === 0) fail('--propose needs at least one junit report');
    return { mode: 'propose', machine, singleTest: singleTest ?? 0, measuredAt, junits };
  }
  return fail(first === undefined ? 'no mode given' : `unknown argument "${first}"`);
}

function readJson(path: string, what: string): unknown {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`cannot read ${what} ${path}: ${(error as Error).message}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${what} ${path} is not JSON: ${(error as Error).message}`);
  }
}

function readReport(path: string): Report {
  let xml: string;
  try {
    xml = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Error(`cannot read the junit report ${path}: ${(error as Error).message}`);
  }
  try {
    return readJunit(xml);
  } catch (error) {
    throw new Error(`${path}: ${(error as Error).message}`);
  }
}

function readLastRun(path: string): LastRun | undefined {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch {
    return undefined;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`the last-run file ${path} is not JSON; delete it`);
  }
  if (!isRecord(value) || typeof value.machine !== 'string' || typeof value.commit !== 'string' || !isNumber(value.total) || typeof value.over !== 'boolean') {
    throw new Error(`the last-run file ${path} is not {machine, commit, total, over}; delete it`);
  }
  return { machine: value.machine, commit: value.commit, total: value.total, over: value.over };
}

function commitNow(): string {
  const result = Bun.spawnSync(['git', 'rev-parse', '--short', 'HEAD'], { cwd: ROOT, stdout: 'pipe', stderr: 'pipe' });
  return result.exitCode === 0 ? result.stdout.toString().trim() : 'unknown';
}

// Each file in `second` is run alone, as `scripts/checkpointer-conformance.ts` runs its suite: the `./` makes it a path
// and not a name filter.
function lookAgain(files: string[]): Record<string, AloneResult> {
  const alone: Record<string, AloneResult> = {};
  const dist = join(ROOT, 'dist');
  mkdirSync(dist, { recursive: true });
  files.forEach((file, index) => {
    const out = join(dist, `test-alone-${process.pid}-${index}.xml`);
    console.log(`second look: ${file} alone`);
    const result = Bun.spawnSync(['bun', 'test', '--timeout', '30000', '--reporter=junit', `--reporter-outfile=${out}`, `./${file}`], {
      cwd: ROOT,
      stdout: 'pipe',
      stderr: 'pipe',
    });
    try {
      if (result.exitCode !== 0) alone[file] = { failed: `bun test exited ${result.exitCode}` };
      else alone[file] = { report: readReport(out) };
    } catch (error) {
      alone[file] = { failed: (error as Error).message };
    } finally {
      rmSync(out, { force: true });
    }
  });
  return alone;
}

export interface CheckOptions {
  junit: string;
  budget: string;
  machine: string;
  lastRun: string;
  rerun: boolean;
  load: number | undefined;
}

/** Judge a junit report against the budget file, print the figures and return the exit code. */
export function runCheck(options: CheckOptions): number {
  const budgetFile = readJson(options.budget, 'the budget file');
  const problems = checkBudgetFile(budgetFile);
  if (problems.length > 0) {
    console.error(`${options.budget} breaks its own rules:`);
    for (const problem of problems) console.error(`  ${problem}`);
    return 1;
  }
  const report = readReport(options.junit);
  const lastRun = readLastRun(options.lastRun);
  const machines = (budgetFile as BudgetFile).machines;
  const budget = Object.hasOwn(machines, options.machine) ? machines[options.machine] : undefined;
  if (budget === undefined) {
    console.log(`time budget: no entry for machine ${options.machine} in ${options.budget}; the figures only (use --propose to make an entry)`);
    console.log(`  whole run ${round2(report.total)} s, ${Object.keys(report.files).length} files, ${report.tests.length} tests${options.load === undefined ? '' : `, one-minute load ${options.load}`}`);
    const slowest = Object.entries(report.files).sort((a, b) => b[1] - a[1]).slice(0, 5);
    for (const [file, seconds] of slowest) console.log(`  ${round2(seconds)} s  ${file}`);
    return 0;
  }
  const verdict = judge(report, budget, lastRun, options.machine);
  const alone = options.rerun ? lookAgain(verdict.second) : {};
  const final = settle(verdict, alone);
  console.log(render(final, options.machine, options.load));
  const next: LastRun = { machine: options.machine, commit: commitNow(), total: final.run.total, over: final.run.total > final.run.ceiling };
  mkdirSync(dirname(options.lastRun), { recursive: true });
  const temporary = `${options.lastRun}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(next)}\n`);
  renameSync(temporary, options.lastRun);
  return final.red.length > 0 ? 1 : 0;
}

if (import.meta.main) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.mode === 'check') process.exit(runCheck(options));
    const entry = propose(options.machine, options.junits.map(readReport), options.singleTest);
    const out = options.measuredAt === undefined ? entry : { measuredAt: options.measuredAt, ...entry };
    console.log(JSON.stringify(out, null, 2));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(2);
  }
}
