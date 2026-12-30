// An accepted check may run a script by its name, and what the name stands for is a text in a file that an order may
// write: `"lint": "true"` in package.json makes a check pass that proves nothing. The one script is not enough to look at,
// since it may call another, and a package manager runs `pre…` and `post…` scripts around it by itself. So every script of
// every package.json the order changed is compared with what it was when the order began, and make's and just's files whole.
// What differs becomes a point of the agreement: the evaluator judges whether the checks still prove what they did, and
// without one the order waits for its owner.
import { posix } from 'node:path';
import type { ChangedScript, Criterion, RegisteredCheck } from '../core/contracts.ts';
import { changeWords } from '../core/words.ts';
import { scriptOf } from '../project/run-by-name.ts';
import { STANDING_PREFIX } from './registered.ts';

// No check can have this name: those are in lower case.
export const SCRIPTS_POINT = `${STANDING_PREFIX}SCRIPTS`;

const MAX_LISTED = 20;
const MAX_CHARS = 400;
const NAMED_FILE = /^(GNUmakefile|makefile|Makefile|\.?justfile)$/i;
// What runs a script or a target that is named in one of those files.
const RUNNERS = new Set(['make', 'gmake', 'just', 'turbo', 'nx', 'lerna']);
const SHELL = /^(?:ba|da|z)?sh$/;

// Whether one command runs something by its name, at its start or behind words that only start it (`timeout 60 npm test`).
// A script file may, so it counts; a tool that is named itself (`pytest`, `bun test`, `npx eslint`) does not.
function named(words: readonly string[]): boolean {
  const starts = (first: string, rest: readonly string[]): boolean => {
    if (/^(?:npm|pnpm|yarn|bun)$/.test(first)) return !/^(?:exec|dlx|x)$/.test(rest[0] ?? '') && scriptOf([first, ...rest]) !== null;
    return RUNNERS.has(first) || SHELL.test(first) || (first === 'deno' && rest.includes('task')) || (first === 'node' && rest.includes('--run'));
  };
  return words.some((word, i) => word.endsWith('.sh') || starts(i === 0 ? posix.basename(word) : word, words.slice(i + 1)));
}

export function runsByName({ run }: Pick<RegisteredCheck, 'run'>): boolean {
  const line = SHELL.test(posix.basename(run[0] ?? '')) ? run.findIndex((word) => /^-[a-z]*c$/.test(word)) : -1;
  if (line === -1) return named(run);
  return (run[line + 1] ?? '').split(/[;&|()\n]+/).some((command) => named(command.trim().split(/\s+/).map((word) => word.replace(/^['"]|['"]$/g, ''))));
}

export const holdsScripts = (path: string): boolean => posix.basename(path) === 'package.json' || NAMED_FILE.test(posix.basename(path));

const cut = (text: string): string => (text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS - 1)}…` : text);

function scriptsOf(text: string | null): Record<string, string> | null {
  if (text === null) return {};
  try {
    const { scripts } = JSON.parse(text.replace(/^\uFEFF/, '')) as { scripts?: unknown };
    if (typeof scripts !== 'object' || scripts === null) return {};
    return Object.fromEntries(Object.entries(scripts).map(([name, body]) => [name, typeof body === 'string' ? body : JSON.stringify(body)]));
  } catch {
    return null;
  }
}

// What differs in one file; null for a file that is not there. A script that is new can take nothing from a check, unless
// it is one that runs around a script that was there.
export function changedIn(path: string, before: string | null, after: string | null): ChangedScript[] {
  if (before === null || before === after) return [];
  const whole = [{ path, name: null, before: null, after: null }];
  if (posix.basename(path) !== 'package.json') return whole;
  const [was, is] = [scriptsOf(before), scriptsOf(after)];
  if (was === null || is === null) return whole;
  const around = (name: string): boolean => Object.hasOwn(was, name.replace(/^(pre|post)/, '')) && /^(pre|post)/.test(name);
  return [...new Set([...Object.keys(was), ...Object.keys(is)])]
    .filter((name) => was[name] !== is[name] && (Object.hasOwn(was, name) || around(name)))
    .map((name) => ({ path, name, before: Object.hasOwn(was, name) ? cut(was[name] as string) : null, after: Object.hasOwn(is, name) ? cut(is[name] as string) : null }));
}

// What of a file counts as its scripts, to tell whether they changed again.
export const scriptsNow = (path: string, text: string): string => (posix.basename(path) === 'package.json' ? JSON.stringify(scriptsOf(text) ?? text) : text);

export function scriptsPoint(changed: readonly ChangedScript[], checks: readonly string[]): Criterion {
  const list = [...changed.slice(0, MAX_LISTED).map((c) => `- ${changeWords(c)}`), ...(changed.length > MAX_LISTED ? [`- and ${changed.length - MAX_LISTED} more`] : [])].join('\n');
  return {
    id: SCRIPTS_POINT,
    expected: "The project's own checks still prove what they did before, though this order changed what they run.",
    check: {
      kind: 'human',
      instructions: `This order changed what the project's own checks run (${checks.join(', ')}), so that they pass does not show enough by itself:\n${list}\nIf you do not read code, ask the AI you talk to whether the checks still find the same faults as before. If they do not, return the order and say that they must.`,
      procedure: `These checks of the project run scripts by name: ${checks.join(', ')}. The service compared the scripts with what they were when the order began:\n${list}\nPrint each of these files as it is now, and whatever a changed script calls, and compare. Answer "fail" when a check now looks at less than before, leaves out or skips something, lets a failure pass, or does not run the tool any more, unless the request asks for exactly that; say which script and what is lost. A script that was renamed, split or given a newer tool and is as strict as before passes.`,
    },
  };
}
