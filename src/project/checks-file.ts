// The project's checks file: the commands the project owner allows the service
// to run as acceptance checks. The file is project content, so it is validated
// here, field by field, and nothing in it is used until the owner accepts its
// digest (`vigivela checks accept`). Reading it never runs anything.
import { posix } from 'node:path';
import type { ChecksFile, RegisteredCheck } from '../core/contracts.ts';
import { normalizeRelativePath } from '../core/workspace.ts';
import { inspectFile } from './discovery.ts';

export const CHECKS_FILE = '.vigivela/checks.json';
export const CHECKS_FILE_VERSION = 1;
export const DEFAULT_TIMEOUT_SECONDS = 300;
export const MAX_TIMEOUT_SECONDS = 3600;
export const ACCEPTED_AT_MOST = 64;
const MAX_ARGUMENTS = 64;
const MAX_ARGUMENT_CHARS = 4096;
export const MAX_EXPECTED_CHARS = 500;
const MAX_PATHS = 64;

// A check name is typed by people and used inside criterion IDs.
export const CHECK_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/;
// The same for the schema an agent answers in, wider in two points that the service checks itself: the length, since a
// provider may refuse a pattern with a long range, and the empty name, which an agent may give where no name is needed.
export const CHECK_NAME_PATTERN = '^([a-z0-9][a-z0-9._-]*)?$';

export class ChecksFileError extends Error {}

function bad(message: string): never {
  throw new ChecksFileError(message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// A typo in a field name must not pass silently: an unknown field is an error.
function onlyKeys(value: Record<string, unknown>, allowed: readonly string[], where: string): void {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length > 0) bad(`${where} has unknown field${unknown.length > 1 ? 's' : ''} ${unknown.map((k) => `"${k}"`).join(', ')}`);
}

// In `appliesTo`: the whole project.
export const WHOLE_PROJECT = '.';

function paths(value: unknown, where: string, whole = false): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PATHS) bad(`${where} must be a list of at most ${MAX_PATHS} project-relative paths`);
  const out: string[] = [];
  for (const [i, item] of value.entries()) {
    // A directory may be written with a final slash.
    const said = typeof item === 'string' && !posix.isAbsolute(item) ? item.replace(/\/+$/, '') : null;
    const path = said === null ? null : whole && said === WHOLE_PROJECT ? WHOLE_PROJECT : normalizeRelativePath(said);
    if (path === null) bad(`${where}[${i}] must be a project-relative path (a file, or a directory with everything under it)`);
    if (!out.includes(path)) out.push(path);
  }
  return out;
}

// The project's directory of vigivela's own files (the checks file, the policy,
// the secrets directory). Of it only the secrets directory is kept from executors
// (`.vigivela/secrets/`); the checks file and the policy are not. A check still may not hide a path in it.
const CONFIG_DIRECTORY = '.vigivela';

// The hidden paths of a check: project paths as `dependsOn` has them, none in the vigivela directory.
function hiddenPaths(value: unknown, where: string): string[] {
  const list = paths(value, where);
  for (const [i, path] of list.entries()) {
    if (covers(CONFIG_DIRECTORY, path.toLowerCase())) bad(`${where}[${i}] must not lie in ${CONFIG_DIRECTORY}: the secrets directory in it is kept from every executor already, and a check may not hide the rest of it`);
  }
  return list;
}

const CHECK_KEYS = ['name', 'expected', 'run', 'timeoutSeconds', 'unstable', 'appliesTo', 'dependsOn', 'hidden', 'writes', 'outside', 'doesNotCover'] as const;

