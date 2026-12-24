// The skill with which a coding agent places orders (`vigivela skill`): its text ships inside the program and is written
// into a project, where Claude Code and Codex CLI each look for skills. What lies in these places is the owner's side of
// the counter: no worker of an order is shown it.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { VigivelaError } from '../core/errors.ts';
import { VERSION } from '../core/version.ts';
import { isWithin } from './resolve.ts';
import TEXT from './skill.md' with { type: 'text' };

export const SKILL_NAME = 'vigivela';
export const SKILL_DIR = `.agents/skills/${SKILL_NAME}`;
export const SKILL_LINK = `.claude/skills/${SKILL_NAME}`;
export const SKILL_FILE = `${SKILL_DIR}/SKILL.md`;
// Orders that are written and not placed yet.
export const DRAFTS_DIR = '.vigivela/drafts';

export const OWNER_PLACES = [SKILL_DIR, SKILL_LINK, DRAFTS_DIR] as const;

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex');
const MARK = /\n<!-- vigivela skill (\S+) sha256:([0-9a-f]{64}) -->\n/;

// The text with its mark: which version wrote it, and what it was, so that a change by hand shows.
export const marked = (text: string, version: string): string => `${text}\n<!-- vigivela skill ${version} sha256:${digestOf(text)} -->\n`;

export type SkillState =
  // `was` is the version that wrote the text; null for one this program did not write.
  | { state: 'current' | 'outdated'; was: string }
  | { state: 'changed'; was: string | null; newer: boolean };

// What a file in the place of the skill is, beside the text this program ships.
export function skillState(found: string, shipped: string = TEXT): SkillState {
  const mark = MARK.exec(found);
  const [, was = '', digest = ''] = mark ?? [];
  if (mark === null) return { state: 'changed', was: null, newer: true };
  const newer = digest !== digestOf(shipped);
  if (digestOf(found.replace(MARK, '')) !== digest) return { state: 'changed', was, newer };
  return { state: newer ? 'outdated' : 'current', was };
}

const present = (path: string): boolean => lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const isFile = (path: string): boolean => statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;

const realOf = (path: string): string | null => {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
};

// Refuse a directory that a link leads out of the project: what lies there is not the project's.
function mustLieIn(root: string, rel: string): void {
  let standing = join(root, rel);
  while (!present(standing)) standing = dirname(standing);
  const real = realOf(standing);
  if (real === null || !isWithin(realOf(root) ?? root, real)) {
    throw new VigivelaError('unsafe_directory', `Nothing was written: ${relative(root, standing)} is a link that leads ${real === null ? 'nowhere' : 'out of the project'}.`);
  }
}

export interface Installed {
  did: 'installed' | 'updated' | 'replaced' | 'current' | 'left';
  // The version whose text was there; null where there was none, or one this program did not write.
  was: string | null;
  // The text is the owner's own, and this version has another one than it was made from.
  newer: boolean;
  // Where the text that was changed by hand is kept now.
  kept: string | null;
  // False where something else lies in the place Claude Code looks in.
  forClaude: boolean;
}

// Put the text in, or bring it up to date. One that was changed by hand is replaced only where that was asked for.
export function installSkill(root: string, replace: boolean, shipped: string = TEXT, version: string = VERSION): Installed {
  const file = join(root, SKILL_FILE);
  for (const dir of [SKILL_DIR, dirname(SKILL_LINK)]) mustLieIn(root, dir);
  if (present(file) && !isFile(file)) throw new VigivelaError('invalid_request', `Nothing was written: ${SKILL_FILE} is no file.`);
  mkdirSync(join(root, SKILL_DIR), { recursive: true });
  const write = (): void => {
    const next = `${file}.new`;
    writeFileSync(next, marked(shipped, version));
    renameSync(next, file);
  };
  const forClaude = (): boolean => linkForClaude(root);
  if (!present(file)) {
    write();
    return { did: 'installed', was: null, newer: false, kept: null, forClaude: forClaude() };
  }
  const found = skillState(readFileSync(file, 'utf8'), shipped);
  if (found.state === 'changed' && !replace) return { did: 'left', was: found.was, newer: found.newer, kept: null, forClaude: forClaude() };
  if (found.state === 'current') return { did: 'current', was: found.was, newer: false, kept: null, forClaude: forClaude() };
  const kept = found.state === 'changed' ? putAside(root) : null;
  write();
  return { did: kept === null ? 'updated' : 'replaced', was: found.was, newer: false, kept, forClaude: forClaude() };
}

