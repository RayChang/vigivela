// Whether the tests of a project run on this machine, by what came of the last trying of its commands (trying.ts). A
// result that no test looked at reads like one that passed them, unless it is said: `doctor` says it of the project, the
// report and the request of an order say it of the result.
import type { ChecksTried, CommandCheck, CommandRun, Review, TestsOfResult, TriedCheck } from '../core/contracts.ts';
import { testsSeen } from './tests-seen.ts';

const TEST_WORD = /\b(tests?|spec)\b/i;

export interface TestsHere {
  // `not`: none can run here as things are. `fail`: they ran, and what is wrong lies in the project. `some`: a part of them passed.
  can: 'not' | 'fail' | 'some';
  failed: TriedCheck[];
  // Why the trying itself broke off; null where it did not.
  problem: string | null;
}

// Null where every test that was tried is run, and where none was tried: then nothing is known of them. `accepted`: the
// names of the project's checks, which its owner may have accepted by hand whatever came of the trying.
export function testsHere(last: ChecksTried | undefined, accepted: readonly string[]): TestsHere | null {
  if (last === undefined) return null;
  const tests = last.results.filter((r) => r.kind === 'test');
  const failed = tests.filter((r) => !r.passed && !accepted.includes(r.name));
  if (failed.length === 0) return last.problem !== null && tests.length === 0 && !accepted.some((name) => TEST_WORD.test(name)) ? { can: 'not', failed, problem: last.problem } : null;
  const runs = tests.length > failed.length;
  return { can: runs ? 'some' : failed.every((r) => r.failed?.why === 'project' || r.failed?.why === 'no_tests') ? 'fail' : 'not', failed, problem: last.problem };
}

// What is said of the project's own checks beside a result. Null where they were run on it and none is known to be missing.
export function testsOfResult(review: Review | null, last: ChecksTried | undefined, accepted: readonly string[]): TestsOfResult | null {
  const ran = [...new Set((review?.criteria ?? []).filter((c) => c.evidence?.tool === 'command' && (c.evidence.runs?.length ?? 0) > 0).map((c) => String(c.evidence?.args.check)))];
  const here = testsHere(last, accepted);
  if (ran.length > 0 && here === null) return null;
  return { ran, notRun: (here?.failed ?? []).map((r) => ({ name: r.name, why: r.failed?.why ?? 'project', say: r.failed?.say ?? '' })) };
}

// A part this small of what the trying saw is no difference between two runs of the same tests any more. Under ten tests,
// or ten seconds, it can be.
const SMALL_PART = 0.1;
const ENOUGH = 10;

// Why a run that passed may show nothing, or null. A tool that prints its help, finds no file or skips all it has ends
// without a fault like one that ran everything. `hides`: the project keeps files from the models, and the run could read
// them, so that nothing its output says is told.
export function doubtfulPass(check: Pick<CommandCheck, 'name' | 'run' | 'outside'>, run: Pick<CommandRun, 'outputTail' | 'durationMs'>, last: ChecksTried | undefined, hides = false): string | null {
  const why = doubt(check, run, last);
  return why !== null && hides ? `${check.name} ended without a fault and may not have run its tests, so its passing shows nothing about this result.` : why;
}

function doubt(check: Pick<CommandCheck, 'name' | 'run' | 'outside'>, run: Pick<CommandRun, 'outputTail' | 'durationMs'>, last: ChecksTried | undefined): string | null {
  const before = triedAs(check, last);
  if (before ? before.kind !== 'test' : !check.outside && !TEST_WORD.test([check.name, ...check.run].join(' '))) return null;
  const tests = testsSeen(run.outputTail);
  const nothing = 'so its passing shows nothing about this result';
  if (tests === 0) return `${check.name} ended without a fault and ran no test, ${nothing}.`;
  if (!before) return null;
  const when = `when it was tried on ${(last?.endedAt ?? '').slice(0, 10)}`;
  if (tests !== null && before.tests !== null) return before.tests >= ENOUGH && tests < before.tests * SMALL_PART ? `${check.name} ran ${tests} tests, and ${before.tests} ${when}, ${nothing}.` : null;
  const seconds = Math.round(run.durationMs / 100) / 10;
  return before.seconds >= ENOUGH && seconds < before.seconds * SMALL_PART ? `${check.name} ended after ${seconds} s, and took ${before.seconds} s ${when}, ${nothing}.` : null;
}

const triedAs = (check: Pick<CommandCheck, 'name' | 'run'>, last: ChecksTried | undefined): TriedCheck | undefined => last?.results.find((r) => r.passed && r.name === check.name && r.run.join('\0') === check.run.join('\0'));

// Whether a check starts without the ports a system picks at random, whose list takes a Mac about 5 s at each start: it
// passed just as well without them when it was tried.
export const needsNoPorts = (check: Pick<CommandCheck, 'name' | 'run' | 'unstable'>, last: ChecksTried | undefined): boolean => !check.unstable && triedAs(check, last)?.ports === false;

type Outcome = Pick<CommandRun, 'exitCode' | 'timedOut'>;
const good = (run: Outcome | undefined): boolean => run?.exitCode === 0 && !run.timedOut;

// What is run next of a check, or null where its runs say enough. One that failed is run once more: a check that fails now
// and then says nothing of the work, which would be sent back for it. One that began without the ports may have failed for
// want of them, since a test that starts a server can be new: then with them, and where it passes so, once more without.
export function nextRun(runs: readonly Outcome[], withoutPorts: boolean, unstable: boolean): { ports: boolean } | null {
  const [first, second] = runs;
  if (first === undefined) return { ports: !withoutPorts };
  if (second === undefined) return unstable || (!good(first) && (withoutPorts || !first.timedOut)) ? { ports: true } : null;
  return withoutPorts && runs.length === 2 && !good(first) && good(second) ? { ports: false } : null;
}

// The runs that say something of the work: not one that failed for want of the ports. Where the last one passed without
// them after all, the check fails now and then, and both outcomes count.
export const fairRuns = <R extends Outcome>(runs: readonly R[], withoutPorts: boolean): R[] => (!withoutPorts || runs.length < 2 ? [...runs] : good(runs[2]) ? runs.slice(0, 2) : runs.slice(1, 2));
