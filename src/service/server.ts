import { execFile, spawn } from 'node:child_process';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { accessSync, appendFileSync, chmodSync, constants, existsSync, lstatSync, readFileSync, statSync, unlinkSync } from 'node:fs';
import { VERSION as SDK_VERSION } from '@anthropic-ai/sdk/version';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import type { Socket, SocketListener } from 'bun';
import { SCHEMA_VERSION } from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { ensurePrivateDir, type VigivelaPaths } from '../core/paths.ts';
import { readServiceAddress, removeServiceAddress, writeServiceAddress } from '../core/service-address.ts';
import {
  DECISION_METHODS,
  isRpcMethod,
  MAX_LINE_BYTES,
  parseAuditsDoneParams,
  parseCanariesParams,
  parseCanariesRemoveParams,
  parseChecksAcceptParams,
  parseChecksTriedParams,
  parseChecksTryParams,
  parseConfigDeliveryParams,
  parseConfigExecutorParams,
  parsePolicyAcceptParams,
  parsePushParams,
  parseDecisionParams,
  parseObserveParams,
  parseInitParams,
  parseJournalParams,
  parseLoginPrepareParams,
  parseLoginShowParams,
  parseLoginReplaceParams,
  parseLoginCancelParams,
  parseLoginReservationParams,
  parseInProject,
  parsePageInit,
  parseRemoveParams,
  parseListParams,
  parsePageDecision,
  parsePageMachineChange,
  parseMachineChangeParams,
  parseMachineKeyParams,
  parseMachineShowParams,
  parseStatusParams,
  parseOrdersSubmitParams,
  parseSeriesActParams,
  parseSeriesShowParams,
  parseSeriesSubmitParams,
  parseSubmitParams,
  parseTryoutRunParams,
  parseRequestLine,
  PROTOCOL_VERSION,
  READ_METHODS,
  SERVICE_NAME,
  tooLarge,
  type Answer,
  type DecisionMethod,
  type HealthResult,
  type Interface,
  type ListParams,
  isPageAct,
  isPageOnly,
  type PageMethod,
  type RpcMethod,
} from '../core/protocol.ts';
import { browserHere } from '../engine/browser.ts';
import { Engine, FAULTS, type Fault } from '../engine/engine.ts';
import type { RulesSource } from '../engine/ladder.ts';
import { toolLogins } from '../engine/tool-dirs.ts';
import { detectWall, findProgram, realPath, SwitchableWall, whereDirsLead, type Wall } from '../engine/wall.ts';
import { endLeftoverBridges } from '../engine/wall-bridges.ts';
import { Turns } from '../engine/turns.ts';
import type { ExecutorAdapter } from '../executor/adapter.ts';
import { accountFingerprintOf, callLimitSeconds, CLAUDE_CODE, CLAUDE_CODE_INHERIT, ClaudeCodeExecutor, probeClaudeCode, type ClaudeCodeHost, RENEWAL_CLOSE_SERVICES, keychainClosedProfile } from '../executor/claude-code.ts';
import { checkClaudeLogin, claudeLoginDir, NO_OWN_LOGIN } from '../executor/claude-login.ts';
import { MODEL_API, ModelApiExecutor } from '../executor/model-api.ts';
import { credentialReader } from '../executor/credentials.ts';
import { ScriptedExecutor } from '../executor/scripted.ts';
import { CODEX_CLI, CodexExecutor } from '../executor/codex.ts';
import { checkCodexHome, CODEX_LOGIN_PENDING } from '../executor/codex-login.ts';
import { CODEX_NATIVE_RELEASED, CodexPolicyHolder, codexOwnerPaths, codexProgramMark, findCodexProgram, stageNativeCodexPolicy } from '../executor/codex-launch.ts';
import { CODEX_MINIMUM_VERSION } from '../executor/codex-protocol.ts';
import { CodexAccount, fixtureCodexPolicy, recoverCodexControls, type CodexAccountFixture } from './codex-account.ts';
import { isRecord } from '../executor/brief.ts';
import { callerOf, fromService, issueControlToken, requirePerson, type Caller, type ControlToken } from './control.ts';
import { answerPageOnly } from './page-answers.ts';
import { brokenCalls, nativeCalls, readPeer, type Native, type Peer } from './peer.ts';
import { handleDecision } from './decisions.ts';
import { credentialVariablesNamed, isActKind, JournalKeeper, journalCaller, recordStart, startVariables, type Act, type ErrorSink, type ProgramSeen, type ServiceNote, type StartFacts, type WallSeen } from '../store/journal.ts';
import { testTimes } from '../core/test-times.ts';
import { VERSION } from '../core/version.ts';
import { isStandIn } from '../core/test-times.ts';
import { openMigrated, type Database } from '../store/database.ts';
import { listOpenProcessRuns } from '../store/canaries.ts';
import { listOpenCheckRuns } from '../store/checks.ts';
import { listOpenProcessAttempts } from '../store/engine.ts';
import { latestMachineSettings } from '../store/machine.ts';
import { latestPolicySet } from '../store/policy.ts';
import type { ChoiceSettings } from '../store/executors.ts';
import { listOpenProcessRoleCalls } from '../store/roles.ts';
import { listOpenProcessTryouts } from '../store/tryouts.ts';
import {
  handleAuditsDone,
  handleAuditsShow,
  handleCanariesRemove,
  handleCanariesRun,
  handleCanariesShow,
  handleChecksAccept,
  handleChecksShow,
  handleProjectShow,
  handleConfigExecutor,
  handleConfigShow,
  handlePolicyAccept,
  handlePolicyShow,
  handleInit,
  handleJournalShow,
  handleList,
  handleProjectsList,
  handleMachineChange,
  handleMachineKey,
  handleMachineShow,
  handleWallLook,
  handleObserve,
  handleCalls,
  handleStatus,
  handleSubmit,
  withTeller,
  lookFirst,
  wallInputsNow,
  wallReadValue,
  type ServiceContext,
  type WallInputs,
  type WallKeeper,
} from './handlers.ts';
import { handleNumbers, handleOpen } from './afterwards.ts';
import { Dashboard, dashboardPort } from './dashboard.ts';
import { PAGE_FILES } from './page-files.ts';
import { handleChecksFind, handleChecksStopTrying, handleChecksTried, handleChecksTry, handleReportShow } from './checks-found.ts';
import { handleDoctorShow, handleLoginShow } from './doctor.ts';
import { handleTryoutRun } from './tryout.ts';
import { ExecutorRegistry } from './executors.ts';
import { handleUsage } from './figures.ts';
import { finishRemovals, handleRemoval, handleRemove } from './removing.ts';
import { handleConfigDelivery, handlePush } from './delivery.ts';
import { handleOrdersSubmit, handleSeriesAdd, handleSeriesCancel, handleSeriesGoOn, handleSeriesShow, handleSeriesSubmit } from './series.ts';
import { Notifier, settleNotices } from './notices.ts';
import { RequestKeeper } from './requests.ts';
import { acquireServiceLock, type ServiceLock } from './lock.ts';
import { EXCHANGE_POINTS, LOGIN_RESERVATION_SECONDS, LoginExchanger, LogoutRunner, cancelFacts, longestCallSeconds, finishExchange, newPlaceOf, repairLoginExchange, type ExchangePoint } from './login.ts';

export type Logger = (message: string) => void;

// The wall in force, in a line of the service's log.
function describeWall(wall: Pick<Wall, 'containment'>): string {
  return wall.containment.mode === 'bwrap'
    ? 'wall: in force (bubblewrap)'
    : wall.containment.mode === 'srt'
      ? 'wall: in force (sandbox runtime)'
      : `wall: ${wall.containment.mode}: ${wall.containment.detail}`;
}

// Look for the wall again with the inputs of now, only while nothing runs behind it. A refusal changed nothing and goes
// on as it is. Anything else leaves the wall in force one that starts nothing: it is told in the log and the journal,
// and the person who asked gets an error that says so.
export async function lookForWallAgain<T>(
  wall: Pick<SwitchableWall<T>, 'replace' | 'containment'>,
  o: { detect: () => Promise<Wall>; running: () => string | null; inputs: T; nothing: T; log: Logger; errors: ErrorSink },
): Promise<void> {
  try {
    await wall.replace(o.detect, o.running, o.inputs, o.nothing);
  } catch (error) {
    // A refusal changed nothing. Anything else means the wall in force is now one that starts nothing.
    if (error instanceof VigivelaError && error.code === 'claim_conflict') throw error;
    const cause = (error as Error).message;
    o.log(`wall: could not be looked for again: ${cause}; ${describeWall(wall)}`);
    o.errors.failed({ kind: 'error.wall_not_looked', place: 'wall: look', error, payload: { containment: wall.containment.mode } });
    throw new VigivelaError('internal', `The wall could not be set up again: ${cause} The wall in force is now one that starts nothing. Mend that, then ask the service to look for the wall again.`, { cause });
  }
}

