// Holdout checks: a registered check may name project paths that only the
// check itself may see (`hidden`). Every model is kept from them, nobody who
// writes may change them, and when a check fails in a project that has such a
// check, what the worker is told holds the check's name and what passing
// shows, never its output: at a review every check runs where those files lie.
import { lstatSync, readlinkSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, parse, relative, sep } from 'node:path';
import type { CheckSet, CommandCheck, Criterion, CriterionReview, Deliverable, Review } from '../core/contracts.ts';
import { normalizeRelativePath } from '../core/workspace.ts';
import { covers } from '../project/checks-file.ts';

// A hidden path and the check that keeps it.
export interface HiddenPath {
  path: string;
  check: string;
}

// Paths are compared without regard to case or Unicode form, as the write guard does.
const fold = (path: string): string => path.normalize('NFC').toLowerCase();

// The hidden paths of a project: those of every check in its accepted check
// set, whether or not an order carries the check. The one place that answers.
export function hiddenPathsOf(set: CheckSet | undefined): HiddenPath[] {
  return (set?.checks ?? []).flatMap((check) => check.hidden.map((path) => ({ path, check: check.name })));
}

// What one path is: a link (what it points at, as written in it), `false` when
// it is something else or not there, null when that cannot be told.
function linkTarget(path: string): string | false | null {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : false;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return code === 'ENOENT' || code === 'ENOTDIR' ? false : null;
  }
}

// How many links one path may lead through, as the system allows.
const MAX_LINKS = 40;

// Where a project path really is, as a project-relative path with "/". The
// path is walked one name at a time from the project's real root, as the
// system walks it: a link is followed from the directory that holds it, and
// ".." leaves the directory the walk really stands in, never the one a link
// was named in. A name that is not there is taken as written, so a link whose
// target nobody has made yet leads to the place that target will be: a write
// through it would land there. (Asking the system for the real path cannot
// answer for what is not there, and a path with ".." handed to it is
// shortened as written before any link is followed.) Null when the path leads
// outside the project or cannot be told (a link that leads back to itself).
function realPlace(root: string, rel: string): string | null {
  let realRoot: string;
  try {
    realRoot = realpathSync(root);
  } catch {
    return null;
  }
  // `at` holds no link and no "..": every name in it was looked at, or is not there.
  let at = realRoot;
  const todo = rel.split('/');
  let links = MAX_LINKS;
  for (let name = todo.shift(); name !== undefined; name = todo.shift()) {
    if (name === '' || name === '.') continue;
    if (name === '..') {
      at = dirname(at);
      continue;
    }
    const next = join(at, name);
    const target = linkTarget(next);
    if (target === null) return null;
    if (target === false) {
      at = next;
      continue;
    }
    if (links-- === 0) return null;
    if (isAbsolute(target)) at = parse(target).root;
    todo.unshift(...target.split(sep));
  }
  const led = relative(realRoot, at);
  return led === '..' || led.startsWith(`..${sep}`) || isAbsolute(led) ? null : led.split(sep).join('/');
}

// The places one project path is at: as written, and where links lead it
// (when the project's root is given). Not folded.
function placesOf(root: string | undefined, path: string): string[] {
  const rel = normalizeRelativePath(path);
  const real = root !== undefined && rel !== null ? realPlace(root, rel) : null;
  return [...new Set([path, ...(rel !== null ? [rel] : []), ...(real !== null ? [real] : [])])];
}

// A hidden path, and the project paths it covers.
export interface HiddenPlace extends HiddenPath {
  places: string[];
}

// The places the hidden paths cover in the project at `root`, as
// project-relative paths with "/": each hidden path as written and, where
// links lead it elsewhere in the project, the place it really lies. A hidden
// path that is a link, or lies below a directory link, covers the place it
// leads to as well as its own name; one that leads outside the project covers
// its name only; one that does not exist yet covers the place it would be
// made at. Every consumer of the hidden paths asks this one function: the
// comparisons here, and the engine for the work copy, the tools that read and
// the wall.
export function hiddenPlaces(root: string, hidden: readonly HiddenPath[]): HiddenPlace[] {
  return hidden.map((h) => ({ ...h, places: placesOf(root, h.path) }));
}

