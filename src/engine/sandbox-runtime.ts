// The wall built on Anthropic's sandbox runtime (@anthropic-ai/sandbox-runtime,
// at a pinned version): the second engine behind the wall interface.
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
// Linux only so far. A Mac needs its own list of what a process must read;
// until that is built and the wall drills pass there, the service cannot
// confine on a Mac and every gate is a person's.
import { SandboxManager, type SandboxRuntimeConfig } from '@anthropic-ai/sandbox-runtime';
import javaAgent from '@anthropic-ai/sandbox-runtime/vendor/java-proxy-agent/srt-proxy-agent.jar' with { type: 'file' };
import applySeccompArm64 from '@anthropic-ai/sandbox-runtime/vendor/seccomp/arm64/apply-seccomp' with { type: 'file' };
import applySeccompX64 from '@anthropic-ai/sandbox-runtime/vendor/seccomp/x64/apply-seccomp' with { type: 'file' };
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { findProgram, isExecutableFile, keptFrom, realPath, SYSTEM_DIRS, unavailableWall, walledEnvironment, WallRefusal, within, type Wall, type WallNeeds, type WallView } from './wall.ts';

export interface SandboxRuntimeConfigForWall {
  home: string;
  // The owner's listed paths, already checked.
  read: readonly string[];
  hidden: readonly string[];
  path: string | undefined;
  helperDir: string | undefined;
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
}

// The directory on the host that the runtime makes writable for every
// process it confines. Shared, it would carry files from one order to the
// next and to the host; each process gets an empty one of its own instead.
const SHARED_SCRATCH = '/tmp/claude';

// What the owner can do when this wall cannot be built for a reason of its own.
const OTHER_WALL = 'Leave VIGIVELA_WALL unset to use the bubblewrap wall';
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
export function hardened(words: readonly string[], bwrap: string, extra: readonly string[]): string[] {
  const end = words.indexOf('--');
  if (words[0] !== bwrap || end < 0) {
    throw new WallRefusal('No process was started: the sandbox runtime built its command in a form this wall does not know.');
  }
  return [...words.slice(0, end), ...extra, ...words.slice(end)];
}

