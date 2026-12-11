// Independent acceptance checks. The service runs tool criteria itself on the
// bytes of the files in the project, whatever the executor said about them,
// and binds each result to the digest of the bytes it read. Human criteria
// stay pending until a person judges them.
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { ArtifactRef, CheckEvidence, Criterion, CriterionReview, ToolCheck } from '../core/contracts.ts';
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
