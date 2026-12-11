// From a proposal to the criteria of a draft. An executor proposes criteria; a
// criterion that runs a command only names a registered check. The service
// looks the name up in the checks the project owner accepted and copies that
// definition into the criterion, where the person approving sees the command
// and where it is frozen with the revision.
import type { CheckSet, CommandCheck, Criterion, RegisteredCheck } from '../core/contracts.ts';
import type { ProposedCriterion } from '../executor/adapter.ts';

export function commandCheckFrom(check: RegisteredCheck, registration: string, standing: boolean): CommandCheck {
  return {
    kind: 'command',
    name: check.name,
    run: [...check.run],
    timeoutSeconds: check.timeoutSeconds,
    unstable: check.unstable,
    appliesTo: [...check.appliesTo],
    dependsOn: [...check.dependsOn],
    registration,
    standing,
  };
}

export interface ResolvedCriteria {
  criteria: Criterion[];
  // Why the proposal cannot become an agreement as it is: one clause per
  // problem, without a final period.
  problems: string[];
}

// A criterion that names a check nobody registered is left out and reported,
// so a draft never carries a check the service could not run.
export function resolveCriteria(proposed: readonly ProposedCriterion[], set: CheckSet | undefined): ResolvedCriteria {
  const criteria: Criterion[] = [];
  const problems: string[] = [];
  const registered = set?.checks.map((c) => c.name) ?? [];
  for (const criterion of proposed) {
    const check = criterion.check;
    if (check.kind !== 'command') {
      criteria.push({ id: criterion.id, expected: criterion.expected, check });
      continue;
    }
    const found = set?.checks.find((c) => c.name === check.name);
    if (!found || !set) {
      problems.push(
        `criterion ${criterion.id} names the check "${check.name}", which is not registered for this project (${registered.length > 0 ? `registered: ${registered.join(', ')}` : 'no check is registered; see "vigivela checks"'})`,
      );
      continue;
    }
    criteria.push({ id: criterion.id, expected: criterion.expected, check: commandCheckFrom(found, set.digest, false) });
  }
  return { criteria, problems };
}

// Whether a frozen command check is still what the project owner accepts: the
// check is still registered under its name, with the same command. The service
// runs a command only when both the approved revision and the owner's accepted
// checks carry it.
export function stillAccepted(check: CommandCheck, set: CheckSet | undefined): boolean {
  const current = set?.checks.find((c) => c.name === check.name);
  return current !== undefined && JSON.stringify(current.run) === JSON.stringify(check.run);
}

// The command criteria of an agreement that the accepted checks no longer carry.
export function staleChecks(criteria: readonly Criterion[], set: CheckSet | undefined): string[] {
  return criteria.flatMap((c) => (c.check.kind === 'command' && !stillAccepted(c.check, set) ? [`${c.id} (${c.check.name})`] : []));
}
