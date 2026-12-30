// The wall built on Anthropic's sandbox runtime (@anthropic-ai/sandbox-runtime,
// at a pinned version): the engine the service uses unless its owner names
// another.
//
// It confines a process as the bubblewrap wall does and, unlike it, can let
// a process reach the hosts it names through a filtering proxy that runs in
// the service. A process that names none reaches nothing.
//
// The runtime shows a process everything that is not denied. This wall
// denies everything and shows back what the bubblewrap wall shows: the
// system directories, the owner's listed paths, the program, and the work
// copy or the project. A process finds them where they really are; there is
// no second name for a directory, so a work copy is at its own path and not
// at the project's.
//
// Five things the runtime leaves open are closed here, on the command it
// builds (see `hardened`): a scratch directory on the host that every process
// it confines would share, the host's IPC and host name, a home directory
// that does not exist, a variable of the service that it passes on, and a
// directory of the service that lies inside something shown.
//
// On a Mac the runtime builds a `sandbox-exec` profile instead of a
// bubblewrap command line, and this wall closes what that profile leaves open
// in a section of its own (`macAdditions` and the scripts below it): a Mac
// has no mounts and no namespaces, so what Linux does with them is done there
// with the profile, a scratch directory of each process's own, and a reaper
// inside the sandbox.
import { SandboxManager, type SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime';
import javaAgent from '@anthropic-ai/sandbox-runtime/vendor/java-proxy-agent/srt-proxy-agent.jar' with { type: 'file' };
import applySeccompArm64 from '@anthropic-ai/sandbox-runtime/vendor/seccomp/arm64/apply-seccomp' with { type: 'file' };
import applySeccompX64 from '@anthropic-ai/sandbox-runtime/vendor/seccomp/x64/apply-seccomp' with { type: 'file' };
import { dlopen, FFIType, ptr } from 'bun:ffi';
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { cloned, MAC_CLOSED_DIRS, MAC_MKTEMP, MAC_OTHERS, MAC_PROGRAM_DIRS, MAC_ROOM_SYSTEM, macRoomProfile, macRoomRules, freePorts, type FreePorts, namespaceFilter, WITH_FILTER } from './command-room.ts';
import { findProgram, installRemedy, isExecutableFile, keptFrom, LINUX_PROGRAM_DIRS, realPath, samePath, socketsBelow, SYSTEM_DIRS, unavailableWall, walledEnvironment, WallRefusal, within, writeApart, type Wall, type WallNeeds, type WallView } from './wall.ts';

export interface SandboxRuntimeConfigForWall {
  home: string;
  // The owner's listed paths, already checked.
  read: readonly string[];
  hidden: readonly string[];
  path: string | undefined;
  helperDir: string | undefined;
  randomPorts?: boolean | undefined;
  log: (message: string) => void;
}

interface Options {
  bwrap: string;
  home: string;
  // Directories every process may read, where they really are.
  shown: readonly string[];
  hidden: readonly string[];
  path: string | undefined;
  // The runtime's helper program on disk, and its sockets on the host.
  helper: string;
  sockets: readonly string[];
  // What makes a Java program use the way out it was given.
  javaAgent: string;
  // What a project's command is kept to in place of the runtime's helper (command-room.ts); null where there is none for this processor.
  filter: string | null;
}

// The directory on the host that the runtime makes writable for every
// process it confines. Shared, it would carry files from one order to the
// next and to the host; each process gets an empty one of its own instead.
const SHARED_SCRATCH = '/tmp/claude';

// What the owner can do when this wall cannot be built for a reason of its own.
const OTHER_WALL = 'Run the service with VIGIVELA_WALL=bwrap for the bubblewrap wall, which gives no process a network';
const PACKAGE: Record<'bwrap' | 'socat' | 'rg', string> = { bwrap: 'bubblewrap', socat: 'socat', rg: 'ripgrep' };

// One argument, quoted for a POSIX shell.
export function shellQuote(word: string): string {
  if (word === '') return "''";
  if (/^[A-Za-z0-9_./:@+,-][A-Za-z0-9_./:=@+,-]*$/.test(word)) return word;
  return `'${word.replace(/'/g, `'"'"'`)}'`;
}

// The words of a command line the runtime built. It quotes in two ways only:
// a bare word, or single quotes with `'"'"'` for a quote inside. Anything
// else is a form this wall does not know, and it refuses to guess.
export function shellWords(line: string): string[] {
  const words: string[] = [];
  let word: string | null = null;
  let i = 0;
  const unknown = (): never => {
    throw new WallRefusal('No process was started: the sandbox runtime built its command in a form this wall does not know.');
  };
  while (i < line.length) {
    const c = line[i] ?? '';
    if (c === ' ') {
      if (word !== null) words.push(word);
      word = null;
      i++;
    } else if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) unknown();
      word = (word ?? '') + line.slice(i + 1, end);
      i = end + 1;
    } else if (c === '"') {
      if (line.slice(i, i + 3) !== `"'"`) unknown();
      word = (word ?? '') + "'";
      i += 3;
    } else if (/[A-Za-z0-9_./:=@+,-]/.test(c)) {
      word = (word ?? '') + c;
      i++;
    } else {
      unknown();
    }
  }
  if (word !== null) words.push(word);
  return words;
}

// The runtime's command with what this wall adds, placed after everything
// the runtime mounts and before the command it runs.
//
// The runtime also puts what it confines into a session of its own, which is
// taken out here. A process is stopped by its group (src/executor/process.ts),
// and in another session it is in another group: stopped before bubblewrap had
// tied its life to its parent's, it ran on while the service took it for gone.
// The flag keeps a process from typing into the caller's terminal, and there is
// none: the service starts every process as the leader of a session without one
// (the bubblewrap wall does without the flag for the same reasons).
export function hardened(words: readonly string[], bwrap: string, extra: readonly string[]): string[] {
  const end = words.indexOf('--');
  if (words[0] !== bwrap || end < 0) {
    throw new WallRefusal('No process was started: the sandbox runtime built its command in a form this wall does not know.');
  }
  // The pinned runtime writes it first. A test of a wall built for real fails if a later one writes it elsewhere.
  const flags = words.slice(words[1] === '--new-session' ? 2 : 1, end);
  return [bwrap, ...flags, ...extra, ...words.slice(end)];
}

// SRT installs its local proxy even for an empty allowedDomains list. An
// offline process needs neither the proxy's credentials nor its client setup.
function proxyVariable(name: string): boolean {
  return /proxy/i.test(name) || name === 'JAVA_TOOL_OPTIONS' || name === 'GIT_SSH_COMMAND' || name === 'GIT_CONFIG_PARAMETERS';
}

function withoutProxyEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !proxyVariable(name)));
}

// Keep the pinned runtime's filesystem and namespace arguments, but omit its
// proxy bridge. Run the same bundled seccomp helper directly, with nested user
// namespaces forbidden, instead of the runtime's shell script that launches
// socat before that helper. Read option/value boundaries strictly so a path or
// environment value can never be interpreted as another bubblewrap option.
const OFFLINE_FLAG_ARITY: Readonly<Record<string, number>> = {
  '--die-with-parent': 0, '--unshare-net': 0, '--unshare-pid': 0, '--unshare-user': 0,
  '--disable-userns': 0, '--unshare-ipc': 0, '--unshare-uts': 0, '--unshare-cgroup-try': 0,
  '--bind': 2, '--ro-bind': 2, '--dev-bind': 2, '--symlink': 2, '--setenv': 2,
  '--unsetenv': 1, '--tmpfs': 1, '--dev': 1, '--proc': 1, '--dir': 1, '--cap-drop': 1, '--cap-add': 1,
};

