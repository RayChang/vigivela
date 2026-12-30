// Test harness: drives the compiled `vigivela` executable from separate
// processes against a service with temporary state and runtime directories.
// Each test file registers `afterEach(cleanup)`.
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pkg from '../../package.json' with { type: 'json' };
import { ancestors } from '../../src/project/resolve.ts';
import { bridgePrefix } from './wall.ts';

export const ROOT = join(import.meta.dir, '..', '..');
export const CLI = join(ROOT, 'dist', 'vigivela');
const TIMEOUT_MS = 20_000;
// A `gh` and a `glab` that are signed in nowhere. A preview of `init` asks both, and this machine's own would make a test
// depend on what is installed here; glab takes a third of a second for each question. A drill that needs one puts its
// stand-in before them. They are the same two files for every test: a Mac checks a new program when it is first run, and
// asks Apple about it.
const SIGNED_OUT = join(import.meta.dir, 'signed-out');

export interface Sandbox {
  base: string;
  stateDir: string;
  runtimeDir: string;
  dbPath: string;
  env: Record<string, string>;
}

export interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
  json<T>(): T;
}

export interface ServiceHandle {
  pid: number;
  // Everything the service wrote to stderr so far (its log).
  log(): string;
  // Everything it wrote to stdout so far: its ready line, and nothing else unless something leaks there.
  out(): string;
  // Resolves with the exit code (null when killed by a signal) once the process ends.
  exited: Promise<number | null>;
  stop(): Promise<number | null>;
  kill(): Promise<void>;
}

const cleanups: (() => Promise<void>)[] = [];

// Something a test started that must end with it. Runs before the sandbox is removed.
export function addCleanup(run: () => Promise<void>): void {
  cleanups.push(run);
}

export async function cleanup(): Promise<void> {
  while (cleanups.length > 0) await cleanups.pop()?.();
}

