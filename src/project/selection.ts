// Combine what discovery found with the user's corrections into the set of
// sources to save. Explicit user input that cannot be honored is an error, so a
// typo in --add or --exclude never passes silently.
import { existsSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import type { ProjectSource, SkippedSource, SourceSet } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import type { Discovery } from './discovery.ts';
import { inspectFile, skillName } from './discovery.ts';
import { toProjectRelative } from './resolve.ts';

export interface SelectionInput {
  root: string;
  cwd: string;
  discovered: Discovery;
  saved: SourceSet | null;
  add: string[];
  exclude: string[];
}

export interface Selection {
  toSave: SourceSet;
  skipped: SkippedSource[];
}

function relativeOrThrow(root: string, cwd: string, input: string, flag: string): string {
  const rel = toProjectRelative(root, cwd, input);
  if (rel === undefined || rel === '') {
    throw new VigivelaError('usage', `${flag} ${input}: the path must be inside the project root ${root}.`);
  }
  return rel;
}

// A user-added path is a skill when it is a SKILL.md file or a directory holding
// one; any other regular file is knowledge.
function inspectAdded(root: string, relPath: string): ProjectSource | { error: string } {
  const abs = join(root, relPath);
  const isDir = existsSync(abs) && statSync(abs).isDirectory();
  const filePath = isDir ? `${relPath}/SKILL.md` : relPath;
  const inspection = inspectFile(root, filePath);
  if (inspection.status === 'missing') {
    return { error: isDir ? `${relPath} has no SKILL.md` : `${relPath} does not exist` };
  }
  if (inspection.status === 'skipped') return { error: `${filePath}: ${inspection.reason}` };
  if (posix.basename(filePath) === 'SKILL.md') {
    const dir = posix.dirname(filePath);
    return {
      kind: 'skill',
      name: skillName(inspection.content, dir === '.' ? filePath : posix.basename(dir)),
      path: filePath,
      digest: inspection.digest,
      origin: 'added',
    };
  }
  return { kind: 'knowledge', path: filePath, digest: inspection.digest, origin: 'added' };
}

function matchesExclusion(source: ProjectSource, excluded: string): boolean {
  if (source.path === excluded) return true;
  return source.kind === 'skill' && source.path === `${excluded}/SKILL.md`;
}

export function selectSources(input: SelectionInput): Selection {
  const { root, cwd, discovered } = input;
  const skipped: SkippedSource[] = [...discovered.skipped];
  const candidates = new Map<string, ProjectSource>();
  for (const source of [...discovered.contextSources, ...discovered.skills]) candidates.set(source.path, source);

  // Sources the user added earlier stay unless they are gone or excluded now.
  const previouslyAdded = [...(input.saved?.contextSources ?? []), ...(input.saved?.skills ?? [])].filter(
    (source) => source.origin === 'added',
  );
  for (const source of previouslyAdded) {
    if (candidates.has(source.path)) continue;
    const refreshed = inspectAdded(root, source.path);
    if ('error' in refreshed) {
      skipped.push({ path: source.path, reason: `previously added source is no longer available (${refreshed.error})` });
    } else {
      candidates.set(refreshed.path, refreshed);
    }
  }

  const addedNow = new Set<string>();
  for (const raw of input.add) {
    const rel = relativeOrThrow(root, cwd, raw, '--add');
    const added = inspectAdded(root, rel);
    if ('error' in added) throw new VigivelaError('usage', `--add ${raw}: ${added.error}.`);
    addedNow.add(added.path);
    if (!candidates.has(added.path)) candidates.set(added.path, added);
  }

  const leftOut = new Set<string>();
  for (const raw of input.exclude) {
    const rel = relativeOrThrow(root, cwd, raw, '--exclude');
    const matches = [...candidates.values()].filter((source) => matchesExclusion(source, rel));
    if (matches.length === 0) throw new VigivelaError('usage', `--exclude ${raw}: no source matches ${rel}.`);
    for (const source of matches) {
      candidates.delete(source.path);
      // One that was added by hand is not found again, so there is nothing to remember.
      if (source.origin === 'discovered') leftOut.add(source.path);
    }
  }
  // After the exclusions, so that a script may name the same one each time.
  for (const path of input.saved?.leftOut ?? []) {
    if (addedNow.has(path)) continue;
    candidates.delete(path);
    leftOut.add(path);
  }

  const toSave: SourceSet = { contextSources: [], skills: [], ...(leftOut.size > 0 ? { leftOut: [...leftOut].sort() } : {}) };
  for (const source of candidates.values()) {
    if (source.kind === 'skill') toSave.skills.push(source);
    else toSave.contextSources.push(source);
  }
  return { toSave, skipped };
}
