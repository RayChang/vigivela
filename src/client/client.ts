// The service client shared by every interface: one RPC call per request over
// the Unix socket, plus discovery and autostart of the per-user service.
import { spawn, type ChildProcess } from 'node:child_process';
import { userInfo } from 'node:os';
import { closeSync, openSync, readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { EXIT, isErrorCode, VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import {
  CALLER_HEADER,
  CONTROL_HEADER,
  CONTROL_SCHEME,
  INTERFACE_HEADER,
  MAX_BODY_BYTES,
  PROTOCOL_VERSION,
  SERVICE_NAME,
  type HealthResult,
  type Interface,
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

// What this client says of itself with each act (the x-vigivela-caller header): the account it runs as, the program and
// its version, its process, whether it reads from a terminal and whether it runs in an SSH session (not from where).
// The service records it as reported (src/store/journal.ts), with the interface the request named.
export function callerHeader(): string {
  let user: string | null = null;
  try {
    user = userInfo().username;
  } catch {
    // An account without a name: the user ID says who.
  }
  return JSON.stringify({
    user,
    uid: process.getuid?.() ?? null,
    program: 'vigivela',
    version: VERSION,
    pid: process.pid,
    terminal: process.stdin.isTTY === true,
    ssh: Boolean(process.env.SSH_CONNECTION || process.env.SSH_TTY),
  });
}

export async function rpc<T>(socketPath: string, method: RpcMethod, params: unknown, timeoutMs = 30_000, sender?: Sender): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (sender) {
    headers[INTERFACE_HEADER] = sender.via;
    if (sender.token !== null) headers[CONTROL_HEADER] = `${CONTROL_SCHEME}${sender.token}`;
    headers[CALLER_HEADER] = callerHeader();
  }
  let res: Response;
  try {
    res = await fetch(`http://localhost/rpc/${method}`, {
      unix: socketPath,
      method: 'POST',
      headers,
      body: JSON.stringify(params ?? {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    const { code, name } = error as { code?: string; name?: string };
    if (code !== undefined && UNREACHABLE_CODES.has(code)) throw new ServiceUnreachable(socketPath, code);
    if (name === 'TimeoutError') {
      throw new VigivelaError('service_unavailable', `The service did not answer within ${timeoutMs} ms.`);
    }
    throw error;
  }

  if (res.status === 413) {
    throw new VigivelaError('invalid_request', `The request is larger than the service accepts (${MAX_BODY_BYTES} bytes).`);
  }
  let parsed: unknown;
  try {
    parsed = await res.json();
  } catch {
    throw new VigivelaError('service_mismatch', `The process at ${socketPath} did not answer with JSON.`);
  }
  if (res.ok) return parsed as T;
  const error = (parsed as { error?: { code?: unknown; message?: unknown; details?: unknown } }).error;
  throw new VigivelaError(
    isErrorCode(error?.code) ? error.code : 'internal',
    typeof error?.message === 'string' ? error.message : `The service answered HTTP ${res.status}.`,
    typeof error?.details === 'object' && error.details !== null
      ? (error.details as Record<string, unknown>)
      : undefined,
  );
}

// Accept only a vigivela service that speaks this protocol and uses the state
// directory this client expects; anything else would read or write the wrong data.
export function verifyHealth(health: HealthResult, paths: VigivelaPaths): HealthResult {
  if (health?.service !== SERVICE_NAME) {
    throw new VigivelaError('service_mismatch', `The process at ${paths.socketPath} is not a vigivela service.`);
  }
  if (health.protocolVersion !== PROTOCOL_VERSION) {
    throw new VigivelaError(
      'service_mismatch',
      `The running service (version ${health.version}) speaks protocol ${health.protocolVersion}; this client needs ${PROTOCOL_VERSION}. Restart it with "vigivela service stop".`,
    );
  }
  if (health.stateDir !== paths.stateDir) {
    throw new VigivelaError(
      'service_mismatch',
      `The service at ${paths.socketPath} uses state directory ${health.stateDir}, but this client expects ${paths.stateDir}.`,
    );
  }
  return health;
}

export interface ConnectOptions {
  paths: VigivelaPaths;
  autostart: boolean;
  startTimeoutMs?: number;
}

export async function probe(paths: VigivelaPaths): Promise<HealthResult | undefined> {
  try {
    return verifyHealth(await rpc<HealthResult>(paths.socketPath, 'health', {}, 2000), paths);
  } catch (error) {
    if (error instanceof ServiceUnreachable) return undefined;
    throw error;
  }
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

// Find the running service, or start one and wait until it answers. When two
// clients start services at once, the loser exits with code 7 and both clients
// end up talking to the winner.
export async function connect(options: ConnectOptions): Promise<HealthResult> {
  const { paths } = options;
  const running = await probe(paths);
  if (running) return running;
  if (!options.autostart) {
    throw new VigivelaError(
      'service_unavailable',
      `No vigivela service answers at ${paths.socketPath}. Start one with "vigivela service run", or unset VIGIVELA_NO_AUTOSTART.`,
    );
  }

  const child = spawnService(paths);
  let exitCode: number | null = null;
  child.once('exit', (code, signal) => {
    exitCode = code ?? (signal ? 128 : 1);
  });

  const timeoutMs = options.startTimeoutMs ?? 10_000;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const health = await probe(paths);
    if (health) return health;
    if (exitCode !== null && exitCode !== EXIT.alreadyRunning) {
      throw new VigivelaError(
        'service_unavailable',
        `The service exited with code ${exitCode} while starting. See ${paths.logPath}.`,
      );
    }
    await delay(50);
  }
  throw new VigivelaError('service_unavailable', `The service did not start within ${timeoutMs} ms. See ${paths.logPath}.`);
}