//
// `filter`: for a project's command, the file with the filter that takes the
// helper's place (command-room.ts): it may use socket files, of which those of
// other programs are covered (socketsBelow), and no new user namespace either.
export function linuxOffline(words: readonly string[], helper: string, sockets: readonly string[], command: string, filter: string | null = null): string[] {
  const end = words.indexOf('--');
  const refuse = (): never => { throw new WallRefusal('No process was started: the sandbox runtime built its offline command in a form this wall does not know.'); };
  if (end < 1 || words.length !== end + 4 || words[end + 1] !== '/bin/sh' || words[end + 2] !== '-c') refuse();
  const result = [words[0]!];
  const flags = new Set<string>();
  for (let i = 1; i < end;) {
    const flag = words[i]!;
    const count = OFFLINE_FLAG_ARITY[flag];
    if (typeof count !== 'number' || i + count >= end) return refuse();
    const args = words.slice(i + 1, i + 1 + count);
    flags.add(flag);
    i += 1 + count;
    if (flag === '--setenv' && proxyVariable(args[0]!)) continue;
    if ((flag === '--bind' || flag === '--ro-bind' || flag === '--dev-bind') && args.some(path => sockets.includes(path))) continue;
    result.push(flag, ...args);
  }
  if (!flags.has('--unshare-net')) refuse();
  // A broad owner-listed read path might otherwise show a host socket.
  for (const socket of sockets) result.push('--ro-bind', '/dev/null', socket);
  if (filter !== null) return ['/bin/sh', '-c', WITH_FILTER, 'vigivela-wall', filter, ...result, '--seccomp', '9', '--', '/bin/sh', '-c', command];
  result.push('--setenv', 'SRT_ALLOW_NESTED_USERNS', '0', '--', helper, '/bin/sh', '-c', command);
  return result;
}

// The program to start, as a path that exists behind the wall, and the one
// file to show for it, if any. The same rules as the bubblewrap wall has
// (wall.ts, programFor), with one difference: a process finds everything
// where it really is. `needed` is what this one process asked to be shown.
function programAt(name: string, options: Pick<Options, 'shown' | 'hidden' | 'path'>, view: WallView, needed: readonly string[]): { exec: string; show: string | null } {
  const source = realPath(view.source);
  const shown = [...options.shown, source, ...needed];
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
    const real = realPath(found);
    const realShown = shown.some((dir) => within(real, dir));
    // Under the name it was found by, where that name and what it leads to
    // are both shown: a program may act by the name it is started with.
    if (realShown && shown.some((dir) => within(found, dir))) return { exec: found, show: null };
    return { exec: real, show: realShown ? null : real };
  }
  const asked = isAbsolute(name) ? resolve(name) : resolve(view.root, name);
  // What is at the project's path for the caller is at view.source behind this wall.
  const at = within(asked, view.root) ? join(view.source, relative(view.root, asked)) : asked;
  const real = realPath(at);
  if (!shown.some((dir) => within(real, dir))) throw new Error(`Cannot start ${name}: it lies outside what the wall shows.`);
  if (!isExecutableFile(at)) throw new Error(`Cannot start ${name}.`);
  if (ofService(at)) throw new Error(`Cannot start ${name}: it lies in a directory of the service.`);
  // By the path it was named with where that path exists behind the wall, and where it really is otherwise.
  return { exec: shown.some((dir) => within(at, dir)) ? at : real, show: null };
}

const literal = (path: string): { path: string; literal: true } => ({ path, literal: true });

// What the runtime is told of the file system for one process: everything is
// denied, `read` is shown back, and `write` may be written (each where it is).
export function srtFilesystem(read: readonly string[], write: readonly string[]): NonNullable<SandboxRuntimeConfig['filesystem']> {
  return { denyRead: ['/'], allowRead: read.map(literal), allowWrite: write.map(literal), denyWrite: [] };
}

// What one process asked to be shown of the user's, where it really is: files
// to read, and directories to write.
export interface Needed {
  read?: readonly string[];
  write?: readonly string[];
}

// What this wall adds to the runtime's command for one process.
export function additions(options: Pick<Options, 'home' | 'hidden' | 'helper' | 'javaAgent'>, shown: readonly string[], view: WallView, needed: Needed = {}): string[] {
  const agent = `-javaagent:${options.javaAgent}`;
  const extra = ['--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--tmpfs', SHARED_SCRATCH, '--setenv', 'TMPDIR', '/tmp', '--dir', options.home];
  // The runtime adds the service's own JAVA_TOOL_OPTIONS to this one; no variable of the service passes.
  extra.push('--setenv', 'JAVA_TOOL_OPTIONS', /\s/.test(agent) ? `"${agent}"` : agent);
  // A directory of the service that lies inside something shown is covered
  // by an empty one. What must be seen inside it is put back afterwards.
  const source = realPath(view.source);
  // What this one process asked for stays shown where it lies inside such a
  // directory, and the rest of the directory stays covered. A directory that
  // is itself what it asked for is not covered.
  const asked = [...(needed.write ?? []).map((path) => ({ path, writable: true })), ...(needed.read ?? []).map((path) => ({ path, writable: false }))];
  // A directory it writes is mounted writable by the runtime, and a directory
  // shown around it is mounted after it, read-only, over it: so it is mounted
  // again here, before any cover, since a cover inside it must stay.
  for (const path of [...new Set(needed.write ?? [])].sort((a, b) => a.length - b.length)) extra.push('--bind', path, path);
  const masks: string[] = [];
  for (const dir of keptFrom(options, view)) {
    if (!existsSync(dir)) continue;
    const hidden = realPath(dir);
    if (asked.some((one) => samePath(one.path, hidden))) continue;
    if (shown.some((s) => within(hidden, s)) && !masks.includes(hidden)) masks.push(hidden);
  }
  const cover = (mask: string): string[] => (statSync(mask).isFile() ? ['--ro-bind', '/dev/null', mask] : ['--tmpfs', mask]);
  for (const mask of masks) extra.push(...cover(mask));
  for (const file of [options.helper, options.javaAgent]) if (masks.some((mask) => within(file, mask))) extra.push('--ro-bind', file, file);
  if (masks.some((mask) => within(source, mask))) extra.push(view.writable ? '--bind' : '--ro-bind', source, source);
  // Last, the paths asked for that a cover took, and the covers that lie inside them. A mount at a path hides
  // everything mounted before it at or below it, so each mount here comes after every mount of a directory that holds
  // its path: the whole is ordered by path, a directory before what lies in it. Where a path asked for holds a hidden
  // directory, that directory is covered again after it, so it is hidden at any depth, whatever the order of the list.
  const back = new Map<string, boolean>();
  for (const one of asked) if (masks.some((mask) => within(one.path, mask))) back.set(one.path, (back.get(one.path) ?? false) || one.writable);
  if (back.size > 0) {
    const inBack = (path: string): boolean => [...back.keys()].some((dir) => within(path, dir) && !samePath(path, dir));
    const again = masks.filter(inBack);
    const last: [path: string, mount: string[]][] = [
      ...[...back].map(([path, writable]): [string, string[]] => [path, [writable ? '--bind' : '--ro-bind', path, path]]),
      ...again.map((mask): [string, string[]] => [mask, cover(mask)]),
    ];
    for (const [, mount] of last.sort((x, y) => x[0].length - y[0].length)) extra.push(...mount);
    // What the runtime or the view keeps in a place a mount above took is put there again.
    const retaken = (file: string): boolean => [...back.keys(), ...again].some((dir) => within(file, dir));
    for (const file of [options.helper, options.javaAgent]) if (retaken(file)) extra.push('--ro-bind', file, file);
    if (retaken(source)) extra.push(view.writable ? '--bind' : '--ro-bind', source, source);
  }
  return extra;
}