export async function makeTempDir(prefix: string): Promise<string> {
  const dir = await realpath(await mkdtemp(join(tmpdir(), prefix)));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// A short directory under /tmp, for what makes a socket below it: on a Mac the temporary directory is long
// (/private/var/folders/…), and the path of a socket has a limit.
export async function shortTempDir(): Promise<string> {
  const dir = await realpath(await mkdtemp('/tmp/vgv-'));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function newestMtime(path: string): number {
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return Math.max(stat.mtimeMs, ...readdirSync(path).map((entry) => newestMtime(join(path, entry))));
}

// Integration tests run the compiled executable; a stale one would test old code.
// The Bun that runs them, and that `bun run test` builds with, must be one the
// project supports: on a Mac, Bun 1.3.11 starts with an empty environment
// behind the wall, and 1.3.12, 1.3.13 and 1.4.0 build executables macOS kills;
// 1.5.0 fails three drills (kb/wiki/decisions/runtime-and-service.md).
let buildChecked = false;
function assertFreshBuild(): void {
  if (buildChecked) return;
  assert.ok(
    Bun.semver.satisfies(Bun.version, pkg.engines.bun),
    `Bun ${Bun.version} is not one this project supports (package.json engines: "${pkg.engines.bun}"); see kb/wiki/decisions/runtime-and-service.md.`,
  );
  assert.ok(existsSync(CLI), `${CLI} is missing; run "bun run build" ("bun run test" builds first).`);
  const sources = Math.max(newestMtime(join(ROOT, 'src')), newestMtime(join(ROOT, 'package.json')));
  assert.ok(
    statSync(CLI).mtimeMs >= sources,
    `${CLI} is older than src/; run "bun run build" ("bun run test" builds first).`,
  );
  buildChecked = true;
}

// The environment is built from scratch: no model keys, agent settings or XDG
// paths leak in from the developer's shell, and HOME is an empty directory.
export async function makeSandbox(): Promise<Sandbox> {
  assertFreshBuild();
  const base = await makeTempDir('vgv-');
  const home = join(base, 'home');
  await mkdir(home);
  const sandbox: Sandbox = {
    base,
    stateDir: join(base, 'state'),
    runtimeDir: join(base, 'run'),
    dbPath: join(base, 'state', 'vigivela.db'),
    env: {
      PATH: `${SIGNED_OUT}:${process.env.PATH ?? '/usr/bin:/bin'}`,
      HOME: home,
      LANG: 'C.UTF-8',
      VIGIVELA_STATE_DIR: join(base, 'state'),
      VIGIVELA_RUNTIME_DIR: join(base, 'run'),
      // No Codex is found, whatever this machine has installed: tests use no coding agent. A drill that
      // needs Codex uses the fixture (VIGIVELA_TEST_EXECUTOR's codexFixture), which never looks for it.
      VIGIVELA_CODEX: join(base, 'no-codex'),
      // No wall is named: a drill runs behind the service's default one
      // unless it asks for another. What that wall needs shown on this
      // machine is listed, as its owner would.
      VIGIVELA_WALL_READ: bridgePrefix().join(':'),
      // The list of all ports takes a Mac about 5 s at each start of a command; test/unit/command-room.test.ts has it.
      VIGIVELA_WALL_PORTS: 'usual',
      // The service of a test serves no page: its port is the owner's own service's.
      VIGIVELA_DASHBOARD: 'off',
    },
  };
  // Runs before the directory is removed (cleanups run in reverse order).
  // A service started by autostart is not ours to hold a handle on; ask it to stop.
  cleanups.push(async () => {
    await runCli(sandbox, base, ['service', 'stop']);
  });
  return sandbox;
}

// An ordinary directory: not inside a Git work tree, no skills, no KB.
export async function makeProject(sandbox: Sandbox, name: string): Promise<string> {
  const dir = join(sandbox.base, name);
  await mkdir(dir, { recursive: true });
  for (const dirOrParent of ancestors(dir)) {
    assert.ok(!existsSync(join(dirOrParent, '.git')), `${dir} must not be inside a Git repository`);
  }
  return dir;
}

function collect(child: ChildProcess): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr?.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`CLI did not finish within ${TIMEOUT_MS} ms. stderr: ${stderr}`));
    }, TIMEOUT_MS);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({
        code,
        stdout,
        stderr,
        json<T>(): T {
          try {
            return JSON.parse(stdout) as T;
          } catch {
            throw new Error(`stdout is not JSON (exit ${code}).\nstdout: ${stdout}\nstderr: ${stderr}`);
          }
        },
      });
    });
  });
}