// Close the wall when the service stops, after the last process behind it ended: what the wall itself keeps running.
// A failure is told in the log and the journal, and the stop goes on.
export async function closeWall(wall: Pick<Wall, 'close'>, log: Logger, errors: ErrorSink): Promise<void> {
  try {
    await wall.close();
  } catch (error) {
    log(`wall: could not be closed: ${(error as Error).message}`);
    errors.failed({ kind: 'error.wall_not_closed', place: 'wall: close', error });
  }
}

// Why the service stops, as its stop entry names it: a person's act (`shutdown`), a signal, or the program that runs it.
export type StopReason = { by: 'person'; act: string | null } | { by: 'signal'; signal: string } | { by: 'program' };

export interface RunningService {
  health: HealthResult;
  // Resolves once the service has stopped, whether through close() or a shutdown request.
  closed: Promise<void>;
  // Stop the service; the reason of the first call is the one its stop entry names (by default the program that runs it).
  close(reason?: StopReason): Promise<void>;
}

// How long a start asks an executor's program for its version: a program that does not answer holds the start up no
// longer than this, and is recorded without one.
const START_LOOK_MS = 3000;

// Each executor's program as a start finds it, with the version it reports, asked as a look at the program asks it (in
// the same environment, outside any wall). Claude Code is asked only where Vigivela's own login of it is in use, as every
// start of the program names that login. The model API has no program: its version is that of its client library.
export async function lookAtPrograms(env: NodeJS.ProcessEnv, asked: NodeJS.ProcessEnv, loginInUse: boolean, limitMs = START_LOOK_MS): Promise<ProgramSeen[]> {
  const modelApi: ProgramSeen = { executor: MODEL_API, program: null, version: `sdk ${SDK_VERSION}`, detail: null };
  const named = env.VIGIVELA_CLAUDE;
  let program: string | null;
  if (named !== undefined && named !== '') {
    let runnable = false;
    try {
      runnable = isAbsolute(named) && statSync(named).isFile();
      if (runnable) accessSync(named, constants.X_OK);
    } catch {
      runnable = false;
    }
    program = runnable ? named : null;
  } else program = findProgram('claude', env.PATH);
  const claude = (version: string | null, detail: string | null): ProgramSeen => ({ executor: CLAUDE_CODE, program, version, detail });
  if (program === null) return [claude(null, 'not found'), modelApi];
  if (!loginInUse) return [claude(null, "not asked: Vigivela's own login of Claude Code is not in use"), modelApi];
  const version = await new Promise<ProgramSeen>((done) => {
    let settled = false;
    let child: ReturnType<typeof execFile> | null = null;
    const settle = (seen: ProgramSeen): void => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      done(seen);
    };
    // execFile's own timeout sends SIGTERM and then waits for the program to close: a program that ignores the signal,
    // or a child of it that keeps its output open, would hold the start. This timer ends the look at the limit whatever
    // the program does, and leaves nothing of it to keep the service waiting.
    const limit = setTimeout(() => {
      try {
        child?.kill('SIGKILL');
      } catch {
        // Already gone.
      }
      child?.stdout?.destroy();
      child?.stderr?.destroy();
      child?.unref();
      settle(claude(null, `no answer within ${limitMs / 1000} s`));
    }, limitMs);
    try {
      child = execFile(program, ['--version'], { cwd: tmpdir(), env: asked, maxBuffer: 64 * 1024, encoding: 'utf8' }, (error, stdout) => {
        const found = /^(\d+\.\d+\.\d+[^\s]*)/.exec(String(stdout ?? '').trim())?.[1] ?? null;
        settle(found !== null && !error ? claude(found, null) : claude(null, 'it did not answer with a version'));
      });
    } catch {
      settle(claude(null, 'it could not be run'));
    }
  });
  return [version, modelApi];
}

// The wall in force, as a start or a look records it.
function wallSeen(wall: Pick<Wall, 'containment'>, readFrom: WallSeen['readFrom'], directories: readonly string[], env: NodeJS.ProcessEnv): WallSeen {
  return {
    mode: wall.containment.mode,
    detail: wall.containment.detail,
    modeFrom: env.VIGIVELA_WALL !== undefined && env.VIGIVELA_WALL !== '' ? 'variable' : 'default',
    readFrom,
    directories: [...directories],
  };
}

// `via` is the interface of an admitted person's request; null for a request
// that only reads, and for project.init, which is admitted here by its mode.
function loginFor(ctx: ServiceContext, agent?: string): LoginExchanger {
  if (agent !== CODEX_CLI) return ctx.login;
  if (!ctx.codex?.account.show().ok) throw new VigivelaError('executor_unavailable', ctx.codex?.account.show().reason ?? CODEX_LOGIN_PENDING);
  return ctx.codex.login;
}

function logoutFor(ctx: ServiceContext, agent?: string): LogoutRunner {
  if (agent !== CODEX_CLI) return ctx.logout;
  if (!ctx.codex?.account.show().ok) throw new VigivelaError('executor_unavailable', ctx.codex?.account.show().reason ?? CODEX_LOGIN_PENDING);
  return ctx.codex.logout;
}