// A project's command has the open room (command-room.ts), and so never a way out.
function isCommand(needs: WallNeeds | undefined): boolean {
  if (needs?.command !== true) return false;
  if (needs.hosts.length > 0) throw new WallRefusal('No process was started: a command of the project is given no network.');
  return true;
}

function wallOf(all: Options): Wall {
  const environment = (env: NodeJS.ProcessEnv, needs?: WallNeeds): NodeJS.ProcessEnv => ({ ...walledEnvironment(env, needs), HOME: all.home });
  const forCommand: Options = { ...all, shown: [...all.shown, ...LINUX_PROGRAM_DIRS.filter((dir) => existsSync(dir) && !all.shown.some((s) => within(dir, s)))] };
  return {
    containment: { mode: 'srt', detail: null },
    wrap: async (argv, view, env, needs) => {
      const [name, ...rest] = argv;
      if (!name) throw new Error('A process needs a command.');
      const room = isCommand(needs);
      const options = room ? forCommand : all;
      const needed = (needs?.read ?? []).filter((file) => existsSync(file)).map(realPath);
      const written = (needs?.write ?? []).filter((dir) => existsSync(dir)).map(realPath);
      const program = programAt(name, options, view, [...needed, ...written]);
      const source = realPath(view.source);
      const apart = writeApart(basename(name) || 'The process', written, [source, options.helper, options.javaAgent, program.show]);
      if (apart) throw apart;
      const hosts = needs?.hosts ?? [];
      const online = hosts.length > 0;
      const read = [...options.shown, source, options.helper, options.javaAgent, ...(online ? options.sockets : []), ...(program.show === null ? [] : [program.show]), ...needed, ...written];
      // Every wrap has an id nobody inside can guess: the proxy tells by it
      // which process a connection belongs to, and so which hosts it may reach.
      const commandId = randomBytes(16).toString('base64url');
      const command = `exec ${[program.exec, ...rest].map(shellQuote).join(' ')}`;
      const custom: Partial<SandboxRuntimeConfig> = {
        filesystem: srtFilesystem(read, [...(view.writable ? [source] : []), ...written]),
      };
      const built = await SandboxManager.wrapWithSandboxArgv(command, '/bin/sh', custom, undefined, source, { commandId });
      const extra = additions(options, read, view, { read: needed, write: written });
      if (room) {
        const hidden = keptFrom(options, view).map(realPath);
        for (const socket of socketsBelow(read)) if (within(socket, source) || !hidden.some((dir) => within(socket, dir))) extra.push('--ro-bind', '/dev/null', socket);
      }
      const walled = hardened(shellWords(built.argv[2] ?? ''), options.bwrap, extra);
      if (online) SandboxManager.registerCommandNetworkLists(commandId, { allowedDomains: [...hosts] });
      const childEnv = environment(env, needs);
      return { argv: online ? walled : linuxOffline(walled, options.helper, options.sockets, command, room ? options.filter : null), cwd: source, env: online ? childEnv : withoutProxyEnvironment(childEnv), label: name, release: () => SandboxManager.unregisterCommandNetworkLists(commandId) };
    },
    refuses: () => null,
    environment,
    close: async () => {
      await SandboxManager.reset();
      forgetBridges(dirname(all.helper));
    },
  };
}

// A file the runtime uses inside the wall, on disk: in the compiled program
// it is embedded, and a process behind a wall cannot read it from there.
// Given to the runtime by its path, it is also not looked for anywhere else
// (the runtime would ask `npm` where its package is installed).
function materialize(embedded: string | Uint8Array, dir: string, name: string, mode: number): string {
  const bytes = typeof embedded === 'string' ? readFileSync(embedded) : Buffer.from(embedded);
  const target = join(dir, name);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    if (readFileSync(target).equals(bytes)) {
      chmodSync(target, mode);
      return target;
    }
  } catch {
    // Not there yet.
  }
  const partial = `${target}.${process.pid}.tmp`;
  writeFileSync(partial, bytes, { mode });
  renameSync(partial, target);
  return target;
}

// The runtime's bridges are processes of their own, with a socket each. A
// service that is killed leaves them behind: the next one ends them by the
// sockets the last one wrote down.
const BRIDGES = 'bridges.json';
const BRIDGE_SOCKET = /^\/.*\/claude-(http|socks)-[0-9a-f]{16}\.sock$/;

function rememberBridges(dir: string, sockets: readonly string[]): void {
  writeFileSync(join(dir, BRIDGES), `${JSON.stringify({ sockets })}\n`, { mode: 0o600 });
}

function forgetBridges(dir: string): void {
  rmSync(join(dir, BRIDGES), { force: true });
}

export function endLeftoverBridges(dir: string, log: (message: string) => void): void {
  let sockets: string[] = [];
  try {
    const record: unknown = JSON.parse(readFileSync(join(dir, BRIDGES), 'utf8'));
    const list = typeof record === 'object' && record !== null ? (record as { sockets?: unknown }).sockets : null;
    if (Array.isArray(list)) sockets = list.filter((s): s is string => typeof s === 'string' && BRIDGE_SOCKET.test(s));
  } catch {
    return;
  }
  for (const socket of sockets) {
    for (const name of readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue;
      try {
        const args = readFileSync(`/proc/${name}/cmdline`, 'utf8').split('\0');
        if (!args.some((arg) => arg.startsWith(`UNIX-LISTEN:${socket},`))) continue;
        process.kill(Number(name), 'SIGTERM');
        log(`wall: ended a bridge process (${name}) that an earlier run of the service left behind`);
      } catch {
        // Gone meanwhile, or not ours to read.
      }
    }
    rmSync(socket, { force: true });
  }
  forgetBridges(dir);
}