// Run the real CLI in a fresh process. Autostart is off unless asked for, so a
// test that started a foreground service is sure to talk to that service.
export function runCli(
  sandbox: Sandbox,
  cwd: string,
  args: string[],
  options: { autostart?: boolean } = {},
): Promise<CliResult> {
  const env = { ...sandbox.env, ...(options.autostart ? {} : { VIGIVELA_NO_AUTOSTART: '1' }) };
  const child = spawn(CLI, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  return collect(child);
}

// A Mac has the BSD script(1), which takes the command after the file and
// has no --version.
const BSD_SCRIPT = process.platform === 'darwin';
export const hasScript = BSD_SCRIPT
  ? spawnSync('script', ['-q', '/dev/null', 'true'], { stdio: 'ignore' }).status === 0
  : spawnSync('script', ['--version'], { stdio: 'ignore' }).status === 0;

// Run the CLI inside a pseudo-terminal (util-linux script(1)) so it takes its
// interactive path, with `input` typed ahead in one piece.
export function runInTerminal(sandbox: Sandbox, cwd: string, args: string[], input: string): Promise<CliResult> {
  if (BSD_SCRIPT) {
    // The BSD script(1) wants a pipe on its input (a Node socket pair is
    // refused) and types ^D when its input ends, ahead of input it has not
    // read yet. So a shell feeds it through a pipe and holds that pipe open
    // until script has ended.
    const feed =
      'f=$(mktemp); { printf "%s" "$IN"; while [ ! -s "$f" ]; do sleep 0.05; done; } | ' +
      '{ script -q /dev/null "$@"; s=$?; echo done >"$f"; exit $s; }; s=$?; rm -f "$f"; exit $s';
    const child = spawn('sh', ['-c', feed, 'sh', CLI, ...args], {
      cwd,
      env: { ...sandbox.env, VIGIVELA_NO_AUTOSTART: '1', IN: input },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return collect(child);
  }
  const quote = (s: string): string => `'${s.replaceAll("'", `'\\''`)}'`;
  const command = [CLI, ...args].map(quote).join(' ');
  const child = spawn('script', ['-qec', command, '/dev/null'], {
    cwd,
    env: { ...sandbox.env, VIGIVELA_NO_AUTOSTART: '1' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.end(input);
  return collect(child);
}

// A command in a pseudo-terminal that a test talks to as a person does: it waits for a question to be shown and
// then types the answer. What the terminal shows (the questions and the echo of what is typed) is the transcript.
// Where `hasScript` is false, a drill that needs it is skipped.
export interface TerminalSession {
  // Everything the terminal showed so far.
  transcript(): string;
  // Wait until the pattern is shown after what an earlier wait matched; returns what was shown up to its end.
  waitFor(pattern: RegExp | string, timeoutMs?: number): Promise<string>;
  send(text: string): void;
  // Close the input, wait for the command to end (or end it after a while) and return what it printed.
  end(timeoutMs?: number): Promise<CliResult>;
}

export const canTalk = hasScript;

export function openTerminal(sandbox: Sandbox, cwd: string, args: string[]): TerminalSession {
  assert.ok(canTalk, 'a terminal to talk to needs util-linux script(1)');
  const quote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;
  const command = [CLI, ...args].map(quote).join(' ');
  // The sandbox's PATH may hold nothing but the tools of one drill: script(1) is found on the test's own.
  const script = Bun.which('script') ?? 'script';
  const env = { ...sandbox.env, VIGIVELA_NO_AUTOSTART: '1' };
  // The BSD script(1) of a Mac takes the command after the file and wants a pipe on its input, which Node's socket
  // pair is not: a cat between them gives it one. When the input ends, cat ends, and script types ^D, as a person
  // would; what the test typed before was answered to the question shown, so nothing is waiting behind it.
  const child = BSD_SCRIPT
    ? spawn('/bin/sh', ['-c', 'cat=$1; script=$2; shift 2; "$cat" | "$script" -q /dev/null "$@"', 'sh', Bun.which('cat') ?? '/bin/cat', script, CLI, ...args], { cwd, env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn(script, ['-qec', command, '/dev/null'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  let shown = '';
  let cursor = 0;
  child.stdout.on('data', (chunk: Buffer) => (shown += chunk.toString('utf8')));
  child.stdin.on('error', () => {});
  const closed = new Promise<number | null>((resolve) => child.once('close', (code) => resolve(code)));
  // On a Mac the shell leads a group of its own: killed alone it would leave script and the program behind, for good.
  const kill = (): void => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    if (BSD_SCRIPT && child.pid !== undefined && child.pid > 1) process.kill(-child.pid, 'SIGKILL');
    else child.kill('SIGKILL');
  };
  cleanups.push(async () => kill());
  return {
    transcript: () => shown,
    waitFor: async (pattern, timeoutMs = 15_000) => {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const rest = shown.slice(cursor);
        const found = typeof pattern === 'string' ? (rest.includes(pattern) ? { end: rest.indexOf(pattern) + pattern.length } : null) : (() => {
          const m = pattern.exec(rest);
          return m ? { end: m.index + m[0].length } : null;
        })();
        if (found) {
          cursor += found.end;
          return rest.slice(0, found.end);
        }
        if (Date.now() > deadline) throw new Error(`The terminal did not show ${String(pattern)} within ${timeoutMs} ms. It showed:\n${rest}`);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    },
    send: (text) => void child.stdin.write(text),
    end: async (timeoutMs = 15_000) => {
      child.stdin.end();
      const timer = setTimeout(kill, timeoutMs);
      const code = await closed;
      clearTimeout(timer);
      return {
        code,
        stdout: shown,
        stderr: '',
        json<T>(): T {
          return JSON.parse(shown) as T;
        },
      };
    },
  };
}

// Launch the foreground service and wait for its ready line.
export function startService(sandbox: Sandbox): Promise<ServiceHandle> {
  const child = spawn(CLI, ['service', 'run'], { cwd: sandbox.base, env: sandbox.env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
  const exited = new Promise<number | null>((resolve) => child.once('exit', (code) => resolve(code)));

  return new Promise((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error(`service not ready within ${TIMEOUT_MS} ms. stderr: ${stderr}`));
    }, TIMEOUT_MS);
    const earlyExit = (code: number | null): void => {
      clearTimeout(timer);
      reject(new Error(`service exited with ${code} before it was ready. stderr: ${stderr}`));
    };
    child.once('exit', earlyExit);
    let ready = false;
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (ready || !stdout.includes('"event":"ready"')) return;
      ready = true;
      clearTimeout(timer);
      child.off('exit', earlyExit);
      let stopped = false;
      const handle: ServiceHandle = {
        pid: child.pid ?? -1,
        log: () => stderr,
        out: () => stdout,
        exited,
        stop: async () => {
          if (stopped) return exited;
          stopped = true;
          child.kill('SIGTERM');
          return exited;
        },
        kill: async () => {
          stopped = true;
          child.kill('SIGKILL');
          await exited;
        },
      };
      cleanups.push(async () => {
        await handle.stop();
      });
      resolve(handle);
    });
  });
}

// Run a read-only query on the service database, to check what the CLI cannot show. A service that is closing its
// database holds a lock for a moment after `service stop` answers, so the read waits for the lock, up to 5 seconds,
// instead of failing on SQLITE_BUSY.
export function queryDb<T>(sandbox: Sandbox, sql: string, ...params: (string | number)[]): T[] {
  const db = new Database(sandbox.dbPath, { readonly: true });
  try {
    db.exec('PRAGMA busy_timeout = 5000');
    return db.query<T, (string | number)[]>(sql).all(...params);
  } finally {
    db.close();
  }
}

// Poll until check() returns a value, or fail after timeoutMs.
export async function waitFor<T>(what: string, check: () => Promise<T | undefined>, timeoutMs = 15_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  while (Date.now() < deadline) {
    try {
      const value = await check();
      if (value !== undefined) return value;
    } catch (error) {
      last = error;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out after ${timeoutMs} ms waiting for ${what}.${last ? ` Last error: ${String(last)}` : ''}`);
}

// Write a scripted test executor and enable it for services started from now on.
export async function useScript(sandbox: Sandbox, script: unknown): Promise<string> {
  const path = join(sandbox.base, 'executor-script.json');
  await Bun.write(path, JSON.stringify(script, null, 2));
  sandbox.env.VIGIVELA_TEST_EXECUTOR = path;
  return path;
}

// Read the service database directly, to check what the CLI cannot show.
export function countRows(sandbox: Sandbox, table: 'projects' | 'orders' | 'project_sources'): number {
  const db = new Database(sandbox.dbPath, { readonly: true });
  try {
    return db.query<{ n: number }, []>(`SELECT count(*) AS n FROM ${table}`).get()?.n ?? 0;
  } finally {
    db.close();
  }
}

// One that has exited and is not yet waited for by its parent still answers signal 0: it is not alive.
export function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    if (process.platform === 'linux') return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  } catch {
    return false;
  }
  const state = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
  return state !== '' && !state.startsWith('Z');
}
