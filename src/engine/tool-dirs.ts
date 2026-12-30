// Where the owner's tools lie, so that nobody has to list them by hand (`vigivela setup --wall-dir`). Most managers of
// versions keep them in the home directory, which no process behind the wall is shown, beside logins that none may see.
//
// The ground is no list of languages: it is the PATH of the owner's own terminal, and the installation each directory on
// it belongs to. The places below are a help on top, for what a PATH does not say: that a manager's directory is of use
// only whole, where the packages it fetched lie, and which of its files is a login.
import { readdirSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, delimiter, dirname, isAbsolute, join } from 'node:path';
import { findProgram, realPath, within } from './wall.ts';

interface Place {
  // The variable that names it, for the tool and for its owner.
  variable: string;
  // Where it is unless the variable says otherwise, under the home directory.
  dir: string;
  // Files in it that hold a login.
  logins?: readonly string[];
  // The tool writes into it whenever it runs: the files by which a project is known to use it.
  writtenFor?: RegExp;
}

const FOR_GRADLE = /^(?:gradlew|(?:build|settings)\.gradle(?:\.kts)?)$/;
const FOR_DART = /^pubspec\.yaml$/;

const MAC = process.platform === 'darwin';
const cache = (mac: string, linux: string): string => (MAC ? join('Library/Caches', mac) : join('.cache', linux));

const PLACES: readonly Place[] = [
  { variable: 'CARGO_HOME', dir: '.cargo', logins: ['credentials', 'credentials.toml'] },
  { variable: 'RUSTUP_HOME', dir: '.rustup' },
  { variable: 'GOMODCACHE', dir: 'go/pkg/mod' },
  { variable: 'PYENV_ROOT', dir: '.pyenv' },
  { variable: 'RBENV_ROOT', dir: '.rbenv' },
  { variable: 'NVM_DIR', dir: '.nvm' },
  { variable: 'VOLTA_HOME', dir: '.volta' },
  { variable: 'ASDF_DATA_DIR', dir: '.asdf' },
  { variable: 'MISE_DATA_DIR', dir: '.local/share/mise' },
  { variable: 'SDKMAN_DIR', dir: '.sdkman' },
  { variable: 'GRADLE_USER_HOME', dir: '.gradle', logins: ['gradle.properties', 'init.gradle', 'init.gradle.kts', 'init.d'], writtenFor: FOR_GRADLE },
  { variable: 'PUB_CACHE', dir: '.pub-cache', logins: ['credentials.json'], writtenFor: FOR_DART },
  { variable: 'NUGET_PACKAGES', dir: '.nuget/packages' },
  { variable: 'UV_PYTHON_INSTALL_DIR', dir: '.local/share/uv/python' },
  { variable: 'ANDROID_HOME', dir: MAC ? 'Library/Android/sdk' : 'Android/Sdk' },
  { variable: 'DENO_DIR', dir: cache('deno', 'deno') },
  { variable: 'PLAYWRIGHT_BROWSERS_PATH', dir: cache('ms-playwright', 'ms-playwright') },
  { variable: 'PUPPETEER_CACHE_DIR', dir: '.cache/puppeteer' },
  { variable: 'CYPRESS_CACHE_FOLDER', dir: cache('Cypress', 'Cypress') },
];
// What an owner sets by hand to say where one is installed. They hold a path and nothing else.
const VARIABLES = ['JAVA_HOME', 'GOROOT', 'ANDROID_SDK_ROOT', 'FLUTTER_ROOT', 'DOTNET_ROOT'];

// Never proposed, whatever the PATH says: where agents and programs keep their logins. An owner can still name one by hand.
const NEVER = ['.claude', '.codex', '.gemini', '.copilot', '.cursor', '.openclaw', '.config', '.ssh', '.gnupg', '.aws', '.azure', '.docker', '.kube'];
const NEVER_AT = ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'XDG_CONFIG_HOME'];

const isDir = (path: string): boolean => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};
const named = (value: string | undefined): string | null => (value !== undefined && isAbsolute(value) ? value : null);
const placeOf = (place: Place, env: NodeJS.ProcessEnv, home: string): string => named(env[place.variable]) ?? join(home, place.dir);

// The installation a directory of programs belongs to: what lies beside its `bin` says so. Null where nothing does, and for
// `~/.local/bin` and `~/bin`, which hold programs of every kind, and what lies beside them is not part of one.
export function installationOf(dir: string, home: string): string | null {
  const above = dirname(dir);
  if (basename(dir) !== 'bin' || above === '/' || above === home || above === join(home, '.local')) return null;
  return ['lib', 'libexec', 'packages'].some((name) => isDir(join(above, name))) ? above : null;
}

