// Why a command of the project did not pass when it was tried behind the wall (`vigivela checks find`), as far as it can
// be told: a program that is not there, or is another version there than on the owner's own PATH, packages that are not
// the lock file's, or the time. None of these is a fault of the project. Where none is seen, what the command printed
// last is all there is to say, and only then may the fault be one that an order can put right.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, isAbsolute } from 'node:path';
import type { FailedTry, StalePackages } from '../core/contracts.ts';
import { staleWords } from '../core/words.ts';
import { lackingIn } from './lacking.ts';
import { installationOf } from './tool-dirs.ts';
import { findProgram, realPath, SYSTEM_DIRS, within } from './wall.ts';

export interface Machine {
  // The PATH of the service, which is the owner's.
  path: string;
  // The directories the wall shows besides the system's, and whether `vigivela setup` is where they are set.
  shown: readonly string[];
  bySetup: boolean;
  home: string;
  // Never to be shown: the directories of the service.
  hidden: readonly string[];
  versionOf?: (file: string) => Promise<string | null>;
  // On a Mac, where git, make and python3 of the system really are; null where they are not installed.
  appleTools?: string | null;
}

export interface Ended {
  run: readonly string[];
  // `refused`: it could not be started, and why.
  refused: string | null;
  exitCode: number | null;
  timedOut: boolean;
  output: string;
  limitSeconds: number;
  stale: StalePackages | null;
}