// Keep a text that somebody changed, beside its place. Its new name.
function putAside(root: string): string {
  let to = `${SKILL_FILE}.old`;
  for (let n = 2; present(join(root, to)); n += 1) to = `${SKILL_FILE}.old-${n}`;
  renameSync(join(root, SKILL_FILE), join(root, to));
  return to;
}

function linkForClaude(root: string): boolean {
  const own = realpathSync.native(join(root, SKILL_DIR));
  const link = join(root, SKILL_LINK);
  // Also where the two directories of skills are one already.
  if (present(link)) return realOf(link) === own;
  const dir = join(root, dirname(SKILL_LINK));
  mkdirSync(dir, { recursive: true });
  symlinkSync(relative(realpathSync.native(dir), own), link);
  return true;
}

export interface Removed {
  did: 'removed' | 'absent' | 'left';
  // Where a text that was changed by hand is kept now.
  kept: string | null;
}

// Take the skill away. A text that was changed is kept beside its place, where no agent looks for a skill; one that this
// program did not write is not its to remove.
export function removeSkill(root: string): Removed {
  const file = join(root, SKILL_FILE);
  if (!present(file)) return { did: 'absent', kept: null };
  if (!isFile(file)) return { did: 'left', kept: null };
  const found = skillState(readFileSync(file, 'utf8'));
  if (found.was === null) return { did: 'left', kept: null };
  const link = join(root, SKILL_LINK);
  if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink() && realOf(link) === realOf(join(root, SKILL_DIR))) rmSync(link);
  const kept = found.state === 'changed' ? putAside(root) : null;
  if (kept === null) rmSync(file);
  for (const dir of [SKILL_DIR, '.agents/skills', '.agents', '.claude/skills', '.claude', DRAFTS_DIR]) dropIfEmpty(join(root, dir));
  return { did: 'removed', kept };
}

function dropIfEmpty(dir: string): void {
  try {
    rmdirSync(dir);
  } catch {
    // Something is in it, it is a link, or it is not there.
  }
}

export interface SavedOrder {
  // The name of its file, without the ending.
  name: string;
  // The order it waits for, in the words of its first line.
  after: string | null;
}

export function savedOrders(root: string): SavedOrder[] {
  const dir = join(root, DRAFTS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.md'))
    .map(({ name }) => ({ name: name.slice(0, -3), after: /^\uFEFF?\s*<!--\s*after:\s*(.+?)\s*-->/.exec(readFileSync(join(dir, name), 'utf8'))?.[1] ?? null }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const COMMENT = '# Vigivela: its skill for coding agents, and orders not placed yet, stay on this machine (vigivela skill).';

// The text of a repository's info/exclude with what is still missing of the lines that keep the places out of git.
// `prefix` is where the project lies in the repository, as git gives it ("" or "app/"). No line is ever taken out: the
// file is that of every checkout of the repository, and the owner may have written one of these lines. Pure.
export function excludeText(text: string, prefix: string): string {
  const there = new Set(text.split(/\r?\n/));
  const missing = OWNER_PLACES.map((place) => `/${prefix.replace(/[\\*?[\]]/g, '\\$&')}${place}`).filter((line) => !there.has(line));
  if (missing.length === 0) return text;
  return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${[COMMENT, ...missing].join('\n')}\n`;
}
