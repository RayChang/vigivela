// Independent acceptance checks. The service runs tool criteria itself on the
// bytes of the files in the project, whatever the executor said about them,
// and binds each result to the digest of the bytes it read. A command
// criterion gets its verdict from the runs of its command, which the engine
// starts (engine/command.ts). Human criteria stay pending until a person
// judges them.
import { existsSync, readFileSync, statSync } from 'node:fs';
import type {
  ArtifactRef,
  Baseline,
  CheckEvidence,
  CommandCheck,
  CommandRun,
  Criterion,
  CriterionReview,
  Deliverable,
  Review,
  StalePackages,
  ToolCheck,
} from '../core/contracts.ts';
import { staleWords } from '../core/words.ts';
import { digestOf, resolveForRead, WorkspacePathError } from '../core/workspace.ts';
import { overlaps } from '../project/checks-file.ts';
import { hiddenAt, hiddenUnread, type HiddenPath } from './holdout.ts';

export const REVIEWER = 'reviewer:vigivela';

function argsOf(check: ToolCheck): Record<string, string> {
  const { kind: _kind, tool: _tool, ...args } = check;
  return args;
}

export function runToolCheck(root: string, check: ToolCheck, now: string): { evidence: CheckEvidence; unverifiable: string | null } {
  const evidence = (passed: boolean, observed: string, testedDigest: string | null): CheckEvidence => ({
    tool: check.tool,
    args: argsOf(check),
    passed,
    observed,
    testedDigest,
    checkedAt: now,
  });
  let file: string;
  try {
    file = resolveForRead(root, check.path);
  } catch (error) {
    if (error instanceof WorkspacePathError) return { evidence: evidence(false, error.message, null), unverifiable: error.message };
    throw error;
  }
  if (!existsSync(file) || !statSync(file).isFile()) {
    return { evidence: evidence(false, `${check.path} does not exist.`, null), unverifiable: null };
  }
  const bytes = readFileSync(file);
  const digest = digestOf(bytes);
  switch (check.tool) {
    case 'file_exists':
      return { evidence: evidence(true, `${check.path} exists (${bytes.length} bytes).`, digest), unverifiable: null };
    case 'sha256':
      return {
        evidence: evidence(digest === check.digest, digest === check.digest ? 'The digest matches.' : `The digest is ${digest}.`, digest),
        unverifiable: null,
      };
    case 'text_contains': {
      const found = bytes.toString('utf8').includes(check.text);
      return { evidence: evidence(found, found ? `Contains ${JSON.stringify(check.text)}.` : `Does not contain ${JSON.stringify(check.text)}.`, digest), unverifiable: null };
    }
    case 'text_absent': {
      const found = bytes.toString('utf8').includes(check.text);
      return { evidence: evidence(!found, found ? `Contains ${JSON.stringify(check.text)}.` : `Does not contain ${JSON.stringify(check.text)}.`, digest), unverifiable: null };
    }
  }
}

// Artifact versions as one string: what a result that is not bound to a single
// file (a person's judgment, a command) was about.
export function versionLabel(refs: readonly { path: string; digest: string }[]): string | null {
  return refs.length === 0 ? null : refs.map((r) => `${r.path}@${r.digest}`).join(', ');
}

export interface CommandVerdict {
  evidence: CheckEvidence;
  // Why the runs settle nothing, or null when they do.
  unverifiable: string | null;
  // It was not its turn: the criterion stays open.
  later?: true;
  // It was not run, since the order changed what it runs and no person has seen that (outside-turn.ts).
  changed?: true;
}

// A check outside the wall is not run before every other check has passed, nor anywhere but at the review of an order.
export const laterVerdict = (check: CommandCheck, now: string): CommandVerdict => ({
  evidence: { ...evidenceOf(check), passed: false, observed: `${check.name} was not run: it runs outside the wall, once every other check has passed.`, testedDigest: null, checkedAt: now, runs: [] },
  unverifiable: null,
  later: true,
});

