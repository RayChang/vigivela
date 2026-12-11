// Independent acceptance checks. The service runs tool criteria itself on the
// bytes of the files in the project, whatever the executor said about them,
// and binds each result to the digest of the bytes it read. Human criteria
// stay pending until a person judges them.
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { ArtifactRef, Baseline, CheckEvidence, Criterion, CriterionReview, Deliverable, Review, ToolCheck } from '../core/contracts.ts';
import { digestOf, resolveForRead, WorkspacePathError } from '../core/workspace.ts';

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

export interface CheckOutcome {
  criteria: CriterionReview[];
  // Criteria whose check cannot run at all (for example a path outside the project).
  unverifiable: { criterionId: string; reason: string }[];
}

export function reviewCriteria(root: string, criteria: readonly Criterion[], now: string): CheckOutcome {
  const results: CriterionReview[] = [];
  const unverifiable: CheckOutcome['unverifiable'] = [];
  for (const criterion of criteria) {
    if (criterion.check.kind === 'human') {
      results.push({ criterionId: criterion.id, result: 'pending', testedVersion: null, evidence: null, reviewer: 'person' });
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
// which deliverables no tool criterion reads. A deliverable is read when a
// check names it or a file under it.
export function takeBaseline(root: string, agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] }, now: string): Baseline {
  const tool = agreement.criteria.filter((c) => c.check.kind === 'tool');
  const criteria = reviewCriteria(root, tool, now).criteria;
  const read = tool.flatMap((c) => (c.check.kind === 'tool' ? [c.check.path] : []));
  return {
    checkedAt: now,
    criteria,
    alreadyPassing: criteria.filter((c) => c.result === 'pass').map((c) => c.criterionId),
    uncheckedDeliverables: agreement.deliverables.map((d) => d.path).filter((path) => !read.some((r) => r === path || r.startsWith(`${path}/`))),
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
