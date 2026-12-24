// The launch policy for the pinned first-party local Codex CLI. No native
// launcher is selected until the owner has accepted the remaining live gates.
import { chmodSync, constants, lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, type Stats } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path';
import type { CodexLoginGrant } from '../core/contracts.ts';
import { detectWall, findProgram, isExecutableFile, realPath, SYSTEM_DIRS, within, type Wall, type WallNeeds, type WalledCommand } from '../engine/wall.ts';
import { RENEWAL_CLOSE_SERVICES } from './claude-code.ts';
import { CODEX_AUTH_ARGS, CODEX_LOGIN_PENDING, codexLoginEnvironment } from './codex-login.ts';
import { codexTooOld } from './codex-protocol.ts';
import { startChild, stopGroup, type StartedChild } from './process.ts';

// Released on 2026-12-23 after the live qualification passed on Linux and macOS
// (tasks/2026-12-23-codex-live-qualification/todo.md). Tests reach a closed gate
// by passing `released: false`; there is deliberately no runtime environment
// variable that overrides it.
export const CODEX_NATIVE_RELEASED: boolean = true;
export type CodexOperation = 'login' | 'account' | 'inference' | 'logout';
export interface CodexLaunchPolicy {
  kind: 'native' | 'fixture';
  program: string;
  version: string;
  read: readonly string[];
  release: () => void;
}

// The program the service would start as Codex CLI: the one VIGIVELA_CODEX names, else "codex" on the service's PATH.
// A reason is a sentence a person can act on; it names no directory, since it is kept on an order that waits.
export const CODEX_NOT_ON_PATH = 'Codex CLI (the program "codex") is not on the PATH of the service. If it is installed, stop the service ("vigivela service stop") and run vigivela again from a shell where "codex --version" works, or name the program with VIGIVELA_CODEX.';
export function findCodexProgram(env: NodeJS.ProcessEnv): { ok: true; program: string } | { ok: false; reason: string } {
  const named = env.VIGIVELA_CODEX;
  if (named !== undefined && named !== '') {
    return isAbsolute(named) && isExecutableFile(named) ? { ok: true, program: named }
      : { ok: false, reason: 'VIGIVELA_CODEX names a path that is not a program the service can start.' };
  }
  const found = findProgram('codex', env.PATH);
  return found === null ? { ok: false, reason: CODEX_NOT_ON_PATH } : { ok: true, program: found };
}

// Tells one Codex program from another without starting it: an update puts another file behind the name, or writes it anew.
export function codexProgramMark(env: NodeJS.ProcessEnv): string {
  const found = findCodexProgram(env);
  if (!found.ok) return found.reason;
  try {
    const program = realpathSync(found.program);
    const { ino, size, mtimeMs } = statSync(program);
    return [program, ino, size, mtimeMs].join('\n');
  } catch { return ''; }
}

// The longest reason of a failed preparation that is kept; it reaches logs, setup and an order's waiting reason.
const PROBLEM_LIMIT = 400;
const STOPPING = 'The service is stopping.';
// How long the copy may take to answer its version check. A Mac took 3.2 s over the first run of a new copy (2026-12-23).
const VERSION_CHECK_MS = 30_000;