// Find what the sandbox runtime needs, start it, and try it once.
export async function sandboxRuntimeWall(config: SandboxRuntimeConfigForWall): Promise<Wall> {
  // What is kept on an order names no directory and repeats no output: the
  // service's log has the particulars.
  const failed = (what: string, why: string): Wall => {
    config.log(`wall: ${what}: ${why}`);
    return unavailableWall(`${what}; the service log says why`, OTHER_WALL);
  };
  if (process.platform === 'darwin') return macWall(config);
  if (process.platform !== 'linux') return unavailableWall(`the sandbox runtime wall is built for Linux and macOS, and this system is ${process.platform}`, 'Run the service on Linux or macOS');
  if (process.arch !== 'x64' && process.arch !== 'arm64') return unavailableWall(`the sandbox runtime has no helper for ${process.arch}`, OTHER_WALL);
  if (config.helperDir === undefined) return unavailableWall('the service gave the wall no directory for its helper', OTHER_WALL);
  const tools: Record<'bwrap' | 'socat' | 'rg', string> = { bwrap: '', socat: '', rg: '' };
  // Each directory once, where it really is, and none inside another.
  const all = [...SYSTEM_DIRS.filter((dir) => existsSync(dir)), ...config.read].map(realPath);
  const shown = [...new Set(all)].filter((dir) => !all.some((other) => other !== dir && within(dir, other)));
  // The bridge runs inside the wall too, so it must be among what is shown.
  // A machine can have two of it, the system's and a package manager's own:
  // the first on the PATH that is shown is taken.
  const isShown = (file: string): boolean => shown.some((dir) => within(realPath(file), dir));
  for (const name of ['bwrap', 'socat', 'rg'] as const) {
    const found = (name === 'socat' ? findProgram(name, config.path, isShown) : null) ?? findProgram(name, config.path);
    if (found === null) return unavailableWall(`${name} is not installed`, installRemedy(PACKAGE[name], config.path));
    tools[name] = found;
  }
  const socat = realPath(tools.socat);
  if (!isShown(socat)) {
    config.log(`wall: socat is installed in ${dirname(socat)}, which the wall does not show`);
    return unavailableWall('socat is installed outside what the wall shows', `Install the system's socat, or add the directory it is installed under to the machine's wall directories ("vigivela setup" offers it) or to VIGIVELA_WALL_READ; the service log names the directory`);
  }
  let helper: string;
  let agent: string;
  let filter: string | null;
  try {
    const refused = namespaceFilter(process.arch);
    filter = refused === null ? null : materialize(refused, config.helperDir, `namespace-filter-${process.arch}`, 0o644);
    helper = materialize(process.arch === 'x64' ? applySeccompX64 : applySeccompArm64, config.helperDir, `apply-seccomp-${process.arch}`, 0o755);
    agent = materialize(javaAgent, config.helperDir, 'srt-proxy-agent.jar', 0o644);
    endLeftoverBridges(config.helperDir, config.log);
    // A wall of this process that was not closed (a test, a restart in place) is closed first.
    await SandboxManager.reset();
    await SandboxManager.initialize({
      network: { allowedDomains: [], deniedDomains: [] },
      filesystem: { denyRead: [], allowWrite: [], denyWrite: [] },
      bwrapPath: tools.bwrap,
      socatPath: socat,
      seccomp: { applyPath: helper },
      ripgrep: { command: tools.rg },
      javaAgentJarPath: agent,
    });
  } catch (error) {
    return failed('the sandbox runtime could not be started', (error as Error).message);
  }
  const missing = SandboxManager.checkDependencies({ command: tools.rg }).errors;
  // One socket for each way out; in this version of the runtime both are served on the same one.
  const sockets = [...new Set([SandboxManager.getLinuxHttpSocketPath(), SandboxManager.getLinuxSocksSocketPath()].filter((s): s is string => typeof s === 'string'))];
  if (missing.length > 0 || sockets.length === 0) {
    await SandboxManager.reset();
    return failed('the sandbox runtime could not be started', missing.length > 0 ? missing.join('; ') : 'it started no bridge');
  }
  rememberBridges(config.helperDir, sockets);
  const wall = wallOf({ bwrap: tools.bwrap, home: config.home, shown, hidden: config.hidden, path: config.path, helper, sockets, javaAgent: agent, filter });
  // One trial run, of the bridge program itself: namespaces may be forbidden
  // on this system, and the bridge must be able to start behind the wall.
  try {
    const trial = await wall.wrap([socat, '-V'], { root: dirname(socat), source: dirname(socat), writable: false }, process.env);
    const ran = spawnSync(trial.argv[0] ?? tools.bwrap, trial.argv.slice(1), { cwd: trial.cwd, env: trial.env, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'ignore', 'pipe'] });
    trial.release();
    if (ran.error || ran.status !== 0) {
      const why = ran.error?.message ?? (ran.stderr ?? '').trim().split('\n').at(-1) ?? '';
      await wall.close();
      return failed('a trial run behind the sandbox runtime wall failed', why === '' ? `it exited with ${ran.status}` : why);
    }
  } catch (error) {
    await wall.close();
    return failed('a trial run behind the sandbox runtime wall failed', (error as Error).message);
  }
  return wall;
}

// --- The Mac ----------------------------------------------------------------------
//
// The runtime's profile for `sandbox-exec` starts from `(deny default)` and
// allows back what it chose for a coding agent. Measured on a Mac
// (tasks/2026-12-14-mac-wall-engine/todo.md, "What the trials found"), it
// leaves open what the Linux wall closes, and this wall closes it, on the
// profile (`macAdditions`) and around it:
//   - the keychain, through the system services that hold it;
//   - what names the machine: its network interfaces and routes, its serial
//     number and hardware identity, and the list of every process on it. Its
//     host name stays open, by the user's decision of 2026-12-24: Node ends at
//     once where `uname` is refused it, and npm with it;
//   - the host's shared memory and semaphores, its notifications, its list of
//     installed applications, its power management and its sounds;
//   - the scratch directory every process the runtime confines would share,
//     and the shared temporary directories (they are not shown at all);
//   - a directory of the service inside something shown;
//   - a variable of the service the runtime passes on.
// A Mac has no private mounts: a process's home directory and temporary
// directory are a directory of its own on the host, in the service's state
// directory, which only that process is shown and which is removed when it
// ends. A Mac has no process namespace either: a reaper inside the sandbox
// ends every process of the sandbox when the program ends, when the service
// stops it, and when the service is gone (the lifeline, below).

// What every process may read on a Mac, found by trial and kept to what the
// drills need. Never `/System` itself: `/System/Volumes/Data` names every file
// of the data volume, the home directories included. `/etc` and `/var` are
// the links themselves (what they lead to is listed where it is shown);
// `/private/var/select` says which shell `/bin/sh` is; the time zone is under
// `/private/var/db/timezone`. Of the devices, the ones a program reads.
export const MAC_SYSTEM_DIRS = [
  '/usr',
  '/bin',
  '/sbin',
  '/System/Library',
  '/private/etc',
  '/etc',
  '/private/var/select',
  '/private/var/db/timezone',
  '/var',
  '/dev/null',
  '/dev/zero',
  '/dev/random',
  '/dev/urandom',
  '/dev/fd',
  '/dev/stdin',
  '/dev/stdout',
  '/dev/stderr',
  '/dev/tty',
];

// The system services a process of this wall may not reach, of those the
// runtime's profile allows: the keychain (both its services), the list of
// installed applications, power management, system sounds and distributed
// notifications.
export const MAC_CLOSED_SERVICES = [
  'com.apple.SecurityServer',
  'com.apple.securityd.xpc',
  'com.apple.lsd.mapdb',
  'com.apple.coreservices.launchservicesd',
  'com.apple.PowerManagement.control',
  'com.apple.audio.systemsoundserver',
  'com.apple.distributed_notifications@Uv3',
];

const sbpl = (path: string): string => JSON.stringify(path);

// In a profile a rule that names an operation beats a rule for a wildcard
// that covers it, whatever their order (the runtime allows
// `file-read-metadata` of every directory and `file-write-create` in its
// shared scratch directory by name). So every deny of this wall names the
// operations as well as the wildcards. Each answers "no such file"
// (`ENOENT`, errno 2), as for a path that is not there on Linux: a process
// cannot tell a file that exists from one that does not.
const READ_OPS = 'file-read* file-read-data file-read-metadata';
const WRITE_OPS = 'file-write* file-write-create file-write-unlink file-write-data';
const NOT_THERE = '(with errno 2)';

// What one process asks for beyond what every process gets (see `macAdditions`).
export interface MacExtra {
  needed?: readonly string[];
  closed?: readonly string[];
  keychains?: string;
}

// The filters that close one service to a process (`mach-lookup`).
function closedService(name: string): string {
  return name.endsWith('*') ? `(global-name-prefix ${sbpl(name.slice(0, -1))}) (xpc-service-name-prefix ${sbpl(name.slice(0, -1))})` : `(global-name ${sbpl(name)}) (xpc-service-name ${sbpl(name)})`;
}