// The account the service runs as, which is the owner's: whoever holds the page's key is let in as them.
function accountName(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

// `act` is the person's act in the journal (src/store/journal.ts), null for a
// read: the handlers write its entry in the transaction of what it changes.
function dispatch(ctx: ServiceContext, method: Exclude<RpcMethod, 'shutdown'>, body: unknown, admit: () => Interface, via: Interface | null, act: Act | null, keeper: JournalKeeper): unknown {
  switch (method) {
    case 'health':
      return ctx.health;
    case 'project.init': {
      const params = parseInitParams(body);
      // A preview only reads; accepting records the person's choice of sources.
      if (params.mode === 'accept' && via === null) admit();
      return handleInit(ctx, params, params.mode === 'accept' ? act : null);
    }
    case 'project.show':
      return handleProjectShow(ctx, parseListParams(body));
    case 'projects.list':
      parseMachineShowParams(body);
      return handleProjectsList(ctx);
    case 'project.removal':
      return handleRemoval(ctx, parseInProject(body));
    case 'project.remove':
      return handleRemove(ctx, parseRemoveParams(body), act);
    case 'dashboard.open':
      parseMachineShowParams(body);
      // A port that was taken when the service started may be free by now.
      return answered(keeper, act, ctx.dashboard.settle().then(() => ctx.dashboard.ticket()), ({ port }) => ({ port }));
    case 'checks.show':
      return handleChecksShow(ctx, parseListParams(body));
    case 'checks.accept':
      return handleChecksAccept(ctx, parseChecksAcceptParams(body), act);
    case 'checks.find':
      return handleChecksFind(ctx, parseListParams(body));
    case 'checks.try':
      return handleChecksTry(ctx, parseChecksTryParams(body), act, keeper);
    case 'checks.tried':
      return handleChecksTried(ctx, parseChecksTriedParams(body));
    case 'checks.stop-trying':
      return handleChecksStopTrying(ctx, parseChecksTriedParams(body), act);
    case 'policy.show':
      return handlePolicyShow(ctx, parseListParams(body));
    case 'policy.accept':
      return handlePolicyAccept(ctx, parsePolicyAcceptParams(body), act);
    case 'canaries.show':
      return handleCanariesShow(ctx, parseCanariesParams(body));
    case 'canaries.run':
      return handleCanariesRun(ctx, parseCanariesParams(body), act);
    case 'canaries.remove':
      return handleCanariesRemove(ctx, parseCanariesRemoveParams(body), act);
    case 'audits.show':
      return handleAuditsShow(ctx, parseCanariesParams(body));
    case 'audits.done':
      return handleAuditsDone(ctx, parseAuditsDoneParams(body), act);
    case 'config.show':
      return handleConfigShow(ctx, parseInProject(body));
    case 'doctor.show':
      return handleDoctorShow(ctx, parseListParams(body));
    case 'config.executor':
      return handleConfigExecutor(ctx, parseConfigExecutorParams(body), act);
    case 'config.delivery':
      return handleConfigDelivery(ctx, parseConfigDeliveryParams(body), act);
    case 'machine.show':
      parseMachineShowParams(body);
      return handleMachineShow(ctx);
    case 'machine.change':
      return handleMachineChange(ctx, parseMachineChangeParams(body), act);
    case 'machine.key':
      return handleMachineKey(ctx, parseMachineKeyParams(body), act);
    case 'wall.look':
      parseMachineShowParams(body);
      return handleWallLook(ctx, act);
    case 'login.show': {
      const { agent } = parseLoginShowParams(body);
      if (agent === CODEX_CLI) return ctx.codex?.account.show() ?? { schemaVersion: SCHEMA_VERSION, ok: false, dir: null, reason: CODEX_LOGIN_PENDING, present: false, program: null, walled: false };
      return handleLoginShow(ctx);
    }
    // Record the selected agent with the reservation, keeping account data out of the journal.
    case 'login.prepare': {
      const { agent = CLAUDE_CODE } = parseLoginPrepareParams(body);
      // A refusal (another file system, another sign-in holding the place) names the agent too: every act does.
      if (act) act.refusedWith = { agent };
      const exchanger = loginFor(ctx, agent);
      const grant = agent === CODEX_CLI ? ctx.codex!.account.signInGrant(ctx.wall.builtFrom().directories) : undefined;
      return answered(keeper, act, exchanger.prepare().then(result => grant ? { ...result, codex: grant } : result), (r) => ({ agent, reservation: r.reservation }));
    }
    case 'login.check': {
      const { reservation, agent = CLAUDE_CODE } = parseLoginReservationParams(body);
      return answered(keeper, act, loginFor(ctx, agent).check(reservation), (r) => ({ agent, reservation, payer: r.payer, first: r.first, differing: r.differing.length }));
    }
    case 'login.replace': {
      const { reservation, payer, requester, agent = CLAUDE_CODE } = parseLoginReplaceParams(body);
      const exchanger = loginFor(ctx, agent);
      // The act is written first, in a transaction of its own and before the exchange is made, so that the exchange's row
      // and the retries it lets go on always name an entry that stands. Its payload holds no state: the answer is not known yet,
      // and the polls of login.exchange record each state. A refusal after this is a second entry that names this one.
      if (act) keeper.done(act, { agent, reservation, payer });
      return exchanger.replace(reservation, payer, requester, { actId: act?.entryId ?? null, via });
    }
    case 'login.exchange': {
      const { reservation, agent = CLAUDE_CODE } = parseLoginReservationParams(body);
      const exchanger = loginFor(ctx, agent);
      return polled(keeper, act, agent, reservation, exchanger.exchange(reservation), () => exchanger.takeFacts(reservation, 'poll'));
    }
    case 'login.cancel': {
      const { reservation, agent = CLAUDE_CODE, ending } = parseLoginCancelParams(body);
      const exchanger = loginFor(ctx, agent);
      // Why the command gave the sign-in up, as the CLI says (null from an older one), and the facts the reservation kept.
      return answered(keeper, act, exchanger.cancel(reservation), (r) => ({ agent, reservation, cancelled: r.cancelled, ...cancelFacts(ending ?? null, exchanger.takeFacts(reservation, 'cancel')) }));
    }
    case 'logout.prepare': {
      const { agent = CLAUDE_CODE } = parseLoginPrepareParams(body);
      return answered(keeper, act, logoutFor(ctx, agent).prepare(), (r) => ({ agent, reservation: r.reservation, orders: r.orders.map((o) => o.orderId) }));
    }
    case 'logout.run': {
      const { reservation, agent = CLAUDE_CODE } = parseLoginReservationParams(body);
      return answered(keeper, act, logoutFor(ctx, agent).run(reservation), (r) => ({ agent, reservation, state: r.state }));
    }
    case 'logout.state': {
      const { reservation, agent = CLAUDE_CODE } = parseLoginReservationParams(body);
      const runner = logoutFor(ctx, agent);
      return polled(keeper, act, agent, reservation, runner.state(reservation), () => runner.takeFacts(reservation, 'poll'));
    }
    case 'logout.cancel': {
      const { reservation, agent = CLAUDE_CODE } = parseLoginReservationParams(body);
      const runner = logoutFor(ctx, agent);
      return answered(keeper, act, runner.cancel(reservation), (r) => ({ agent, reservation, cancelled: r.cancelled, ...runner.takeFacts(reservation, 'cancel') }));
    }
    case 'tryout.run':
      return handleTryoutRun(ctx, parseTryoutRunParams(body), act);
    case 'order.submit':
      return withTeller(ctx, handleSubmit(ctx, parseSubmitParams(body), via, act));
    case 'orders.submit':
      return withTeller(ctx, handleOrdersSubmit(ctx, parseOrdersSubmitParams(body), via, act));
    case 'series.submit':
      return withTeller(ctx, handleSeriesSubmit(ctx, parseSeriesSubmitParams(body), via, act));
    case 'series.show':
      return shownNow(ctx, parseSeriesShowParams(body), handleSeriesShow);
    case 'series.go-on':
      return handleSeriesGoOn(ctx, parseSeriesActParams(method, body), via, act);
    case 'series.add':
      return withTeller(ctx, handleSeriesAdd(ctx, parseSeriesActParams(method, body), via, act));
    case 'series.cancel':
      return handleSeriesCancel(ctx, parseSeriesActParams(method, body), via, act);
    case 'order.list':
      return shownNow(ctx, parseListParams(body), handleList);
    case 'order.status':
      return shownNow(ctx, parseStatusParams(body), handleStatus);
    case 'order.push':
      return handlePush(ctx, parsePushParams(body), act);
    case 'order.report':
      return handleReportShow(ctx, parseStatusParams(body));
    case 'order.calls':
      return handleCalls(ctx, parseStatusParams(body));
    case 'order.observe':
      // A result that was merged a moment ago is one that was taken in.
      return shownNow(ctx, parseObserveParams(body), (_ctx, params) => handleObserve(ctx, params, act));
    case 'order.open':
      return shownNow(ctx, parseStatusParams(body), handleOpen);
    case 'numbers.show':
      return shownNow(ctx, parseListParams(body), handleNumbers);
    case 'usage.show':
      return handleUsage(ctx, parseInProject(body));
    case 'journal.show':
      return handleJournalShow(ctx, parseJournalParams(body));
    default:
      if ((DECISION_METHODS as readonly string[]).includes(method)) {
        const decision = method as DecisionMethod;
        return handleDecision(ctx, decision, parseDecisionParams(decision, body), via ?? admit(), act);
      }
      throw new VigivelaError('invalid_request', `Unknown method "${method}".`);
  }
}

// Answer with what a look at the remotes shows now, where one is due.
async function shownNow<P extends ListParams, T>(ctx: ServiceContext, params: P, show: (ctx: ServiceContext, params: P) => T): Promise<T> {
  await lookFirst(ctx, params);
  return show(ctx, params);
}

// An act whose handler writes nothing of the journal: its entry is written once it is answered, in a transaction of its
// own, with what `said` takes from the answer.
function answered<T>(keeper: JournalKeeper, act: Act | null, answer: T | Promise<T>, said: (result: T) => unknown): T | Promise<T> {
  const write = (result: T): T => {
    if (act) keeper.done(act, said(result));
    return result;
  };
  return answer instanceof Promise ? answer.then(write) : write(answer);
}

// The state of a sign-in or sign-out last written, for each kind of poll. The CLI asks for the state every few seconds
// while it waits (src/cli/login.ts): an entry is written when the state answered is not the one last written, so that
// the journal holds each change and not each question. Each agent reserves one sign-in or sign-out at a time; retain
// the latest reservation independently for each kind and agent. A new reservation replaces the former state. The memory belongs to the service's journal keeper, never to the process.
const lastPolled = new WeakMap<JournalKeeper, Map<string, { reservation: string; said: string }>>();

// `facts` is asked only when the entry is written, since taking them marks them as told: what the reservation kept of the sign-in
// or sign-out once it has ended (src/service/login.ts, takeFacts).
function polled<T extends { state: string }>(keeper: JournalKeeper, act: Act | null, agent: string, reservation: string, answer: T, facts: () => Record<string, unknown> = () => ({})): T {
  if (!act) return answer;
  const said = answer.state === 'waits' ? `waits:${JSON.stringify((answer as { running?: unknown }).running ?? [])}` : answer.state;
  let kinds = lastPolled.get(keeper);
  if (!kinds) lastPolled.set(keeper, (kinds = new Map()));
  const key = `${act.kind}:${agent}`;
  const last = kinds.get(key);
  if (last?.reservation !== reservation || last.said !== said) {
    const { schemaVersion: _version, ...rest } = answer as T & { schemaVersion?: unknown };
    const ended = answer.state === 'done' || answer.state === 'ended';
    keeper.done(act, { agent, reservation, ...rest, ...(ended ? facts() : {}) });
    kinds.set(key, { reservation, said });
  }
  if (answer.state === 'done' || answer.state === 'ended') kinds.delete(key);
  return answer;
}

// The scripted test executor, enabled by naming its script: it then works the
// orders of every project. Without it each project is worked by the executor
// its owner chose, and a project without one keeps its orders in received.
function loadExecutor(log: Logger): ExecutorAdapter | null {
  const script = process.env.VIGIVELA_TEST_EXECUTOR;
  if (!script) return null;
  let config: unknown;
  try { config = JSON.parse(readFileSync(script, 'utf8')); } catch { /* The scripted loader reports malformed files. */ }
  if (isRecord(config) && Object.hasOwn(config, 'codexLoginProgram')) return null;
  if (isRecord(config) && Object.hasOwn(config, 'codexFixture')) {
    const fixture = config.codexFixture;
    if (!Array.isArray(fixture) || fixture.length !== 2 || !fixture.every(path => typeof path === 'string' && isAbsolute(path))) {
      throw new Error('The test Codex fixture must name its runtime and script by absolute paths.');
    }
    log('using the offline Codex protocol fixture');
    return new CodexExecutor({ billingSource: 'subscription:plus', model: 'fixture-model', budget: { maxTokens: null, maxAttempts: 3 }, callTimeoutSeconds: 30 },
      async () => ({ argv: fixture, version: CODEX_MINIMUM_VERSION, options: { read: [fixture[0]!, dirname(fixture[1]!)] } }));
  }
  const executor = ScriptedExecutor.load(script);
  log(`using the scripted test executor from ${script}`);
  return executor;
}

function codexAccountFixture(): CodexAccountFixture | null {
  const script = process.env.VIGIVELA_TEST_EXECUTOR;
  if (!script) return null;
  let config: unknown;
  try { config = JSON.parse(readFileSync(script, 'utf8')); } catch { return null; }
  if (!isRecord(config) || !Object.hasOwn(config, 'codexLoginProgram')) return null;
  const fixture = config.codexFixture;
  const program = config.codexLoginProgram;
  if (!Array.isArray(fixture) || fixture.length !== 2 || !fixture.every(path => typeof path === 'string' && isAbsolute(path)) ||
      typeof program !== 'string' || !isAbsolute(program)) throw new Error('The Codex account fixture must name its absolute program, runtime and script paths.');
  return { program, runtime: fixture[0], script: fixture[1] };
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
    if (name.startsWith(EXCHANGE_FAULT_PREFIX) || name.startsWith(PEER_FAULT_PREFIX)) continue;
    const fault = FAULTS.find((f) => f === name);
    if (!fault) throw new Error(`Unknown test fault "${name}".`);
    faults.add(fault);
    log(`test fault enabled: ${name}`);
  }
  return faults;
}