// Owns the policy now in force. Preparing happens once; asking again helps
// only while none is held (a failed first try, typically before a wall was in
// force). A held policy is kept and never staged twice. While none is held, it
// tells why: the release gate is closed, or the reason the last try failed.
// The service prepares while it already works (a Mac takes seconds over the
// first run of the copy), so whatever needs Codex waits for `settled` first.
export class CodexPolicyHolder {
  private held: CodexLaunchPolicy | null = null;
  private pending: Promise<CodexLaunchPolicy | null> | null = null;
  private failure: string | null = null;
  // The mark of the program the last preparation was for.
  private tried = '';
  private readonly fixture: CodexLaunchPolicy | null;
  private readonly native: (signal: AbortSignal) => Promise<CodexLaunchPolicy>;
  private readonly stopped = new AbortController();
  private readonly released: boolean;
  private readonly mark: () => string;
  constructor(fixture: CodexLaunchPolicy | null, native: (signal: AbortSignal) => Promise<CodexLaunchPolicy>, released: boolean = CODEX_NATIVE_RELEASED, mark: () => string = () => '') {
    this.fixture = fixture;
    this.native = native;
    this.released = released;
    this.mark = mark;
  }
  get current(): CodexLaunchPolicy | null { return this.held; }
  // The gate is closed (`released` false, as tests pass it) and no test fixture stands in.
  get closed(): boolean { return this.fixture === null && !this.released; }
  // Why no policy is held, or null while one is.
  get problem(): string | null {
    if (this.held) return null;
    if (this.closed) return CODEX_LOGIN_PENDING;
    return this.failure ?? 'The Codex executable has not been prepared yet.';
  }
  // Rejects when the preparation fails; nothing is then held, and the reason is kept.
  prepare(): Promise<CodexLaunchPolicy | null> {
    if (this.held) return Promise.resolve(this.held);
    if (this.stopped.signal.aborted) return Promise.reject(new Error(STOPPING));
    if (!this.pending) this.tried = this.mark();
    this.pending ??= (this.fixture ? Promise.resolve(this.fixture) : this.released ? this.native(this.stopped.signal) : Promise.resolve(null))
      .then(policy => { this.held = policy; this.failure = null; return policy; }, (error: unknown) => {
        // Vigivela's own sentences name no directory; a system error's message names paths, so only its code is kept.
        const code = error instanceof Error ? (error as NodeJS.ErrnoException).code : undefined;
        const reason = typeof code === 'string' && /^[A-Z0-9_]{1,32}$/.test(code) ? `The Codex executable could not be staged (${code}).`
          : error instanceof Error && error.message.trim() !== '' ? error.message.trim() : 'The Codex executable could not be prepared.';
        this.failure = reason.length > PROBLEM_LIMIT ? `${reason.slice(0, PROBLEM_LIMIT - 1)}…` : reason;
        throw error;
      })
      .finally(() => { this.pending = null; });
    return this.pending;
  }
  // Waits for a preparation under way, however it ends; returns at once when none is.
  async settled(): Promise<void> {
    await this.pending?.catch(() => {});
  }
  // As `settled`, and where the last preparation failed for a program that is another one by now (its owner updated it), one
  // for that is made first. A policy that is held stays: calls run on it until the service stops.
  async refreshed(): Promise<void> {
    await this.settled();
    if (this.held === null && this.failure !== null && !this.stopped.signal.aborted && this.mark() !== this.tried) await this.prepare().catch(() => {});
  }
  // Breaks off a preparation under way and starts none again. A held policy stays until `release`: calls may still run on it.
  async stop(): Promise<void> {
    this.stopped.abort();
    await this.settled();
  }
  release(): void {
    const policy = this.held;
    this.held = null;
    policy?.release();
  }
}

export function codexOwnerPaths(env: NodeJS.ProcessEnv): string[] {
  const paths = [join(env.HOME || homedir(), '.codex')];
  if (env.CODEX_HOME) paths.push(resolve(env.CODEX_HOME));
  return [...new Set(paths.map(realPath))];
}

const SYSTEM_CA = '/private/etc/ssl/cert.pem';
export function trustedSystemCa(stat: Pick<Stats, 'uid' | 'mode' | 'isFile'>): boolean {
  return stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0;
}

// Login and revocation use the OAuth issuer. The account and inference
// processes also need the ChatGPT backend; either may refresh managed auth.
const nativeHosts: Readonly<Record<CodexOperation, readonly string[]>> = {
  login: ['auth.openai.com'],
  account: ['auth.openai.com', 'chatgpt.com'],
  inference: ['auth.openai.com', 'chatgpt.com'],
  logout: ['auth.openai.com'],
};

