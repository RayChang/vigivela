// The service client shared by every interface: one request per connection over the Unix socket (protocol 2, a line of
// JSON each way), plus discovery and autostart of the per-user service. A service of protocol 1 speaks HTTP: this client
// names it older, and stops it the way a client of protocol 1 did.
import { spawn, type ChildProcess } from 'node:child_process';
import { userInfo } from 'node:os';
import { accessSync, closeSync, constants as fsConstants, lstatSync, openSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import type { Socket } from 'bun';
import { EXIT, isErrorCode, VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import { readServiceAddress } from '../core/service-address.ts';
import {
  CALLER_HEADER,
  CALLER_WORD,
  CONTROL_HEADER,
  CONTROL_SCHEME,
  INTERFACE_HEADER,
  PROTOCOL_VERSION,
  SERVICE_NAME,
  type Answer,
  type HealthResult,
  type Interface,
  type RequestLine,
  type RpcMethod,
} from '../core/protocol.ts';
import { selfCommand, VERSION } from '../core/version.ts';

// Nothing listens on the socket: the caller may start a service.
export class ServiceUnreachable extends Error {
  constructor(socketPath: string, cause: string) {
    super(`No service answers at ${socketPath} (${cause}).`);
    this.name = 'ServiceUnreachable';
  }
}

// Bun reports a missing socket file and a socket nobody listens on alike.
const UNREACHABLE_CODES = new Set(['FailedToOpenSocket', 'ENOENT', 'ECONNREFUSED', 'ConnectionRefused']);

// Bun also reports a connection the kernel refused for want of permission with one of those codes: ENOENT from
// Bun.connect on Linux (Bun 1.3.11), FailedToOpenSocket from fetch. Taken for "no service here", it makes the client
// start a service of its own beside the one it may not reach. So the path is looked at before: a path this process may
// not look at, or a socket it may not write to, is a service it may not reach. A socket it may write to and still not
// connect to is taken for one left by a service that ended, which a new service replaces. The Mac wall's refusal is
// such a case (Bun 1.4.5 reports it as ENOENT, and the path looks reachable): the client behind it tries to start a
// service, and the wall stops that at the state directory.
function unreachable(socketPath: string, code: string): Error {
  try {
    lstatSync(socketPath);
  } catch (error) {
    const looked = (error as NodeJS.ErrnoException).code;
    if (looked === 'ENOENT' || looked === 'ENOTDIR') return new ServiceUnreachable(socketPath, code);
    return new VigivelaError('service_unavailable', `This process may not reach the service at ${socketPath} (${looked ?? 'unknown'}).`);
  }
  try {
    accessSync(socketPath, fsConstants.W_OK);
  } catch (error) {
    // A link to nothing: no socket after all.
    const looked = (error as NodeJS.ErrnoException).code;
    if (looked === 'ENOENT' || looked === 'ENOTDIR') return new ServiceUnreachable(socketPath, code);
    return new VigivelaError('service_unavailable', `There is a socket at ${socketPath}, but this process may not connect to it.`);
  }
  return new ServiceUnreachable(socketPath, code);
}

// What an interface presents with a request made for a person: its name and
// the control token of the running service (service/control.ts).
export interface Sender {
  via: Interface;
  token: string | null;
}

// The token of the running service. Null when the file is missing or cannot
// be read: the request then goes without one, and the service refuses
// whatever needs it. Read it only after connect() has verified the service.
export function readControlToken(paths: VigivelaPaths): string | null {
  try {
    const token = readFileSync(paths.tokenPath, 'utf8').trim();
    return token === '' ? null : token;
  } catch {
    return null;
  }
}

// What this client says of itself with each act (the request's `caller`): the account it runs as, the program and its
// version, its process, whether it reads from a terminal, whether it runs in an SSH session (not from where), and the
// session of a coding agent it was started in. The service records it as reported (src/store/journal.ts), with the interface the request named, beside the process the
// kernel names.
export function callerRecord(): Record<string, unknown> {
  let user: string | null = null;
  try {
    user = userInfo().username;
  } catch {
    // An account without a name: the user ID says who.
  }
  return {
    user,
    uid: process.getuid?.() ?? null,
    program: 'vigivela',
    version: VERSION,
    pid: process.pid,
    terminal: process.stdin.isTTY === true,
    ssh: Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY),
    ...agentSession(process.env),
  };
}

// The coding agent whose session this command was started in, by the variables the agents set for the commands they run.
// One the owner types there themselves (Claude Code's "!") looks the same, so it says where, and not who.
export function agentSession(env: NodeJS.ProcessEnv): { agent?: string; session?: string } {
  const [agent, session] = env.CLAUDECODE ? ['claude-code', env.CLAUDE_CODE_SESSION_ID] : env.CODEX_THREAD_ID ? ['codex-cli', env.CODEX_THREAD_ID] : [];
  if (agent === undefined) return {};
  return { agent, ...(session !== undefined && CALLER_WORD.test(session) ? { session } : {}) };
}

// The service at the socket is of an older version, which speaks HTTP (protocol 1).
const olderService = (health?: Pick<HealthResult, 'version' | 'protocolVersion'>): VigivelaError =>
  new VigivelaError(
    'service_mismatch',
    `The running service${health ? ` (version ${health.version}, protocol ${health.protocolVersion})` : ''} is of an older version than this client, which needs protocol ${PROTOCOL_VERSION}. Stop it with "vigivela service stop"; the next command starts this version.`,
  );

// One connection: write the line, read what comes back until the service closes it. The whole of it, as text.
function exchange(socketPath: string, line: string, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const out = Buffer.from(line, 'utf8');
    const chunks: Buffer[] = [];
    let sent = 0;
    let socket: Socket<undefined> | undefined;
    let settled = false;
    const settle = (end: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      end();
    };
    const limit = setTimeout(() => {
      // Settled first: the end of the connection is told at once, and would be taken for an answer that never came.
      settle(() => reject(new VigivelaError('service_unavailable', `The service did not answer within ${timeoutMs} ms.`)));
      socket?.terminate();
    }, timeoutMs);
    const send = (s: Socket<undefined>): void => {
      while (sent < out.length) {
        const n = s.write(out.subarray(sent));
        if (n <= 0) return;
        sent += n;
      }
    };
    const failed = (error: unknown): void => {
      const { code } = error as { code?: string };
      settle(() => reject(code !== undefined && UNREACHABLE_CODES.has(code) ? unreachable(socketPath, code) : error));
    };
    Bun.connect({
      unix: socketPath,
      socket: {
        open(s) {
          socket = s;
          // Connected only after the time limit had passed: nothing is sent.
          if (settled) s.terminate();
          else send(s);
        },
        drain: send,
        data(_s, chunk) {
          chunks.push(Buffer.from(chunk));
        },
        close() {
          settle(() => resolve(Buffer.concat(chunks).toString('utf8')));
        },
        error(_s, error) {
          // An answer that came whole stands, whatever the connection did after it.
          const text = Buffer.concat(chunks).toString('utf8');
          settle(() => (text.includes('\n') ? resolve(text) : reject(error)));
        },
        connectError(_s, error) {
          failed(error);
        },
      },
    }).catch(failed);
  });
}