// What this wall adds at the end of the runtime's profile for one process. In
// a profile the last rule that matches decides (among rules for the same
// operation), so everything here is a deny, except that a directory leading
// to what a process must find keeps its metadata (a path through it can be
// resolved; it is not listed or read).
//   `shown`: everything the process may read; `hidden`: the directories it
//   is never shown, where they really are; `own`: what of its own may lie in
//   a hidden directory (its copy, its scratch directory, its lifeline, the
//   runtime's agent for Java).
//   `extra.needed`: what this process asked to be shown of the user's (files to
//   read, directories to write), where they really are: one that lies inside a
//   hidden directory is put back and the rest stays closed, and a hidden
//   directory that is itself one is not closed.
//   `extra.closed`: more services to close to this process, on top of
//   MAC_CLOSED_SERVICES, each as a global name and as an XPC service name; a
//   name that ends in "*" by its prefix.
//   `extra.keychains`: the real home; every write under its `Library/Keychains`
//   is refused, as the last rule of the profile.
export function macAdditions(shown: readonly string[], hidden: readonly string[], own: readonly string[], extra: MacExtra = {}): string {
  const needed = extra.needed ?? [];
  const leading = new Set<string>();
  for (const path of shown) for (let up = dirname(path); up !== dirname(up); up = dirname(up)) leading.add(up);
  const notShown = (extra: readonly string[]): string =>
    `(require-all ${[...extra, ...shown.map((path) => `(require-not (subpath ${sbpl(path)}))`)].join(' ')})`;
  const lines = [
    '',
    '; Vigivela: what this wall closes beyond the runtime (src/engine/sandbox-runtime.ts, macAdditions)',
    `(deny mach-lookup ${MAC_CLOSED_SERVICES.map((name) => `(global-name ${sbpl(name)})`).join(' ')})`,
    ...(extra.closed === undefined || extra.closed.length === 0 ? [] : [`(deny mach-lookup ${[...new Set(extra.closed)].map(closedService).join(' ')})`]),
    '(deny distributed-notification-post)',
    ...MAC_OTHERS,
    '(deny iokit-get-properties)',
    '(deny ipc-posix-shm* ipc-posix-sem*)',
    // Nothing outside what is shown is there; of the directories leading to
    // it, `/` among them, only their metadata (and the names in `/`: refusing
    // them makes every program abort).
    `(deny ${READ_OPS} ${notShown(['(require-not (literal "/"))', ...[...leading].map((path) => `(require-not (literal ${sbpl(path)}))`)])} ${NOT_THERE})`,
    `(deny ${WRITE_OPS} ${notShown([])} ${NOT_THERE})`,
    `(deny ${READ_OPS} ${WRITE_OPS} (subpath ${sbpl(SHARED_SCRATCH)}) (subpath ${sbpl(`/private${SHARED_SCRATCH}`)}) ${NOT_THERE})`,
  ];
  lines.push(...macCovers(hidden.filter((dir) => shown.some((s) => within(dir, s))), own, needed));
  if (extra.keychains !== undefined) {
    const keychains = [...new Set([realPath(extra.keychains), extra.keychains])].map((home) => `(subpath ${sbpl(join(home, 'Library', 'Keychains'))})`);
    lines.push(`(deny ${WRITE_OPS} ${keychains.join(' ')})`);
  }
  return `${lines.join('\n')}\n`;
}

// The rules that close hidden directories, but for what of the process's own or of what it asked for lies in one.
function macCovers(hidden: readonly string[], own: readonly string[], needed: readonly string[]): string[] {
  const lines: string[] = [];
  for (const dir of [...new Set(hidden)]) {
    if (needed.some((path) => samePath(path, dir))) continue;
    const kept = [...own, ...needed].filter((path) => within(path, dir) && path !== dir);
    const filter = kept.length === 0 ? `(subpath ${sbpl(dir)})` : `(require-all (subpath ${sbpl(dir)}) ${kept.map((path) => `(require-not (subpath ${sbpl(path)}))`).join(' ')})`;
    lines.push(`(deny ${READ_OPS} ${WRITE_OPS} ${filter} ${NOT_THERE})`);
    const through = new Set<string>();
    for (const path of kept) for (let up = dirname(path); within(up, dir); up = dirname(up)) through.add(up);
    if (through.size > 0) lines.push(`(allow file-read-metadata ${[...through].map((path) => `(literal ${sbpl(path)})`).join(' ')})`);
  }
  return lines;
}

// Named-operation rules matching the proxy's localhost ports are needed:
// a generic deny alone does not override the runtime's specific allows.
export function macOffline(ports: readonly number[]): string {
  return ['(deny network-outbound network-bind network-inbound)', ...[...new Set(ports)].flatMap(port => [
    `(deny network-outbound (remote ip "localhost:${port}"))`,
    `(deny network-bind (local ip "localhost:${port}"))`,
    `(deny network-inbound (local ip "localhost:${port}"))`,
  ])].join('\n') + '\n';
}

// The reaper, the first process inside the sandbox. It starts the program
// with the standard input it was given and waits for it, then ends every
// process of the sandbox: in a sandbox `kill -KILL -1` reaches the processes
// of that sandbox and no other, also those that left their process group and
// their session, and the reaper itself. So it tells the supervisor the
// program's status (on descriptor 3) first. It does the same when it is
// asked to stop (the service's time limit or a cancelled call), and its
// watcher does it when the lifeline ends: the lifeline is a FIFO that only
// the service holds open for writing, so it reaches its end when the service
// closes it or is gone.
//
// One rule of the profile keeps that command inside the sandbox: a signal
// goes to processes of the same sandbox only. Without it the command ends
// every process of the user (an experiment that had opened the rule did, on
// 2026-12-23). So the reaper first asks whether it may signal a process
// outside, the supervisor, which waits for it: only where the system says
// that this is not permitted is anything started, and so anything swept.
// That there is no such process, or an answer it does not know, proves
// nothing and starts nothing. Arguments: the lifeline, the supervisor's
// process ID, then the program.
export const MAC_REAPER = `life=$1; outside=$2; shift 2
case $(LC_ALL=C; export LC_ALL; kill -0 "$outside" 2>&1) in
*'not permitted'*) ;;
*)
  echo 'Nothing was started: a signal from this sandbox could reach processes outside it.' >&2
  printf '126\\n' >&3
  exit 126 ;;
esac
sweep() { kill -KILL -1 2>/dev/null; exit 137; }
( read -r _ <"$life"; sweep ) </dev/null >/dev/null 2>&1 3>&- &
trap sweep TERM INT HUP
exec 4<&0
"$@" <&4 4<&- 3>&- &
child=$!
exec 4<&-
wait "$child" 2>/dev/null
status=$?
printf '%s\\n' "$status" >&3
sweep
`;

// The supervisor, the process the service starts and records. It runs
// outside the sandbox, starts the reaper in it and ends as the program
// ended: with its exit code, or by the signal that ended it. It reads nothing
// else and runs nothing else. Arguments: the lifeline, the file with the
// profile (one that names every port is half as long as all arguments of a
// process may be), the reaper, then the program.
export const MAC_SUPERVISOR = `life=$1; profile=$2; reaper=$3; shift 3
exec 4>&1
status=$(/usr/bin/sandbox-exec -f "$profile" /bin/sh -c "$reaper" reaper "$life" "$$" "$@" 3>&1 1>&4 4>&-)
exec 4>&-
case $status in ''|*[!0-9]*) kill -KILL $$ ;; esac
if [ "$status" -gt 128 ] && [ "$status" -lt 160 ]; then trap - $((status - 128)) 2>/dev/null; kill -$((status - 128)) $$; fi
exit "$status"
`;

