// Find the context sources a project offers. Discovery only reads files to
// fingerprint them; nothing found here is executed or trusted.
import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { ContextSource, SkillSource, SkippedSource, SourceSet } from '../core/contracts.ts';
import { isWithin } from './resolve.ts';
import { foldPath } from '../engine/wall.ts';
import { secretsDirOf } from './secrets.ts';
import { SKILL_NAME } from './skill.ts';

export const INSTRUCTION_FILES = ['AGENTS.md', 'CLAUDE.md'] as const;
export const SKILL_DIRS = ['.agents/skills', '.claude/skills'] as const;
export const KNOWLEDGE_FILES = ['kb/wiki/index.md', 'kb/index.md'] as const;
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;

export interface Discovery extends SourceSet {
  skipped: SkippedSource[];
}

export type Inspection =
  | { status: 'missing' }
  | { status: 'skipped'; reason: string }
  | { status: 'ok'; realPath: string; digest: string; content: string };

function realOr(path: string): string {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
}

// Look at one project-relative file: it must exist, resolve inside the root, be a
// regular file and stay under the size limit.
export function inspectFile(root: string, relPath: string): Inspection {
  const abs = join(root, relPath);
  try {
    lstatSync(abs);
  } catch {
    return { status: 'missing' };
  }
  let realPath: string;
  try {
    realPath = realpathSync.native(abs);
  } catch {
    return { status: 'skipped', reason: 'broken symbolic link' };
  }
  if (!isWithin(root, realPath)) return { status: 'skipped', reason: 'resolves outside the project root' };
  // A key is never a document an executor is given, by the path asked for or by where it leads.
  // Folded on a Mac, whose file system ignores case; elsewhere `foldPath` leaves a path as it is.
  if (isWithin(foldPath(secretsDirOf(root)), foldPath(abs)) || isWithin(foldPath(realOr(secretsDirOf(root))), foldPath(realPath))) {
    return { status: 'skipped', reason: "lies in the project's secrets directory, which no executor is given" };
  }
  const stat = statSync(realPath);
  if (!stat.isFile()) return { status: 'skipped', reason: 'not a regular file' };
  if (stat.size > MAX_SOURCE_BYTES) return { status: 'skipped', reason: 'larger than 5 MiB' };
  const bytes = readFileSync(realPath);
  return {
    status: 'ok',
    realPath,
    digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    content: bytes.toString('utf8'),
  };
}

const frontMatter = (content: string): string | undefined => /^---\r?\n([\s\S]*?)\r?\n---/.exec(content)?.[1];

const MAX_DESCRIPTION_CHARS = 2_000;

// What a skill says it is for, on one line: the `description:` of its front matter. Null where there is none that can be
// read, or one too long to stand for the text.
export function skillDescription(content: string): string | null {
  const block = frontMatter(content);
  if (block === undefined) return null;
  let said: unknown;
  try {
    said = (Bun.YAML.parse(block) as { description?: unknown } | null)?.description;
  } catch {
    // Often written as plain text that is no YAML, such as one with a colon in it.
    said = /^description:[ \t]*([^\s>|"'].*)$/m.exec(block)?.[1];
  }
  const text = typeof said === 'string' ? said.replace(/\s+/g, ' ').trim() : '';
  return text === '' || text.length > MAX_DESCRIPTION_CHARS ? null : text;
}

// The `name:` field of a SKILL.md front matter block, if present.
export function skillName(content: string, fallback: string): string {
  const block = frontMatter(content);
  const line = block?.split(/\r?\n/).find((l) => /^name:\s*\S/.test(l));
  const name = line
    ?.replace(/^name:\s*/, '')
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2');
  return name && name.length <= 128 ? name : fallback;
}

function listSkillEntries(root: string, skillDir: string): string[] {
  try {
    // Not the one with which an owner's agent places orders: the worker of an order must not place any.
    return readdirSync(join(root, skillDir)).filter((name) => name !== SKILL_NAME).sort();
  } catch {
    return [];
  }
}

export function discoverSources(root: string): Discovery {
  const result: Discovery = { contextSources: [], skills: [], skipped: [] };
  const seen = new Map<string, string>(); // real path -> first project-relative path

  const accept = (relPath: string): Extract<Inspection, { status: 'ok' }> | undefined => {
    const inspection = inspectFile(root, relPath);
    if (inspection.status === 'missing') return undefined;
    if (inspection.status === 'skipped') {
      result.skipped.push({ path: relPath, reason: inspection.reason });
      return undefined;
    }
    const first = seen.get(inspection.realPath);
    if (first !== undefined) {
      result.skipped.push({ path: relPath, reason: `same file as ${first}` });
      return undefined;
    }
    seen.set(inspection.realPath, relPath);
    return inspection;
  };

  const addContext = (kind: ContextSource['kind'], relPath: string): void => {
    const found = accept(relPath);
    if (found) result.contextSources.push({ kind, path: relPath, digest: found.digest, origin: 'discovered' });
  };

  for (const file of INSTRUCTION_FILES) addContext('instructions', file);

  for (const skillDir of SKILL_DIRS) {
    for (const entry of listSkillEntries(root, skillDir)) {
      const relPath = `${skillDir}/${entry}/SKILL.md`;
      const found = accept(relPath);
      if (!found) continue;
      const skill: SkillSource = {
        kind: 'skill',
        name: skillName(found.content, entry),
        path: relPath,
        digest: found.digest,
        origin: 'discovered',
      };
      result.skills.push(skill);
    }
  }

  for (const file of KNOWLEDGE_FILES) addContext('knowledge', file);

  return result;
}
