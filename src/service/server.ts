import { chmodSync, lstatSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ErrorRecord } from '../core/contracts.ts';
import { httpStatusFor, VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import {
  DECISION_METHODS,
  isRpcMethod,
  MAX_BODY_BYTES,
  parseAuditsDoneParams,
  parseCanariesParams,
  parseCanariesRemoveParams,
  parseChecksAcceptParams,
  parseConfigExecutorParams,
  parsePolicyAcceptParams,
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
import type { RulesSource } from '../engine/ladder.ts';
import { detectWall, realPath } from '../engine/wall.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { CLAUDE_CODE_INHERIT, probeClaudeCode } from '../executor/claude-code.ts';
import { credentialReader } from '../executor/credentials.ts';
import { ScriptedExecutor } from '../executor/scripted.ts';
import { callerOf, issueControlToken, requirePerson, type Caller, type ControlToken } from './control.ts';
import { handleDecision } from './decisions.ts';
import { VERSION } from '../core/version.ts';
import { openDatabase, type Database } from '../store/database.ts';
import { latestPolicySet } from '../store/policy.ts';
import {
  handleAuditsDone,
  handleAuditsShow,
  handleCanariesRemove,
  handleCanariesRun,
  handleCanariesShow,
  handleChecksAccept,
  handleChecksShow,
  handleConfigExecutor,
  handleConfigShow,
  handlePolicyAccept,
  handlePolicyShow,
  handleInit,
  handleList,
  handleObserve,
  handleReport,
  handleStatus,
  handleSubmit,
  type ServiceContext,
} from './handlers.ts';
import { handleDoctorShow } from './doctor.ts';
import { ExecutorRegistry } from './executors.ts';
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
    case 'policy.show':
      return handlePolicyShow(ctx, parseListParams(body));
    case 'policy.accept':
      return handlePolicyAccept(ctx, parsePolicyAcceptParams(body));
    case 'canaries.show':
      return handleCanariesShow(ctx, parseCanariesParams(body));
    case 'canaries.run':
      return handleCanariesRun(ctx, parseCanariesParams(body));
    case 'canaries.remove':
      return handleCanariesRemove(ctx, parseCanariesRemoveParams(body));
    case 'audits.show':
      return handleAuditsShow(ctx, parseCanariesParams(body));
    case 'audits.done':
      return handleAuditsDone(ctx, parseAuditsDoneParams(body));
    case 'config.show':
      return handleConfigShow(ctx, parseListParams(body));
    case 'doctor.show':
      return handleDoctorShow(ctx, parseListParams(body));
    case 'config.executor':
      return handleConfigExecutor(ctx, parseConfigExecutorParams(body));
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

// The scripted test executor, enabled by naming its script: it then works the
// orders of every project. Without it each project is worked by the executor
// its owner chose, and a project without one keeps its orders in received.
function loadExecutor(log: Logger): ExecutorAdapter | null {
  const script = process.env.VIGIVELA_TEST_EXECUTOR;
  if (!script) return null;
  const executor = ScriptedExecutor.load(script);
  log(`using the scripted test executor from ${script}`);
  return executor;
}

// The rules in force for a project: the policy its owner accepted, read from
// the service's own copy each time the engine asks. A project whose owner
// accepted none has no rules: every gate is a person's.
function rulesFrom(db: Database): RulesSource {
  return (projectId) => {
    const set = latestPolicySet(db, projectId);
    return set ? { ...set.rules, digest: set.digest } : null;
  };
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
    wall = await detectWall({ mode: process.env.VIGIVELA_WALL, read: process.env.VIGIVELA_WALL_READ, hidden, path: process.env.PATH, helperDir: join(paths.stateDir, 'wall'), log });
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
    await wall.close();
    db.close();
    lock.release();
    throw error;
  }
  log(
    wall.containment.mode === 'bwrap'
      ? 'wall: in force (bubblewrap)'
      : wall.containment.mode === 'srt'
        ? 'wall: in force (sandbox runtime)'
        : `wall: ${wall.containment.mode}: ${wall.containment.detail}`,
  );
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
  // What is installed is looked for in the service's own environment, and
  // asked who pays in the one its process is started with: the service's own
  // where no wall is in force, the few variables a wall lets through otherwise.
  const executors = new ExecutorRegistry(
    db,
    loadExecutor(log),
    // The Mac wall closes the keychain, where Claude Code keeps its login on a Mac: behind it the login must be a file.
    () => probeClaudeCode(process.env, wall.environment(process.env, { hosts: [], inherit: CLAUDE_CODE_INHERIT }), { loginAsFile: process.platform === 'darwin' && wall.containment.mode === 'srt' }),
    credentialReader(process.env, paths.stateDir),
    process.env,
  );
  let engine: Engine;
  try {
    engine = new Engine({ db, executors: executors.source, log, now, faults: loadFaults(log), workBase: join(paths.stateDir, 'work'), canaryBase: join(paths.stateDir, 'canaries'), wall, hidden, rules: rulesFrom(db) });
    // Before the socket takes requests, so no decision can start a step while
    // a process a crashed service left running is still being stopped.
    await engine.stopLeftoverProcesses();
  } catch (error) {
    await wall.close();
    control.remove();
    db.close();
    lock.release();
    throw error;
  }
  const ctx: ServiceContext = { db, health, engine, executors, now };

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
      // After the last process behind it ended: what the wall itself keeps running.
      await wall.close().catch((error: unknown) => log(`wall: could not be closed: ${(error as Error).message}`));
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
          return Response.json(await dispatch(ctx, method, body, admit, via));
        } catch (error) {
          return errorResponse(error, log);
        }
      },
    });
    chmodSync(paths.socketPath, 0o600);
  } catch (error) {
    void server?.stop(true);
    await wall.close();
    control.remove();
    db.close();
    lock.release();
    throw error;
  }

  log(`service ${VERSION} listening on ${paths.socketPath} (pid ${process.pid}, state ${paths.stateDir})`);
  engine.recover();
  return { health, closed, close };
}