// Test-only switches that end the service between two steps of the exchange of the login (`exchange_after_record`,
// `exchange_after_first_rename`, `exchange_after_second_rename`, `exchange_after_delete`), named in VIGIVELA_TEST_FAULT
// like the engine's. Like those they are honored only where the service is a test's: with the scripted test executor, or
// with a program of Claude Code that is the test stand-in (a `script.json` lies beside the program that VIGIVELA_CLAUDE
// names, which no installed program has). Named anywhere else they do nothing, so a production service never ends itself.
const EXCHANGE_FAULT_PREFIX = 'exchange_';
function loadExchangeFaults(log: Logger): Set<ExchangePoint> {
  const faults = new Set<ExchangePoint>();
  if (!process.env.VIGIVELA_TEST_EXECUTOR && !isStandIn(process.env)) return faults;
  for (const name of (process.env.VIGIVELA_TEST_FAULT ?? '').split(',').filter((n) => n.startsWith(EXCHANGE_FAULT_PREFIX))) {
    const point = EXCHANGE_POINTS.find((p) => `${EXCHANGE_FAULT_PREFIX}${p}` === name);
    if (!point) throw new Error(`Unknown test fault "${name}".`);
    faults.add(point);
    log(`test fault enabled: ${name}`);
  }
  return faults;
}

// A test-only switch, named in VIGIVELA_TEST_FAULT like the engine's faults and honored only with the scripted test
// executor: `peer_unreadable` makes every native call of src/service/peer.ts fail, so that a drill sees what a request
// whose process cannot be read becomes (admitted by its token, recorded as unproven).
const PEER_FAULT_PREFIX = 'peer_';
function loadPeerFault(log: Logger): Native | null {
  if (!process.env.VIGIVELA_TEST_EXECUTOR) return null;
  let native: Native | null = null;
  for (const name of (process.env.VIGIVELA_TEST_FAULT ?? '').split(',').filter((n) => n.startsWith(PEER_FAULT_PREFIX))) {
    if (name !== 'peer_unreadable') throw new Error(`Unknown test fault "${name}".`);
    native = brokenCalls(`test fault: ${name}`);
    log(`test fault enabled: ${name}`);
  }
  return native;
}

// Ends the service at once, as a kill would. A signal to oneself may arrive a moment late: wait for it.
function endNow(): never {
  process.kill(process.pid, 'SIGKILL');
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000);
  return process.exit(137);
}

// Admit a request made for a person, and log a refusal: it names the method
// and the reason, never what was presented.
function admitPerson(caller: Caller, method: RpcMethod, log: Logger): Interface {
  try {
    return requirePerson(caller, method);
  } catch (error) {
    const why = !caller.authorized
      ? 'the control token was missing or wrong'
      : fromService(caller)
        ? `the request came from a process the service started (pid ${'unproven' in caller.peer ? '?' : caller.peer.pid})`
        : 'no known interface was named';
    log(`refused ${method}: ${why}`);
    throw error;
  }
}

// What runs behind the wall now that the wall itself does not know of: a
// process the service has on record and has not seen end (an attempt's, a role
// call's, a canary run's, a try-out's, a check command's). A process is recorded before
// its call can use it and marked ended only once nothing it started is left,
// so this covers what a process left running in its group. The sentence, or
// null when nothing runs.
function workRunning(db: Database): string | null {
  if (listOpenProcessAttempts(db).length > 0) return "an attempt's process";
  if (listOpenProcessRoleCalls(db).length > 0) return "a role call's process";
  if (listOpenProcessRuns(db).length > 0) return "a canary run's process";
  if (listOpenProcessTryouts(db).length > 0) return "a try-out's process";
  if (listOpenCheckRuns(db).length > 0) return "a check command's process";
  return null;
}

function errorAnswer(error: unknown, log: Logger): Answer {
  const known =
    error instanceof VigivelaError ? error : new VigivelaError('internal', 'Internal service error; see the service log.');
  if (!(error instanceof VigivelaError)) log(`internal error: ${(error as Error).stack ?? String(error)}`);
  return { ok: false, error: { code: known.code, message: known.message, ...(known.details ? { details: known.details } : {}) } };
}

// How long a connection may go without progress before the service closes it: while its line comes, while its answer
// is written to a client that does not read it, and after the answer, until its client closes it. A drill shortens it
// with the test time `idle_close_ms`. The service keeps its own timer: Bun's socket.timeout() fires on a coarse tick of
// seconds, and not at all without a handler.
const IDLE_CLOSE_MS = 10_000;

// One connection: the process that opened it, what has come of its line, and how far its answer went. `settled` is
// resolved once the answer is written whole, or the connection closed before it was.
interface Connection {
  peer: Peer;
  chunks: Buffer[];
  size: number;
  // `line` while the request's line comes, `http` while an HTTP request comes, then `answering` until the answer is
  // made, and `answered` once it is written (or the connection had no more to say).
  phase: 'line' | 'http' | 'answering' | 'answered';
  out: Buffer | null;
  written: number;
  settled: PromiseWithResolvers<void>;
  // The idle timer, while one runs.
  idle: ReturnType<typeof setTimeout> | null;
}

