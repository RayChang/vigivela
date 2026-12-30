// The wall: what a process the service starts for an executor or for a check
// can see and reach.
//
// Behind the wall a process has:
//   - the project's path, holding either a work copy it may change (an
//     executor that edits files itself) or the project itself, read-only (a
//     check command, a process of an executor that writes through the service);
//   - the system directories and the owner's listed tool paths, read-only;
//   - a home directory and a /tmp of its own, empty, gone with the wall;
//   - no network, and only its own processes.
// It has no view of the user's home directory, of the service's state and
// runtime directories (database, control token, socket), or of anything else
// on the machine. Ending the wall ends every process in it, including one
// that left its session and process group.
//
// There are two engines. The default is Anthropic's sandbox runtime
// (sandbox-runtime.ts), on Linux and on a Mac: it can let a process reach the
// hosts it names and nothing else. The other is bubblewrap (`bwrap`) by
// itself, on Linux only, which has no network at all; the owner asks for it
// with VIGIVELA_WALL=bwrap. Where the engine in question cannot be used the
// service does not start such a process at all, and never takes the other
// engine instead, unless the owner turned the wall off.
import { spawnSync } from 'node:child_process';
import { accessSync, constants, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, delimiter, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { VigivelaError } from '../core/errors.ts';
import { toolCopies, toolEnvironment, type ToolCopy } from './tool-dirs.ts';

export type ContainmentMode = 'bwrap' | 'srt' | 'off' | 'unavailable';

// What the service reports about its wall (HealthResult.containment).
export interface Containment {
  mode: ContainmentMode;
  // Why it is unavailable, or that the owner turned it off; null when in force.
  detail: string | null;
}

// Where the wall's mode came from: a setting of the machine, the variable VIGIVELA_WALL, or the service's own choice.
// No machine setting names the wall yet, so a record says "variable" or "default" today.
export type WallModeFrom = 'setting' | 'variable' | 'default';

// The wall a call or a command ran behind, as its record keeps it (the audit trail, slice 5): one entry of the record's
// list of walls. The purpose "call" is the wall around the process the service started; a wall around an agent's
// actions is added beside it later with a purpose of its own, without changing this shape.
export interface RecordedWall {
  purpose: 'call';
  mode: ContainmentMode;
  from: WallModeFrom;
}

// Where the wall's mode came from, for an environment the wall was made from.
export function wallModeFrom(env: NodeJS.ProcessEnv): WallModeFrom {
  return env.VIGIVELA_WALL !== undefined && env.VIGIVELA_WALL !== '' ? 'variable' : 'default';
}

// The walls a call or a command runs behind now, as its record keeps them (a JSON list).
export function recordedWalls(containment: Containment, env: NodeJS.ProcessEnv): string {
  const walls: RecordedWall[] = [{ purpose: 'call', mode: containment.mode, from: wallModeFrom(env) }];
  return JSON.stringify(walls);
}

// What is at the project's path behind the wall.
export interface WallView {
  // The project's path, as the process sees it.
  root: string;
  // The directory mounted there: the project itself, or a work copy of it.
  source: string;
  // A work copy may be changed; the project itself is read-only.
  writable: boolean;
  // Directories this process is not shown, beyond the service's own: the
  // secrets directories of the projects (src/project/secrets.ts).
  hidden?: readonly string[];
}

export interface WalledCommand {
  argv: string[];
  // The working directory to start the wall in (it sets its own inside).
  cwd: string;
  env: NodeJS.ProcessEnv;
  // The command's own program, for records: never the wall's.
  label: string;
  // To be called once the process ended, or was never started: what the wall
  // set up for this one process (a way out to its hosts) is taken down.
  release(): void;
}

// What a process needs from outside the wall to do its job at all.
export interface WallNeeds {
  // Hosts it must reach over the network, such as its model's service.
  hosts: readonly string[];
  // Files of the user it must find where they are, read-only: a coding
  // agent's login. Named by path; the service never reads them.
  read?: readonly string[];
  // Directories of the user it must write where they really are: absolute
  // paths of directories that exist. The process may create, rename and
  // remove entries under each, and is shown nothing else beside it. Only the
  // sandbox runtime wall gives this; the bubblewrap wall refuses a process
  // that asks for it. Named by path; the service never reads them.
  write?: readonly string[];
  // Variables of the service's environment it must get besides the few every
  // process gets.
  inherit?: readonly string[];
  // Variables by which the program looks for a temporary directory, where it
  // does not go by TMPDIR. Each names the one the wall gives the process.
  temp?: readonly string[];
  // On a Mac: more system services to close to this one process, on top of
  // those the wall closes to every process. A name that ends in "*" closes
  // every service whose name starts with what comes before it. On Linux it
  // has no effect.
  closeServices?: readonly string[];
  // On a Mac: every write under the real home's `Library/Keychains` is
  // refused, as the last rule of the process's profile, after anything that
  // would allow it. On Linux it has no effect.
  refuseKeychainWrites?: boolean;
  // The process is a command of the project: a check, or one that an agent
  // has the service run. It finds behind the wall what it finds in the
  // owner's own terminal, but for what does harm. Never for an agent's own
  // program, which holds a login and a way out; so never together with hosts.
  command?: boolean;
  // On a Mac, for a command of the project: tools that write into their own
  // directory as they run. Each is given a copy for this one run, without
  // the logins in it. On Linux it has no effect.
  copies?: readonly ToolCopy[];
  // On a Mac, for a command of the project: false where it needs none of the
  // ports the system picks at random. On Linux it has no effect.
  ports?: boolean;
}

export interface Wall {
  readonly containment: Containment;
  // The command to start so that `argv` runs behind the wall with `view` at
  // the project's path. Throws when the wall is unavailable, when the
  // program cannot be found, or (a WallRefusal) when the wall cannot give
  // the process what it needs.
  wrap(argv: readonly string[], view: WallView, env: NodeJS.ProcessEnv, needs?: WallNeeds): Promise<WalledCommand>;
  // Why this wall would not start `program` with these needs, without trying; null when it would.
  refuses(program: string, needs: WallNeeds): string | null;
  // The variables a process gets behind this wall, of those in `env`. A
  // program asked outside the wall what it would do inside is asked with these.
  environment(env: NodeJS.ProcessEnv, needs?: WallNeeds): NodeJS.ProcessEnv;
  // When the service stops: what the wall itself keeps running ends.
  close(): Promise<void>;
}

// The wall in force cannot give a process what it needs, so the process is
// not started. Nothing is weakened to make it fit.
export class WallRefusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WallRefusal';
  }
}