export const evidenceOf = (check: CommandCheck): Pick<CheckEvidence, 'tool' | 'args'> => ({ tool: 'command', args: { check: check.name, run: JSON.stringify(check.run), ...(check.outside ? { outside: 'yes' } : {}) } });

function describeRun(check: CommandCheck, run: CommandRun): string {
  if (run.timedOut) return `timed out after ${check.timeoutSeconds} s`;
  return run.exitCode !== null ? `exit ${run.exitCode}` : `ended by ${run.signal ?? 'a signal'}`;
}

// What is said beside a command that failed where it saw the project read-only and its output speaks of that: the fault may
// lie in how the check is set up, and in no file. Linux names the cause; macOS only says that it was not permitted. There
// `git` and other developer tools say so of a cache of their own (`xcrun_db`) at each run, and go on without it.
const REFUSED = process.platform === 'darwin' ? /\b(EPERM|EROFS)\b|[Oo]peration not permitted|[Rr]ead-only file system/ : /\bEROFS\b|[Rr]ead-only file system/;
export const readOnlyNote = (output: string): string | null =>
  output.split('\n').some((line) => REFUSED.test(line) && !line.includes('xcrun_db')) ? 'Its output speaks of a write that was refused: a check sees the project read-only. For one that has to write there, the owner of the project sets "writes": true in .vigivela/checks.json.' : null;

// What is said beside one that failed while other packages were installed than the lock file names. It may have failed for
// a fault of the files all the same. `own`: the order changed the lock file itself, so the project cannot have them yet.
export const packagesNote = (stale: StalePackages, own: boolean): string =>
  `It may have failed for this alone: ${staleWords(stale)}. ${own ? `The order changed ${stale.lock} itself, and nothing can be installed while it is worked on: ${stale.install} in the directory of the order puts them there` : `Once they are installed in the project (${stale.install}), the order has them at its next try`}.`;

// The verdict of a command criterion. The exit status decides: 0 within the
// time limit passes, anything else fails. `problem` says that the command
// could not be run as approved. Runs that disagree settle nothing: the
// criterion is unverified and a person decides; the command is not run again
// until one run passes. `noteOn`: what is to be said beside one that failed.
// `doubtOn`: why one that passed shows nothing (tests-here.ts); that settles nothing either.
export function commandVerdict(check: CommandCheck, runs: readonly CommandRun[], problem: string | null, now: string, noteOn: (run: CommandRun) => string | null = () => null, doubtOn: (run: CommandRun) => string | null = () => null): CommandVerdict {
  const evidence = (passed: boolean, observed: string): CheckEvidence => ({
    ...evidenceOf(check),
    passed,
    observed,
    testedDigest: null,
    checkedAt: now,
    runs: [...runs],
  });
  const reason = problem ?? (runs.length === 0 ? `The command of ${check.name} was not run.` : null);
  if (reason) return { evidence: evidence(false, reason), unverifiable: reason };
  const passes = runs.map((run) => run.exitCode === 0 && !run.timedOut);
  const each = runs.map((run) => describeRun(check, run));
  // The second run of one that failed is on record, and is no news where it ended the same.
  const outcomes = (check.unstable ? each : [...new Set(each)]).join(', ');
  if (passes.some((passed) => passed !== passes[0])) {
    const disagree = `The ${runs.length} runs of ${check.name} disagree (${outcomes}). It fails now and then.`;
    return { evidence: evidence(false, disagree), unverifiable: disagree };
  }
  const doubt = passes[0] === true ? (runs.map(doubtOn).find((why) => why !== null) ?? null) : null;
  if (doubt !== null) return { evidence: evidence(false, doubt), unverifiable: doubt };
  const note = passes[0] === true || runs[0] === undefined ? null : noteOn(runs[0]);
  return { evidence: evidence(passes[0] === true, `${check.name}: ${outcomes}.${note === null ? '' : ` ${note}`}`), unverifiable: null };
}

