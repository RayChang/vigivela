// From a proposal to the criteria of a draft. An executor proposes criteria; a
// criterion that runs a command only names a registered check. The service
// looks the name up in the checks the project owner accepted and copies that
// definition into the criterion, where the person approving sees the command
// and where it is frozen with the revision.
import type { CheckSet, ChecksFile, CommandCheck, Criterion, Deliverable, RegisteredCheck, WorkOrder } from '../core/contracts.ts';
import { normalizeRelativePath } from '../core/workspace.ts';
import { hiddenDeliverableProblems, hiddenPathsOf, hiddenToolProblems, hiddenWriteRefusal } from './holdout.ts';
import { WORKER_MARK } from './negotiation.ts';
import { foldPath } from './wall.ts';
import type { ProposedCriterion } from '../executor/adapter.ts';
import { covers, WHOLE_PROJECT } from '../project/checks-file.ts';
import { nameWords } from '../project/run-by-name.ts';
import { SECRETS_DIR } from '../project/secrets.ts';

// Criterion IDs that start with this belong to the service: it gives them to
// the standing checks it attaches. A proposal cannot use them.
export const STANDING_PREFIX = 'check:';

// The project directory that holds vigivela's own configuration.
export const CONFIG_DIR = '.vigivela';

export function commandCheckFrom(check: RegisteredCheck, registration: string, standing: boolean): CommandCheck {
  return {
    kind: 'command',
    name: check.name,
    run: [...check.run],
    timeoutSeconds: check.timeoutSeconds,
    unstable: check.unstable,
    appliesTo: [...check.appliesTo],
    dependsOn: [...check.dependsOn],
    hidden: [...check.hidden],
    ...(check.outside ? { outside: true as const } : {}),
    ...(check.doesNotCover === undefined ? {} : { doesNotCover: check.doesNotCover }),
    registration,
    standing,
  };
}

export interface ResolvedCriteria {
  criteria: Criterion[];
  // Why the proposal cannot become an agreement as it is: one clause per
  // problem, without a final period.
  problems: string[];
  // What the person should know about how the proposal was read: sentences.
  notes: string[];
}

// Paths are compared without regard to case or Unicode form: on a file system
// that ignores them, "Test/a.sh" is "test/a.sh". Matching too much is safe
// here: it attaches a check or refuses a write.
const fold = (path: string): string => path.normalize('NFC').toLowerCase();
const coversFolded = (prefix: string, path: string): boolean => covers(fold(prefix), fold(path));
// Where a match lets a write through, matching too much is not safe: two names
// that differ in case are one path only where the system says so (foldPath).
const coversSame = (prefix: string, path: string): boolean => covers(foldPath(prefix), foldPath(path));

// Whether a check that applies to `appliesTo` applies to `path`; one of the whole project applies to every path.
const appliesAt = (appliesTo: string, path: string): boolean => appliesTo === WHOLE_PROJECT || coversFolded(appliesTo, path);

const written = (deliverables: readonly Deliverable[]): string[] => deliverables.map((d) => d.path);

// The registered checks that apply to an agreement: those whose `appliesTo`
// overlaps a deliverable. The service attaches each of them to the draft as a
// criterion of its own, whatever the proposal says. They come in the order of
// their names, so the order of the checks file does not change an agreement.
//
// `reach` is where the deliverables deliver to: their paths and the places
// that links in them lead to (reachOf; "" is the project root). The same
// comparison as the write guard's, so an order that may write somewhere
// carries the checks that apply there.
export function standingChecks(set: CheckSet | undefined, deliverables: readonly Deliverable[], reach: readonly string[] = written(deliverables)): RegisteredCheck[] {
  return (set?.checks ?? [])
    .filter((check) => check.appliesTo.some((a) => reach.some((path) => path === '' || appliesAt(a, path) || coversFolded(path, a))))
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));
}