// Where an HTTP request's head ends and how long its body is, once the head has come; null before.
function httpExtent(buffered: Buffer): number | null {
  const end = buffered.indexOf('\r\n\r\n');
  if (end < 0) return null;
  const length = /^content-length:\s*(\d+)\s*$/im.exec(buffered.subarray(0, end).toString('latin1'))?.[1];
  return end + 4 + Math.min(Number(length ?? 0), MAX_LINE_BYTES);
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

// The refusal names the service that holds the lock, where it wrote down where it is.
function lockFor(paths: VigivelaPaths): ServiceLock {
  try {
    return acquireServiceLock(paths.lockPath);
  } catch (error) {
    const holder = error instanceof VigivelaError && error.code === 'service_already_running' ? readServiceAddress(paths.addressPath) : null;
    if (holder === null) throw error;
    throw new VigivelaError('service_already_running', `${(error as VigivelaError).message} It is process ${holder.pid} and listens on ${holder.socketPath}.`);
  }
}

export async function startService(paths: VigivelaPaths, log: Logger): Promise<RunningService> {
  process.umask(0o077);
  ensurePrivateDir(paths.stateDir);
  ensurePrivateDir(paths.runtimeDir);
  const lock = lockFor(paths);

  let db: Database;
  let migrated: { before: number; after: number };
  try {
    const opened = openMigrated(paths.dbPath);
    db = opened.db;
    migrated = { before: opened.before, after: opened.after };
    removeStaleSocket(paths.socketPath);
    // Of a service that was killed.
    removeServiceAddress(paths.addressPath);
  } catch (error) {
    lock.release();
    throw error;
  }
  // Decided when the service starts, and again when a person asks it to look
  // (wall.look): what confines executor processes and check commands. The
  // service's own directories are never shown behind it, judged by where they
  // really are (a project's files are copied and shown by location). The
  // directories it shows besides the system's come from VIGIVELA_WALL_READ
  // where the service's environment sets it, else from the machine's
  // settings; the two are never merged. A setting it does not know keeps the
  // service from starting.
  // Claude Code's login of Vigivela's own: checked now, its enclosing directory kept from every walled process, and
  // named for every process of the program (process.env is what a spawned process inherits from). The service's own
  // CLAUDE_CONFIG_DIR is never passed on. A refused place is no login: the check before a run says so.
  // An exchange of the login that a service which ended in between left half done is repaired first, before the place of
  // the login is checked.
  const namedLogin = claudeLoginDir(process.env, paths.stateDir);
  const loginPlace = isAbsolute(namedLogin) ? resolve(namedLogin) : null;
  const newPlace = loginPlace === null ? null : newPlaceOf(loginPlace);
  if (loginPlace !== null && newPlace !== null) {
    try {
      const repaired = repairLoginExchange(db, loginPlace, newPlace, () => new Date().toISOString());
      if (repaired !== 'nothing') log(`claude login: an exchange left unfinished was repaired (${repaired})`);
    } catch (error) {
      log(`claude login: an exchange left unfinished could not be repaired: ${(error as NodeJS.ErrnoException).code ?? 'error'}`);
    }
  }
  const login = checkClaudeLogin(process.env, paths);
  if (login.ok) process.env.CLAUDE_CONFIG_DIR = login.dir;
  else {
    delete process.env.CLAUDE_CONFIG_DIR;
    log(`claude login: not used, ${login.reason}`);
  }
  // The new place for a sign-in is kept from every wall from the start, though it does not exist yet.
  const hiddenNew = login.ok && newPlace !== null ? [join(realPath(dirname(newPlace)), basename(newPlace))] : [];
  const codexFixture = codexAccountFixture();
  let codexControlsRecovered = false;
  try { codexControlsRecovered = await recoverCodexControls(db, () => new Date().toISOString()); }
  catch { log('codex login: leftover control process records could not be recovered'); }
  if (!codexControlsRecovered) log('codex login: a leftover control process could not be stopped');
  const otherLoginPlaces = [...(login.ok ? [login.enclosing] : []), ...(newPlace === null ? [] : [newPlace])];
  const recheckCodex = () => checkCodexHome(process.env, paths, otherLoginPlaces);
  const codexHome = checkCodexHome(process.env, paths, otherLoginPlaces, codexFixture !== null || CODEX_NATIVE_RELEASED);
  if ((codexFixture !== null || CODEX_NATIVE_RELEASED) && codexHome.ok && codexControlsRecovered) {
    repairLoginExchange(db, codexHome.dir, newPlaceOf(codexHome.dir), () => new Date().toISOString(), CODEX_CLI);
  }
  const codexHidden = codexHome.ok ? [codexHome.enclosing, newPlaceOf(codexHome.dir)] : [];
  const hidden = [paths.stateDir, paths.runtimeDir, ...(login.ok ? [login.enclosing] : []), ...codexHidden, ...codexOwnerPaths(process.env), ...toolLogins(process.env, homedir())].map(realPath).concat(hiddenNew);
  // Kept from here on: a link on the PATH may belong to the terminal the service was started in.
  const leads = whereDirsLead(process.env.PATH);
  const detect = (inputs: WallInputs): Promise<Wall> =>
    detectWall({ mode: process.env.VIGIVELA_WALL, read: wallReadValue(inputs, process.env), hidden: [...hidden, ...toolLogins(process.env, homedir(), inputs.directories)], path: process.env.PATH, leads, helperDir: join(paths.stateDir, 'wall'), randomPorts: process.env.VIGIVELA_WALL_PORTS !== 'usual', tools: process.env, log });
  const NOTHING: WallInputs = { source: 'none', directories: [] };
  let wall: SwitchableWall<WallInputs>;
  try {
    // Before a wall is chosen: the service that was killed may have had another one.
    endLeftoverBridges(join(paths.stateDir, 'wall'), log);
    const inputs = wallInputsNow(db, process.env);
    wall = new SwitchableWall(await detect(inputs), inputs);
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
  log(describeWall(wall));
  const health: HealthResult = {
    service: SERVICE_NAME,
    protocolVersion: PROTOCOL_VERSION,
    version: VERSION,
    pid: process.pid,
    stateDir: paths.stateDir,
    socketPath: paths.socketPath,
    startedAt: new Date().toISOString(),
    containment: wall.containment,
    wallReadFrom: wall.madeFrom.source,
  };
  // What the service says of its wall is read from the wall in force each time, not copied: a look, whether it
  // succeeds or not, cannot leave it saying what the wall was.
  Object.defineProperties(health, {
    containment: { enumerable: true, get: () => wall.containment },
    wallReadFrom: { enumerable: true, get: () => wall.madeFrom.source },
  });
  const now = (): string => new Date().toISOString();
  // Every act of a person is an entry of the journal; the keeper writes the refusals, bounded, and the acts written
  // where they are dispatched. It is also the one keeper of the service's own errors, which the engine, the notices
  // and the requests tell it of.
  const keeper = new JournalKeeper({ db, now, log });
  // The start is an entry, written before anything else of this run (and before the socket takes requests): with what
  // the start finds of the service before it, an upgrade, a program at another version and a wall that changed. A start
  // that cannot be written goes on, with a line of the log.
  const askedEnv = (): NodeJS.ProcessEnv => wall.environment(process.env, { hosts: [], inherit: CLAUDE_CODE_INHERIT });
  let startId: string | null = null;
  // The version of each executor's program last seen, for the looks that follow.
  let programsSeen = new Map<string, { program: string | null; version: string }>();
  try {
    const facts: StartFacts = {
      version: VERSION,
      pid: process.pid,
      host: hostname(),
      database: migrated,
      programs: await lookAtPrograms(process.env, askedEnv(), login.ok),
      wall: wallSeen(wall, wall.madeFrom.source, wall.madeFrom.directories, process.env),
      ...startVariables(process.env, credentialVariablesNamed(db)),
    };
    const started = recordStart(db, facts, now);
    startId = started.startId;
    programsSeen = started.seen;
  } catch (error) {
    log(`journal: the start could not be written: ${(error as Error)?.message ?? String(error)}`);
  }
  // A start that does not finish stops with an entry that says so, so that the next start does not take it for a
  // service that ended without a stop.
  const startFailed = (error: unknown): void =>
    keeper.stop({ kind: 'service.stop', outcome: 'failed', code: 'start_failed', message: `The start did not finish: ${(error as Error)?.message ?? String(error)}`, payload: { start: startId, by: 'start_failed' } });
  // A look at Claude Code's program that finds another version than the last one seen is an entry with both.
  const programLooked = (host: { program: string | null; version: string | null }): void => {
    if (host.version === null) return;
    const before = programsSeen.get(CLAUDE_CODE) ?? null;
    if (before?.version === host.version) return;
    const after = { program: host.program, version: host.version };
    programsSeen.set(CLAUDE_CODE, after);
    keeper.noted({ kind: 'service.program', payload: { executor: CLAUDE_CODE, before, after, start: startId } });
  };
  // What is installed is looked for in the service's own environment, and
  // asked who pays in the one its process is started with: the service's own
  // where no wall is in force, the few variables a wall lets through otherwise.
  // The Mac wall closes the keychain, where Claude Code keeps its login on a Mac: behind it the login must be a file.
  // Every look is counted as one outside any turn, unless the call that makes it holds one.
  const probe = (): ReturnType<typeof probeClaudeCode> =>
    !login.ok
      ? Promise.resolve({ status: 'login_required', program: null, version: null, billingSource: null, detail: NO_OWN_LOGIN })
      : engine.turns
          .counted('look', () => probeClaudeCode(process.env, wall.environment(process.env, { hosts: [], inherit: CLAUDE_CODE_INHERIT }), { loginAsFile: process.platform === 'darwin' && wall.containment.mode === 'srt' }))
          .then((host) => {
            programLooked(host);
            return host;
          });
  const readCredential = credentialReader(process.env, paths.stateDir);
  const codexTurns = new Turns();
  const codexPolicy = new CodexPolicyHolder(codexFixture ? fixtureCodexPolicy(codexFixture) : null, async (signal) => {
    const source = findCodexProgram(process.env);
    if (!source.ok) throw new Error(source.reason);
    return stageNativeCodexPolicy(source.program, hidden, wall, signal);
  }, CODEX_NATIVE_RELEASED, () => codexProgramMark(process.env));
  const releaseCodexPolicy = (): void => {
    try { codexPolicy.release(); }
    catch { log('codex: the disposable executable could not be removed'); }
  };
  const codexAccount = new CodexAccount({ home: codexHome, recheck: recheckCodex, policy: () => codexPolicy.current, prepared: () => codexPolicy.refreshed(), closed: () => codexPolicy.closed, unprepared: () => codexPolicy.problem, env: process.env, scratch: join(paths.stateDir, 'work'), accountKeyPath: paths.accountKeyPath, hidden, wall, turns: codexTurns, db, recovered: codexControlsRecovered });
  const executors = new ExecutorRegistry(db, loadExecutor(log), probe, readCredential, process.env, codexAccount);
  let engine: Engine;
  // The test faults, the engine's and one of the requests' (request_error).
  let faults = new Set<Fault>();
  try {
    faults = loadFaults(log);
    engine = new Engine({ db, codexTurns, executors: executors.source, log, now, faults, errors: keeper, readCredential, workBase: join(paths.stateDir, 'work'), canaryBase: join(paths.stateDir, 'canaries'), wall, browser: () => browserHere(process.env, homedir()), hidden, rules: rulesFrom(db), claudeLogin: () => (login.ok ? checkClaudeLogin(process.env, paths) : login) });
    // Before the socket takes requests, so no decision can start a step while
    // a process a crashed service left running is still being stopped.
    // A test-only view of the turns: each change is written to the named file as one line.
    const turnsFile = process.env.VIGIVELA_TEST_TURNS_FILE;
    if (turnsFile) engine.turns.onChange = (snapshot) => appendFileSync(turnsFile, `${JSON.stringify(snapshot)}\n`);
    await engine.stopLeftoverProcesses();
    await settleNotices(db, now);
    finishRemovals(db, engine, now);
  } catch (error) {
    startFailed(error);
    releaseCodexPolicy();
    await wall.close();
    control.remove();
    db.close();
    lock.release();
    throw error;
  }
  // Looking for the wall again: with the inputs of now, only while no process
  // of any call runs. A call that starts meanwhile waits for the new wall
  // (SwitchableWall), and everything that answers about the wall reads it
  // from the same place, so health says what the wall in force is.
  const wallKeeper: WallKeeper = {
    builtFrom: () => wall.madeFrom,
    inputsNow: () => wallInputsNow(db, process.env),
    look: async () => {
      // A preparation of Codex runs behind the wall, and the wall is not replaced under it.
      await codexPolicy.settled();
      const inputs = wallKeeper.inputsNow();
      await lookForWallAgain(wall, { detect: () => detect(inputs), running: () => workRunning(db), inputs, nothing: NOTHING, log, errors: keeper });
      log(`wall: looked for again (directories from ${inputs.source === 'none' ? 'nowhere' : inputs.source === 'machine' ? "the machine's settings" : 'VIGIVELA_WALL_READ'}): ${describeWall(wall)}`);
      // The wall may only now be in force: prepare the Codex executable again if it could not be.
      if (codexPolicy.current === null) {
        await codexPolicy.prepare().then(
          policy => { if (policy) log('codex: the executable was prepared'); },
          () => log(`codex: the executable could not be prepared: ${codexPolicy.problem}`),
        );
      }
    },
  };
  // The adapter of a candidate executor, for a try-out: the kinds the registry makes for a project's choice, with the
  // same probe and the same way to read a key. The model API has no project, so its key is never a project's.
  const adapterFor = (executor: string, settings: ChoiceSettings): ExecutorAdapter | null => {
    if (executor === CLAUDE_CODE) return new ClaudeCodeExecutor({ ...settings, callTimeoutSeconds: callLimitSeconds(settings.callTimeoutSeconds, process.env) }, probe);
    if (executor === CODEX_CLI) return new CodexExecutor(settings, async () => codexAccount.launch(), () => codexAccount.facts());
    if (executor === MODEL_API && settings.credential !== undefined) return new ModelApiExecutor({ ...settings, credential: settings.credential }, '', readCredential, process.env);
    return null;
  };
  const notices = new Notifier({ db, engine, now }, process.env, log, keeper);
  const watched = new RequestKeeper({ db, engine, env: process.env, log, errors: keeper });
  // The exchange of Vigivela's own login: the program is asked in the new place, in the same environment it is asked in for the login's own.
  const exchangeFaults = loadExchangeFaults(log);
  const reservationSeconds = Number(process.env.VIGIVELA_LOGIN_RESERVATION_SECONDS);
  let logout: LogoutRunner | undefined;
  // A look at a login of Claude Code in a directory (the program's own `--version` and `auth status --json`; it spends no quota).
  const lookAtLogin = (dir: string): Promise<ClaudeCodeHost> =>
    engine.turns.counted('look', () =>
      probeClaudeCode({ ...process.env, CLAUDE_CONFIG_DIR: dir }, { ...wall.environment(process.env, { hosts: [], inherit: CLAUDE_CODE_INHERIT }), CLAUDE_CONFIG_DIR: dir }, { loginAsFile: process.platform === 'darwin' && wall.containment.mode === 'srt' }),
    );
  const exchanger = new LoginExchanger({
    otherHeld: () => logout?.isHeld() === true,
    db,
    now,
    log,
    loginDir: login.ok ? login.dir : null,
    refused: login.ok ? null : login.reason,
    turns: engine.turns,
    program: async () => (await executors.connections(null)).claudeCode.program,
    probe: lookAtLogin,
    fingerprintOf: accountFingerprintOf,
    kick: (orderId) => engine.kick(orderId),
    boundMs: () => longestCallSeconds(db) * 1000,
    lapseMs: (Number.isFinite(reservationSeconds) && reservationSeconds > 0 ? reservationSeconds : LOGIN_RESERVATION_SECONDS) * 1000,
    fault: (point) => {
      if (!exchangeFaults.has(point)) return;
      log(`test fault: stopping hard at ${EXCHANGE_FAULT_PREFIX}${point}`);
      endNow();
    },
  });
  // The sign-out of that login: the program's own `auth logout`, with the login's place as its configuration directory and in the
  // same environment the looks at it have. On a Mac under the profile that keeps the keychain closed, as the sign-in runs.
  logout = new LogoutRunner({
    otherHeld: () => exchanger.isHeld(),
    db,
    log,
    loginDir: login.ok ? login.dir : null,
    refused: login.ok ? null : login.reason,
    turns: engine.turns,
    program: async () => (await executors.connections(null)).claudeCode.program,
    now,
    probe: lookAtLogin,
    fingerprintOf: accountFingerprintOf,
    signOut: (program, dir) =>
      new Promise<boolean>((done) => {
        const env = { ...wall.environment(process.env, { hosts: [], inherit: CLAUDE_CODE_INHERIT }), CLAUDE_CONFIG_DIR: dir };
        let argv = [program, 'auth', 'logout'];
        if (process.platform === 'darwin') {
          const homes = [homedir(), realPath(homedir())];
          argv = ['/usr/bin/sandbox-exec', '-p', keychainClosedProfile(homes, RENEWAL_CLOSE_SERVICES), ...argv];
        }
        try {
          const child = spawn(argv[0] ?? program, argv.slice(1), { env, cwd: tmpdir(), stdio: 'ignore', timeout: 60_000 });
          child.once('error', () => done(false));
          child.once('close', (code) => done(code === 0));
        } catch {
          done(false);
        }
      }),
    boundMs: () => longestCallSeconds(db) * 1000,
    lapseMs: (Number.isFinite(reservationSeconds) && reservationSeconds > 0 ? reservationSeconds : LOGIN_RESERVATION_SECONDS) * 1000,
  });
  const codexDir = codexHome.ok ? codexHome.dir : null;
  const codexExchanger: LoginExchanger = new LoginExchanger({
    agent: CODEX_CLI, db, now, log, loginDir: codexDir,
    refused: codexHome.ok ? null : codexHome.reason, turns: codexTurns,
    otherHeld: () => codexLogout.isHeld(),
    program: async () => codexAccount.program, probe: dir => codexAccount.probe(dir), fingerprintOf: host => codexAccount.fingerprintOf(host),
    kick: orderId => engine.kick(orderId), boundMs: () => longestCallSeconds(db, CODEX_CLI) * 1000,
    lapseMs: (Number.isFinite(reservationSeconds) && reservationSeconds > 0 ? reservationSeconds : LOGIN_RESERVATION_SECONDS) * 1000,
  });
  const codexLogout: LogoutRunner = new LogoutRunner({
    agent: CODEX_CLI, db, log, loginDir: codexDir,
    refused: codexHome.ok ? null : codexHome.reason, turns: codexTurns,
    otherHeld: () => codexExchanger.isHeld(),
    program: async () => codexAccount.program, signOut: (program, dir) => codexAccount.signOut(program, dir),
    now, probe: dir => codexAccount.probe(dir), fingerprintOf: host => codexAccount.fingerprintOf(host),
    boundMs: () => longestCallSeconds(db, CODEX_CLI) * 1000,
    lapseMs: (Number.isFinite(reservationSeconds) && reservationSeconds > 0 ? reservationSeconds : LOGIN_RESERVATION_SECONDS) * 1000,
  });
  // What the page asks (src/service/dashboard.ts): whoever asks holds the page's key. A decision made there is the owner's,
  // through the interface `page`, and an entry of the journal as every act is. No process stands behind it that the kernel
  // could name, so without a wall, where the agents could take the key out of the browser's files, the page only reads.
  const answerPage = async (method: PageMethod, params: unknown): Promise<Answer> => {
    let act: Act | null = null;
    try {
      if (isPageOnly(method)) return { ok: true, result: await answerPageOnly(ctx, method, params) };
      const refuse = (): never => {
        throw new VigivelaError('not_authorized', `The page does not do this: ${method}.`);
      };
      if (!isPageAct(method)) return { ok: true, result: await dispatch(ctx, method, params, refuse, null, null, keeper) };
      act = keeper.open(method, journalCaller(null, { unproven: 'asked through the page of the service' }));
      act.admitted = true;
      act.via = 'page';
      const requester = (act.requester = accountName());
      if (!engine.wallInForce()) throw new VigivelaError('not_authorized', 'No wall is in force, so the page only shows: without one the coding agents could decide here in your name. Decide with the command, or see "vigivela doctor" for the wall.');
      const asked = method === 'machine.change' ? parsePageMachineChange(params) : method === 'project.init' ? parsePageInit(params) : parsePageDecision(params);
      return { ok: true, result: await dispatch(ctx, method, { ...asked, requester }, refuse, 'page', act, keeper) };
    } catch (error) {
      if (act) keeper.refused(act, error);
      if (!(error instanceof VigivelaError)) keeper.failed({ kind: 'error.request', place: `page: ${method}`, error, projectId: act?.projectId ?? null, orderId: act?.orderId ?? null, payload: { method, act: act?.entryId ?? null } });
      return errorAnswer(error, log);
    }
  };
  const dashboard = new Dashboard({ files: PAGE_FILES, dir: paths.runtimeDir, port: () => dashboardPort(process.env, latestMachineSettings(db)?.dashboard ?? null), answer: answerPage, log });
  const ctx: ServiceContext = { db, health, engine, executors, wall: wallKeeper, adapterFor, notices, dashboard, watched, login: exchanger, logout, codex: { account: codexAccount, login: codexExchanger, logout: codexLogout }, now, journal: keeper };

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });
  let closing: Promise<void> | undefined;
  let server: SocketListener<Connection> | undefined;
  // The connections open now, and the answers under way: a stop lets each answer reach its client.
  const connections = new Set<Socket<Connection>>();
  const answering = new Set<Promise<void>>();

  const close = (reason: StopReason = { by: 'program' }): Promise<void> => {
    closing ??= (async () => {
      // A graceful stop lets in-flight answers (including a shutdown reply)
      // reach their clients. Then remove the socket, the database and finally the lock: the
      // next service can only start once all of this is done. A try-out under way is a request that waits for
      // an answer: it is stopped first, so that it does not hold the stop up for its time limit. So is the trial of
      // a program that tells the owner, and one that runs.
      engine.abortTryouts();
      exchanger.stop();
      logout?.stop();
      codexExchanger.stop();
      codexLogout.stop();
      // Nothing is awaited before the answers under way are written: an await here let the answer to a shutdown be
      // cut off, and `vigivela service stop` failed with "closed the connection without an answer" (seen on Linux
      // and, every time, on a Mac; test/integration/service.test.ts).
      const codexStopped = Promise.all([codexAccount.stop(), codexPolicy.stop()]);
      const noticesStopped = notices.stop();
      const watchStopped = watched.stop();
      const pageStopped = dashboard.stop();
      server?.stop();
      // Each answer under way is written whole (or its client went away first).
      await Promise.allSettled([...answering]);
      await codexStopped;
      await pageStopped;
      // What is left had not sent its request, or came while the service stopped.
      for (const socket of connections) if (socket.data?.phase === 'line' || socket.data?.phase === 'http') socket.end();
      server?.stop(true);
      await engine.stop();
      await watchStopped;
      releaseCodexPolicy();
      await noticesStopped;
      // After the last process behind it ended: what the wall itself keeps running.
      await closeWall(wall, log, keeper);
      try {
        unlinkSync(paths.socketPath);
      } catch {
        // Already gone.
      }
      removeServiceAddress(paths.addressPath);
      control.remove();
      // The stop is the last entry of this run: it names the start, and how the service was stopped.
      const stop: ServiceNote = { kind: 'service.stop', payload: { start: startId, ...reason } };
      keeper.stop(stop);
      db.close();
      lock.release();
      log(`service stopped (${reason.by === 'signal' ? `signal ${reason.signal}` : reason.by === 'person' ? 'asked by a person' : 'by the program that ran it'})`);
      resolveClosed();
    })();
    return closing;
  };

  // One request: its line, and the process that opened its connection. Never throws: an error is the answer.
  const answer = async (text: string, peer: Peer): Promise<Answer> => {
    let act: Act | null = null;
    let counts = false;
    // The method asked for, as far as it was read: the entry of an error names it.
    let asked: string | null = null;
    try {
      const request = parseRequestLine(text);
      const method = request.method;
      asked = method;
      if (!isRpcMethod(method)) throw new VigivelaError('invalid_request', `Unknown method "${method}".`);
      // The health is answered whatever protocol the client speaks, so that it can say that the versions differ.
      if (method !== 'health' && request.protocol !== PROTOCOL_VERSION) {
        throw new VigivelaError('service_mismatch', `This service (version ${VERSION}) speaks protocol ${PROTOCOL_VERSION}, and the request is of protocol ${request.protocol}.`);
      }
      // A request that reached a stopping service is not taken; the health still answers while it stops.
      if (closing !== undefined && method !== 'health') throw new VigivelaError('service_unavailable', 'The service is stopping.');
      const caller = callerOf(request, control, peer);
      // A person's act: an entry of the journal however it ends, with what the client said of itself and the process
      // the kernel named. project.init is one only once it accepts.
      act = isActKind(method) ? keeper.open(method, journalCaller(caller.reported, peer)) : null;
      counts = method !== 'project.init';
      const admit = (): Interface => {
        counts = true;
        const admitted = admitPerson(caller, method, log);
        if (act) {
          act.admitted = true;
          act.via = admitted;
        }
        // What the client said of itself is refused once the request is admitted, so that a refusal names it.
        if (caller.reportedError) throw caller.reportedError;
        return admitted;
      };
      // Whatever is not reading acts in a person's name and is admitted
      // before its parameters are looked at. project.init decides by its mode.
      const via = READ_METHODS.includes(method) || method === 'project.init' ? null : admit();
      const body = request.params;
      const requester = (body as { requester?: unknown } | null)?.requester;
      if (act && typeof requester === 'string' && requester !== '' && requester.length <= 256) act.requester = requester;
      if (method === 'shutdown') {
        // Written before it takes effect.
        if (act) keeper.done(act, {});
        void close({ by: 'person', act: act?.entryId ?? null });
        return { ok: true, result: { schemaVersion: SCHEMA_VERSION, stopping: true } };
      }
      // A test fault: an error nobody foresaw in a person's submission, once it was admitted and read.
      if (method === 'order.submit' && faults.has('request_error')) throw new Error('test fault: request_error');
      // A request about Codex is answered once its executable is prepared, or could not be; one updated since is tried again.
      if ((body as { agent?: unknown } | null)?.agent === CODEX_CLI) await codexPolicy.refreshed();
      return { ok: true, result: await dispatch(ctx, method, body, admit, via, act, keeper) };
    } catch (error) {
      if (act && counts) keeper.refused(act, error);
      const refused = errorAnswer(error, log);
      // An error the service did not foresee is its own, beside the person's act it broke off (which the entry names).
      if (!(error instanceof VigivelaError)) {
        const written = act !== null && counts ? act : null;
        keeper.failed({
          kind: 'error.request',
          place: `request: ${asked ?? 'unknown'}`,
          error,
          projectId: written?.projectId ?? null,
          orderId: written?.orderId ?? null,
          payload: { method: asked, act: written?.entryId ?? null },
        });
      }
      return refused;
    }
  };

  // The idle timer of a connection: started again at each sign of progress, stopped while the service makes the answer.
  const idleCloseMs = testTimes(process.env).idle_close_ms ?? IDLE_CLOSE_MS;
  const arm = (socket: Socket<Connection>): void => {
    const c = socket.data;
    if (c.idle !== null) clearTimeout(c.idle);
    c.idle = setTimeout(() => socket.terminate(), idleCloseMs);
  };
  const disarm = (socket: Socket<Connection>): void => {
    const c = socket.data;
    if (c?.idle != null) clearTimeout(c.idle);
    if (c) c.idle = null;
  };
  // Write what is left of the answer, as far as the socket takes it now; the rest when it drains. A client that stops
  // reading is closed after the idle time, so that it holds no stop. Once all of it is written, the service closes its
  // side, and the connection ends when the client closes its own (or after the idle time).
  const flush = (socket: Socket<Connection>): void => {
    const c = socket.data;
    if (c.out === null) return;
    arm(socket);
    while (c.written < c.out.length) {
      const n = socket.write(c.out.subarray(c.written));
      if (n <= 0) return;
      c.written += n;
    }
    c.out = null;
    c.phase = 'answered';
    socket.end();
    c.settled.resolve();
  };
  const send = (socket: Socket<Connection>, text: string): void => {
    socket.data.out = Buffer.from(text, 'utf8');
    socket.data.written = 0;
    flush(socket);
  };
  // A request that begins as HTTP, as a client of protocol 1 sends it, gets the health once, in HTTP, whatever it asked:
  // that client then says that the versions differ.
  const httpHealth = (): string => {
    const body = JSON.stringify(health);
    return `HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${Buffer.byteLength(body, 'utf8')}\r\nConnection: close\r\n\r\n${body}`;
  };
  // The native calls of this system, or the test fault's in their place.
  const native = loadPeerFault(log) ?? nativeCalls();
  if ('unavailable' in native) log(`peer: the process that sends a request is not proven here: ${native.unavailable}`);

  try {
    server = Bun.listen<Connection>({
      unix: paths.socketPath,
      // A client that shuts its side of the connection after its line gets no answer: Bun closes the connection at
      // the client's FIN, with allowHalfOpen too (Bun 1.3.11, seen with a client in Python). This client never does.
      socket: {
        open(socket) {
          // The kernel's word on the other end, before anything is read. Bun gives the descriptor of an accepted
          // socket as `fd`, which its types do not declare (tasks/2026-12-21-audit-trail-inventory/spec.md, 1.1).
          const fd = (socket as unknown as { fd?: unknown }).fd;
          socket.data = { peer: readPeer(typeof fd === 'number' ? fd : undefined, { native }), chunks: [], size: 0, phase: 'line', out: null, written: 0, settled: Promise.withResolvers<void>(), idle: null };
          connections.add(socket);
          arm(socket);
        },
        data(socket, chunk) {
          const c = socket.data;
          if (c.phase !== 'line' && c.phase !== 'http') return;
          arm(socket);
          if (c.size === 0 && c.phase === 'line' && /^\s*[A-Z]/.test(chunk.subarray(0, 16).toString('latin1'))) c.phase = 'http';
          c.chunks.push(Buffer.from(chunk));
          c.size += chunk.length;
          const buffered = c.chunks.length === 1 ? (c.chunks[0] as Buffer) : Buffer.concat(c.chunks);
          c.chunks = [buffered];
          if (c.phase === 'http') {
            const extent = httpExtent(buffered);
            if ((extent !== null && c.size >= extent) || c.size > MAX_LINE_BYTES) {
              c.phase = 'answered';
              c.chunks = [];
              send(socket, httpHealth());
            }
            return;
          }
          const newline = buffered.indexOf(10);
          if (newline < 0) {
            // Past the bound with no end in sight: refused as a body over the bound was. The rest is read and dropped.
            if (c.size > MAX_LINE_BYTES) {
              c.phase = 'answering';
              c.chunks = [];
              send(socket, `${JSON.stringify(errorAnswer(tooLarge(), log))}\n`);
            }
            return;
          }
          c.phase = 'answering';
          c.chunks = [];
          // A request under way may take as long as its method does; the client keeps its own time limit.
          disarm(socket);
          // Under way until its answer is written whole: counted before the request is looked at, so that a stop it
          // sets off itself (shutdown) waits for its answer too.
          const underWay = c.settled.promise;
          answering.add(underWay);
          void underWay.then(() => answering.delete(underWay));
          const text = buffered.subarray(0, newline).toString('utf8');
          void (async () => {
            let line: string;
            try {
              line = JSON.stringify(await answer(text, c.peer));
            } catch (error) {
              line = JSON.stringify(errorAnswer(error, log));
            }
            send(socket, `${line}\n`);
          })();
        },
        drain(socket) {
          flush(socket);
        },
        close(socket) {
          disarm(socket);
          connections.delete(socket);
          socket.data?.settled.resolve();
        },
        error(socket) {
          disarm(socket);
          connections.delete(socket);
          socket.data?.settled.resolve();
        },
      },
    });
    chmodSync(paths.socketPath, 0o600);
    writeServiceAddress(paths.addressPath, { pid: process.pid, socketPath: paths.socketPath });
  } catch (error) {
    server?.stop(true);
    startFailed(error);
    releaseCodexPolicy();
    await wall.close();
    control.remove();
    db.close();
    lock.release();
    throw error;
  }

  log(`service ${VERSION} listening on ${paths.socketPath} (pid ${process.pid}, state ${paths.stateDir})`);
  // Only now, and beside the work: a Mac takes about 3 s over it, and most of the work needs no Codex. What does waits for it.
  const codexPrepared = codexPolicy.prepare().catch(() => {
    if (closing === undefined) log(`codex: the executable could not be prepared: ${codexPolicy.problem}`);
  });
  engine.recover();
  // An exchange the repair found made, with its orders not yet retried: they go on now that the engine is running, and the
  // record is closed in the same transaction as the retries, so that a later start retries nothing again.
  try {
    const closed = finishExchange(db, now, log, { onlyRenamed: true, repair: true });
    if (closed !== null) {
      log(`claude login: the exchange left open went on after the start: ${closed.went.length} order(s) retried, ${closed.failed.length} not`);
      for (const o of closed.went) engine.kick(o.orderId);
    }
  } catch (error) {
    log(`claude login: the orders that waited could not be retried at the start: ${(error as Error).message}`);
  }
  void codexPrepared.then(() => {
    // Not enabled either once the service stops: its database may be closed by then.
    if (!codexAccount.enabled) return;
    try {
      const closed = finishExchange(db, now, log, { onlyRenamed: true, repair: true, agent: CODEX_CLI });
      if (closed) for (const order of closed.went) engine.kick(order.orderId);
    } catch {
      log('codex login: the orders that waited could not be retried at the start');
    }
  });
  notices.start();
  watched.start();
  await dashboard.settle();
  return { health, closed, close };
}