export interface CheckOutcome {
  criteria: CriterionReview[];
  // Criteria whose check cannot run at all (for example a path outside the project).
  unverifiable: { criterionId: string; reason: string; changed?: true }[];
}

// `commands` holds the verdict of each command criterion, by criterion ID; a
// command criterion without one is unverified, never passed. `commandVersion`
// is what those verdicts are about (versionLabel of the submitted artifacts).
export function reviewCriteria(
  root: string,
  criteria: readonly Criterion[],
  now: string,
  commands: ReadonlyMap<string, CommandVerdict>,
  commandVersion: string | null,
  // The hidden paths of the project's accepted checks: required, so that no
  // caller hides nothing by leaving them out.
  hidden: readonly HiddenPath[],
): CheckOutcome {
  const results: CriterionReview[] = [];
  const unverifiable: CheckOutcome['unverifiable'] = [];
  for (const criterion of criteria) {
    if (criterion.check.kind === 'human') {
      results.push({ criterionId: criterion.id, result: 'pending', testedVersion: null, evidence: null, reviewer: 'person' });
      continue;
    }
    if (criterion.check.kind === 'command') {
      const verdict = commands.get(criterion.id) ?? commandVerdict(criterion.check, [], null, now);
      if (verdict.unverifiable) unverifiable.push({ criterionId: criterion.id, reason: verdict.unverifiable, ...(verdict.changed ? { changed: true } : {}) });
      results.push({
        criterionId: criterion.id,
        result: verdict.later ? 'pending' : verdict.unverifiable ? 'unverified' : verdict.evidence.passed ? 'pass' : 'fail',
        testedVersion: verdict.later ? null : commandVersion,
        evidence: verdict.evidence,
        reviewer: REVIEWER,
      });
      continue;
    }
    // A file that really lies under a hidden path is not read, whatever the criterion's path looks like:
    // a link may have appeared since the draft was approved.
    const kept = hiddenAt(root, criterion.check.path, hidden);
    if (kept) {
      const reason = hiddenUnread(kept, criterion.check.path);
      unverifiable.push({ criterionId: criterion.id, reason });
      results.push({
        criterionId: criterion.id,
        result: 'unverified',
        testedVersion: null,
        evidence: { tool: criterion.check.tool, args: argsOf(criterion.check), passed: false, observed: reason, testedDigest: null, checkedAt: now },
        reviewer: REVIEWER,
      });
      continue;
    }
    const { evidence, unverifiable: reason } = runToolCheck(root, criterion.check, now);
    if (reason) unverifiable.push({ criterionId: criterion.id, reason });
    results.push({
      criterionId: criterion.id,
      result: reason ? 'unverified' : evidence.passed ? 'pass' : 'fail',
      testedVersion: evidence.testedDigest,
      evidence,
      reviewer: REVIEWER,
    });
  }
  return { criteria: results, unverifiable };
}

// The versions of the submitted artifacts that are on disk now, which is what
// the checks read. A file changed after publication shows its new digest; a
// file that is gone is left out (its criteria fail on the missing file).
export function versionsOnDisk(root: string, submitted: readonly ArtifactRef[]): ArtifactRef[] {
  const versions: ArtifactRef[] = [];
  for (const ref of submitted) {
    let file: string;
    try {
      file = resolveForRead(root, ref.path);
    } catch (error) {
      if (error instanceof WorkspacePathError) continue;
      throw error;
    }
    if (!existsSync(file) || !statSync(file).isFile()) continue;
    const bytes = readFileSync(file);
    versions.push({ path: ref.path, digest: digestOf(bytes), size: bytes.length });
  }
  return versions;
}