// What a wall without any network says to a process that needs hosts.
export function noNetwork(program: string, hosts: readonly string[]): WallRefusal {
  return new WallRefusal(
    `${program} was not started: it needs the network (${hosts.join(', ')}), and the wall in force gives a process none. Run the service with VIGIVELA_WALL=srt for a wall that lets it reach these hosts and nothing else, or with VIGIVELA_WALL=off to work without confinement; every gate is then a person's.`,
  );
}

// What a wall without a way to write the user's own paths says to a process that must.
export function noWrite(program: string): WallRefusal {
  return new WallRefusal(
    `${program} was not started: it must write files of the user where they are, and the wall in force gives a process no such thing. Run the service with VIGIVELA_WALL=srt, or with VIGIVELA_WALL=off to work without confinement; every gate is then a person's.`,
  );
}

// A path a process writes lies apart from what the wall keeps read-only or its
// own: the work copy, the wall's helpers, the program. Holding one of them, a
// write there would change it; inside one, the wall would show it read-only
// after all. Null where every path is apart; the refusal names no directory,
// since it is kept on the order.
export function writeApart(program: string, written: readonly string[], places: readonly (string | null)[]): WallRefusal | null {
  for (const path of written) {
    for (const place of places) {
      if (place === null) continue;
      if (within(path, place) || within(place, path)) {
        return new WallRefusal(
          `${program} was not started: a path it must write holds, or lies within, the work copy, the program or a file of the wall, which the wall keeps from being written.`,
        );
      }
    }
  }
  return null;
}