export function codexOperationPlan(policy: Pick<CodexLaunchPolicy, 'kind' | 'read'>, dir: string, operation: CodexOperation): { needs: WallNeeds; environment: Record<string, string> } {
  const environment: Record<string, string> = { CODEX_HOME: dir };
  const read = [...policy.read, dir];
  const inherit = ['CODEX_HOME'];
  if (policy.kind === 'native' && process.platform === 'darwin') {
    if (!trustedSystemCa(lstatSync(SYSTEM_CA))) throw new Error('The trusted macOS system CA bundle is unavailable.');
    environment.SSL_CERT_FILE = SYSTEM_CA;
    read.push(SYSTEM_CA);
    inherit.push('SSL_CERT_FILE');
  }
  return {
    needs: { hosts: policy.kind === 'native' ? [...nativeHosts[operation]] : [], read, write: [dir], inherit,
      closeServices: RENEWAL_CLOSE_SERVICES, refuseKeychainWrites: true },
    environment,
  };
}

// Use a service-lifetime private executable snapshot, independent of every
// login. The standalone installation can live beneath a protected .codex
// path. Copy only the executable, version-check the copy in an offline wall,
// and never let an executor write it. An unsupported installation fails shut.
// Neither the copy nor the check holds the service's thread, and `signal`
// breaks the preparation off with nothing left of it.
export async function stageNativeCodexPolicy(source: string, hidden: readonly string[], wall: Wall, signal: AbortSignal = new AbortController().signal): Promise<CodexLaunchPolicy> {
  if (wall.containment.mode !== 'srt') throw new Error('Codex requires the sandbox runtime wall.');
  const native = realpathSync(source);
  if (!isExecutableFile(native)) throw new Error('The Codex executable is unavailable.');
  const root = realpathSync(mkdtempSync(join(realpathSync('/tmp'), 'vgv-codex-program-')));
  const release = (): void => rmSync(root, { recursive: true, force: true });
  try {
    if (hidden.some(path => within(root, realPath(path)))) throw new Error('The Codex program would be staged inside a protected directory.');
    const program = join(root, 'codex');
    const empty = join(root, 'empty');
    mkdirSync(empty, { mode: 0o700 });
    await copyFile(native, program, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
    chmodSync(program, 0o500);
    if (signal.aborted) throw new Error(STOPPING);
    const env = codexLoginEnvironment({ PATH: process.env.PATH, HOME: empty }, empty);
    const wrapped = await wall.wrap([program, '--version'], { root: empty, source: empty, writable: false }, env,
      { hosts: [], read: [program], inherit: ['CODEX_HOME'], closeServices: RENEWAL_CLOSE_SERVICES, refuseKeychainWrites: true });
    try {
      const answer = await versionAnswer(wrapped, signal);
      // The answer comes from the program: only a plain version number is repeated.
      const version = /^codex-cli (\d{1,6}\.\d{1,6}\.\d{1,6}(?:-[\w.-]{1,24})?)$/.exec(answer ?? '')?.[1];
      if (version === undefined) throw new Error('Codex CLI did not say its version when asked for it.');
      const old = codexTooOld(version);
      if (old !== null) throw new Error(old);
      return { kind: 'native', program, version, read: [program], release };
    } finally { wrapped.release(); }
  } catch (error) {
    release();
    throw error;
  }
}

// What the program answered on its standard output, or null when it failed.
async function versionAnswer(wrapped: WalledCommand, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted) throw new Error(STOPPING);
  let answer = '';
  let late = false;
  const child = startChild(wrapped.argv, { cwd: wrapped.cwd, env: wrapped.env, label: wrapped.label, onLine: line => { if (answer.length < 4096) answer += `${line}\n`; } }, new Date().toISOString());
  const end = (): void => void stopGroup(child.record, 0);
  const timer = setTimeout(() => { late = true; end(); }, VERSION_CHECK_MS);
  signal.addEventListener('abort', end, { once: true });
  try {
    const { code } = await child.exited;
    if (signal.aborted) throw new Error(STOPPING);
    if (late) throw new Error(`Codex CLI did not answer its version check within ${VERSION_CHECK_MS / 1000} s.`);
    return code === 0 ? answer.trim() : null;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', end);
    const gone = await stopGroup(child.record, 0);
    child.release();
    if (!gone) throw new Error('The version check of Codex could not be stopped.');
  }
}

