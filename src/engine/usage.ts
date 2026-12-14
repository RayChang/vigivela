// Token usage across an order's model calls. Each distinct call counts once;
// one call without a count makes the total unknown (null) while the measured
// part and its breakdown stay visible.
import { USAGE_PHASES, type UsageBreakdown, type UsageEntry, type UsagePhase, type UsageSummary } from '../core/contracts.ts';

// The canonical total when the provider gave one, otherwise the sum of the
// disjoint input and output counts, otherwise unknown.
export function measuredTokens(entry: UsageEntry): number | null {
  if (entry.totalTokens !== null) return entry.totalTokens;
  if (entry.inputTokens !== null && entry.outputTokens !== null) return entry.inputTokens + entry.outputTokens;
  return null;
}

function emptyBreakdown(): UsageBreakdown {
  return { calls: 0, measuredCalls: 0, knownTokens: 0 };
}

export function emptyPhases(): Record<UsagePhase, UsageBreakdown> {
  // Every phase has an entry, used or not.
  return Object.fromEntries(USAGE_PHASES.map((phase) => [phase, emptyBreakdown()])) as Record<UsagePhase, UsageBreakdown>;
}

export function summarizeUsage(entries: readonly UsageEntry[]): UsageSummary {
  const seen = new Set<string>();
  const byPhase = emptyPhases();
  const sources: string[] = [];
  let calls = 0;
  let unmeasured = 0;
  let known = 0;
  for (const entry of entries) {
    if (seen.has(entry.callId)) continue;
    seen.add(entry.callId);
    calls += 1;
    if (!sources.includes(entry.source)) sources.push(entry.source);
    const phase = byPhase[entry.phase];
    phase.calls += 1;
    const tokens = measuredTokens(entry);
    if (tokens === null) {
      unmeasured += 1;
      continue;
    }
    known += tokens;
    phase.measuredCalls += 1;
    phase.knownTokens += tokens;
  }
  return { totalTokens: unmeasured > 0 ? null : known, knownTokens: known, calls, unmeasuredCalls: unmeasured, byPhase, sources };
}