// Run the tool criteria on the project as it is, before any work, and note
// which deliverables no check looks at: no tool criterion names the deliverable
// or a file under it, and no command check applies to it. One of the whole
// project is passed over: it does not show that it reads a certain file.
// The points of the earlier orders of a series are left out: they hold already,
// and say nothing of the work to be done.
// Command checks are not run for the baseline: a command can take minutes, and
// the baseline is taken inside the decision that approves the revision.
export function takeBaseline(root: string, agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] }, now: string, hidden: readonly HiddenPath[]): Baseline {
  const tool = agreement.criteria.filter((c) => c.check.kind === 'tool' && c.from === undefined);
  const criteria = reviewCriteria(root, tool, now, new Map(), null, hidden).criteria;
  const read = tool.flatMap((c) => (c.check.kind === 'tool' ? [c.check.path] : []));
  const applied = agreement.criteria.flatMap((c) => (c.check.kind === 'command' ? c.check.appliesTo : []));
  return {
    checkedAt: now,
    criteria,
    alreadyPassing: criteria.filter((c) => c.result === 'pass').map((c) => c.criterionId),
    uncheckedDeliverables: agreement.deliverables
      .map((d) => d.path)
      .filter((path) => !read.some((r) => r === path || r.startsWith(`${path}/`)) && !applied.some((a) => overlaps(a, path))),
  };
}

// What a person should know from the baseline before approving. These are
// reminders: a criterion that must stay true is a legitimate criterion. "Now"
// is the moment the baseline was taken; for a change proposed during a run,
// the project already holds the work done so far.
export function baselineWarnings(baseline: Baseline | null): string[] {
  if (!baseline) return [];
  const warnings: string[] = [];
  const passing = baseline.alreadyPassing;
  if (passing.length > 0 && passing.length === baseline.criteria.length) {
    warnings.push(`Every tool criterion already passes now (${passing.join(', ')}), so the tool checks will not show whether the work was done.`);
  } else if (passing.length > 0) {
    warnings.push(`Already passing now: ${passing.join(', ')}.`);
  }
  const unverified = baseline.criteria.filter((c) => c.result === 'unverified');
  if (unverified.length > 0) {
    warnings.push(`Cannot be checked as written: ${unverified.map((c) => `${c.criterionId} (${(c.evidence?.observed ?? 'no reason recorded').replace(/\.$/, '')})`).join('; ')}.`);
  }
  if (baseline.uncheckedDeliverables.length > 0) warnings.push(`No tool check reads: ${baseline.uncheckedDeliverables.join(', ')}.`);
  return warnings;
}

// A file whose bytes are no longer the ones a review read.
export interface ChangedFile {
  path: string;
  reviewed: string;
  // The digest on disk now; null when the file is gone or no longer inside the project.
  found: string | null;
}

function digestOnDisk(root: string, path: string): string | null {
  let file: string;
  try {
    file = resolveForRead(root, path);
  } catch (error) {
    if (error instanceof WorkspacePathError) return null;
    throw error;
  }
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return digestOf(readFileSync(file));
}

// The files a review relied on that differ on disk now. A review relies on
// every version in its artifact list (what a person is shown) and on the bytes
// each tool criterion read, which can belong to a file the attempt never
// published. A judgment on that review is only about those bytes.
export function changedSinceReview(root: string, review: Review): ChangedFile[] {
  const reviewed: { path: string; digest: string }[] = review.artifacts.map((a) => ({ path: a.path, digest: a.digest }));
  for (const criterion of review.criteria) {
    const path = criterion.evidence?.args.path;
    const digest = criterion.evidence?.testedDigest;
    if (path && digest) reviewed.push({ path, digest });
  }
  const onDisk = new Map<string, string | null>();
  const changed: ChangedFile[] = [];
  for (const { path, digest } of reviewed) {
    if (!onDisk.has(path)) onDisk.set(path, digestOnDisk(root, path));
    const found = onDisk.get(path) ?? null;
    if (found === digest || changed.some((c) => c.path === path && c.reviewed === digest)) continue;
    changed.push({ path, reviewed: digest, found });
  }
  return changed;
}
