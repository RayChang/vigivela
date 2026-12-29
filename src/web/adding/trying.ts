// The state of each command while the project's checks are tried.
import type { ChecksTried, FoundCheck, TriedCheck } from '../../core/contracts.ts';

export type CheckState = 'waits' | 'running' | 'passed' | 'failed' | 'not';

export interface CheckRow {
  check: FoundCheck;
  state: CheckState;
  result: TriedCheck | null;
}

// `tried` is null before the trying began. A command of a later turn is not run where one of its kind passed.
export function checkRows(found: readonly FoundCheck[], tried: ChecksTried | null): CheckRow[] {
  return found.map((check) => {
    const result = tried?.results.find((r) => r.name === check.name) ?? null;
    const state: CheckState = result ? (result.passed ? 'passed' : 'failed') : tried?.now === check.name ? 'running' : tried && tried.endedAt !== null ? 'not' : 'waits';
    return { check, state, result };
  });
}