// The runtime's command on a Mac: `env NAME=VALUE... /usr/bin/sandbox-exec
// -p <profile> /bin/sh -c <command>`, behind `/bin/sh -c`. Taken apart and
// checked word by word; anything else is a form this wall does not know.
export function macCommandParts(argv: readonly string[], command: string): { assignments: Record<string, string>; profile: string } {
  const unknown = (): never => {
    throw new WallRefusal('No process was started: the sandbox runtime built its command in a form this wall does not know.');
  };
  if (argv.length !== 3 || argv[0] !== '/bin/sh' || argv[1] !== '-c') unknown();
  const words = shellWords(argv[2] ?? '');
  const at = words.indexOf('/usr/bin/sandbox-exec');
  if ((words[0] !== 'env' && words[0] !== '/usr/bin/env') || at < 1 || words[at + 1] !== '-p' || words[at + 3] !== '/bin/sh' || words[at + 4] !== '-c' || words[at + 5] !== command || words.length !== at + 6) unknown();
  const assignments: Record<string, string> = {};
  for (const word of words.slice(1, at)) {
    const match = /^([A-Za-z_][A-Za-z0-9_]*)=([\s\S]*)$/.exec(word);
    if (!match || match[1] === undefined || match[2] === undefined) return unknown();
    assignments[match[1]] = match[2];
  }
  return { assignments, profile: words[at + 2] ?? unknown() };
}

interface MacOptions {
  home: string;
  // What every process may read, as named (links among them).
  shown: readonly string[];
  hidden: readonly string[];
  path: string | undefined;
  // Where each process gets its own scratch directory and its lifeline.
  scratch: string;
  // A directory beside them that no process is shown (see `endRun`).
  elsewhere: string;
  javaAgent: string;
  randomPorts: boolean;
}

// A file of the user's that a process must find (a coding agent's login) is
// found where the program looks for it, under its home directory: the
// process's own home holds a link to it, the file stays where it is, and
// what the link leads to is shown read-only.
export function linkNeeded(home: string, own: string, files: readonly string[], write: readonly string[] = []): void {
  for (const file of files) {
    // What lies within a path the process writes is used where it is.
    if (inside(file, write)) continue;
    const link = inOwnHome(home, own, file);
    if (link === null) continue;
    mkdirSync(dirname(link), { recursive: true, mode: 0o700 });
    symlinkSync(realPath(file), link);
  }
}

// Whether a path lies within one of the directories, as named or where they really are.
function inside(path: string, dirs: readonly string[]): boolean {
  return dirs.some((dir) => within(resolve(path), resolve(dir)) || within(realPath(path), realPath(dir)));
}

// Where a path of the user's home is in the process's own home; null for a
// path elsewhere and for the home itself. The steps below the home are
// counted and not compared, because the home may be written in another case
// on a Mac; with "." and ".." resolved first, none of them leads out again.
function inOwnHome(home: string, own: string, path: string): string | null {
  if (!isAbsolute(path)) return null;
  const [from, to] = [resolve(home), resolve(path)];
  if (!within(to, from)) return null;
  const below = to.split('/').slice(from.split('/').length);
  return below.length === 0 ? null : join(own, ...below);
}

// The variables of one process on a Mac, which has no mounts: the process's
// home and temporary directory are its own by name. A variable it inherits
// that names a directory of the user's home (where a coding agent keeps its
// files, when the owner moved them) names that directory in the process's own
// home: the files it needs are linked there, and it may write beside them.
export function macEnvironment(env: NodeJS.ProcessEnv, needs: Pick<WallNeeds, 'inherit' | 'temp' | 'write'> | undefined, home: string, scratch: string): NodeJS.ProcessEnv {
  const own = join(scratch, 'home');
  const out = walledEnvironment(env, needs, join(scratch, 'tmp'));
  for (const name of needs?.inherit ?? []) {
    // A path the process writes is used where it is: a rename over a link would never reach the file.
    if (isAbsolute(out[name] ?? '') && inside(out[name] ?? '', needs?.write ?? [])) continue;
    const moved = inOwnHome(home, own, out[name] ?? '');
    if (moved !== null) out[name] = moved;
  }
  return { ...out, HOME: own };
}

// What a run left running, ended from outside its sandbox. A walled program
// can end its reaper and the reaper's watcher (they share its sandbox), and
// a process it left can leave its group and session, lose its parent, and
// change its name and environment. It cannot leave its sandbox, and only its
// run's sandbox may read that run's scratch directory. So a process of this
// user that is sandboxed, may read the run's directory, and may not read a
// directory beside it that no run is shown, is one of the run's: the second
// test keeps out the system's own sandboxed helpers that may read most files.
// The question is the system's `sandbox_check`. It takes variable arguments,
// which on arm64 go on the stack: there the path is the ninth argument, after
// five unused registers.
export interface SandboxQuery {
  pids: () => number[];
  sandboxed: (pid: number) => boolean;
  mayRead: (pid: number, path: string) => boolean;
}

const SANDBOX_FILTER_PATH = 1;
const SANDBOX_CHECK_NO_REPORT = 0x40000000;
let sandboxQuery: SandboxQuery | null | undefined;

function querySandboxes(): SandboxQuery | null {
  if (sandboxQuery !== undefined) return sandboxQuery;
  sandboxQuery = null;
  if (process.platform !== 'darwin') return sandboxQuery;
  try {
    const listing = dlopen('/usr/lib/libSystem.B.dylib', { proc_listallpids: { args: [FFIType.ptr, FFIType.i32], returns: FFIType.i32 } });
    const cString = (text: string): Buffer => Buffer.from(`${text}\0`);
    const readData = cString('file-read-data');
    let check: (pid: number, operation: Buffer | null, type: number, path: Buffer | null) => number;
    if (process.arch === 'arm64') {
      const lib = dlopen('/usr/lib/libSystem.B.dylib', {
        sandbox_check: { args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.u64, FFIType.ptr], returns: FFIType.i32 },
      });
      check = (pid, operation, type, path) => lib.symbols.sandbox_check(pid, operation === null ? null : ptr(operation), type, 0, 0, 0, 0, 0, path === null ? null : ptr(path));
    } else {
      const lib = dlopen('/usr/lib/libSystem.B.dylib', { sandbox_check: { args: [FFIType.i32, FFIType.ptr, FFIType.i32, FFIType.ptr], returns: FFIType.i32 } });
      check = (pid, operation, type, path) => lib.symbols.sandbox_check(pid, operation === null ? null : ptr(operation), type, path === null ? null : ptr(path));
    }
    sandboxQuery = {
      pids: () => {
        const count = listing.symbols.proc_listallpids(null, 0);
        if (count <= 0) return [];
        const found = new Int32Array(count + 256);
        const listed = listing.symbols.proc_listallpids(ptr(found), found.byteLength);
        return [...found.subarray(0, Math.max(0, listed))].filter((pid) => pid > 1 && pid !== process.pid);
      },
      sandboxed: (pid) => check(pid, null, 0, null) === 1,
      mayRead: (pid, path) => check(pid, readData, SANDBOX_FILTER_PATH | SANDBOX_CHECK_NO_REPORT, cString(path)) === 0,
    };
  } catch {
    sandboxQuery = null;
  }
  return sandboxQuery;
}

// The processes of the run whose scratch directory is `run`.
export function runProcesses(query: SandboxQuery, run: string, elsewhere: string): number[] {
  return query.pids().filter((pid) => query.sandboxed(pid) && query.mayRead(pid, run) && !query.mayRead(pid, elsewhere));
}