// The program to start, as a path that exists behind the wall, and the one
// file to show for it, if any. The same rules as the bubblewrap wall has
// (wall.ts, programFor), with one difference: a process finds everything
// where it really is. `needed` is what this one process asked to be shown.
function programAt(name: string, options: Options, view: WallView, needed: readonly string[]): { exec: string; show: string | null } {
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

// What this wall adds to the runtime's command for one process.
export function additions(options: Pick<Options, 'home' | 'hidden' | 'helper' | 'javaAgent'>, shown: readonly string[], view: WallView): string[] {
  const agent = `-javaagent:${options.javaAgent}`;
  const extra = ['--unshare-ipc', '--unshare-uts', '--unshare-cgroup-try', '--tmpfs', SHARED_SCRATCH, '--setenv', 'TMPDIR', '/tmp', '--dir', options.home];
  // The runtime adds the service's own JAVA_TOOL_OPTIONS to this one; no variable of the service passes.
  extra.push('--setenv', 'JAVA_TOOL_OPTIONS', /\s/.test(agent) ? `"${agent}"` : agent);
  // A directory of the service that lies inside something shown is covered
  // by an empty one. What must be seen inside it is put back afterwards.
  const source = realPath(view.source);
  const masks: string[] = [];
  for (const dir of keptFrom(options, view)) {
    if (!existsSync(dir)) continue;
    const hidden = realPath(dir);
    if (shown.some((s) => within(hidden, s)) && !masks.includes(hidden)) masks.push(hidden);
  }
  for (const mask of masks) extra.push('--tmpfs', mask);
  for (const file of [options.helper, options.javaAgent]) if (masks.some((mask) => within(file, mask))) extra.push('--ro-bind', file, file);
  if (masks.some((mask) => within(source, mask))) extra.push(view.writable ? '--bind' : '--ro-bind', source, source);
  return extra;
}

function wallOf(options: Options): Wall {
  const environment = (env: NodeJS.ProcessEnv, needs?: WallNeeds): NodeJS.ProcessEnv => ({ ...walledEnvironment(env, needs?.inherit), HOME: options.home });
  return {
    containment: { mode: 'srt', detail: null },
    wrap: async (argv, view, env, needs) => {
      const [name, ...rest] = argv;
      if (!name) throw new Error('A process needs a command.');
      const needed = (needs?.read ?? []).filter((file) => existsSync(file)).map(realPath);
      const program = programAt(name, options, view, needed);
      const source = realPath(view.source);
      const read = [...options.shown, source, options.helper, options.javaAgent, ...options.sockets, ...(program.show === null ? [] : [program.show]), ...needed];
      // Every wrap has an id nobody inside can guess: the proxy tells by it
      // which process a connection belongs to, and so which hosts it may reach.
      const commandId = randomBytes(16).toString('base64url');
      const command = `exec ${[program.exec, ...rest].map(shellQuote).join(' ')}`;
      const custom: Partial<SandboxRuntimeConfig> = {
        filesystem: { denyRead: ['/'], allowRead: read.map(literal), allowWrite: view.writable ? [literal(source)] : [], denyWrite: [] },
      };
      const built = await SandboxManager.wrapWithSandboxArgv(command, '/bin/sh', custom, undefined, source, { commandId });
      const walled = hardened(shellWords(built.argv[2] ?? ''), options.bwrap, additions(options, read, view));
      const hosts = needs?.hosts ?? [];
      if (hosts.length > 0) SandboxManager.registerCommandNetworkLists(commandId, { allowedDomains: [...hosts] });
      return { argv: walled, cwd: source, env: environment(env, needs), label: name, release: () => SandboxManager.unregisterCommandNetworkLists(commandId) };
    },
    refuses: () => null,
    environment,
    close: async () => {
      await SandboxManager.reset();
      forgetBridges(dirname(options.helper));
    },
  };
}

// A file the runtime uses inside the wall, on disk: in the compiled program
// it is embedded, and a process behind a wall cannot read it from there.
// Given to the runtime by its path, it is also not looked for anywhere else
// (the runtime would ask `npm` where its package is installed).
function materialize(embedded: string, dir: string, name: string, mode: number): string {
  const bytes = readFileSync(embedded);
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
  if (process.platform !== 'linux') return unavailableWall(`the sandbox runtime wall is built for Linux so far, and this system is ${process.platform}`, OTHER_WALL);
  if (process.arch !== 'x64' && process.arch !== 'arm64') return unavailableWall(`the sandbox runtime has no helper for ${process.arch}`, OTHER_WALL);
  if (config.helperDir === undefined) return unavailableWall('the service gave the wall no directory for its helper', OTHER_WALL);
  const tools: Record<'bwrap' | 'socat' | 'rg', string> = { bwrap: '', socat: '', rg: '' };
  for (const name of ['bwrap', 'socat', 'rg'] as const) {
    const found = findProgram(name, config.path);
    if (found === null) return unavailableWall(`${name} is not installed`, `Install ${PACKAGE[name]}`);
    tools[name] = found;
  }
  // Each directory once, where it really is, and none inside another.
  const all = [...SYSTEM_DIRS.filter((dir) => existsSync(dir)), ...config.read].map(realPath);
  const shown = [...new Set(all)].filter((dir) => !all.some((other) => other !== dir && within(dir, other)));
  // The bridge runs inside the wall too, so it must be among what is shown.
  const socat = realPath(tools.socat);
  if (!shown.some((dir) => within(socat, dir))) {
    config.log(`wall: socat is installed in ${dirname(socat)}, which the wall does not show`);
    return unavailableWall('socat is installed outside what the wall shows', 'List the directory it is installed under in VIGIVELA_WALL_READ (the service log names it)');
  }
  let helper: string;
  let agent: string;
  try {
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
  const wall = wallOf({ bwrap: tools.bwrap, home: config.home, shown, hidden: config.hidden, path: config.path, helper, sockets, javaAgent: agent });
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