// The directories to propose, each where it really is, without those that lie in another of them.
export function toolDirs(env: NodeJS.ProcessEnv, home: string, wall: { shown: readonly string[]; hidden: readonly string[]; passing?: readonly string[] }): string[] {
  const own = realPath(home);
  const closed = [...wall.hidden, ...NEVER.map((dir) => join(own, dir)), ...NEVER_AT.flatMap((name) => named(env[name]) ?? []), ...(wall.passing ?? [tmpdir(), '/tmp', '/run', '/var/run'])].map(realPath);
  const places = PLACES.map((place) => placeOf(place, env, own)).filter(isDir).map(realPath);
  const installation = (dir: string): string => {
    const whole = places.find((place) => within(dir, place));
    if (whole !== undefined) return whole;
    return installationOf(dir, own) ?? dir;
  };
  const found = [
    ...(env.PATH ?? '').split(delimiter).filter((dir) => isAbsolute(dir) && isDir(dir)).map((dir) => installation(realPath(dir))),
    ...VARIABLES.flatMap((name) => named(env[name]) ?? []).filter(isDir).map(realPath),
    ...places,
  ];
  // Never one that holds the home directory, nor what the service hides, nor one that is gone tomorrow.
  const open = [...new Set(found)].filter((dir) => dir !== '/' && !within(own, dir) && !closed.some((one) => within(dir, one) && !within(own, one)) && !wall.shown.some((shown) => within(dir, realPath(shown))));
  return open.filter((dir) => !open.some((other) => other !== dir && within(dir, other))).sort();
}

// The logins that lie among the tools, where they really are: hidden from every process, whatever its owner lets the wall
// show. Named also where there is none yet: the wall looks at each start, and the owner may sign in tomorrow. `listed`: the
// directories the owner lets it show. One of them may be a tool's place by a variable that this process does not have.
export function toolLogins(env: NodeJS.ProcessEnv, home: string, listed: readonly string[] = []): string[] {
  const own = realPath(home);
  return [...new Set(PLACES.flatMap((place) => [join(own, place.dir), placeOf(place, env, own), ...listed].flatMap((dir) => (place.logins ?? []).map((login) => join(realPath(dir), login)))))].sort();
}

// The variables that lead a project's command to the places it is shown: its home directory is an empty one of its own.
export function toolEnvironment(env: NodeJS.ProcessEnv, home: string, shown: readonly string[]): NodeJS.ProcessEnv {
  const own = realPath(home);
  const seen = (dir: string): boolean => isDir(dir) && shown.some((one) => within(realPath(dir), realPath(one)));
  const all = [...PLACES.map((place) => [place.variable, placeOf(place, env, own)] as const), ...VARIABLES.map((name) => [name, named(env[name])] as const)];
  return Object.fromEntries(all.filter((pair): pair is readonly [string, string] => pair[1] !== null && seen(pair[1])));
}

export interface ToolCopy {
  // The variable that leads the tool to its copy.
  variable: string;
  dir: string;
}

// The tools that write into their own directory whenever they run, and that this project uses: a run gets a copy of each
// where that costs next to nothing (a Mac's file system). Only of what the wall shows.
export function toolCopies(project: string, env: NodeJS.ProcessEnv, home: string, shown: readonly string[]): ToolCopy[] {
  const own = realPath(home);
  const files = namesIn(project, 2);
  const copies: ToolCopy[] = PLACES.filter(({ writtenFor }) => writtenFor !== undefined && files.some((name) => writtenFor.test(name))).map((place) => ({ variable: place.variable, dir: placeOf(place, env, own) }));
  // Flutter's SDK is where its program is.
  const flutter = files.some((name) => FOR_DART.test(name)) ? findProgram('flutter', env.PATH) : null;
  if (flutter !== null) copies.push({ variable: 'FLUTTER_ROOT', dir: dirname(dirname(realPath(flutter))) });
  return copies.filter(({ dir }) => isDir(dir) && shown.some((one) => within(realPath(dir), realPath(one)))).map(({ variable, dir }) => ({ variable, dir: realPath(dir) }));
}

// The names of the files of a directory and of those below it, not of what packages or git keep there.
function namesIn(dir: string, deeper: number): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
      entry.isDirectory() ? (deeper > 0 && !entry.name.startsWith('.') && entry.name !== 'node_modules' ? namesIn(join(dir, entry.name), deeper - 1) : []) : [entry.name],
    );
  } catch {
    return [];
  }
}