export interface WallConfig {
  // VIGIVELA_WALL: unset or "srt" asks for the sandbox runtime, "bwrap" for
  // the bubblewrap wall, "off" turns the wall off.
  mode: string | undefined;
  // VIGIVELA_WALL_READ: more paths to show read-only, separated like PATH.
  read: string | undefined;
  // Directories that are never shown, even inside the project or a listed path.
  hidden: readonly string[];
  path: string | undefined;
  // Where the directories of `path` lead (whereDirsLead), looked up when the service started; now, where it is left out.
  leads?: ReadonlyMap<string, string>;
  // Where the sandbox runtime keeps the one helper program it needs on disk
  // (in the service's state directory). Not used by the bubblewrap wall.
  helperDir?: string;
  // On a Mac: whether a project's command may reach the ports the system picks at random; yes, where it is left out. Their
  // list takes about 5 s at each start; VIGIVELA_WALL_PORTS=usual leaves it out, for projects whose tests need none.
  randomPorts?: boolean;
  // The variables by which the owner says where their tools are (tool-dirs.ts). A project's command is told of those it is shown.
  tools?: NodeJS.ProcessEnv;
  log: (message: string) => void;
}

// What every process may read: the system, as installed.
export const SYSTEM_DIRS = ['/usr', '/bin', '/sbin', '/lib', '/lib32', '/lib64', '/libx32', '/etc'];

// Where a Linux system has more software: a project's command is shown these too. Named, and not "all but": a
// directory of the owner's own at the top (`/data`, `/backup`) is theirs.
export const LINUX_PROGRAM_DIRS = ['/opt', '/snap', '/nix', '/gnu'];

// Where a project's command finds programs without its owner naming anything, for whoever asks what is still missing.
export const SHOWN_TO_COMMANDS = [...SYSTEM_DIRS, ...(process.platform === 'darwin' ? ['/Applications', '/Library', '/System', '/opt'] : LINUX_PROGRAM_DIRS)];

// What a walled process inherits from the service's environment: enough to
// find programs and to speak the user's language. No key or token passes.
const INHERITED = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'LANG', 'LANGUAGE', 'TZ']);

export function walledEnvironment(env: NodeJS.ProcessEnv, needs: Pick<WallNeeds, 'inherit' | 'temp' | 'command'> = {}, temporary = '/tmp'): NodeJS.ProcessEnv {
  const inherit = needs.inherit ?? [];
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && (INHERITED.has(name) || name.startsWith('LC_') || inherit.includes(name))) out[name] = value;
  }
  // The wall has a temporary directory of its own; one named outside does not exist in it.
  for (const name of ['TMPDIR', ...(needs.temp ?? [])]) out[name] = temporary;
  // The files of a run are a linked worktree of the project. In one, Turborepo keeps its cache in the main worktree, which
  // is the owner's own checkout and closed here, and ends when it cannot (turborepo.dev, "Git Worktree Cache Sharing").
  // Nx keeps a shared one in the home directory, and the wall gives a command a home of its own.
  if (needs.command === true) out.TURBO_CACHE_DIR = join(temporary, 'turbo-cache');
  return out;
}

export function within(path: string, dir: string): boolean {
  const [p, d] = [foldPath(path), foldPath(dir)];
  return p === d || p.startsWith(d.endsWith(sep) ? d : `${d}${sep}`);
}

// A path as compared with another: on a Mac, whose file system ignores case
// and Unicode form, "Secrets" is "secrets"; elsewhere the path is as it is.
export function foldPath(path: string): string {
  return process.platform === 'darwin' ? path.normalize('NFC').toLowerCase() : path;
}

export const samePath = (a: string, b: string): boolean => foldPath(a) === foldPath(b);