// End them, and what they start meanwhile. A process still listed after its
// SIGKILL is one its parent has not yet collected.
function endRun(run: string, elsewhere: string): void {
  const query = querySandboxes();
  if (query === null || !existsSync(run) || !existsSync(elsewhere)) return;
  let signalled = new Set<number>();
  for (let pass = 0; pass < 50; pass++) {
    const found = runProcesses(query, run, elsewhere);
    if (found.every((pid) => signalled.has(pid))) return;
    for (const pid of found) {
      try {
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    signalled = new Set(found);
    Bun.sleepSync(10);
  }
}

// Every run a service left (a service that was killed released none of them).
function endLeftRuns(scratch: string, elsewhere: string): void {
  let entries: string[];
  try {
    entries = readdirSync(scratch);
  } catch {
    return;
  }
  for (const entry of entries) {
    const run = join(scratch, entry);
    if (!/\.(?:life|sb)$/.test(entry)) endRun(run, elsewhere);
  }
}

// A value of one of Java's options, in quotes where it holds a space.
const javaWord = (value: string): string => (/\s/.test(value) ? `"${value}"` : value);

function macWallOf(options: MacOptions): Wall {
  const environment = (env: NodeJS.ProcessEnv, needs?: WallNeeds): NodeJS.ProcessEnv => ({ ...walledEnvironment(env, needs), HOME: options.home });
  const agent = `-javaagent:${options.javaAgent}`;
  const closed = [...new Set([...MAC_CLOSED_DIRS, options.home, realPath(options.home)])];
  // The directory of its own that the runtime makes in the shared temporary one and leaves there; no process of this wall is shown it.
  let runtimeDir: string | undefined;
  return {
    containment: { mode: 'srt', detail: null },
    wrap: async (argv, view, env, needs) => {
      const [name, ...rest] = argv;
      if (!name) throw new Error('A process needs a command.');
      const room = isCommand(needs);
      const named = (needs?.read ?? []).filter((file) => existsSync(file));
      const needed = named.map(realPath);
      const written = (needs?.write ?? []).filter((dir) => existsSync(dir)).map(realPath);
      const program = programAt(name, room ? { ...options, shown: [...options.shown, ...MAC_PROGRAM_DIRS] } : options, view, [...needed, ...written]);
      const hosts = needs?.hosts ?? [];
      const online = hosts.length > 0;
      const proxyPort = SandboxManager.getProxyPort();
      const socksPort = SandboxManager.getSocksProxyPort();
      if (!online && (proxyPort === undefined || socksPort === undefined)) throw new WallRefusal('No process was started: the sandbox runtime did not report its proxy ports.');
      const source = realPath(view.source);
      const apart = writeApart(basename(name) || 'The process', written, [source, options.javaAgent, options.scratch, program.show]);
      if (apart) throw apart;
      // Its own: a home directory and a temporary directory, and the lifeline.
      const id = randomBytes(9).toString('base64url');
      const scratch = join(options.scratch, id);
      const life = join(options.scratch, `${id}.life`);
      const rules = join(options.scratch, `${id}.sb`);
      // The tools of this run's own: where each is, and where its copy.
      const copies: [dir: string, copy: string, variable: string][] = [];
      const inCopy = (path: string): string => {
        const copy = copies.find(([dir]) => isAbsolute(path) && within(realPath(path), dir));
        return copy === undefined ? path : join(copy[1], relative(copy[0], realPath(path)));
      };
      const cleanUp = (): void => {
        rmSync(life, { force: true });
        rmSync(rules, { force: true });
        // Tens of thousands of files: the service does not wait for them, and the next one clears what is left.
        if (copies.length > 0) void rm(scratch, { recursive: true, force: true }).catch(() => {});
        else rmSync(scratch, { recursive: true, force: true });
      };
      let lifeline: number | null = null;
      try {
        mkdirSync(join(scratch, 'home'), { recursive: true, mode: 0o700 });
        mkdirSync(join(scratch, 'tmp'), { mode: 0o700 });
        if (room) {
          mkdirSync(join(scratch, 'bin'), { mode: 0o700 });
          writeFileSync(join(scratch, 'bin', 'mktemp'), MAC_MKTEMP, { mode: 0o700 });
          for (const { dir, variable } of needs?.copies ?? []) {
            mkdirSync(join(scratch, 'tools', variable), { recursive: true, mode: 0o700 });
            const copy = join(scratch, 'tools', variable, basename(dir));
            copies.push([dir, copy, variable]);
            if (!(await cloned(dir, copy, keptFrom(options, view)))) copies.pop();
          }
        }
        linkNeeded(options.home, join(scratch, 'home'), named, written);
        const made = spawnSync('/usr/bin/mkfifo', ['-m', '600', life], { stdio: 'ignore' });
        if (made.error || made.status !== 0) throw new Error('The wall could not make the lifeline of a process.');
        // Read and write, so that opening it does not wait for a reader.
        lifeline = openSync(life, 'r+');
      } catch (error) {
        if (lifeline !== null) closeSync(lifeline);
        cleanUp();
        throw error;
      }
      const read = [...options.shown, source, options.javaAgent, life, scratch, ...(program.show === null ? [] : [program.show]), ...needed, ...written];
      const commandId = randomBytes(16).toString('base64url');
      const writes = [scratch, ...(view.writable ? [source] : []), ...written];
      const custom: Partial<SandboxRuntimeConfig> = {
        filesystem: room ? { default: 'allow', denyRead: [], allowWrite: [], denyWrite: [] } : srtFilesystem(read, writes),
      };
      let ports: FreePorts = { all: [], tcp: [] };
      let parts;
      try {
        const built = await SandboxManager.wrapWithSandboxArgv(MAC_REAPER, '/bin/sh', custom, undefined, source, { commandId });
        parts = macCommandParts(built.argv, MAC_REAPER);
        if (room) {
          parts = { ...parts, profile: macRoomProfile(parts.profile) };
          const found = await freePorts(options.randomPorts && needs?.ports !== false);
          const notOurs = (port: number): boolean => port !== proxyPort && port !== socksPort;
          ports = { all: found.all.filter(notOurs), tcp: found.tcp.filter(notOurs) };
          if (/^\/private\/tmp\/srt-[A-Za-z0-9]{6}$/.test(parts.assignments.TMPDIR ?? '')) runtimeDir = parts.assignments.TMPDIR;
        }
      } catch (error) {
        closeSync(lifeline);
        cleanUp();
        throw error;
      }
      if (online) SandboxManager.registerCommandNetworkLists(commandId, { allowedDomains: [...hosts] });
      const proxyPorts = [proxyPort, socksPort].filter((port): port is number => port !== undefined);
      // The runtime's variables, but its shared scratch directory is not
      // where temporary files go, and its Java options do not carry the
      // service's own.
      const { TMPDIR: _shared, TMUX: _tmux, TMUX_TMPDIR: _tmuxDir, JAVA_TOOL_OPTIONS: java, ...ways } = parts.assignments;
      const javaOptions = java === undefined ? {} : { JAVA_TOOL_OPTIONS: `${/\s/.test(agent) ? `"${agent}"` : agent} -Djava.net.preferIPv4Stack=true` };
      const hidden = keptFrom(options, view).filter((dir) => existsSync(dir)).map(realPath);
      const own = [source, scratch, life, options.javaAgent];
      const closing = room
        ? macRoomRules({ closed, shown: [...read, ...MAC_ROOM_SYSTEM], written: writes, services: [...MAC_CLOSED_SERVICES, ...(needs?.closeServices ?? [])], ports }, { read: READ_OPS, write: WRITE_OPS, notThere: NOT_THERE }) +
          `${macCovers(hidden, own, [...needed, ...written]).join('\n')}\n`
        : macAdditions(read, hidden, own, {
            needed: [...needed, ...written],
            closed: needs?.closeServices,
            keychains: needs?.refuseKeychainWrites === true ? options.home : undefined,
          });
      const profile = parts.profile + (online ? '' : '\n' + macOffline(proxyPorts)) + closing;
      const childEnv: NodeJS.ProcessEnv = { ...ways, ...javaOptions, ...macEnvironment(env, needs, options.home, scratch) };
      // A JVM asks the system and not HOME and TMPDIR; and one `localhost` in two spellings is one here only over IPv4.
      const roomEnv = { ...Object.fromEntries(copies.map(([, copy, variable]) => [variable, copy])), PATH: [join(scratch, 'bin'), ...(childEnv.PATH ?? '').split(delimiter).map(inCopy)].join(delimiter), JAVA_TOOL_OPTIONS: ['home', 'tmp'].map((dir) => `-D${dir === 'home' ? 'user.home' : 'java.io.tmpdir'}=${javaWord(join(scratch, dir))}`).join(' ') + ' -Djava.net.preferIPv4Stack=true' };
      try {
        writeFileSync(rules, profile, { mode: 0o600 });
      } catch (error) {
        closeSync(lifeline);
        cleanUp();
        throw error;
      }
      let released = false;
      return {
        argv: ['/bin/sh', '-c', MAC_SUPERVISOR, 'vigivela-wall', life, rules, MAC_REAPER, inCopy(program.exec), ...rest],
        cwd: source,
        env: online ? childEnv : { ...withoutProxyEnvironment(childEnv), ...(room ? roomEnv : {}) },
        label: name,
        release: () => {
          if (released) return;
          released = true;
          SandboxManager.unregisterCommandNetworkLists(commandId);
          // Its end: a reaper that still runs ends what is left, and what
          // outlived its reaper is ended from here.
          if (lifeline !== null) closeSync(lifeline);
          endRun(scratch, options.elsewhere);
          cleanUp();
        },
      };
    },
    refuses: () => null,
    environment,
    close: async () => {
      await SandboxManager.reset();
      endLeftRuns(options.scratch, options.elsewhere);
      rmSync(options.scratch, { recursive: true, force: true });
      try {
        // Empty, or it is not taken away.
        if (runtimeDir !== undefined) rmdirSync(runtimeDir);
      } catch {}
    },
  };
}

// What the owner can do when the wall cannot be built on a Mac.
const MAC_REMEDY = 'Fix what the service log names';

async function macWall(config: SandboxRuntimeConfigForWall): Promise<Wall> {
  const failed = (what: string, why: string): Wall => {
    config.log(`wall: ${what}: ${why}`);
    return unavailableWall(`${what}; the service log says why`, MAC_REMEDY);
  };
  if (config.helperDir === undefined) return unavailableWall('the service gave the wall no directory for its helper', MAC_REMEDY);
  if (!isExecutableFile('/usr/bin/sandbox-exec')) return unavailableWall('sandbox-exec, which macOS has, is missing on this system', MAC_REMEDY);
  // Each path once, and none inside another. A link is shown as itself; what
  // the owner lists is shown where it really is.
  const all = [...MAC_SYSTEM_DIRS.filter((dir) => existsSync(dir)), ...config.read.map(realPath)];
  const shown = [...new Set(all)].filter((dir) => !all.some((other) => other !== dir && within(dir, other)));
  // A Mac's sandbox judges a path where it really is: the wall's own files are
  // shown there, not under a link the service was given.
  try {
    mkdirSync(config.helperDir, { recursive: true, mode: 0o700 });
  } catch (error) {
    return failed('the sandbox runtime could not be started', (error as Error).message);
  }
  const helperDir = realPath(config.helperDir);
  const scratch = join(helperDir, 'scratch');
  const elsewhere = join(helperDir, 'elsewhere');
  let agent: string;
  try {
    agent = materialize(javaAgent, helperDir, 'srt-proxy-agent.jar', 0o644);
    // What processes of an earlier run of the service left: those that
    // outlived their reaper are ended here, the others ended with it.
    mkdirSync(elsewhere, { recursive: true, mode: 0o700 });
    endLeftRuns(scratch, elsewhere);
    rmSync(scratch, { recursive: true, force: true });
    mkdirSync(scratch, { recursive: true, mode: 0o700 });
    await SandboxManager.reset();
    // "Allowed by default" is asked for here and holds for a process only where its own file system says so too
    // (`wrap`): a project's command. Every other one gets the runtime's full rules.
    await SandboxManager.initialize({ default: 'allow', network: { default: 'deny', allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead: [], allowWrite: [], denyWrite: [] }, javaAgentJarPath: agent });
  } catch (error) {
    return failed('the sandbox runtime could not be started', (error as Error).message);
  }
  const wall = macWallOf({ home: config.home, shown, hidden: config.hidden, path: config.path, scratch, elsewhere, javaAgent: agent, randomPorts: config.randomPorts !== false });
  // One trial run: the profile must be one this system accepts.
  try {
    const trial = await wall.wrap(['/usr/bin/true'], { root: '/usr/bin', source: '/usr/bin', writable: false }, process.env);
    const ran = spawnSync(trial.argv[0] ?? '/bin/sh', trial.argv.slice(1), { cwd: trial.cwd, env: trial.env, encoding: 'utf8', timeout: 10_000, stdio: ['ignore', 'ignore', 'pipe'] });
    trial.release();
    if (ran.error || ran.status !== 0) {
      const why = ran.error?.message ?? (ran.stderr ?? '').trim().split('\n').at(-1) ?? '';
      await wall.close();
      const how = ran.signal === null ? `it exited with ${ran.status}` : `it was ended by ${ran.signal}`;
      return failed('a trial run behind the sandbox runtime wall failed', why === '' ? how : why);
    }
  } catch (error) {
    await wall.close();
    return failed('a trial run behind the sandbox runtime wall failed', (error as Error).message);
  }
  // A second: the processes of a run are found from outside its sandbox, or
  // what outlives a reaper could not be ended.
  const findable = 'the wall could not find the processes of a trial run from outside their sandbox';
  try {
    const probe = await wall.wrap(['/bin/sleep', '30'], { root: '/usr/bin', source: '/usr/bin', writable: false }, process.env);
    const run = dirname(probe.env.TMPDIR ?? '');
    const child = spawn(probe.argv[0] ?? '/bin/sh', probe.argv.slice(1), { cwd: probe.cwd, env: probe.env, stdio: 'ignore' });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
    const query = querySandboxes();
    let found = false;
    for (let tries = 0; query !== null && !found && tries < 100; tries++) {
      found = runProcesses(query, run, elsewhere).length > 0;
      if (!found) await Bun.sleep(20);
    }
    probe.release();
    if (!found) child.kill('SIGKILL');
    // A time limit that does not outlive the wait: a timer left running would
    // keep the service from exiting until it fired.
    let limit: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([exited, new Promise<void>((resolve) => (limit = setTimeout(resolve, 5_000)))]);
    clearTimeout(limit);
    if (!found) {
      await wall.close();
      return failed(findable, query === null ? 'the system did not answer which sandbox a process is in' : 'no process of the trial run was found');
    }
  } catch (error) {
    await wall.close();
    return failed(findable, (error as Error).message);
  }
  return wall;
}