// A criterion that names a check nobody registered is left out and reported,
// so a draft never carries a check the service could not run. The standing
// checks for the deliverables come last, under IDs only the service gives; a
// proposal's criterion under such an ID, or one that names a check that is
// attached anyway, is left out, so no command runs twice and no proposal can
// put something else in a standing check's place.
export function resolveCriteria(
  proposed: readonly ProposedCriterion[],
  set: CheckSet | undefined,
  deliverables: readonly Deliverable[],
  reach: readonly string[] = written(deliverables),
  // The project's: a tool criterion is held against where its file really lies.
  root: string,
): ResolvedCriteria {
  const criteria: Criterion[] = [];
  const problems: string[] = [];
  const notes: string[] = [];
  const registered = set?.checks.map((c) => c.name) ?? [];
  const standing = standingChecks(set, deliverables, reach);
  for (const criterion of proposed) {
    if (criterion.id.startsWith(STANDING_PREFIX)) {
      // A proposal that restates the agreement repeats the standing criteria;
      // those are replaced below. Anything else under such an ID is dropped,
      // and the person is told.
      if (!standing.some((s) => `${STANDING_PREFIX}${s.name}` === criterion.id)) {
        notes.push(`The proposed criterion ${criterion.id} was left out: IDs that start with "${STANDING_PREFIX}" belong to the standing checks the service attaches.`);
      }
      continue;
    }
    const check = criterion.check;
    if (check.kind === 'human') {
      // The worker may say a person must judge it; it cannot give a procedure.
      const { needsPerson, ...rest } = check;
      criteria.push({ id: criterion.id, expected: criterion.expected, check: needsPerson ? { ...rest, needsPerson: { by: 'worker', reason: WORKER_MARK } } : rest });
      continue;
    }
    if (check.kind !== 'command') {
      criteria.push({ id: criterion.id, expected: criterion.expected, check });
      continue;
    }
    if (standing.some((s) => s.name === check.name)) continue;
    const found = set?.checks.find((c) => c.name === check.name);
    if (!found || !set) {
      problems.push(
        `criterion ${criterion.id} names the check "${check.name}", which is not registered for this project (${registered.length > 0 ? `registered: ${registered.join(', ')}` : 'no check is registered; see "vigivela checks"'})`,
      );
      continue;
    }
    criteria.push({ id: criterion.id, expected: criterion.expected, check: commandCheckFrom(found, set.digest, false) });
  }
  if (set) {
    for (const check of standing) criteria.push({ id: `${STANDING_PREFIX}${check.name}`, expected: check.expected, check: commandCheckFrom(check, set.digest, true) });
  }
  problems.push(...hiddenToolProblems(criteria, hiddenPathsOf(set), root));
  return { criteria, problems, notes };
}

// Whether a frozen command check is still what the project owner accepts: the
// check is still registered under its name, with the same command, on the same
// side of the wall. The service runs a command only when both the approved
// revision and the owner's accepted checks carry it.
export function stillAccepted(check: CommandCheck, set: CheckSet | undefined): boolean {
  const current = set?.checks.find((c) => c.name === check.name);
  return current !== undefined && JSON.stringify(current.run) === JSON.stringify(check.run) && current.outside === check.outside;
}

// Why a check that was offered to a worker is not run now: the accepted checks decide as they stand when the command would
// start. `hid`: a check kept files from the runs of this call from its start. Where one does only now, the runs were made
// ready with the project's history in reach, which would print such a file.
export function notRunNow(check: RegisteredCheck, set: CheckSet | undefined, hid: boolean): string | null {
  const now = set?.checks.find((c) => c.name === check.name);
  if (!now || now.hidden.length > 0 || now.outside || !same(now.run, check.run)) return `The owner changed or removed the check ${check.name} meanwhile: it was not run.`;
  if (!hid && hiddenPathsOf(set).length > 0) return `The owner accepted a check meanwhile that keeps files from you: ${check.name} was not run.`;
  return null;
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

// Why a draft no longer fits the accepted checks, one clause per problem. The
// person approving must see what will be frozen, so a draft is held to more
// than a running revision: a command criterion must be the accepted check in
// every part the draft shows (the command, the time limit, `unstable`, the
// paths, and for a standing check its wording), and every standing check that
// now applies to the deliverables must be among the criteria.
export function draftProblems(
  agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] },
  set: CheckSet | undefined,
  reach: readonly string[] = written(agreement.deliverables),
  // The project's: deliverables and tool criteria are held against where their files really lie.
  root: string,
): string[] {
  const stale = agreement.criteria.flatMap((c) => {
    const check = c.check;
    if (check.kind !== 'command') return [];
    if (!stillAccepted(check, set)) return [`${c.id} (${check.name}) is no longer registered with the command shown`];
    const current = set?.checks.find((x) => x.name === check.name);
    const asShown =
      current !== undefined &&
      current.timeoutSeconds === check.timeoutSeconds &&
      current.unstable === check.unstable &&
      same(current.appliesTo, check.appliesTo) &&
      same(current.dependsOn, check.dependsOn) &&
      same(current.hidden, check.hidden) &&
      (current.doesNotCover ?? null) === (check.doesNotCover ?? null) &&
      (!check.standing || current.expected === c.expected);
    return asShown ? [] : [`${c.id} (${check.name}) is registered with other settings than shown`];
  });
  const missing = standingChecks(set, agreement.deliverables, reach)
    .filter((standing) => !agreement.criteria.some((c) => c.check.kind === 'command' && c.check.name === standing.name))
    .map((standing) => `the check ${standing.name} now applies to its deliverables and is not among its criteria`);
  // A hidden path is no order's deliverable, whatever the draft says.
  return [...stale, ...missing, ...hiddenDeliverableProblems(agreement.deliverables, hiddenPathsOf(set), root), ...hiddenToolProblems(agreement.criteria, hiddenPathsOf(set), root)];
}