// A request of protocol 1, as a client of that version sent it: POST /rpc/<method> over HTTP, with the token and the
// interface in headers. Only what stops an older service is sent so: its health and its shutdown.
async function olderRequest<T>(socketPath: string, method: 'health' | 'shutdown', timeoutMs: number, sender?: Sender): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (sender) {
    headers[INTERFACE_HEADER] = sender.via;
    if (sender.token !== null) headers[CONTROL_HEADER] = `${CONTROL_SCHEME}${sender.token}`;
    headers[CALLER_HEADER] = JSON.stringify(callerRecord());
  }
  let res: Response;
  try {
    res = await fetch(`http://localhost/rpc/${method}`, { unix: socketPath, method: 'POST', headers, body: '{}', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    const { code, name } = error as { code?: string; name?: string };
    if (code !== undefined && UNREACHABLE_CODES.has(code)) throw unreachable(socketPath, code);
    if (name === 'TimeoutError') throw new VigivelaError('service_unavailable', `The service did not answer within ${timeoutMs} ms.`);
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new VigivelaError('service_mismatch', `The process at ${socketPath} did not answer with JSON.`);
  }
  if (res.ok) return parsed as T;
  const error = (parsed as { error?: { code?: unknown; message?: unknown } }).error;
  throw new VigivelaError(isErrorCode(error?.code) ? error.code : 'internal', typeof error?.message === 'string' ? error.message : `The service answered HTTP ${res.status}.`);
}

export async function rpc<T>(socketPath: string, method: RpcMethod, params: unknown, timeoutMs = 30_000, sender?: Sender): Promise<T> {
  const request: RequestLine = {
    protocol: PROTOCOL_VERSION,
    method,
    interface: sender?.via ?? null,
    token: sender?.token ?? null,
    caller: sender ? callerRecord() : null,
    params: params ?? {},
  };
  const text = await exchange(socketPath, `${JSON.stringify(request)}\n`, timeoutMs);
  if (text.startsWith('HTTP/')) {
    // A service of protocol 1: it can say what it is, and be stopped, as a client of that version asked it.
    if (method === 'health' || method === 'shutdown') return olderRequest<T>(socketPath, method, timeoutMs, sender);
    throw olderService();
  }
  if (text === '') throw new VigivelaError('service_unavailable', 'The service closed the connection without an answer.');
  const end = text.indexOf('\n');
  let answer: Answer;
  try {
    answer = JSON.parse(end < 0 ? text : text.slice(0, end)) as Answer;
  } catch {
    throw new VigivelaError('service_mismatch', `The process at ${socketPath} did not answer with a line of JSON.`);
  }
  if (answer?.ok === true) return answer.result as T;
  const error = (answer as { error?: { code?: unknown; message?: unknown; details?: unknown } } | null)?.error;
  if (error === undefined) throw new VigivelaError('service_mismatch', `The process at ${socketPath} did not answer as a vigivela service does.`);
  throw new VigivelaError(
    isErrorCode(error.code) ? error.code : 'internal',
    typeof error.message === 'string' ? error.message : `The service refused the request (${String(error.code)}).`,
    typeof error.details === 'object' && error.details !== null ? (error.details as Record<string, unknown>) : undefined,
  );
}

// Accept only a vigivela service that uses the state directory this client expects; anything else would read or write
// the wrong data.
function verifyIdentity(health: HealthResult, paths: VigivelaPaths): HealthResult {
  if (health?.service !== SERVICE_NAME) {
    throw new VigivelaError('service_mismatch', `The process at ${paths.socketPath} is not a vigivela service.`);
  }
  if (health.stateDir !== paths.stateDir) {
    throw new VigivelaError(
      'service_mismatch',
      `The service at ${paths.socketPath} uses state directory ${health.stateDir}, but this client expects ${paths.stateDir}.`,
    );
  }
  return health;
}

// Accept only a vigivela service that speaks this protocol and uses the state
// directory this client expects; anything else would read or write the wrong data.
export function verifyHealth(health: HealthResult, paths: VigivelaPaths): HealthResult {
  verifyIdentity(health, paths);
  if (health.protocolVersion < PROTOCOL_VERSION) throw olderService(health);
  if (health.protocolVersion !== PROTOCOL_VERSION) {
    throw new VigivelaError(
      'service_mismatch',
      `The running service (version ${health.version}) speaks protocol ${health.protocolVersion}; this client needs ${PROTOCOL_VERSION}. Restart it with "vigivela service stop".`,
    );
  }
  return health;
}

// The service that answers at the socket, or undefined where none does. A service of an older protocol is returned as
// it is, so that `vigivela service status` shows it and `vigivela service stop` can stop it; connect() refuses it. One of
// a newer protocol is refused here, as before.
// Where none answers at this client's own place, the service may have been started in another environment: it is looked
// for where it wrote that it listens. Found there, `paths` names that socket from then on, so that the requests that
// follow go to it.
// `timeoutMs`: how long one that listens is waited for, where the caller has a limit of its own.
export async function probe(paths: VigivelaPaths, timeoutMs?: number): Promise<HealthResult | undefined> {
  const accepted = (health: HealthResult, at: VigivelaPaths): HealthResult => (health?.protocolVersion < PROTOCOL_VERSION ? verifyIdentity(health, at) : verifyHealth(health, at));
  const here = await healthAt(paths.socketPath, timeoutMs);
  if (here !== undefined) return accepted(here, paths);
  const address = readServiceAddress(paths.addressPath);
  if (address === null || address.socketPath === paths.socketPath) return undefined;
  const there = await healthAt(address.socketPath, timeoutMs);
  // Left by a service that was killed, and another program or a service of other data has the place now.
  if (there?.service !== SERVICE_NAME || there.stateDir !== paths.stateDir) return undefined;
  paths.socketPath = address.socketPath;
  return accepted(there, paths);
}

// Nothing listening is told at once. What listens and is slow to answer is a busy machine, and is waited for as with any request.
async function healthAt(socketPath: string, timeoutMs?: number): Promise<HealthResult | undefined> {
  try {
    return await rpc<HealthResult>(socketPath, 'health', {}, timeoutMs);
  } catch (error) {
    if (error instanceof ServiceUnreachable) return undefined;
    throw error;
  }
}

export interface ConnectOptions {
  paths: VigivelaPaths;
  autostart: boolean;
  startTimeoutMs?: number;
}

function spawnService(paths: VigivelaPaths): ChildProcess {
  ensurePrivateDir(paths.stateDir);
  const logFd = openSync(paths.logPath, 'a', 0o600);
  try {
    const [command, ...args] = selfCommand();
    const child = spawn(command!, [...args, 'service', 'run'], {
      detached: true,
      stdio: ['ignore', logFd, logFd],
      env: process.env,
    });
    child.unref();
    return child;
  } finally {
    closeSync(logFd);
  }
}

// What a service that listens is given to answer, however little is left of the time to wait for it.
export const LEAST_WAIT_MS = 2000;

// How long after a start that met the lock the next one is tried.
const LOCK_RETRY_MS = 500;

// Why no service answered in time, though one was started. `locked`: a start met the lock, so there is a service.
export function notStarted(paths: VigivelaPaths, locked: boolean, timeoutMs: number): VigivelaError {
  const holder = locked ? readServiceAddress(paths.addressPath) : null;
  return new VigivelaError(
    'service_unavailable',
    !locked
      ? `The service did not start within ${timeoutMs} ms. See ${paths.logPath}.`
      : holder !== null
        ? `A Vigivela service is running (process ${holder.pid}), but it does not answer at ${holder.socketPath}. See ${paths.logPath}.`
        : `A Vigivela service is running with the data in ${paths.stateDir}, but not at ${paths.socketPath}, where this command looks for it. It was probably started with another XDG_RUNTIME_DIR or VIGIVELA_RUNTIME_DIR. The last line with "listening on" in ${paths.logPath} names its process: end that process, and the next command starts the service here.`,
  );
}

// Find the running service, or start one and wait until it answers. When two
// clients start services at once, the loser exits with code 7 and both clients
// end up talking to the winner. A service that is stopping holds the lock for a
// moment after it stopped to answer, so a start that met the lock is tried again.
export async function connect(options: ConnectOptions): Promise<HealthResult> {
  const { paths } = options;
  const running = await probe(paths);
  // An older service answers, and is named so, with what to do.
  if (running) return verifyHealth(running, paths);
  if (!options.autostart) {
    throw new VigivelaError(
      'service_unavailable',
      `No vigivela service answers at ${paths.socketPath}. Start one with "vigivela service run", or unset VIGIVELA_NO_AUTOSTART.`,
    );
  }

  let exitCode: number | null = null;
  let endedAt = 0;
  let locked = false;
  const start = (): void => {
    exitCode = null;
    spawnService(paths).once('exit', (code, signal) => {
      exitCode = code ?? (signal ? 128 : 1);
      endedAt = Date.now();
      locked ||= exitCode === EXIT.alreadyRunning;
    });
  };
  start();

  const timeoutMs = options.startTimeoutMs ?? 10_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const health = await probe(paths, Math.max(deadline - Date.now(), LEAST_WAIT_MS));
    if (health) return verifyHealth(health, paths);
    if (exitCode !== null && exitCode !== EXIT.alreadyRunning) {
      throw new VigivelaError(
        'service_unavailable',
        `The service exited with code ${exitCode} while starting. See ${paths.logPath}.`,
      );
    }
    if (exitCode !== null && Date.now() - endedAt >= LOCK_RETRY_MS) start();
    await delay(50);
  }
  throw notStarted(paths, locked, timeoutMs);
}
