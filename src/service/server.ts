import { chmodSync, lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ErrorRecord } from '../core/contracts.ts';
import { httpStatusFor, VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import {
  DECISION_METHODS,
  isRpcMethod,
  MAX_BODY_BYTES,
  parseChecksAcceptParams,
  parseDecisionParams,
  parseObserveParams,
  parseInitParams,
  parseListParams,
  parseStatusParams,
  parseSubmitParams,
  PROTOCOL_VERSION,
  READ_METHODS,
  SERVICE_NAME,
  type DecisionMethod,
  type HealthResult,
  type Interface,
  type RpcMethod,
} from '../core/protocol.ts';
import { Engine, FAULTS, type Fault } from '../engine/engine.ts';
import { NO_RULES, parseRules, type RulesSource } from '../engine/ladder.ts';
import { detectWall, realPath } from '../engine/wall.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { ScriptedExecutor } from '../executor/scripted.ts';
import { callerOf, issueControlToken, requirePerson, type Caller, type ControlToken } from './control.ts';
import { handleDecision } from './decisions.ts';
import { VERSION } from '../core/version.ts';
import { openDatabase, type Database } from '../store/database.ts';
import {
  handleChecksAccept,
  handleChecksShow,
  handleInit,
  handleList,
  handleObserve,
  handleReport,
  handleStatus,
  handleSubmit,
  type ServiceContext,
} from './handlers.ts';
import { acquireServiceLock } from './lock.ts';

export type Logger = (message: string) => void;

export interface RunningService {
  health: HealthResult;
  // Resolves once the service has stopped, whether through close() or a shutdown request.
  closed: Promise<void>;
  close(): Promise<void>;
}

// `via` is the interface of an admitted person's request; null for a request
// that only reads, and for project.init, which is admitted here by its mode.
function dispatch(ctx: ServiceContext, method: Exclude<RpcMethod, 'shutdown'>, body: unknown, admit: () => Interface, via: Interface | null): unknown {
  switch (method) {
    case 'health':
      return ctx.health;
    case 'project.init': {
      const params = parseInitParams(body);
      // A preview only reads; accepting records the person's choice of sources.
      if (params.mode === 'accept') admit();
      return handleInit(ctx, params);
    }
    case 'checks.show':
      return handleChecksShow(ctx, parseListParams(body));
    case 'checks.accept':
      return handleChecksAccept(ctx, parseChecksAcceptParams(body));
    case 'order.submit':
      return handleSubmit(ctx, parseSubmitParams(body));
    case 'order.list':
      return handleList(ctx, parseListParams(body));
    case 'order.status':
      return handleStatus(ctx, parseStatusParams(body));
    case 'order.report':
      return handleReport(ctx, parseStatusParams(body));
    case 'order.observe':
      return handleObserve(ctx, parseObserveParams(body));
    default:
      if ((DECISION_METHODS as readonly string[]).includes(method)) {
        const decision = method as DecisionMethod;
        return handleDecision(ctx, decision, parseDecisionParams(decision, body), via ?? admit());
      }
      throw new VigivelaError('invalid_request', `Unknown method "${method}".`);
  }
}

// Phase 2 has one executor: the scripted test executor, enabled by naming its
// script. Without it, orders are saved and wait in received.
function loadExecutor(log: Logger): ExecutorAdapter | null {
  const script = process.env.VIGIVELA_TEST_EXECUTOR;
  if (!script) return null;
  const executor = ScriptedExecutor.load(script);
  log(`using the scripted test executor from ${script}`);
  return executor;
}

// The rules of the ladder (the mode of each gate, the caps) come from a
// project's accepted policy, which is not built yet. Until it is, rules exist
// only for drills: a file named by VIGIVELA_TEST_POLICY, honored only together
// with the scripted test executor and applied to every project. A production
// service therefore has no rules in force: every gate is a person's.
function loadRules(log: Logger): RulesSource {
  const path = process.env.VIGIVELA_TEST_POLICY;
  if (!process.env.VIGIVELA_TEST_EXECUTOR || !path) return NO_RULES;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Test policy ${path}: cannot read it as JSON (${(error as Error).message}).`);
  }
  const rules = parseRules(parsed, `Test policy ${path}`);
  log(`test rules in force from ${path}`);
  return () => rules;
}

// Fault points for recovery drills. Only honored together with the scripted
// test executor, so a production service never stops itself on purpose.
function loadFaults(log: Logger): Set<Fault> {
  const faults = new Set<Fault>();
  if (!process.env.VIGIVELA_TEST_EXECUTOR) return faults;
  for (const name of (process.env.VIGIVELA_TEST_FAULT ?? '').split(',').filter(Boolean)) {
    const fault = FAULTS.find((f) => f === name);
    if (!fault) throw new Error(`Unknown test fault "${name}".`);
    faults.add(fault);
    log(`test fault enabled: ${name}`);
  }
  return faults;
}

// Admit a request made for a person, and log a refusal: it names the method
// and the reason, never what was presented.
function admitPerson(caller: Caller, method: RpcMethod, log: Logger): Interface {
  try {
    return requirePerson(caller, method);
  } catch (error) {
    log(`refused ${method}: ${caller.authorized ? 'no known interface was named' : 'the control token was missing or wrong'}`);
    throw error;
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
  // Decided once, before anything is issued: what confines executor processes
  // and check commands. The service's own directories are never shown behind
  // it, judged by where they really are (a project's files are copied and
  // shown by location). A setting it does not know keeps the service from starting.
  const hidden = [paths.stateDir, paths.runtimeDir].map(realPath);
  let wall;
  try {
    wall = detectWall({ mode: process.env.VIGIVELA_WALL, read: process.env.VIGIVELA_WALL_READ, hidden, path: process.env.PATH, log });
  } catch (error) {
    db.close();
    lock.release();
    throw error;
  }
  // A new token for this run, in place before the socket takes requests.
  let control: ControlToken;
  try {
    control = issueControlToken(paths.tokenPath);
  } catch (error) {
    db.close();
    lock.release();
    throw error;
  }
  log(wall.containment.mode === 'bwrap' ? 'wall: in force (bubblewrap)' : `wall: ${wall.containment.mode}: ${wall.containment.detail}`);
  const health: HealthResult = {
    service: SERVICE_NAME,
    protocolVersion: PROTOCOL_VERSION,
    version: VERSION,
    pid: process.pid,
    stateDir: paths.stateDir,
    socketPath: paths.socketPath,
    startedAt: new Date().toISOString(),
    containment: wall.containment,
  };
  const now = (): string => new Date().toISOString();
  let engine: Engine;
  try {
    engine = new Engine({ db, executor: loadExecutor(log), log, now, faults: loadFaults(log), workBase: join(paths.stateDir, 'work'), wall, hidden, rules: loadRules(log) });
    // Before the socket takes requests, so no decision can start a step while
    // a process a crashed service left running is still being stopped.
    await engine.stopLeftoverProcesses();
  } catch (error) {
    control.remove();
    db.close();
    lock.release();
    throw error;
  }
  const ctx: ServiceContext = { db, health, engine, now };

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
      await engine.stop();
      try {
        unlinkSync(paths.socketPath);
      } catch {
        // Already gone.
      }
      control.remove();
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
          const caller = callerOf(req, control);
          const admit = (): Interface => admitPerson(caller, method, log);
          // Whatever is not reading acts in a person's name and is admitted
          // before its body is looked at. project.init decides by its mode.
          const via = READ_METHODS.includes(method) || method === 'project.init' ? null : admit();
          const body = await readJson(req);
          if (method === 'shutdown') {
            void close();
            return Response.json({ schemaVersion: SCHEMA_VERSION, stopping: true });
          }
          return Response.json(dispatch(ctx, method, body, admit, via));
        } catch (error) {
          return errorResponse(error, log);
        }
      },
    });
    chmodSync(paths.socketPath, 0o600);
  } catch (error) {
    void server?.stop(true);
    control.remove();
    db.close();
    lock.release();
    throw error;
  }

  log(`service ${VERSION} listening on ${paths.socketPath} (pid ${process.pid}, state ${paths.stateDir})`);
  engine.recover();
  return { health, closed, close };
}