// --- Files a check rests on -------------------------------------------------------

interface Rests {
  name: string;
  dependsOn: readonly string[];
  // The files the command names: an argument that is a project-relative path and not the name of a script or target,
  // alone or as the value after "=" ("--config=tools/lint.json"). A file is
  // matched by its exact path. A directory given as an argument is not taken
  // as protected: it is as often what the check examines ("lint src") as what
  // it rests on, and the owner lists the second kind in `dependsOn`.
  named: string[];
}

// Every check whose verdict an executor could bend by writing a file: the
// accepted checks, and the command criteria frozen in the agreement.
function restingChecks(set: CheckSet | undefined, criteria: readonly Criterion[]): Rests[] {
  return [...(set?.checks ?? []), ...criteria.flatMap((c) => (c.check.kind === 'command' ? [c.check] : []))].map(restsOf);
}

const restsOf = (check: Pick<CommandCheck, 'name' | 'run' | 'dependsOn'>): Rests => ({
  name: check.name,
  dependsOn: check.dependsOn,
  named: check.run.flatMap((argument, i) => {
    if (nameWords(check.run).has(i)) return [];
    const value = argument.includes('=') ? argument.slice(argument.indexOf('=') + 1) : null;
    return [argument, ...(value === null ? [] : [value])].flatMap((text) => normalizeRelativePath(text) ?? []);
  }),
});

// Whether the check rests on this very file: its owner listed it or a directory above it, or its command names it.
export function restsOnFile(check: CommandCheck, path: string): boolean {
  const { dependsOn, named } = restsOf(check);
  return dependsOn.some((d) => coversFolded(d, path)) || named.some((file) => fold(file) === fold(path));
}

// Whether a write that lands on `landing` is inside what the agreement
// delivers. `reach` is where its deliverables deliver to (reachOf): each path,
// a directory standing for everything under it, and the place a link in it
// leads to; "" is the project root. An executor writes only there.
export function withinDeliverables(landing: string, reach: readonly string[]): boolean {
  return reach.some((path) => path === '' || coversSame(path, landing));
}

// Why `path` is protected, or null: it is vigivela's configuration in the
// project, a check depends on it, or a check's command names it as a file
// (the script a check runs is protected even when nobody listed it).
export function protectedReason(path: string, set: CheckSet | undefined, criteria: readonly Criterion[]): string | null {
  if (coversFolded(CONFIG_DIR, path)) return `it is part of the vigivela configuration of the project (${CONFIG_DIR})`;
  for (const check of restingChecks(set, criteria)) {
    const dependency = check.dependsOn.find((d) => coversFolded(d, path));
    if (dependency) return `the check ${check.name} depends on ${dependency}`;
    if (check.named.some((file) => fold(file) === fold(path))) return `the command of the check ${check.name} names it`;
  }
  return null;
}

// Why an executor may not write `paths` (one file: the path it asked for and
// the path the write lands on) under an agreement, or null when it may.
// `root` is the project's: a hidden path is refused by where the file really
// lies, links followed on both sides (holdout.ts, hiddenPlaces), so a link to
// a hidden file, a path through a directory link above one, and the place a
// hidden link leads to are all refused.
//
// Nothing in the secrets directory is written, whatever the work order lists.
// A protected file can be written only when the approved work order lists it,
// or a directory above it, as a deliverable: then a person approved that this
// order changes what a check rests on. A file under a path where a standing
// check applies can be written only by an order that carries that check, so a
// work order cannot name other deliverables and then write there unchecked.
export function writeRefusal(
  paths: readonly string[],
  set: CheckSet | undefined,
  agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] },
  root: string,
): string | null {
  for (const path of paths) {
    if (coversFolded(SECRETS_DIR, path)) return secretsRefusal(path);
    // A hidden path is never opened by listing it as a deliverable.
    const hiddenReason = hiddenWriteRefusal(path, hiddenPathsOf(set), root);
    if (hiddenReason) return hiddenReason;
    const reason = protectedReason(path, set, agreement.criteria);
    if (reason && !agreement.deliverables.some((d) => coversSame(d.path, path))) {
      return `${path} is protected: ${reason}. An executor may write it only when the approved work order lists it as a deliverable.`;
    }
    for (const check of set?.checks ?? []) {
      const applies = check.appliesTo.find((a) => appliesAt(a, path));
      if (applies !== undefined && !agreement.criteria.some((c) => c.check.kind === 'command' && c.check.name === check.name)) {
        return `${applies === WHOLE_PROJECT ? `The check ${check.name} applies to the whole project, and this revision does not carry it.` : `${path} is under ${applies}, where the check ${check.name} applies, and this revision does not carry that check.`} A standing check is attached when a draft lists a deliverable it applies to: propose a change that lists this path.`;
      }
    }
  }
  return null;
}

