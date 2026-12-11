import { chmodSync, lstatSync, unlinkSync } from 'node:fs';
import { SCHEMA_VERSION, type ErrorRecord } from '../core/contracts.ts';
import { httpStatusFor, VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import {
  isRpcMethod,
  MAX_BODY_BYTES,
  parseInitParams,
  parseListParams,
  parseStatusParams,
  parseSubmitParams,
  PROTOCOL_VERSION,
  SERVICE_NAME,
  type HealthResult,
  type RpcMethod,
} from '../core/protocol.ts';
import { VERSION } from '../core/version.ts';
import { openDatabase, type Database } from '../store/database.ts';
import { handleInit, handleList, handleStatus, handleSubmit, type ServiceContext } from './handlers.ts';
import { acquireServiceLock } from './lock.ts';

export type Logger = (message: string) => void;

export interface RunningService {
  health: HealthResult;
  // Resolves once the service has stopped, whether through close() or a shutdown request.
  closed: Promise<void>;
  close(): Promise<void>;
}

function dispatch(ctx: ServiceContext, method: Exclude<RpcMethod, 'shutdown'>, body: unknown): unknown {
  switch (method) {
    case 'health':
      return ctx.health;
    case 'project.init':
      return handleInit(ctx, parseInitParams(body));
    case 'order.submit':
      return handleSubmit(ctx, parseSubmitParams(body));
    case 'order.list':
      return handleList(ctx, parseListParams(body));
    case 'order.status':
      return handleStatus(ctx, parseStatusParams(body));
  }
}

async function readJson(req: Request): Promise<unknown> {
  const text = await req.text();
  if (text === '') return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new VigivelaError('invalid_request', 'The request body is not valid JSON.');
  }
}

function errorResponse(error: unknown, log: Logger): Response {
  const known =
    error instanceof VigivelaError ? error : new VigivelaError('internal', 'Internal service error; see the service log.');
  if (!(error instanceof VigivelaError)) log(`internal error: ${(error as Error).stack ?? String(error)}`);
  const record: ErrorRecord = {
    schemaVersion: SCHEMA_VERSION,
    error: { code: known.code, message: known.message, ...(known.details ? { details: known.details } : {}) },
  };
  return Response.json(record, { status: httpStatusFor(known.code) });
}

// A socket file left by a service that died. Only the lock holder calls this,
// so no live service can own it.
function removeStaleSocket(socketPath: string): void {
  let stat;
  try {
    stat = lstatSync(socketPath);
  } catch {
    return;
  }
  if (!stat.isSocket()) {
    throw new VigivelaError('unsafe_directory', `${socketPath} exists and is not a socket; refusing to replace it.`);
  }
  unlinkSync(socketPath);
}

export async function startService(paths: VigivelaPaths, log: Logger): Promise<RunningService> {
  process.umask(0o077);
  ensurePrivateDir(paths.stateDir);
  ensurePrivateDir(paths.runtimeDir);
  const lock = acquireServiceLock(paths.lockPath);

  let db: Database;
  try {
    db = openDatabase(paths.dbPath);
    removeStaleSocket(paths.socketPath);
  } catch (error) {
    lock.release();
    throw error;
  }

  const health: HealthResult = {
    service: SERVICE_NAME,
    protocolVersion: PROTOCOL_VERSION,
    version: VERSION,
    pid: process.pid,
    stateDir: paths.stateDir,
    socketPath: paths.socketPath,
    startedAt: new Date().toISOString(),
  };
  const ctx: ServiceContext = { db, health, now: () => new Date().toISOString() };

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  let closing: Promise<void> | undefined;
  let server: ReturnType<typeof Bun.serve> | undefined;

  const close = (): Promise<void> => {
    closing ??= (async () => {
      // A graceful stop lets in-flight responses (including a shutdown reply)
      // finish. Then remove the socket, the database and finally the lock: the
      // next service can only start once all of this is done.
      await server?.stop();
      try {
        unlinkSync(paths.socketPath);
      } catch {
        // Already gone.
      }
      db.close();
      lock.release();
      log('service stopped');
      resolveClosed();
    })();
    return closing;
  };

  try {
    server = Bun.serve({
      unix: paths.socketPath,
      maxRequestBodySize: MAX_BODY_BYTES,
      async fetch(req) {
        try {
          const { pathname } = new URL(req.url);
          if (req.method !== 'POST' || !pathname.startsWith('/rpc/')) {
            throw new VigivelaError('invalid_request', 'Use POST /rpc/<method>.');
          }
          const method = pathname.slice('/rpc/'.length);
          if (!isRpcMethod(method)) throw new VigivelaError('invalid_request', `Unknown method "${method}".`);
          const body = await readJson(req);
          if (method === 'shutdown') {
            void close();
            return Response.json({ schemaVersion: SCHEMA_VERSION, stopping: true });
          }
          return Response.json(dispatch(ctx, method, body));
        } catch (error) {
          return errorResponse(error, log);
        }
      },
    });
    chmodSync(paths.socketPath, 0o600);
  } catch (error) {
    void server?.stop(true);
    db.close();
    lock.release();
    throw error;
  }

  log(`service ${VERSION} listening on ${paths.socketPath} (pid ${process.pid}, state ${paths.stateDir})`);
  return { health, closed, close };
}