// Where a path really is, links resolved; the path itself when that cannot be told.
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function isExecutableFile(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

// The file a bare program name stands for, found as the system would find
// it: the first on the PATH, or the first that `accept` takes.
export function findProgram(name: string, path: string | undefined, accept: (file: string) => boolean = () => true): string | null {
  for (const dir of (path ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue;
    const candidate = join(dir, name);
    if (isExecutableFile(candidate) && accept(candidate)) return candidate;
  }
  return null;
}

// The socket files on which programs of a Linux system listen, below the given
// directories. A directory is shown read-only, and that keeps nobody from
// speaking to who listens there: the build service of Nix fetches from the
// network for whoever asks. So a project's command, which may use sockets,
// finds an empty file in the place of each. Looked up at each start; one that
// is made while the command runs is not covered.
export function socketsBelow(dirs: readonly string[]): string[] {
  let table: string;
  try {
    table = readFileSync('/proc/net/unix', 'utf8');
  } catch {
    return [];
  }
  const real = dirs.map(realPath);
  const named = table.split('\n').flatMap((line) => /^\S+: \S+ \S+ \S+ \S+ \S+ +\d+ (\/.*)$/.exec(line)?.[1] ?? []);
  return [...new Set([...named, NIX_SOCKET].map(realPath))].filter((path) => real.some((dir) => within(path, dir)) && lstatSync(path, { throwIfNoEntry: false })?.isSocket() === true);
}
// Bound by another name than the one it is reached by, in some versions.
const NIX_SOCKET = '/nix/var/nix/daemon-socket/socket';

// Everything one process is not shown: the directories of the service, and
// what its view names.
export function keptFrom(options: { hidden: readonly string[] }, view: WallView): readonly string[] {
  return view.hidden === undefined || view.hidden.length === 0 ? options.hidden : [...options.hidden, ...view.hidden];
}

// The program to start behind the wall, as an absolute path there, and the
// one file to show for it, if any. Throws when the program cannot start, so
// that this is told apart from a command that ran and failed.
//
// A bare name is looked up on the service's PATH, which is the owner's; a
// program found outside what is shown is shown as that one file. A path is
// the caller's own choice (an executor's command line), so nothing is shown
// for it: it must already lie in what the wall shows, at the project's path
// or in a system or listed directory. A program that really lies in a
// directory of the service is refused however it is reached.
function programFor(name: string, options: BwrapOptions, view: WallView): { inside: string; bind: string | null } {
  const shown = [...SYSTEM_DIRS, ...options.read, view.root];
  // A work copy is kept in the service's state directory: what is in the
  // copy that is mounted is the candidate, and is not meant here.
  const source = realPath(view.source);
  const ofService = (file: string): boolean => {
    const real = realPath(file);
    return keptFrom(options, view).some((dir) => {
      const hidden = realPath(dir);
      return within(real, hidden) && !(within(source, hidden) && within(real, source));
    });
  };
  if (!name.includes('/')) {
    const found = findProgram(name, options.path);
    if (found === null) throw new Error(`Cannot start ${name}: it is not on the PATH.`);
    if (ofService(found)) throw new Error(`Cannot start ${name}: it lies in a directory of the service.`);
    return { inside: found, bind: shown.some((dir) => within(found, dir)) ? null : found };
  }
  const inside = isAbsolute(name) ? resolve(name) : resolve(view.root, name);
  if (!shown.some((dir) => within(inside, dir))) throw new Error(`Cannot start ${name}: it lies outside what the wall shows.`);
  // What is at the project's path behind the wall is view.source outside it.
  const outside = within(inside, view.root) ? join(view.source, relative(view.root, inside)) : inside;
  if (!isExecutableFile(outside)) throw new Error(`Cannot start ${name}.`);
  if (ofService(outside)) throw new Error(`Cannot start ${name}: it lies in a directory of the service.`);
  return { inside, bind: null };
}

const OFF = 'Turned off by the owner (VIGIVELA_WALL=off): executor processes and check commands run as the user, unconfined.';

function offWall(): Wall {
  return {
    containment: { mode: 'off', detail: OFF },
    wrap: (argv, view, env) => {
      const [program] = argv;
      if (!program) throw new Error('A process needs a command.');
      return Promise.resolve({ argv: [...argv], cwd: view.source, env, label: program, release: () => {} });
    },
    refuses: () => null,
    environment: (env) => env,
    close: async () => {},
  };
}

// How a missing package is installed on this system, named for the owner to
// run: the service runs no such command. The system's own package manager comes
// first, since what it installs lies in a directory the wall shows.
const INSTALLERS: readonly (readonly [string, (pkg: string) => string])[] = [
  ['apt-get', (pkg) => `apt-get install ${pkg}`],
  ['dnf', (pkg) => `dnf install ${pkg}`],
  ['yum', (pkg) => `yum install ${pkg}`],
  ['zypper', (pkg) => `zypper install ${pkg}`],
  ['pacman', (pkg) => `pacman -S ${pkg}`],
  ['apk', (pkg) => `apk add ${pkg}`],
];

export function installRemedy(pkg: string, path: string | undefined): string {
  const admin = process.getuid?.() === 0 ? '' : 'sudo ';
  for (const [program, command] of INSTALLERS) {
    if (findProgram(program, path) !== null) return `Install ${pkg} (on this system: ${admin}${command(pkg)})`;
  }
  if (findProgram('brew', path) !== null) return `Install ${pkg} (on this system: brew install ${pkg})`;
  return `Install ${pkg}`;
}

export function unavailableWall(detail: string, remedy = 'Install bubblewrap'): Wall {
  const message = `No process can be started: this system cannot confine it (${detail}). ${remedy}, or run the service with VIGIVELA_WALL=off to work without confinement.`;
  return {
    containment: { mode: 'unavailable', detail },
    wrap: () => Promise.reject(new WallRefusal(message)),
    refuses: () => message,
    environment: (env, needs) => walledEnvironment(env, needs),
    close: async () => {},
  };
}

// The part of the wall that is the same for every process.
export function systemArgs(home: string): string[] {
  const args = ['--unshare-user', '--unshare-pid', '--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--unshare-net', '--die-with-parent'];
  for (const dir of SYSTEM_DIRS) {
    let stat;
    try {
      stat = lstatSync(dir);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) args.push('--symlink', readlinkSync(dir), dir);
    else if (stat.isDirectory()) args.push('--ro-bind', dir, dir);
  }
  args.push('--proc', '/proc', '--dev', '/dev', '--tmpfs', '/tmp', '--dir', '/run', '--dir', home);
  return args;
}

export interface BwrapOptions {
  bwrap: string;
  home: string;
  read: readonly string[];
  hidden: readonly string[];
  path: string | undefined;
}

// The bubblewrap command line for one process. Exported for the unit test.
export function bwrapCommand(options: BwrapOptions, argv: readonly string[], view: WallView, read: readonly string[] = [], coverSockets = false): { argv: string[]; label: string } {
  const [name, ...rest] = argv;
  if (!name) throw new Error('A process needs a command.');
  // The project is shown at its own path. Where what the process asked for lies there too (the repository an order's
  // worktree was made from), what is shown as the project is where it really is, as behind the sandbox runtime wall.
  const root = view.source !== view.root && read.some((file) => within(file, view.root)) ? realPath(view.source) : view.root;
  const found = programFor(name, options, view);
  const program = { ...found, inside: within(found.inside, view.root) ? join(root, relative(view.root, found.inside)) : found.inside };
  const args = systemArgs(options.home);
  // Each directory shown: the name it has behind the wall, and what is mounted there.
  const shown: [name: string, source: string][] = SYSTEM_DIRS.map((dir) => [dir, dir]);
  for (const dir of options.read) {
    args.push('--ro-bind', dir, dir);
    shown.push([dir, dir]);
  }
  // A program on the PATH that is installed outside what is shown (under the
  // home directory, say) is shown by itself: that one file, nothing beside it.
  if (program.bind !== null) args.push('--ro-bind', program.bind, program.bind);
  // What this one process must find of the user's, where it is.
  for (const file of read) if (existsSync(file)) args.push('--ro-bind', file, file);
  args.push(view.writable ? '--bind' : '--ro-bind', view.source, root);
  shown.push([root, view.source]);
  // What must never be seen stays hidden even where it lies inside the
  // project or a listed path: an empty directory takes its place. Where it
  // lies is judged by real location, so a path through a link hides nothing
  // from this. A work copy never holds such a directory (createWorkCopy
  // leaves it out), so nothing is found under it.
  const covered = new Set<string>();
  if (coverSockets) {
    for (const socket of socketsBelow(shown.map(([, source]) => source))) {
      for (const [name, source] of shown) if (within(socket, realPath(source))) args.push('--ro-bind', '/dev/null', join(name, relative(realPath(source), socket)));
    }
  }
  for (const dir of keptFrom(options, view)) {
    if (!existsSync(dir)) continue;
    const hidden = realPath(dir);
    for (const [name, source] of shown) {
      const real = realPath(source);
      const at = join(name, relative(real, hidden));
      if (!within(hidden, real) || covered.has(at)) continue;
      covered.add(at);
      // A file (a hidden path of a holdout check may be one) is replaced by an empty file: a tmpfs mounts on a directory only.
      args.push(...(isFile(hidden) ? ['--ro-bind', '/dev/null', at] : ['--tmpfs', at]));
    }
  }
  args.push('--chdir', root, '--', program.inside, ...rest);
  return { argv: [options.bwrap, ...args], label: name };
}

function bwrapWall(options: BwrapOptions): Wall {
  return {
    containment: { mode: 'bwrap', detail: null },
    wrap: async (argv, view, env, needs) => {
      // This wall has no network at all, and letting a process share the
      // host's network would let it reach everything.
      // The program is named without its directory: the message is kept on the order.
      if (needs && needs.hosts.length > 0) throw noNetwork(basename(argv[0] ?? '') || 'The process', needs.hosts);
      if (needs?.write && needs.write.length > 0) throw noWrite(basename(argv[0] ?? '') || 'The process');
      const software = needs?.command === true ? LINUX_PROGRAM_DIRS.filter((dir) => existsSync(dir) && !options.read.some((shown) => within(dir, shown))) : [];
      const command = bwrapCommand({ ...options, read: [...software, ...options.read] }, argv, view, needs?.read, needs?.command === true);
      // HOME names the empty home directory the wall makes, whatever the service's own environment says.
      return { argv: command.argv, cwd: view.source, env: { ...walledEnvironment(env, needs), HOME: options.home }, label: command.label, release: () => {} };
    },
    refuses: (program, needs) => (needs.hosts.length > 0 ? noNetwork(program, needs.hosts).message : needs.write && needs.write.length > 0 ? noWrite(program).message : null),
    environment: (env, needs) => ({ ...walledEnvironment(env, needs), HOME: options.home }),
    close: async () => {},
  };
}

// Paths the owner lists to be shown read-only. Each must be absolute and
// exist. One that contains a directory of the service is accepted, since that
// directory is masked inside it; one that lies in such a directory is not shown.
function readPaths(value: string | undefined, hidden: readonly string[], log: (message: string) => void): string[] {
  const out: string[] = [];
  for (const entry of (value ?? '').split(delimiter).filter((e) => e !== '')) {
    if (!isAbsolute(entry)) throw new VigivelaError('usage', `VIGIVELA_WALL_READ must list absolute paths, got "${entry}".`);
    const path = resolve(entry);
    if (!existsSync(path)) {
      log(`wall: ${path} (VIGIVELA_WALL_READ) does not exist and is not shown`);
      continue;
    }
    if (hidden.some((dir) => within(realPath(path), realPath(dir)))) {
      log(`wall: ${path} (VIGIVELA_WALL_READ) lies in a directory of the service and is not shown`);
      continue;
    }
    out.push(path);
  }
  return out;
}

// Where each directory of a PATH really is. A version manager puts a link on it that is made for one terminal, so this is
// looked up while that link is there.
export const whereDirsLead = (path: string | undefined): ReadonlyMap<string, string> =>
  new Map((path ?? '').split(delimiter).filter((dir) => isAbsolute(dir)).map((dir) => [dir, realPath(dir)]));

// A PATH as a process behind the wall gets it: a directory that is a link the wall does not show, to one that it does
// show, is named where it really is. `shown`: the listed directories, each by its name behind the wall and where it is.
export function pathBehind(path: string, leads: ReadonlyMap<string, string>, shown: readonly (readonly [name: string, real: string])[]): string {
  const system = SYSTEM_DIRS.map((dir): readonly [string, string] => [dir, realPath(dir)]);
  return path
    .split(delimiter)
    .map((dir) => {
      const real = leads.get(dir);
      if (real === undefined || [...system, ...shown].some(([name]) => within(dir, name))) return dir;
      const at = [...shown, ...system].find(([, place]) => within(real, place));
      return at === undefined ? dir : join(at[0], relative(at[1], real));
    })
    .join(delimiter);
}

const withPath = (wall: Wall, named: (path: string) => string, tools: { env: () => NodeJS.ProcessEnv; copies: (project: string) => ToolCopy[] }): Wall => {
  const env = (of: NodeJS.ProcessEnv): NodeJS.ProcessEnv => (of.PATH === undefined ? of : { ...of, PATH: named(of.PATH) });
  const wrap: Wall['wrap'] = async (argv, view, given, needs) => {
    if (needs?.command !== true) return wall.wrap(argv, view, env(given), needs);
    const walled = await wall.wrap(argv, view, env(given), { ...needs, copies: tools.copies(view.source) });
    return { ...walled, env: { ...tools.env(), ...walled.env } };
  };
  return { ...wall, wrap, environment: (given, needs) => wall.environment(env(given), needs) };
};

// Decide the wall once, when the service starts: find the engine asked for and try it.
export async function detectWall(config: WallConfig): Promise<Wall> {
  if (config.mode === 'off') return offWall();
  if (config.mode !== undefined && config.mode !== '' && config.mode !== 'bwrap' && config.mode !== 'srt') {
    throw new VigivelaError('usage', `VIGIVELA_WALL must be "bwrap", "srt" or "off", got "${config.mode}".`);
  }
  const read = readPaths(config.read, config.hidden, config.log);
  const leads = config.leads ?? whereDirsLead(config.path);
  // The sandbox runtime shows a listed directory where it really is, bubblewrap under the name it is listed by.
  const shown = read.map((dir): readonly [string, string] => [config.mode === 'bwrap' ? dir : realPath(dir), realPath(dir)]);
  const named = (path: string): string => pathBehind(path, leads, shown);
  const path = config.path === undefined ? undefined : named(config.path);
  const own = config.tools ?? {};
  const tools = { env: () => toolEnvironment(own, homedir(), read), copies: (project: string) => (process.platform === 'darwin' ? toolCopies(project, own, homedir(), read) : []) };
  if (config.mode !== 'bwrap') {
    // Loaded only here: a service with another wall, or none, and every client do without it.
    const { sandboxRuntimeWall } = await import('./sandbox-runtime.ts');
    return withPath(await sandboxRuntimeWall({ home: homedir(), read, hidden: config.hidden, path, helperDir: config.helperDir, randomPorts: config.randomPorts, log: config.log }), named, tools);
  }
  // bubblewrap is a program of Linux: on a Mac the remedy is the wall that system has, not a Linux tool.
  if (process.platform === 'darwin') return unavailableWall('the bubblewrap wall is built for Linux, and this system is darwin', 'Run the service with VIGIVELA_WALL=srt for the wall this system has');
  const bwrap = findProgram('bwrap', config.path);
  if (bwrap === null) return unavailableWall('bwrap is not installed', installRemedy('bubblewrap', config.path));
  const options: BwrapOptions = { bwrap, home: homedir(), read, hidden: config.hidden, path };
  // One trial run: namespaces may be forbidden on this system even though the program exists.
  let trial;
  try {
    const command = bwrapCommand(options, ['true'], { root: '/tmp', source: '/tmp', writable: false });
    trial = spawnSync(command.argv[0] ?? bwrap, command.argv.slice(1), { encoding: 'utf8', timeout: 10_000, env: walledEnvironment(process.env), stdio: ['ignore', 'ignore', 'pipe'] });
  } catch (error) {
    return unavailableWall((error as Error).message);
  }
  if (trial.error || trial.status !== 0) {
    const why = trial.error?.message ?? (trial.stderr ?? '').trim().split('\n').at(-1) ?? `bwrap exited with ${trial.status}`;
    return unavailableWall(why === '' ? `bwrap exited with ${trial.status}` : why);
  }
  return withPath(bwrapWall(options), named, tools);
}

// --- The wall, looked for again ---------------------------------------------------
//
// The service holds its wall in one of these. A call asks it, as it asked the
// wall itself; the one thing it adds is that the wall behind it can be
// replaced while the service runs, under two rules:
//   - It is replaced only while nothing uses the wall. A wrap that has not
//     returned, and a command from a wrap whose `release` has not been called,
//     each hold a lease; `replace` also asks the caller what else is running
//     (a process the service has on record). A lease or a process refuses the
//     replacement, and the wall in force is as it was.
//   - A call that starts meanwhile waits. From the moment `replace` takes
//     the decision to the moment the new wall is in place, `wrap` does not
//     go on: it waits for the replacement to end and then asks the wall that
//     is in force. The decision and the first line of `wrap` are both
//     synchronous, so a `wrap` is either before the decision (and holds a
//     lease, which refuses it) or after it (and waits).
// What answers about the wall (containment, refuses, environment) reads the
// wall in force as one object: before the replacement the old one, after it
// the new one, never a mixture.
export class SwitchableWall<T = undefined> implements Wall {
  private current: Wall;
  // What the wall in force was made from: set together with the wall, by the same assignment, so the two never disagree.
  private made: T;
  private leases = 0;
  private replacing: Promise<void> | null = null;

  constructor(initial: Wall, made: T) {
    this.current = initial;
    this.made = made;
  }

  // What the wall in force was made from.
  get madeFrom(): T {
    return this.made;
  }

  get containment(): Containment {
    return this.current.containment;
  }

  async wrap(argv: readonly string[], view: WallView, env: NodeJS.ProcessEnv, needs?: WallNeeds): Promise<WalledCommand> {
    // The wall of a replacement in progress is not yet there to ask.
    while (this.replacing !== null) await this.replacing;
    const wall = this.current;
    this.leases++;
    let held = true;
    const drop = (): void => {
      if (!held) return;
      held = false;
      this.leases--;
    };
    let walled: WalledCommand;
    try {
      walled = await wall.wrap(argv, view, env, needs);
    } catch (error) {
      drop();
      throw error;
    }
    // Held until the command's own `release`: the process is the wall's user until it has ended.
    return {
      ...walled,
      release: () => {
        drop();
        walled.release();
      },
    };
  }

  refuses(program: string, needs: WallNeeds): string | null {
    return this.current.refuses(program, needs);
  }

  environment(env: NodeJS.ProcessEnv, needs?: WallNeeds): NodeJS.ProcessEnv {
    return this.current.environment(env, needs);
  }

  // Replace the wall in force by the one `next` makes. `running` says what else, beyond what this holds, runs behind
  // the wall now: a sentence, or null when nothing does. It is asked at the moment of the decision. A refusal leaves
  // the wall in force untouched. The old wall is closed before the new one is made (the sandbox runtime has one
  // instance in a process, which making a new wall ends); if `next` throws, the wall in force is one that starts
  // nothing, and the error goes on.
  // `made` is what the new wall is made from, and `failed` what the wall that stands in for it when it cannot be made is.
  async replace(next: () => Promise<Wall>, running: () => string | null, made: T, failed: T): Promise<void> {
    if (this.replacing !== null) {
      throw new VigivelaError('claim_conflict', 'The service is already looking for its wall; try again when it has finished.');
    }
    const busy = this.leases > 0 ? 'a process of a call or a command is being started or runs behind it' : running();
    if (busy !== null) {
      throw new VigivelaError('claim_conflict', `The wall is not looked for again while work runs behind it (${busy}). Try again when the running work ends; the wall in force is unchanged.`);
    }
    let done!: () => void;
    this.replacing = new Promise<void>((resolve) => {
      done = resolve;
    });
    try {
      await this.current.close().catch(() => {});
      try {
        const wall = await next();
        this.current = wall;
        this.made = made;
      } catch (error) {
        this.current = unavailableWall(`the wall could not be set up again: ${(error as Error).message}`, 'Mend that, then ask the service to look for the wall again');
        this.made = failed;
        throw error;
      }
    } finally {
      this.replacing = null;
      done();
    }
  }

  async close(): Promise<void> {
    while (this.replacing !== null) await this.replacing;
    await this.current.close();
  }
}
