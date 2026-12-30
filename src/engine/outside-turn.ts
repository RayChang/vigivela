// What is looked at around a run of an accepted check outside the wall, so that the right one is asked about what comes of it.
//
// Before it: the owner said yes to a command. Where the order changed what that command runs (its script, the settings of its
// tool, a file it names), it is not that command any more, and it is shown to a person first. That person's `retry` lets it
// run, as long as the change stays the same.
//
// After it: such a test fails for want of a database or a browser as well as for a fault in the work. So where it failed, it
// is run once more on the files from before the order. It fails there too: the work is not to blame, and the owner is asked.
// It passes there: the worker is told. A failure is only ever turned into a question here, and never into a pass.
import type { CheckEvidence, CommandCheck, CommandRun, ChecksTried, Review } from '../core/contracts.ts';
import { digestOf } from '../core/workspace.ts';
import { evidenceOf, type CommandVerdict } from './checks.ts';
import { whyFailedOutside } from './why-failed.ts';

// What the order changed of what the check runs: in words, and as a digest of how it is now.
export interface UnseenChange {
  digest: string;
  words: readonly string[];
}

export interface OutsideTurn {
  // Null where nothing was changed, or a person has let this very change run.
  unseen: (criterionId: string, check: CommandCheck) => UnseenChange | null;
  // Whether the check failed at an earlier review of the order: then it passed on the files from before it.
  failedBefore: (criterionId: string) => boolean;
  // The files from before the order, laid out for one run; null where they are not known.
  before: ((signal: AbortSignal) => Promise<{ files: string; drop: () => Promise<unknown> }>) | null;
}

// `changed`: what is changed now, each with its words and its bytes.
export function changeOf(changed: readonly { words: string; now: string }[], reviews: readonly Review[], criterionId: string): UnseenChange | null {
  if (changed.length === 0) return null;
  const digest = digestOf(JSON.stringify(changed.map((c) => [c.words, c.now])));
  // A review that did not run it for this very change left the order with a person, and only that person's word had it reviewed again.
  const seen = reviews.some((r) => r.criteria.some((c) => c.criterionId === criterionId && c.evidence?.args.changed === digest));
  return seen ? null : { digest, words: changed.map((c) => c.words) };
}

const MAX_WORDS = 6;
export function changedVerdict(check: CommandCheck, change: UnseenChange, now: string): CommandVerdict {
  const more = change.words.length - MAX_WORDS;
  const what = [...change.words.slice(0, MAX_WORDS), ...(more > 0 ? [`and ${more} more`] : [])].join('; ');
  const say = `${check.name} runs outside the wall, with your own rights, and this order changed what it runs: ${what}. So it was not run. Look at the change first; a retry then runs it as it is now.`;
  const { tool, args } = evidenceOf(check);
  const evidence: CheckEvidence = { tool, args: { ...args, changed: change.digest }, passed: false, observed: say, testedDigest: null, checkedAt: now, runs: [] };
  return { evidence, unverifiable: say, changed: true };
}

const good = (run: Pick<CommandRun, 'exitCode' | 'timedOut'>): boolean => run.exitCode === 0 && !run.timedOut;
const ended = (check: CommandCheck, run: CommandRun): Parameters<typeof whyFailedOutside>[0] => ({ run: check.run, refused: null, exitCode: run.exitCode, timedOut: run.timedOut, output: run.outputTail, limitSeconds: check.timeoutSeconds, stale: null });

// When it passed as it was tried, with the same command; null where it did not, or never was.
const passedOn = (check: CommandCheck, last: ChecksTried | undefined): string | null =>
  last?.results.some((r) => r.passed && r.name === check.name && r.run.join('\0') === check.run.join('\0')) ? (last.endedAt ?? last.startedAt).slice(0, 10) : null;

// What a failed run says by itself of what it lacked; null where it names nothing of the kind.
export function lacks(check: CommandCheck, runs: readonly CommandRun[]): string | null {
  const last = runs.at(-1);
  if (last === undefined || runs.some(good)) return null;
  const { why, say } = whyFailedOutside(ended(check, last));
  return why === 'program' || why === 'machine' ? say : null;
}

// Whether the files from before the order are to be asked. Only of a check that is known to have passed once, or whose
// output names what it lacked: of another, failing on both would say nothing. Not again where they passed already.
export const asksBefore = (check: CommandCheck, runs: readonly CommandRun[], last: ChecksTried | undefined, failedBefore: boolean): boolean =>
  runs.length > 0 && !runs.some(good) && (lacks(check, runs) !== null || (passedOn(check, last) !== null && !failedBefore));

// Why a failure says nothing of the work, or null where the worker is to hear of it. `before`: its run on the files from
// before the order; null where there was none. `hides`: nothing of its output may be told.
export function notTheWork(check: CommandCheck, runs: readonly CommandRun[], before: CommandRun | null, last: ChecksTried | undefined, hides: boolean): string | null {
  const lacking = lacks(check, runs);
  if (before === null ? lacking === null : good(before)) return null;
  const passed = passedOn(check, last);
  const there = before === null ? `${check.name} did not pass, and it looks as if it could not run on this machine` : `${check.name} fails on the files from before the order too${passed === null ? '' : `, though it passed when it was tried on ${passed}`}`;
  const help = lacking !== null && !hides ? ` ${lacking}` : ' Something on this machine that it needs may be missing or have changed.';
  return `${there}, so this says nothing about the result.${help}`;
}