// The bridge may be a package-manager wrapper with sibling programs and
// libraries. Reuse only its own installation directory already approved for
// the running service wall. System-installed bridges need no extra grant.
export function loginBridgeRead(program: string, approved: readonly string[]): string[] {
  const actual = realPath(program);
  if (SYSTEM_DIRS.some(path => within(actual, realPath(path)))) return [];
  const covering = approved.map(realPath).filter(path => within(actual, path)).sort((a, b) => b.length - a.length);
  const permitted = covering[0];
  if (!permitted) throw new Error('The sandbox runtime bridge is outside the approved wall directories.');
  const cellar = actual.indexOf('/Cellar/');
  const prefix = cellar > 0 ? actual.slice(0, cellar) : dirname(dirname(actual));
  return [within(prefix, permitted) ? prefix : permitted];
}

export function codexLoginBridgeRead(path: string | undefined, approved: readonly string[]): string[] {
  if (process.platform !== 'linux') return [];
  const roots = [...SYSTEM_DIRS, ...approved].map(realPath);
  const bridge = findProgram('socat', path, file => roots.some(root => within(realPath(file), root)));
  if (bridge === null) throw new Error('The sandbox runtime bridge is unavailable in the approved wall directories.');
  return loginBridgeRead(bridge, approved);
}

// Device authorization is done in the owner's CLI, using a separate scoped
// SRT instance; the service holds the candidate reservation throughout. The
// login has no project view and receives only the candidate grant, never the
// service socket, existing grant, or the owner's agent configuration.
export async function runCodexDeviceLogin(program: string, dir: string, grant: CodexLoginGrant, env: NodeJS.ProcessEnv): Promise<boolean> {
  const root = realpathSync(mkdtempSync(join(realpathSync('/tmp'), 'vgv-codex-sign-in-')));
  const empty = join(root, 'empty');
  mkdirSync(empty, { mode: 0o700 });
  let wall: Wall | undefined;
  let wrapped: WalledCommand | undefined;
  let child: StartedChild | undefined;
  let interrupted = false;
  let succeeded = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stage = 'initialize its sandbox';
  const interrupt = (): void => { interrupted = true; if (child) void stopGroup(child.record, 0); };
  process.on('SIGINT', interrupt);
  try {
    const hidden = [...grant.hidden, ...codexOwnerPaths(env), join(env.HOME || homedir(), '.claude')];
    wall = await detectWall({ mode: 'srt', read: grant.bridgeRead.join(delimiter), hidden, path: env.PATH, helperDir: join(root, 'wall'), log: message => process.stderr.write(`${message}\n`) });
    if (interrupted) return false;
    if (wall.containment.mode !== 'srt') throw new Error(wall.containment.detail ?? 'Sandbox runtime unavailable.');
    stage = 'construct its scoped login wall';
    const plan = codexOperationPlan(grant, dir, 'login');
    wrapped = await wall.wrap([program, ...CODEX_AUTH_ARGS, 'login', '--device-auth'], { root: empty, source: empty, writable: false },
      { ...codexLoginEnvironment(env, dir), ...plan.environment }, plan.needs);
    if (interrupted) return false;
    stage = 'start the scoped login process';
    child = startChild(wrapped.argv, { cwd: wrapped.cwd, env: wrapped.env, onOutput: chunk => process.stdout.write(chunk) }, new Date().toISOString());
    // The official device authorization is bounded to fifteen minutes.
    timer = setTimeout(interrupt, 15 * 60_000);
    const exit = await child.exited;
    succeeded = exit.code === 0 && !interrupted;
  } catch (error) {
    process.stderr.write(`Codex sign-in could not ${stage}: ${error instanceof Error ? error.message : 'unknown error'}\n`);
  } finally {
    if (timer) clearTimeout(timer);
    process.off('SIGINT', interrupt);
    if (child) {
      if (!(await stopGroup(child.record, 0))) succeeded = false;
      child.release();
    }
    wrapped?.release();
    try { await wall?.close(); } finally { rmSync(root, { recursive: true, force: true }); }
  }
  return succeeded;
}
