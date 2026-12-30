// What tells an end-to-end test from the other commands of a project (find-checks.ts): the name of its script or target,
// the tool it starts, and the settings file that the tool has. In whatever language: most projects say "e2e" somewhere.
import { posix } from 'node:path';

const WORD = 'e2e|end[-_]?to[-_]?end';
const TOOLS = 'playwright|cypress|wdio|nightwatch|testcafe|codecept(?:js)?|cucumber';
// The whole of them, and not one part or what belongs to them (`e2e:smoke`, `e2e:server`).
const AFTER = `(?:[:_-](?:tests?|run|ci|headless|all|pw|${TOOLS}))*`;
const WHOLE = new RegExp(`^(?:(?:run|tests?|check|ci)[:_-])?(?:${WORD})${AFTER}$`, 'i');
const WHOLE_BY_TOOL = new RegExp(`^(?:(?:run|tests?)[:_-])?(?:${TOOLS}|browser|acceptance|integration|functional|system|ui|web)${AFTER}$|^tests?${AFTER}$`, 'i');
const SPOKEN_OF = new RegExp(`(?:^|[:_-])(?:${WORD})(?:[:_-]|$)`, 'i');
const AMONG = new RegExp(`(?:^|/)[\\w.-]*(?:${WORD})[\\w.-]*(?:/|$)`, 'i');
const TOOL = /\b(?:playwright test|cypress run|wdio run|nightwatch|testcafe|codeceptjs run|cucumber-js)\b/;
const PHONE = /\b(?:detox|maestro) test\b/;
const TESTERS = String.raw`(?:pytest|go test|cargo (?:test|nextest)|gradlew?|mvnw?|dotnet test|flutter (?:test|drive)|dart test|mix test|rake|rspec|bundle exec|phpunit|sbt|swift test|ctest|deno (?:test|task)|node --test|vitest|jest|mocha)\b`;
const RUNNER = String.raw`(?:(?:bunx|bun x|npx|pnpm exec|pnpm|yarn|npm exec|uv run|poetry run|hatch run|python3? -m) (?:--?[\w-]+ )*)?`;
// A line of a CI: the tool at its start, or a program that runs tests and is told which.
const TOOL_LINE = new RegExp(`^${RUNNER}${TOOL.source}`);
const TESTS_LINE = new RegExp(`^${RUNNER}(?:\\S*/)?${TESTERS}.*(?:${WORD}|integration_test)`, 'i');
// A script that hands on: to another script of that name, or to a program that runs tests and is told which.
const HANDS_ON = new RegExp(`\\b(?:npm|pnpm|yarn|bun|make|just|turbo|nx|lerna)\\b[^&|;]*(?:^|[\\s:_-])(?:${WORD})\\b|\\b${TESTERS}[^&|;]*(?:${WORD})`, 'i');
// It opens a window, waits for somebody, changes what is expected, only gets something ready, or looks at the tests' text.
const NOT_THE_TEST = /(?:^|[:_-])(watch|ui|coverage|update|debug|open|headed|dev|fix|write|codegen|record|report|install|setup|prepare|deps|server?|start|up|down|clean|teardown|seed|lint|format|types?|typecheck|build)(?=[:_-]|$)|^(pre|post)(?=[a-z])/;
const OPENS = /\bcypress open\b|\s--(ui|headed|debug)\b|\b(playwright|cypress) (codegen|show-report|install|open)\b/;
// Tests of a site that stands somewhere already would pass or fail whatever an order made.
const DEPLOYED = /(?:^|[:_-])(uat|stag(?:e|ing)|prod(?:uction)?|live|remote|deployed|preview|canary|nightly)(?=[:_-]|$)/i;
const ELSEWHERE = /\b\w*(?:URL|HOST|ORIGIN)=["']?https?:\/\/(?!localhost\b|127\.|0\.0\.0\.0\b|\[::1\])/i;

export type E2e = 'whole' | 'part' | { no: 'name' | 'phone' | 'deployed' | 'unclear' };

// Whether what lies in this directory are end-to-end tests, by its name.
export const amongE2e = (dir: string): boolean => AMONG.test(dir);

// What a script or a target is, by its name, by the directory it lies in and, where that is known, by what it says; null
// where it has nothing to do with such tests.
export function e2eByName(name: string, body: string | undefined, dir = ''): E2e | null {
  if (body !== undefined && PHONE.test(body)) return { no: 'phone' };
  const starts = body !== undefined && TOOL.test(body);
  const opens = body !== undefined && OPENS.test(body);
  const named = SPOKEN_OF.test(name);
  if (!starts && !opens && !named) return amongE2e(dir) && /^tests?(?:[:_-]|$)/.test(name) ? kindBy(/^tests?$/.test(name), name, body) : null;
  if (opens || (NOT_THE_TEST.test(name) && !WHOLE_BY_TOOL.test(name))) return { no: 'name' };
  if (WHOLE.test(name) || (starts && !named)) return kindBy(WHOLE.test(name) || WHOLE_BY_TOOL.test(name), name, body);
  return starts || (body !== undefined && HANDS_ON.test(body)) ? kindBy(false, name, body) : { no: 'unclear' };
}

function kindBy(whole: boolean, name: string, body: string | undefined): E2e {
  if (DEPLOYED.test(name) || (body !== undefined && ELSEWHERE.test(body))) return { no: 'deployed' };
  if (NOT_THE_TEST.test(name) && !whole) return { no: 'name' };
  return whole ? 'whole' : 'part';
}

// A script file of the project that is named for such tests, or lies among them.
const FILE = new RegExp(`^(?:(?:bash|sh) )?\\.?[\\w./-]*(?:${WORD})[\\w./-]*\\.sh$`, 'i');

export const e2eLine = (line: string): boolean => !ELSEWHERE.test(line) && (TOOL_LINE.test(line) || TESTS_LINE.test(line) || FILE.test(line));

// Whether an accepted check is an end-to-end test of the project's own.
export const isE2e = (check: { name: string; run: readonly string[]; outside?: boolean }): boolean =>
  check.outside === true || e2eLine(check.run.join(' ')) || typeof e2eByName(check.name, undefined) === 'string';

// The settings files of the tools, each with the command that takes it from a directory it does not lie in: what it runs,
// and how it is told where. `phone`: it needs one. Null where a command of the project has to name the file.
type Usual = { run: readonly [string, ...string[]]; from: (path: string) => string[] } | 'phone' | null;
const byFile = (option: string) => (path: string): string[] => (posix.dirname(path) === '.' ? [] : [option, path]);
const SETTINGS: readonly (readonly [RegExp, Usual])[] = [
  [/^playwright\.config\.[cm]?[jt]s$/, { run: ['playwright', 'test'], from: byFile('--config') }],
  [/^playwright[.-][\w.-]+\.config\.[cm]?[jt]s$/, null],
  [/^cypress\.config\.[cm]?[jt]s$|^cypress\.json$/, { run: ['cypress', 'run'], from: (path) => (posix.dirname(path) === '.' ? [] : ['--project', posix.dirname(path)]) }],
  [/^wdio(?:\.[\w-]+)?\.conf\.[cm]?[jt]s$/, { run: ['wdio', 'run'], from: (path) => [path] }],
  [/^nightwatch\.(?:conf\.[cm]?js|json)$/, { run: ['nightwatch'], from: byFile('--config') }],
  [/^\.testcaferc\.(?:c?js|json)$/, { run: ['testcafe'], from: byFile('--config-file') }],
  [/^codecept\.conf\.[cm]?[jt]s$/, { run: ['codeceptjs', 'run'], from: byFile('--config') }],
  [/^\.detoxrc(?:\.\w+)?$|^detox\.config\.[cm]?js$/, 'phone'],
];
// What is installed, made, or only shows how something is done.
const NOT_ITS_OWN = /(?:^|\/)(?:node_modules|vendor|dist|build|target|\.venv|\.git|\.worktrees|__?fixtures(?:__)?|fixtures|templates?|examples?)\//;
const MAX_PACKAGES = 60;

export interface Parts {
  // The directories below the top of the project that have a package.json.
  packages: string[];
  settings: { path: string; dir: string; usual: Usual }[];
}

export function partsIn(paths: readonly string[]): Parts {
  const own = paths.filter((path) => !NOT_ITS_OWN.test(path)).toSorted();
  const dirOf = (path: string): string => (posix.dirname(path) === '.' ? '' : posix.dirname(path));
  const packages = own.filter((path) => path.endsWith('/package.json')).map(dirOf);
  const settings = own.flatMap((path) => {
    const tool = SETTINGS.find(([file]) => file.test(posix.basename(path)));
    return tool === undefined ? [] : [{ path, dir: dirOf(path), usual: tool[1] }];
  });
  // Where there are more than are read, those come first that have such tests by their name or by a settings file.
  const likely = (dir: string): boolean => amongE2e(dir) || settings.some((s) => s.dir === dir);
  return { packages: packages.toSorted((a, b) => Number(likely(b)) - Number(likely(a))).slice(0, MAX_PACKAGES).toSorted(), settings };
}

const RUNS: Readonly<Record<string, readonly [string, ...string[]]>> = { npm: ['npx'], pnpm: ['pnpm', 'exec'], yarn: ['yarn'], bun: ['bunx'] };
// The usual command of a tool for the settings at `path`, seen from the directory it runs in.
export const usualRun = (manager: string, usual: Exclude<Usual, 'phone' | null>, path: string): string[] => [...(RUNS[manager] ?? ['npx']), ...usual.run, ...usual.from(path)];

const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`;
// Words as a shell takes them.
export const lineOf = (words: readonly string[]): string => words.map((word) => (/^[\w./:@%+=-]+$/.test(word) ? word : quoted(word))).join(' ');
// A command in a directory of the project.
export const runIn = (dir: string, line: string): string[] => ['bash', '-c', `cd ${quoted(dir)} && ${line}`];