const RUNTIMES = ['node', 'python3', 'python', 'ruby', 'java', 'go', 'cargo', 'rustc', 'deno', 'bun', 'pnpm', 'yarn'] as const;
// What starts programs written for Node.
const FOR_NODE = /\b(npm|npx|pnpm|yarn|bun|bunx)\b/;
const NOT_THERE = [
  /(?:^|: )(?:line \d+: |\d+: )?([\w.+-]+): (?:command )?not found\s*$/m,
  /env: [‘'"]?([\w.+-]+)[’'"]?: No such file or directory/,
  /^make: ([\w.+-]+): No such file or directory/m,
  /No module named [‘'"]?([\w-]+)/,
];
// What /usr/bin/git, make and python3 of a Mac say when they do not find Apple's tools, which they only start.
const NO_APPLE_TOOLS = /^xcode-select: (?:error|note): /m;
const TAIL_LINES = 6;
const LINE_CHARS = 200;

const quoted = (text: string): string => (/^[\w./:@%+=-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

// The last lines a command printed, as they can be shown in a terminal.
export const lastLines = (output: string): string[] =>
  Bun.stripANSI(output)
    .split(/[\r\n]+/)
    .map((line) => line.replace(/\p{Cc}/gu, ' ').trimEnd())
    .filter((line) => line.trim() !== '')
    .slice(-TAIL_LINES)
    .map((line) => (line.length > LINE_CHARS ? `${line.slice(0, LINE_CHARS - 1)}…` : line));

// The version a program names, asked outside the wall in an empty place; null where it names none.
const askVersion = (file: string): Promise<string | null> =>
  new Promise((resolve) => {
    execFile(file, ['--version'], { cwd: tmpdir(), timeout: 5_000, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => resolve(error === null ? (/\d+(?:\.\d+)+/.exec(stdout)?.[0] ?? null) : null)).stdin?.end();
  });

const appleTools = (): string | null => ['/var/db/xcode_select_link', '/Library/Developer/CommandLineTools'].filter((dir) => existsSync(dir)).map(realPath)[0] ?? null;

// What the wall has to show for a program of the owner's: the directory it is installed under, where that is its own, or
// the one it lies in. Null where that would show what no process may see.
export function dirToShow(file: string, machine: Pick<Machine, 'home' | 'hidden'>): string | null {
  const bin = dirname(realPath(file));
  const above = installationOf(bin, machine.home);
  const open = (dir: string): boolean => dir !== '/' && !within(machine.home, dir) && !machine.hidden.some((hidden) => within(realPath(hidden), dir));
  return above !== null && open(above) ? above : open(bin) ? bin : null;
}

export async function whyFailed(ended: Ended, machine: Machine): Promise<FailedTry> {
  const tail = lastLines(ended.output);
  if (ended.timedOut) return { why: 'time', say: `It did not end within ${ended.limitSeconds} seconds.`, tail };
  const showing = machine.shown.map(realPath);
  const isShown = (file: string): boolean => [...SYSTEM_DIRS, ...SYSTEM_DIRS.map(realPath), ...machine.shown, ...showing].some((dir) => within(file, dir));
  const toShow = (file: string, dir = dirToShow(file, machine)): string => {
    if (dir === null) return 'Install it where the whole machine has its programs.';
    // It replaces the list, so what is shown already is named again.
    const all = [...new Set([...machine.shown, dir])];
    return machine.bySetup ? `To show it: vigivela setup ${all.map((d) => `--wall-dir ${quoted(d)}`).join(' ')}` : `To show it, start the service with VIGIVELA_WALL_READ=${quoted(all.join(delimiter))}`;
  };

  const absent = missingProgram(ended);
  if (ended.stale !== null && (absent === null || findProgram(absent, machine.path) === null)) {
    return { why: 'packages', say: `${staleWords(ended.stale).replace(/^t/, 'T')}. To install them: ${ended.stale.install}`, tail };
  }
  if (absent !== null) {
    const own = findProgram(absent, machine.path);
    const say = own === null ? `The program "${absent}" is not installed.` : `The program "${absent}" is installed in ${dirname(own)}, which the wall does not show. ${toShow(own)}`;
    return { why: 'program', say, tail };
  }
  const apple = NO_APPLE_TOOLS.test(Bun.stripANSI(ended.output)) ? (machine.appleTools === undefined ? appleTools() : machine.appleTools) : undefined;
  if (apple === null) return { why: 'program', say: "Apple's command line tools (git, make, python3) are not installed. To install them: xcode-select --install", tail };
  if (apple !== undefined && !isShown(apple)) return { why: 'program', say: `Apple's command line tools (git, make, python3) are in ${apple}, which the wall does not show. ${toShow(apple, apple)}`, tail };
  if (ended.refused !== null) return { why: 'program', say: ended.refused, tail };

  const command = ended.run.join(' ');
  const versionOf = machine.versionOf ?? askVersion;
  for (const name of RUNTIMES) {
    // The program of the command itself is the owner's, whatever the wall shows; one that it starts is not.
    if (ended.run[0] === name) continue;
    if (!new RegExp(`\\b${name}\\b`).test(command) && !(name === 'node' && FOR_NODE.test(command))) continue;
    const own = findProgram(name, machine.path);
    const behind = findProgram(name, machine.path, (file) => isShown(file) || isShown(realPath(file)));
    if (own === null || behind === null || realPath(own) === realPath(behind)) continue;
    const [yours, there] = await Promise.all([versionOf(own), versionOf(behind)]);
    if (yours === null || there === null || yours === there) continue;
    return { why: 'version', say: `Behind the wall "${name}" is ${there} (${behind}); yours is ${yours}. That may be why. ${toShow(own)}`, tail };
  }
  return { why: 'project', say: 'It ran and did not pass.', tail };
}

// The same outside the wall, where nothing is hidden: what is missing there is missing on the machine.
export function whyFailedOutside(ended: Ended): FailedTry {
  const tail = lastLines(ended.output);
  if (ended.timedOut) return { why: 'time', say: `It did not end within ${ended.limitSeconds} seconds.`, tail };
  if (ended.stale !== null) return { why: 'packages', say: `${staleWords(ended.stale).replace(/^t/, 'T')}. To install them: ${ended.stale.install}`, tail };
  if (ended.refused !== null) return { why: 'program', say: ended.refused, tail };
  const absent = missingProgram(ended);
  if (absent !== null) return { why: 'program', say: `The program "${absent}" is not installed, or not on the PATH of your login shell.`, tail };
  const lacks = lackingIn(ended.output);
  if (lacks !== null) return { why: 'machine', say: lacks, tail };
  return { why: 'project', say: 'It ran and did not pass.', tail };
}

// The program that was not there, by what the shell, env, make or Python says of it.
function missingProgram({ run, refused, exitCode, output }: Ended): string | null {
  if (refused !== null) return /^Cannot start ([\w.+-]+): it is not on the PATH/.exec(refused)?.[1] ?? null;
  const plain = Bun.stripANSI(output);
  // 127 is how a shell says it; a script runner may pass that on in words only. Python ends with 1 where a module is missing.
  const module = run.some((word) => /python|pytest/.test(word)) || /\bpython/.test(plain);
  if (exitCode !== 127 && !/\b(?:code|status|Error) 127\b/.test(plain) && !(module && /No module named/.test(plain))) return null;
  for (const said of NOT_THERE) {
    const name = said.exec(plain)?.[1];
    if (name !== undefined && !isAbsolute(name)) return name;
  }
  return null;
}