// Which hidden path `path` is at or under, or (with `holding`) holds. Decided
// by where the path really lies, links followed, against the places each
// hidden path covers (hiddenPlaces): a link to a hidden file, or a path
// through a link to a directory that holds one, is the hidden path, and so is
// the place a hidden link leads to. Without `root` (no project on disk) the
// paths are compared as written only. The one place that answers.
function reached(root: string | undefined, path: string, hidden: readonly HiddenPath[], holding: boolean): HiddenPath | null {
  const at = placesOf(root, path).map(fold);
  const kept = root === undefined ? hidden.map((h) => ({ ...h, places: placesOf(undefined, h.path) })) : hiddenPlaces(root, hidden);
  // A hidden link to the project's root ("") covers everything in it.
  const under = (k: string, a: string): boolean => k === '' || covers(k, a);
  const found = kept.find((h) => h.places.map(fold).some((k) => at.some((a) => under(k, a) || (holding && under(a, k)))));
  return found ? { path: found.path, check: found.check } : null;
}

// The hidden path a project path really lies at or under, or null.
export const hiddenAt = (root: string | undefined, path: string, hidden: readonly HiddenPath[]): HiddenPath | null => reached(root, path, hidden, false);

// The sentence for a write that lands on a hidden path, or null: it names the check.
export function hiddenWriteRefusal(path: string, hidden: readonly HiddenPath[], root: string | undefined): string | null {
  const found = hiddenAt(root, path, hidden);
  return found ? `${found.check} keeps ${found.path} hidden` : null;
}

// Why a deliverable may not be listed: it is a hidden path or holds one, or lies under one, whatever links lead there.
export function hiddenDeliverableProblems(deliverables: readonly Deliverable[], hidden: readonly HiddenPath[], root: string | undefined): string[] {
  return deliverables.flatMap((d) => {
    const found = reached(root, d.path, hidden, true);
    return found ? [`the deliverable ${d.path} reaches ${found.path}, which the check ${found.check} keeps hidden, and no work order may deliver there`] : [];
  });
}

export const isHiddenCheck = (check: CommandCheck): boolean => check.hidden.length > 0;

// What the worker and the resolver are told of a hidden check that did not pass.
export function hiddenFailure(name: string, expected: string): string {
  return `${name} (hidden check) failed. Passing shows: ${expected}`;
}

// Why the worker is not told what a check printed that hides nothing itself.
export const KEPT_BACK = 'What it printed is kept back: at the review it runs where the files lie that another check hides.';

// The worker's copy of one criterion's review: for a hidden check that did not
// pass, the evidence says only that sentence and holds no run. Where any
// accepted check hides a path (`hides`), another check keeps what it ended
// with, and gives no output either: a project's whole test suite runs the
// hidden tests as well, and what the worker wrote runs in it.
export function workerCriterion(review: CriterionReview, criterion: Criterion | undefined, hides: boolean): CriterionReview {
  const check = criterion?.check;
  if (!criterion || !check || check.kind !== 'command' || !review.evidence) return review;
  const own = isHiddenCheck(check);
  // An evaluator's own runs find nothing of the hidden files.
  if (!own && (!hides || review.evidence.tool === 'evaluator')) return review;
  // A pass keeps what it observed but not the output of its runs.
  if (review.result !== 'fail' && review.result !== 'unverified') {
    return { ...review, evidence: { ...review.evidence, runs: [] } };
  }
  const observed = own ? hiddenFailure(check.name, criterion.expected) : `${review.evidence.observed} ${KEPT_BACK} Passing shows: ${criterion.expected}`;
  return { ...review, evidence: { ...review.evidence, observed, runs: [] } };
}

// The worker's copy of a review (and the resolver's): the same review, with no
// output that could hold what a check hides. The stored review is not changed.
export function workerReview(review: Review, criteria: readonly Criterion[], hides: boolean): Review {
  return { ...review, criteria: review.criteria.map((c) => workerCriterion(c, criteria.find((x) => x.id === c.criterionId), hides)) };
}

// Why a tool criterion may not read a hidden path: what it reports would tell
// the worker about the file's content. By where the file really lies.
export function hiddenToolProblems(criteria: readonly Criterion[], hidden: readonly HiddenPath[], root: string | undefined): string[] {
  return criteria.flatMap((c) => {
    if (c.check.kind !== 'tool') return [];
    const path = c.check.path;
    const found = reached(root, path, hidden, true);
    return found ? [`criterion ${c.id} reads ${path}, which the check ${found.check} keeps hidden`] : [];
  });
}

// The sentence of a tool criterion whose file lies under a hidden path, which a review does not read. It holds nothing of the file.
export const hiddenUnread = (found: HiddenPath, path: string): string => `${path} lies under ${found.path}, which the check ${found.check} keeps hidden, so it is not read`;