// Why no executor writes `path`, whatever the agreement lists. The secrets
// directory is nobody's deliverable: a person approving a work order does not
// hand over the place where the keys are kept.
export const secretsRefusal = (path: string): string => `${path} lies in the project's secrets directory (${SECRETS_DIR}), which no executor writes and no work order can list.`;

// The deliverables of an agreement that a check rests on, each with the
// reason: the order is allowed to write them, so the person approving is told.
// The approval is refused when one of these was not in the request the person
// saw (the accepted checks changed in between).
export function restedOn(agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] }, set: CheckSet | undefined): string[] {
  const resting = restingChecks(set, agreement.criteria);
  return agreement.deliverables.flatMap((d) => {
    // The deliverable is protected itself, or protected files lie under it.
    const direct = protectedReason(d.path, set, agreement.criteria);
    if (direct) return [`${d.path} (${direct})`];
    if (coversFolded(d.path, CONFIG_DIR)) return [`${d.path} (it holds the vigivela configuration of the project)`];
    const under = resting.find((check) => [...check.dependsOn, ...check.named].some((file) => coversFolded(d.path, file)));
    return under ? [`${d.path} (it holds files the check ${under.name} rests on)`] : [];
  });
}

// Why the usual model works an order all the same where a lighter one may do clear work; null where the order is clear. The
// draft says the kind, and what it says counts only where the service sees what shows that the work holds.
export function notClear(agreement: Pick<WorkOrder, 'workKind' | 'criteria' | 'deliverables' | 'budget'>, set: CheckSet | undefined): string | null {
  if (agreement.workKind?.kind !== 'clear') return 'the draft does not call it clear';
  const { shownBy } = agreement.workKind;
  const check = agreement.criteria.find((c) => c.id === shownBy)?.check;
  if (check?.kind !== 'command' || !stillAccepted(check, set)) return 'no accepted check that runs a command was named that shows that it holds';
  if (restedOn(agreement, set).length > 0) return 'it changes something that a check rests on';
  if (agreement.budget === null || agreement.budget.maxTokens !== null) return 'its tokens are limited, and a try that fails would use them up';
  return null;
}

// What a hosting service runs by itself as soon as a branch arrives there, with the secrets the project gave it.
export const PIPELINES = ['.github', '.gitlab-ci.yml', '.gitlab', '.circleci', '.gitea', '.forgejo', '.woodpecker', '.woodpecker.yml', 'bitbucket-pipelines.yml', 'azure-pipelines.yml', 'Jenkinsfile'] as const;

// The deliverables of an agreement that lie in those files or hold them.
export const pipelinesTouched = (deliverables: readonly Pick<Deliverable, 'path'>[]): string[] =>
  deliverables.map((d) => d.path).filter((path) => PIPELINES.some((pipeline) => coversFolded(pipeline, path) || coversFolded(path, pipeline)));

export const pipelineWarnings = (touched: readonly string[]): string[] =>
  touched.length > 0 ? [`This order may change what the service at the remote runs by itself, with the project's secrets, as soon as the branch arrives: ${touched.join(', ')}.`] : [];

// What a person should know before approving a draft, about the checks: the
// order may change what a check rests on, or the checks file in the project is
// not the accepted one.
export function checkWarnings(agreement: { criteria: readonly Criterion[]; deliverables: readonly Deliverable[] }, set: CheckSet | undefined, file: ChecksFile): string[] {
  const warnings: string[] = [];
  const touched = restedOn(agreement, set);
  if (touched.length > 0) warnings.push(`This order may change what a check rests on: ${touched.join('; ')}.`);
  // With accepted checks, the file should be the accepted one; without, there should be no file.
  const differs = set ? !(file.status === 'ok' && file.digest === set.digest) : file.status !== 'missing';
  if (differs) warnings.push('The checks file in the project is not the accepted one; only accepted checks are used (see "vigivela checks").');
  return warnings;
}