function parseCheck(value: unknown, where: string): RegisteredCheck {
  if (!isRecord(value)) bad(`${where} must be an object`);
  onlyKeys(value, CHECK_KEYS, where);
  const name = value.name;
  if (typeof name !== 'string' || !CHECK_NAME.test(name)) {
    bad(`${where}.name must be 1-64 characters from a-z, 0-9, ".", "_" and "-", starting with a letter or digit`);
  }
  const expected = value.expected;
  if (typeof expected !== 'string' || expected.trim() === '' || expected.length > MAX_EXPECTED_CHARS) {
    bad(`${where}.expected must say what passing shows, in 1-${MAX_EXPECTED_CHARS} characters`);
  }
  const run = value.run;
  if (!Array.isArray(run) || run.length === 0 || run.length > MAX_ARGUMENTS) {
    bad(`${where}.run must be the command as a list of 1-${MAX_ARGUMENTS} arguments (it runs without a shell)`);
  }
  for (const [i, argument] of run.entries()) {
    if (typeof argument !== 'string' || argument.includes('\0') || argument.length > MAX_ARGUMENT_CHARS || (i === 0 && argument.trim() === '')) {
      bad(`${where}.run[${i}] must be a string of at most ${MAX_ARGUMENT_CHARS} characters${i === 0 ? ' that names the program' : ''}`);
    }
  }
  const timeout = value.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
  if (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > MAX_TIMEOUT_SECONDS) {
    bad(`${where}.timeoutSeconds must be a whole number from 1 to ${MAX_TIMEOUT_SECONDS}`);
  }
  const unstable = value.unstable ?? false;
  if (typeof unstable !== 'boolean') bad(`${where}.unstable must be true or false`);
  const writes = value.writes ?? false;
  if (typeof writes !== 'boolean') bad(`${where}.writes must be true or false`);
  const outside = value.outside ?? false;
  if (typeof outside !== 'boolean') bad(`${where}.outside must be true or false`);
  const doesNotCover = value.doesNotCover;
  if (doesNotCover !== undefined && (typeof doesNotCover !== 'string' || doesNotCover.trim() === '' || doesNotCover.length > MAX_EXPECTED_CHARS)) {
    bad(`${where}.doesNotCover must say what passing does not show, in 1-${MAX_EXPECTED_CHARS} characters`);
  }
  return {
    name,
    expected: expected.trim(),
    run: run as string[],
    timeoutSeconds: timeout,
    unstable,
    appliesTo: paths(value.appliesTo, `${where}.appliesTo`, true),
    dependsOn: paths(value.dependsOn, `${where}.dependsOn`),
    hidden: hiddenPaths(value.hidden, `${where}.hidden`),
    ...(writes ? { writes } : {}),
    ...(outside ? { outside } : {}),
    ...(doesNotCover === undefined ? {} : { doesNotCover: doesNotCover.trim() }),
  };
}

// Parse the text of a checks file. Throws ChecksFileError with the first problem.
export function parseChecksFile(content: string): RegisteredCheck[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch (error) {
    bad(`it is not valid JSON (${(error as Error).message})`);
  }
  if (!isRecord(parsed)) bad('it must be a JSON object');
  onlyKeys(parsed, ['schemaVersion', 'checks'], 'the file');
  if (parsed.schemaVersion !== CHECKS_FILE_VERSION) bad(`"schemaVersion" must be ${CHECKS_FILE_VERSION}`);
  if (!Array.isArray(parsed.checks) || parsed.checks.length > ACCEPTED_AT_MOST) bad(`"checks" must be a list of at most ${ACCEPTED_AT_MOST} checks`);
  const checks = parsed.checks.map((check, i) => parseCheck(check, `checks[${i}]`));
  const seen = new Set<string>();
  for (const check of checks) {
    if (seen.has(check.name)) bad(`the check name "${check.name}" is used twice`);
    seen.add(check.name);
  }
  return checks;
}

// The checks file as it is in the project now.
export function readChecksFile(root: string): ChecksFile {
  const inspection = inspectFile(root, CHECKS_FILE);
  if (inspection.status === 'missing') return { status: 'missing' };
  if (inspection.status === 'skipped') return { status: 'invalid', digest: null, reason: `${CHECKS_FILE}: ${inspection.reason}` };
  try {
    return { status: 'ok', digest: inspection.digest, checks: parseChecksFile(inspection.content) };
  } catch (error) {
    if (!(error instanceof ChecksFileError)) throw error;
    return { status: 'invalid', digest: inspection.digest, reason: `${CHECKS_FILE}: ${error.message}` };
  }
}

// True when `path` is `prefix` or lies under it. Both are normalized
// project-relative paths, so "src" covers "src/a.ts" and not "src2/a.ts".
export function covers(prefix: string, path: string): boolean {
  return path === prefix || path.startsWith(`${prefix}/`);
}

// True when one path is the other or lies under it: a deliverable directory
// overlaps a file inside it, and a file overlaps the directory it is in.
export function overlaps(a: string, b: string): boolean {
  return covers(a, b) || covers(b, a);
}
