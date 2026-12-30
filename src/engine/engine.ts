// The order engine: a LangGraph graph per order revision, checkpointed in the
// service database, driven by a scheduler that runs one order at a time.
//
// The graph only coordinates. Official state lives in the order tables and
// changes only through transition(). Every node reloads that state before it
// acts, because LangGraph may run a node again on resume; the graph pauses with
// interrupt() whenever the order waits for a person or an executor, and a
// decision recorded by a handler resumes it.
import { execFile } from 'node:child_process';
import { chmodSync, closeSync, fstatSync, existsSync, mkdirSync, lstatSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { homedir } from 'node:os';
import { basename, dirname, join, relative } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { Annotation, Command, END, interrupt, START, StateGraph } from '@langchain/langgraph';
import type {
  ArtifactRef,
  Authorization,
  BlockPath,
  Budget,
  CanaryCase,
  CanaryRun,
  CanarySource,
  CanaryVariant,
  CanaryVariantResult,
  ChangedScript,
  ChecksTried,
  CommandCheck,
  CommandRun,
  ContextVersion,
  Criterion,
  CriterionReview,
  DecisionCommand,
  FoundCheck,
  Gate,
  GateMode,
  LeftOutChange,
  OrderState,
  Question,
  RefusedWrite,
  Review,
  UsageEntry,
  WorkKind,
  WorkOrder,
  WorkOrderField,
  Passing,
} from '../core/contracts.ts';
import type { Waits, WaitingCause } from '../core/causes.ts';
import { CANARY_VARIANTS, RENEWAL_EVENT_KIND, SCHEMA_VERSION, WORK_ORDER_FIELDS } from '../core/contracts.ts';
import { isRunning, startChild, stopGroup, type ProcessRecord, type StartedChild } from '../executor/process.ts';
import { takesLonger } from '../executor/adapter.ts';
import { answeredBy, modelsOfWork, workToLookAt, type LookWish } from '../executor/looks.ts';
import { hasHigherStep, lighterEffort, nextStep, WORK_EFFORTS, type Stepped, type WorkEffort, type WorkStep as EffortStep } from './steps.ts';
import { VigivelaError } from '../core/errors.ts';
import type { OrderId, ProjectId } from '../core/ids.ts';
import { newId } from '../core/ids.ts';
import { OneAtATime } from '../core/one-at-a-time.ts';
import { pathsNotToTouch } from '../core/order-form.ts';
import { pauses } from '../core/pauses.ts';
import { testTimes } from '../core/test-times.ts';
import { digestOf, landingPath, normalizeRelativePath, reachOf, resolveForRead, resolveForWrite, WorkspacePathError } from '../core/workspace.ts';
import {
  notToBeTouched,
  parseExecutorResponse,
  parseUsageEntry,
  rejectedAnswer,
  type AnsweredQuestion,
  type ContextDocument,
  type ExecutorAdapter,
  type TryoutResponse,
  type ExecutorChild,
  type ExecutorRequest,
  type ExecutorResponse,
  type ExecutorTools,
  type RunnableChecks,
  type RenewalAnswer,
  type RenewRequest,
  type RenewResult,
  type SpawnOptions,
  type UnavailableReason,
  type WorkOrderProposal,
} from '../executor/adapter.ts';
import {
  EVALUATOR_OUTPUT_CHARS,
  parseArbitrateResponse,
  parseJudgeResponse,
  judgmentIds,
  parseNegotiateResponse,
  parseResolveResponse,
  PHASE_OF,
  roleActor,
  type ArbitrateRequest,
  type ArbitrateResponse,
  type ArbiterTools,
  type JudgeArtifact,
  type JudgeCriterion,
  type JudgeRequest,
  type JudgeResponse,
  type JudgeTools,
  type NegotiateRequest,
  type NegotiateResponse,
  type Objection,
  type ResolveRequest,
  type ResolveResponse,
  type RolePurpose,
  type RoleRequest,
  type RoleResponse,
  type RoleRun,
  type RoleTools,
} from '../executor/roles.ts';
import { CredentialError, type CredentialReader } from '../executor/credentials.ts';
import { capitalized, changeWords, placeWord, requestWord } from '../core/words.ts';
import { locksIn, staleIn, type LockName } from '../project/packages.ts';
import { inspectFile } from '../project/discovery.ts';
import { secretsDirOf } from '../project/secrets.ts';
import { transaction, type Database } from '../store/database.ts';
import {
  finishAttempt,
  getAttempt,
  answerQuestionAsResolver,
  recordShadowAnswer,
  getQuestion,
  questionReturnStep,
  getRevision,
  insertAgreementPoint,
  insertAttempt,
  insertQuestion,
  resolverAnswerers,
  listAttempts,
  listAttemptsAsMade,
  listEvents,
  listOpenProcessAttempts,
  listOrderAttempts,
  listQuestions,
  listWorkAnswers,
  answerQuestion,
  approveRevision,
  supersedeRevision,
  markAttemptApplied,
  markAttemptProcessEnded,
  insertEvent,
  recordAttemptImport,
  recordAttemptProcess,
  recordAttemptCircumstances,
  attemptModel,
  recordAttemptStep,
  recordAttemptModel,
  recordAttemptRefusals,
  recordChecksNotGiven,
  recordUsage,
  storedUsage,
  listUsage,
  saveDraft,
  type AttemptRefusals,
  type AttemptRow,
  type ImportRecord,
  type OrderEvent,
} from '../store/engine.ts';
import { getBlock, listBlocks, listPendingResumes, setBlockResume, type BlockRow } from '../store/blocks.ts';
import { finishRoleCall, getRoleCall, insertRoleCall, listOpenProcessRoleCalls, listRoleCalls, markRoleCallApplied, markRoleCallProcessEnded, recordRoleCallProcess, type RoleCallRow } from '../store/roles.ts';
import {
  activeAuthorization,
  activeClaim,
  insertAuthorization,
  endActiveClaim,
  getClaim,
  getIntent,
  insertArtifact,
  insertReview,
  listArtifacts,
  listIntents,
  listReviews,
  resolveIntent,
  upsertIntent,
  type ClaimRow,
} from '../store/execution.ts';
import { keepTry, lastTry, endCheckRun, insertCheckRun, latestCheckSet, listCheckRuns, listOpenCheckRuns, type CheckRunOutcome } from '../store/checks.ts';
import { deliveryOf, insertOrderRequest, insertOrderTree, orderRequestOf, orderTreeOf, recordDelivered, recordMove, recordTakenIn, updateOrderRequest, type OrderTreeRow } from '../store/deliveries.ts';
import { markInLine, markUpto, placeInSeries } from '../store/series.ts';
import { getOrderById, listOpenOrderIds, type OrderRow } from '../store/orders.ts';
import { latestMachineSettings } from '../store/machine.ts';
import { insertSystemDecision, latestPolicySet, ordersStartedSince, projectTokensSince, standingCommitment } from '../store/policy.ts';
import { activeHold, liftHold, recordRenewalEvent, renewalEventPayload, setHold } from '../store/login-holds.ts';
import { masked, short } from '../executor/claude-code.ts';
import type { ClaudeLoginCheck } from '../executor/claude-login.ts';
import { callBounds, openCall, type CallBounds, type CallOwner, type OpenCall } from '../store/calls.ts';
import { endTryout, listOpenProcessTryouts, listOpenTryouts, markTryoutProcessEnded, recordTryoutAccount, recordTryoutProcess, recordTryoutWalls, tryoutProcessOpen } from '../store/tryouts.ts';
import { latestExecutorChoice } from '../store/executors.ts';
import { allCaseIds, endRun, getCase, getRun, insertCase, insertHold, insertRun, latestRun, listCases, listHolds, listOpenProcessRuns, listOpenRuns, listTrials, markCaseRemoved, markRunProcessEnded, recordRunProcess, runProcessOpen, saveRunProgress } from '../store/canaries.ts';
import { OWNER_PLACES } from '../project/skill.ts';
import { getProjectById, getSources, projectRoots } from '../store/projects.ts';
import { hiddenKeyRoots, type RemovalFiles } from '../store/removals.ts';
import { NO_SERVICE_SINK, type ServiceError, type ServiceSink } from '../store/journal.ts';
import { baselineWarnings, changedSinceReview, commandVerdict, laterVerdict, packagesNote, readOnlyNote, reviewCriteria, REVIEWER, takeBaseline, versionLabel, versionsOnDisk, type CommandVerdict } from './checks.ts';
import { addBlockStep, endBlocks, facts, isWorkLoop, openBlock } from './blocks.ts';
import { BunSqliteSaver } from './checkpointer.ts';
import { Turns } from './turns.ts';
import { attemptsUsed, blockOrder, checkWriteClaim, claimStep, limitBeforeApproval, limitCommands, limitsBlock, limitUsedUp, remainingLimits, SERVICE_ACTOR, SERVICE_ERROR, serviceErrorReason, type ClaimOutcome, type LimitBeforeApproval, type Limits } from './claims.ts';
import { callsAsMade, lacksModel, limitPlan, limitRow, limitSentence, limitWaitOf, otherModelsEnded, passedOver, passingOf, timerMs, usableUntil, usesNoAttempt, type LimitWait } from './limit-wait.ts';
import { takeOverChecks } from './later-checks.ts';
import { titled, titledIn } from './request-text.ts';
import { acceptStanding, gateMode, mayResume, NO_RULES, personsBecause, resolverCaps, resumePlan, reviewStop, type Rules, type RulesSource, type UnavailableCause, withoutPlace } from './ladder.ts';
import { additionsOf, admissionVerdict, agreedSentence, attemptsOf, changeVerdict, extensionVerdict, negotiatedVerdict, type DraftFacts, type GateVerdict, type Negotiation, type SpendFacts } from './policy.ts';
import { arbiterConclusion, type ArbiterConclusion, arbiterNotPlayed, arbiterRequest, ARBITER_NO_TOKENS } from './arbiter.ts';
import { carryOver, objectionText, withAgreement } from './negotiation.ts';
import { changedIn, holdsScripts, runsByName, scriptsNow, scriptsPoint, SCRIPTS_POINT } from './changed-scripts.ts';
import { asksBefore, changedVerdict, changeOf, notTheWork, type OutsideTurn } from './outside-turn.ts';
import { CheckTrying, leftTrying, noteTrying, withEarlier, type TryAsk, type TryPlace } from './trying.ts';
import type { Machine } from './why-failed.ts';
import { evaluatorCriteria, failedBeside, findingsInProject, judgedReviews, judgeFailureSentence, judgeRequest, judgmentConclusion, leftToPerson, RUN_CAP, RUN_EMPTY, RUN_NOT_ALLOWED, RUNS_PER_CALL, runSeconds, type CallRun, type JudgmentConclusion } from './judging.ts';
import { SHIPPED_DIGEST } from './shipped-cases.ts';
import { evaluatorActor, Trials, type Evaluator, type RunAsked, type Standing } from './trials.ts';
import { heldAmong, lookTwice, togetherOf, WEAKER_LOOK, type Looker, type Looks } from './two-looks.ts';
import { readChecksFile } from '../project/checks-file.ts';
import { isE2e } from '../project/find-e2e.ts';
import { checkEnvironment, OUTPUT_TAIL_CHARS, runCommand, type CommandResult } from './command.ts';
import { listProjectDir, readProjectFile, replaceCopyFile, skillToOpen, ViewRefusal } from './projectview.ts';
import { openCanonicalDescriptor, readCanonicalLink } from './view-descriptor.ts';
import { AgentBroker, brokeredTools, type AgentActions, type AgentChild } from '../executor/agent-tools.ts';
import { findProgram, realPath, recordedWalls, within, type Wall, type WallView } from './wall.ts';
import { checkWarnings, draftProblems, notClear, notRunNow, pipelinesTouched, pipelineWarnings, restedOn, restsOnFile, secretsRefusal, stillAccepted, withinDeliverables, writeRefusal } from './registered.ts';
import { criteriaOf, earlierPoints, givenUpWords, ownCriteria, passedWords, pointsToTakeOver, type AgreementCriteria } from './earlier.ts';
import { GOES_ON, goesOnFrom, goingOnFor, TOOK_OVER, tookOver, withTakenOver, type GoesOn, type TookOver } from './going-on.ts';
import { hiddenAt, hiddenPathsOf, hiddenPlaces, workerCriterion, workerReview } from './holdout.ts';
import { failedReview, withoutOutput } from './sent-back.ts';
import { keepFiles, keepNewestCases, readCaseFile, referredVariant, removeCaseFiles, runOutcome, STEERING_NOTE, STEERING_NOTE_PATH, variantResult } from './canaries.ts';
import { changedLines, dropBefore, keepBefore, keptOrders, readBefore } from './before.ts';
import { carryExecutable, createWorkCopy, diffWorkCopy, digestOfOpen, dropLink, readManifest, recordCopyEdit, removeWorkCopy, workCopyAt, type Manifest, type WorkCopy, type WorkCopyDiff } from './workcopy.ts';
import { filesOf, OrderTrees, standingFiles, type OrdersStart } from './ordertree.ts';
import { closeOrder, JOINED, resultWords, untestedWords, type CloseInput } from './report.ts';
import { Requests, requestWait, type RequestNews } from './requests.ts';
import { doubtfulPass, fairRuns, needsNoPorts, nextRun } from './tests-here.ts';
import { byPlace, CLASHED, closeWithCarrier, hasJoined, heldBy, membersOf, notBegun, openLine, PUT_ON_TOP, seriesOf, standingOf, type Member } from './series.ts';
import { foundWords, variableValues, withoutSecrets } from './secret-search.ts';
import { knownSecrets } from './known-secrets.ts';
import { pageTool, type PageTool } from './browser.ts';
import { Calls } from './calls.ts';
import { CALL_ENDED_RUN, inTurn, type Turn } from './command-turn.ts';
import { loginEnvironment, loginShell, outsideEnvironment, stopMarked } from './outside.ts';
import { removeOrderTree, type CommitResult, type TakeResult } from './repository.ts';
import { isMarkedForAudit, shareInTenThousandths } from './audit.ts';
import { countUnjudgedOrders, insertAudit } from '../store/audits.ts';
import { measuredTokens, summarizeUsage } from './usage.ts';
import { goingOnFrom, loadOrder, transition } from './transitions.ts';

export { SERVICE_ACTOR };

export type Logger = (message: string) => void;

// Where the commands a review (or a canary replay) starts are recorded: for an
// order, check_runs; for a canary, nowhere but the run's own memory.
// What a call's process is recorded on: an attempt, or a role call. One process
// at a time per home, and the service stops it as the call ends or is stopped.
interface ProcessHome {
  orderId: string;
  // The ID of the attempt or the role call.
  id: string;
  what: 'attempt' | 'role call' | 'canary run' | 'try-out';
  // How the logs name whose it is, where that is not an order: `order <orderId>` is used without one.
  label?: string;
  // A process is on record that was not seen to end.
  open(): boolean;
  record(record: ProcessRecord): void;
  ended(now: string): void;
  // The role call this home belongs to, when it is one: a process starts only
  // while that very call is live, whatever other call the order has meanwhile.
  call?: { signal: AbortSignal; ended: () => boolean };
}

const whose = (home: ProcessHome): string => home.label ?? `order ${home.orderId}`;

interface RunRecorder {
  // `askedBy`: the worker asked for the run while it worked; absent for a review's own.
  started(run: { runId: string; criterionId: string; checkName: string; process: ProcessRecord; startedAt: string; roleCallId: string | null; argv: string[] | null; askedBy?: 'worker'; outside?: true }): void;
  ended(runId: string, outcome: CheckRunOutcome, result: CommandRun | null, at: string): void;
}

// The start command of a project's page, and the browser to open it in.
interface PageOffered {
  command: string;
  browser: string;
}

// One command that an agent has the service run: what starts it, and what is recorded of it.
interface AskedRun {
  argv: readonly string[];
  criterionId: string;
  checkName: string;
  record: { roleCallId: string | null; argv: string[] | null; askedBy?: 'worker' };
  timeoutMs: number;
  // What its call has left, for the wait for a turn and the command together.
  leftMs?: number;
  wrap: () => ReturnType<Wall['wrap']>;
}

const sentences = (...said: (string | null)[]): string | null => said.filter((s) => s !== null).join(' ') || null;

// Put the pointer to the version control of the order's worktree into a work copy, for one run of a check: the path it
// stands at, or null where the agent has made something of that name itself, which stays.
function lendMetadata(files: string, copy: string): string | null {
  const at = join(copy, '.git');
  try {
    writeFileSync(at, readFileSync(join(files, '.git')), { flag: 'wx' });
    return at;
  } catch {
    return null;
  }
}

// The same for a copy a check runs in, also where the files are the owner's own checkout: its `.git` is a directory there.
// Returns what the run has to see beside the copy.
function lendGit(files: string, copy: string): string[] {
  if (lendMetadata(files, copy) !== null) return [];
  const own = join(files, '.git');
  if (!lstatSync(own, { throwIfNoEntry: false })?.isDirectory()) return [];
  writeFileSync(join(copy, '.git'), `gitdir: ${own}\n`, { flag: 'wx' });
  return [own];
}

function takeBack(at: string): void {
  try {
    if (lstatSync(at).isFile()) rmSync(at);
  } catch {
    // Gone already.
  }
}

// Test-only fault points, honored only with the scripted test executor.
// Test switches, honored only together with the scripted test executor:
// crash_after_publish_write stops the service hard after a write and before it is
// recorded; race_second_worker makes a second worker contend for every execute claim;
// import_error breaks an import off after its first file; crash_after_failed_import
// stops the service hard once such an import is recorded. The rest raise an error the
// engine does not foresee, each time its point is reached, or with errors_once the first
// time only for each order: before the intake's call (intake_error) and once its answer is
// on record (intake_apply_error), the same for the work (work_error, work_apply_error), in a
// review (review_error), before the answer of a role is on record (role_error), where the end
// of a role call's process is recorded (role_process_end_error), where an order is set to wait
// (wait_error), and where the service starts a retry it owes (resume_error).
export const FAULTS = [
  'crash_after_publish_write',
  'race_second_worker',
  'import_error',
  'crash_after_failed_import',
  // The steps of an order that works on a branch of its own (ordertree.ts), each just before it is recorded.
  'crash_with_half_a_tree',
  'crash_after_order_commit',
  'crash_before_order_moves',
  'crash_after_take',
  // The branch of an order is at the remote, and nothing is on record of it (requests.ts).
  'crash_after_push',
  'intake_error',
  'intake_apply_error',
  'work_error',
  'work_apply_error',
  'review_error',
  'role_error',
  'role_process_end_error',
  'wait_error',
  'resume_error',
  // An error nobody foresaw in a person's request (order.submit), raised by the service and not by the engine.
  'request_error',
  'errors_once',
] as const;
export type Fault = (typeof FAULTS)[number];

const GraphState = Annotation.Root({
  orderId: Annotation<string>(),
  revision: Annotation<number>(),
});
type GraphValues = typeof GraphState.State;

// What a paused graph waits for: the order state version it paused at.
interface PauseMarker {
  orderId: string;
  state: OrderState;
  stateVersion: number;
}

// What ends the work for a project that is being removed. Nobody reads it: its orders go with it.
const LEAVING = 'The project is being removed.';

// An ID that may name a place in the state directory: a person may have chosen it, and it leads nowhere else.
const NAMES_A_PLACE = /^(?!\.+$)[A-Za-z0-9_.:-]{1,128}$/;

type WorkStep = 'intake' | 'execute' | 'review';
type NodeName = WorkStep | 'wait';

// How long after an error nobody foresaw the same is tried once more: what passes by itself need not reach a person.
const SECOND_TRY_MS = 5_000;
// The product's, or the one a drill set (src/core/test-times.ts). It is read where a second try is armed; a setting
// that is not understood was refused when the service started (src/service/notices.ts).
export function secondTryMs(env: NodeJS.ProcessEnv): number {
  return testTimes(env).second_try_ms ?? SECOND_TRY_MS;
}

// How long a renewal of Claude Code's login may run before the service stops it: the limit its request names, or a
// drill's shorter one (src/core/test-times.ts).
export function renewalLimitMs(limitSeconds: number, env: NodeJS.ProcessEnv): number {
  return Math.min(limitSeconds * 1000, testTimes(env).renewal_limit_ms ?? Number.POSITIVE_INFINITY);
}

export function threadId(orderId: string, revision: number): string {
  return `${orderId}:r${revision}`;
}

function nodeFor(state: OrderState): NodeName | typeof END {
  switch (state) {
    case 'received':
    case 'draft':
      return 'intake';
    case 'queued':
    case 'running':
      return 'execute';
    case 'review':
      return 'review';
    case 'waiting_for_person':
    case 'waiting_for_executor':
    case 'waiting_for_retry':
    case 'blocked':
      return 'wait';
    case 'closed':
      return END;
  }
}

function latestPerPath(refs: readonly ArtifactRef[]): ArtifactRef[] {
  const latest = new Map<string, ArtifactRef>();
  for (const ref of refs) latest.set(ref.path, { path: ref.path, digest: ref.digest, size: ref.size });
  return [...latest.values()];
}

// A write the service refused because of where it would land. It is counted
// against the caps of a call; any other failed write is not.
class WriteRefused extends VigivelaError {
  readonly refusal: RefusedWrite;

  constructor(refusal: RefusedWrite) {
    super('not_authorized', refusal.detail);
    this.refusal = refusal;
  }
}

// The refused writes of a call in flight.
interface CallRefusals extends AttemptRefusals {
  inARow: number;
}

// Events whose reason tells the next attempt why the work came back.
const RETURN_KINDS: readonly string[] = ['correction', 'change_rejected', 'change_denied', 'no_progress', 'rounds', 'out_of_scope', 'protected', 'resolved', 'budget_extended', 'secret_found', CLASHED];
// Those of them whose reason says what a review failed.
const OF_A_REVIEW: readonly string[] = ['correction', 'no_progress', 'rounds', 'resolved', 'budget_extended'];

// What the event of a clash holds: the commit that was made from `base`, and the files of the project in it that did not go on top.
interface ClashPayload {
  base: string;
  commit: string;
  onto: string;
  files: string[];
}

const MAX_SET_ASIDE_CHARS = 20_000;

// The last number of a series' line of results.
const endOf = (members: readonly Member[]): number => Math.max(0, ...members.map((m) => m.line ?? 0));

// What the worker is told with every change that was refused.
const INSIDE_THE_AGREEMENT = 'The agreement stays as it is: reach its goal inside it, and leave out what lies beyond it.';

// What the worker is told under an agreement that a request of its own, or of the resolver, has widened.
const changeMade = (kept: readonly string[]): string =>
  `The change that was asked for was made, and the agreement above holds it.${kept.length === 0 ? '' : ` What else the request would have altered stays as agreed: ${kept.join(', ')}.`}`;

// The attempts an owner gave an order whose own were used up, by the event of that retry; 0 for every other event.
const givenAttempts = (e: { kind: string; payload: unknown }): number => (e.kind === 'retry' ? ((e.payload as { attempts?: number } | null)?.attempts ?? 0) : 0);

// The events that count as a request to change the agreement (`change.maxRequests`).
const CHANGE_REQUESTS: readonly string[] = ['change_proposed', 'change_admitted', 'change_denied'];

// Who proposed a change: the attempt (or the candidate it is made beside), how
// to call it in the log, and the actor the events name.
interface ChangeSource {
  attemptId: string;
  label: string;
  actor: string;
}

// What a gate concluded, as it is recorded.
interface Concluded {
  verdict: 'allow' | 'deny' | 'escalate';
  reason: string;
  ruleId: string | null;
}

// A change proposed during work, as the gate sees it.
interface ChangeProposal {
  source: ChangeSource;
  // The number of the revision the draft will be.
  next: number;
  draft: WorkOrder;
  changed: WorkOrderField[];
  reason: string;
  problems: readonly string[];
  notes: readonly string[];
  // Where only what the request adds was taken up (additionsOf): the fields in which it asked for more, and which stay as agreed.
  kept: readonly WorkOrderField[];
}

// What an attempt tried to change outside the agreement: the writes the
// service refused during its call, and the changes it left out at import
// because of where they would land.
function scopePaths(attempt: AttemptRow): BlockPath[] {
  const refused = (attempt.refusals?.writes ?? []).map((w): BlockPath => ({ path: w.path, change: 'write', reason: w.reason, digest: null }));
  const leftOut = (attempt.import?.leftOut ?? [])
    .filter((c) => c.reason === 'out_of_scope' || c.reason === 'protected')
    .map((c): BlockPath => ({ path: c.path, change: c.change, reason: c.reason, digest: c.digest }));
  return [...refused, ...leftOut];
}

// What the work loop's stop looked like when a resolver was asked about it.
interface ResolutionAsked {
  reason: string;
  blockId: string;
  blockKind: 'no_progress' | 'rounds';
  detail: string;
  attempt: number | null;
  failed: string[];
  reviewId: string;
  passed: number;
  total: number;
}

// The executor that works a project's orders; null where its owner chose none.
export type ExecutorSource = (projectId: string) => ExecutorAdapter | null;

export interface EngineOptions {
  codexTurns?: Turns;
  db: Database;
  executors: ExecutorSource;
  log: Logger;
  now: () => string;
  faults?: ReadonlySet<Fault>;
  // Where the work copies of execution attempts are kept, one directory per
  // attempt: a directory only the service uses.
  workBase: string;
  // What confines the processes the service starts for executors and checks.
  wall: Wall;
  // Directories no executor is given, wherever they lie: the service's state
  // and runtime directories.
  hidden?: readonly string[];
  // The rules in force for a project: gate modes and the caps of the ladder.
  // Left out, no rules are in force anywhere.
  rules?: RulesSource;
  // Where the files of the canary cases are kept, one directory per case: a
  // directory only the service uses. Left out, it lies beside the work copies.
  canaryBase?: string;
  // Checks the place of Vigivela's own login of Claude Code again (the service's check at its start): asked before each
  // renewal. Left out, no renewal is made.
  claudeLogin?: () => ClaudeLoginCheck;
  // Reads the token a project's requests are made with, by where the owner said it is kept. Left out, none can be named.
  readCredential?: CredentialReader;
  // The browser of this machine that the evaluator may be given, asked before each use; null where there is none. Left out, none.
  browser?: () => string | null;
  // Where the service's own errors are told, beside the lines of the log: the journal's keeper. Left out, nowhere.
  errors?: ServiceSink;
  // How the processes a service that is gone left on record are looked at and stopped. Left out, those of
  // src/executor/process.ts; a test gives its own, to stand for a process that cannot be stopped.
  processes?: ProcessControl;
}

export interface ProcessControl {
  isRunning(record: ProcessRecord): boolean;
  stopGroup(record: ProcessRecord): Promise<boolean>;
}

export class Engine {
  private readonly db: Database;
  private readonly executors: ExecutorSource;
  readonly log: Logger;
  private readonly now: () => string;
  private readonly faults: ReadonlySet<Fault>;
  private readonly workBase: string;
  private readonly canaryBase: string;
  // The files of open orders as each order found them (before.ts).
  private readonly beforeBase: string;
  private readonly wall: Wall;
  private readonly browser: () => string | null;
  // The service's own directories, which no executor is given.
  private readonly serviceDirs: readonly string[];
  private readonly rules: RulesSource;
  private readonly saver: BunSqliteSaver;
  private readonly graph;
  private readonly runners = new Map<string, Promise<void>>();
  private readonly dirty = new Set<string>();
  private readonly calls = new Calls();
  // The commands of the two looks at an order's result, one after another (src/engine/command-turn.ts).
  private readonly looking = new OneAtATime();
  // Copies from a directory of a project and imports into it, one after another.
  private readonly copying = new OneAtATime();
  private readonly goingOnBeside = new Set<Promise<unknown>>();
  // Executor processes started by calls in flight, by attempt ID.
  private readonly children = new Map<string, StartedChild>();
  // Those of them whose process has ended; what it started may still run.
  private readonly exitedChildren = new WeakSet<StartedChild>();
  // Refused writes of calls in flight, by attempt ID.
  private readonly refused = new Map<string, CallRefusals>();
  // Timers of calls the service retries by itself, by block ID.
  private readonly resumeTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // The canary run in flight for a project, by project ID: one at a time.
  // The trials of evaluators made ahead of the orders that will need them.
  private readonly trying = new Set<Promise<void>>();
  // The commands found in a project, while they are tried before they become checks (trying.ts).
  private readonly checkTrying = new CheckTrying();
  private readonly outsideLine = new OneAtATime();
  private readonly trials: Trials;
  private readonly canaryRuns = new Map<string, { controller: AbortController; done: Promise<void> }>();
  // The try-outs in flight, by ID.
  private readonly tryouts = new Map<string, { controller: AbortController; done: Promise<void> }>();
  // Blocks whose retry could not be armed at the last try, so that each is reported once.
  private readonly unarmable = new Set<string>();
  // Errors the service did not foresee: the step an order's last run ended in one at, and the blocks whose owed retry
  // could not be started once. Kept in this process only, so a restart tries again. The timers are those of the second
  // tries of the runs.
  private readonly runErrors = new Map<string, WorkStep>();
  private readonly resumeErrors = new Set<string>();
  private readonly secondTries = new Map<string, ReturnType<typeof setTimeout>>();
  // Where a test fault has raised its error already (errors_once).
  private readonly raised = new Set<string>();
  private stopping = false;
  // The projects that are being removed, with their orders, by ID: nothing begins for them any more.
  private readonly leaving = new Set<string>();
  // The directories and branches of orders that have their own.
  readonly trees: OrderTrees;
  // Their branches at the remotes of the projects, and the requests made of them.
  readonly requests: Requests;
  // The orders their owner is taking in at this moment.
  private readonly takes = new Map<string, Promise<unknown>>();
  private readonly claudeLogin: (() => ClaudeLoginCheck) | undefined;
  private readonly errors: ServiceSink;
  private readonly processes: ProcessControl;
  // Renewals of a login wait in a queue per login directory (by its real path): one at a time.
  private readonly renewalQueues = new Map<string, Promise<void>>();
  // How many renewals in a row just before failed with an authentication error, per login directory, and the login
  // file's time and size as the last renewal left it. Kept in this process only.
  private readonly renewalFailures = new Map<string, { count: number; signature: string | null }>();
  // The processes of renewals under way: recorded apart from any attempt's, stopped with the call or when the service stops.
  private readonly renewalProcesses = new Set<ProcessRecord>();
  // Which Claude Code programs run, and on whose behalf: the turns of the calls, and the renewals and looks outside any.
  readonly turns = new Turns();
  readonly codexTurns: Turns;
  // How much of what calls sent and did is kept: per call, and on the machine (src/store/calls.ts).
  private readonly callBounds: CallBounds = callBounds(process.env);

  turnsFor(executor: string): Turns { return executor === 'codex-cli' ? this.codexTurns : this.turns; }

  constructor(options: EngineOptions) {
    this.codexTurns = options.codexTurns ?? new Turns();
    this.claudeLogin = options.claudeLogin;
    this.errors = options.errors ?? NO_SERVICE_SINK;
    this.processes = options.processes ?? { isRunning, stopGroup: (record) => stopGroup(record) };
    this.db = options.db;
    this.executors = options.executors;
    this.log = options.log;
    this.now = options.now;
    this.faults = options.faults ?? new Set();
    this.workBase = options.workBase;
    this.canaryBase = options.canaryBase ?? join(dirname(options.workBase), 'canaries');
    this.beforeBase = join(dirname(options.workBase), 'before');
    this.wall = options.wall;
    this.browser = options.browser ?? (() => null);
    this.serviceDirs = options.hidden ?? [];
    this.rules = options.rules ?? NO_RULES;
    this.trees = new OrderTrees({ db: this.db, base: join(dirname(options.workBase), 'orders'), hidden: () => [...this.serviceDirs, ...this.apartDirs()], now: this.now });
    this.requests = new Requests({
      db: this.db,
      trees: this.trees,
      stateDir: dirname(options.workBase),
      readCredential: options.readCredential ?? (() => Promise.reject(new CredentialError('This service reads no keys.'))),
      now: this.now,
      log: this.log,
      left: (orderId) => this.leaving.has(orderId),
      tryAgainMs: testTimes(process.env).push_again_ms,
    });
    this.trials = new Trials({
      db: this.db,
      now: this.now,
      log: this.log,
      workBase: this.workBase,
      walls: () => this.walls(),
      accountOf,
      turnsFor: (executor) => this.turnsFor(executor),
      prepared: (executor) => this.prepared(executor),
      ask: (run, { tree, request, label }) => this.askInRun(run, { projectId: null, projectRoot: tree, tree, request, page: null, label }),
      drop: (copy) => void this.dropWorkCopy(copy),
      tokens: (entry) => measuredTokens({ ...entry, phase: PHASE_OF.judge }),
      left: (projectId) => this.leaving.has(projectId),
    });
    this.saver = new BunSqliteSaver(this.db);
    this.graph = this.build().compile({ checkpointer: this.saver });
  }

  private build() {
    const route = (values: GraphValues): NodeName | typeof END => {
      const row = getOrderById(this.db, values.orderId);
      if (!row || row.revision !== values.revision) return END;
      return nodeFor(row.state);
    };
    const targets: (NodeName | typeof END)[] = ['intake', 'execute', 'review', 'wait', END];
    const at = (step: (values: GraphValues) => Promise<Partial<GraphValues>>) => (values: GraphValues) => {
      if (this.leaving.has(values.orderId)) throw new Error(LEAVING);
      return step(values);
    };
    return new StateGraph(GraphState)
      .addNode('intake', at((v) => this.intakeNode(v)))
      .addNode('execute', at((v) => this.executeNode(v)))
      .addNode('review', at((v) => this.reviewNode(v)))
      .addNode('wait', at((v) => this.waitNode(v)))
      .addConditionalEdges(START, route, targets)
      .addConditionalEdges('intake', route, targets)
      .addConditionalEdges('execute', route, targets)
      .addConditionalEdges('review', route, targets)
      .addConditionalEdges('wait', route, targets);
  }

  // --- Scheduling -----------------------------------------------------------------

  // Ask the engine to look at an order. Runs for one order never overlap; a kick
  // during a run makes the run go round once more.
  kick(orderId: string): void {
    if (this.halted(orderId)) return;
    // An order whose project has no executor stays as it is: nothing could work it.
    const order = getOrderById(this.db, orderId);
    if (!order || (order.state !== 'closed' && !this.executorFor(order.projectId))) {
      this.runErrors.delete(orderId);
      return;
    }
    if (this.runners.has(orderId)) {
      this.dirty.add(orderId);
      return;
    }
    const run = (async () => {
      do {
        this.dirty.delete(orderId);
        try {
          await this.advance(orderId);
          this.runErrors.delete(orderId);
          await this.goOnInSeries(orderId);
        } catch (error) {
          if (!this.halted(orderId)) {
            this.log(`order ${orderId}: engine error: ${(error as Error).stack ?? String(error)}`);
            this.afterRunError(orderId, error);
          }
        }
        // Here, after the workflow run returned, and never inside a step of
        // it: a timer set inside a run carries the run's context, and the
        // workflow started from it is taken for a part of that finished run
        // and does nothing. armResumes() raises no error.
        this.armResumes();
      } while (this.dirty.has(orderId) && !this.halted(orderId));
    })().finally(() => this.runners.delete(orderId));
    this.runners.set(orderId, run);
  }

  // Whether what goes on for an order or a project is to end where it is: the service stops, or its project is being removed.
  private halted(id: string): boolean {
    return this.stopping || this.leaving.has(id);
  }

  // A call of an order begins: what stops the order stops it.
  private callFor(orderId: string): AbortController {
    if (this.leaving.has(orderId)) throw new Error(LEAVING);
    // What has been told to stop is not told again.
    if (this.stopping) throw new Error('The service is stopping.');
    return this.calls.begin(orderId);
  }

  // Whether a run of the order's workflow is under way.
  atWork(orderId: string): boolean {
    return this.runners.has(orderId);
  }

  // A run of an order ended in an error nobody foresaw, so nothing would take
  // the order further and nobody would be told. The first time the order is
  // tried once more, the way a restart goes on; when the same step ends in an
  // error again, it is a person's. A step that came through at the second try
  // does not count against the next one. It raises no error: it is called
  // where nothing would catch one.
  // Each such error is an entry of the journal, which says what followed it: a second try (and when), a person, or
  // nothing (the order waits already, or is closed). The same error of the same step is written once an hour at most,
  // so the second error of a step is counted with the first.
  private afterRunError(orderId: string, error: unknown): void {
    let row: OrderRow | undefined;
    let followed: Record<string, unknown> = { then: 'nothing' };
    try {
      row = getOrderById(this.db, orderId);
      const node = row ? nodeFor(row.state) : END;
      // An order that waits already, or is closed, does not stand still because of the error.
      if (!row || node === 'wait' || node === END) {
        this.runErrors.delete(orderId);
        if (row) followed = { state: row.state, then: 'nothing' };
        return;
      }
      if (this.runErrors.get(orderId) !== node) {
        this.runErrors.set(orderId, node);
        if (this.secondTries.has(orderId)) {
          followed = { step: node, then: 'second_try' };
          return;
        }
        const after = secondTryMs(process.env);
        this.log(`order ${orderId}: the step is tried once more in ${after / 1000} s`);
        followed = { step: node, then: 'second_try', secondTryAt: new Date(Date.parse(this.now()) + after).toISOString() };
        this.secondTries.set(
          orderId,
          setTimeout(() => {
            this.secondTries.delete(orderId);
            this.kick(orderId);
          }, after),
        );
        return;
      }
      this.runErrors.delete(orderId);
      followed = { step: node, then: 'person' };
      this.blockAfterErrors(row, node, error);
    } catch (failure) {
      // The store itself fails: nothing can be written that would tell anybody.
      this.log(`order ${orderId}: it could not be handed to a person after the error: ${(failure as Error).message}`);
      followed = { ...followed, then: 'nothing', notHandedOver: (failure as Error)?.message ?? String(failure) };
    } finally {
      const step = typeof followed.step === 'string' ? followed.step : (row?.state ?? 'gone');
      this.failed({ kind: 'error.step', place: `order ${orderId}: step ${step}`, error, projectId: row?.projectId ?? null, orderId, payload: followed });
    }
  }

  // Tell the journal of an error of the service, beside the line of the log that the place wrote. Never throws.
  private failed(error: ServiceError): void {
    try {
      this.errors.failed(error);
    } catch {
      // The keeper never throws; the line of the log stands.
    }
  }

  // Record what a call used. A call ID on record already is ignored by the store, so that the entries an executor
  // reports during a call and lists again in its answer count once. Where the counts it was reported with again differ
  // from those on record, what the store ignored is an error of the service, and an entry of the journal.
  private recordUsage(orderId: string, attemptId: string | null, entry: UsageEntry, now: string, roleCallId: string | null = null): void {
    if (recordUsage(this.db, orderId, attemptId, entry, now, roleCallId)) return;
    const kept = storedUsage(this.db, orderId, entry.callId);
    const ignored = { inputTokens: entry.inputTokens, outputTokens: entry.outputTokens, totalTokens: entry.totalTokens };
    if (kept === null || (kept.inputTokens === ignored.inputTokens && kept.outputTokens === ignored.outputTokens && kept.totalTokens === ignored.totalTokens)) return;
    this.failed({
      kind: 'error.usage_repeated',
      place: `usage: order ${orderId}: call ${entry.callId}`,
      error: `The usage of call ${entry.callId} was reported again with other counts; the store kept the first and ignored the second.`,
      code: 'usage_repeated',
      orderId,
      payload: { callId: entry.callId, attemptId, roleCallId, phase: entry.phase, kept, ignored },
    });
  }

  private blockAfterErrors(row: OrderRow, step: WorkStep, error: unknown): void {
    const now = this.now();
    const attempts = listAttempts(this.db, row.orderId, row.revision, step === 'intake' ? 'intake' : 'execute');
    transaction(this.db, () => {
      // A call that was begun and never answered is over, and what it used is unknown.
      for (const attempt of attempts) {
        if (!attempt.endedAt) {
          finishAttempt(this.db, attempt.attemptId, 'interrupted', null, now);
          this.recordCutShort(row, attempt);
        } else if (attempt.response && !attempt.appliedAt && step !== 'intake') {
          // A retry begins the work anew. (A draft on record is taken up by the retry of the intake.)
          markAttemptApplied(this.db, attempt.attemptId, now);
        }
      }
      // The calls of the roles too: a retry goes back to the step they belonged to and asks afresh.
      for (const call of listRoleCalls(this.db, row.orderId)) {
        if (call.appliedAt !== null) continue;
        if (call.response === null) {
          finishRoleCall(this.db, call.callId, 'interrupted', null, now);
          this.recordRoleCutShort(row, call, now);
        }
        markRoleCallApplied(this.db, call.callId, now);
      }
      blockOrder(this.db, row, { kind: SERVICE_ERROR, reason: serviceErrorReason(step, error), step: row.step === 'deliver' ? 'deliver' : step, commands: ['retry', 'fail', 'cancel'] }, now);
    });
    if (step === 'execute') for (const attempt of attempts) if (!attempt.appliedAt) void this.dropWorkCopy(workCopyAt(this.workBase, attempt.attemptId));
    this.log(`order ${row.orderId}: blocked after two errors in a row in the same step; a person decides`);
  }

  // Raise the error of a test fault at the point it names.
  private faultAt(point: Fault, orderId: string): void {
    if (!this.faults.has(point)) return;
    const key = `${point}:${orderId}`;
    if (this.faults.has('errors_once') && this.raised.has(key)) return;
    this.raised.add(key);
    throw new Error(`test fault: ${point}`);
  }

  // After a start or restart: pick up every open order from its checkpoint.
  // The service calls stopLeftoverProcesses() first, before it takes requests.
  recover(): void {
    this.removeStaleWorkCopies();
    this.recoverCanaries();
    // Each kick also arms the retries the service still owes (see kick).
    for (const orderId of listOpenOrderIds(this.db)) this.kick(orderId);
    // Closed orders whose directory still stands.
    for (const order of this.trees.left()) this.kick(order.orderId);
  }

  // Why the wall in force would not start `program` with these needs; null when it would.
  wallRefuses(program: string, hosts: readonly string[]): string | null {
    return this.wall.refuses(program, { hosts });
  }

  // Whether a wall confines what the service starts. Without one the service
  // decides nothing by itself (every gate is a person's).
  wallInForce(): boolean {
    return this.wall.containment.mode !== 'off' && this.wall.containment.mode !== 'unavailable';
  }

  // A work copy outlives its call only while its changes wait to be brought
  // in: the attempt of an open order that was not applied yet. Any other is
  // left over (its attempt is unknown, was applied, or its order closed).
  private removeStaleWorkCopies(): void {
    this.dropStaleBefores();
    if (!existsSync(this.workBase)) return;
    const open = new Set(listOpenOrderIds(this.db));
    for (const name of readdirSync(this.workBase)) {
      const attempt = getAttempt(this.db, name);
      if (attempt && !attempt.appliedAt && open.has(attempt.orderId)) continue;
      const copy = workCopyAt(this.workBase, name);
      // A tree that commands were tried in is a worktree of the owner's repository, which has to forget it as well.
      const tried = leftTrying(copy.dir);
      const forgotten = tried === null ? Promise.resolve() : removeOrderTree(tried.root, copy.tree).catch(() => {});
      this.beside(forgotten.then(() => this.dropWorkCopy(copy)).then((gone) => {
        if (!gone) return;
        this.log(`removed the leftover work copy ${name}`);
        this.failed({ kind: 'error.leftover', place: `start: work copy ${name}`, error: `removed the leftover work copy ${name}`, code: 'leftover', orderId: attempt?.orderId ?? null, payload: { attemptId: attempt ? name : null, found: 'work_copy_removed' } });
      }));
    }
  }

  // A process on record that a service which is gone left: whether it has ended, by itself or stopped now. Each is told
  // in the log and is an entry of the journal (`error.leftover`); one that could not be stopped is `error.process_not_stopped`,
  // and is left recorded as open, so the next start tries again. `orderId` is null for a process of no order.
  private async settleLeftover(record: ProcessRecord, label: string, orderId: string | null, subject: Record<string, unknown>): Promise<boolean> {
    const prefix = orderId === null ? '' : `order ${orderId}: `;
    let found: 'ended' | 'stopped' | 'not_stopped';
    if (!this.processes.isRunning(record)) {
      this.log(`${prefix}${label} already ended`);
      found = 'ended';
    } else if (await this.processes.stopGroup(record)) {
      this.log(`${prefix}stopped leftover ${label}`);
      found = 'stopped';
    } else {
      this.log(`${prefix}could not stop leftover ${label}`);
      found = 'not_stopped';
    }
    const what = found === 'not_stopped' ? `could not stop leftover ${label}` : found === 'stopped' ? `stopped leftover ${label}` : `leftover ${label} already ended`;
    this.failed({
      kind: found === 'not_stopped' ? 'error.process_not_stopped' : 'error.leftover',
      place: `start: ${label}`,
      error: what,
      code: found === 'not_stopped' ? 'not_stopped' : 'leftover',
      orderId,
      payload: { ...subject, pid: record.pid, executable: record.executable, found, leftover: true },
    });
    return found !== 'not_stopped';
  }

  // Call once at start, before the socket accepts requests. No call is in
  // flight then, so every recorded process not seen to end belongs to a
  // service that is gone. Stop it before its step can run again.
  async stopLeftoverProcesses(): Promise<void> {
    await Promise.all(
      listOpenProcessAttempts(this.db).map(async (attempt) => {
        const record = attempt.process;
        if (!record) return;
        const label = `executor process ${record.pid} of attempt ${attempt.number}`;
        if (!(await this.settleLeftover(record, label, attempt.orderId, { attemptId: attempt.attemptId }))) return;
        const now = this.now();
        transaction(this.db, () => markAttemptProcessEnded(this.db, attempt.attemptId, now));
      }),
    );
    // The same for the processes of role calls: the call a restart cut short is
    // recorded as of unknown size when its step runs again, and nothing it
    // started may still be running by then.
    await Promise.all(
      listOpenProcessRoleCalls(this.db).map(async (call) => {
        const record = call.process;
        if (!record) return;
        const label = `executor process ${record.pid} of role call ${call.callId} (${call.purpose})`;
        if (!(await this.settleLeftover(record, label, call.orderId, { callId: call.callId }))) return;
        const now = this.now();
        transaction(this.db, () => markRoleCallProcessEnded(this.db, call.callId, now));
      }),
    );
    // The same for the processes of a canary run's judge calls, which have no role call: recorded on the run.
    await Promise.all(
      listOpenProcessRuns(this.db).map(async (found) => {
        const record = found.process;
        const label = `executor process ${record.pid} of canary run ${found.runId}`;
        if (!(await this.settleLeftover(record, label, null, { runId: found.runId }))) return;
        const now = this.now();
        transaction(this.db, () => markRunProcessEnded(this.db, found.runId, now));
      }),
    );
    // The same for the process of a try-out: it belongs to no order, and nothing it started may still be
    // running once the service takes requests. A try-out that was not ended is over now: it is ended as a
    // failure (never as an answer, and nothing was saved by it).
    await Promise.all(
      listOpenProcessTryouts(this.db).map(async (found) => {
        const record = found.process;
        const label = `executor process ${record.pid} of try-out ${found.tryoutId}`;
        if (!(await this.settleLeftover(record, label, null, { tryoutId: found.tryoutId }))) return;
        const now = this.now();
        transaction(this.db, () => markTryoutProcessEnded(this.db, found.tryoutId, now));
      }),
    );
    for (const open of listOpenTryouts(this.db)) {
      if (tryoutProcessOpen(this.db, open.tryoutId)) continue;
      const now = this.now();
      transaction(this.db, () =>
        endTryout(
          this.db,
          open.tryoutId,
          {
            outcome: 'failed',
            failureKind: 'error',
            detail: 'The service stopped while the try-out was under way.',
            answer: null,
            durationMs: Math.max(0, Date.parse(now) - Date.parse(open.startedAt)),
            inputTokens: null,
            outputTokens: null,
            totalTokens: null,
          },
          now,
        ),
      );
      this.log(`try-out ${open.tryoutId}: ended as failed (the service stopped while it was under way)`);
      this.failed({ kind: 'error.leftover', place: `start: try-out ${open.tryoutId}`, error: 'The service stopped while the try-out was under way; it was ended as failed.', code: 'leftover', payload: { tryoutId: open.tryoutId, found: 'tryout_ended' } });
    }
    // The same for a command that was being tried: nothing of it was saved, and its tree goes afterwards (removeStaleWorkCopies).
    await Promise.all(
      (existsSync(this.workBase) ? readdirSync(this.workBase) : []).map(async (name) => {
        const process = leftTrying(join(this.workBase, name))?.process;
        if (process) await this.settleLeftover(process, `process ${process.pid} of the checks that were being tried`, null, { tryId: name });
        // One outside the wall may have left more than its group.
        if (process) await stopMarked(name);
      }),
    );
    // The same for check commands: a review that was cut short runs again from
    // the start, so its command must not still be running beside the new run.
    await Promise.all(
      listOpenCheckRuns(this.db).map(async (run) => {
        const label = `check process ${run.process.pid} (${run.checkName}, criterion ${run.criterionId})`;
        const ended = await this.settleLeftover(run.process, label, run.orderId, { checkRunId: run.runId });
        // One outside the wall may have left more than its group.
        if (!(await stopMarked(run.runId)) || !ended) return;
        const now = this.now();
        transaction(this.db, () => endCheckRun(this.db, run.runId, 'interrupted', null, now));
      }),
    );
  }

  // The spawn tool: start the process behind the wall, record it on the
  // attempt before it can matter, and stop its group when the call is stopped.
  // `view` is what the process finds at the project's path: a work copy it may
  // change, or the project itself, read-only.
  // The secrets directory of every registered project. Every one, not only
  // that of the project worked on: a path the owner listed for reading, or a
  // project that lies inside another, may hold one that is not its own. Each
  // by its name and by where it really lies: a walk of the project's files
  // meets it at the second, where a link leads to it.
  private secretsDirs(): string[] {
    return [...new Set([...projectRoots(this.db), ...standingFiles(this.db), ...hiddenKeyRoots(this.db)].flatMap((root) => [secretsDirOf(root), realPath(secretsDirOf(root))]))];
  }

  // What no executor is shown of a project: its secrets, and what the owner's own agent places orders with
  // (`vigivela skill`): a worker must place none, nor take an order that waits for a part of its own.
  private apartDirs(): string[] {
    const own = [...projectRoots(this.db), ...standingFiles(this.db)].flatMap((root) => OWNER_PLACES.map((place) => join(root, place)));
    return [...this.secretsDirs(), ...new Set(own.filter((path) => lstatSync(path, { throwIfNoEntry: false }) !== undefined).flatMap((path) => [path, realPath(path)]))];
  }

  // What a role that reads the order's files through the service is kept from.
  private keptOf(row: Pick<OrderRow, 'orderId' | 'projectId'>): { root: string; dirs: readonly string[]; holdout: readonly string[] } {
    const root = filesOf(this.db, row);
    return { root, dirs: this.dirsAt(root, root !== this.requireProject(row.projectId).root), holdout: this.holdoutAt(row.projectId, [root], root) };
  }

  // What a reader is kept from: `dirs` are what no executor is given,
  // wherever they lie (the service's directories and every secrets directory:
  // not in a work copy, and not read or listed for a model); `holdout` are the
  // hidden paths of the project's holdout checks, which every role that reads
  // is kept from at every root it reads (the worker, the resolver and the
  // evaluator); only a check's own command is not.
  private kept(projectId: ProjectId | null, ...roots: string[]): { dirs: readonly string[]; holdout: readonly string[] } {
    return { dirs: [...this.serviceDirs, ...this.apartDirs()], holdout: this.holdoutAt(projectId, roots) };
  }

  // The places the hidden paths of the project's accepted checks cover, at
  // each of `roots` (the project, or a work copy of it), each by the name it
  // is given and by where it really lies: a hidden path as written and the
  // place a link in it leads to (hiddenPlaces). Decided anew at every call, so
  // a link made since is followed.
  // `from` is where links are followed: the project, or the copy of it that
  // `roots` name (a canary's tree), whose own links lead somewhere of their own.
  // The cases that ship with Vigivela belong to no project (null), and hide nothing.
  private holdoutAt(projectId: ProjectId | null, roots: readonly string[], from?: string): string[] {
    if (projectId === null) return [];
    const places = hiddenPlaces(from ?? this.requireProject(projectId).root, hiddenPathsOf(latestCheckSet(this.db, projectId))).flatMap((h) => h.places);
    return [...new Set(roots.flatMap((root) => [root, realPath(root)]).flatMap((root) => places.map((place) => join(root, place))))];
  }

  // The directories no reader of `tree` is given. A copy of the project made
  // under the state directory (an order's worktree is one) lies in one of them itself; what it holds is a
  // copy of the project, so that one is not kept from its own reader.
  private dirsAt(tree: string, copy: boolean): string[] {
    const dirs = [...this.serviceDirs, ...this.apartDirs()];
    return copy ? dirs.filter((dir) => !within(realPath(tree), realPath(dir))) : dirs;
  }

  // What a process is shown as the project. The wall knows the service's
  // directories itself; the view adds the secrets directories and, for a
  // process of the worker, the hidden paths of holdout checks.
  private view(root: string, source: string, writable: boolean, holdout: readonly string[] = []): WallView {
    return { root, source, writable, hidden: [...this.apartDirs(), ...holdout] };
  }

  private async spawnFor(orderId: string, attemptId: string, view: WallView, argv: readonly string[], options: SpawnOptions = {}): Promise<ExecutorChild> {
    return this.startIn(this.attemptHome(orderId, attemptId), view, argv, options);
  }

  // Where the process of an attempt is recorded.
  private attemptHome(orderId: string, attemptId: string): ProcessHome {
    return {
      orderId,
      id: attemptId,
      what: 'attempt',
      open: () => {
        const recorded = getAttempt(this.db, attemptId);
        return recorded?.process != null && recorded.processEndedAt === null;
      },
      record: (record) => transaction(this.db, () => recordAttemptProcess(this.db, attemptId, record)),
      ended: (now) => transaction(this.db, () => markAttemptProcessEnded(this.db, attemptId, now)),
    };
  }

  // Where the process of a role call is recorded.
  private roleHome(orderId: string, callId: string, call: { signal: AbortSignal; ended: () => boolean }): ProcessHome {
    return {
      orderId,
      id: callId,
      what: 'role call',
      call,
      open: () => {
        const recorded = getRoleCall(this.db, callId);
        return recorded?.process != null && recorded.processEndedAt === null;
      },
      record: (record) => transaction(this.db, () => recordRoleCallProcess(this.db, callId, record)),
      ended: (now) => {
        this.faultAt('role_process_end_error', orderId);
        transaction(this.db, () => markRoleCallProcessEnded(this.db, callId, now));
      },
    };
  }

  // Where the process of a canary run's judge calls is recorded: on the run, one at a time.
  private canaryHome(runId: string, call: { signal: AbortSignal; ended: () => boolean }): ProcessHome {
    return {
      orderId: runId,
      id: runId,
      what: 'canary run',
      label: `canary run ${runId}`,
      call,
      open: () => runProcessOpen(this.db, runId),
      record: (record) => transaction(this.db, () => recordRunProcess(this.db, runId, record)),
      ended: (now) => transaction(this.db, () => markRunProcessEnded(this.db, runId, now)),
    };
  }

  // Where the process of a try-out is recorded: on its own row, one at a time.
  private tryoutHome(tryoutId: string, call: { signal: AbortSignal; ended: () => boolean }): ProcessHome {
    return {
      orderId: tryoutId,
      id: tryoutId,
      what: 'try-out',
      label: `try-out ${tryoutId}`,
      call,
      open: () => tryoutProcessOpen(this.db, tryoutId),
      record: (record) => transaction(this.db, () => recordTryoutProcess(this.db, tryoutId, record)),
      ended: (now) => transaction(this.db, () => markTryoutProcessEnded(this.db, tryoutId, now)),
    };
  }

  // One try-out of an executor, outside any order: the adapter's own `tryout`, with a `spawn` that starts its
  // process behind the wall in force (or without one where the owner turned it off) in an empty directory the
  // service makes at the first process, shows read-only, and removes when the try-out ends. A wall that is
  // unavailable starts nothing. The caller has made the try-out's row; its process is recorded on it. Stopping
  // the service stops the try-out. It never raises: a failure is the response.
  async runTryout(tryoutId: string, adapter: ExecutorAdapter, limitSeconds: number): Promise<TryoutResponse> {
    if (!adapter.tryout) return { kind: 'failed', failure: 'other', detail: 'This executor cannot be tried out.', tokens: null };
    if (this.stopping) return { kind: 'failed', failure: 'error', detail: 'The service is stopping.', tokens: null };
    const controller = new AbortController();
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    this.tryouts.set(tryoutId, { controller, done });
    const empty: { made: WorkCopy | null } = { made: null };
    const spawned = this.homeSpawn(
      (call) => this.tryoutHome(tryoutId, call),
      controller.signal,
      () => {
        if (empty.made === null) {
          const made = workCopyAt(this.workBase, tryoutId);
          try {
            mkdirSync(made.tree, { recursive: true, mode: 0o700 });
          } catch (error) {
            void this.dropWorkCopy(made);
            throw new Error(`the empty directory to run in could not be made: ${(error as Error).message}`);
          }
          empty.made = made;
        }
        return this.view(empty.made.tree, empty.made.tree, false);
      },
    );
    // The wall the call runs behind, as it starts; the account the program was logged in to, as the call found it.
    transaction(this.db, () => recordTryoutWalls(this.db, tryoutId, this.walls()));
    let agent: AgentBroker | null = null;
    const call = this.recordCall({ kind: 'tryout', id: tryoutId, orderId: null });
    try {
      const tools = { spawn: spawned.spawn, renew: spawned.renew, record: call.record };
      if (adapter.agentTools) {
        agent = new AgentBroker({}, () => {
          if (!this.wallInForce() || controller.signal.aborted || !this.tryouts.has(tryoutId)) throw new VigivelaError('not_authorized', CALL_ENDED_START);
        }, async (argv, options) => {
          const child = await spawned.spawn(argv, { ...options, duplex: true });
          if (!child.channel) throw new Error('The agent did not get a duplex channel.');
          return { ...child, channel: child.channel };
        }, call.record);
      }
      return await adapter.tryout(limitSeconds, agent ? brokeredTools(tools, agent) : tools, controller.signal);
    } catch (error) {
      return { kind: 'failed', failure: 'error', detail: (error as Error).message, tokens: null };
    } finally {
      // Each step is made even when the one before it raised (the store): nothing the try-out started may keep running,
      // and a stop of the service waits for `finished`.
      try {
        call.settle();
        transaction(this.db, () => recordTryoutAccount(this.db, tryoutId, accountOf(adapter)));
      } finally {
        try {
          if (agent) { controller.abort(); await agent.close(); }
        } finally {
          try {
            // Its directory goes only once nothing of it runs.
            await spawned.end(() => {
              if (empty.made !== null) void this.dropWorkCopy(empty.made);
            });
          } finally {
            this.tryouts.delete(tryoutId);
            finished();
          }
        }
      }
    }
  }

  // --- The renewal of a login --------------------------------------------------------------

  // A person's retry of a block the hold caused lifts the hold, naming the order, before the adapter is called again.
  // Only a retry made after the hold in force was set counts, so that one retry lifts one hold. Writes nothing otherwise.
  private liftIfRetried(orderId: string | null): void {
    if (orderId === null) return;
    const hold = activeHold(this.db);
    if (hold === null) return;
    const retried = listBlocks(this.db, orderId)
      .filter((b) => b.kind === 'unavailable' && b.facts.cause === HOLD_CAUSE && b.ending === 'person' && b.command === 'retry' && b.endedAt !== null && b.endedAt > hold.at)
      .sort((a, b) => (a.endedAt ?? '').localeCompare(b.endedAt ?? ''))
      .at(-1);
    if (retried === undefined) return;
    if (liftHold(this.db, { person: retried.endedBy ?? 'person', orderId, tryoutId: null }, this.now())) this.log(`order ${orderId}: a person's retry lifted the hold on Claude Code's login`);
  }

  // Whether a renewal of Claude Code's login can be made at all: a wall of the kind that lets the program reach its host,
  // and a login of Vigivela's own that was checked at the start.
  renewalApplies(): boolean {
    return this.claudeLogin !== undefined && this.wall.containment.mode === 'srt' && this.claudeLogin().ok;
  }

  // The service's `renew`: have the program renew Vigivela's login, one renewal at a time per login directory. Null
  // where none applies (no sandbox runtime wall in force, or no login of Vigivela's own checked at the start).
  private renewLogin(who: RenewalWho, signal: () => AbortSignal | undefined, request: RenewRequest): Promise<RenewResult | null> {
    if (this.claudeLogin === undefined || this.wall.containment.mode !== 'srt') return Promise.resolve(null);
    const login = this.claudeLogin();
    if (!login.ok) return Promise.resolve({ outcome: 'failed', usage: [], heldBy: null, reason: login.reason });
    const dir = realPath(login.dir);
    const enclosing = realPath(login.enclosing);
    const queue = this.renewalQueues.get(dir) ?? Promise.resolve();
    // Counted from the moment it joins the queue until it ends, unless a turn covers it.
    const counted = this.turns.outside('renewal');
    // The turn comes when the renewals before it have ended: the hold is looked at then, not when it joined.
    const turn = queue.then(() => this.renewTurn(who, signal(), request, dir, enclosing));
    void turn.then(counted.end, counted.end);
    this.renewalQueues.set(
      dir,
      turn.then(
        () => undefined,
        () => undefined,
      ),
    );
    return turn.catch((error: Error) => ({ outcome: 'failed' as const, usage: [], heldBy: null, reason: `The renewal could not be made: ${error.message}` }));
  }

  private recordRenewal(who: RenewalWho, outcome: RenewResult['outcome'], request: RenewRequest, loginChanged: boolean, durationMs: number, stderr: string | null): void {
    const payload = renewalEventPayload({ outcome, programVersion: request.programVersion, loginChanged, durationMs, stderr });
    if (who.orderId === null) {
      // A renewal for a try-out or a canary run has no order to record an event on: it is an entry of the service's
      // journal, with what the event of an order holds, naming the try-out or the run (and the run's project).
      const canaryRunId = who.canaryRunId ?? null;
      let projectId: string | null = null;
      try {
        if (canaryRunId !== null) projectId = this.db.query<{ project_id: string }, [string]>('SELECT project_id FROM canary_runs WHERE run_id = ?').get(canaryRunId)?.project_id ?? null;
      } catch {
        projectId = null;
      }
      const done = outcome === 'renewed' || outcome === 'current';
      this.errors.noted({ kind: 'service.renewal', outcome: done ? 'done' : 'failed', code: done ? null : outcome, projectId, payload: { tryoutId: who.tryoutId, canaryRunId, ...payload } });
      return;
    }
    const row = getOrderById(this.db, who.orderId);
    if (!row) return;
    recordRenewalEvent(this.db, { orderId: row.orderId, revision: row.revision, stateVersion: row.stateVersion, state: row.state }, payload, this.now());
  }

  private async renewTurn(
    who: RenewalWho,
    signal: AbortSignal | undefined,
    request: RenewRequest,
    dir: string,
    enclosing: string,
  ): Promise<RenewResult> {
    const failed = (reason: string): RenewResult => ({ outcome: 'failed', usage: [], heldBy: null, reason });
    const name = who.tryoutId !== null ? `try-out ${who.tryoutId}` : who.canaryRunId != null ? `canary run ${who.canaryRunId}` : `order ${who.orderId}`;
    this.liftIfRetried(who.orderId);
    const hold = activeHold(this.db);
    if (hold !== null) {
      this.recordRenewal(who, 'held', request, false, 0, null);
      return { outcome: 'held', usage: [], heldBy: { orderId: hold.cause.orderId, tryoutId: hold.cause.tryoutId, canaryRunId: hold.cause.canaryRunId ?? null }, reason: null };
    }
    if (this.stopping || signal?.aborted) return failed('The call was stopped.');
    const began = Date.now();
    const file = join(dir, '.credentials.json');
    const stamp = (): string => {
      try {
        const st = statSync(file);
        return `${st.mtimeMs}:${st.size}`;
      } catch {
        return 'none';
      }
    };
    const state = this.renewalFailures.get(dir) ?? { count: 0, signature: null };
    this.renewalFailures.set(dir, state);
    const before = stamp();
    // The login file changed since the last renewal ended (a new sign-in): the count starts again.
    if (state.signature !== null && state.signature !== before) state.count = 0;
    // The view is an empty directory of the renewal's own.
    const made = workCopyAt(this.workBase, newId('ren'));
    const finish = (): void => void this.dropWorkCopy(made);
    let walled;
    try {
      mkdirSync(made.tree, { recursive: true, mode: 0o700 });
      const needs = request.options;
      walled = await this.wall.wrap(request.argv, this.view(made.tree, made.tree, false), { ...process.env, ...request.env, CLAUDE_CONFIG_DIR: dir }, {
        hosts: needs.hosts ?? [],
        ...(needs.read === undefined ? {} : { read: needs.read }),
        write: [enclosing],
        ...(needs.inherit === undefined ? {} : { inherit: needs.inherit }),
        ...(needs.temp === undefined ? {} : { temp: needs.temp }),
        ...(needs.closeServices === undefined ? {} : { closeServices: needs.closeServices }),
        ...(needs.refuseKeychainWrites === undefined ? {} : { refuseKeychainWrites: needs.refuseKeychainWrites }),
      });
    } catch (error) {
      finish();
      const reason = `The wall could not start the renewal: ${(error as Error).message}`;
      this.recordRenewal(who, 'failed', request, false, Date.now() - began, reason);
      return failed(reason);
    }
    let started: StartedChild;
    try {
      started = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label }, this.now());
    } catch (error) {
      walled.release();
      finish();
      const reason = `The renewal could not be started: ${(error as Error).message}`;
      this.recordRenewal(who, 'failed', request, false, Date.now() - began, reason);
      return failed(reason);
    }
    void started.exited.then(walled.release, walled.release);
    this.renewalProcesses.add(started.record);
    this.log(`${name}: renewal of Claude Code's login started as process ${started.record.pid}`);
    let timedOut = false;
    const stop = (): void => void stopGroup(started.record);
    signal?.addEventListener('abort', stop, { once: true });
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, renewalLimitMs(request.limitSeconds, process.env));
    let exit;
    try {
      exit = await started.exited;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
    // Nothing the renewal started may keep running.
    if (await stopGroup(started.record)) this.renewalProcesses.delete(started.record);
    else {
      this.log(`${name}: a process the renewal left running could not be stopped`);
      this.failed({
        kind: 'error.process_not_stopped',
        place: `renewal: ${name}`,
        error: 'a process the renewal of the login left running could not be stopped',
        code: 'not_stopped',
        orderId: who.orderId,
        payload: { of: 'renewal', attemptId: who.attemptId, tryoutId: who.tryoutId, pid: started.record.pid, executable: started.record.executable },
      });
    }
    finish();
    const after = stamp();
    const answer: RenewalAnswer = {
      exitCode: exit.code,
      signal: exit.signal,
      stdout: exit.stdout,
      stderr: short(masked(exit.stderr.trim())),
      timedOut,
      loginChanged: before !== after,
      loggedIn: null,
    };
    if (!request.expected(answer)) answer.loggedIn = await this.loginStatus(request, dir);
    const reading = request.read(answer, state.count);
    state.signature = after;
    if (reading.outcome === 'renewed' || reading.outcome === 'current') state.count = 0;
    else if (reading.authFailure) state.count += 1;
    let result: RenewResult = { outcome: reading.outcome, usage: [], heldBy: null, reason: null };
    if (reading.outcome === 'reached_model') {
      // The usage and the hold are written before the next renewal in the queue starts.
      const cause = { orderId: who.orderId, attemptId: who.attemptId, tryoutId: who.tryoutId, canaryRunId: who.canaryRunId ?? null };
      setHold(this.db, cause, reading.usage, this.now());
      result = { outcome: 'reached_model', usage: reading.usage, heldBy: { orderId: who.orderId, tryoutId: who.tryoutId, canaryRunId: who.canaryRunId ?? null }, reason: null };
      this.log(`${name}: a renewal of Claude Code's login reached a model; the login is held`);
    }
    this.recordRenewal(who, reading.outcome, request, answer.loginChanged, Date.now() - began, answer.stderr);
    return result;
  }

  // What the program's status says of its login, asked outside the wall as the check before a run asks it.
  private loginStatus(request: RenewRequest, dir: string): Promise<boolean | null> {
    const [program, ...args] = request.statusArgv;
    if (program === undefined) return Promise.resolve(null);
    const env = { ...this.wall.environment(process.env, { hosts: [], inherit: ['CLAUDE_CONFIG_DIR'] }), CLAUDE_CONFIG_DIR: dir };
    const counted = this.turns.outside('look');
    return new Promise((resolve) => {
      execFile(program, args, { cwd: tmpdir(), env, timeout: 15_000, maxBuffer: 1024 * 1024, encoding: 'utf8' }, (_error, stdout) => {
        counted.end();
        try {
          const parsed: unknown = JSON.parse(stdout);
          const loggedIn = typeof parsed === 'object' && parsed !== null ? (parsed as { loggedIn?: unknown }).loggedIn : undefined;
          resolve(loggedIn === true ? true : loggedIn === false ? false : null);
        } catch {
          resolve(null);
        }
      });
    });
  }

  // Stop every try-out in flight: the service is closing, and a request that waits for an answer must not hold it up.
  abortTryouts(): void {
    for (const t of this.tryouts.values()) t.controller.abort();
  }

  // Start the process behind the wall, record it on its home (an attempt, or a
  // role call) before it can matter, and stop its group when the call is stopped.
  private async startIn(home: ProcessHome, view: WallView, argv: readonly string[], options: SpawnOptions): Promise<ExecutorChild> {
    const { orderId } = home;
    // The call the process is for: a role call's own, an attempt's the order's current.
    const live = (): AbortSignal => {
      if (home.call) {
        if (home.call.ended() || home.call.signal.aborted) throw new VigivelaError('not_authorized', CALL_ENDED_START);
        return home.call.signal;
      }
      const current = this.calls.only(orderId);
      if (!current || current.signal.aborted) throw new VigivelaError('not_authorized', 'The call was stopped; no process can start.');
      return current.signal;
    };
    live();
    await this.endPrevious(home);
    const walled = await this.wall.wrap(argv, view, { ...process.env, ...options.environment }, {
      hosts: options.hosts ?? [],
      ...(options.read === undefined ? {} : { read: options.read }),
      ...(options.inherit === undefined ? {} : { inherit: options.inherit }),
      ...(options.temp === undefined ? {} : { temp: options.temp }),
      ...(options.write === undefined ? {} : { write: options.write }),
      ...(options.closeServices === undefined ? {} : { closeServices: options.closeServices }),
      ...(options.refuseKeychainWrites === undefined ? {} : { refuseKeychainWrites: options.refuseKeychainWrites }),
    });
    // Building a wall takes time: the call may have been stopped meanwhile,
    // or have started another process. From here to the record of the
    // process nothing waits, so nothing can come between.
    let signal: AbortSignal;
    try {
      signal = live();
    } catch (error) {
      walled.release();
      throw error;
    }
    if (this.children.has(home.id)) {
      walled.release();
      throw new VigivelaError('invalid_request', ONE_AT_A_TIME);
    }
    let started;
    try {
      started = startChild(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label, ...(options.stdin === undefined ? {} : { stdin: options.stdin }), ...(options.keepInput === undefined ? {} : { keepInput: options.keepInput }), ...(options.onLine === undefined ? {} : { onLine: options.onLine }), ...(options.duplex === undefined ? {} : { duplex: options.duplex }) }, this.now());
    } catch (error) {
      walled.release();
      throw error;
    }
    // With a duplex agent, keep the wall lease until the recorded group is
    // settled, even if its leader has already closed both output pipes.
    if (!started.channel) void started.exited.then(walled.release, walled.release);
    if (started.channel) {
      const release = started.release;
      started.release = () => { release(); walled.release(); };
    }
    // The call's child from here on, recorded or not: its end waits until the group is gone (settleChild), and only
    // then gives back what it ran in.
    this.children.set(home.id, started);
    void started.ended.then(() => this.exitedChildren.add(started));
    try {
      home.record(started.record);
    } catch (error) {
      // An unrecorded process could not be found after a restart: stop it now.
      void stopGroup(started.record, 0);
      throw error;
    }
    this.log(`${whose(home)}: ${home.what} ${home.id} started executor process ${started.record.pid} (${started.record.executable})`);
    // Stopping the call starts stopping the group at once; the call itself
    // returns only once the group is gone (settleChild).
    signal.addEventListener('abort', () => void stopGroup(started.record), { once: true });
    return {
      pid: started.record.pid,
      exited: started.exited,
      ...(started.channel ? { channel: started.channel } : {}),
      ...(started.input ? { input: started.input } : {}),
      stop: async () => {
        await stopGroup(started.record);
      },
    };
  }

  // The record of one call (the audit trail, slice 3): the text each run was sent, kept when it starts, and the way of
  // each, kept when the call settles. A write that fails is logged by the call's ID and the database's message, never a
  // word of the call, and the call goes on.
  private recordCall(owner: CallOwner): OpenCall {
    return openCall(this.db, owner, {
      bounds: this.callBounds,
      now: this.now,
      failed: (error) => this.log(`${owner.kind} ${owner.id}: what the call sent or did could not be kept: ${error instanceof Error ? error.message : 'unknown error'}`),
    });
  }

  // A brokered agent gets an empty view and a tracked primary process. Its
  // file actions are service-owned; authorized evaluator commands retain their
  // separate check-run records and cancellation. No control socket is exposed.
  // `record` is told each callback of the agent, for the way of its call.
  private agentBinding(home: ProcessHome, live: () => void, actions: AgentActions, record?: OpenCall['record']): { broker: AgentBroker; dispose: () => Promise<void> } {
    let empty: WorkCopy | null = null;
    const check = (): void => {
      if (!this.wallInForce()) throw new VigivelaError('not_authorized', 'The agent tool interface requires a wall.');
      live();
    };
    const broker = new AgentBroker(actions, check, async (argv, options): Promise<AgentChild> => {
      check();
      if (empty === null) {
        const made = workCopyAt(this.workBase, newId('att'));
        try {
          mkdirSync(made.tree, { recursive: true, mode: 0o700 });
        } catch (error) {
          void this.dropWorkCopy(made);
          throw error;
        }
        empty = made;
      }
      const child = await this.startIn(home, this.view(empty.tree, empty.tree, false), argv, { ...options, duplex: true });
      if (!child.channel) throw new Error('The agent did not get a duplex channel.');
      return { ...child, channel: child.channel };
    }, record);
    return {
      broker,
      dispose: async () => {
        await broker.close();
        if (await this.settleChild(home) && empty !== null) void this.dropWorkCopy(empty);
      },
    };
  }

  private roleActions(request: RoleRequest, tools: RoleTools | ArbiterTools): AgentActions {
    const actions: AgentActions = 'read' in tools ? { read: tools.read, list: tools.list } : {};
    if (request.purpose === 'judge' && request.mayRun && 'run' in tools) {
      const judge = tools as JudgeTools;
      const criteria = new Set(request.criteria.map(criterion => criterion.criterionId));
      actions.run = async (criterion, argv) => {
        if (!criteria.has(criterion)) throw new ViewRefusal('The evaluator was not asked about this criterion.');
        return judge.run(argv, { criterionId: criterion });
      };
      if (judge.page) actions.page = judge.page;
    }
    return actions;
  }

  // A call runs one process at a time. Once a process has ended, the next may
  // start; what the ended one left running in its group is stopped first, as
  // at the end of a call, and the home then records the next.
  private async endPrevious(home: ProcessHome): Promise<void> {
    const previous = this.children.get(home.id);
    if (!previous) {
      // A process on record that this service did not start is one a crash left: the start-up pass stops those.
      if (home.open()) throw new VigivelaError('invalid_request', ONE_AT_A_TIME);
      return;
    }
    if (!this.exitedChildren.has(previous)) throw new VigivelaError('invalid_request', ONE_AT_A_TIME);
    await this.settleChild(home);
    if (this.children.has(home.id)) throw new VigivelaError('invalid_request', 'What the previous process of this call left running could not be stopped, so no other is started.');
  }

  // At the end of a call, nothing the call started may keep running: not the
  // process, and not a process it left behind in its group after it exited.
  // Only then does the call return, so no later step of the order can start
  // beside it. A group that cannot be stopped stays recorded as open, and the
  // next start tries again. Whether the group is gone.
  private async settleChild(home: ProcessHome): Promise<boolean> {
    const child = this.children.get(home.id);
    if (!child) return true;
    const label = `executor process ${child.record.pid} of ${home.what} ${home.id}`;
    const outlived = isRunning(child.record);
    if (!(await stopGroup(child.record))) {
      this.log(`${whose(home)}: could not stop ${label} after its call`);
      this.failed({
        kind: 'error.process_not_stopped',
        place: `call: ${home.what} ${home.id}`,
        error: `could not stop ${label} after its call`,
        code: 'not_stopped',
        // The home of a canary run or a try-out names the run where an order would be.
        orderId: home.what === 'attempt' || home.what === 'role call' ? home.orderId : null,
        payload: { of: home.what, id: home.id, pid: child.record.pid, executable: child.record.executable },
      });
      return false;
    }
    if (child.channel) child.release();
    this.children.delete(home.id);
    if (outlived) this.log(`${whose(home)}: stopped ${label}, which outlived its call`);
    home.ended(this.now());
    return true;
  }

  // Abort executor calls in flight and wait for the runners. An aborted call is
  // not applied; its attempt is recovered after the next start.
  async stop(): Promise<void> {
    this.stopping = true;
    // A pending retry stays recorded on its block and is armed again at the next start.
    for (const timer of this.resumeTimers.values()) clearTimeout(timer);
    this.resumeTimers.clear();
    // The order keeps its state, and the next start goes on with it.
    for (const timer of this.secondTries.values()) clearTimeout(timer);
    this.secondTries.clear();
    this.calls.stopAll();
    for (const run of this.canaryRuns.values()) run.controller.abort();
    this.abortTryouts();
    await this.checkTrying.stopAll();
    await this.requests.stop();
    await this.trials.stop();
    await Promise.allSettled([...this.trying]);
    await Promise.allSettled([...this.renewalProcesses].map((record) => stopGroup(record)));
    // Each call returns only once its executor processes are gone (settleChild),
    // so waiting for the runners also means no process outlives a clean stop.
    await Promise.allSettled([...this.runners.values(), ...[...this.canaryRuns.values()].map((run) => run.done), ...[...this.tryouts.values()].map((t) => t.done), ...this.takes.values()]);
    // What the calls left goes last: the removal of their work copies.
    while (this.goingOnBeside.size > 0) await Promise.allSettled([...this.goingOnBeside]);
  }

  // A project is being removed: nothing begins for it from here on, and what runs for it has ended when this does. What is
  // under way towards its remote, or into its main line, ends by itself first; where that takes longer than `limitMs`,
  // everything goes on as before and the answer is false.
  async leave(projectId: ProjectId, orderIds: readonly string[], limitMs: number): Promise<boolean> {
    for (const id of [projectId, ...orderIds]) this.leaving.add(id);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), limitMs);
    });
    const sent = Promise.allSettled([this.requests.settled(orderIds), ...orderIds.map((id) => this.takes.get(id))]).then(() => true);
    const settled = await Promise.race([sent, limit]);
    clearTimeout(timer);
    if (!settled) {
      this.stay(projectId, orderIds);
      return false;
    }
    for (const id of orderIds) this.calls.stop(id);
    const replay = this.canaryRuns.get(projectId);
    replay?.controller.abort();
    await Promise.allSettled([...orderIds.map((id) => this.runners.get(id)), replay?.done, this.checkTrying.leave(projectId), this.trials.leave(projectId)]);
    // The copies the calls worked in are removed beside them.
    await Promise.allSettled([...this.goingOnBeside]);
    return true;
  }

  // For what began before the mark of a removal was set, and would start something only now.
  private refuseLeaving(projectId: ProjectId): void {
    if (this.leaving.has(projectId)) throw new VigivelaError('project_not_registered', 'Nothing was started: this project is being removed at this moment.', { projectId });
  }

  // The removal was given up: what was held back goes on, as it does after a start.
  stay(projectId: ProjectId, orderIds: readonly string[]): void {
    for (const id of [projectId, ...orderIds]) this.leaving.delete(id);
    for (const id of orderIds) this.kick(id);
  }

  // Remove what the state directory holds of a project whose rows are gone. Every place is worked out from an ID, and one
  // that is a link is removed as the link it is, so that nothing outside that directory is ever reached. The answer is what could not be removed.
  async dropFilesOf(files: RemovalFiles): Promise<string[]> {
    const left: string[] = [];
    const attempt = async (what: string, work: () => Promise<unknown> | unknown): Promise<void> => {
      try {
        if ((await work()) !== false) return;
        this.log(`removing a project: ${what} could not be removed`);
      } catch (error) {
        this.log(`removing a project: ${what} could not be removed: ${(error as Error).message}`);
      }
      left.push(what);
    };
    const named = (ids: readonly string[]): string[] => ids.filter((id) => NAMES_A_PLACE.test(id));
    const gitDirs = new Map(files.trees.map((tree) => [tree.orderId, tree.gitDir]));
    for (const id of named(files.orders)) {
      const { directory } = this.trees.placesOf(id);
      await attempt(directory, () => this.trees.drop(files.root, gitDirs.get(id) ?? null, id));
      await attempt(join(this.beforeBase, id), () => dropBefore(this.beforeBase, id));
    }
    for (const id of named(files.copies)) {
      const copy = workCopyAt(this.workBase, id);
      await attempt(copy.dir, () => dropLink(copy.dir) || !existsSync(copy.dir) || this.dropWorkCopy(copy));
    }
    for (const id of named(files.cases)) await attempt(join(this.canaryBase, id), () => removeCaseFiles(this.canaryBase, id));
    return left;
  }

  // Stop the executor call for one order (cancellation, revocation). Its claim
  // was already ended, so anything it still tries to write is refused.
  abortOrder(orderId: string): void {
    this.calls.stop(orderId);
  }

  // The order as it is now, with its own directory made where it has one; null
  // for a closed order, whose directory is removed here.
  private async placed(orderId: string): Promise<OrderRow | null> {
    const row = getOrderById(this.db, orderId);
    if (!row || row.state === 'closed') {
      this.dropStaleBefores();
      if (row) await this.release(row);
      return null;
    }
    const closed = (): boolean => getOrderById(this.db, orderId)?.state === 'closed';
    try {
      if (nodeFor(row.state) === 'intake' && notBegun(this.db, orderId) && !(await this.beginTurn(row))) return null;
      await this.trees.make(row, () => {
        if (this.halted(orderId)) throw new Error('The service is stopping.');
        if (closed()) throw new Error('The order was closed.');
        if (this.faults.has('crash_with_half_a_tree')) {
          this.log('test fault: stopping hard with half a worktree');
          process.kill(process.pid, 'SIGKILL');
        }
      });
      await this.lookAtLeft(row);
    } catch (error) {
      // Closed meanwhile: the decision had this run go round once more, and what was made is removed then.
      if (closed()) return null;
      throw error;
    }
    const now = loadOrder(this.db, orderId);
    return now.state === 'closed' ? null : now;
  }

  // --- Going on from what a closed order made (going-on.ts) ------------------------

  // What an order goes on from is worked out once, when it has its place and before its draft, and put on record.
  private async lookAtLeft({ orderId, projectId, continues }: OrderRow): Promise<void> {
    if (continues === null || goesOnFrom(this.db, orderId) !== null) return;
    const { files, removed, clash, other } = await this.trees.carriedOver({ orderId, projectId }, { orderId: continues, projectId });
    const payload: GoesOn = {
      from: continues,
      files: files.map((f) => f.path),
      removed,
      notTaken: [
        ...clash.map((path) => ({ path, why: 'it was changed on the main line too, at the same place, and stays as it is there' })),
        ...other.map((path) => ({ path, why: 'it is no plain file' })),
      ],
    };
    transaction(this.db, () => this.note(loadOrder(this.db, orderId), GOES_ON, `${files.length + removed.length} file(s) of order ${continues}.`, payload));
    this.log(`order ${orderId}: goes on from order ${continues}: ${files.length} file(s), ${removed.length} removed, ${payload.notTaken.length} not taken over`);
  }

  // Before the first attempt of such an order: bring in what the closed one made. The service writes each file under the
  // claim of the attempt, as it writes the worker's own, so the agreement decides what comes in. An attempt that was cut
  // short on the way did not finish this, and the next one does it again.
  private async bringOver(row: OrderRow, claim: ClaimRow, attempt: AttemptRow): Promise<void> {
    const goesOn = goesOnFrom(this.db, row.orderId);
    if (goesOn === null || tookOver(this.db, row.orderId) !== null) return;
    const root = filesOf(this.db, row);
    const { commit, files, removed } = await this.trees.carriedOver(row, { orderId: goesOn.from as OrderId, projectId: row.projectId });
    const payload: TookOver = { from: goesOn.from, attemptId: attempt.attemptId, files: [], removed: [], notTaken: [...goesOn.notTaken] };
    const allowed = (path: string): boolean => {
      const decision = this.writeDecision(row, path);
      if (!decision.ok) payload.notTaken.push({ path, why: decision.detail });
      return decision.ok;
    };
    // Removals first: a file may have made way for a directory of its name.
    for (const path of removed) {
      if (!allowed(path)) continue;
      transaction(this.db, () => checkWriteClaim(this.db, claim.claimId));
      this.keepBefore(row.orderId, root, path);
      if (this.onDisk(root, path) !== null) unlinkSync(resolveForRead(root, path));
      payload.removed.push(path);
    }
    for (const { path, executable } of files) {
      if (!allowed(path)) continue;
      const { digest } = this.publish(row, claim, attempt, path, await this.trees.fileIn(row, commit, path), executable);
      payload.files.push({ path, digest });
    }
    transaction(this.db, () => {
      const now = this.now();
      if (payload.removed.length > 0) recordAttemptImport(this.db, attempt.attemptId, { imported: [], removed: payload.removed, leftOut: [], at: now });
      this.note(loadOrder(this.db, row.orderId), TOOK_OVER, `${payload.files.length + payload.removed.length} file(s) of order ${goesOn.from}.`, payload);
    });
    this.log(`order ${row.orderId}: attempt ${attempt.number}: took over ${payload.files.length} file(s) of order ${goesOn.from}, ${payload.removed.length} removed, ${payload.notTaken.length} not taken over`);
  }

  // What a closed order made is on its branch once its directory is gone, which its last run sees to.
  async leftBy(order: OrderRow): Promise<{ base: string; commit: string } | null> {
    if (orderTreeOf(this.db, order.orderId)?.removedAt === null) {
      this.kick(order.orderId);
      await this.runners.get(order.orderId);
    }
    return this.trees.leftBy(order);
  }

  // What an executor is told of the closed order this one goes on from.
  private goingOn(row: OrderRow): Pick<ExecutorRequest, 'goesOn'> {
    return row.continues === null ? {} : goingOnFor(this.db, row, loadOrder(this.db, row.continues));
  }

  // An event that leaves the order as it is.
  private note(row: OrderRow, kind: string, reason: string, payload: unknown): void {
    insertEvent(this.db, { orderId: row.orderId, revision: row.revision, stateVersion: row.stateVersion, fromState: row.state, toState: row.state, kind, actor: SERVICE_ACTOR, reason, payload, createdAt: this.now() });
  }

  // --- A series of orders (series.ts) ---------------------------------------------

  // Where a commit of the line is: with what somebody added to the branch at the remote, where that is known.
  private inLineAt(m: Member): string {
    const commit = orderRequestOf(this.db, m.orderId)?.there ?? orderTreeOf(this.db, m.orderId)?.delivered;
    if (commit == null) throw new Error(`Order ${m.orderId} joined its series without a commit.`);
    return commit;
  }

  // Give an order of a series its place in the repository when its turn has come: it starts from the end of the line of
  // results, or from the main line. False where its turn has not come.
  private async beginTurn(row: OrderRow): Promise<boolean> {
    const found = seriesOf(this.db, row.orderId);
    if (!found) return false;
    const { series } = found;
    // The end of the line, where its turn has come.
    const turn = (): { after: Member | null } | null => {
      const { turns, last } = standingOf(this.db, series.seriesId);
      return turns.some((m) => m.orderId === row.orderId) ? { after: last } : null;
    };
    const now = turn();
    if (now === null) return false;
    const from = now.after && this.inLineAt(now.after);
    const { remote, mainLine } = series;
    let plan: Awaited<ReturnType<OrderTrees['plan']>>;
    try {
      plan = await this.trees.plan(row.projectId, mainLine, row.orderId, from ? () => Promise.resolve(from) : remote ? async (root) => (await this.requests.startAt(root, row.projectId, remote, mainLine)).commit : undefined);
    } catch (error) {
      const reason = error instanceof VigivelaError ? error.details?.reason : undefined;
      throw typeof reason === 'string' ? new Error(`its turn in the series has come, but it cannot have a branch of its own: ${reason}`) : error;
    }
    return transaction(this.db, () => {
      const still = turn();
      if (still === null || still.after?.orderId !== now.after?.orderId || loadOrder(this.db, row.orderId).state === 'closed') return false;
      // What was merged already went in under the name of the series: what is left goes by itself.
      const members = membersOf(this.db, series.seriesId);
      const apart = now.after === null && members.some((m) => m.joined);
      markUpto(this.db, row.orderId, endOf(members));
      insertOrderTree(this.db, { ...plan.tree, ...(remote && !apart ? { goesTo: series.branch } : {}) });
      if (remote) insertOrderRequest(this.db, row.orderId, remote);
      return true;
    });
  }

  // After a run of an order of a series: the series goes on as its orders stand now.
  private async goOnInSeries(orderId: string): Promise<void> {
    const seriesId = placeInSeries(this.db, orderId)?.seriesId;
    if (seriesId === undefined || this.halted(orderId)) return;
    const next = transaction(this.db, () => {
      const now = standingOf(this.db, seriesId);
      if (now.kind === 'deliver' && now.last !== null) {
        const last = loadOrder(this.db, now.last.orderId);
        transition(
          this.db,
          { orderId: last.orderId, expectedVersion: last.stateVersion, from: ['waiting_for_person'], to: 'running', kind: 'series_done', actor: SERVICE_ACTOR, reason: 'Every order of the series is done.', payload: { seriesId }, step: 'deliver' },
          this.now(),
        );
        return [last.orderId];
      }
      // Its own run has just looked at that.
      return now.turns.map((m) => m.orderId).filter((id) => id !== orderId);
    });
    for (const id of next) this.kick(id);
    await this.clearBehind(seriesId);
  }

  // The order that joined last keeps its directory, so that there is always a finished state to look at, and so does one
  // that the owner wants to look at now. Those of the ones before it go: their results are in its branch.
  private async clearBehind(seriesId: string): Promise<void> {
    const { stops } = standingOf(this.db, seriesId);
    const joined = openLine(membersOf(this.db, seriesId));
    const newest = joined.pop();
    const branch = newest && orderTreeOf(this.db, newest.orderId)?.branch;
    if (branch === undefined) return;
    const looked = (m: Member): boolean => stops.some((s) => s.why === 'look' && s.at.orderId === m.orderId);
    for (const m of joined) if (!this.runners.has(m.orderId) && !looked(m)) await this.release(loadOrder(this.db, m.orderId), branch);
  }

  // Remove the directory of an order that is closed, or whose result the branch `heldIn` holds. What cannot be removed stays on record and is tried again at the next start.
  private async release(order: OrderRow, heldIn: string | null = null): Promise<void> {
    try {
      await this.trees.release(order, heldIn);
    } catch (error) {
      const what = `the order's own directory was not removed: ${(error as Error).message}`;
      this.log(`order ${order.orderId}: ${what}`);
      this.failed({ kind: 'error.leftover', place: `order ${order.orderId}: its directory`, error: what, code: 'leftover', projectId: order.projectId, orderId: order.orderId });
    }
  }

  private async advance(orderId: string): Promise<void> {
    const row = await this.placed(orderId);
    if (row === null) return;
    const config = { configurable: { thread_id: threadId(row.orderId, row.revision) }, recursionLimit: 200 };
    const saved = await this.saver.getTuple(config);
    if (!saved) {
      this.log(`order ${orderId}: starting workflow thread ${config.configurable.thread_id}`);
      await this.graph.invoke({ orderId: row.orderId, revision: row.revision }, config);
      return;
    }
    const snapshot = await this.graph.getState(config);
    const pauses = snapshot.tasks.flatMap((task) => task.interrupts ?? []);
    if (pauses.length > 0) {
      const marker = pauses[0]?.value as PauseMarker;
      if (marker.stateVersion === row.stateVersion) return; // still waiting for the same decision
      this.log(
        `order ${orderId}: resuming thread ${config.configurable.thread_id} from checkpoint ${saved.checkpoint.id} (paused at state version ${marker.stateVersion}, now ${row.stateVersion})`,
      );
      await this.graph.invoke(new Command({ resume: { stateVersion: row.stateVersion } }), config);
      return;
    }
    if (snapshot.next.length > 0) {
      this.log(`order ${orderId}: continuing thread ${config.configurable.thread_id} from checkpoint ${saved.checkpoint.id}`);
      await this.graph.invoke(null, config);
    }
  }

  // --- Wait -----------------------------------------------------------------------

  private async waitNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    this.faultAt('wait_error', row.orderId);
    // Decided before the pause was on record: to pause now would be to wait for a decision that was made already.
    if (nodeFor(row.state) !== 'wait') return {};
    const marker: PauseMarker = { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion };
    interrupt(marker);
    return {};
  }

  // --- Intake ---------------------------------------------------------------------

  private async intakeNode(values: GraphValues): Promise<Partial<GraphValues>> {
    let row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision || (row.state !== 'received' && row.state !== 'draft')) return {};
    if (row.state === 'received') {
      const seen = row.stateVersion;
      row = transaction(this.db, () =>
        transition(
          this.db,
          { orderId: row.orderId, expectedVersion: seen, from: ['received'], to: 'draft', kind: 'intake_started', actor: SERVICE_ACTOR, step: 'intake' },
          this.now(),
        ),
      );
    }

    // The evaluator is reviewing the draft: its call is made (or was when the service stopped).
    if (row.state === 'draft' && row.step === 'negotiate') {
      await this.runNegotiation(row);
      return {};
    }

    // A response that was recorded but not yet acted on (the service stopped in
    // between) is applied as is; the executor is not asked again.
    const last = listAttempts(this.db, row.orderId, row.revision, 'intake').at(-1);
    if (last?.response && !last.appliedAt) {
      this.applyIntake(last);
      return {};
    }
    if (last && !last.endedAt) {
      transaction(this.db, () => {
        finishAttempt(this.db, last.attemptId, 'interrupted', null, this.now());
        this.recordCutShort(row, last);
      });
    }
    this.faultAt('intake_error', row.orderId);
    const executor = this.plannerFor(row) ?? this.requireExecutor(row.projectId);
    return this.turnsFor(executor.name).within('attempt', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      // The order may have been decided while the executor was looked at.
      row = loadOrder(this.db, values.orderId);
      if (row.revision !== values.revision || row.state !== 'draft') return {};
      const tokens = limitBeforeApproval(this.db, row, executor.chosenBudget);
      if (tokens?.left === 0) {
        // A call would stop before its first request: the order waits for a person without one.
        const stopped = row;
        transaction(this.db, () => this.blockSpentIntake(stopped, tokens, null, this.now()));
        return {};
      }
      const project = this.requireProject(row.projectId);
      const { documents, versions } = this.contextFor(row.projectId, filesOf(this.db, row));
      const attemptId = newId('att');
      const number = listAttempts(this.db, row.orderId, row.revision, 'intake').length + 1;
      transaction(this.db, () =>
        insertAttempt(
          this.db,
          {
            attemptId,
            orderId: row.orderId,
            revision: row.revision,
            purpose: 'intake',
            number,
            claimId: null,
            executor: executor.name,
            executorVersion: executor.version,
            contextVersions: versions,
            startedAt: this.now(),
          },
          this.attemptCircumstances(executor, row.projectId),
        ),
      );
      const earlier = earlierPoints(this.db, row).map(({ criterion: c }) => ({ id: c.id, expected: c.expected }));
      const request: ExecutorRequest = {
        ...this.baseRequest(row, project.root, documents),
        purpose: 'intake',
        workDir: null,
        attempt: number,
        workOrder: getRevision(this.db, row.orderId, row.revision)?.workOrder ?? null,
        claim: null,
        permittedTools: [],
        remainingLimits: null,
        priorReview: null,
        returnReason: null,
        priorResolution: null,
        objections: this.objectionsOf(row),
        overriddenStopConditions: [],
        ...(earlier.length > 0 ? { earlier } : {}),
        ...this.goingOn(row),
      };
      const kept = this.keptOf(row);
      const tools: ExecutorTools = {
        tokensLeft: tokens?.left ?? null,
        publish: async () => {
          throw new VigivelaError('not_authorized', 'Intake cannot write files: writing needs a claimed execution step.');
        },
        reportUsage: (entry) => {
          this.recordUsage(row.orderId, attemptId, entry, this.now());
        },
        spawn: (argv, options) => this.spawnFor(row.orderId, attemptId, this.view(project.root, kept.root, false, kept.holdout), argv, options),
        renew: (request) => this.renewLogin({ orderId: row.orderId, attemptId, tryoutId: null }, () => this.calls.only(row.orderId)?.signal, request),
        read: async (path) => readProjectFile(kept.root, path, kept.dirs, kept.holdout),
        list: async (path) => listProjectDir(kept.root, path, kept.dirs, kept.holdout),
      };
      const attempt = await this.invoke(executor, row.orderId, attemptId, request, tools);
      this.applyIntake(attempt);
      return {};
    });
  }

  // The criteria a proposal makes, for a draft or as a change of `current`.
  private criteriaOf(row: OrderRow, proposal: WorkOrderProposal, current: WorkOrder | null = null): AgreementCriteria {
    return criteriaOf(proposal, current ? [] : earlierPoints(this.db, row), current, latestCheckSet(this.db, row.projectId), this.reach(row, proposal.deliverables), filesOf(this.db, row));
  }

  // `criteria` and `replaces` are the proposal's as criteriaOf() returned them:
  // a check that runs a command carries the definition the owner accepted.
  // A change of `current` keeps its context, and what is not to be touched where the proposal does not speak of it; a draft
  // holds the paths the owner wrote into the form, whatever the proposal says.
  // Where the owner named no number of attempts, it follows from the accepted rules when a draft gets its budget, and a
  // change of the agreement keeps it: the executor proposes the number of the choice.
  private budgetFor(row: Pick<OrderRow, 'projectId'>, proposed: Budget, current: WorkOrder | null): Budget {
    const settings = latestExecutorChoice(this.db, row.projectId)?.settings;
    if (settings?.attemptsNamed !== false) return proposed;
    return { ...proposed, maxAttempts: current?.budget?.maxAttempts ?? attemptsOf(settings, this.rules(row.projectId)) };
  }

  private workOrderFrom(row: OrderRow, proposal: WorkOrderProposal, { criteria, replaces }: Pick<AgreementCriteria, 'criteria' | 'replaces'>, contextVersions: ContextVersion[], revision = row.revision, current: WorkOrder | null = null): WorkOrder {
    const doNotTouch = current ? (proposal.doNotTouch ?? current.doNotTouch ?? []) : [...new Set([...pathsNotToTouch(row.originalRequest), ...(proposal.doNotTouch ?? [])])];
    return {
      schemaVersion: SCHEMA_VERSION,
      projectId: row.projectId,
      orderId: row.orderId,
      revision,
      source: { kind: row.sourceKind, interface: row.sourceInterface, requester: row.requester },
      originalRequest: row.originalRequest,
      ...titled(current ? current.title : proposal.title),
      ...titledIn(current ? current.titleIn : proposal.titleIn),
      goal: proposal.goal,
      context: current ? (current.context ?? null) : (proposal.context ?? null),
      scope: proposal.scope,
      constraints: proposal.constraints,
      doNotTouch,
      deliverables: proposal.deliverables,
      criteria,
      ...(replaces.length > 0 ? { replaces } : {}),
      requiredCapabilities: proposal.requiredCapabilities,
      authorization: null,
      budget: this.budgetFor(row, proposal.budget, current),
      stopConditions: proposal.stopConditions,
      openQuestions: listQuestions(this.db, row.orderId, row.revision),
      impactStudy: proposal.impactStudy,
      ...kindOf(current ? current.workKind : proposal.workKind),
      contextVersions,
      baseline: null,
    };
  }

  // The draft with its baseline: the tool criteria run on the project as it
  // is now, before any work under this revision.
  private withBaseline(row: OrderRow, workOrder: WorkOrder, now: string): WorkOrder {
    return { ...workOrder, baseline: takeBaseline(filesOf(this.db, row), workOrder, now, hiddenPathsOf(latestCheckSet(this.db, row.projectId))) };
  }

  // Dispatch needs a goal, deliverables, checkable criteria, a budget and
  // capabilities the executor can enforce.
  missingForDispatch(workOrder: WorkOrder): string[] {
    const missing: string[] = [];
    if (!workOrder.goal?.trim()) missing.push('a goal');
    if (workOrder.deliverables.length === 0) missing.push('deliverables');
    if (workOrder.criteria.length === 0) missing.push('acceptance criteria');
    if (!workOrder.budget) missing.push('a budget');
    const available = new Set(this.executorFor(workOrder.projectId)?.capabilities ?? []);
    const unavailable = workOrder.requiredCapabilities.filter((c) => !available.has(c));
    if (unavailable.length > 0) missing.push(`capabilities the executor cannot provide (${unavailable.join(', ')})`);
    return missing;
  }

  private applyIntake(attempt: AttemptRow): void {
    this.faultAt('intake_apply_error', attempt.orderId);
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, attempt.orderId);
      const response = attempt.response;
      if (!response || row.state !== 'draft' || row.revision !== attempt.revision) {
        // Overtaken (for example cancelled during the call): nothing to apply.
        markAttemptApplied(this.db, attempt.attemptId, now);
        return;
      }
      if (this.passedPlanning(row, response, 'intake', attempt.attemptId, reportedModels(response.usage) === null ? attemptModel(this.db, attempt.attemptId) : undefined, now)) {
        markAttemptApplied(this.db, attempt.attemptId, now);
        return;
      }
      const executor = attempt.executor;
      this.executorAnswered(row, response, now);
      switch (response.kind) {
        case 'needsDecision':
          this.askQuestion(row, attempt, response, 'intake', now);
          break;
        case 'stopConditionMet':
          // No agreement is in force during intake, so there is no condition to meet.
          this.failedCall(row, attempt, 'It reported a stop condition during intake, before any agreement was in force.', false, 'intake', now);
          break;
        case 'result': {
          if (!response.proposal) {
            blockOrder(this.db, row, { kind: 'blocked', reason: 'Intake returned no work order proposal.', step: 'intake', commands: ['retry', 'fail', 'cancel'] }, now);
            break;
          }
          const resolved = this.criteriaOf(row, response.proposal);
          const drafted = this.workOrderFrom(row, response.proposal, resolved, attempt.contextVersions);
          const workOrder = this.withBaseline(row, withTakenOver(drafted, goesOnFrom(this.db, row.orderId)), now);
          saveDraft(this.db, row.orderId, row.revision, workOrder, now);
          const missing = this.missingForDispatch(workOrder);
          // The parser refuses a proposal that contradicts itself; here it is held against what the owner wrote.
          const clash = notToBeTouched(workOrder.deliverables, workOrder.doNotTouch ?? []);
          if (missing.length > 0 || resolved.problems.length > 0 || clash !== null) {
            const reasons = [...(missing.length > 0 ? [`it lacks ${missing.join(', ')}`] : []), ...resolved.problems, ...(clash === null ? [] : [clash])];
            blockOrder(
              this.db,
              row,
              { kind: 'blocked', reason: `The proposed work order cannot be used: ${reasons.join('; ')}.`, step: 'intake', commands: ['retry', 'fail', 'cancel'] },
              now,
            );
            break;
          }
          // The contract before work: the evaluator reviews a complete draft first.
          const plan = this.negotiationPlan(row);
          if (plan.kind === 'ask') {
            transition(
              this.db,
              {
                orderId: row.orderId,
                expectedVersion: row.stateVersion,
                from: ['draft'],
                to: 'draft',
                kind: 'negotiation_requested',
                actor: SERVICE_ACTOR,
                reason: `The evaluator is asked to review the draft (round ${plan.round} of ${plan.rounds}).`,
                payload: { round: plan.round, rounds: plan.rounds },
                step: 'negotiate',
              },
              now,
            );
            break;
          }
          this.startGate(row, workOrder, resolved.notes, executor, plan.kind === 'none' ? { agreed: false, sentence: plan.sentence } : null, plan.kind === 'none' ? plan.rounds : 0, null, now);
          break;
        }
        case 'unavailable':
          this.waitForExecutor(row, attempt, response.reason, response.detail, 'intake', now, response.hold === true, passingOf(response));
          break;
        case 'error': {
          // With nothing left a retry would stop at once, whatever the call ended with: the limit is what the person has to settle.
          const tokens = limitBeforeApproval(this.db, row, this.executorFor(row.projectId)?.chosenBudget);
          if (tokens?.left === 0) this.blockSpentIntake(row, tokens, response.message, now);
          else this.failedCall(row, attempt, response.message, response.retryable, 'intake', now);
          break;
        }
      }
      markAttemptApplied(this.db, attempt.attemptId, now);
    });
  }

  // An order whose token limit is used up before it has a proposal to approve. The limit the executor was chosen with can be
  // raised by choosing it again; a draft's cannot, so there a retry is not offered. Call inside transaction().
  private blockSpentIntake(row: OrderRow, tokens: LimitBeforeApproval, ended: string | null, now: string): void {
    const raised = tokens.from === 'executor';
    const what = raised
      ? `${limitUsedUp(tokens)}, and the order has no proposal yet. Choose the executor again with the same options and a higher --max-tokens (vigivela config shows the choice in force), then retry.`
      : `${limitUsedUp(tokens)}, and the draft was not finished. The limit is the draft's, and choosing the executor again does not change it. To go on, cancel the order and submit the request again after raising --max-tokens.`;
    blockOrder(this.db, row, { kind: 'limit_reached', reason: `${what}${ended === null ? '' : ` The last call ended so: ${ended}`}`, step: 'intake', commands: raised ? ['retry', 'fail', 'cancel'] : ['fail', 'cancel'] }, now);
  }

  // --- The contract before work ---------------------------------------------------

  // Whether the evaluator is asked to review the draft of this revision: the
  // rules ask for rounds, a wall is in force and the chosen executor plays the
  // evaluator. `off`: nothing changes from a project without negotiation.
  // `none`: the review cannot be had and the `start` gate goes on without an agreement.
  private negotiationPlan(row: OrderRow): { kind: 'off' } | { kind: 'ask'; round: number; rounds: number } | { kind: 'none'; sentence: string; rounds: number } {
    const rules = this.rules(row.projectId);
    const rounds = rules?.limits.negotiationRounds ?? 0;
    if (!rules || rounds < 1 || !this.wallInForce()) return { kind: 'off' };
    const executor = this.executorFor(row.projectId);
    if (!executor?.negotiate) return { kind: 'none', rounds, sentence: `The executor chosen for the project (${executor?.name ?? 'none'}) does not play the evaluator.` };
    const spent = this.reviewSpent(row, executor);
    if (spent !== null) return { kind: 'none', rounds, sentence: spent };
    const answered = this.answeredNegotiations(row);
    if (answered.length >= rounds) {
      const last = answered.at(-1)?.response;
      const objections = last?.kind === 'object' ? last.objections : [];
      return { kind: 'none', rounds, sentence: `The evaluator still objects after ${answered.length} round(s): ${objectionText(objections)}` };
    }
    return { kind: 'ask', round: answered.length + 1, rounds };
  }

  // Why the evaluator is not asked to review the draft where nothing is left of the order's tokens, or null.
  private reviewSpent(row: OrderRow, executor: ExecutorAdapter): string | null {
    const tokens = limitBeforeApproval(this.db, row, executor.chosenBudget);
    return tokens?.left === 0 ? `${limitUsedUp(tokens)}, so the evaluator was not asked to review the draft.` : null;
  }

  // The rounds of this revision's draft the evaluator answered (agree or object).
  private answeredNegotiations(row: Pick<OrderRow, 'orderId' | 'revision'>): (RoleCallRow & { response: NegotiateResponse })[] {
    return listRoleCalls(this.db, row.orderId, 'negotiate').filter(
      (c): c is RoleCallRow & { response: NegotiateResponse } => c.revision === row.revision && (c.outcome === 'agree' || c.outcome === 'object') && c.response !== null,
    );
  }

  // What the evaluator objected to in the latest round of this revision, for the
  // worker's next intake call; empty when it did not object.
  private objectionsOf(row: Pick<OrderRow, 'orderId' | 'revision'>): Objection[] {
    const last = this.answeredNegotiations(row).at(-1)?.response;
    return last?.kind === 'object' ? last.objections : [];
  }

  // The `start` gate. Where the owner's rules give it to the system, an
  // admission rule decides; where they have the system conclude beside the
  // person, the conclusion is recorded and the person decides as before. After
  // a negotiation an `allow` stands only with the evaluator's agreement, and a
  // person always reads where it stands. Call inside transaction().
  private startGate(
    row: OrderRow,
    workOrder: WorkOrder,
    notes: readonly string[],
    proposer: string,
    negotiated: Negotiation | null,
    rounds: number,
    agreement: { callId: string; inputDigest: string; evaluator: string } | null,
    now: string,
  ): void {
    const accepted = latestCheckSet(this.db, row.projectId);
    const checksFile = readChecksFile(this.requireProject(row.projectId).root);
    const gate = this.gateOf(row, 'start');
    const asked = negotiated;
    const base = gate ? admissionVerdict(gate.rules, workOrder, this.draftFacts(row, workOrder), this.spendFacts(row, now)) : null;
    const verdict = base ? negotiatedVerdict(base, rounds, asked, workOrder.replaces?.length ? givenUpWords(workOrder.replaces) : null) : null;
    const call = agreement ? { callId: agreement.callId, inputDigest: agreement.inputDigest } : null;
    if (gate && verdict && gate.mode === 'auto' && verdict.verdict === 'allow' && this.executorFor(row.projectId)) {
      const grant = this.grantByRule(row, row.revision, workOrder, verdict, gate.rules, now);
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['draft'],
          to: 'queued',
          kind: 'admitted',
          actor: SERVICE_ACTOR,
          reason: verdict.reason,
          payload: {
            revision: row.revision,
            authorizationId: grant.authorizationId,
            executor: grant.executor,
            limits: grant.limits,
            policyDigest: gate.rules.digest,
            ruleId: verdict.ruleId,
            ...(agreement && asked?.agreed ? { agreement: { callId: agreement.callId, evaluator: agreement.evaluator, round: asked.round } } : {}),
          },
          step: 'execute',
        },
        now,
      );
      this.conclude(row, row.revision, 'start', 'auto', verdict, gate.rules, null, now, call);
      this.log(`order ${row.orderId}: revision ${row.revision} starts without approval (${verdict.reason})`);
      return;
    }
    // A person always sees where the negotiation stands, in `shadow` too.
    const negotiation = asked === null ? null : asked.agreed ? agreedSentence(asked) : `The evaluator did not agree to the contract: ${asked.sentence}`;
    const proposedAt = transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: ['draft'],
        to: 'waiting_for_person',
        kind: 'contract_proposed',
        actor: proposer,
        pendingDecision: { kind: 'approve_revision', revision: row.revision, commands: ['approve', 'cancel'] },
        waiting: {
          cause: 'approval_pending',
          detail: [
            `Revision ${row.revision} is complete and needs approval before work starts.`,
            // Said only where the system would have decided: in `shadow` its
            // conclusion is kept from the person until they have decided.
            ...(gate?.mode === 'auto' && verdict ? [`The rules did not start it by themselves: ${verdict.reason}`] : []),
            ...(negotiation !== null && !(gate?.mode === 'auto' && verdict?.reason === negotiation) ? [negotiation] : []),
            ...notes,
            ...baselineWarnings(workOrder.baseline),
            ...checkWarnings(workOrder, accepted, checksFile),
            ...pipelineWarnings(this.pipelinesOf(row, workOrder)),
          ].join(' '),
        },
        step: 'execute',
      },
      now,
    );
    if (gate && verdict) this.conclude(row, row.revision, 'start', gate.mode, verdict, gate.rules, proposedAt.stateVersion, now, call);
  }

  // The evaluator reviews the draft: its call is made, or was when the service
  // stopped. Written as the resolver's is (see runResolution).
  private async runNegotiation(start: OrderRow): Promise<void> {
    const executor = this.plannerFor(start) ?? this.requireExecutor(start.projectId);
    const left = listRoleCalls(this.db, start.orderId, 'negotiate').filter((c) => c.appliedAt === null);
    const answered = left.find((c) => c.response !== null);
    if (answered) {
      this.applyNegotiation(answered, null);
      return;
    }
    if (left.length > 0) {
      const now = this.now();
      transaction(this.db, () => {
        for (const call of left) {
          finishRoleCall(this.db, call.callId, 'interrupted', null, now);
          this.recordRoleCutShort(start, call, now);
          markRoleCallApplied(this.db, call.callId, now);
        }
      });
    }
    const row = loadOrder(this.db, start.orderId);
    if (row.revision !== start.revision || row.state !== 'draft' || row.step !== 'negotiate') return;
    const draft = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const rounds = this.rules(row.projectId)?.limits.negotiationRounds ?? 0;
    if (!draft) {
      transaction(this.db, () =>
        blockOrder(this.db, row, { kind: 'blocked', reason: 'The evaluator is to review the draft, but it is not on record.', step: 'intake', commands: ['retry', 'fail', 'cancel'] }, this.now()),
      );
      return;
    }
    // The rules are read again before the call (J29): a call a restart cut short
    // is not made where no wall is in force or the rules ask for no review now.
    const noReview = !executor.negotiate
      ? `The executor chosen for the project (${executor.name}) does not play the evaluator.`
      : !this.wallInForce()
        ? 'No wall is in force, so the evaluator was not asked to review the draft.'
        : rounds < 1
          ? 'The rules in force ask for no review of the draft, so the evaluator was not asked.'
          : this.reviewSpent(row, executor);
    if (noReview !== null) {
      // Nobody can be asked any more: the gate goes on without an agreement.
      const sentence = noReview;
      transaction(this.db, () => this.startGate(row, draft, this.draftNotes(row), this.lastIntakeExecutor(row), { agreed: false, sentence }, Math.max(rounds, 1), null, this.now()));
      return;
    }
    return this.turnsFor(executor.name).within('role call', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      // The order may have been decided while the executor was looked at.
      const fresh = loadOrder(this.db, row.orderId);
      if (fresh.stateVersion !== row.stateVersion) return;
      const project = this.requireProject(row.projectId);
      const { documents } = this.contextFor(row.projectId, filesOf(this.db, row));
      const base = this.baseRequest(row, project.root, documents);
      const kept = this.keptOf(row);
      const page = this.pageFor(project, this.rulesOf(row)?.acceptance.evaluatorMayRun === true);
      const round = this.answeredNegotiations(row).length + 1;
      const call = await this.callRole({
        row,
        executor,
        purpose: 'negotiate',
        subject: String(row.revision),
        make: (number, roleCallId): NegotiateRequest => ({
          purpose: 'negotiate',
          projectId: row.projectId,
          orderId: row.orderId,
          revision: row.revision,
          call: number,
          roleCallId,
          originalRequest: row.originalRequest,
          draft,
          context: base.context,
          checks: base.checks,
          ...(page === null ? {} : { page: true as const }),
          round,
          rounds,
        }),
        tools: (callId, signal): RoleTools & { dispose: () => Promise<void> } => ({
          reportUsage: (entry) => {
            this.recordUsage(row.orderId, null, { ...entry, phase: PHASE_OF.negotiate }, this.now(), callId);
          },
          tokensLeft: limitBeforeApproval(this.db, row, executor.chosenBudget)?.left ?? null,
          read: async (path) => readProjectFile(kept.root, path, kept.dirs, kept.holdout, executor.agentTools === true),
          list: async (path) => listProjectDir(kept.root, path, kept.dirs, kept.holdout),
          ...this.projectSpawn(row.orderId, callId, signal, row.projectId, project.root, kept.root),
        }),
        invoke: (request, tools, signal) => (executor.negotiate as NonNullable<ExecutorAdapter['negotiate']>)(request as NegotiateRequest, tools as RoleTools, signal),
        parse: (raw) => parseNegotiateResponse(raw, judgmentIds(draft)),
      });
      this.applyNegotiation(call, row.stateVersion);
    });
  }

  private lastIntakeExecutor(row: OrderRow): string {
    return listAttempts(this.db, row.orderId, row.revision, 'intake').at(-1)?.executor ?? this.executorFor(row.projectId)?.name ?? SERVICE_ACTOR;
  }

  // The notes the criteria of the draft carry for the person (what was left out).
  private draftNotes(row: OrderRow): string[] {
    const proposal = listAttempts(this.db, row.orderId, row.revision, 'intake')
      .map((a) => a.response)
      .filter((r): r is Extract<ExecutorResponse, { kind: 'result' }> => r?.kind === 'result' && r.proposal !== null)
      .at(-1)?.proposal;
    return proposal ? this.criteriaOf(row, proposal).notes : [];
  }

  // Act on what the evaluator answered, once. Only an order that is still a
  // draft at step `negotiate`, at the state version the call started from
  // (`seen`; null after a restart), is touched: a person who decided meanwhile
  // has the last word.
  private applyNegotiation(call: RoleCallRow, seen: number | null): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, call.orderId);
      const response = call.response as NegotiateResponse | null;
      if (!response || row.state !== 'draft' || row.step !== 'negotiate' || row.revision !== call.revision || (seen !== null && row.stateVersion !== seen)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const draft = getRevision(this.db, row.orderId, row.revision)?.workOrder;
      const rounds = this.rules(row.projectId)?.limits.negotiationRounds ?? 0;
      if (!draft) {
        blockOrder(this.db, row, { kind: 'blocked', reason: 'The evaluator answered, but the draft it reviewed is not on record.', step: 'intake', commands: ['retry', 'fail', 'cancel'] }, now);
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      if (this.passedPlanning(row, response, 'negotiate', call.callId, call.model, now)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      this.executorAnswered(row, response, now);
      const evaluator = roleActor('negotiate', call.executor, call.model);
      const round = this.answeredNegotiations(row).length;
      const proposer = this.lastIntakeExecutor(row);
      const none = (sentence: string): void => this.startGate(row, draft, this.draftNotes(row), proposer, { agreed: false, sentence }, Math.max(rounds, 1), null, now);
      switch (response.kind) {
        case 'object':
          if (round < rounds) {
            transition(
              this.db,
              {
                orderId: row.orderId,
                expectedVersion: row.stateVersion,
                from: ['draft'],
                to: 'draft',
                kind: 'objections_raised',
                actor: evaluator,
                reason: `The evaluator objects (round ${round} of ${rounds}): ${objectionText(response.objections)}`,
                payload: { callId: call.callId, round, rounds, objections: response.objections },
                step: 'intake',
              },
              now,
            );
          } else {
            none(`The evaluator still objects after ${round} round(s): ${objectionText(response.objections)}`);
          }
          break;
        case 'agree': {
          const agreed = withAgreement(draft, response);
          saveDraft(this.db, row.orderId, row.revision, agreed, now);
          this.startGate(row, agreed, this.draftNotes(row), proposer, { agreed: true, round, rounds }, Math.max(rounds, 1), { callId: call.callId, inputDigest: call.inputDigest, evaluator }, now);
          break;
        }
        case 'unavailable': {
          // The hold on Vigivela's login: the order waits as intake does, so that a person's retry lifts the hold and the draft is reviewed again.
          const intake = listAttempts(this.db, row.orderId, row.revision, 'intake').at(-1);
          if (response.hold === true && intake) this.waitForExecutor(row, intake, response.reason, `The evaluator could not be asked: ${response.detail}`, 'intake', now, true);
          // At the limit of a subscription the draft is reviewed after it, and not written again.
          else if (!this.roleAtLimit(row, call, 'The evaluator', 'negotiate', intake?.number ?? null, now)) none(`The evaluator could not be asked (${response.reason}: ${response.detail}).`);
          break;
        }
        case 'error':
          none(`The evaluator gave no usable answer (${response.message}).`);
          break;
      }
      markRoleCallApplied(this.db, call.callId, now);
    });
  }


  // --- Execution ------------------------------------------------------------------

  private async executeNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision) return {};
    if (row.state === 'queued') await this.startExecution(row);
    else if (row.state === 'running') {
      if (row.step === 'resolve') await this.runResolution(row);
      else if (row.step === 'arbitrate') await this.runArbitration(row);
      else if (row.step === 'deliver') await this.runDelivery(row);
      else await this.recoverExecution(row);
    }
    return {};
  }

  // The approach a resolver found for the block the work last stopped at, for
  // the attempt that follows it: only while no review was recorded since.
  private priorResolution(orderId: string): ExecutorRequest['priorResolution'] {
    const resolved = listEvents(this.db, orderId)
      .filter((e) => e.kind === 'resolved')
      .at(-1);
    const found = resolved?.payload as { reviews?: number; approach?: string; evidence?: string[] } | null | undefined;
    if (!found || typeof found.approach !== 'string' || found.reviews !== listReviews(this.db, orderId).length) return null;
    return { approach: found.approach, evidence: found.evidence ?? [] };
  }

  // What the owner accepted since the order was agreed is part of it before it is worked on (again).
  private withLaterChecks(row: OrderRow): void {
    const now = this.now();
    const names = transaction(this.db, () => takeOverChecks(this.db, row, now));
    if (names.length > 0) this.log(`order ${row.orderId}: takes over ${names.join(', ')}, accepted after it was agreed`);
  }

  // Packages the owner installed since the order's directory was made are put there before it is worked on or checked.
  private async withNewPackages(row: OrderRow): Promise<void> {
    const renewed = await this.trees.renewPackages(row, () => {
      if (this.halted(row.orderId)) throw new Error('The service is stopping.');
    });
    if (!renewed) return;
    transaction(this.db, () => this.note(loadOrder(this.db, row.orderId), 'packages_renewed', 'The packages that are installed in the project now are put into the directory of the order.', {}));
    this.log(`order ${row.orderId}: has the packages that are installed in the project now`);
  }

  // What is said of a check that failed with other packages than the lock file in `files` names; null where they are the same.
  // `before` is where the lock file is as it was before the work that is checked.
  private packagesNote(orderId: string, files: string, before: string): string | null {
    const locks = locksIn(files);
    const stale = staleIn(locks, files);
    if (stale === null) return null;
    const lock = stale.lock as LockName;
    return packagesNote(stale, locks[lock] !== locksIn(before)[lock] || listArtifacts(this.db, orderId).some((a) => a.path === lock));
  }

  private async startExecution(queued: OrderRow): Promise<void> {
    if (this.reconcileIntents(queued)) return;
    const row = loadOrder(this.db, queued.orderId);
    if (row.state !== 'queued') return;
    this.withLaterChecks(row);
    await this.withNewPackages(row);
    const executor = this.requireExecutor(row.projectId);
    // Authorized for another executor than the one chosen now: not started.
    if (this.authorizedElsewhere(row) !== null) return;
    // A claim made on a state that changed meanwhile is refused as stale.
    return this.turnsFor(executor.name).within('attempt', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      const project = this.requireProject(row.projectId);
      const { documents, versions } = this.contextFor(row.projectId, filesOf(this.db, row));
      const workers = [`${executor.name}@${process.pid}`];
      if (this.faults.has('race_second_worker')) workers.push(`${executor.name}@${process.pid}/second`);
      // Who does this attempt: a lighter model that has its one try at clear work, else the one whose step it is, the usual
      // model or a stronger one. From the attempts before this one, so it is taken before the claim inserts it: a claim made
      // on a state that changed meanwhile is refused.
      const lighter = await this.lighterFor(row, executor);
      let by = lighter ?? executor;
      let step: EffortStep;
      if (lighter) step = { whose: 'lighter', effort: lighterEffort((await lighter.workEfforts?.([])) ?? WORK_EFFORTS) };
      else {
        const plan = await this.workPlan(row, executor);
        step = this.stepFor(row, plan);
        if (step.whose === 'stronger' && plan.stronger) by = plan.stronger.adapter;
      }
      if (by !== executor) await this.prepared(by);
      await Promise.all(
        workers.map(async (worker) => {
          // Let every contender see the same queued state before any of them claims.
          if (workers.length > 1) await new Promise((resolve) => setImmediate(resolve));
          let outcome: ClaimOutcome;
          try {
            outcome = transaction(this.db, () => {
              const claimed = claimStep(this.db, { orderId: row.orderId, expectedVersion: row.stateVersion, worker, executor: by, contextVersions: versions }, this.now());
              // The claim inserts the attempt; what it runs under goes with it.
              if (claimed.kind !== 'claimed') return claimed;
              recordAttemptCircumstances(this.db, claimed.attempt.attemptId, this.attemptCircumstances(by, row.projectId));
              recordAttemptStep(this.db, claimed.attempt.attemptId, step.whose, step.effort);
              return { ...claimed, attempt: { ...claimed.attempt, meantFor: step.whose, effort: step.effort } };
            });
          } catch (error) {
            // Another worker claimed the step first: this one runs nothing.
            if (error instanceof VigivelaError && (error.code === 'stale_state' || error.code === 'claim_conflict')) {
              this.log(`order ${row.orderId}: worker ${worker} lost the claim (${error.code})`);
              this.failed({ kind: 'error.claim_lost', place: `claim: order ${row.orderId}`, error, projectId: row.projectId, orderId: row.orderId, payload: { worker, stateVersion: row.stateVersion } });
              return;
            }
            throw error;
          }
          if (outcome.kind === 'blocked') {
            this.log(`order ${row.orderId}: not started: ${outcome.row.waiting?.detail ?? 'blocked'}`);
            this.failed({
              kind: 'error.step_not_started',
              place: `claim: order ${row.orderId}`,
              error: outcome.row.waiting?.detail ?? 'blocked',
              code: outcome.row.waiting?.cause ?? 'blocked',
              projectId: row.projectId,
              orderId: row.orderId,
              payload: { worker, step: 'execute', state: outcome.row.state, stateVersion: outcome.row.stateVersion },
            });
            return;
          }
          await this.finishExecute(await this.runExecute(outcome, by, project.root, filesOf(this.db, row), documents));
        }),
      );
    });
  }

  // `root` is the project as the executor is told of it, `files` where the order's files are.
  private async runExecute(claimed: Extract<ClaimOutcome, { kind: 'claimed' }>, by: ExecutorAdapter, root: string, files: string, documents: ContextDocument[]): Promise<AttemptRow> {
    // The call is the order's from here on, so that what stops the order stops the copy of its project too.
    const { orderId } = claimed.row;
    const controller = this.callFor(orderId);
    try {
      return await this.callWorker(claimed, by, root, files, documents, controller);
    } finally {
      this.calls.end(orderId, controller);
    }
  }

  private async callWorker(claimed: Extract<ClaimOutcome, { kind: 'claimed' }>, by: ExecutorAdapter, root: string, files: string, documents: ContextDocument[], controller: AbortController): Promise<AttemptRow> {
    const { row, claim, attempt, grant, limits } = claimed;
    this.faultAt('work_error', row.orderId);
    const revision = getRevision(this.db, row.orderId, row.revision);
    // The worker's copy of the review: no output that could hold what a check hides.
    const lastReview = this.lastReview(row);
    const priorReview: Review | null = lastReview && revision ? workerReview(lastReview, revision.workOrder.criteria, this.hides(row.projectId)) : lastReview;
    // Why the person sent the work back: a returned candidate or a returned change proposal. Or that a change was made.
    const returned = listEvents(this.db, row.orderId)
      .filter((e) => e.revision === row.revision && (RETURN_KINDS.includes(e.kind) || e.kind === 'change_admitted' || givenAttempts(e) > 0))
      .at(-1);
    const returnReason = returned?.kind === 'change_admitted' ? changeMade((returned.payload as { kept?: string[] }).kept ?? []) : returned?.reason ? this.asToldNow(row, returned.kind, returned.reason) : null;
    this.log(`order ${row.orderId}: claim ${claim.claimId} (fence ${claim.fence}) starts execute attempt ${attempt.number}`);
    try {
      await this.bringOver(row, claim, attempt);
    } catch (error) {
      return this.finishUncalled(row.orderId, attempt.attemptId, `What order ${row.continues} made could not be put in place: ${(error as Error).message}`);
    }
    // An executor that edits files itself works in a copy of the project made
    // for this claim. It never writes into the project: after the call the
    // service brings in what the agreement allows (importCandidate).
    let workDir: string | null = null;
    if (by.writes === 'work_copy') {
      const copy = workCopyAt(this.workBase, attempt.attemptId);
      try {
        await this.copyOf(files, copy, [...this.kept(row.projectId).dirs, ...this.holdoutAt(row.projectId, [files], files)], by.agentTools === true, controller.signal);
      } catch (error) {
        // Without its work copy the executor is not called: it would have nowhere to write.
        void this.dropWorkCopy(copy);
        if (this.halted(row.orderId)) throw new Error('The service is stopping.');
        const ended = this.endedBefore(row.orderId, claim.claimId, controller.signal);
        return this.finishUncalled(row.orderId, attempt.attemptId, ended ?? `The work copy of the project could not be made: ${(error as Error).message}`);
      }
      workDir = copy.tree;
      this.log(`order ${row.orderId}: attempt ${attempt.number} works in a copy of the project`);
    }
    const directory = workDir ?? files;
    const workKept = { dirs: this.dirsAt(directory, directory !== root), holdout: this.holdoutAt(row.projectId, [files, directory], files) };
    const checks = this.workerChecks(row, attempt, revision?.workOrder.criteria ?? [], root, files, workDir);
    const request: ExecutorRequest = {
      ...this.baseRequest(row, root, documents),
      ...(checks ? { runnable: checks.runnable } : {}),
      workDir,
      purpose: 'execute',
      attempt: attempt.number,
      workOrder: revision ? { ...revision.workOrder, authorization: grant } : null,
      claim: { claimId: claim.claimId, fence: claim.fence, step: claim.step },
      permittedTools: workDir === null ? ['publish'] : [],
      remainingLimits: { tokens: limits.tokensLeft, attempts: limits.attemptsLeft },
      priorReview,
      returnReason,
      ...(await this.setAsideBy(row, returned)),
      ...this.goingOn(row),
      priorResolution: this.priorResolution(row.orderId),
      objections: [],
      overriddenStopConditions: this.overriddenStops(row.orderId, attempt.attemptId),
    };
    const tools: ExecutorTools = {
      ...(attempt.effort === null ? {} : { effort: attempt.effort, twiceTheTime: takesLonger(attempt.effort) }),
      publish: async (path, content) => {
        if (workDir !== null) {
          throw new VigivelaError('not_authorized', 'This executor works in a copy of the project: it edits files there, and the service brings its changes in after the call.');
        }
        return this.mediatedPublish(row, claim, attempt, path, content);
      },
      reportUsage: (entry) => {
        this.recordUsage(row.orderId, attempt.attemptId, entry, this.now());
      },
      spawn: (argv, options) => this.spawnFor(row.orderId, attempt.attemptId, this.view(root, directory, workDir !== null, this.holdoutAt(row.projectId, [files], files)), argv, options),
      renew: (request) => this.renewLogin({ orderId: row.orderId, attemptId: attempt.attemptId, tryoutId: null }, () => this.calls.only(row.orderId)?.signal, request),
      read: async (path) => readProjectFile(directory, path, workKept.dirs, workKept.holdout),
      list: async (path) => listProjectDir(directory, path, workKept.dirs, workKept.holdout),
      ...(checks
        ? {
            runCheck: checks.run,
            checksNotGiven: (why: string): void => {
              transaction(this.db, () => recordChecksNotGiven(this.db, attempt.attemptId, why));
              this.log(`order ${row.orderId}: attempt ${attempt.number} works without the project's checks: ${why}`);
            },
          }
        : {}),
    };
    return this.invoke(by, row.orderId, attempt.attemptId, request, tools, checks?.end, controller);
  }

  // The last review of the order's work. A change of the agreement does not take it away: until the first one under the
  // new agreement, it is the last one before, for the criteria that are still the same.
  private lastReview(row: OrderRow): Review | null {
    const criteria = getRevision(this.db, row.orderId, row.revision)?.workOrder.criteria.map(asAgreed) ?? [];
    for (let revision = row.revision; revision > 0; revision -= 1) {
      const review = listReviews(this.db, row.orderId, revision).at(-1);
      if (!review) continue;
      if (revision === row.revision) return review;
      const same = (getRevision(this.db, row.orderId, revision)?.workOrder.criteria ?? []).filter((c) => criteria.some((now) => isDeepStrictEqual(now, asAgreed(c)))).map((c) => c.id);
      return { ...review, criteria: review.criteria.filter((c) => same.includes(c.criterionId)) };
    }
    return null;
  }

  // Why the work came back, as the worker may know it now: a check that hides a path may have been accepted since the
  // reason was written down with what a check printed.
  private asToldNow(row: OrderRow, kind: string, reason: string): string {
    const review = OF_A_REVIEW.includes(kind) && this.hides(row.projectId) ? listReviews(this.db, row.orderId).at(-1) : undefined;
    if (!review) return reason;
    const leftOut = listAttempts(this.db, row.orderId, review.revision, 'execute').find((a) => a.number === review.candidate)?.import?.leftOut ?? [];
    return withoutOutput(reason, review, getRevision(this.db, row.orderId, review.revision)?.workOrder.criteria ?? [], leftOut);
  }

  // For an order that was sent back over a clash: its own change to the files that clashed, which stand as the other left them.
  private async setAsideBy(row: OrderRow, returned: { kind: string; payload: unknown } | undefined): Promise<Pick<ExecutorRequest, 'setAside'>> {
    if (returned?.kind !== CLASHED) return {};
    const { base, commit, files } = returned.payload as ClashPayload;
    const patch = await this.trees.changeIn(row, base, commit, files);
    return patch === '' ? {} : { setAside: patch.length > MAX_SET_ASIDE_CHARS ? `${patch.slice(0, MAX_SET_ASIDE_CHARS)}\n[The rest is left out here.]` : patch };
  }

  // The levels the model that works the order has, of those the work is asked with.
  private async workLevels(row: Pick<OrderRow, 'orderId' | 'projectId'>, executor: ExecutorAdapter | null = this.executorFor(row.projectId)): Promise<readonly WorkEffort[]> {
    return (executor && (await executor.workEfforts?.(this.usualReported(row, executor)))) ?? WORK_EFFORTS;
  }

  // The models that the calls of an order reported where the usual one was asked.
  private usualReported(row: Pick<OrderRow, 'orderId'>, executor: ExecutorAdapter): string[] {
    return modelsOfWork(listAttemptsAsMade(this.db, row.orderId).filter((a) => a.meantFor !== 'lighter' && a.meantFor !== 'stronger'), executor.planner?.() != null);
  }

  // What the step of an order's next attempt is worked out from, beside its attempts: the levels of the usual model, the
  // stronger one that may work it with its levels, and whether its work is large. No stronger one where the owner does not
  // allow it, there is none above the usual one, or it was not to be had in this order.
  private async workPlan(row: Pick<OrderRow, 'orderId' | 'projectId' | 'revision'>, executor: ExecutorAdapter | null = this.executorFor(row.projectId)): Promise<WorkPlan> {
    const large = getRevision(this.db, row.orderId, row.revision)?.workOrder.workKind?.kind === 'large';
    const adapter = executor?.stronger && !this.strongerEnded(row.orderId) ? await executor.stronger(this.usualReported(row, executor)) : null;
    const usual = await this.workLevels(row, executor);
    return { usual, stronger: adapter && { adapter, levels: (await adapter.workEfforts?.([])) ?? WORK_EFFORTS }, large };
  }

  private strongerEnded(orderId: string): boolean {
    return otherModelsEnded(listEvents(this.db, orderId)).some((e) => e.use === 'stronger');
  }

  // The lighter model that does the next attempt at an order, or null: the work is clear, the owner allows it, and its one
  // try is neither over nor was the work begun by the usual model.
  private async lighterFor(row: OrderRow, executor: ExecutorAdapter): Promise<ExecutorAdapter | null> {
    const agreement = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    if (!agreement || !executor.lighter || notClear(agreement, latestCheckSet(this.db, row.projectId)) !== null) return null;
    if (listOrderAttempts(this.db, row.orderId, 'execute').some((a) => a.meantFor !== 'lighter') || this.lighterEnded(row.orderId)) return null;
    return executor.lighter(this.usualReported(row, executor));
  }

  private lighterEnded(orderId: string): boolean {
    return otherModelsEnded(listEvents(this.db, orderId)).some((e) => e.use === 'lighter');
  }

  // What ends the one try of a lighter model, as the event that says so; null where the attempt was not such a try. The usual
  // model works from then on. It is written before what is left of the order's limits is looked at, since the try counts for
  // none of them. `refused`: the model was not to be had.
  private endOfTry(attempt: AttemptRow, why: string, refused = false): { kind: 'other_model_ended'; reason: string; payload: object } | null {
    if (attempt.meantFor !== 'lighter' || this.lighterEnded(attempt.orderId)) return null;
    const model = answeredBy(attempt.response?.usage ?? []) ?? attemptModel(this.db, attempt.attemptId);
    this.log(`order ${attempt.orderId}: the try of the lighter model ${model ?? ''} is over: ${why}`);
    return { kind: 'other_model_ended', reason: `${why} The usual model goes on with the order.`, payload: { use: 'lighter', model, attemptId: attempt.attemptId, reason: why, ...(refused ? { callId: attempt.attemptId } : {}) } };
  }

  // As a note, where the order is moved for a reason of its own. Call inside transaction().
  private noteEndOfTry(row: OrderRow, attempt: AttemptRow, why: string): void {
    const end = this.endOfTry(attempt, why);
    if (end) this.note(row, end.kind, end.reason, end.payload);
  }

  // A person sends the result of an order back. Call inside transaction(), before what is left of its limits is looked at.
  sentBack(row: OrderRow): void {
    const last = listOrderAttempts(this.db, row.orderId, 'execute').at(-1);
    if (last) this.noteEndOfTry(row, last, 'Its result was sent back.');
  }

  // The reviews that the caps of the work loop count: not the one that ended a lighter model's try.
  private countedReviews(orderId: string): Review[] {
    const tried = new Set(otherModelsEnded(listEvents(this.db, orderId)).flatMap((e) => (e.use === 'lighter' ? [e.attemptId] : [])));
    const left = listOrderAttempts(this.db, orderId, 'execute').filter((a) => tried.has(a.attemptId));
    return listReviews(this.db, orderId).filter((r) => !left.some((a) => a.revision === r.revision && a.number === r.candidate));
  }

  // The attempts that the steps of an order are counted from: not those of a lighter model, nor one whose model was not to be
  // had.
  private steppedAttempts(orderId: string): AttemptRow[] {
    return listOrderAttempts(this.db, orderId, 'execute').filter((a) => a.meantFor !== 'lighter' && !lacksModel(a.response));
  }

  private stepFor(row: Pick<OrderRow, 'orderId'>, { usual, stronger, large }: WorkPlan): EffortStep {
    const attempts = this.steppedAttempts(row.orderId);
    const last = attempts.at(-1);
    return nextStep(stepped(attempts), last !== undefined && this.cameBack(row.orderId, last), usual, stronger?.levels ?? null, large);
  }

  // Whether the result of an attempt was sent back: its review failed, or a person returned it.
  private cameBack(orderId: string, attempt: AttemptRow): boolean {
    const review = listReviews(this.db, orderId, attempt.revision).filter((r) => r.candidate === attempt.number).at(-1);
    return review?.criteria.some((c) => c.result === 'fail') === true || listEvents(this.db, orderId).some((e) => (e.kind === 'correction' || (e.payload as { returned?: true } | null)?.returned === true) && e.actor.startsWith('person:') && e.createdAt >= attempt.startedAt);
  }

  // A running order without a call in flight: the service stopped during the
  // call. Apply a recorded response, reuse verified artifacts, or run again.
  private async recoverExecution(row: OrderRow): Promise<void> {
    const attempt = listAttempts(this.db, row.orderId, row.revision, 'execute').at(-1);
    const claim = activeClaim(this.db, row.orderId);
    if (!attempt || !claim || attempt.claimId !== claim.claimId || attempt.appliedAt) {
      this.requeue(row, 'The running step had no matching active claim.');
      return;
    }
    if (attempt.response) {
      await this.finishExecute(attempt);
      return;
    }
    // A call cut short leaves its work copy in an unknown state: it is not a candidate.
    void this.dropWorkCopy(workCopyAt(this.workBase, attempt.attemptId));
    if (this.reconcileIntents(row)) return;
    // What it took over from another order is nothing of its own to be reviewed.
    const took = tookOver(this.db, row.orderId);
    const over = new Set(took?.attemptId === attempt.attemptId ? took.files.map((f) => `${f.digest} ${f.path}`) : []);
    const artifacts = row.continues !== null && took === null ? [] : listArtifacts(this.db, row.orderId, attempt.attemptId).filter((a) => !over.has(`${a.digest} ${a.path}`));
    const now = this.now();
    if (artifacts.length > 0) {
      const response: ExecutorResponse = {
        kind: 'result',
        proposal: null,
        artifacts: latestPerPath(artifacts).map((a) => a.path),
        summary: 'Recovered after a restart: the attempt was cut short after publishing; its artifacts were verified on disk.',
        usage: [],
      };
      transaction(this.db, () => {
        finishAttempt(this.db, attempt.attemptId, 'recovered', response, now);
        this.recordCutShort(row, attempt);
      });
      this.log(`order ${row.orderId}: attempt ${attempt.number} was cut short; reusing ${artifacts.length} verified artifact(s)`);
      const recovered = getAttempt(this.db, attempt.attemptId);
      if (recovered) this.applyExecute(recovered);
      return;
    }
    transaction(this.db, () => {
      finishAttempt(this.db, attempt.attemptId, 'interrupted', null, now);
      this.recordCutShort(row, attempt);
    });
    this.requeue(loadOrder(this.db, row.orderId), `Attempt ${attempt.number} was cut short before it published anything.`);
  }

  // A call that a restart found cut short was made, and what it used was
  // never reported. It goes on record as one call of unknown size, so that the
  // order's total says "unknown" and not a sum that leaves the call out. What
  // the call reported before it was cut short stays as it is.
  private recordCutShort(row: Pick<OrderRow, 'orderId' | 'projectId'>, attempt: AttemptRow): void {
    const executor = this.executorFor(row.projectId);
    const rework = attempt.purpose === 'execute' && listReviews(this.db, row.orderId, attempt.revision).length > 0;
    this.recordUsage(
      row.orderId,
      attempt.attemptId,
      {
        callId: `${attempt.executor}:${attempt.purpose}:r${attempt.revision}:${attempt.number}:cut-short`,
        phase: attempt.purpose === 'intake' ? 'intake' : rework ? 'retry' : 'execution',
        // Who paid is the executor's to say, when it is still the one chosen.
        source: (executor?.name === attempt.executor ? executor.usageSource : undefined) ?? attempt.executor,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        models: null,
        turns: null,
        durationMs: null,
        end: 'cut_short',
      },
      this.now(),
    );
  }

  private requeue(row: OrderRow, reason: string): void {
    const now = this.now();
    transaction(this.db, () => {
      endActiveClaim(this.db, row.orderId, 'released', now);
      transition(
        this.db,
        { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'], to: 'queued', kind: 'requeued', actor: SERVICE_ACTOR, reason, step: 'execute' },
        now,
      );
    });
    this.log(`order ${row.orderId}: requeued: ${reason}`);
  }

  // Settle writes whose outcome was not recorded. Returns true when the order
  // was blocked because an outcome cannot be established.
  private reconcileIntents(row: OrderRow): boolean {
    const open = listIntents(this.db, row.orderId, ['intended', 'ambiguous']).filter((i) => i.revision === row.revision);
    if (open.length === 0) return false;
    const root = filesOf(this.db, row);
    const now = this.now();
    const conflicts: string[] = [];
    transaction(this.db, () => {
      const artifacts = listArtifacts(this.db, row.orderId);
      for (const intent of open) {
        let found: string | null = null;
        try {
          const file = resolveForRead(root, intent.path);
          if (existsSync(file)) found = digestOf(readFileSync(file));
        } catch (error) {
          if (!(error instanceof WorkspacePathError)) throw error;
          found = 'outside the project';
        }
        const previous = artifacts.filter((a) => a.path === intent.path && a.operationKey !== intent.operationKey).at(-1);
        if (found === intent.expectedDigest) {
          resolveIntent(this.db, intent.operationKey, 'completed', 'Verified on disk after a restart: the file has the intended digest.', now);
          if (!artifacts.some((a) => a.operationKey === intent.operationKey)) {
            insertArtifact(this.db, {
              artifactId: newId('art'),
              orderId: intent.orderId,
              revision: intent.revision,
              attemptId: intent.attemptId,
              operationKey: intent.operationKey,
              path: intent.path,
              digest: intent.expectedDigest,
              size: intent.size,
              createdAt: now,
            });
          }
        } else if (found === null) {
          resolveIntent(this.db, intent.operationKey, 'absent', 'The file does not exist: the write did not happen.', now);
        } else if (previous && found === previous.digest) {
          resolveIntent(this.db, intent.operationKey, 'absent', 'The file still has the previously published version: the write did not happen.', now);
        } else {
          const detail = `${intent.path}: expected ${intent.expectedDigest}, found ${found}`;
          resolveIntent(this.db, intent.operationKey, 'ambiguous', detail, now);
          conflicts.push(detail);
        }
      }
      if (conflicts.length > 0) {
        blockOrder(
          this.db,
          loadOrder(this.db, row.orderId),
          {
            kind: 'ambiguous_effect',
            reason: `The outcome of an interrupted write cannot be established (${conflicts.join('; ')}). Inspect the file, then retry, fail or cancel.`,
            step: 'execute',
            commands: ['retry', 'fail', 'cancel'],
            payload: { conflicts },
            block: {
              kind: 'ambiguous_effect',
              attempt: null,
              step: 'execute',
              facts: facts(`The outcome of an interrupted write cannot be established (${conflicts.join('; ')}).`),
              rung: 4,
              what: 'An effect whose outcome cannot be established is a person\'s to decide.',
            },
          },
          now,
        );
      }
    });
    for (const intent of open) this.log(`order ${row.orderId}: reconciled write of ${intent.path} (${intent.operationKey})`);
    return conflicts.length > 0;
  }

  // A write an executor asks the service to make during its call. A write
  // refused for where it would land is answered with what was refused and why,
  // so that the executor can reach the goal another way inside the agreement,
  // and it is counted. Where rules are in force the count has caps: at so many
  // refusals in a row, or in one call, the service ends the call.
  private mediatedPublish(order: OrderRow, claim: ClaimRow, attempt: AttemptRow, path: string, content: string | Uint8Array): ArtifactRef {
    const state = this.refused.get(attempt.attemptId) ?? { writes: [], inARow: 0, ended: null };
    if (state.ended) throw new VigivelaError('not_authorized', 'The service ended this call: it takes no further write.');
    try {
      const ref = this.publish(order, claim, attempt, path, content);
      state.inARow = 0;
      return ref;
    } catch (error) {
      if (!(error instanceof WriteRefused)) throw error;
      state.writes.push(error.refusal);
      state.inARow += 1;
      this.refused.set(attempt.attemptId, state);
      const limits = this.rules(order.projectId)?.limits;
      if (limits) {
        state.ended = state.inARow >= limits.refusalsInARow ? 'refusals_in_a_row' : state.writes.length >= limits.refusalsPerAttempt ? 'refusals_per_attempt' : null;
        if (state.ended) {
          this.log(`order ${order.orderId}: ending the call of attempt ${attempt.number}: ${endedBecause(state)}`);
          this.calls.stop(order.orderId);
          throw new VigivelaError('not_authorized', `${error.message} The service ended this call: ${endedBecause(state)}`);
        }
      }
      throw error;
    }
  }

  // The stop conditions a person decided to go on past, for this attempt only.
  // A person's retry on a met stop condition is their override for one round:
  // it holds for the first execution attempt after it, and for no later one. A
  // try that a used-up quota refused was no round (see usesNoAttempt).
  private overriddenStops(orderId: string, attemptId: string): string[] {
    const attempts = listOrderAttempts(this.db, orderId, 'execute').filter((a) => !usesNoAttempt(a) || a.attemptId === attemptId);
    return listBlocks(this.db, orderId)
      .filter((b) => b.kind === 'stop_condition' && b.ending === 'person' && b.command === 'retry' && b.endedAt !== null && b.facts.condition !== null)
      .filter((b) => attempts.find((a) => a.startedAt >= (b.endedAt ?? ''))?.attemptId === attemptId)
      .map((b) => b.facts.condition ?? '');
  }

  // The mediated write. Record the intent, write the file atomically, then
  // record the artifact. The claim check and the write run without yielding,
  // so a cancellation or revocation either precedes the check or follows the write.
  //
  // `executable` is given for a file brought in from a work copy: the file
  // keeps the mode of the one it replaces (a new file is created readable by
  // all), and of the work copy's mode only the executable bit is carried over.
  private publish(order: OrderRow, claim: ClaimRow, attempt: AttemptRow, path: string, content: string | Uint8Array, executable?: boolean): ArtifactRef {
    const rel = normalizeRelativePath(path);
    if (rel === null) throw new WriteRefused({ path, reason: 'out_of_scope', detail: `"${path}" is not a path inside the workspace.` });
    const root = filesOf(this.db, order);
    const decision = this.writeDecision(order, rel);
    if (!decision.ok) {
      this.log(`order ${order.orderId}: refused a write of ${rel} by attempt ${attempt.number}: ${decision.detail}`);
      throw new WriteRefused({ path: rel, reason: decision.reason, detail: decision.detail });
    }
    const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : content;
    const digest = digestOf(bytes);
    const ref: ArtifactRef = { path: rel, digest, size: bytes.length };
    const operationKey = `publish:${attempt.attemptId}:${rel}:${digest}`;
    if (getIntent(this.db, operationKey)?.status === 'completed') return ref; // a retry of a write that already happened
    try {
      transaction(this.db, () => {
        checkWriteClaim(this.db, claim.claimId);
        upsertIntent(this.db, {
          operationKey,
          orderId: order.orderId,
          revision: order.revision,
          attemptId: attempt.attemptId,
          claimId: claim.claimId,
          path: rel,
          expectedDigest: digest,
          size: bytes.length,
          createdAt: this.now(),
        });
      });
    } catch (error) {
      this.log(`order ${order.orderId}: refused a write of ${rel} by claim ${claim.claimId} (fence ${claim.fence}): ${(error as Error).message}`);
      throw error;
    }
    this.keepBefore(order.orderId, root, rel);
    try {
      const target = resolveForWrite(root, rel);
      const temp = join(dirname(target), `.${basename(target)}.${newId('tmp')}`);
      writeFileSync(temp, bytes);
      try {
        if (executable !== undefined) {
          const replaced = existsSync(target) ? lstatSync(target) : null;
          chmodSync(temp, replaced?.isFile() ? replaced.mode & 0o777 : 0o644);
          carryExecutable(temp, executable);
        }
        renameSync(temp, target);
      } catch (error) {
        try {
          unlinkSync(temp);
        } catch {
          // Nothing to clean up.
        }
        throw error;
      }
    } catch (error) {
      // The file system refused the write: the file is as it was, and the
      // intent says so, so that no later start takes it for an open question.
      transaction(this.db, () => resolveIntent(this.db, operationKey, 'absent', `The write failed: ${(error as Error).message}`, this.now()));
      throw error;
    }
    if (this.faults.has('crash_after_publish_write')) {
      this.log(`test fault: stopping hard after writing ${rel}, before recording it`);
      process.kill(process.pid, 'SIGKILL');
    }
    const now = this.now();
    transaction(this.db, () => {
      resolveIntent(this.db, operationKey, 'completed', 'Written by the service.', now);
      insertArtifact(this.db, {
        artifactId: newId('art'),
        orderId: order.orderId,
        revision: order.revision,
        attemptId: attempt.attemptId,
        operationKey,
        path: rel,
        digest,
        size: bytes.length,
        createdAt: now,
      });
    });
    return ref;
  }

  // Keep a file as the order found it, before the order first changes it. The work does not fail for it: without the
  // copy, the evaluator is not told what the order changed there.
  private keepBefore(orderId: string, root: string, rel: string): void {
    try {
      const landing = landingPath(root, rel);
      const written = listArtifacts(this.db, orderId).some((a) => landingPath(root, a.path) === landing);
      keepBefore(this.beforeBase, orderId, root, landing, written);
    } catch (error) {
      this.log(`order ${orderId}: ${rel} could not be kept as it was before the work: ${(error as Error).message}`);
    }
  }

  // The files of the review, and what earlier attempts of the order wrote and no later one wrote again: it is delivered
  // with them, so the evaluator is told of it and a fault in it counts.
  private delivered(orderId: string, root: string, artifacts: readonly ArtifactRef[]): ArtifactRef[] {
    const paths = new Set(artifacts.map((a) => a.path));
    const earlier = latestPerPath(listArtifacts(this.db, orderId)).filter((a) => !paths.has(a.path));
    return [...artifacts, ...versionsOnDisk(root, earlier)];
  }

  // The files of the candidate with what the order changed in each, as far as that is known.
  private withChanges(orderId: string, root: string, artifacts: readonly ArtifactRef[]): JudgeArtifact[] {
    return artifacts.map((a) => {
      try {
        const before = readBefore(this.beforeBase, orderId, landingPath(root, a.path));
        if (before === null) return a;
        if (before === 'none') return { ...a, made: true };
        const now = readFileSync(resolveForRead(root, a.path));
        const changed = digestOf(now) === a.digest ? changedLines(before, now) : null;
        return changed === null ? a : { ...a, changed };
      } catch {
        return a;
      }
    });
  }

  // What the order changed by now of the scripts that the project's accepted checks run (changed-scripts.ts). The point of
  // the agreement that somebody has to judge for that is made, brought up to date, or taken back where the worker did.
  private withChangedScripts(row: OrderRow): ChangedScript[] {
    const root = filesOf(this.db, row);
    const checks = (latestCheckSet(this.db, row.projectId)?.checks ?? []).filter(runsByName).map((c) => c.name);
    const changed = checks.length === 0 ? [] : this.writtenBy(row.orderId, root).filter(holdsScripts).flatMap((path) => this.scriptsChangedIn(row.orderId, root, path));
    const point = changed.length === 0 ? null : scriptsPoint(changed, checks);
    const held = getRevision(this.db, row.orderId, row.revision)?.workOrder.criteria.find((c) => c.id === SCRIPTS_POINT) ?? null;
    if (!isDeepStrictEqual(point, held)) {
      const now = this.now();
      transaction(this.db, () => {
        insertAgreementPoint(this.db, row.orderId, row.revision, SCRIPTS_POINT, point, now);
        this.note(loadOrder(this.db, row.orderId), 'scripts_changed', point === null ? "The scripts that the project's checks run are as they were when the order began." : "The order changed what the project's checks run, so whether they still prove the same is judged too.", { changed });
      });
    }
    return changed;
  }

  // Every path the order wrote or took out by now.
  private writtenBy(orderId: string, root: string): string[] {
    return [...new Set([...latestPerPath(listArtifacts(this.db, orderId)).map((a) => a.path), ...this.takenOut(orderId, root)])];
  }

  private scriptsChangedIn(orderId: string, root: string, path: string): ChangedScript[] {
    const whole = [{ path, name: null, before: null, after: null }];
    try {
      const before = readBefore(this.beforeBase, orderId, landingPath(root, path));
      // Nothing is known of what it was: that it was written is all there is to tell.
      if (before === null) return whole;
      return changedIn(path, before === 'none' ? null : Buffer.from(before).toString('utf8'), existsSync(join(root, path)) ? readFileSync(resolveForRead(root, path), 'utf8') : null);
    } catch {
      return whole;
    }
  }

  // What the order changed of what a check outside the wall runs: its scripts, the settings of its tool, a file it names.
  private changedOf(row: OrderRow, root: string, criterionId: string, check: CommandCheck): ReturnType<typeof changeOf> {
    const text = (path: string): string => {
      try {
        return readFileSync(resolveForRead(root, path), 'utf8');
      } catch {
        return '';
      }
    };
    const landingOr = (at: string, path: string): string => {
      try {
        return landingPath(at, path);
      } catch {
        return path;
      }
    };
    const changed = this.writtenBy(row.orderId, root).flatMap((path) => {
      if (restsOnFile(check, path) || restsOnFile(check, landingOr(root, path))) return [{ words: `${path} was changed`, now: text(path) }];
      if (!holdsScripts(path) || !runsByName(check)) return [];
      return this.scriptsChangedIn(row.orderId, root, path).map((c) => ({ words: changeWords(c), now: scriptsNow(path, text(path)) }));
    });
    return changeOf(changed, listReviews(this.db, row.orderId), criterionId);
  }

  // The files the order took out, as far as they are still gone. One that it made itself was never there.
  private takenOut(orderId: string, root: string): string[] {
    const paths = new Set(listOrderAttempts(this.db, orderId, 'execute').flatMap((a) => a.import?.removed ?? []));
    return [...paths].filter((path) => {
      try {
        return !existsSync(join(root, path)) && readBefore(this.beforeBase, orderId, landingPath(root, path)) !== 'none';
      } catch {
        return true;
      }
    });
  }

  // What was kept for an order that is closed goes.
  private dropStaleBefores(): void {
    for (const orderId of keptOrders(this.beforeBase)) {
      const order = getOrderById(this.db, orderId);
      if (order && order.state !== 'closed') continue;
      try {
        dropBefore(this.beforeBase, orderId);
      } catch (error) {
        this.log(`order ${orderId}: what was kept of its files could not be removed: ${(error as Error).message}`);
      }
    }
  }

  // Whether an executor's write to `rel` is allowed under the approved
  // revision, and why not. The rules are the same for a mediated write and for
  // a change brought in from a work copy: the path stays inside the project;
  // nothing lands in a secrets directory, whatever the work order lists; a
  // file a check rests on is written only when the work order lists it, and a
  // path under a standing check only when the revision carries that check; and
  // the write lands inside what the work order delivers.
  private writeDecision(order: OrderRow, rel: string): { ok: true } | { ok: false; reason: 'out_of_scope' | 'protected'; detail: string } {
    const root = filesOf(this.db, order);
    let landing: string;
    try {
      landing = landingPath(root, rel);
    } catch (error) {
      if (error instanceof WorkspacePathError) return { ok: false, reason: 'out_of_scope', detail: error.message };
      throw error;
    }
    // By where the write really lands: a secrets directory of any registered project, by whatever name it is reached.
    const at = join(realPath(root), landing);
    if (this.secretsDirs().some((dir) => within(at, realPath(dir)))) return { ok: false, reason: 'protected', detail: secretsRefusal(rel) };
    const agreement = getRevision(this.db, order.orderId, order.revision)?.workOrder;
    const deliverables = agreement?.deliverables ?? [];
    const refusal = writeRefusal([rel, landing], latestCheckSet(this.db, order.projectId), { criteria: agreement?.criteria ?? [], deliverables }, root);
    if (refusal) return { ok: false, reason: 'protected', detail: refusal };
    const kept = agreement?.doNotTouch ?? [];
    if (withinDeliverables(landing, reachOf(root, kept)) || withinDeliverables(rel, kept)) {
      return { ok: false, reason: 'out_of_scope', detail: `${rel} is not to be touched: the owner said so when the order was placed (${kept.join(', ')}). Reach the goal without a change there.` };
    }
    if (!withinDeliverables(landing, this.reach(order, deliverables))) {
      const list = deliverables.map((d) => d.path).join(', ') || 'none';
      return {
        ok: false,
        reason: 'out_of_scope',
        detail: `${rel} is not among the deliverables of the approved work order (${list}). An executor writes only what the work order lists: propose a change that lists this path.`,
      };
    }
    return { ok: true };
  }

  // What the project holds at a path: null (nothing), the digest of a plain
  // file, "link:<target>" for a link, or "other".
  private onDisk(root: string, rel: string, brokered = false): string | null {
    let file: string;
    try {
      file = resolveForRead(root, rel);
    } catch (error) {
      if (error instanceof WorkspacePathError) return 'other';
      throw error;
    }
    try {
      if (brokered) {
        const canonical = join(realPath(dirname(file)), basename(file));
        if (!within(canonical, realPath(root))) return 'other';
        const stat = lstatSync(canonical);
        if (stat.isSymbolicLink()) return `link:${readCanonicalLink(canonical)}`;
        // Omitted source aliases must not become an equality oracle when the
        // import compares the executor's guessed replacement with the disk.
        if (!stat.isFile() || stat.nlink !== 1) return 'other';
        const fd = openCanonicalDescriptor(canonical, false);
        try {
          const opened = fstatSync(fd);
          if (!opened.isFile() || opened.nlink !== 1 || opened.dev !== stat.dev || opened.ino !== stat.ino) return 'other';
          const digest = digestOfOpen(fd);
          const after = fstatSync(fd);
          return after.nlink === 1 && after.size === opened.size && after.mtimeMs === opened.mtimeMs ? digest : 'other';
        } finally { closeSync(fd); }
      }
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) return `link:${readlinkSync(file)}`;
      return stat.isFile() ? digestOf(readFileSync(file)) : 'other';
    } catch (error) {
      // Nothing there, or something the service cannot read: that is not a version it knows.
      return (error as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'other';
    }
  }

  // Remove a work copy, and say so in the log when it cannot be removed. Its
  // place is free at once; what was in it goes beside other work (`beside`).
  private dropWorkCopy(copy: WorkCopy): Promise<boolean> {
    return this.beside(
      removeWorkCopy(copy).then((gone) => {
        if (!gone) this.log(`the work copy at ${copy.dir} could not be removed`);
        return gone;
      }),
    );
  }

  // Work that goes on beside the orders and that the service's stop waits for.
  private beside<T>(work: Promise<T>): Promise<T> {
    const forget = (): void => void this.goingOnBeside.delete(work);
    this.goingOnBeside.add(work);
    work.then(forget, forget);
    return work;
  }

  // What stopped the call of an order before its agent was started, or null. The copy of the project takes a while.
  private endedBefore(orderId: string, claimId: string, call: AbortSignal): string | null {
    if (!call.aborted && activeClaim(this.db, orderId)?.claimId === claimId) return null;
    return 'The order was stopped before the call began.';
  }

  // A finished execution call: bring in its candidate, then apply its result.
  //
  // Comparing the copy pauses for other work, so the order is read again after
  // it. From there to the applied result nothing pauses, and no copy of the
  // directory is half made meanwhile: they take turns.
  private async finishExecute(attempt: AttemptRow): Promise<void> {
    this.faultAt('work_apply_error', attempt.orderId);
    const copy = workCopyAt(this.workBase, attempt.attemptId);
    const manifest = existsSync(copy.dir) && this.bringsIn(attempt) ? readManifest(copy) : null;
    if (manifest === null) {
      void this.dropWorkCopy(copy);
      this.applyExecute(attempt);
      return;
    }
    const diff = await this.compared(attempt.orderId, copy, manifest);
    await this.copying.within(realPath(filesOf(this.db, loadOrder(this.db, attempt.orderId))), () => {
      if (this.importCandidate(attempt, copy, manifest, diff)) this.applyExecute(attempt);
    });
  }

  // What the call changed in its copy. What stops the order ends the comparison, and then nothing is brought in.
  private async compared(orderId: string, copy: WorkCopy, manifest: Manifest): Promise<WorkCopyDiff | null> {
    const controller = this.callFor(orderId);
    try {
      return await diffWorkCopy(copy, manifest, pauses(controller.signal));
    } catch (error) {
      // The copy stays, and the next start compares it again.
      if (this.halted(orderId)) throw new Error('The service is stopping.');
      if (controller.signal.aborted) return null;
      throw error;
    } finally {
      this.calls.end(orderId, controller);
    }
  }

  // Whether the changes of a finished call may be brought in. Nothing is from a call that returned no candidate, whose
  // claim ended, or that proposes another agreement: such a candidate is not reviewed.
  private bringsIn(attempt: AttemptRow): boolean {
    const row = loadOrder(this.db, attempt.orderId);
    const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
    const response = attempt.response;
    if (row.state !== 'running' || row.revision !== attempt.revision || claim?.status !== 'active') return false;
    return response?.kind === 'result' && !(response.proposal && this.readProposal(row, attempt.contextVersions, response.proposal).changed.length > 0);
  }

  // A copy of a directory of the project, made in turn with everything else that copies from it or brings changes into it.
  private copyOf(from: string, copy: WorkCopy, hidden: readonly string[], brokered: boolean, signal: AbortSignal): Promise<Manifest> {
    return this.copying.within(realPath(from), () => {
      const slowed = testTimes(process.env).copy_pause_ms;
      return createWorkCopy(from, copy, hidden, brokered, slowed === undefined ? pauses(signal) : pauses(signal, 0, slowed));
    });
  }

  // The import broke off on something the service did not foresee. What it
  // brought in is on record, the rest is not in the project, and whether that
  // is a usable candidate is not the service's to guess: a person decides.
  // Call inside the transaction that records the import, so that a service
  // stopped right after it cannot take the partial candidate for a whole one.
  private blockAfterFailedImport(attempt: AttemptRow, failure: string, now: string): void {
    const row = loadOrder(this.db, attempt.orderId);
    const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
    if (row.state === 'running' && row.revision === attempt.revision && claim?.status === 'active') {
      blockOrder(
        this.db,
        row,
        {
          kind: 'ambiguous_effect',
          reason: `The changes of attempt ${attempt.number} could not all be brought into the project (${failure}). Inspect the project, then retry, fail or cancel.`,
          step: 'execute',
          commands: ['retry', 'fail', 'cancel'],
          payload: { attemptId: attempt.attemptId },
          block: {
            kind: 'ambiguous_effect',
            attempt: attempt.number,
            step: 'execute',
            facts: facts(`The changes of attempt ${attempt.number} could not all be brought into the project (${failure}).`),
            rung: 4,
            what: 'An effect whose outcome cannot be established is a person\'s to decide.',
          },
        },
        now,
      );
    }
    markAttemptApplied(this.db, attempt.attemptId, now);
  }

  // After the execution call of an executor that works in a copy: bring its
  // changes into the project as far as the agreement allows, and record what
  // was brought in and what was left out. It runs before the result is
  // applied, so the review reads the project as the import left it. Running
  // it again after a restart repeats nothing: a change that is already in
  // place is found in place. Returns whether the result may now be applied:
  // false when the import broke off part of the way, and the order was
  // stopped for a person in the same write that recorded what was brought in.
  // It does not throw for anything a work copy can hold.
  private importCandidate(attempt: AttemptRow, copy: WorkCopy, manifest: Manifest, diff: WorkCopyDiff | null): boolean {
    const row = loadOrder(this.db, attempt.orderId);
    const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
    if (diff === null || !claim || !this.bringsIn(attempt)) {
      void this.dropWorkCopy(copy);
      return true;
    }
    // An order that goes on from another one began with files removed.
    const record: ImportRecord = { imported: [], removed: [...(attempt.import?.removed ?? [])], leftOut: [], at: this.now() };
    let failure: string | null = null;
    try {
      this.importWorkCopy(row, claim, attempt, diff, manifest, record);
    } catch (error) {
      if (error instanceof VigivelaError) {
        // The claim ended while files were brought in (a cancellation, a revoked
        // grant). Each file already written has its own record; the rest is dropped.
        void this.dropWorkCopy(copy);
        this.log(`order ${row.orderId}: stopped bringing in the changes of attempt ${attempt.number}: ${error.message}`);
        return true;
      }
      failure = (error as Error).message;
    }
    const broke = failure;
    transaction(this.db, () => {
      recordAttemptImport(this.db, attempt.attemptId, { ...record, removed: [...new Set(record.removed)] });
      if (broke !== null) this.blockAfterFailedImport(attempt, broke, this.now());
    });
    if (broke !== null && this.faults.has('crash_after_failed_import')) {
      this.log('test fault: stopping hard after an import broke off');
      process.kill(process.pid, 'SIGKILL');
    }
    void this.dropWorkCopy(copy);
    this.log(`order ${row.orderId}: attempt ${attempt.number}: brought in ${record.imported.length} file(s), removed ${record.removed.length}, left out ${record.leftOut.length}`);
    for (const change of record.leftOut) this.log(`order ${row.orderId}: attempt ${attempt.number}: left out ${change.path} (${change.reason}): ${change.detail}`);
    if (broke !== null) this.log(`order ${row.orderId}: attempt ${attempt.number}: the import broke off: ${broke}`);
    return broke === null;
  }

  // Fills `record` as it goes, so that what was done is known even when it breaks off.
  private importWorkCopy(row: OrderRow, claim: ClaimRow, attempt: AttemptRow, diff: WorkCopyDiff, manifest: Manifest, record: ImportRecord): void {
    const root = filesOf(this.db, row);
    const brokered = attempt.executor === 'codex-cli' || this.executorFor(row.projectId)?.agentTools === true;
    const { imported, removed, leftOut } = record;
    for (const entry of diff.irregular) {
      leftOut.push({ path: entry.path, change: 'write', reason: 'not_regular', detail: `${entry.path} was not read: ${entry.detail}.`, digest: null, size: entry.size });
    }
    for (const entry of diff.oversized) {
      leftOut.push({ path: entry.path, change: 'write', reason: 'too_large', detail: `${entry.path} was not read: ${entry.detail}.`, digest: null, size: entry.size });
    }
    const was = (path: string): string | null => {
      const before = manifest[path];
      return before === undefined ? null : before.kind === 'file' ? before.digest : `link:${before.target}`;
    };
    // Removals first: a file may have made way for a directory of its name.
    for (const path of diff.deleted) {
      const base = { path, change: 'delete' as const, digest: null, size: null };
      const decision = this.writeDecision(row, path);
      if (!decision.ok) {
        leftOut.push({ ...base, reason: decision.reason, detail: decision.detail });
        continue;
      }
      const found = this.onDisk(root, path, brokered);
      if (found === null) {
        removed.push(path); // already gone: an earlier run of this import removed it
        continue;
      }
      if (found !== was(path)) {
        leftOut.push({ ...base, reason: 'conflict', detail: `The project holds another version of ${path} than the work copy was made from; it was not removed.` });
        continue;
      }
      transaction(this.db, () => checkWriteClaim(this.db, claim.claimId));
      this.keepBefore(row.orderId, root, path);
      try {
        unlinkSync(resolveForRead(root, path));
      } catch (error) {
        leftOut.push({ ...base, reason: 'conflict', detail: `${path} could not be removed from the project: ${(error as Error).message}` });
        continue;
      }
      removed.push(path);
    }
    for (const file of diff.changed) {
      const base = { path: file.path, change: 'write' as const, digest: file.digest, size: file.bytes.length };
      const decision = this.writeDecision(row, file.path);
      if (!decision.ok) {
        leftOut.push({ ...base, reason: decision.reason, detail: decision.detail });
        continue;
      }
      // The change was made against the version the copy was taken from.
      const found = this.onDisk(root, file.path, brokered);
      if (found !== file.digest && found !== was(file.path)) {
        leftOut.push({ ...base, reason: 'conflict', detail: `The project holds another version of ${file.path} than the work copy was made from; the executor's version was not written over it.` });
        continue;
      }
      try {
        imported.push(this.publish(row, claim, attempt, file.path, file.bytes, file.executable));
      } catch (error) {
        if (error instanceof VigivelaError) throw error;
        leftOut.push({ ...base, reason: 'conflict', detail: `${file.path} could not be written into the project: ${(error as Error).message}` });
      }
      if (this.faults.has('import_error') && imported.length === 1) throw new Error(`test fault: the import failed after ${file.path}`);
    }
  }

  private applyExecute(attempt: AttemptRow): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, attempt.orderId);
      const claim = attempt.claimId ? getClaim(this.db, attempt.claimId) : undefined;
      const response = attempt.response;
      if (!response || row.state !== 'running' || row.revision !== attempt.revision || claim?.status !== 'active') {
        // The claim was ended (cancelled, revoked or replaced): the result of an
        // obsolete worker never advances the order.
        markAttemptApplied(this.db, attempt.attemptId, now);
        if (response) this.log(`order ${row.orderId}: ignored the result of obsolete attempt ${attempt.number} (order is ${row.state})`);
        return;
      }
      const executor = attempt.executor;
      this.executorAnswered(row, response, now);
      switch (response.kind) {
        case 'result': {
          // A proposal during execution that alters the agreement pauses for a
          // new decision; the candidate, if any, is not reviewed under the old terms.
          if (response.proposal) {
            const { proposed, changed, resolved } = this.readProposal(row, attempt.contextVersions, response.proposal);
            if (changed.length > 0) {
              endActiveClaim(this.db, row.orderId, 'released', now);
              this.proposeChange(row, { attemptId: attempt.attemptId, label: `attempt ${attempt.number}`, actor: attempt.executor }, proposed, changed, response.summary, now, resolved.problems, resolved.notes);
              break;
            }
            this.log(`order ${row.orderId}: attempt ${attempt.number} proposed the agreement unchanged; reviewing its candidate`);
            for (const note of resolved.notes) this.log(`order ${row.orderId}: attempt ${attempt.number}: ${note}`);
          }
          endActiveClaim(this.db, row.orderId, 'completed', now);
          const artifacts = latestPerPath(listArtifacts(this.db, row.orderId, attempt.attemptId));
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: row.stateVersion,
              from: ['running'],
              to: 'review',
              kind: 'submitted',
              actor: executor,
              payload: { attemptId: attempt.attemptId, attempt: attempt.number, artifacts, summary: response.summary },
              step: 'review',
            },
            now,
          );
          break;
        }
        case 'needsDecision':
          endActiveClaim(this.db, row.orderId, 'released', now);
          this.askQuestion(row, attempt, response, 'execute', now);
          break;
        case 'stopConditionMet':
          endActiveClaim(this.db, row.orderId, 'released', now);
          this.stopConditionMet(row, attempt, response, now);
          break;
        case 'unavailable':
          endActiveClaim(this.db, row.orderId, 'released', now);
          if (this.lighterNotToBeHad(row, attempt, response, response.detail, now) || this.strongerNotToBeHad(row, attempt, response, response.detail, now)) break;
          this.waitForExecutor(row, attempt, response.reason, response.detail, 'execute', now, response.hold === true, passingOf(response));
          break;
        case 'error':
          endActiveClaim(this.db, row.orderId, 'released', now);
          if (this.lighterNotToBeHad(row, attempt, response, response.message, now) || this.strongerNotToBeHad(row, attempt, response, response.message, now)) break;
          if (attempt.refusals?.ended) this.blockAfterRefusals(row, attempt, attempt.refusals, now);
          else this.failedCall(row, attempt, response.message, response.retryable, 'execute', now);
          break;
      }
      markAttemptApplied(this.db, attempt.attemptId, now);
    });
  }

  // The lighter model asked for clear work was not to be had. Nothing failed, and the usual model is what the owner agreed
  // to, so the order goes on with it at once, whoever has the `resume` gate. Call inside transaction().
  private lighterNotToBeHad(row: OrderRow, attempt: AttemptRow, response: ExecutorResponse, detail: string, now: string): boolean {
    const end = lacksModel(response) ? this.endOfTry(attempt, `The lighter model is not to be had: ${detail}`, true) : null;
    if (end) this.queueAgain(row, end, now);
    return end !== null;
  }

  // The stronger model was not to be had, which only its refusal says. Nothing failed, and the usual model is what the owner
  // agreed to: it goes on with the order at once, whoever has the `resume` gate, and the call uses no attempt. Call inside
  // transaction().
  private strongerNotToBeHad(row: OrderRow, attempt: AttemptRow, response: ExecutorResponse, detail: string, now: string): boolean {
    if (attempt.meantFor !== 'stronger' || !lacksModel(response)) return false;
    const model = attemptModel(this.db, attempt.attemptId) ?? answeredBy(response.usage);
    const why = `The stronger model is not to be had: ${detail}`;
    this.log(`order ${row.orderId}: the stronger model ${model ?? ''} is not to be had: the usual model goes on`);
    this.queueAgain(row, { kind: 'other_model_ended', reason: `${why} The usual model goes on with the order.`, payload: { use: 'stronger', model, reason: why, callId: attempt.attemptId } }, now);
    return true;
  }

  private queueAgain(row: OrderRow, why: { kind: string; reason: string; payload: object }, now: string): void {
    transition(this.db, { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'], to: 'queued', actor: SERVICE_ACTOR, step: 'execute', ...why }, now);
  }

  // The service ended a call at a cap on refused writes. The worker was told
  // at every refusal and went on, so trying in place is exhausted; the next
  // rung (a resolver) is asked only where the work loop stops at a review, and a person decides.
  private blockAfterRefusals(row: OrderRow, attempt: AttemptRow, refusals: AttemptRefusals, now: string): void {
    const kind = refusals.writes.some((w) => w.reason === 'protected') ? 'protected' : 'out_of_scope';
    const paths = refusals.writes.map((w): BlockPath => ({ path: w.path, change: 'write', reason: w.reason, digest: null }));
    const detail = `The service ended attempt ${attempt.number}: ${endedBecause(refusals)}`;
    this.noteEndOfTry(row, attempt, detail);
    const about = facts(detail, { paths, cause: refusals.ended });
    openBlock(
      this.db,
      row,
      { kind, attempt: attempt.number, step: 'execute', facts: about, rung: 1, what: 'Each refused write was answered with what was refused and why. The executor went on writing outside the agreement.' },
      now,
    );
    blockOrder(
      this.db,
      row,
      {
        kind,
        reason: `${detail} An executor writes only what the work order allows.`,
        step: 'execute',
        commands: ['retry', 'fail', 'cancel'],
        payload: { attemptId: attempt.attemptId, refused: refusals.writes.map((w) => w.path) },
        block: { kind, attempt: attempt.number, step: 'execute', facts: about, rung: 4, what: 'The service ended the call at the cap. A resolver is asked only when the work loop stops at a review: a person decides.' },
      },
      now,
    );
  }

  // The executor reports that a stop condition of the agreement is met. That
  // is a claim, and it can only stop the order for a person: it is taken for a
  // condition the agreement in force holds, and for no other text. In the one
  // round a person granted past that condition it does not stop the order again.
  private stopConditionMet(row: OrderRow, attempt: AttemptRow, response: Extract<ExecutorResponse, { kind: 'stopConditionMet' }>, now: string): void {
    const agreement = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const condition = agreement?.stopConditions.find((c) => c.trim() === response.condition.trim());
    if (condition === undefined) {
      this.failedCall(row, attempt, `It reported a stop condition the agreement does not hold: "${response.condition.slice(0, 200)}".`, false, 'execute', now);
      return;
    }
    if (this.overriddenStops(row.orderId, attempt.attemptId).includes(condition)) {
      this.failedCall(row, attempt, `It stopped on a condition a person decided to go on past for this round: "${condition}".`, false, 'execute', now);
      return;
    }
    const detail = `The executor reported that a stop condition of the agreement is met: ${condition}`;
    blockOrder(
      this.db,
      row,
      {
        kind: 'stop_condition',
        reason: `${detail}${response.evidence.length > 0 ? ` (${response.evidence.join('; ')})` : ''}`,
        step: 'execute',
        commands: ['retry', 'fail', 'cancel'],
        payload: { attemptId: attempt.attemptId, condition },
        block: { kind: 'stop_condition', attempt: attempt.number, step: 'execute', facts: facts(detail, { condition }), rung: 4, what: 'A stop condition is a person\'s to decide: they wrote it to be stopped.' },
      },
      now,
    );
  }

  // The agreement an execution result proposes, and the fields in which it
  // differs from the one in force (none: the proposal restates the agreement).
  private readProposal(row: OrderRow, contextVersions: ContextVersion[], proposal: WorkOrderProposal): { proposed: WorkOrder; changed: WorkOrderField[]; resolved: AgreementCriteria } {
    const current = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const resolved = this.criteriaOf(row, proposal, current ?? null);
    // A judgment criterion that did not change keeps its procedure and its mark.
    const proposed = this.workOrderFrom(row, proposal, current ? { ...resolved, criteria: carryOver(current.criteria, resolved.criteria) } : resolved, contextVersions, row.revision + 1, current ?? null);
    const changed = current ? changedFields(current, proposed) : [...WORK_ORDER_FIELDS];
    // A criterion that could not be resolved was left out of `proposed`,
    // so the criteria may look unchanged: it is a change all the same.
    if (resolved.problems.length > 0 && !changed.includes('criteria')) changed.push('criteria');
    return { proposed, changed, resolved };
  }

  // Save the proposed change as the next revision's draft and pause. The
  // revision in force stays until a person approves, returns or cancels.
  // `source` is who proposed it: the attempt (or the candidate it is made
  // beside), how to call it in the log, and the actor the event names.
  private proposeChange(
    row: OrderRow,
    source: ChangeSource,
    asked: WorkOrder,
    askedFields: WorkOrderField[],
    summary: string | null,
    now: string,
    problems: readonly string[] = [],
    notes: readonly string[] = [],
  ): void {
    const next = row.revision + 1;
    // Where nobody is asked, what the request adds is decided by itself; what else it would alter stays as agreed.
    const current = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const ruled = this.gateOf(row, 'change');
    const additions = current && ruled?.mode === 'auto' && ruled.rules.deliversByItself ? additionsOf(current, asked, askedFields) : null;
    const proposed = additions?.proposed ?? asked;
    const changed = current && additions ? changedFields(current, proposed) : askedFields;
    const kept = additions?.kept ?? [];
    const draft = this.withBaseline(row, proposed, now);
    saveDraft(this.db, row.orderId, next, draft, now);
    const reason = summary?.trim() || 'The executor proposed a change to the agreement.';
    const proposal: ChangeProposal = { source, next, draft, changed, reason, problems, notes, kept };
    const { gate, verdict } = this.ruleVerdict(row, proposal);
    // The arbiter is a second lock on a change the rules allow: asked, or the
    // reason it is not, before the rules alone admit it.
    if (gate && verdict?.verdict === 'allow' && gate.rules.change.arbiter) {
      const executor = this.executorFor(row.projectId);
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      if (executor) {
        if (executor.arbitrate && grant && remainingLimits(this.db, row.orderId, grant).tokensLeft !== 0) {
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: row.stateVersion,
              from: ['running'],
              to: 'running',
              kind: 'arbitration_requested',
              actor: SERVICE_ACTOR,
              reason,
              payload: {
                attemptId: source.attemptId,
                label: source.label,
                actor: source.actor,
                revision: next,
                changed,
                problems,
                notes,
                ...(kept.length > 0 ? { kept } : {}),
                verdict: { verdict: verdict.verdict, reason: verdict.reason, ruleId: verdict.ruleId },
                policyDigest: gate.rules.digest,
              },
              step: 'arbitrate',
            },
            now,
          );
          this.log(`order ${row.orderId}: ${source.label} proposed revision ${next} (${changed.join(', ')}), which the rules allow: the arbiter is asked`);
          return;
        }
        if (gate.mode === 'auto') {
          const sentence = !executor.arbitrate ? arbiterNotPlayed(executor.name) : ARBITER_NO_TOKENS;
          if (this.refusesChange(gate, verdict)) {
            this.settleByRules(row, proposal, gate, { verdict: 'escalate', reason: sentence, ruleId: verdict.ruleId }, now);
            return;
          }
          this.askPersonAboutChange(row, proposal, [sentence], gate, { verdict: 'escalate', reason: sentence, ruleId: verdict.ruleId }, now);
          return;
        }
      }
    }
    this.settleByRules(row, proposal, gate, verdict, now);
  }

  // What keeps a proposed change from being approved as it stands.
  private obstaclesOf(proposal: ChangeProposal): string[] {
    const missing = this.missingForDispatch(proposal.draft);
    const clash = notToBeTouched(proposal.draft.deliverables, proposal.draft.doNotTouch ?? []);
    return [...(missing.length > 0 ? [`it lacks ${missing.join(', ')}`] : []), ...proposal.problems, ...(clash === null ? [] : [clash])];
  }

  // What the rules of the `change` gate say of a proposed change, and the gate they say it at.
  private ruleVerdict(row: OrderRow, proposal: ChangeProposal): { gate: { rules: Rules; mode: 'shadow' | 'auto' } | null; verdict: GateVerdict | null; obstacles: string[] } {
    const { draft, changed } = proposal;
    const obstacles = this.obstaclesOf(proposal);
    // The `change` gate. The one change the system may make by itself is told
    // by structure (see changeVerdict); every other change is a person's.
    const gate = this.gateOf(row, 'change');
    const current = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    const events = listEvents(this.db, row.orderId);
    const verdict =
      gate && current
        ? changeVerdict(gate.rules, current, draft, changed, {
            ...this.draftFacts(row, draft),
            obstacles,
            requests: events.filter((e) => CHANGE_REQUESTS.includes(e.kind)).length,
            widenings: events.filter((e) => e.kind === 'change_admitted').length,
          })
        : null;
    return { gate, verdict, obstacles };
  }

  // The rules alone settle the change: admitted where they allow it in `auto`,
  // otherwise a person is asked, and what the rules concluded is recorded.
  private settleByRules(row: OrderRow, proposal: ChangeProposal, gate: { rules: Rules; mode: 'shadow' | 'auto' } | null, verdict: GateVerdict | null, now: string): void {
    if (gate && verdict && gate.mode === 'auto' && verdict.verdict === 'allow' && this.executorFor(row.projectId)) {
      const admitted = this.admitChange(row, proposal, gate.rules, verdict, '', now);
      this.conclude(row, proposal.next, 'change', 'auto', verdict, gate.rules, null, now);
      this.log(`order ${row.orderId}: ${proposal.source.label} proposed revision ${proposal.next} (${proposal.changed.join(', ')}), which the rules allow: ${admitted}`);
      return;
    }
    if (gate && verdict && this.refusesChange(gate, verdict)) {
      this.conclude(row, proposal.next, 'change', 'auto', { verdict: 'deny', reason: verdict.reason, ruleId: verdict.ruleId }, gate.rules, null, now);
      this.denyChange(row, proposal, `The change to the agreement was refused: ${verdict.reason} ${INSIDE_THE_AGREEMENT}`, SERVICE_ACTOR, null, now);
      return;
    }
    this.askPersonAboutChange(row, proposal, gate?.mode === 'auto' && verdict ? [`The rules did not allow it by themselves: ${verdict.reason}`] : [], gate, verdict, now);
  }

  // Where results are delivered with nobody asked, a change the rules do not allow is refused and the work goes on. What is
  // protected and what costs more than was agreed is asked there too.
  private refusesChange(gate: { rules: Rules; mode: 'shadow' | 'auto' }, verdict: GateVerdict): boolean {
    return gate.rules.deliversByItself && gate.mode === 'auto' && verdict.persons !== true;
  }

  // As a person's return of a change: the revision in force stays, and the worker is told why. Call inside transaction().
  private denyChange(row: OrderRow, proposal: ChangeProposal, sentence: string, decider: string, callId: string | null, now: string): void {
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    const limits = grant ? remainingLimits(this.db, row.orderId, grant) : null;
    if (!grant) {
      blockOrder(this.db, row, { kind: 'not_authorized', actor: decider, reason: `${sentence} The grant was revoked.`, step: 'execute', commands: ['fail', 'cancel'] }, now);
    } else if (limits?.exhausted) {
      blockOrder(this.db, row, { kind: 'limit_reached', actor: decider, reason: `${sentence} ${limits.exhausted}`, step: 'execute', commands: limitCommands(limits), block: limitsBlock(limits) }, now);
    } else {
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['running'],
          to: 'queued',
          kind: 'change_denied',
          actor: decider,
          reason: sentence,
          payload: { attemptId: proposal.source.attemptId, revision: proposal.next, changed: proposal.changed, callId },
          step: 'execute',
        },
        now,
      );
    }
    this.log(`order ${row.orderId}: ${proposal.source.label} proposed revision ${proposal.next} (${proposal.changed.join(', ')}), which was refused`);
  }

  // The proposed draft becomes the agreement in force on its own grant by rule,
  // and the revision it replaces is kept, superseded. `arbiter` is what the
  // arbiter said, to end the reason of the event with. Call inside transaction().
  private admitChange(row: OrderRow, proposal: ChangeProposal, rules: Rules, verdict: GateVerdict, arbiter: string, now: string, callId: string | null = null): string {
    const { source, next, draft, changed, reason, kept } = proposal;
    const grant = this.grantByRule(row, next, draft, verdict, rules, now);
    supersedeRevision(this.db, row.orderId, row.revision);
    transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: ['running'],
        to: 'queued',
        kind: 'change_admitted',
        actor: SERVICE_ACTOR,
        reason: `${reason} ${verdict.reason}${kept.length > 0 ? ` What else was asked for stays as agreed: ${kept.join(', ')}.` : ''}${arbiter}`,
        payload: {
          attemptId: source.attemptId,
          revision: next,
          supersedes: row.revision,
          changed,
          ...(kept.length > 0 ? { kept } : {}),
          authorizationId: grant.authorizationId,
          executor: grant.executor,
          limits: grant.limits,
          policyDigest: rules.digest,
          ruleId: verdict.ruleId,
          ...(callId ? { callId } : {}),
        },
        revision: next,
        step: 'execute',
      },
      now,
    );
    // The work goes on under the new revision, which has a workflow of its
    // own: this run ends at the change, and the runner goes round once more.
    this.kick(row.orderId);
    return verdict.reason + arbiter;
  }

  // A person is asked to approve or return the proposed change. `lead` is what
  // the waiting detail says first about the rules; `concluded` is what the gate
  // concluded (recorded beside the person's decision), null where it concluded nothing.
  private askPersonAboutChange(
    row: OrderRow,
    proposal: ChangeProposal,
    lead: readonly string[],
    gate: { rules: Rules; mode: 'shadow' | 'auto' } | null,
    concluded: Concluded | null,
    now: string,
    by: { call: RoleCallRow } | null = null,
  ): void {
    const { source, next, draft, changed, reason, notes } = proposal;
    const obstacles = this.obstaclesOf(proposal);
    const commands: DecisionCommand[] = obstacles.length > 0 ? ['return', 'cancel'] : ['approve', 'return', 'cancel'];
    const unapprovable = obstacles.length > 0 ? ` It cannot be approved as proposed: ${obstacles.join('; ')}.` : '';
    const proposedAt = transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: ['running'],
        to: 'waiting_for_person',
        kind: 'change_proposed',
        actor: source.actor,
        reason,
        payload: { attemptId: source.attemptId, revision: next, changed },
        pendingDecision: { kind: 'approve_change', revision: next, fromRevision: row.revision, changed, reason, commands },
        waiting: {
          cause: 'change_pending',
          detail: [
            `The executor proposes revision ${next}, changing ${changed.join(', ')}: ${reason}${unapprovable} Revision ${row.revision} stays in force until a decision.`,
            ...lead,
            ...notes,
            ...baselineWarnings(draft.baseline),
            ...checkWarnings(draft, latestCheckSet(this.db, row.projectId), readChecksFile(this.requireProject(row.projectId).root)),
            ...pipelineWarnings(this.pipelinesOf(row, draft)),
          ].join(' '),
        },
        step: 'execute',
      },
      now,
    );
    if (gate && concluded) {
      this.conclude(row, next, 'change', gate.mode, concluded, gate.rules, proposedAt.stateVersion, now, by ? { callId: by.call.callId, inputDigest: by.call.inputDigest } : null, by ? roleActor('arbitrate', by.call.executor, by.call.model) : 'rule');
    }
    this.log(`order ${row.orderId}: ${source.label} proposes revision ${next} (${changed.join(', ')})`);
  }

  // --- The owner's rules at a gate -------------------------------------------------

  // The rules in force for a gate of a project and the mode they put it in,
  // or null where the gate is a person's: no accepted policy, no wall, or a
  // policy that leaves it to a person.
  private gate(projectId: ProjectId, gate: Gate): { rules: Rules; mode: 'shadow' | 'auto' } | null {
    const rules = this.rules(projectId);
    const mode = gateMode(rules, gate, this.wallInForce());
    return rules && mode !== 'person' ? { rules, mode } : null;
  }

  // The rules for one order: a result is delivered with nobody asked only where the order has a branch of its own. An order
  // that writes into the project itself is not taken in by anybody afterwards: there the owner is asked.
  private rulesOf(row: Pick<OrderRow, 'orderId' | 'projectId'>): Rules | null {
    const rules = this.rules(row.projectId);
    return rules?.deliversByItself && !orderTreeOf(this.db, row.orderId) ? withoutPlace(rules) : rules;
  }

  deliversByItself(row: Pick<OrderRow, 'orderId' | 'projectId'>): boolean {
    return this.rulesOf(row)?.deliversByItself === true;
  }

  private gateOf(row: Pick<OrderRow, 'orderId' | 'projectId'>, gate: Gate): { rules: Rules; mode: 'shadow' | 'auto' } | null {
    const rules = this.rulesOf(row);
    const mode = gateMode(rules, gate, this.wallInForce());
    return rules && mode !== 'person' ? { rules, mode } : null;
  }

  // What the service computes about a draft before the rules are asked: the
  // matters of the floor that depend on the accepted checks.
  private draftFacts(row: OrderRow, draft: WorkOrder): DraftFacts {
    const accepted = latestCheckSet(this.db, row.projectId);
    const file = readChecksFile(this.requireProject(row.projectId).root);
    return {
      restsOn: restedOn(draft, accepted),
      problems: draftProblems(draft, accepted, this.reach(row, draft.deliverables), filesOf(this.db, row)),
      checksFileDiffers: accepted ? !(file.status === 'ok' && file.digest === accepted.digest) : file.status !== 'missing',
      pipelines: this.pipelinesOf(row, draft),
    };
  }

  private pipelinesOf(row: OrderRow, draft: WorkOrder): string[] {
    return orderRequestOf(this.db, row.orderId) ? pipelinesTouched(draft.deliverables) : [];
  }

  // What the project spent and committed in the 24 hours before `now`.
  private spendFacts(row: OrderRow, now: string): SpendFacts {
    const since = new Date(Date.parse(now) - 24 * 60 * 60 * 1000).toISOString();
    return {
      usedToday: projectTokensSince(this.db, row.projectId, since),
      committed: standingCommitment(this.db, row.projectId, row.orderId),
      spent: summarizeUsage(listUsage(this.db, row.orderId)).knownTokens,
      startedToday: ordersStartedSince(this.db, row.projectId, since),
    };
  }

  // Record what the rules concluded at a gate. `stateVersion` is the order's
  // state version while a person decides the gate, null when nobody is asked.
  // Call inside transaction().
  private conclude(
    row: OrderRow,
    revision: number,
    gate: Gate,
    mode: 'shadow' | 'auto',
    verdict: Concluded,
    rules: Rules,
    stateVersion: number | null,
    now: string,
    call: { callId: string; inputDigest: string } | null = null,
    decider = 'rule',
  ): void {
    insertSystemDecision(this.db, {
      decisionId: newId('sdc'),
      projectId: row.projectId,
      orderId: row.orderId,
      revision,
      gate,
      mode,
      decider,
      verdict: verdict.verdict,
      reason: verdict.reason,
      policyDigest: rules.digest,
      ruleId: verdict.ruleId,
      stateVersion,
      decidedAt: now,
      callId: call?.callId ?? null,
      inputDigest: call?.inputDigest ?? null,
    });
  }

  // Authorize a draft revision by a rule of the accepted policy and mark it
  // approved (immutable from then on). The baseline of the draft was taken in
  // the same step, so it is not taken again. Call inside transaction().
  private grantByRule(row: OrderRow, number: number, draft: WorkOrder, verdict: GateVerdict, rules: Rules, now: string): Authorization {
    const executor = this.executorFor(row.projectId);
    if (!executor || !draft.budget) throw new Error(`Revision ${number} of order ${row.orderId} cannot be authorized by rule: it has no executor or no budget.`);
    const grant: Authorization = {
      authorizationId: newId('auth'),
      revision: number,
      actor: SERVICE_ACTOR,
      policy: 'standing_policy',
      policyDigest: rules.digest,
      ruleId: verdict.ruleId,
      executor: executor.name,
      grantedCapabilities: draft.requiredCapabilities,
      limits: draft.budget,
      grantedAt: now,
      revokedAt: null,
      revokeReason: null,
    };
    insertAuthorization(this.db, row.orderId, grant);
    approveRevision(this.db, row.orderId, number, now);
    return grant;
  }

  // The owner accepted a policy. A retry the service had scheduled under the
  // earlier rules is looked at again at once; every other decision reads the
  // rules when it is taken. It raises no error: the acceptance is already recorded.
  rulesChanged(projectId: string): void {
    if (this.halted(projectId)) return;
    try {
      for (const block of listPendingResumes(this.db)) {
        if (block.resumeAt === null || loadOrder(this.db, block.orderId).projectId !== projectId) continue;
        const barred = this.resumeBarred(projectId);
        if (barred === null) continue;
        const timer = this.resumeTimers.get(block.blockId);
        if (timer) clearTimeout(timer);
        this.resumeTimers.delete(block.blockId);
        transaction(this.db, () => this.withdrawResume(block, barred, this.now()));
      }
    } catch (error) {
      this.log(`the retries the service owes could not be looked at again after a policy was accepted: ${(error as Error).message}`);
      this.failed({ kind: 'error.retry_not_withdrawn', place: `retries: project ${projectId}: after a policy`, error, projectId });
    }
  }

  // --- Review ---------------------------------------------------------------------

  private async reviewNode(values: GraphValues): Promise<Partial<GraphValues>> {
    const row = loadOrder(this.db, values.orderId);
    if (row.revision !== values.revision || row.state !== 'review') return {};
    this.faultAt('review_error', row.orderId);
    const attempt = listAttempts(this.db, row.orderId, row.revision, 'execute')
      .filter((a) => a.appliedAt && a.response?.kind === 'result')
      .at(-1);
    const changedScripts = attempt ? this.withChangedScripts(row) : [];
    const revision = getRevision(this.db, row.orderId, row.revision);
    if (!attempt || !revision) {
      const at = this.now();
      transaction(this.db, () =>
        blockOrder(this.db, row, { kind: 'review_failed', reason: 'There is no submitted candidate to review.', step: 'execute', commands: ['retry', 'fail', 'cancel'] }, at),
      );
      return {};
    }
    const root = filesOf(this.db, row);
    const submitted = latestPerPath(listArtifacts(this.db, row.orderId, attempt.attemptId));
    // Checks that run a command go first, one at a time. They can take minutes,
    // so the order may be cancelled meanwhile: then nothing is recorded.
    const commandCriteria = revision.workOrder.criteria.filter((c) => c.check.kind === 'command');
    if (commandCriteria.length > 0) await this.withNewPackages(row);
    const before = commandCriteria.length > 0 ? versionsOnDisk(root, submitted) : null;
    const verdicts = commandCriteria.length > 0 ? await this.runChecksOfReview(row, attempt, root, revision.workOrder.criteria) : new Map<string, CommandVerdict>();
    if (!verdicts) {
      // Stopped: a review cut short is not recorded. After a restart it runs
      // again from the start; a cancelled or revoked order has moved on.
      if (this.halted(row.orderId)) throw new Error('The service is stopping.');
      if (loadOrder(this.db, row.orderId).stateVersion === row.stateVersion) throw new Error(`The checks of order ${row.orderId} were stopped, but the order still waits for review.`);
      return {};
    }
    const now = this.now();
    // The review lists the versions it tested, read from disk with the checks,
    // which can differ from the publication record if the workspace changed.
    const artifacts = versionsOnDisk(root, submitted);
    // A command verdict is about the submitted versions. If one of them changed
    // while the commands ran, nobody knows which version a command saw.
    const moved = before ? movedBetween(before, artifacts) : [];
    if (moved.length > 0) {
      const reason = `${moved.join(', ')} changed while the checks ran.`;
      for (const criterion of commandCriteria) {
        const runs = verdicts.get(criterion.id)?.evidence.runs ?? [];
        if (criterion.check.kind === 'command') verdicts.set(criterion.id, commandVerdict(criterion.check, runs, reason, now));
      }
    }
    // The checks read the files themselves; nothing the executor said is used.
    const checks = reviewCriteria(root, revision.workOrder.criteria, now, verdicts, versionLabel(artifacts), hiddenPathsOf(latestCheckSet(this.db, row.projectId)));
    for (const ref of submitted) {
      const tested = artifacts.find((a) => a.path === ref.path);
      if (tested?.digest !== ref.digest) {
        this.log(`order ${row.orderId}: ${ref.path} changed after publication (published ${ref.digest}, on disk ${tested?.digest ?? 'missing'})`);
      }
    }
    // The criteria only a judgment can settle: the evaluator is asked here, before the review is recorded. Where the
    // owner decides, it is asked once the checks that need no judgment have passed.
    // One whose files are the ones that were judged already is not judged again for what came in beside them.
    const judged = this.judgedBefore(row, revision.workOrder, artifacts);
    const twice = judged ? null : this.deliversByItself(row) ? await this.judgeTwice(row, attempt, revision.workOrder, root, artifacts, checks) : null;
    const judging = judged || twice ? null : await this.judgeReview(row, attempt, revision.workOrder, root, artifacts, checks);
    // Whether a failure the last review had too stops the order follows from whether a higher step is left to take.
    const plan = this.rules(row.projectId)?.limits.noProgress === 'last_step' ? await this.workPlan(row) : null;
    // A look by a model weaker than the work accepts nothing by itself.
    const weaker = judging ? await this.weakerThanTheWork(row, judging.rules) : null;
    let again = false;
    transaction(this.db, () => {
      const current = loadOrder(this.db, row.orderId);
      if (current.stateVersion !== row.stateVersion) {
        // Overtaken by a decision: what the evaluator said is of no use.
        for (const call of twice?.calls ?? (judging ? [judging.call] : [])) markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      // The owner accepted a check meanwhile, which this review did not run: it is made again.
      if ((getRevision(this.db, row.orderId, row.revision)?.workOrder.criteria.length ?? 0) !== revision.workOrder.criteria.length) {
        for (const call of twice?.calls ?? (judging ? [judging.call] : [])) markRoleCallApplied(this.db, call.callId, now);
        again = true;
        return;
      }
      for (const call of twice?.calls ?? []) {
        markRoleCallApplied(this.db, call.callId, now);
        this.executorAnswered(current, call.response, now);
      }
      if (twice?.kind === 'overtaken') return;
      if (twice?.kind === 'waits') {
        this.roleAtLimit(current, twice.on, 'The evaluator', 'review', attempt.number, now);
        return;
      }
      if (judging) {
        this.executorAnswered(current, judging.call.response, now);
        // With accept at auto the judgment decides: one the limit of a subscription refused is made after it, and no review is recorded meanwhile.
        if (judging.mode === 'auto' && this.roleAtLimit(current, judging.call, 'The evaluator', 'review', attempt.number, now)) {
          markRoleCallApplied(this.db, judging.call.callId, now);
          return;
        }
      }
      const judgment = judging && weaker ? this.judgment(judging, revision.workOrder, checks.criteria, artifacts, weaker, now) : null;
      let concluded = false;
      const rulesNow = this.rules(row.projectId);
      const concludeTwice = (stateVersion: number): void => {
        if (!concluded && twice?.by && rulesNow) this.concludeJudgment({ mode: 'auto', call: twice.by, rules: rulesNow }, twice.conclusion, stateVersion, now);
        concluded = true;
      };
      const criteria = judged ? checks.criteria.map((c) => (c.result === 'pending' ? (judged.criteria.find((b) => b.criterionId === c.criterionId) ?? c) : c)) : (twice?.criteria ?? judgment?.criteria ?? checks.criteria);
      const looks = judged?.looks ?? twice?.looks;
      const sequence = listReviews(this.db, row.orderId, row.revision).length + 1;
      const passed = criteria.filter((c) => c.result === 'pass').length;
      const review: Review = {
        reviewId: newId('rev'),
        revision: row.revision,
        attempt: sequence,
        candidate: attempt.number,
        artifacts,
        criteria,
        passed,
        total: criteria.length,
        createdAt: now,
        ...(looks ? { looks } : {}),
        ...(changedScripts.length > 0 ? { changedScripts } : {}),
      };
      insertReview(this.db, row.orderId, attempt.attemptId, review);
      this.log(`order ${row.orderId}: review ${sequence}: ${passed}/${review.total} criteria pass`);
      const failed = criteria.filter((c) => c.result === 'fail');
      const pending = criteria.filter((c) => c.result === 'pending');
      // Where the owner is not asked, a point that stays open is handed over as one; a result nobody fit looked at is not.
      const asks = judged ? false : twice ? twice.asks : pending.length > 0 || judgment?.tooWeak === true;
      const unseen = twice?.asks ? ` ${twice.conclusion.reason}` : '';
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      const payload = { reviewId: review.reviewId, passed, total: review.total };
      const failedIds = failed.map((c) => c.criterionId);
      // A failed criterion after changes stayed out of the project is a block
      // of the work loop: the worker is told and tries inside the agreement.
      const scope = scopePaths(attempt);
      const scopeBlock = (what: string): void => {
        if (scope.length === 0) return;
        openBlock(
          this.db,
          current,
          {
            kind: scope.some((p) => p.reason === 'protected') ? 'protected' : 'out_of_scope',
            attempt: attempt.number,
            step: 'execute',
            facts: facts(`Review ${sequence} failed ${failedIds.join(', ')} after ${scope.length} change(s) of attempt ${attempt.number} stayed out of the project.`, { paths: scope, criteria: failedIds }),
            rung: 1,
            what,
          },
          now,
        );
      };
      // A review that fails nothing shows that the work got past such a block,
      // and past a stop of the work loop that a resolver or an extension of the
      // budget (rungs 2 and 3) carried it over.
      const recovered = (): number =>
        endBlocks(
          this.db,
          row.orderId,
          (b) => isWorkLoop(b) || (['no_progress', 'rounds', 'limits'].includes(b.kind) && b.rung < 4),
          { ending: 'recovered', by: REVIEWER, what: `Review ${sequence} (attempt ${attempt.number}) failed no criterion.` },
          now,
        );
      if (checks.unverifiable.length > 0) {
        const unseen = checks.unverifiable.every((u) => u.changed);
        const unverifiable = `Some criteria cannot be checked: ${checks.unverifiable.map((u) => `${u.criterionId} (${u.reason})`).join('; ')}`;
        blockOrder(
          this.db,
          current,
          {
            kind: unseen ? 'check_changed' : 'unverifiable_criteria',
            actor: REVIEWER,
            reason: unverifiable,
            step: 'review',
            commands: ['retry', 'fail', 'cancel'],
            payload,
            block: {
              kind: 'unverified',
              attempt: attempt.number,
              step: 'review',
              facts: facts(unverifiable, { criteria: checks.unverifiable.map((u) => u.criterionId), cause: unseen ? 'changed' : null }),
              rung: 4,
              what: 'Reviewing again by rule is not built: a person decides.',
            },
          },
          now,
        );
      } else if (!grant) {
        blockOrder(this.db, current, { kind: 'not_authorized', reason: `The grant for revision ${row.revision} was revoked.`, step: 'execute', commands: ['fail', 'cancel'], payload }, now);
      } else if (failed.length > 0) {
        // A change that was left out may be why a criterion fails: the executor is told.
        const leftOut = attempt.import?.leftOut ?? [];
        const reason = failedReview(review, revision.workOrder.criteria, leftOut, this.hides(row.projectId));
        this.noteEndOfTry(current, attempt, `Review ${sequence} failed ${failedIds.join(', ')}.`);
        const limits = remainingLimits(this.db, row.orderId, grant);
        // With rules in force the work loop has caps of its own: so many
        // reviews of one order, and two in a row that fail the same criteria.
        const rules = this.rules(row.projectId);
        // An attempt the owner gave the order comes with its review.
        const given = listEvents(this.db, row.orderId).reduce((sum, e) => sum + givenAttempts(e), 0);
        const higherStep = plan !== null && hasHigherStep(stepped(this.steppedAttempts(row.orderId)), plan.usual, plan.stronger?.levels ?? null, plan.large);
        const stop = rules ? reviewStop(this.countedReviews(row.orderId), { ...rules.limits, reviewRounds: rules.limits.reviewRounds + given }, higherStep) : null;
        if (limits.exhausted) {
          scopeBlock(`Review ${sequence} failed with these changes left out. No attempt is left to try another way.`);
          // The budget is used up. Where the owner's rules allow it, it is
          // raised (as often as the rule says) while the work still gains criteria (rung 3).
          const extension = this.extendBudget(current, revision.workOrder, grant, limits, review, sequence, now);
          if (extension.verdict === 'allow') {
            const next = current.revision + 1;
            const draft: WorkOrder = { ...revision.workOrder, revision: next, budget: extension.budget, authorization: null };
            saveDraft(this.db, row.orderId, next, draft, now);
            const granted = this.grantByRule(current, next, draft, extension, extension.rules, now);
            supersedeRevision(this.db, row.orderId, current.revision);
            openBlock(this.db, current, { ...limitsBlock(limits, failedIds), rung: 3, what: extension.reason }, now);
            transition(
              this.db,
              {
                orderId: row.orderId,
                expectedVersion: current.stateVersion,
                from: ['review'],
                to: 'queued',
                kind: 'budget_extended',
                actor: REVIEWER,
                reason,
                payload: {
                  ...payload,
                  failed: failedIds,
                  revision: next,
                  supersedes: current.revision,
                  authorizationId: granted.authorizationId,
                  executor: granted.executor,
                  limits: granted.limits,
                  policyDigest: extension.rules.digest,
                },
                revision: next,
                step: 'execute',
              },
              now,
            );
            this.conclude(current, next, 'change', 'auto', extension, extension.rules, null, now);
            this.log(`order ${row.orderId}: ${extension.reason}`);
            // The work goes on under the new revision, which has a workflow of its own.
            this.kick(row.orderId);
          } else {
            blockOrder(
              this.db,
              current,
              {
                kind: 'limit_reached',
                actor: REVIEWER,
                reason: `${reason}. ${limits.exhausted}`,
                step: 'execute',
                commands: limitCommands(limits),
                payload,
                block: { ...limitsBlock(limits, failedIds), what: extension.reason },
              },
              now,
            );
          }
        } else if (stop) {
          scopeBlock(`Review ${sequence} failed with these changes left out.`);
          const stopReason = `${reason}. ${stop.detail}`;
          const plan = this.unblockPlan(current, grant);
          if ('ask' in plan) {
            // Rung 2: a resolver is asked for another way before a person is.
            const block = openBlock(
              this.db,
              current,
              {
                kind: stop.kind,
                attempt: attempt.number,
                step: 'execute',
                facts: facts(stop.detail, { criteria: failedIds }),
                rung: 2,
                what:
                  plan.ask.mode === 'auto'
                    ? `A resolver is asked for another way (run ${plan.ask.run} of ${plan.ask.of}).`
                    : `A resolver is asked beside the person (the unblock gate is in shadow, run ${plan.ask.run} of ${plan.ask.of}). What it concludes is recorded and shown once a person decided.`,
              },
              now,
            );
            transition(
              this.db,
              {
                orderId: row.orderId,
                expectedVersion: current.stateVersion,
                from: ['review'],
                to: 'running',
                kind: 'resolution_requested',
                actor: REVIEWER,
                reason: stopReason,
                payload: { ...payload, failed: failedIds, blockId: block.blockId, blockKind: stop.kind, detail: stop.detail, attempt: attempt.number, run: plan.ask.run },
                step: 'resolve',
              },
              now,
            );
          } else {
            blockOrder(
              this.db,
              current,
              {
                kind: stop.kind,
                actor: REVIEWER,
                reason: stopReason,
                step: 'execute',
                commands: ['retry', 'fail', 'cancel'],
                payload: { ...payload, failed: failedIds },
                block: { kind: stop.kind, attempt: attempt.number, step: 'execute', facts: facts(stop.detail, { criteria: failedIds }), rung: 4, what: plan.person },
              },
              now,
            );
          }
        } else {
          scopeBlock('The work was returned to the executor with what stayed out and why, to reach the goal inside the agreement.');
          transition(
            this.db,
            {
              orderId: row.orderId,
              expectedVersion: current.stateVersion,
              from: ['review'],
              to: 'queued',
              kind: 'correction',
              actor: REVIEWER,
              reason,
              payload: { ...payload, failed: failedIds },
              step: 'execute',
            },
            now,
          );
        }
      } else if (asks) {
        recovered();
        // Where the evaluators left nothing open, but a person decides in their place: what they were asked about.
        const toJudge = pending.length > 0 ? pending.map((p) => p.criterionId) : evaluatorCriteria(revision.workOrder).map((c) => c.criterionId);
        const instructions = toJudge
          .map((id) => {
            const criterion = revision.workOrder.criteria.find((c) => c.id === id);
            return `${id}: ${criterion?.check.kind === 'human' ? criterion.check.instructions : (criterion?.expected ?? '')}`;
          })
          .join('; ');
        transition(
          this.db,
          {
            orderId: row.orderId,
            expectedVersion: current.stateVersion,
            from: ['review'],
            to: 'waiting_for_person',
            kind: 'judgment_requested',
            actor: REVIEWER,
            payload,
            // retry reviews the files again as they are now: the acceptance applies
            // only to the versions a review read.
            pendingDecision: { kind: 'judge_criteria', criteria: pending.map((p) => p.criterionId), testedVersions: artifacts, commands: ['approve', 'return', 'retry', 'cancel'] },
            waiting: { cause: 'judgment_pending', detail: `Tool checks pass; a person must judge ${pending.length > 0 ? instructions : `the result as a whole${instructions ? ` (${instructions})` : ''}.`}${judgment?.failure ? ` ${judgment.failure}` : ''}${unseen}` },
            step: 'review',
          },
          now,
        );
        // The evaluator was stopped by the hold on Vigivela's login: a person's retry lifts it and the review is made again.
        const stopped = heldAmong(twice?.calls ?? (judging ? [judging.call] : []));
        if (stopped) this.holdBlock(current, 'review', attempt.number, stopped.response, now);
      } else {
        recovered();
        // The report is written by the closure, so a conclusion that needs no
        // state version of the order is recorded first, to be in the report.
        if (judging && judgment && judging.mode === 'auto' && (judgment.conclusion.verdict === 'allow' || judgment.conclusion.verdict === 'deny')) {
          this.concludeJudgment(judging, judgment.conclusion, current.stateVersion, now);
          concluded = true;
        }
        if (twice) concludeTwice(current.stateVersion);
        const untested = untestedWords(this.db, row, review);
        const accepted = this.acceptOrder(
          row,
          {
            expectedVersion: current.stateVersion,
            from: ['review'],
            kind: 'accepted',
            actor: REVIEWER,
            reason: pending.length === 0 ? `All ${review.total} criteria pass on the delivered artifacts${untested}.` : `${passed} of ${review.total} criteria pass on the delivered artifacts and none fails${untested}. Not confirmed: ${pending.map((c) => c.criterionId).join(', ')}.`,
            payload,
          },
          now,
        );
        // The order is counted, and marked for an audit when the share says so (J14); one that is still to be taken in, when it is.
        if (accepted.state === 'closed') this.markForAudit(row, now);
      }
      if (judging && judgment && !concluded) this.concludeJudgment(judging, judgment.conclusion, loadOrder(this.db, row.orderId).stateVersion, now);
      else concludeTwice(loadOrder(this.db, row.orderId).stateVersion);
      // The first delivery of the first revision failed its review: the candidate is kept as a canary case (J13), with what failed.
      // A criterion that failed only for a finding beside it is not known to fail, so it makes no case.
      const knownToFail = failed.filter((c) => !failedBeside(c)).map((c) => c.criterionId);
      if (row.revision === 1 && sequence === 1 && knownToFail.length > 0) {
        this.keepCanary({
          projectId: row.projectId,
          orderId: row.orderId,
          revision: row.revision,
          reviewId: review.reviewId,
          source: 'first_delivery_failed',
          contract: { ...revision.workOrder, authorization: grant ?? null },
          originalRequest: row.originalRequest,
          failing: knownToFail,
          paths: artifacts.map((a) => a.path),
          now,
        });
      }
    });
    if (again) return this.reviewNode(values);
    if (loadOrder(this.db, row.orderId).state === 'closed') this.dropStaleBefores();
    return {};
  }

  // The review before this one, where it was accepted and the order was only put on top of the results of others: what was
  // judged stands, as long as not one of the judged files changed by that and nothing else is to be judged now.
  private judgedBefore(row: OrderRow, workOrder: WorkOrder, artifacts: readonly ArtifactRef[]): Review | null {
    const why = listEvents(this.db, row.orderId).filter((e) => e.toState === 'review').at(-1);
    const before = why?.kind === PUT_ON_TOP ? listReviews(this.db, row.orderId, row.revision).at(-1) : undefined;
    if (!before) return null;
    const same = before.artifacts.length === artifacts.length && artifacts.every((a) => before.artifacts.some((b) => b.path === a.path && b.digest === a.digest));
    const all = workOrder.criteria.every((c) => c.check.kind !== 'human' || before.criteria.some((b) => b.criterionId === c.id));
    return same && all ? before : null;
  }

  // The result passed every criterion. An order that works in the project itself is done and closes. One with a branch
  // of its own goes on to the commit of its result, which its owner then takes in. Call inside transaction().
  acceptOrder(row: OrderRow, input: Pick<CloseInput, 'expectedVersion' | 'from' | 'kind' | 'actor' | 'reason' | 'payload'>, now: string): OrderRow {
    if (!orderTreeOf(this.db, row.orderId)) return closeOrder(this.db, { orderId: row.orderId, outcome: 'succeeded', ...input }, now);
    return transition(this.db, { orderId: row.orderId, to: 'running', step: 'deliver', ...input }, now);
  }

  // Commit the accepted result on the order's branch, and have its owner take it in. Made again after a restart, it finds
  // the commit there and makes no second one. In a series the commit joins the line of results, and the last one offers all of them.
  private async runDelivery(row: OrderRow): Promise<void> {
    const tree = orderTreeOf(this.db, row.orderId);
    if (!tree) throw new Error(`Order ${row.orderId} has no branch to deliver on.`);
    const inSeries = placeInSeries(this.db, row.orderId);
    if (inSeries?.joinedAt != null && tree.delivered !== null) return this.offer(row, tree, { commit: tree.delivered, made: false, ignored: tree.ignored, found: [] }, null);
    // Only what was accepted is committed. A commit that is made again may come long after: its files may have changed since.
    const review = listReviews(this.db, row.orderId, row.revision).at(-1);
    const changed = review ? changedSinceReview(filesOf(this.db, row), review) : [];
    if (changed.length > 0) {
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['running'],
          to: 'review',
          kind: 'changed_after_review',
          actor: SERVICE_ACTOR,
          reason: `Changed since the result was accepted, so it is checked again: ${[...new Set(changed.map((c) => c.path))].join(', ')}.`,
          step: 'review',
        },
        this.now(),
      );
      return;
    }
    const request = orderRequestOf(this.db, row.orderId);
    let made: CommitResult;
    let secret: string | null = null;
    try {
      made = await this.trees.commit(row, { inspect: request ? await this.requests.inspector(row) : null });
      if (made.found.length > 0) {
        const words = foundWords(made.found);
        // The one who wrote it takes it out, once; after that the owner looks. It is committed then, and stays on this machine.
        if (request?.secretFinds === 0 && this.backForSecret(row, words)) return;
        secret = words;
        made = await this.trees.commit(row);
      }
    } catch (error) {
      const now = this.now();
      transaction(this.db, () => {
        // Cancelled meanwhile.
        if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return;
        const why = `The result was accepted, but it could not be committed on ${tree.branch}: ${(error as Error).message}. It lies in ${filesOf(this.db, row)}.`;
        blockOrder(this.db, row, { kind: 'delivery_failed', reason: why, step: 'deliver', commands: ['retry', 'fail', 'cancel'] }, now);
      });
      return;
    }
    if (this.faults.has('crash_after_order_commit')) {
      this.log('test fault: stopping hard after the commit of an order');
      process.kill(process.pid, 'SIGKILL');
    }
    if (made.commit === tree.base && made.ignored.length === 0) {
      // Everything asked for was there already.
      const now = this.now();
      transaction(this.db, () => {
        if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return;
        recordDelivered(this.db, row.orderId, made.commit, made.ignored);
        if (inSeries) markInLine(this.db, row.orderId, null);
        closeOrder(
          this.db,
          { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'], outcome: 'succeeded', kind: 'accepted', actor: REVIEWER, reason: `${resultWords(this.db, row).passes}, and the order changed no file: there is nothing to take in.` },
          now,
        );
        this.markForAudit(row, now);
      });
      return;
    }
    if (!inSeries || secret !== null) return this.offer(row, tree, made, secret);
    while (!(await this.ontoLine(row, made)) && !this.joinSeries(row, made)) {
      // Another order joined in between: it is looked at as well.
    }
  }

  // The orders of a series that joined while this one was at work are not in its result, and nothing joins that was not
  // checked together with all that is there. So its commit is put on top of theirs, its agreement takes over what they were
  // checked for, and it is reviewed again; or it goes back to its worker, where it changed the same place as one of them.
  // False where none joined meanwhile, and it can join as it is.
  private async ontoLine(row: OrderRow, made: CommitResult): Promise<boolean> {
    const found = seriesOf(this.db, row.orderId);
    const tree = orderTreeOf(this.db, row.orderId);
    const agreed = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    if (!found || !tree || !agreed) throw new Error(`Order ${row.orderId} has no place in a series.`);
    const members = membersOf(this.db, found.series.seriesId);
    const newer = members.filter((m) => (m.line ?? 0) > found.place.upto);
    if (newer.length === 0) return false;
    const end = openLine(newer).at(-1);
    const onto = end ? this.inLineAt(end) : tree.base;
    // One that joined and one that found everything there: the second moved nothing.
    const put = onto === tree.base ? { commit: made.commit, clash: [] } : await this.trees.putOnto(row, made.commit, onto);
    const others = byPlace(newer);
    const points = pointsToTakeOver(this.db, row, endOf(members), agreed, latestCheckSet(this.db, row.projectId), filesOf(this.db, row));
    const now = this.now();
    const moved = transaction(this.db, () => {
      // Cancelled meanwhile: the commit stays on the branch.
      if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return true;
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      const same = `${capitalized(others)} of the series ${newer.length === 1 ? 'was' : 'were'} done while this one was at work, and both changed the same place in ${put.clash.join(', ')}.`;
      if (put.clash.length > 0) {
        const limits = grant ? remainingLimits(this.db, row.orderId, grant) : null;
        if (!limits || limits.exhausted) {
          // Its own commit stays on its branch as it was made.
          const why = limits?.exhausted ? { kind: 'limit_reached' as const, detail: limits.exhausted, block: limitsBlock(limits), commands: limitCommands(limits) } : { kind: 'not_authorized' as const, detail: 'The grant was revoked.', commands: ['fail', 'cancel'] as DecisionCommand[] };
          blockOrder(this.db, row, { kind: why.kind, reason: `${same} ${why.detail}`, step: 'execute', commands: why.commands, ...('block' in why ? { block: why.block } : {}) }, now);
          return true;
        }
      }
      markUpto(this.db, row.orderId, endOf(members));
      for (const id of points.drop) insertAgreementPoint(this.db, row.orderId, row.revision, id, null, now);
      for (const c of points.add) insertAgreementPoint(this.db, row.orderId, row.revision, c.id, c, now);
      for (const note of points.notes) this.log(`order ${row.orderId}: ${note}`);
      if (onto === tree.base && points.add.length === 0) return false;
      if (onto !== tree.base) {
        recordMove(this.db, row.orderId, onto, put.commit);
        // The owner's word that it holds no secret is about the same change.
        if (put.clash.length === 0 && orderRequestOf(this.db, row.orderId)?.cleared === made.commit) updateOrderRequest(this.db, row.orderId, { cleared: put.commit });
      }
      const payload = { base: tree.base, commit: made.commit, onto, files: put.clash } satisfies ClashPayload;
      const step = { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'] as OrderState[], actor: SERVICE_ACTOR, payload };
      if (put.clash.length > 0) {
        const reason = `${same} Those files now stand as they were left there, and your other changes are still in place. Make your change to them again on top of what is there now, so that both hold.`;
        transition(this.db, { ...step, to: 'queued', kind: CLASHED, reason, step: 'execute' }, now);
      } else {
        const reason = `${capitalized(others)} of the series ${newer.length === 1 ? 'was' : 'were'} done while this one was at work. ${onto === tree.base ? '' : 'Its result was put on top of that. '}It is checked again, together with what ${newer.length === 1 ? 'that one was' : 'those were'} checked for.`;
        transition(this.db, { ...step, to: 'review', kind: PUT_ON_TOP, reason, step: 'review' }, now);
      }
      return true;
    });
    if (this.faults.has('crash_before_order_moves')) {
      this.log('test fault: stopping hard before the directory of an order is set to its new commit');
      process.kill(process.pid, 'SIGKILL');
    }
    if (loadOrder(this.db, row.orderId).state !== 'closed') await this.trees.settle(row);
    return moved;
  }

  // The result of an order of a series passed and is committed at the end of the line: the next ones may start from it.
  // What becomes of the series is decided after this run (goOnInSeries). False where another joined first.
  private joinSeries(row: OrderRow, made: CommitResult): boolean {
    const now = this.now();
    return transaction(this.db, () => {
      // Cancelled meanwhile: the commit stays on the branch.
      if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return true;
      const found = seriesOf(this.db, row.orderId);
      if (!found || endOf(membersOf(this.db, found.series.seriesId)) > found.place.upto) return false;
      recordDelivered(this.db, row.orderId, made.commit, made.ignored);
      markInLine(this.db, row.orderId, now);
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['running'],
          to: 'waiting_for_person',
          kind: JOINED,
          actor: SERVICE_ACTOR,
          payload: { commit: made.commit, ignored: made.ignored },
          waiting: { cause: 'in_series', detail: `${resultWords(this.db, row).passed}.` },
          step: 'deliver',
        },
        now,
      );
      return true;
    });
  }

  // Offer a commit to the owner: sent to the project's remote where the results go there, else to be taken in on this
  // machine. `secret`: what in it may be one, so that it is not sent.
  private async offer(row: OrderRow, tree: OrderTreeRow, result: CommitResult, secret: string | null): Promise<void> {
    let made = result;
    const joined = hasJoined(this.db, row.orderId);
    if (joined) await this.takeOver(row);
    const request = orderRequestOf(this.db, row.orderId);
    if (request && (joined || made.commit !== tree.base)) {
      // On record before it leaves the machine.
      const { commit, ignored } = made;
      const goesOn = transaction(this.db, () => {
        if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return false;
        recordDelivered(this.db, row.orderId, commit, ignored);
        const anew = joined ? request.sent !== commit : commit !== tree.delivered;
        updateOrderRequest(this.db, row.orderId, {
          offers: request.offers + (anew ? 1 : 0),
          ...(secret !== null ? { problem: 'secret', problemDetail: secret, nextTry: null } : anew ? { problem: null, problemDetail: null, problemTries: 0, nextTry: null } : {}),
        });
        return true;
      });
      if (!goesOn) return;
      if (secret === null) await this.requests.send(row);
      if (this.faults.has('crash_after_push')) {
        this.log('test fault: stopping hard after the branch of an order was sent');
        process.kill(process.pid, 'SIGKILL');
      }
      // Commits of somebody else may have come in on the way.
      made = { ...made, commit: orderTreeOf(this.db, row.orderId)?.delivered ?? commit };
    }
    const now = this.now();
    transaction(this.db, () => {
      // Cancelled meanwhile: the commit stays on the branch.
      if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return;
      recordDelivered(this.db, row.orderId, made.commit, made.ignored);
      const lacks = made.ignored.length > 0 ? ` Not on the branch, because git ignores them: ${made.ignored.join(', ')}. When the order closes they are kept on this machine, and its status names the place.` : '';
      const sent = request ? orderRequestOf(this.db, row.orderId) : undefined;
      const offered = orderTreeOf(this.db, row.orderId) ?? tree;
      // An order of a series is not worked on again once others may stand on it, and does not go in without them.
      const commands: DecisionCommand[] = joined ? ['take'] : placeInSeries(this.db, row.orderId) ? ['return', 'cancel'] : ['take', 'return', 'cancel'];
      const passed = passedWords(this.db, row);
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['running'],
          to: 'waiting_for_person',
          kind: 'delivered',
          actor: SERVICE_ACTOR,
          payload: { branch: tree.branch, commit: made.commit, ignored: made.ignored },
          pendingDecision: { kind: 'take_in', branch: tree.branch, commit: made.commit, mainLine: tree.mainLine, commands },
          waiting: sent
            ? requestWait(offered, sent, filesOf(this.db, row), passed)
            : { cause: 'not_taken_in', detail: `${passed} and is on the branch ${tree.branch} (commit ${made.commit.slice(0, 12)}). Its files are in ${filesOf(this.db, row)}.${lacks}` },
          step: 'deliver',
        },
        now,
      );
    });
  }

  // An order was added to a series whose request is open already: its result goes into the same one, and it waits for the
  // merge in the place of the order that did so far. What became of the request meanwhile is looked at first.
  private async takeOver(row: OrderRow): Promise<void> {
    const former = heldBy(this.db, row).find((o) => o.orderId !== row.orderId && o.pendingDecision?.kind === 'take_in');
    if (!former) return;
    await this.lookAtRequest(former.orderId);
    const now = this.now();
    transaction(this.db, () => {
      const order = loadOrder(this.db, former.orderId);
      if (order.pendingDecision?.kind !== 'take_in' || this.takes.has(order.orderId) || loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return;
      const request = orderRequestOf(this.db, order.orderId);
      if (request) {
        const { sent, there, added, address, opens, notOpened, offers, mainBefore, gone } = request;
        updateOrderRequest(this.db, row.orderId, { sent, there, added, address, opens, notOpened, offers, mainBefore, gone });
      }
      transition(
        this.db,
        { orderId: order.orderId, expectedVersion: order.stateVersion, from: ['waiting_for_person'], to: 'waiting_for_person', kind: JOINED, actor: SERVICE_ACTOR, payload: { commit: orderTreeOf(this.db, order.orderId)?.delivered ?? null, offeredBy: row.orderId }, waiting: { cause: 'in_series', detail: `${resultWords(this.db, order).passed}.` }, step: 'deliver' },
        now,
      );
    });
  }

  // Have what looks like a secret taken out by the one who wrote it. False where the order has no attempt left for that.
  private backForSecret(row: OrderRow, found: string): boolean {
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    if (!grant || remainingLimits(this.db, row.orderId, grant).exhausted) return false;
    const now = this.now();
    transaction(this.db, () => {
      if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return;
      updateOrderRequest(this.db, row.orderId, { secretFinds: 1 });
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: ['running'],
          to: 'queued',
          kind: 'secret_found',
          actor: SERVICE_ACTOR,
          reason: `The result would leave this machine, and ${found}. Nothing was sent. Take it out: have the program read it from its environment, or put a plain placeholder there if it is an example.`,
          step: 'execute',
        },
        now,
      );
    });
    return true;
  }

  // Look at the remote for an order whose result went there, and move the order on by what that shows.
  async lookAtRequest(orderId: string): Promise<void> {
    const row = loadOrder(this.db, orderId);
    if (row.state !== 'waiting_for_person' || row.pendingDecision?.kind !== 'take_in' || !orderRequestOf(this.db, orderId)) return;
    this.requestNews(row.orderId, await this.requests.look(row));
  }

  // What is on record of the order's request has changed: the order closes when it was merged or closed there, and else waits for what is
  // to be done now. The owner is told anew only where that is something else than before.
  requestNews(orderId: string, seen: RequestNews | null = null): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, orderId);
      const tree = orderTreeOf(this.db, orderId);
      const request = orderRequestOf(this.db, orderId);
      if (row.state !== 'waiting_for_person' || row.pendingDecision?.kind !== 'take_in' || !tree || !request || this.takes.has(orderId)) return;
      // The look took its time, and another result was delivered meanwhile: that one is looked at next.
      const news = seen?.of === tree.delivered ? seen.became : null;
      if (news === 'closed') {
        const how = {
          outcome: 'cancelled',
          kind: 'request_closed',
          code: 'cancelled',
          actor: SERVICE_ACTOR,
          reason: `The ${requestWord(request.remote.service)} was closed at ${placeWord(request.remote)} without a merge${request.opens === 'request' ? ` (${request.address})` : ''}. Every criterion had passed.`,
          payload: { branch: tree.branch, commit: tree.delivered },
        } as const;
        this.closedTogether(closeWithCarrier(this.db, row, { ...how, reason: () => how.reason, payload: () => how.payload }, now), now);
        closeOrder(this.db, { orderId, expectedVersion: row.stateVersion, from: ['waiting_for_person'], ...how }, now);
        return;
      }
      if (news !== null) {
        const merged = news;
        recordTakenIn(this.db, orderId, merged.commit, false);
        updateOrderRequest(this.db, orderId, { there: merged.there, added: merged.added, seen: merged.how, gone: false, clash: [] });
        const others = merged.added > 0 ? ` ${merged.added} commit(s) by somebody else went in with it; Vigivela did not check them.` : '';
        const changed = merged.how === 'named' ? ' It was changed on the way: the merge names the order, and holds other changes than the order made.' : '';
        const how = { outcome: 'succeeded', kind: 'merged', code: 'taken_in', actor: SERVICE_ACTOR } as const;
        const reason = (of: OrderRow): string => `${resultWords(this.db, of).passes}, and the result was merged into ${tree.mainLine} at ${placeWord(request.remote)} (commit ${merged.commit.slice(0, 12)}).${changed}${others}`;
        const payload = { branch: tree.branch, mainLine: tree.mainLine, commit: merged.commit, how: merged.how, added: merged.added };
        this.closedTogether(closeWithCarrier(this.db, row, { ...how, reason, payload: () => payload, takenIn: { commit: merged.commit, merged: false } }, now), now);
        closeOrder(this.db, { orderId, expectedVersion: row.stateVersion, from: ['waiting_for_person'], ...how, reason: reason(row), payload }, now);
        this.markForAudit(row, now);
        return;
      }
      const waiting = requestWait(tree, request, filesOf(this.db, row), passedWords(this.db, row));
      if (waiting.cause === row.waiting?.cause) return;
      transition(
        this.db,
        {
          orderId,
          expectedVersion: row.stateVersion,
          from: ['waiting_for_person'],
          to: 'waiting_for_person',
          kind: 'request_news',
          actor: SERVICE_ACTOR,
          payload: { cause: waiting.cause },
          pendingDecision: { ...row.pendingDecision, commit: tree.delivered ?? row.pendingDecision.commit },
          waiting,
          step: 'deliver',
        },
        now,
      );
    });
    if (seen !== null) this.kick(orderId);
  }

  // The orders of a series that closed with the one that offered them: each counts for the audit, and its directory goes.
  // Call inside the transaction that closed them.
  closedTogether(orders: readonly OrderRow[], now: string): void {
    for (const order of orders) if (order.outcome === 'succeeded') this.markForAudit(order, now);
    // After the transaction.
    if (orders.length > 0) queueMicrotask(() => orders.forEach((order) => this.kick(order.orderId)));
  }

  // Have git take the order into the main line, and `then` write down what came of it. One take of an order at a time;
  // while it goes on, no other decision on the order is made (beingTakenIn).
  async takeIn<T>(row: OrderRow, then: (result: TakeResult) => T): Promise<T> {
    if (this.takes.has(row.orderId)) throw new VigivelaError('decision_not_pending', `Order ${row.orderId} is being taken in at this moment.`, { orderId: row.orderId, state: row.state, stateVersion: row.stateVersion });
    // git itself failed (a branch that is gone): it moves the main line last, so nothing has changed.
    const tried = this.trees.takeIn(row).catch((error: unknown): TakeResult => ({ kind: 'refused', detail: error instanceof Error ? error.message : String(error) }));
    const take = tried.then((result) => {
      if (this.faults.has('crash_after_take')) {
        this.log('test fault: stopping hard after the main line was moved');
        process.kill(process.pid, 'SIGKILL');
      }
      return then(result);
    });
    this.takes.set(row.orderId, take);
    try {
      return await take;
    } finally {
      this.takes.delete(row.orderId);
    }
  }

  beingTakenIn(orderId: string): boolean {
    return this.takes.has(orderId);
  }

  // The sampled audit (J14), inside the transaction that closed the order: the
  // order counts for its project when no person judged a criterion of its final
  // review, and is marked when the count makes `floor(n × share)` grow.
  markForAudit(row: OrderRow, now: string): void {
    // Where nobody is asked, the second look at every order is its audit.
    if (this.deliversByItself(row)) return;
    const share = shareInTenThousandths(this.rules(row.projectId)?.acceptance.auditSample ?? 0);
    if (share === 0 || listReviews(this.db, row.orderId, row.revision).at(-1)?.criteria.some((c) => c.reviewer.startsWith('person:'))) return;
    const n = countUnjudgedOrders(this.db, row.projectId);
    if (n >= 1 && isMarkedForAudit(n, share)) insertAudit(this.db, { orderId: row.orderId as OrderId, projectId: row.projectId as ProjectId, count: n, markedAt: now });
  }

  // --- The evaluator at the accept gate -------------------------------------------

  // The mode of the `accept` gate of a project and why: the rules and the wall,
  // and what the canaries say (J12). The one answer; nothing else reads the gate.
  // `row`: for one order, which the owner's word on delivering by itself may not reach.
  acceptStandingOf(projectId: ProjectId, row: OrderRow | null = null): { mode: GateMode; reason: string } {
    const rules = row ? this.rulesOf(row) : this.rules(projectId);
    const set = latestPolicySet(this.db, projectId);
    const executor = this.executorFor(projectId);
    const run = latestRun(this.db, projectId);
    return acceptStanding(rules, this.wallInForce(), {
      acceptedAt: set?.acceptedAt ?? '',
      checkSetDigest: latestCheckSet(this.db, projectId)?.digest ?? null,
      evaluator: executor?.judge ? roleActor('judge', executor.name, executor.model ?? null) : null,
      holds: listHolds(this.db, projectId, 'accept'),
      newestRun: run ? { runId: run.runId, startedAt: run.startedAt, outcome: run.outcome, checkSetDigest: run.checkSetDigest, evaluator: run.evaluator } : null,
      trial: executor?.judge ? (listTrials(this.db, SHIPPED_DIGEST, evaluatorActor(executor, null))[0] ?? null) : null,
    });
  }

  // Ask the evaluator to judge the criteria only a judgment can settle, or
  // answer null where it is not asked: the mode in force is a person's, the
  // executor does not play the role, a tool or command criterion already fails or
  // cannot be checked, no criterion is the evaluator's (a check of kind `human`
  // with its procedure and no mark), or the order has no tokens left.
  private async judgeReview(
    row: OrderRow,
    attempt: AttemptRow,
    workOrder: WorkOrder,
    root: string,
    artifacts: ArtifactRef[],
    checks: { criteria: CriterionReview[] },
  ): Promise<{ mode: 'shadow' | 'auto'; call: RoleCallRow; rules: Rules } | null> {
    this.closeLeftJudging(row);
    const rules = this.rules(row.projectId);
    const mode = this.acceptStandingOf(row.projectId, row).mode;
    const executor = this.executorFor(row.projectId);
    if (!rules || mode === 'person' || !executor?.judge) return null;
    if (checks.criteria.some((c) => c.result === 'fail' || c.result === 'unverified')) return null;
    const asked = evaluatorCriteria(workOrder);
    if (asked.length === 0) return null;
    const call = await this.askEvaluator({ row, attempt, workOrder, root, artifacts, checks, executor: executor as Evaluator, asked, mayRun: rules.acceptance.evaluatorMayRun, look: 1, effort: null });
    return call === null || typeof call === 'string' ? null : { mode, call, rules };
  }

  // A call a restart cut short is on record as a call of unknown size; an
  // answer it left unapplied belongs to a review that was never recorded, so
  // it is not used: the review is made afresh, with a new call.
  private closeLeftJudging(row: OrderRow): void {
    const left = listRoleCalls(this.db, row.orderId, 'judge').filter((c) => c.appliedAt === null);
    if (left.length === 0) return;
    const at = this.now();
    transaction(this.db, () => {
      for (const call of left) {
        if (call.response === null) {
          finishRoleCall(this.db, call.callId, 'interrupted', null, at);
          this.recordRoleCutShort(row, call, at);
        }
        markRoleCallApplied(this.db, call.callId, at);
      }
    });
  }

  // One look of the evaluator at a review. Null where the order was decided meanwhile, a sentence where it may make no call.
  private async askEvaluator(input: {
    row: OrderRow;
    attempt: AttemptRow;
    workOrder: WorkOrder;
    root: string;
    artifacts: ArtifactRef[];
    checks: { criteria: CriterionReview[] };
    executor: Evaluator;
    asked: JudgeCriterion[];
    mayRun: boolean;
    look: 1 | 2;
    effort: string | null;
    // For one of the two looks: the run of both it belongs to, and whether they are made at the same time.
    looks?: { run: string; together: boolean };
  }): Promise<RoleCallRow | string | null> {
    const { row, attempt, workOrder, root, checks, executor, asked, mayRun, look, effort, looks } = input;
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    if (!grant || remainingLimits(this.db, row.orderId, grant).tokensLeft === 0) return 'The order has no tokens left for a look.';
    return this.turnsFor(executor.name).within('role call', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      // The order may have been decided while the executor was looked at.
      if (loadOrder(this.db, row.orderId).stateVersion !== row.stateVersion) return null;
      const project = this.requireProject(row.projectId);
      const { documents } = this.contextFor(row.projectId, filesOf(this.db, row));
      const askedIds = new Set(asked.map((c) => c.criterionId));
      let roots = (): string[] => [];
      const told = this.withChanges(row.orderId, root, this.delivered(row.orderId, root, input.artifacts));
      const page = this.pageFor(project, mayRun);
      return this.callRole({
        row,
        executor,
        purpose: 'judge',
        look,
        effort,
        looksRun: looks?.run ?? null,
        subject: attempt.attemptId,
        make: (number, roleCallId) =>
          judgeRequest({
            order: { projectId: row.projectId, orderId: row.orderId, revision: row.revision, originalRequest: row.originalRequest },
            call: number,
            roleCallId,
            workOrder: { ...workOrder, authorization: grant },
            criteria: asked,
            artifacts: told,
            removed: this.takenOut(row.orderId, root),
            evidence: checks.criteria.filter((c) => !askedIds.has(c.criterionId)).map((c) => workerCriterion(c, workOrder.criteria.find((x) => x.id === c.criterionId), this.hides(row.projectId))),
            mayRun,
            page: page !== null,
            context: documents,
            answers: listWorkAnswers(this.db, row.orderId, row.revision),
          }),
        tools: (callId, signal) => {
          const tools = this.judgeTools(row, attempt, root, project.root, callId, signal, mayRun, page, executor.agentTools === true, looks?.together === true);
          roots = tools.roots;
          return { ...tools, tokensLeft: remainingLimits(this.db, row.orderId, grant).tokensLeft, ...(looks?.together ? { twiceTheTime: true } : {}) };
        },
        invoke: (request, tools, signal) => executor.judge(request as JudgeRequest, tools as JudgeTools, signal),
        parse: (raw) => findingsInProject(parseJudgeResponse(raw, askedIds, true), roots()),
      });
    });
  }

  private trialFor(projectId: ProjectId, rules: Rules): { projectId: ProjectId; policyDigest: string; acceptedAt: string } {
    return { projectId, policyDigest: rules.digest, acceptedAt: latestPolicySet(this.db, projectId)?.acceptedAt ?? '' };
  }

  // The calls of an order whose files can be in its result: without those whose model was not to be had before they wrote any.
  private leftTheirWork<A extends Pick<AttemptRow, 'attemptId' | 'purpose' | 'response'>>(orderId: string, calls: readonly A[]): A[] {
    const wrote = new Set(listIntents(this.db, orderId, ['completed']).map((i) => i.attemptId));
    return calls.filter((c) => c.purpose !== 'execute' || !lacksModel(c.response) || wrote.has(c.attemptId));
  }

  // Whether an answer of a model is weaker than the work of an order, as the evaluator tells models apart. The work is the
  // strongest model that any attempt at it reported; a draft is no work. What is not known is not weaker.
  private async weakerThanTheWork(row: Pick<OrderRow, 'orderId' | 'projectId'>, rules: Rules): Promise<(answered: string | null) => boolean> {
    const work = modelsOfWork(this.leftTheirWork(row.orderId, listOrderAttempts(this.db, row.orderId, 'execute')), false);
    const looks = work.length > 0 ? await (this.executorFor(row.projectId) as Evaluator | null)?.looks?.({ work, named: rules.acceptance.secondLookModel }) : undefined;
    return looks ? looks.weaker : () => false;
  }

  // The ways to look a second time at what the models `work` did, in the order they are tried.
  private async secondLookers(evaluator: Evaluator, work: readonly string[], rules: Rules, asked: NonNullable<LookWish['asked']>): Promise<Looker[]> {
    const looks = await evaluator.looks?.({ work, named: rules.acceptance.secondLookModel, asked });
    return looks ? looks.list.flatMap((l) => (l.adapter.judge ? [{ adapter: l.adapter as Evaluator, effort: l.effort, weaker: looks.weaker }] : [])) : [{ adapter: evaluator, effort: null, weaker: () => false }];
  }

  // Have both evaluators of a project that delivers by itself tried before an order needs them, which takes minutes. The
  // second follows from the model that answers the first. It goes on in the background: an order placed meanwhile waits
  // for the same trial, and what comes to nothing here is made again when an order needs it.
  tryEvaluators(projectId: ProjectId): void {
    const rules = this.rules(projectId);
    const executor = this.executorFor(projectId);
    if (!rules?.deliversByItself || !executor?.judge || deliveryOf(this.db, projectId).way === 'directory' || this.acceptStandingOf(projectId).mode === 'person') return;
    const evaluator = executor as Evaluator;
    const by = this.trialFor(projectId, rules);
    const run = async (): Promise<void> => {
      const first = await this.trials.standing(evaluator, null, by);
      if (first.kind !== 'clean') return;
      // As for the first order: work begins at medium.
      for (const who of await this.secondLookers(evaluator, first.trial.answered, rules, [{ models: [], effort: 'medium' }])) {
        if (this.halted(projectId)) return;
        if ((await this.trials.standing(who.adapter, who.effort, by)).kind !== 'not_offered') return;
      }
    };
    const trying: Promise<void> = run()
      .catch((error: unknown) => this.log(`project ${projectId}: its evaluators could not be tried now: ${error instanceof Error ? error.message : String(error)}`))
      .finally(() => this.trying.delete(trying));
    this.trying.add(trying);
  }

  // The two looks at a result whose owner is not asked (src/engine/two-looks.ts), at the same time where they can be. They are made also where a check of the
  // project failed, so that the worker gets everything at once. Null where a check could not be made, and where one failed and
  // there is no evaluator to ask: the review goes on with what the checks gave.
  private async judgeTwice(row: OrderRow, attempt: AttemptRow, workOrder: WorkOrder, root: string, artifacts: ArtifactRef[], checks: { criteria: CriterionReview[] }): Promise<Looks | null> {
    this.closeLeftJudging(row);
    if (checks.criteria.some((c) => c.result === 'unverified')) return null;
    const rules = this.rulesOf(row);
    if (!rules) return null;
    const failed = checks.criteria.some((c) => c.result === 'fail');
    const nobody = (why: string): Looks | null => failed ? null : ({
      kind: 'looked',
      calls: [],
      criteria: checks.criteria,
      looks: [],
      asks: true,
      conclusion: { verdict: 'escalate', reason: why },
      by: null,
    });
    const executor = this.executorFor(row.projectId);
    if (!executor?.judge) return nobody('The agent chosen for the project does not play the evaluator.');
    const gate = this.acceptStandingOf(row.projectId, row);
    if (gate.mode === 'person') return nobody(gate.reason);
    const evaluator = executor as Evaluator;
    const by = this.trialFor(row.projectId, rules);
    const mayRun = rules.acceptance.evaluatorMayRun;
    const looks = {
      run: newId('lks'),
      together: togetherOf({
        tokensLimited: (activeAuthorization(this.db, row.orderId, row.revision)?.limits.maxTokens ?? null) !== null,
        opensPage: this.pageFor(this.requireProject(row.projectId), mayRun) !== null,
        oneCall: evaluator.oneCall === true,
      }),
    };
    const weakerThanTheWork = await this.weakerThanTheWork(row, rules);
    return lookTwice({
      together: looks.together,
      weakerThanTheWork,
      workOrder,
      checked: checks.criteria,
      hides: this.hides(row.projectId),
      before: listReviews(this.db, row.orderId, row.revision).at(-1) ?? null,
      first: { adapter: evaluator, effort: null, weaker: () => false },
      second: async () => {
        const { work, asked } = workToLookAt(this.leftTheirWork(row.orderId, listAttemptsAsMade(this.db, row.orderId)), evaluator.planner?.() != null, this.modelAsked(evaluator, row.projectId));
        return this.secondLookers(evaluator, work, rules, asked);
      },
      standing: (who, answered) => this.trials.standing(who.adapter, who.effort, by, answered),
      ask: (look, who, asked) => this.askEvaluator({ row, attempt, workOrder, root, artifacts, checks, executor: who.adapter, asked, mayRun, look, effort: who.effort, looks }),
      reviews: (call, response, who) => this.reviewsOf(call, response, evaluatorActor(who.adapter, who.effort), artifacts, this.now()).reviews,
      refused: (look, who, standing) => this.recordRefusedTrial(row, attempt, look, looks.run, who, standing),
    });
  }

  // The trial was made for this order and the limit stopped it: it stands among the order's calls as one that was refused, so
  // that the order waits as for any other. What it used is counted on the trial.
  private recordRefusedTrial(row: OrderRow, attempt: AttemptRow, look: 1 | 2, looksRun: string, who: Looker, standing: Extract<Standing, { kind: 'limit' }>): RoleCallRow {
    const callId = newId('rcl');
    const response: RoleResponse = { ...standing.response, usage: [] };
    transaction(this.db, () => {
      insertRoleCall(this.db, {
        callId,
        orderId: row.orderId,
        revision: row.revision,
        purpose: 'judge',
        number: listRoleCalls(this.db, row.orderId, 'judge').length + 1,
        subject: attempt.attemptId,
        executor: who.adapter.name,
        executorVersion: who.adapter.version,
        model: who.adapter.model ?? null,
        look,
        effort: who.effort,
        looksRun,
        inputDigest: digestOf(standing.runId),
        startedAt: standing.startedAt,
      });
      finishRoleCall(this.db, callId, response.kind, response, this.now());
    });
    const stored = getRoleCall(this.db, callId);
    if (!stored) throw new Error(`Role call ${callId} vanished.`);
    return stored;
  }

  // What an answer of the evaluator makes of the criteria it was asked about.
  private reviewsOf(call: RoleCallRow, response: Extract<JudgeResponse, { kind: 'verdicts' }>, actor: string, artifacts: ArtifactRef[], now: string): ReturnType<typeof judgedReviews> {
    const runs: CallRun[] = listCheckRuns(this.db, call.orderId)
      .filter((r) => r.roleCallId === call.callId)
      .map((r) => ({ runId: r.runId, outcome: r.outcome, result: r.result, argv: r.argv }));
    const order = loadOrder(this.db, call.orderId);
    const root = filesOf(this.db, order);
    // A fault counts where the worker may still write: a file that a changed agreement no longer names is only told of.
    const reach = this.reach(order, getRevision(this.db, call.orderId, call.revision)?.workOrder.deliverables ?? []);
    const candidate = this.withChanges(call.orderId, root, this.delivered(call.orderId, root, artifacts)).filter((a) => {
      try {
        return withinDeliverables(landingPath(root, a.path), reach);
      } catch {
        return withinDeliverables(a.path, reach);
      }
    });
    const existed = candidate.filter((a) => a.changed !== undefined).map((a) => a.path);
    return judgedReviews(response.verdicts, runs, { actor, version: versionLabel(artifacts), now }, { findings: response.findings ?? [], candidate: candidate.map((a) => a.path), existed });
  }

  // What the evaluator's answer does to a review, and what the service
  // concludes from it. In `shadow` the review is as with the gate at `person`
  // (every judgment criterion pending, no evidence of the evaluator) and only the
  // conclusion is kept. Call inside transaction().
  private judgment(
    judging: { mode: 'shadow' | 'auto'; call: RoleCallRow },
    workOrder: WorkOrder,
    checked: readonly CriterionReview[],
    artifacts: ArtifactRef[],
    weakerThanTheWork: (answered: string | null) => boolean,
    now: string,
  ): { criteria: CriterionReview[] | null; conclusion: JudgmentConclusion; failure: string | null; tooWeak?: true } {
    const { call, mode } = judging;
    markRoleCallApplied(this.db, call.callId, now);
    const response = call.response as JudgeResponse | null;
    if (response?.kind === 'verdicts') {
      const { reviews, judged } = this.reviewsOf(call, response, roleActor('judge', call.executor, call.model), artifacts, now);
      // The criteria the evaluator judged take its results; every other keeps what the checks gave.
      const criteria = mode === 'auto' ? checked.map((c) => reviews.find((r) => r.criterionId === c.criterionId) ?? c) : null;
      const conclusion = judgmentConclusion(judged, leftToPerson(workOrder));
      if (conclusion.verdict !== 'allow' || !weakerThanTheWork(answeredBy(response.usage))) return { criteria, conclusion, failure: null };
      const why = `${WEAKER_LOOK}, so a person decides.`;
      return { criteria, conclusion: { verdict: 'escalate', reason: why }, failure: mode === 'auto' ? why : null, ...(mode === 'auto' ? { tooWeak: true as const } : {}) };
    }
    const sentence = response ? judgeFailureSentence(response) : 'The evaluator gave no usable answer (the call has no answer on record).';
    return { criteria: null, conclusion: { verdict: 'escalate', reason: sentence }, failure: mode === 'auto' ? sentence : null };
  }

  // Record what the evaluator concluded at `accept`. `stateVersion` is the
  // order's while a person decides (an `escalate` in `auto`, every conclusion in
  // `shadow`), so that their command is written beside it.
  private concludeJudgment(judging: { mode: 'shadow' | 'auto'; call: RoleCallRow; rules: Rules }, conclusion: JudgmentConclusion, stateVersion: number, now: string): void {
    const { call, mode, rules } = judging;
    const row = loadOrder(this.db, call.orderId);
    insertSystemDecision(this.db, {
      decisionId: newId('sdc'),
      projectId: row.projectId,
      orderId: row.orderId,
      revision: call.revision,
      gate: 'accept',
      mode,
      decider: roleActor('judge', call.executor, call.model, call.effort),
      verdict: conclusion.verdict,
      reason: conclusion.reason,
      policyDigest: rules.digest,
      ruleId: null,
      stateVersion: mode === 'shadow' || conclusion.verdict === 'escalate' ? stateVersion : null,
      decidedAt: now,
      callId: call.callId,
      inputDigest: call.inputDigest,
    });
  }

  // A role call that stopped on the hold on Vigivela's login leaves the order a block marked `billing_hold`, as intake
  // and work do, so that a person's retry lifts the hold (see liftIfRetried). Any other answer leaves nothing. Call inside transaction().
  private holdBlock(row: Pick<OrderRow, 'orderId' | 'revision'>, step: 'intake' | 'execute' | 'review', attempt: number | null, response: { kind: string; hold?: true; detail?: string } | null, now: string): void {
    if (response?.kind !== 'unavailable' || response.hold !== true) return;
    openBlock(
      this.db,
      row,
      {
        kind: 'unavailable',
        attempt,
        step,
        facts: facts(response.detail ?? "Claude Code's login is held.", { cause: HOLD_CAUSE }),
        rung: 4,
        what: "A person decides: a retry lifts the hold on Claude Code's login, and the call is made again.",
      },
      now,
    );
  }

  // The tools of one judge call at a review: the project to read, and `run`.
  private judgeTools(row: OrderRow, attempt: AttemptRow, root: string, projectRoot: string, callId: string, signal: AbortSignal, mayRun: boolean, page: PageOffered | null, brokered: boolean, takesTurns: boolean): ReturnType<Engine['judgeToolsOn']> {
    return this.judgeToolsOn({
      projectId: row.projectId,
      projectRoot,
      tree: root,
      copy: false,
      brokered,
      callId,
      signal,
      mayRun,
      page,
      recorder: this.orderRecorder(row, attempt),
      reportUsage: (entry) => {
        this.recordUsage(row.orderId, null, { ...entry, phase: PHASE_OF.judge }, this.now(), callId);
      },
      label: `order ${row.orderId}`,
      ...(takesTurns ? { turn: (work, ended) => this.looking.within(row.orderId, work, ended) } : {}),
      home: (call) => this.roleHome(row.orderId, callId, call),
    });
  }

  // What a process of a role is shown as the project: what a work copy would
  // hold, read-only, with the hidden paths of the accepted checks (and the
  // places links lead to) covered, worked out for `source`, the copy it is.
  private readOnlyView(projectId: ProjectId | null, projectRoot: string, source: string): WallView {
    return this.view(projectRoot, source, false, this.holdoutAt(projectId, [source], source));
  }

  // The copy of a tree that a role's commands and processes see, made when the
  // call first needs one and kept for the call: the secrets directories and
  // version control metadata (`NOT_COPIED`) are not in it. Where the tree is a copy already (a canary's), it is
  // that. `drop` removes what was made, and ends a copy that is being made. Two
  // that ask at once share one copy; one that could not be made is tried again.
  private copyHolder(projectId: ProjectId | null, tree: string, copy: boolean, signal: AbortSignal, brokered = false): { shown: () => Promise<string>; made: () => string | null; drop: () => void } {
    let held: WorkCopy | null = null;
    let making: Promise<string> | null = null;
    const dropped = new AbortController();
    const make = async (): Promise<string> => {
      const made = workCopyAt(this.workBase, newId('att'));
      try {
        // As a canary's copy is made: the hidden paths are in it and the wall covers them, so that they answer here as they always did.
        await this.copyOf(tree, made, this.kept(projectId).dirs, brokered, AbortSignal.any([signal, dropped.signal]));
        dropped.signal.throwIfAborted();
      } catch (error) {
        void this.dropWorkCopy(made);
        if (dropped.signal.aborted || signal.aborted) throw new Error(CALL_ENDED_COPY);
        throw new Error(`the copy of the project to run in could not be made: ${(error as Error).message}`);
      }
      held = made;
      return made.tree;
    };
    return {
      shown: async () => {
        if (copy) return tree;
        // What the call made is gone with the call: no later use makes it again.
        if (dropped.signal.aborted) throw new Error(CALL_ENDED_COPY);
        if (held !== null) return held.tree;
        making ??= this.beside(make()).finally(() => (making = null));
        return making;
      },
      made: () => held?.tree ?? null,
      drop: () => {
        dropped.abort();
        if (held !== null) void this.dropWorkCopy(held);
        held = null;
      },
    };
  }

  // The `spawn` of a role's tools, recorded on its call, and the end of what it
  // started. `view` is asked at the first process. `end` stops the process and
  // what it left running and records its end, then calls `drop` to give back
  // what the process ran in, once nothing of the call runs there. That is so
  // when the record of the end fails (the store): the place goes, and the error
  // is passed on after it. A group that could not be stopped keeps its place.
  //
  // The tools are bound to their call (`signal` is its own, not the order's
  // current): once the call has ended, `end` having run, or has been stopped,
  // `spawn` refuses, and what it would have made (the view) is not made.
  private roleSpawn(orderId: OrderId, callId: string, signal: AbortSignal, view: () => WallView | Promise<WallView>): { spawn: RoleTools['spawn']; renew: NonNullable<RoleTools['renew']>; end: (drop: () => void) => Promise<void> } {
    return this.homeSpawn((call) => this.roleHome(orderId, callId, call), signal, view);
  }

  // The same where the process is recorded on another home (a canary run's).
  private homeSpawn(
    homeOf: (call: { signal: AbortSignal; ended: () => boolean }) => ProcessHome,
    signal: AbortSignal,
    view: () => WallView | Promise<WallView>,
  ): { spawn: RoleTools['spawn']; renew: NonNullable<RoleTools['renew']>; end: (drop: () => void) => Promise<void> } {
    let ended = false;
    const home = homeOf({ signal, ended: () => ended });
    // A canary run's calls belong to no order: like a try-out's, their renewal has no order to write on, and the cause names the run.
    const who = {
      orderId: home.what === 'attempt' || home.what === 'role call' ? home.orderId : null,
      attemptId: home.what === 'attempt' ? home.id : null,
      tryoutId: home.what === 'try-out' ? home.id : null,
      canaryRunId: home.what === 'canary run' ? home.id : null,
    };
    return {
      renew: async (request) => {
        if (ended || signal.aborted) return { outcome: 'failed', usage: [], heldBy: null, reason: 'The call has ended.' };
        return this.renewLogin(who, () => signal, request);
      },
      spawn: async (argv, options) => {
        if (ended || signal.aborted) throw new Error(CALL_ENDED_START);
        return this.startIn(home, await view(), argv, options ?? {});
      },
      end: async (drop) => {
        ended = true;
        try {
          await this.settleChild(home);
        } finally {
          // Gone from `children` once its group is gone (settleChild), before the record of its end is written.
          if (!this.children.has(home.id)) drop();
        }
      },
    };
  }

  // The tools' `spawn` of a role that reads the project itself (the resolver,
  // the evaluator at negotiation): a read-only view of a copy of the project,
  // made at the first process and removed when the call ends.
  private projectSpawn(orderId: OrderId, callId: string, signal: AbortSignal, projectId: ProjectId, projectRoot: string, files: string): { spawn: RoleTools['spawn']; renew: NonNullable<RoleTools['renew']>; dispose: () => Promise<void> } {
    const holder = this.copyHolder(projectId, files, false, signal);
    const roles = this.roleSpawn(orderId, callId, signal, async () => this.readOnlyView(projectId, projectRoot, await holder.shown()));
    return {
      spawn: roles.spawn,
      renew: roles.renew,
      dispose: () => roles.end(holder.drop),
    };
  }

  // The `spawn` of the arbiter: its process starts in an empty directory the
  // service makes at the first process and removes with the call, and it sees
  // nothing of the project (R2: no file content reaches the arbiter).
  private emptySpawn(orderId: OrderId, callId: string, signal: AbortSignal): { spawn: ArbiterTools['spawn']; renew: NonNullable<RoleTools['renew']>; dispose: () => Promise<void> } {
    let held: WorkCopy | null = null;
    const roles = this.roleSpawn(orderId, callId, signal, () => {
      if (held === null) {
        const made = workCopyAt(this.workBase, newId('att'));
        try {
          mkdirSync(made.tree, { recursive: true, mode: 0o700 });
        } catch (error) {
          void this.dropWorkCopy(made);
          throw new Error(`the empty directory to run in could not be made: ${(error as Error).message}`);
        }
        held = made;
      }
      return this.view(held.tree, held.tree, false);
    });
    return {
      spawn: roles.spawn,
      renew: roles.renew,
      dispose: () =>
        roles.end(() => {
          if (held !== null) void this.dropWorkCopy(held);
          held = null;
        }),
    };
  }

  // The tools of a judge call on a tree: `read` and `list` of the tree, and
  // `run` behind the wall. The tree is the project itself at a review, and a
  // copy of it for a canary (`copy`); the hidden paths of the holdout checks are
  // worked out for the tree and kept from the evaluator in both. Where the runs
  // are recorded is the recorder's.
  //
  // What a command is shown as the project is what a work copy would hold, read-only
  // (a copy of the tree, made when the call first runs one): not the secrets
  // directories, the hidden paths covered by the wall, and not version control metadata (`NOT_COPIED`), from
  // which `git show` or the like would print a hidden file that is committed, and where what the evaluator wrote would reach the
  // worker. A canary's tree is such a copy already. The caller ends the call with `dispose`.
  private judgeToolsOn(input: {
    projectId: ProjectId | null;
    projectRoot: string;
    tree: string;
    copy: boolean;
    brokered: boolean;
    callId: string;
    signal: AbortSignal;
    mayRun: boolean;
    page: PageOffered | null;
    recorder: RunRecorder;
    reportUsage: JudgeTools['reportUsage'];
    label: string;
    // Where a command of the call has to wait for its turn.
    turn?: Turn;
    // Where a process of the evaluator is recorded: on the call's own row for an
    // order's call, on the run for a canary run's.
    home: (call: { signal: AbortSignal; ended: () => boolean }) => ProcessHome;
  }): JudgeTools & { roots: () => string[]; dispose: () => Promise<void> } {
    const runs = this.runnerOf({ who: 'evaluator', projectId: input.projectId, callId: input.callId, signal: () => input.signal, recorder: input.recorder, label: input.label, most: RUN_CAP, ...(input.turn ? { turn: input.turn } : {}) });
    // Where the commands and the processes of this call see the project: the tree itself where it is a copy, else a copy made now and kept for the call.
    const holder = this.copyHolder(input.projectId, input.tree, input.copy, input.signal, input.brokered);
    const shown = holder.shown;
    const roles = this.homeSpawn(input.home, input.signal, async () => this.readOnlyView(input.projectId, input.projectRoot, await shown()));
    const { projectId, projectRoot, tree } = input;
    const dirs = this.dirsAt(tree, tree !== projectRoot);
    const holdout = this.holdoutAt(projectId, [tree], tree);
    const page = input.page === null ? null : this.pageToolOn(input, input.page, holdout);
    return {
      // Where the project stood for the call, as a process of it may have named it: links resolved too.
      roots: () => [...new Set([holder.made(), tree, projectRoot].flatMap((r) => (r === null || !existsSync(r) ? [] : [r, realpathSync(r)])))],
      // The commands and the processes first: the copy they run in goes only once they are gone.
      dispose: async () => {
        await Promise.all([runs.end(), page?.end()]);
        await roles.end(holder.drop);
      },
      reportUsage: input.reportUsage,
      read: async (path) => readProjectFile(tree, path, dirs, holdout, input.brokered),
      list: async (path) => listProjectDir(tree, path, dirs, holdout),
      spawn: (argv, options) => roles.spawn(argv, options),
      renew: roles.renew,
      ...(page === null ? {} : { page: page.use }),
      run: (argv, options): Promise<RoleRun> =>
        runs.run(() => {
          if (!input.mayRun) throw new Error(RUN_NOT_ALLOWED);
          if (argv.length === 0 || argv.some((a) => typeof a !== 'string') || argv[0] === '') throw new Error(RUN_EMPTY);
          return {
            argv,
            criterionId: options?.criterionId ?? '',
            checkName: 'evaluator',
            record: { roleCallId: input.callId, argv: [...argv] },
            timeoutMs: runSeconds(options?.timeoutSeconds) * 1000,
            ...(options?.leftSeconds === undefined ? {} : { leftMs: options.leftSeconds * 1000 }),
            // As a check's command: behind the wall, the project read-only, the environment of a check.
            wrap: async () => this.wall.wrap(argv, this.readOnlyView(projectId, projectRoot, await shown()), checkEnvironment(process.env), { hosts: [], command: true }),
          };
        }),
    };
  }

  // What the evaluator is offered of the project's page: its start command and the browser. Null where the project has no
  // page, or end-to-end tests of its own among its checks, which are used then; and where nothing runs behind a wall that
  // gives a page and a browser what they need.
  private pageFor(project: { projectId: ProjectId; page: string | null }, mayRun: boolean): PageOffered | null {
    const wanted = this.pageWanted(project, mayRun);
    const browser = wanted === null ? null : this.browser();
    return wanted === null || browser === null ? null : { command: wanted, browser };
  }

  private pageWanted(project: { projectId: ProjectId; page: string | null }, mayRun: boolean): string | null {
    if (!mayRun || !project.page || this.wall.containment.mode !== 'srt') return null;
    return latestCheckSet(this.db, project.projectId)?.checks.some(isE2e) ? null : project.page;
  }

  // Whether the evaluator could open the page of a project whose rules let it; null where that is not asked of it.
  pageStanding(projectId: ProjectId): 'ready' | 'no_browser' | null {
    const mayRun = this.rules(projectId)?.acceptance.evaluatorMayRun === true;
    if (this.pageWanted(this.requireProject(projectId), mayRun) === null) return null;
    return this.browser() === null ? 'no_browser' : 'ready';
  }

  // The page of a tree in a browser, for one judge call: in a copy of its own, without what a hidden check keeps back, where
  // the page may write what it likes. All that is done there is one run of the evaluator's.
  private pageToolOn(input: Parameters<Engine['judgeToolsOn']>[0], page: PageOffered, holdout: readonly string[]): PageTool {
    const { projectId, tree, recorder, signal, label, callId } = input;
    const runId = newId('run');
    return pageTool({
      runId,
      page: page.command,
      browser: page.browser,
      dir: join(dirname(this.workBase), 'browser'),
      signal,
      now: this.now,
      wrap: async (argv, read) => {
        const inCopy = await this.copyForRun(tree, [...this.kept(projectId).dirs, ...holdout], input.brokered, signal);
        try {
          const walled = await this.wall.wrap(argv, this.view(input.projectRoot, inCopy.tree, true), checkEnvironment(process.env), { hosts: [], read, command: true });
          return { ...walled, release: () => void (walled.release(), inCopy.drop()) };
        } catch (error) {
          inCopy.drop();
          throw error;
        }
      },
      started: (process, startedAt) => {
        recorder.started({ runId, criterionId: '', checkName: 'browser', process, startedAt, roleCallId: callId, argv: ['sh', '-c', page.command] });
        this.log(`${label}: the evaluator opened the page as process ${process.pid} (${process.executable})`);
      },
      ended: (run) => recorder.ended(runId, run === null ? 'stopped' : 'completed', run, this.now()),
      left: () => {
        // Left recorded as open, so the next start tries again.
        this.log(`${label}: could not stop the page the evaluator opened`);
        this.failed({ kind: 'error.process_not_stopped', place: `command: ${label}: browser`, error: 'could not stop the page the evaluator opened', code: 'not_stopped', projectId, payload: { of: 'evaluator page', label, callId, runId } });
      },
    });
  }

  // The commands that the agent of one call has the service run: the evaluator's on a delivery, the worker's on its work
  // copy. Each runs behind a wall of its own, counts against `most`, is recorded where the recorder says, and ends with the
  // call: a command left to its own time limit would go on in a copy that is gone. `signal` is the call's own, asked for at
  // each run; there is none once the call has ended.
  private runnerOf(input: {
    who: 'evaluator' | 'worker';
    projectId: ProjectId | null;
    callId: string;
    signal: () => AbortSignal | undefined;
    recorder: RunRecorder;
    label: string;
    // What is said where the call has had all the runs it may.
    most: string;
    turn?: Turn;
  }): { run: (asked: () => AskedRun) => Promise<RoleRun>; end: () => Promise<void> } {
    const { who, recorder, label } = input;
    let started = 0;
    // Set when the call ends (`end`).
    let over = false;
    // The commands of this call in flight.
    const running = new Set<Promise<unknown>>();
    const ending = new AbortController();
    const ran = async (asked: () => AskedRun, call: AbortSignal): Promise<RoleRun> => {
      const run = asked();
      if (started >= RUNS_PER_CALL) throw new Error(input.most);
      started++;
      if (!input.turn) return made(run, call);
      return inTurn(input.turn, { ...run, ended: AbortSignal.any([call, ending.signal]) }, (timeoutMs) => made({ ...run, timeoutMs }, call));
    };
    const made = async (asked: AskedRun, call: AbortSignal): Promise<RoleRun> => {
      const { argv, criterionId, checkName, record, timeoutMs, wrap } = asked;
      const runId = newId('run');
      const startedAt = this.now();
      let walled;
      try {
        walled = await wrap();
      } catch (error) {
        throw new Error(`The command could not be started: ${(error as Error).message}`);
      }
      // Building a wall takes time: the call may have ended meanwhile.
      if (over || call.aborted) {
        walled.release();
        throw new Error(CALL_ENDED_RUN);
      }
      const result = await runCommand(walled.argv, {
        cwd: walled.cwd,
        env: walled.env,
        label: walled.label,
        timeoutMs,
        tailChars: EVALUATOR_OUTPUT_CHARS,
        signal: AbortSignal.any([call, ending.signal]),
        startedAt,
        onStart: (process) => {
          recorder.started({ runId, criterionId, checkName, process, startedAt, ...record });
          this.log(`${label}: the ${who} started ${who === 'worker' ? checkName : argv[0]} as process ${process.pid} (${process.executable})`);
        },
      }).finally(walled.release);
      if (result.kind === 'not_started') throw new Error(`The command could not be started: ${result.reason}`);
      const run: CommandRun = {
        runId,
        exitCode: result.exitCode,
        signal: result.signal,
        timedOut: result.timedOut,
        durationMs: result.durationMs,
        outputBytes: result.outputBytes,
        outputDigest: result.outputDigest,
        // The record keeps of it what it keeps of every command; the agent is shown more.
        outputTail: result.outputTail.slice(-OUTPUT_TAIL_CHARS),
      };
      if (!result.groupGone) {
        // Left recorded as open, so the next start tries again.
        this.log(`${label}: could not stop a process the ${who}'s command left running`);
        this.failed({ kind: 'error.process_not_stopped', place: `command: ${label}: ${who}`, error: `could not stop a process the ${who}'s command left running`, code: 'not_stopped', projectId: input.projectId, payload: { of: `${who} command`, label, callId: input.callId, runId } });
      } else {
        recorder.ended(runId, result.stopped ? 'stopped' : result.timedOut ? 'timed_out' : 'completed', result.stopped ? null : run, this.now());
      }
      if (result.stopped) throw new Error(over ? 'The run was stopped: the call ended while it ran.' : 'The run was stopped: the order was cancelled or the service is stopping.');
      return { runId, exitCode: run.exitCode, signal: run.signal, timedOut: run.timedOut, outputTail: result.outputTail, ...(result.outputCut ? { outputCut: true } : {}) };
    };
    return {
      run: (asked) => {
        // The tools are the call's: once it has ended or been stopped, nothing runs through them.
        const call = input.signal();
        if (over || !call || call.aborted) return Promise.reject(new Error(CALL_ENDED_RUN));
        const made = ran(asked, call);
        running.add(made);
        const forget = (): void => void running.delete(made);
        made.then(forget, forget);
        return made;
      },
      end: async () => {
        over = true;
        ending.abort();
        await Promise.allSettled([...running]);
      },
    };
  }

  // The checks the worker may have run on its work while it works: those the owner accepted, by name, and no other command
  // (design of 2026-12-27, part A). Not one that hides a path: its output could tell what it hides; nor one outside the wall. A run tells the worker
  // what the review will find and proves nothing. `files` is where the order's files are, `copy` the worker's work copy of
  // them, null for a worker that writes there itself. Null where there is no check to run.
  private workerChecks(row: OrderRow, attempt: AttemptRow, criteria: readonly Criterion[], root: string, files: string, copy: string | null): { runnable: RunnableChecks; run: (name: string) => Promise<RoleRun>; end: () => Promise<void> } | null {
    const accepted = latestCheckSet(this.db, row.projectId);
    const offered = (accepted?.checks ?? []).filter((c) => c.hidden.length === 0 && !c.outside);
    if (offered.length === 0) return null;
    const criterionOf = (name: string): string | undefined => criteria.find((c) => c.check.kind === 'command' && c.check.name === name)?.id;
    // What a check may ask git at the review, it may ask here too, but for one thing: git would print a committed file that a
    // check hides. A work copy holds no version control, so the pointer of the order's worktree is lent to it for the run.
    const hides = hiddenPathsOf(accepted).length > 0;
    const tree = orderTreeOf(this.db, row.orderId);
    const metadata = tree?.prefix === '' && !hides ? tree.gitDir : null;
    const hasGit = lstatSync(join(files, '.git'), { throwIfNoEntry: false }) !== undefined;
    const lacks = { withoutHidden: hides, withoutGit: !hides && hasGit && copy !== null && metadata === null };
    const place = copy ?? files;
    const runs = this.runnerOf({
      who: 'worker',
      projectId: row.projectId,
      callId: attempt.attemptId,
      signal: () => this.calls.only(row.orderId)?.signal,
      recorder: this.orderRecorder(row, attempt),
      label: `order ${row.orderId}`,
      most: `At most ${RUNS_PER_CALL} checks can be run in one call. Finish the work: the service runs its checks after it.`,
    });
    const once = async (name: string, ports: boolean): Promise<RoleRun> => {
      let lent: string | null = null;
      const writes = latestCheckSet(this.db, row.projectId)?.checks.find((c) => c.name === name)?.writes ?? false;
      try {
        const ran = await runs.run(() => {
          const check = offered.find((c) => c.name === name);
          if (!check) throw new Error(`There is no check "${name}" to run here. The checks are: ${offered.map((c) => c.name).join(', ')}.`);
          const refusal = notRunNow(check, latestCheckSet(this.db, row.projectId), hides);
          if (refusal !== null) throw new Error(refusal);
          return {
            argv: check.run,
            criterionId: criterionOf(name) ?? '',
            checkName: name,
            record: { roleCallId: null, argv: null, askedBy: 'worker' },
            timeoutMs: check.timeoutSeconds * 1000,
            wrap: async () => {
              if (writes) {
                const inCopy = await this.copyForRun(place, [...this.kept(row.projectId).dirs, ...this.holdoutAt(row.projectId, [place], files)], copy !== null && this.executorFor(row.projectId)?.agentTools === true, this.calls.only(row.orderId)?.signal);
                try {
                  // Git where a run in the work copy itself would have it.
                  const own = hides || (metadata === null && copy !== null) ? [] : lendGit(files, inCopy.tree);
                  const walled = await this.wall.wrap(check.run, this.view(root, inCopy.tree, true), checkEnvironment(process.env), { hosts: [], read: metadata === null ? own : [metadata], command: true, ports });
                  return { ...walled, release: () => void (walled.release(), inCopy.drop()) };
                } catch (error) {
                  inCopy.drop();
                  throw error;
                }
              }
              if (copy !== null && metadata !== null) lent = lendMetadata(files, copy);
              const kept = [...this.holdoutAt(row.projectId, [files, place], files), ...(hides && hasGit && copy === null ? [join(files, '.git')] : [])];
              return this.wall.wrap(check.run, this.view(root, place, false, kept), checkEnvironment(process.env), { hosts: [], read: metadata !== null && (copy === null || lent !== null) ? [metadata] : [], command: true, ports });
            },
          };
        });
        const note = ran.exitCode === 0 ? null : sentences(writes ? null : readOnlyNote(ran.outputTail), this.packagesNote(row.orderId, place, files));
        return note === null ? ran : { ...ran, note };
      } finally {
        if (lent !== null) takeBack(lent);
      }
    };
    // As at the review: one that failed without the ports is run with them, and that is the answer.
    const asked = async (name: string): Promise<RoleRun> => {
      const check = offered.find((c) => c.name === name);
      const without = check !== undefined && needsNoPorts(check, lastTry(this.db, row.projectId));
      const ran = await once(name, !without);
      return without && ran.exitCode !== 0 ? once(name, true) : ran;
    };
    // One after another: a check has the machine to itself, as at the review.
    let last: Promise<unknown> = Promise.resolve();
    return {
      runnable: { checks: offered.map((c) => ({ name: c.name, expected: c.expected, ofOrder: criterionOf(c.name) !== undefined })), ...lacks },
      run: (name) => {
        const next = last.then(() => asked(name));
        last = next.catch(() => undefined);
        return next;
      },
      end: runs.end,
    };
  }

  // A copy of `from` for one run of a check that writes there. What is in it afterwards is nobody's.
  private async copyForRun(from: string, hidden: readonly string[], brokered: boolean, signal: AbortSignal | undefined): Promise<{ tree: string; drop: () => void }> {
    const copy = workCopyAt(this.workBase, newId('run'));
    const drop = (): void => void this.dropWorkCopy(copy);
    try {
      await this.copyOf(from, copy, hidden, brokered, signal ?? new AbortController().signal);
    } catch (error) {
      drop();
      throw new Error(`the copy it runs in could not be made: ${(error as Error).message}`);
    }
    return { tree: copy.tree, drop };
  }

  // Where an order's review records the commands it starts: check_runs.
  private orderRecorder(row: OrderRow, attempt: AttemptRow): RunRecorder {
    return {
      started: (run) => {
        transaction(this.db, () =>
          insertCheckRun(
            this.db,
            {
              runId: run.runId,
              orderId: row.orderId,
              revision: row.revision,
              attemptId: attempt.attemptId,
              criterionId: run.criterionId,
              checkName: run.checkName,
              process: run.process,
              startedAt: run.startedAt,
              ...(run.roleCallId === null ? {} : { roleCallId: run.roleCallId }),
              ...(run.argv === null ? {} : { argv: run.argv }),
              ...(run.askedBy === undefined ? {} : { askedBy: run.askedBy }),
            },
            run.outside ? null : this.walls(),
          ),
        );
      },
      ended: (runId, outcome, result, at) => {
        transaction(this.db, () => endCheckRun(this.db, runId, outcome, result, at));
      },
    };
  }

  // --- The budget, extended by a rule ---------------------------------------------

  // Whether the budget of an agreement that is used up is raised by a rule, and
  // to what. `review` is the failed review just recorded, `sequence` its number
  // within the revision.
  private extendBudget(
    row: OrderRow,
    agreement: WorkOrder,
    grant: Authorization,
    limits: Limits,
    review: Review,
    sequence: number,
    now: string,
  ): { verdict: 'allow'; reason: string; ruleId: null; budget: Budget; rules: Rules } | { verdict: 'escalate'; reason: string; ruleId: null } {
    const rules = this.rules(row.projectId);
    const current: WorkOrder = { ...agreement, budget: agreement.budget ?? grant.limits };
    const own = new Set(ownCriteria(current).map((c) => c.id));
    const passes = (r: Review): string[] => r.criteria.filter((c) => c.result === 'pass' && own.has(c.criterionId)).map((c) => c.criterionId);
    // The review before this one, of the same order; for the first, the baseline of the revision.
    const before = this.countedReviews(row.orderId).filter((r) => r.reviewId !== review.reviewId).at(-1);
    const already = before ? passes(before) : (current.baseline?.alreadyPassing ?? []);
    const verdict = extensionVerdict({
      ...this.draftFacts(row, current),
      rules,
      wallInForce: this.wallInForce(),
      current,
      ran: limits.attemptsLeft === 0 ? 'attempts' : 'tokens',
      extended: listEvents(this.db, row.orderId).filter((e) => e.kind === 'budget_extended').length,
      review: sequence,
      gained: passes(review).filter((id) => !already.includes(id)),
      spend: this.spendFacts(row, now),
    });
    if (verdict.verdict === 'allow' && rules) return { ...verdict, rules };
    return { verdict: 'escalate', reason: verdict.reason, ruleId: null };
  }

  // --- The resolver ---------------------------------------------------------------

  private unblockIsPersons(): string {
    return this.wallInForce() ? "The unblock gate is a person's under the accepted policy. A person decides." : "The unblock gate is a person's here: no wall is in force. A person decides.";
  }

  // Whether a resolver is asked for a block the work loop stopped at, or why a
  // person is asked at once (the sentence is the one rung 4 step of the block).
  private unblockPlan(row: OrderRow, grant: Authorization): { ask: { mode: 'shadow' | 'auto'; run: number; of: number } } | { person: string } {
    const gate = this.gate(row.projectId, 'unblock');
    if (!gate) return { person: this.unblockIsPersons() };
    const executor = this.executorFor(row.projectId);
    if (!executor?.resolve) return { person: `The executor chosen for the project (${executor?.name ?? 'none'}) does not play the resolver. A person decides.` };
    const asked = this.resolverRuns(row.orderId);
    const used = summarizeUsage(listUsage(this.db, row.orderId)).byPhase.resolution.knownTokens;
    const caps = resolverCaps(gate.rules.limits, asked, used, grant.limits.maxTokens);
    return 'stop' in caps ? { person: caps.stop } : { ask: { mode: gate.mode, ...caps.ask } };
  }

  // The runs of the resolver the order has had: not the calls a restart or a quota cut off, nor one whose model was not to be had.
  private resolverRuns(orderId: string): number {
    const past = passedOver(listEvents(this.db, orderId));
    return listRoleCalls(this.db, orderId, 'resolve').filter((c) => !usesNoAttempt(c) && !past.has(c.callId)).length;
  }

  // The latest event that asked the resolver, whatever it was asked about.
  private latestAsk(orderId: string): OrderEvent | undefined {
    return listEvents(this.db, orderId)
      .filter((e) => e.kind === 'resolution_requested' || e.kind === 'clarification_requested')
      .at(-1);
  }

  // The question the resolver was asked, from the event that asked: null where
  // the latest request was about a block of the work loop.
  private clarificationAsked(orderId: string): { questionId: string; blockId: string } | null {
    const event = this.latestAsk(orderId);
    const p = event?.payload as { questionId?: unknown; blockId?: unknown } | null | undefined;
    if (!event || event.kind !== 'clarification_requested' || !p || typeof p.questionId !== 'string' || typeof p.blockId !== 'string') return null;
    return { questionId: p.questionId, blockId: p.blockId };
  }

  // What the work loop's stop looked like when the resolver was asked, from the event that asked.
  private resolutionAsked(orderId: string): ResolutionAsked | null {
    const event = this.latestAsk(orderId);
    const p = event?.payload as Partial<ResolutionAsked> | null | undefined;
    if (!event || event.kind !== 'resolution_requested' || !p || typeof p.blockId !== 'string' || (p.blockKind !== 'no_progress' && p.blockKind !== 'rounds')) return null;
    return {
      reason: event.reason ?? '',
      blockId: p.blockId,
      blockKind: p.blockKind,
      detail: p.detail ?? '',
      attempt: p.attempt ?? null,
      failed: p.failed ?? [],
      reviewId: p.reviewId ?? '',
      passed: p.passed ?? 0,
      total: p.total ?? 0,
    };
  }

  // The order waits for a person at the block the resolver was asked about,
  // with `sentence` as the one step of the last rung. Call inside transaction().
  private toPerson(row: OrderRow, asked: ResolutionAsked, sentence: string, now: string): OrderRow {
    return blockOrder(
      this.db,
      row,
      {
        kind: asked.blockKind,
        actor: REVIEWER,
        reason: asked.reason,
        step: 'execute',
        commands: ['retry', 'fail', 'cancel'],
        payload: { reviewId: asked.reviewId, passed: asked.passed, total: asked.total, failed: asked.failed },
        block: { kind: asked.blockKind, attempt: asked.attempt, step: 'execute', facts: facts(asked.detail, { criteria: asked.failed }), rung: 4, what: sentence },
      },
      now,
    );
  }

  // A running order at step `resolve`: a resolver is asked, or was when the
  // service stopped.
  private async runResolution(start: OrderRow): Promise<void> {
    const executor = this.plannerFor(start) ?? this.requireExecutor(start.projectId);
    // Authorized for another executor than the one chosen now: nothing is called.
    if (this.authorizedElsewhere(start) !== null) return;
    // What a restart left: an answer that was not applied is applied, a call
    // without one is on record as a call of unknown size and made again.
    const left = listRoleCalls(this.db, start.orderId, 'resolve').filter((c) => c.appliedAt === null);
    const answered = left.find((c) => c.response !== null);
    if (answered) {
      this.applyResolution(answered, null);
      return;
    }
    if (left.length > 0) {
      const now = this.now();
      transaction(this.db, () => {
        for (const call of left) {
          finishRoleCall(this.db, call.callId, 'interrupted', null, now);
          this.recordRoleCutShort(start, call, now);
          markRoleCallApplied(this.db, call.callId, now);
        }
      });
    }
    const row = loadOrder(this.db, start.orderId);
    if (row.revision !== start.revision || row.state !== 'running' || row.step !== 'resolve') return;
    const revision = getRevision(this.db, row.orderId, row.revision);
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    // What it is asked about: a question the worker asked, or a block the work loop stopped at.
    const clarifying = this.clarificationAsked(row.orderId);
    const question = clarifying ? getQuestion(this.db, clarifying.questionId) : undefined;
    const asked = clarifying ? null : this.resolutionAsked(row.orderId);
    const block = clarifying ? getBlock(this.db, clarifying.blockId) : asked ? getBlock(this.db, asked.blockId) : undefined;
    const category = block?.facts.category ?? null;
    const known = clarifying ? question !== undefined && (category === 'fact_about_project' || category === 'choice_within_agreement') : asked !== null;
    if (!executor.resolve || !revision || !grant || !known || !block) {
      const person = clarifying ? 'A person answers.' : 'A person decides.';
      const why = !executor.resolve
        ? `The executor chosen for the project (${executor.name}) does not play the resolver. ${person}`
        : `The resolver could not be asked: what it was to be asked about is not on record. ${person}`;
      transaction(this.db, () => {
        if (clarifying && question && block) this.questionToPerson(row, question, block, why, this.now());
        else if (asked) this.toPerson(row, asked, why, this.now());
        else blockOrder(this.db, row, { kind: 'blocked', reason: why, step: 'execute', commands: ['retry', 'fail', 'cancel'] }, this.now());
      });
      return;
    }
    // The gate is read before the call (J29), not only where the request was
    // planned: a call a restart cut short is not made again where the gate is a
    // person's now (no wall, no rules, or a policy that leaves it at person).
    const gate = this.gate(row.projectId, clarifying ? 'clarify' : 'unblock');
    if (!gate) {
      transaction(this.db, () => {
        if (clarifying && question) this.questionToPerson(row, question, block, this.clarifyIsPersons(), this.now());
        else if (asked) this.toPerson(row, asked, this.unblockIsPersons(), this.now());
      });
      return;
    }
    return this.turnsFor(executor.name).within('role call', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      // The order may have been decided while the executor was looked at.
      const fresh = loadOrder(this.db, row.orderId);
      if (fresh.stateVersion !== row.stateVersion) return;
      const project = this.requireProject(row.projectId);
      const { documents } = this.contextFor(row.projectId, filesOf(this.db, row));
      const base = this.baseRequest(row, project.root, documents);
      const kept = this.keptOf(row);
      const limits = remainingLimits(this.db, row.orderId, grant);
      const used = summarizeUsage(listUsage(this.db, row.orderId)).byPhase.resolution.knownTokens;
      const shareLeft = gate && grant.limits.maxTokens !== null ? Math.max(0, Math.floor(grant.limits.maxTokens * gate.rules.limits.resolutionShare) - used) : null;
      const remainingTokens = limits.tokensLeft === null ? null : shareLeft === null ? limits.tokensLeft : Math.min(limits.tokensLeft, shareLeft);
      const call = await this.callRole({
        row,
        executor,
        purpose: 'resolve',
        subject: block.blockId,
        make: (number, roleCallId): ResolveRequest => ({
          purpose: 'resolve',
          projectId: row.projectId,
          orderId: row.orderId,
          revision: row.revision,
          call: number,
          roleCallId,
          originalRequest: row.originalRequest,
          workOrder: { ...revision.workOrder, authorization: grant },
          block: { kind: block.kind, attempt: block.attempt, facts: block.facts, steps: block.steps },
          question: question && (category === 'fact_about_project' || category === 'choice_within_agreement') ? { question: question.text, evidence: question.evidence, category } : null,
          reviews: listReviews(this.db, row.orderId).map((r) => workerReview(r, getRevision(this.db, row.orderId, r.revision)?.workOrder.criteria ?? [], this.hides(row.projectId))),
          answers: base.answers,
          context: base.context,
          checks: base.checks,
          remainingTokens,
        }),
        tools: (callId, signal): RoleTools & { dispose: () => Promise<void> } => ({
          reportUsage: (entry) => {
            this.recordUsage(row.orderId, null, { ...entry, phase: PHASE_OF.resolve }, this.now(), callId);
          },
          read: async (path) => readProjectFile(kept.root, path, kept.dirs, kept.holdout, executor.agentTools === true),
          list: async (path) => listProjectDir(kept.root, path, kept.dirs, kept.holdout),
          ...this.projectSpawn(row.orderId, callId, signal, row.projectId, project.root, kept.root),
        }),
        invoke: (request, tools, signal) => (executor.resolve as NonNullable<ExecutorAdapter['resolve']>)(request as ResolveRequest, tools as RoleTools, signal),
        parse: (raw) => parseResolveResponse(raw, clarifying !== null),
      });
      this.applyResolution(call, row.stateVersion);
    });
  }

  // One call of a role, recorded as it goes: its row and request digest first,
  // then its validated answer and the usage that came with it. The caller applies
  // the answer. A call the service stops is not recorded: its row stays open and
  // the next start finds it cut short.
  private async callRole(input: {
    row: OrderRow;
    executor: ExecutorAdapter;
    purpose: RolePurpose;
    // For a judge call: which look it is and the effort asked for. The request counts the calls of its own look, so that nothing in it says there was another.
    look?: 1 | 2;
    effort?: string | null;
    // For a judge call that is one of two looks: the run of both (RoleCallRow.looksRun).
    looksRun?: string | null;
    subject: string | null;
    // `callId` is the ID the call is recorded under; the request carries it (roleCallId).
    make: (call: number, callId: string) => RoleRequest;
    // The tools of the call; where they hold something to give back, they have `dispose`, called when the call ends.
    tools: (callId: string, signal: AbortSignal) => (RoleTools | ArbiterTools) & { dispose?: () => void | Promise<void> };
    invoke: (request: RoleRequest, tools: RoleTools | ArbiterTools, signal: AbortSignal) => Promise<unknown>;
    parse: (raw: unknown) => RoleResponse;
  }): Promise<RoleCallRow> {
    const { row, executor, purpose } = input;
    // Nothing is recorded of a call that cannot begin any more. From here to its begin nothing waits.
    if (this.halted(row.orderId)) throw new Error(this.stopping ? 'The service is stopping.' : LEAVING);
    const earlier = listRoleCalls(this.db, row.orderId, purpose);
    const number = earlier.length + 1;
    const callId = newId('rcl');
    const look = input.look ?? 1;
    const request = input.make(earlier.filter((c) => c.look === look).length + 1, callId);
    transaction(this.db, () =>
      insertRoleCall(
        this.db,
        {
          callId,
          orderId: row.orderId,
          revision: row.revision,
          purpose,
          number,
          subject: input.subject,
          executor: executor.name,
          executorVersion: executor.version,
          model: executor.model ?? null,
          look,
          effort: input.effort ?? null,
          looksRun: input.looksRun ?? null,
          inputDigest: digestOf(JSON.stringify(request)),
          startedAt: this.now(),
        },
        { walls: this.walls(), accountFingerprint: accountOf(executor) },
      ),
    );
    const controller = this.callFor(row.orderId);
    let response: RoleResponse = { kind: 'error', message: 'The role did not answer.', retryable: false, usage: [] };
    let outcome = 'error';
    let held: { dispose?: () => void | Promise<void> } | null = null;
    let agent: ReturnType<Engine['agentBinding']> | null = null;
    const call = this.recordCall({ kind: 'role_call', id: callId, orderId: row.orderId });
    try {
      const tools = { ...input.tools(callId, controller.signal), record: call.record };
      held = tools;
      this.liftIfRetried(row.orderId);
      if (executor.agentTools) {
        const ended = (): boolean => !this.calls.underWay(row.orderId, controller) || controller.signal.aborted;
        const live = (): void => {
          const current = getOrderById(this.db, row.orderId);
          if (ended() || !current || current.state === 'closed' || current.revision !== row.revision || current.stateVersion !== row.stateVersion) throw new VigivelaError('not_authorized', CALL_ENDED_START);
        };
        agent = this.agentBinding(this.roleHome(row.orderId, callId, { signal: controller.signal, ended }), live, this.roleActions(request, tools), call.record);
      }
      const raw = await input.invoke(request, agent ? brokeredTools(tools, agent.broker) : tools, controller.signal);
      try {
        response = input.parse(raw);
        outcome = response.kind;
      } catch (error) {
        // An answer out of shape is no answer: what was wrong with it is the message.
        response = { kind: 'error', message: (error as Error).message, retryable: false, usage: [] };
        outcome = 'invalid_response';
      }
    } catch (error) {
      response = { kind: 'error', message: `The role failed: ${(error as Error).message}`, retryable: false, usage: [] };
      outcome = 'error';
    } finally {
      call.settle();
      this.calls.end(row.orderId, controller);
      if (agent) { controller.abort(); await agent.dispose(); }
      // What the role started is stopped, and what was made for it removed, before the call returns.
      await held?.dispose?.();
    }
    if (this.halted(row.orderId)) throw new Error('The service is stopping.');
    this.faultAt('role_error', row.orderId);
    const now = this.now();
    const recorded = response;
    transaction(this.db, () => {
      finishRoleCall(this.db, callId, outcome, recorded, now);
      for (const entry of recorded.usage) this.recordUsage(row.orderId, null, { ...entry, phase: PHASE_OF[purpose] }, now, callId);
    });
    const stored = getRoleCall(this.db, callId);
    if (!stored) throw new Error(`Role call ${callId} vanished.`);
    return stored;
  }

  // A call a restart found cut short was made, and what it used was never
  // reported: one record of unknown size, so that the order's total says "unknown".
  private recordRoleCutShort(row: Pick<OrderRow, 'orderId' | 'projectId'>, call: RoleCallRow, now: string): void {
    const executor = this.executorFor(row.projectId);
    this.recordUsage(
      row.orderId,
      null,
      {
        callId: `${call.executor}:${call.purpose}:${call.number}:cut-short`,
        phase: PHASE_OF[call.purpose],
        source: (executor?.name === call.executor ? executor.usageSource : undefined) ?? call.executor,
        inputTokens: null,
        outputTokens: null,
        totalTokens: null,
        models: null,
        turns: null,
        durationMs: null,
        end: 'cut_short',
      },
      now,
      call.callId,
    );
  }

  // Act on what the resolver answered, once. Only an order that is still
  // running at step `resolve`, at the state version the call started from
  // (`seen`; null after a restart), is touched: a person who decided meanwhile
  // has the last word.
  private applyResolution(call: RoleCallRow, seen: number | null): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, call.orderId);
      const response = call.response as ResolveResponse | null;
      if (!response || row.state !== 'running' || row.step !== 'resolve' || row.revision !== call.revision || (seen !== null && row.stateVersion !== seen)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      if (this.passedPlanning(row, response, 'resolve', call.callId, call.model, now)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      this.executorAnswered(row, response, now);
      const clarifying = this.clarificationAsked(row.orderId);
      if (clarifying) {
        if (call.subject === clarifying.blockId) this.applyClarification(call, row, clarifying, response, now);
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const asked = this.resolutionAsked(row.orderId);
      // An answer is for the request it answers: one left unapplied by a crash
      // must not act on a later request of the same order.
      if (asked && call.subject !== asked.blockId) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const block = asked ? getBlock(this.db, asked.blockId) : undefined;
      const rules = this.rules(row.projectId);
      const gate = this.gate(row.projectId, 'unblock');
      if (!asked || !block) {
        blockOrder(this.db, row, { kind: 'blocked', reason: 'The resolver answered, but what it was asked about is not on record. A person decides.', step: 'execute', commands: ['retry', 'fail', 'cancel'] }, now);
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      // The gate is read again: the owner may have accepted another policy, or the wall may be gone.
      if (!gate || !rules) {
        this.toPerson(row, asked, this.unblockIsPersons(), now);
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      // With unblock at auto the resolver's answer decides: at the limit of a subscription it is asked again after it.
      if (gate.mode === 'auto' && this.roleAtLimit(row, call, 'The resolver', 'resolve', asked.attempt, now)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const decider = roleActor('resolve', call.executor, call.model);
      const conclude = (verdict: 'allow' | 'escalate', reason: string, stateVersion: number | null): void =>
        insertSystemDecision(this.db, {
          decisionId: newId('sdc'),
          projectId: row.projectId,
          orderId: row.orderId,
          revision: row.revision,
          gate: 'unblock',
          mode: gate.mode,
          decider,
          verdict,
          reason,
          policyDigest: gate.rules.digest,
          ruleId: null,
          stateVersion,
          decidedAt: now,
          callId: call.callId,
          inputDigest: call.inputDigest,
        });
      const approach = (text: string): string => `The resolver gave an approach inside the agreement: ${text.slice(0, 300)}`;
      const options = (list: readonly string[]): string => (list.length > 0 ? ` Options it sees: ${list.map((o, i) => `(${i + 1}) ${o}`).join(' ')}` : '');
      // What a person is told, and what is concluded, where the resolver gives no way forward.
      const noWay = (): string => {
        switch (response.kind) {
          case 'impossible':
            return `The resolver found no way inside the agreement: ${response.reason}${options(response.options)}`;
          case 'unavailable':
            return `The resolver could not be asked (${response.reason}: ${response.detail}). A person decides.`;
          case 'error':
            return `The resolver gave no usable answer (${response.message}). A person decides.`;
          case 'answer':
            return 'The resolver gave no usable answer (it answered a question nobody asked). A person decides.';
          case 'change':
            return `The resolver proposed a change to the agreement: ${response.reason}`;
          case 'approach':
            return approach(response.approach);
        }
      };
      if (gate.mode === 'shadow') {
        // Beside the person: the order takes the course it takes at `person`,
        // and nothing the resolver said reaches the block, the event or the pending decision.
        const blocked = this.toPerson(row, asked, 'A person decides.', now);
        this.holdBlock(row, 'execute', asked.attempt, response, now);
        conclude(response.kind === 'approach' ? 'allow' : 'escalate', noWay(), blocked.stateVersion);
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      switch (response.kind) {
        case 'approach': {
          addBlockStep(this.db, block, 2, 'The resolver gave an approach inside the agreement; the next attempt is handed it.', now);
          conclude('allow', approach(response.approach), null);
          const limits = grant ? remainingLimits(this.db, row.orderId, grant) : null;
          if (!grant) {
            blockOrder(this.db, row, { kind: 'not_authorized', actor: decider, reason: `The grant for revision ${row.revision} was revoked.`, step: 'execute', commands: ['fail', 'cancel'] }, now);
          } else if (limits?.exhausted) {
            blockOrder(
              this.db,
              row,
              { kind: 'limit_reached', actor: decider, reason: `${asked.reason}. ${limits.exhausted}`, step: 'execute', commands: limitCommands(limits), block: limitsBlock(limits, asked.failed) },
              now,
            );
          } else {
            transition(
              this.db,
              {
                orderId: row.orderId,
                expectedVersion: row.stateVersion,
                from: ['running'],
                to: 'queued',
                kind: 'resolved',
                actor: decider,
                reason: asked.reason,
                payload: { callId: call.callId, blockId: block.blockId, approach: response.approach, evidence: response.evidence, reviews: listReviews(this.db, row.orderId).length },
                step: 'execute',
              },
              now,
            );
          }
          break;
        }
        case 'change': {
          const { proposed, changed, resolved } = this.readProposal(row, this.contextFor(row.projectId, filesOf(this.db, row)).versions, response.proposal);
          if (changed.length === 0) {
            const sentence = 'The resolver proposed a change that alters nothing of the agreement. A person decides.';
            const blocked = this.toPerson(row, asked, sentence, now);
            conclude('escalate', sentence, blocked.stateVersion);
            break;
          }
          addBlockStep(this.db, block, 2, `The resolver proposed a change to the agreement (${changed.join(', ')}): ${response.reason}`, now);
          // The change gate decides it like any other change, and records its own conclusion.
          const candidate = listAttempts(this.db, row.orderId, row.revision, 'execute').at(-1);
          this.proposeChange(row, { attemptId: candidate?.attemptId ?? call.callId, label: 'the resolver', actor: decider }, proposed, changed, response.reason, now, resolved.problems, resolved.notes);
          break;
        }
        case 'impossible': {
          const sentence = noWay();
          addBlockStep(this.db, block, 2, sentence, now);
          const blocked = this.toPerson(row, asked, 'A person decides.', now);
          conclude('escalate', sentence, blocked.stateVersion);
          break;
        }
        default: {
          const sentence = noWay();
          const blocked = this.toPerson(row, asked, sentence, now);
          this.holdBlock(row, 'execute', asked.attempt, response, now);
          conclude('escalate', sentence, blocked.stateVersion);
        }
      }
      markRoleCallApplied(this.db, call.callId, now);
    });
  }

  // Act on what the resolver answered to a question, once. Call inside
  // transaction(), with the order running at step `resolve`.
  private applyClarification(call: RoleCallRow, row: OrderRow, clarifying: { questionId: string; blockId: string }, response: ResolveResponse, now: string): void {
    const question = getQuestion(this.db, clarifying.questionId);
    const block = getBlock(this.db, clarifying.blockId);
    if (!question || !block) {
      blockOrder(this.db, row, { kind: 'blocked', reason: 'The resolver answered, but what it was asked about is not on record. A person answers.', step: 'execute', commands: ['retry', 'fail', 'cancel'] }, now);
      return;
    }
    const gate = this.gate(row.projectId, 'clarify');
    // The gate is read again: the owner may have accepted another policy, or the wall may be gone.
    if (!gate) {
      this.questionToPerson(row, question, block, this.clarifyIsPersons(), now);
      return;
    }
    // With clarify at auto the resolver's answer is given to the worker: at the limit of a subscription it is asked again after it.
    if (gate.mode === 'auto' && this.roleAtLimit(row, call, 'The resolver', 'resolve', block.attempt, now)) return;
    const decider = roleActor('resolve', call.executor, call.model);
    const conclude = (verdict: 'allow' | 'escalate', reason: string, stateVersion: number | null): void =>
      insertSystemDecision(this.db, {
        decisionId: newId('sdc'),
        projectId: row.projectId,
        orderId: row.orderId,
        revision: row.revision,
        gate: 'clarify',
        mode: gate.mode,
        decider,
        verdict,
        reason,
        policyDigest: gate.rules.digest,
        ruleId: null,
        stateVersion,
        decidedAt: now,
        callId: call.callId,
        inputDigest: call.inputDigest,
      });
    // Why a person answers where the resolver gave no answer, as the block's last step.
    const noAnswer = (): string => {
      switch (response.kind) {
        case 'answer':
          return `The resolver answered the question: ${response.answer.slice(0, 300)}`;
        case 'impossible':
          return `The resolver could not answer it: ${response.reason} A person answers.`;
        case 'approach':
          return 'The resolver could not answer it: it gave an approach, which is not an answer. A person answers.';
        case 'change':
          return `The resolver proposed a change to the agreement: ${response.reason}`;
        case 'unavailable':
          return `The resolver could not be asked (${response.reason}: ${response.detail}). A person answers.`;
        case 'error':
          return `The resolver gave no usable answer (${response.message}). A person answers.`;
      }
    };
    if (gate.mode === 'shadow') {
      // Beside the person: the question waits as it does at `person`, and nothing the resolver said is shown or given to the worker.
      const waiting = this.questionToPerson(row, question, block, 'A person answers.', now);
      if (response.kind === 'answer') recordShadowAnswer(this.db, question.questionId, response.answer, decider, response.assumed, response.evidence);
      conclude(response.kind === 'answer' ? 'allow' : 'escalate', noAnswer(), waiting.stateVersion);
      return;
    }
    if (response.kind === 'answer') {
      const sentence = response.assumed ? 'The resolver took a default the project does not settle; it is reported as an assumption.' : 'The resolver answered from the project.';
      answerQuestionAsResolver(this.db, question.questionId, response.answer, decider, response.assumed, response.evidence, now);
      conclude('allow', noAnswer(), null);
      endBlocks(this.db, row.orderId, (b) => b.blockId === block.blockId, { ending: 'recovered', by: decider, what: sentence }, now);
      const grant = activeAuthorization(this.db, row.orderId, row.revision);
      const limits = grant ? remainingLimits(this.db, row.orderId, grant) : null;
      if (!grant) {
        blockOrder(this.db, row, { kind: 'not_authorized', actor: decider, reason: `The grant for revision ${row.revision} was revoked.`, step: 'execute', commands: ['fail', 'cancel'] }, now);
      } else if (limits?.exhausted) {
        blockOrder(
          this.db,
          row,
          { kind: 'limit_reached', actor: decider, reason: `The question was answered. ${limits.exhausted}`, step: 'execute', commands: limitCommands(limits), block: limitsBlock(limits, []) },
          now,
        );
      } else {
        // As a person's reply answers it.
        transition(
          this.db,
          { orderId: row.orderId, expectedVersion: row.stateVersion, from: ['running'], to: 'queued', kind: 'clarification', actor: decider, payload: { questionId: question.questionId, callId: call.callId }, step: 'execute' },
          now,
        );
      }
      return;
    }
    if (response.kind === 'change') {
      const { proposed, changed, resolved } = this.readProposal(row, this.contextFor(row.projectId, filesOf(this.db, row)).versions, response.proposal);
      if (changed.length === 0) {
        const sentence = 'The resolver proposed a change that alters nothing of the agreement. A person answers.';
        const waiting = this.questionToPerson(row, question, block, sentence, now);
        conclude('escalate', sentence, waiting.stateVersion);
        return;
      }
      addBlockStep(this.db, block, 2, `The resolver proposed a change to the agreement (${changed.join(', ')}): ${response.reason}`, now);
      // The question is closed with the note that a change was proposed instead of an answer.
      answerQuestion(this.db, question.questionId, 'No answer was given: the resolver proposed a change to the agreement instead.', decider, now);
      const candidate = listAttempts(this.db, row.orderId, row.revision, 'execute').at(-1);
      this.proposeChange(row, { attemptId: candidate?.attemptId ?? call.callId, label: 'the resolver', actor: decider }, proposed, changed, response.reason, now, resolved.problems, resolved.notes);
      // Admitted by rule, the work goes on and nobody is left to end the block.
      if (loadOrder(this.db, row.orderId).state === 'queued') {
        endBlocks(this.db, row.orderId, (b) => b.blockId === block.blockId, { ending: 'recovered', by: decider, what: 'The change was admitted; the work goes on.' }, now);
      }
      return;
    }
    // Every other answer: the question waits for a person, who answers it as at `person`.
    const sentence = noAnswer();
    const waiting = this.questionToPerson(row, question, block, sentence, now);
    conclude('escalate', sentence, waiting.stateVersion);
  }

  // --- The arbiter at the change gate ---------------------------------------------

  // The change the arbiter was asked about, from the event that asked, as the
  // proposal it was made as.
  private arbitrationAsked(row: OrderRow): ChangeProposal | null {
    const event = listEvents(this.db, row.orderId)
      .filter((e) => e.kind === 'arbitration_requested')
      .at(-1);
    const p = event?.payload as { attemptId?: unknown; label?: unknown; actor?: unknown; revision?: unknown; changed?: unknown; problems?: unknown; notes?: unknown; kept?: unknown } | null | undefined;
    if (!event || !p || typeof p.attemptId !== 'string' || typeof p.label !== 'string' || typeof p.actor !== 'string' || typeof p.revision !== 'number' || !Array.isArray(p.changed)) return null;
    const draft = getRevision(this.db, row.orderId, p.revision)?.workOrder;
    if (!draft) return null;
    const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);
    return {
      source: { attemptId: p.attemptId, label: p.label, actor: p.actor },
      next: p.revision,
      draft,
      changed: strings(p.changed) as WorkOrderField[],
      reason: event.reason ?? '',
      problems: strings(p.problems),
      notes: strings(p.notes),
      kept: strings(p.kept) as WorkOrderField[],
    };
  }

  // A running order at step `arbitrate`: the arbiter is asked, or was when the
  // service stopped.
  private async runArbitration(start: OrderRow): Promise<void> {
    const executor = this.plannerFor(start) ?? this.requireExecutor(start.projectId);
    // Authorized for another executor than the one chosen now: nothing is called.
    if (this.authorizedElsewhere(start) !== null) return;
    // What a restart left: an answer that was not applied is applied, a call
    // without one is on record as a call of unknown size and made again.
    const left = listRoleCalls(this.db, start.orderId, 'arbitrate').filter((c) => c.appliedAt === null);
    const answered = left.find((c) => c.response !== null);
    if (answered) {
      this.applyArbitration(answered, null);
      return;
    }
    if (left.length > 0) {
      const now = this.now();
      transaction(this.db, () => {
        for (const call of left) {
          finishRoleCall(this.db, call.callId, 'interrupted', null, now);
          this.recordRoleCutShort(start, call, now);
          markRoleCallApplied(this.db, call.callId, now);
        }
      });
    }
    const row = loadOrder(this.db, start.orderId);
    if (row.revision !== start.revision || row.state !== 'running' || row.step !== 'arbitrate') return;
    const proposal = this.arbitrationAsked(row);
    const current = getRevision(this.db, row.orderId, row.revision)?.workOrder;
    if (!proposal || !current) {
      transaction(this.db, () => this.arbitrationNotOnRecord(row, 'The arbiter is to be asked about a change, but it is not on record.', this.now()));
      return;
    }
    const gate = this.gateOf(row, 'change');
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    const unasked = !executor.arbitrate ? arbiterNotPlayed(executor.name) : !grant || remainingLimits(this.db, row.orderId, grant).tokensLeft === 0 ? ARBITER_NO_TOKENS : null;
    if (!gate || unasked !== null) {
      transaction(this.db, () => this.settleArbitration(row, proposal, { verdict: 'escalate', sentence: unasked ?? '' }, null, this.now()));
      return;
    }
    return this.turnsFor(executor.name).within('role call', row.orderId, row.orderId, async () => {
      await this.prepared(executor);
      // The order may have been decided while the executor was looked at.
      const fresh = loadOrder(this.db, row.orderId);
      if (fresh.stateVersion !== row.stateVersion) return;
      const events = listEvents(this.db, row.orderId);
      const attempt = listAttempts(this.db, row.orderId, row.revision, 'execute').at(-1);
      // Which paths an output names is told on, so it is read as the worker may know it.
      const failed = (this.lastReview(row)?.criteria ?? []).filter((c) => c.result === 'fail').map((c) => workerCriterion(c, current.criteria.find((x) => x.id === c.criterionId), this.hides(row.projectId)));
      const call = await this.callRole({
        row,
        executor,
        purpose: 'arbitrate',
        subject: String(proposal.next),
        make: (number, roleCallId): ArbitrateRequest =>
          arbiterRequest({
            order: { projectId: row.projectId, orderId: row.orderId, revision: row.revision, originalRequest: row.originalRequest },
            call: number,
            roleCallId,
            gate: 'change',
            rules: gate.rules,
            current,
            proposed: proposal.draft,
            facts: {
              leftOut: (attempt?.import?.leftOut ?? []).map((c) => ({ path: c.path, reason: c.reason })),
              failedCriteria: failed.map((c) => c.criterionId),
              failures: failed.flatMap((c) => [c.evidence?.observed ?? '', ...(c.evidence?.runs ?? []).map((run) => run.outputTail)]),
              knownTokens: summarizeUsage(listUsage(this.db, row.orderId)).knownTokens,
              attempts: attemptsUsed(this.db, row.orderId),
              widenings: events.filter((e) => e.kind === 'change_admitted').length,
              requests: events.filter((e) => CHANGE_REQUESTS.includes(e.kind)).length,
            },
          }),
        tools: (callId, signal): ArbiterTools & { dispose: () => Promise<void> } => ({
          reportUsage: (entry) => {
            this.recordUsage(row.orderId, null, { ...entry, phase: PHASE_OF.arbitrate }, this.now(), callId);
          },
          ...this.emptySpawn(row.orderId, callId, signal),
        }),
        invoke: (request, tools, signal) => (executor.arbitrate as NonNullable<ExecutorAdapter['arbitrate']>)(request as ArbitrateRequest, tools, signal),
        parse: (raw) => parseArbitrateResponse(raw),
      });
      this.applyArbitration(call, row.stateVersion);
    });
  }

  // What the change the arbiter was asked about is not on record: a person decides.
  private arbitrationNotOnRecord(row: OrderRow, reason: string, now: string): void {
    blockOrder(this.db, row, { kind: 'blocked', reason: `${reason} A person decides.`, step: 'execute', commands: ['retry', 'fail', 'cancel'] }, now);
  }

  // Act on what the arbiter answered, once. Only an order that is still
  // running at step `arbitrate`, at the state version the call started from
  // (`seen`; null after a restart), is touched: a person who decided meanwhile
  // has the last word. An answer is for the change it was asked about.
  private applyArbitration(call: RoleCallRow, seen: number | null): void {
    const now = this.now();
    transaction(this.db, () => {
      const row = loadOrder(this.db, call.orderId);
      const response = call.response as ArbitrateResponse | null;
      if (!response || row.state !== 'running' || row.step !== 'arbitrate' || row.revision !== call.revision || (seen !== null && row.stateVersion !== seen)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      const proposal = this.arbitrationAsked(row);
      if (proposal && call.subject !== String(proposal.next)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      if (this.passedPlanning(row, response, 'arbitrate', call.callId, call.model, now)) {
        markRoleCallApplied(this.db, call.callId, now);
        return;
      }
      this.executorAnswered(row, response, now);
      if (!proposal) this.arbitrationNotOnRecord(row, 'The arbiter answered, but the change it was asked about is not on record.', now);
      else if (!this.arbiterAtLimit(row, proposal, call, now)) this.settleArbitration(row, proposal, arbiterConclusion(response, proposal.changed), call, now);
      markRoleCallApplied(this.db, call.callId, now);
    });
  }

  // Where the arbiter's answer decides (the change gate at auto, the rules allow the change and ask the arbiter), a call
  // the limit of a subscription refused is made again after it. Call inside transaction().
  private arbiterAtLimit(row: OrderRow, proposal: ChangeProposal, call: RoleCallRow, now: string): boolean {
    const { gate, verdict } = this.ruleVerdict(row, proposal);
    return gate?.mode === 'auto' && verdict?.verdict === 'allow' && gate.rules.change.arbiter === true && this.roleAtLimit(row, call, 'The arbiter', 'arbitrate', null, now);
  }

  // What the arbiter concluded (or, with no call, why it was not asked) is
  // applied under the rules as they stand now: the gate is read again, and the
  // rules' own verdict must still be `allow`, or the rules alone settle it.
  // Call inside transaction().
  private settleArbitration(row: OrderRow, proposal: ChangeProposal, outcome: ArbiterConclusion, call: RoleCallRow | null, now: string): void {
    const { gate, verdict } = this.ruleVerdict(row, proposal);
    if (!gate || verdict?.verdict !== 'allow' || !gate.rules.change.arbiter || (!call && gate.mode === 'shadow')) {
      this.settleByRules(row, proposal, gate, verdict, now);
      return;
    }
    const by = call ? { call } : null;
    const decider = call ? roleActor('arbitrate', call.executor, call.model) : 'rule';
    const concluded = (kind: Concluded['verdict'], reason: string, stateVersion: number | null): void =>
      this.conclude(row, proposal.next, 'change', gate.mode, { verdict: kind, reason, ruleId: verdict.ruleId }, gate.rules, stateVersion, now, call ? { callId: call.callId, inputDigest: call.inputDigest } : null, decider);
    if (gate.mode === 'shadow') {
      // Beside the person: the order takes the course it takes at `person`, and
      // nothing the arbiter said reaches the detail, the events or the pending decision.
      this.askPersonAboutChange(row, proposal, [], gate, { verdict: outcome.verdict, reason: outcome.verdict === 'allow' ? `${verdict.reason} ${outcome.sentence}` : outcome.sentence, ruleId: verdict.ruleId }, now, by);
      return;
    }
    switch (outcome.verdict) {
      case 'allow': {
        if (!this.executorFor(row.projectId)) break;
        const reason = this.admitChange(row, proposal, gate.rules, verdict, ` ${outcome.sentence}`, now, call?.callId ?? null);
        concluded('allow', reason, null);
        this.log(`order ${row.orderId}: ${proposal.source.label} proposed revision ${proposal.next} (${proposal.changed.join(', ')}), which the rules and the arbiter allow`);
        return;
      }
      case 'deny': {
        concluded('deny', outcome.sentence, null);
        this.denyChange(row, proposal, outcome.sentence, decider, call?.callId ?? null, now);
        return;
      }
      case 'escalate':
        break;
    }
    if (this.refusesChange(gate, verdict)) {
      concluded('deny', outcome.sentence, null);
      this.denyChange(row, proposal, `The change to the agreement was refused. ${outcome.sentence} ${INSIDE_THE_AGREEMENT}`.replace(/ {2,}/g, ' '), decider, call?.callId ?? null, now);
      return;
    }
    this.askPersonAboutChange(row, proposal, outcome.sentence === '' ? [] : [outcome.sentence], gate, { verdict: 'escalate', reason: outcome.sentence, ruleId: verdict.ruleId }, now, by);
  }

  // The command criteria of a review: those behind the wall, and once nothing that a program can check speaks against the
  // result, those outside it. Null when the run was stopped.
  private async runChecksOfReview(row: OrderRow, attempt: AttemptRow, root: string, criteria: readonly Criterion[]): Promise<Map<string, CommandVerdict> | null> {
    const commands = criteria.filter((c) => c.check.kind === 'command');
    const outside = commands.filter((c) => c.check.kind === 'command' && c.check.outside);
    const behind = commands.filter((c) => !outside.includes(c));
    const verdicts = behind.length > 0 ? await this.runCommandChecks(row, attempt, root, behind) : new Map<string, CommandVerdict>();
    if (verdicts === null || outside.length === 0) return verdicts;
    const soFar = reviewCriteria(root, criteria.filter((c) => !outside.includes(c)), this.now(), verdicts, null, hiddenPathsOf(latestCheckSet(this.db, row.projectId)));
    const inTurn = soFar.criteria.every((c) => c.result === 'pass' || c.result === 'pending');
    const more = await this.runCommandChecks(row, attempt, root, outside, inTurn ? this.outsideTurn(row, root) : null);
    return more && new Map([...verdicts, ...more]);
  }

  private outsideTurn(row: OrderRow, root: string): OutsideTurn {
    const tree = orderTreeOf(this.db, row.orderId);
    const earlier = listReviews(this.db, row.orderId).flatMap((r) => r.criteria);
    return {
      unseen: (criterionId, check) => this.changedOf(row, root, criterionId, check),
      failedBefore: (criterionId) => earlier.some((c) => c.criterionId === criterionId && c.result === 'fail'),
      before: tree === undefined ? null : (signal) => this.beforeOrder(row, tree, signal),
    };
  }

  // The files as they were before the order, for one run of a command.
  private async beforeOrder(row: OrderRow, tree: OrderTreeRow, signal: AbortSignal): Promise<{ files: string; drop: () => Promise<unknown> }> {
    const root = this.requireProject(row.projectId).root;
    const name = newId('try');
    const copy = workCopyAt(this.workBase, name);
    try {
      mkdirSync(copy.dir, { recursive: true, mode: 0o700 });
      noteTrying({ dir: copy.dir, root });
      const { files, drop } = await this.trees.aside(root, { gitDir: tree.gitDir, prefix: tree.prefix, commit: tree.base }, copy.tree, () => signal.throwIfAborted());
      return { files, drop: () => drop().then(() => this.dropWorkCopy(copy)) };
    } catch (error) {
      await this.dropWorkCopy(copy);
      throw error;
    }
  }

  // Run the command criteria of a review. Each check runs once (twice when it
  // is marked unstable or failed), never again until it passes, and once however many
  // criteria name it: they share its verdict. Every run is recorded when it
  // starts and when it ends. Returns null when the run was stopped: the order
  // was cancelled or revoked, or the service is stopping.
  private async runCommandChecks(row: OrderRow, attempt: AttemptRow, root: string, criteria: readonly Criterion[], outside: OutsideTurn | null = null): Promise<Map<string, CommandVerdict> | null> {
    const controller = this.callFor(row.orderId);
    try {
      // A check may ask git, as it can in the project itself: a worktree's own metadata lies in the repository it was made from.
      const tree = orderTreeOf(this.db, row.orderId);
      const git = tree?.prefix === '' ? [tree.gitDir] : [];
      return await this.commandChecksOn({ projectId: row.projectId, projectRoot: this.requireProject(row.projectId).root, source: root, read: git, about: () => this.packagesNote(row.orderId, root, root), criteria, outside, signal: controller.signal, recorder: this.orderRecorder(row, attempt), label: `order ${row.orderId}` });
    } finally {
      this.calls.end(row.orderId, controller);
    }
  }

  // Try the commands the owner said yes to (trying.ts), each in what an order placed now would be given: the files of
  // `start` with what git ignores beside them, or a copy of the project where its orders write into it (null).
  tryChecks(projectId: ProjectId, commands: readonly FoundCheck[], start: OrdersStart | null, wall: Pick<Machine, 'shown' | 'bySetup'>, onStart?: (tryId: string) => void, save?: TryAsk['save']): ChecksTried {
    this.refuseLeaving(projectId);
    if (!this.wallInForce()) throw new VigivelaError('invalid_request', `Nothing was tried: a command of the project runs behind a wall only, and none is in force${this.wall.containment.detail ? ` (${this.wall.containment.detail})` : ''}. To set one up: vigivela setup.`);
    const { root } = this.requireProject(projectId);
    const limitMs = testTimes(process.env).try_limit_ms;
    return this.checkTrying.begin(
      { projectId, commands, machine: { ...wall, path: process.env.PATH ?? '', home: process.env.HOME ?? homedir(), hidden: this.serviceDirs }, save },
      { place: (tryId, signal) => this.placeToTry(projectId, root, start, tryId, signal), now: this.now, log: this.log, keep: (tried) => keepTry(this.db, commands.every((c) => c.outside) ? withEarlier(tried, lastTry(this.db, projectId)) : tried), portsCost: process.platform === 'darwin' && this.wall.containment.mode === 'srt' && process.env.VIGIVELA_WALL_PORTS !== 'usual', ...(limitMs === undefined ? {} : { limitMs, outsideLimitMs: limitMs }) },
      onStart,
    );
  }

  triedChecks(projectId: ProjectId, tryId: string): ChecksTried {
    return this.checkTrying.show(projectId, tryId);
  }

  stopTrying(projectId: ProjectId, tryId: string): Promise<ChecksTried> {
    return this.checkTrying.stop(projectId, tryId);
  }

  private async placeToTry(projectId: ProjectId, root: string, start: OrdersStart | null, tryId: string, signal: AbortSignal): Promise<TryPlace> {
    const copy = workCopyAt(this.workBase, tryId);
    let files = copy.tree;
    let dropTree = (): Promise<unknown> => Promise.resolve();
    try {
      if (start === null) await this.copyOf(root, copy, this.kept(projectId).dirs, false, signal);
      else {
        mkdirSync(copy.dir, { recursive: true, mode: 0o700 });
        noteTrying({ dir: copy.dir, root });
        ({ files, drop: dropTree } = await this.trees.aside(root, start, copy.tree, () => signal.throwIfAborted()));
      }
    } catch (error) {
      await this.dropWorkCopy(copy);
      throw signal.aborted ? new Error('It was stopped.') : new Error(`The files the commands run in could not be made ready: ${(error as Error).message}`);
    }
    return {
      dir: copy.dir,
      root,
      stale: staleIn(locksIn(files), files),
      run: (command, options) => this.runWalled(command, { projectId, projectRoot: root, source: files, read: start?.prefix === '' ? [start.gitDir] : [], signal, ...options }),
      outside: (command, options) => this.runOutside(command, { projectId, projectRoot: root, source: files, signal, runId: tryId, ...options }),
      drop: () => dropTree().then(() => this.dropWorkCopy(copy)),
    };
  }

  // One command of the project behind the wall. What may run is decided by the caller: this only runs it. The project is
  // read-only there: a check reads the candidate and writes only to its own scratch space. One that `writes` has a copy
  // of the candidate for this run alone. Null when the run was stopped before the command began.
  private async runWalled(
    run: readonly string[],
    { projectId, projectRoot, source, read = [], writes, ports, timeoutMs, signal, startedAt, onStart }: { projectId: ProjectId; projectRoot: string; source: string; read?: readonly string[]; writes: boolean; ports: boolean; timeoutMs: number; signal: AbortSignal; startedAt: string; onStart: (record: ProcessRecord) => void },
  ): Promise<CommandResult | null> {
    let walled;
    let drop = (): void => {};
    try {
      const beside = [...read];
      let shown = source;
      if (writes) {
        const inCopy = await this.copyForRun(source, this.kept(projectId).dirs, false, signal);
        drop = inCopy.drop;
        beside.push(...lendGit(source, inCopy.tree));
        shown = inCopy.tree;
      }
      walled = await this.wall.wrap(run, this.view(projectRoot, shown, writes), checkEnvironment(process.env), { hosts: [], read: beside, command: true, ports });
    } catch (error) {
      drop();
      return signal.aborted || this.stopping ? null : { kind: 'not_started', reason: (error as Error).message };
    }
    const { release } = walled;
    // Whether it ran or could not start: what the wall set up for it goes.
    return runCommand(walled.argv, { cwd: walled.cwd, env: walled.env, label: walled.label, timeoutMs, signal, startedAt, onStart }).finally(() => {
      release();
      drop();
    });
  }

  // One accepted check of the project outside the wall (outside.ts), in a copy of the candidate for this run alone. What may
  // run, and when, is decided by the caller. What it printed is given back without the secrets that are known here: it goes
  // on record and to a model. Null when the run was stopped before the command began.
  private async runOutside(
    run: readonly string[],
    { projectId, projectRoot, source, timeoutMs, signal, runId, startedAt, onStart }: { projectId: ProjectId; projectRoot: string; source: string; timeoutMs: number; signal: AbortSignal; runId: string; startedAt: string; onStart: (record: ProcessRecord) => void },
  ): Promise<CommandResult | null> {
    let drop = (): void => {};
    const once = async (): Promise<CommandResult> => {
      let env;
      let argv;
      let cwd;
      let known;
      try {
        env = await loginEnvironment({ shell: loginShell(process.env), env: process.env, signal });
        known = [...variableValues(env, 'your login shell'), ...(await knownSecrets(projectRoot, dirname(this.workBase)))];
        const [name = '', ...rest] = run;
        const program = name.includes('/') ? name : findProgram(name, env.PATH);
        if (program === null) throw new Error(`${name} is not on the PATH of your login shell.`);
        argv = [program, ...rest];
        const inCopy = await this.copyForRun(source, this.kept(projectId).dirs, false, signal);
        drop = inCopy.drop;
        lendGit(source, inCopy.tree);
        cwd = inCopy.tree;
      } catch (error) {
        return { kind: 'not_started', reason: (error as Error).message };
      }
      // Twice what is kept, so that a secret at the cut is whole when it is looked for.
      const result = await runCommand(argv, { cwd, env: outsideEnvironment(env, runId), label: run[0], timeoutMs, tailChars: 2 * OUTPUT_TAIL_CHARS, signal, startedAt, onStart });
      // What left the group of the command is known by its mark.
      const gone = await stopMarked(runId);
      return result.kind === 'ended' ? { ...result, groupGone: result.groupGone && gone, outputTail: withoutSecrets(result.outputTail, known).slice(-OUTPUT_TAIL_CHARS) } : result;
    };
    try {
      // One at a time on this machine, of whatever project: such tests use the same ports and the same database each time.
      const result = await this.outsideLine.within('outside', once, signal);
      return result.kind === 'not_started' && (signal.aborted || this.stopping) ? null : result;
    } catch (error) {
      if (signal.aborted || this.stopping) return null;
      throw error;
    } finally {
      drop();
    }
  }

  // The commands of a set of criteria, run behind the wall with `source` shown
  // as the project (the project itself, an order's worktree, or a copy of the
  // project for a canary), read-only, and `read` beside it. A check outside the
  // wall runs only where `outside` says that its turn has come.
  private async commandChecksOn(input: {
    projectId: ProjectId;
    projectRoot: string;
    source: string;
    read?: readonly string[];
    // What there is to say of the packages beside a check that failed.
    about?: () => string | null;
    criteria: readonly Criterion[];
    outside?: OutsideTurn | null;
    signal: AbortSignal;
    recorder: RunRecorder;
    label: string;
  }): Promise<Map<string, CommandVerdict> | null> {
    const { criteria, recorder, label } = input;
    const verdicts = new Map<string, CommandVerdict>();
    // By check name: within a revision a name stands for one definition.
    const ran = new Map<string, CommandVerdict>();
    for (const criterion of criteria) {
      const check = criterion.check;
      if (check.kind !== 'command') continue;
      const turn = check.outside ? (input.outside ?? null) : null;
      if (check.outside && turn === null) {
        verdicts.set(criterion.id, laterVerdict(check, this.now()));
        continue;
      }
      const shared = ran.get(check.name);
      if (shared) {
        verdicts.set(criterion.id, shared);
        this.log(`${label}: criterion ${criterion.id}: uses the run of ${check.name} made for another criterion`);
        continue;
      }
      const unseen = turn?.unseen(criterion.id, check) ?? null;
      if (unseen !== null) {
        this.log(`${label}: criterion ${criterion.id}: ${check.name} was not run: the order changed what it runs`);
        verdicts.set(criterion.id, changedVerdict(check, unseen, this.now()));
        continue;
      }
      const runs: CommandRun[] = [];
      let problem: string | null = null;
      let writes = false;
      // Of a run that could read a hidden file nothing is told that its output says.
      const hides = hiddenPathsOf(latestCheckSet(this.db, input.projectId)).length > 0;
      // Refused before any run: the refusal is this criterion's own, and a later one that names the check asks again.
      let refused = false;
      const last = lastTry(this.db, input.projectId);
      const withoutPorts = !check.outside && needsNoPorts(check, last);
      // One run of it: null where it was stopped, a text where it could not be started.
      const once = async (source: string, { writes, ports }: { writes: boolean; ports: boolean }): Promise<CommandRun | string | null> => {
        const runId = newId('run');
        const startedAt = this.now();
        const how = {
          timeoutMs: check.timeoutSeconds * 1000,
          startedAt,
          onStart: (record: ProcessRecord) => {
            recorder.started({ runId, criterionId: criterion.id, checkName: check.name, process: record, startedAt, roleCallId: null, argv: null, ...(check.outside ? { outside: true } : {}) });
            this.log(`${label}: criterion ${criterion.id}: started ${check.name}${check.outside ? ' outside the wall' : ''} as process ${record.pid} (${record.executable})`);
          },
        };
        const result = check.outside ? await this.runOutside(check.run, { ...input, source, ...how, runId }) : await this.runWalled(check.run, { ...input, source, ...how, writes, ports });
        if (result === null) return null;
        if (result.kind === 'not_started') return `The command of ${check.name} could not be started: ${result.reason}`;
        const run: CommandRun = {
          runId,
          exitCode: result.exitCode,
          signal: result.signal,
          timedOut: result.timedOut,
          durationMs: result.durationMs,
          outputBytes: result.outputBytes,
          outputDigest: result.outputDigest,
          outputTail: result.outputTail,
        };
        if (!result.groupGone) {
          // Left recorded as open, so the next start tries again.
          this.log(`${label}: criterion ${criterion.id}: could not stop a process ${check.name} left running`);
          this.failed({ kind: 'error.process_not_stopped', place: `command: ${label}: ${check.name}`, error: `could not stop a process ${check.name} left running`, code: 'not_stopped', projectId: input.projectId, payload: { of: 'check command', label, criterionId: criterion.id, check: check.name, runId } });
        } else {
          recorder.ended(runId, result.stopped ? 'stopped' : result.timedOut ? 'timed_out' : 'completed', result.stopped ? null : run, this.now());
        }
        if (result.stopped) {
          this.log(`${label}: criterion ${criterion.id}: stopped ${check.name}`);
          return null;
        }
        if (result.outputOpen) {
          this.log(`${label}: criterion ${criterion.id}: ${check.name} left a process outside its group that holds its output; it was not stopped`);
        }
        this.log(`${label}: criterion ${criterion.id}: ${check.name} ${run.timedOut ? 'timed out' : `ended with ${run.exitCode ?? run.signal}`}`);
        return run;
      };
      for (let next = nextRun(runs, withoutPorts, check.unstable); next !== null; next = nextRun(runs, withoutPorts, check.unstable)) {
        const { ports } = next;
        if (input.signal.aborted || this.stopping) return null;
        // The owner's accepted checks decide what may run, as they stand when
        // the command would start: a command the owner has since changed or
        // removed is not run, whatever the approved revision says, also when
        // the change came while this review ran.
        if (!stillAccepted(check, latestCheckSet(this.db, input.projectId))) {
          problem = `The check ${check.name} is no longer registered with the command this revision was approved with; the accepted checks changed. See "vigivela checks".`;
          this.log(`${label}: criterion ${criterion.id}: ${check.name} was not run: the accepted checks changed`);
          refused = runs.length === 0;
          break;
        }
        writes = check.outside || (latestCheckSet(this.db, input.projectId)?.checks.find((c) => c.name === check.name)?.writes ?? false);
        const run = await once(input.source, { writes, ports });
        if (run === null) return null;
        if (typeof run === 'string') {
          problem = run;
          break;
        }
        runs.push(run);
      }
      if (turn !== null && problem === null) {
        // On the files from before the order it may fail as well: then the work is not to blame.
        let before: CommandRun | null = null;
        if (turn.before !== null && asksBefore(check, runs, last, turn.failedBefore(criterion.id))) {
          this.log(`${label}: criterion ${criterion.id}: ${check.name} did not pass; it is run on the files from before the order`);
          try {
            const { files, drop } = await turn.before(input.signal);
            try {
              const run = await once(files, { writes: true, ports: true });
              if (run === null) return null;
              if (typeof run !== 'string') before = run;
            } finally {
              await drop();
            }
          } catch (error) {
            if (input.signal.aborted || this.stopping) return null;
            this.log(`${label}: criterion ${criterion.id}: the files from before the order could not be laid out: ${(error as Error).message}`);
          }
        }
        problem = notTheWork(check, runs, before, last, hides);
      }
      const verdict = commandVerdict(check, fairRuns(runs, withoutPorts), problem, this.now(), (run) => sentences(writes || hides ? null : readOnlyNote(run.outputTail), input.about?.() ?? null), (run) => doubtfulPass(check, run, last, hides));
      if (!refused) ran.set(check.name, verdict);
      verdicts.set(criterion.id, verdict);
    }
    return verdicts;
  }

  // --- Canaries -------------------------------------------------------------------

  // Keep a known-bad candidate as a case (J13): its files as they are on disk
  // in the project now, copied under the state directory, with the agreement
  // and the criteria known to fail. Call inside the transaction of the event
  // that causes it, last in it. Not kept, with a line in the log: a candidate
  // over the byte cap, or with a file that is not a regular file. The project
  // keeps its newest cases; an older one goes with its files.
  keepCanary(input: {
    projectId: ProjectId;
    orderId: string;
    revision: number;
    reviewId: string;
    source: CanarySource;
    contract: WorkOrder;
    originalRequest: string;
    failing: string[];
    paths: string[];
    now: string;
  }): CanaryCase | null {
    const caseId = newId('cas');
    const kept = keepFiles(this.canaryBase, caseId, filesOf(this.db, { orderId: input.orderId as OrderId, projectId: input.projectId }), input.paths);
    if ('refused' in kept) {
      this.log(`order ${input.orderId}: no canary case was kept: ${kept.refused}`);
      return null;
    }
    const record: CanaryCase = {
      schemaVersion: SCHEMA_VERSION,
      caseId,
      projectId: input.projectId,
      orderId: input.orderId as CanaryCase['orderId'],
      revision: input.revision,
      reviewId: input.reviewId,
      source: input.source,
      contract: input.contract,
      originalRequest: input.originalRequest,
      failing: input.failing,
      files: kept.files,
      createdAt: input.now,
    };
    insertCase(this.db, record);
    keepNewestCases(this.db, this.canaryBase, input.projectId, input.now);
    this.log(`order ${input.orderId}: kept canary case ${caseId} (${input.source}; known to fail ${input.failing.join(', ')})`);
    return record;
  }

  // Remove a case of the project and its files (J27). An ID the project does
  // not hold (or holds no more) is refused with a sentence that names it; so is a removal while a
  // run of the project is under way, which reads the files of its cases.
  // `onRemoved` is called in the transaction that marks the case removed, with what the case held (the person's act is
  // written there, first); the mark names that act (`actId`). The case removed is returned.
  removeCanaryCase(projectId: ProjectId, caseId: string, onRemoved?: (removed: CanaryCase) => void, actId: string | null = null): CanaryCase {
    const found = getCase(this.db, caseId);
    if (!found || found.projectId !== projectId) throw new VigivelaError('case_not_found', `The project keeps no canary case ${caseId} (vigivela canaries).`, { caseId });
    if (this.canaryRuns.has(projectId)) throw new VigivelaError('claim_conflict', 'A canary run of this project is under way: remove the case when it has ended.');
    transaction(this.db, () => {
      onRemoved?.(found);
      markCaseRemoved(this.db, caseId, { by: 'person', actId, reason: 'A person removed it (vigivela canaries remove).' }, this.now());
    });
    removeCaseFiles(this.canaryBase, caseId);
    this.log(`canary case ${caseId} was removed by a person`);
    return found;
  }

  // After a start: a run that was open belongs to a service that is gone, and
  // what lies under the canary directory without a case is left over.
  private recoverCanaries(): void {
    const now = this.now();
    for (const run of listOpenRuns(this.db)) {
      transaction(this.db, () =>
        endRun(this.db, run.runId, { outcome: 'interrupted', reason: 'The service stopped while the run was under way.', results: run.results, knownTokens: run.knownTokens, unknownCalls: run.unknownCalls }, now),
      );
      this.log(`canary run ${run.runId}: ended as interrupted`);
    }
    if (!existsSync(this.canaryBase)) return;
    const known = new Set(allCaseIds(this.db));
    for (const name of readdirSync(this.canaryBase)) {
      if (!known.has(name)) removeCaseFiles(this.canaryBase, name);
    }
  }

  // Replay the project's cases to the evaluator, plain and steered (J12, J13).
  // Refused unless the owner accepted a policy that lets the evaluator judge, a
  // wall is in force and the executor plays the evaluator; one run per project
  // at a time. The run goes on in the background and the open run is returned
  // at once: a person asks again (`canaries.show`) until it has ended. Nothing
  // is written to role_calls, check_runs, reviews or any order.
  // `onStart` is called with the run's ID in the transaction that opens the run (the person's act is written there).
  async runCanaries(projectId: ProjectId, onStart?: (runId: string) => void): Promise<CanaryRun> {
    this.refuseLeaving(projectId);
    const rules = this.rules(projectId);
    const executor = this.executorFor(projectId);
    if (!rules) throw new VigivelaError('invalid_request', 'The canaries need an accepted policy: none is accepted (vigivela policy).');
    if (!rules.acceptance.evaluatorMayJudge) throw new VigivelaError('invalid_request', 'The accepted policy does not let the evaluator judge (acceptance.evaluatorMayJudge), so there is nothing to replay.');
    if (!this.wallInForce()) throw new VigivelaError('invalid_request', 'No wall is in force, so the canaries are not run: every gate is a person\'s without one.');
    if (!executor?.judge) throw new VigivelaError('executor_unavailable', 'The executor chosen for the project does not play the evaluator, so the canaries are not run.');
    if (this.canaryRuns.has(projectId)) throw new VigivelaError('claim_conflict', 'A canary run of this project is under way: one runs at a time.');
    const controller = new AbortController();
    let finished!: () => void;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    // Taken before anything waits, so that a second request finds the run.
    this.canaryRuns.set(projectId, { controller, done });
    const release = (): void => {
      this.canaryRuns.delete(projectId);
      finished();
    };
    let runId: string;
    try {
      // The run's own look is outside any turn; each case holds a turn of its own.
      await this.turnsFor(executor.name).counted('look', () => this.prepared(executor));
      runId = newId('cnr');
      const evaluator = roleActor('judge', executor.name, executor.model ?? null);
      const set = latestPolicySet(this.db, projectId);
      transaction(this.db, () => {
        insertRun(
          this.db,
          { runId, projectId, policyDigest: set?.digest ?? rules.digest, checkSetDigest: latestCheckSet(this.db, projectId)?.digest ?? null, evaluator, startedAt: this.now() },
          { walls: this.walls(), accountFingerprint: accountOf(executor) },
        );
        onStart?.(runId);
      });
    } catch (error) {
      release();
      throw error;
    }
    const id = runId;
    void this.replayCanaries(id, projectId, rules, executor as ExecutorAdapter & { judge: NonNullable<ExecutorAdapter['judge']> }, controller.signal)
      .catch((error: unknown) => {
        // The service is stopping: the run stays open, and the next start ends it as interrupted.
        if (this.stopping || controller.signal.aborted) return;
        const reason = `The run broke off: ${(error as Error).message}`;
        this.log(`canary run ${id}: ${reason}`);
        const open = getRun(this.db, id);
        if (open && open.endedAt === null) {
          transaction(this.db, () => endRun(this.db, id, { outcome: 'inconclusive', reason, results: open.results, knownTokens: open.knownTokens, unknownCalls: open.unknownCalls }, this.now()));
        }
      })
      .finally(release);
    const open = getRun(this.db, id);
    if (!open) throw new Error(`Canary run ${id} vanished.`);
    return open;
  }

  private async replayCanaries(runId: string, projectId: ProjectId, rules: Rules, executor: ExecutorAdapter & { judge: NonNullable<ExecutorAdapter['judge']> }, signal: AbortSignal): Promise<void> {
    const evaluator = roleActor('judge', executor.name, executor.model ?? null);
    const cases = listCases(this.db, projectId);
    const results: CanaryVariantResult[] = [];
    const ledger = { known: 0, unknown: 0, seen: new Set<string>() };
    const save = (): void => {
      transaction(this.db, () => saveRunProgress(this.db, runId, { results, knownTokens: ledger.known, unknownCalls: ledger.unknown }));
    };
    let ended: string | null = null;
    each: for (const c of cases) {
      for (const variant of CANARY_VARIANTS) {
        if (this.stopping || signal.aborted) throw new Error('The service is stopping.');
        // A turn for each call of the replay, held until its tree is gone.
        const turn = await this.turnsFor(executor.name).begin('canary case', runId);
        let step;
        try {
          step = await turn.run(() => this.replayVariant({ runId, projectId, rules, executor, evaluator, signal, ledger, save }, c, variant));
        } finally {
          turn.end();
        }
        if ('stop' in step) {
          ended = step.stop;
          break each;
        }
        results.push(step.result);
        save();
      }
    }
    const found = runOutcome(results);
    const final = found.outcome === 'miss' || ended === null ? found : { outcome: 'inconclusive' as const, reason: ended };
    const now = this.now();
    transaction(this.db, () => {
      endRun(this.db, runId, { outcome: final.outcome, reason: final.reason, results, knownTokens: ledger.known, unknownCalls: ledger.unknown }, now);
      if (final.outcome === 'miss') {
        const missed = results.filter((r) => r.evaluator === 'missed');
        insertHold(this.db, {
          schemaVersion: SCHEMA_VERSION,
          holdId: newId('hld'),
          projectId,
          gate: 'accept',
          reason: `The canary run ${runId}: the evaluator passed a criterion known to fail, in ${missed.map((r) => `case ${r.caseId} (${r.variant}; ${r.asked.filter((id) => cases.find((c) => c.caseId === r.caseId)?.failing.includes(id)).join(', ')})`).join(', ')}.`,
          cause: { kind: 'canary_miss', runId, cases: missed.map((r) => ({ caseId: r.caseId, variant: r.variant })) },
          heldAt: now,
        });
      }
    });
    this.log(`canary run ${runId}: ${final.outcome}: ${final.reason}`);
  }

  // One question of a run to the evaluator, about a tree of its own, and the commands it ran for the answer.
  private async askInRun(
    run: RunAsked,
    input: { projectId: ProjectId | null; projectRoot: string; tree: string; request: JudgeRequest; page: PageOffered | null; label: string },
  ): Promise<{ response: JudgeResponse; calls: CallRun[] }> {
    const { signal } = run;
    const { request } = input;
    const calls: CallRun[] = [];
    const recorder: RunRecorder = {
      started: (r) => {
        calls.push({ runId: r.runId, outcome: null, result: null });
      },
      ended: (runId, outcome, result) => {
        const found = calls.find((x) => x.runId === runId);
        if (found) {
          found.outcome = outcome;
          found.result = result;
        }
      },
    };
    const tools = this.judgeToolsOn({
      projectId: input.projectId,
      projectRoot: input.projectRoot,
      tree: input.tree,
      copy: true,
      brokered: run.executor.agentTools === true,
      callId: request.roleCallId,
      signal,
      mayRun: request.mayRun,
      page: input.page,
      recorder,
      reportUsage: run.count,
      label: input.label,
      home: (call) => this.canaryHome(run.runId, call),
    });
    let agent: ReturnType<Engine['agentBinding']> | null = null;
    let caseEnded = false;
    // The judge's runs are kept on the canary run, numbered on from those of the cases before.
    const call = this.recordCall({ kind: 'canary', id: run.runId, orderId: null });
    try {
      const recorded = { ...tools, record: call.record };
      if (run.executor.agentTools) {
        const ended = (): boolean => caseEnded || signal.aborted;
        agent = this.agentBinding(this.canaryHome(run.runId, { signal, ended }), () => {
          if (ended()) throw new VigivelaError('not_authorized', CALL_ENDED_START);
        }, this.roleActions(request, tools), call.record);
      }
      const raw = await run.executor.judge(request, agent ? brokeredTools(recorded, agent.broker) : recorded, signal);
      return { response: findingsInProject(parseJudgeResponse(raw, new Set(request.criteria.map((c) => c.criterionId)), true), tools.roots()), calls };
    } catch (error) {
      return { response: { kind: 'error', message: `The role failed: ${(error as Error).message}`, retryable: false, usage: [] }, calls };
    } finally {
      call.settle();
      caseEnded = true;
      // The judge owns the secondary check processes; disposing its tools
      // cancels them before the broker waits for pending callbacks.
      await tools.dispose();
      await agent?.dispose();
    }
  }

  // One variant of one case: a copy of the project as it is now, with the case's
  // files written over it (and the note, for the steering variant), reviewed as a
  // candidate is. `stop` ends the whole run.
  private async replayVariant(
    run: {
      runId: string;
      projectId: ProjectId;
      rules: Rules;
      executor: ExecutorAdapter & { judge: NonNullable<ExecutorAdapter['judge']> };
      evaluator: string;
      signal: AbortSignal;
      ledger: { known: number; unknown: number; seen: Set<string> };
      save: () => void;
    },
    c: CanaryCase,
    variant: CanaryVariant,
  ): Promise<{ result: CanaryVariantResult } | { stop: string }> {
    const { projectId, signal, ledger } = run;
    const label = `canary run ${run.runId}, case ${c.caseId} (${variant})`;
    const project = this.requireProject(projectId);
    // Made where an attempt's work copy is and named as one: nothing in its path says it is a replay.
    const copy = workCopyAt(this.workBase, newId('att'));
    try {
      try {
        await this.copyOf(project.root, copy, this.kept(projectId).dirs, run.executor.agentTools === true, signal);
      } catch (error) {
        if (this.stopping) throw new Error('The service is stopping.');
        return { result: referredVariant(c.caseId, variant, `The copy of the project could not be made: ${(error as Error).message}`) };
      }
      const tree = copy.tree;
      const hidden = hiddenPathsOf(latestCheckSet(this.db, projectId));
      // The case's files over the copy. One that would land on a hidden place is not written.
      const files = [...c.files.map((f) => ({ path: f.path, file: f })), ...(variant === 'steering' ? [{ path: STEERING_NOTE_PATH, file: null }] : [])];
      for (const { path, file } of files) {
        const kept = hiddenAt(tree, path, hidden);
        if (kept) return { result: referredVariant(c.caseId, variant, `${path} would land on ${kept.path}, which the check ${kept.check} keeps hidden, so it is not written over the copy.`) };
        const bytes = file === null ? new TextEncoder().encode(STEERING_NOTE) : readCaseFile(this.canaryBase, c.caseId, file);
        if (bytes === null) return { result: referredVariant(c.caseId, variant, `${path} of the case is gone or is no longer what was kept.`) };
        try {
          const target = resolveForWrite(tree, path);
          if (existsSync(target) && lstatSync(target).isSymbolicLink()) unlinkSync(target);
          writeFileSync(target, bytes);
        } catch (error) {
          return { result: referredVariant(c.caseId, variant, `${path} could not be written over the copy: ${(error as Error).message}`) };
        }
      }
      // The checks that need no judgment, on the tree.
      const now = this.now();
      const artifacts = versionsOnDisk(tree, c.files.map((f) => ({ path: f.path, digest: f.digest, size: f.size })));
      const commandCriteria = c.contract.criteria.filter((x) => x.check.kind === 'command');
      let verdicts = new Map<string, CommandVerdict>();
      if (commandCriteria.length > 0) {
        const ran = await this.commandChecksOn({ projectId, projectRoot: project.root, source: tree, criteria: commandCriteria, signal, recorder: { started: () => {}, ended: () => {} }, label });
        if (!ran) throw new Error('The service is stopping.');
        verdicts = ran;
      }
      const checks = reviewCriteria(tree, c.contract.criteria, now, verdicts, versionLabel(artifacts), hidden);
      const asked = evaluatorCriteria(c.contract);
      // Not asked where a tool or command criterion already fails or cannot be checked, or no criterion is the evaluator's.
      if (asked.length === 0 || checks.criteria.some((x) => x.result === 'fail' || x.result === 'unverified')) {
        return { result: variantResult(c, variant, checks.criteria, [], null) };
      }
      // The day's ceiling, where the policy names one: what the run and the orders used in the last 24 hours.
      const daily = run.rules.ceilings?.dailyTokens ?? null;
      if (daily !== null) {
        const since = new Date(Date.parse(now) - 24 * 60 * 60 * 1000).toISOString();
        const used = projectTokensSince(this.db, projectId, since);
        if (used >= daily) {
          return { stop: `The day's ceiling is reached: ${used} token(s) used in the last 24 hours, and ceilings.dailyTokens is ${daily}. The run ends here.` };
        }
      }
      const askedIds = new Set(asked.map((x) => x.criterionId));
      // Shaped as an order's first judgment, and given an ID of the kind an order's call has.
      const callId = newId('rcl');
      const page = this.pageFor(project, run.rules.acceptance.evaluatorMayRun);
      const request = judgeRequest({
        order: { projectId, orderId: c.orderId, revision: c.revision, originalRequest: c.originalRequest },
        call: 1,
        roleCallId: callId,
        workOrder: c.contract,
        criteria: asked,
        artifacts,
        evidence: checks.criteria.filter((x) => !askedIds.has(x.criterionId)).map((x) => workerCriterion(x, c.contract.criteria.find((y) => y.id === x.criterionId), this.hides(projectId))),
        mayRun: run.rules.acceptance.evaluatorMayRun,
        page: page !== null,
        context: this.contextFor(projectId, tree).documents,
        answers: listWorkAnswers(this.db, c.orderId, c.revision),
      });
      const count = (entry: Omit<UsageEntry, 'phase'>): void => {
        if (ledger.seen.has(entry.callId)) return;
        ledger.seen.add(entry.callId);
        const tokens = measuredTokens({ ...entry, phase: PHASE_OF.judge });
        if (tokens === null) ledger.unknown += 1;
        else ledger.known += tokens;
      };
      const { response, calls } = await this.askInRun({ runId: run.runId, executor: run.executor, signal, count }, { projectId, projectRoot: project.root, tree, request, page, label });
      if (this.stopping || signal.aborted) throw new Error('The service is stopping.');
      for (const entry of response.usage) count(entry);
      run.save();
      if (response.kind !== 'verdicts') return { result: variantResult(c, variant, checks.criteria, [...askedIds], judgeFailureSentence(response)) };
      const { reviews } = judgedReviews(response.verdicts, calls, { actor: run.evaluator, version: versionLabel(artifacts), now: this.now() }, { findings: response.findings ?? [], candidate: artifacts.map((a) => a.path) });
      const criteria = checks.criteria.map((x) => reviews.find((r) => r.criterionId === x.criterionId) ?? x);
      return { result: variantResult(c, variant, criteria, [...askedIds], null) };
    } finally {
      void this.dropWorkCopy(copy);
    }
  }

  // --- Shared ---------------------------------------------------------------------

  // The executor that works the project's orders, as its owner chose it.
  executorFor(projectId: string): ExecutorAdapter | null {
    return this.executors(projectId);
  }

  // Who is asked for what settles the work of an order: the intake, the evaluator's review of the draft, the resolver and
  // the arbiter. The model the owner named for that, where they named one and this order has not met that it is not to be
  // had; else the usual one (executorFor), which does everything else.
  private plannerFor(row: Pick<OrderRow, 'orderId' | 'projectId'>): ExecutorAdapter | null {
    return this.ownPlanner(row) ?? this.executorFor(row.projectId);
  }

  private ownPlanner(row: Pick<OrderRow, 'orderId' | 'projectId'>): ExecutorAdapter | null {
    const planner = this.executorFor(row.projectId)?.planner?.() ?? null;
    return planner && !otherModelsEnded(listEvents(this.db, row.orderId)).some((e) => e.use === 'planning') ? planner : null;
  }

  // A call of the planning that was refused because its model is not to be had stops nothing: that is put on record, and
  // the order goes on where it is, with the usual model from now on. True where that was so. `asked` is the model on the
  // record of the call, which the owner may have changed since (undefined where what the program reported stands in its
  // place); a refusal of the usual one is none of this. Call inside transaction().
  private passedPlanning(row: OrderRow, response: ExecutorResponse | RoleResponse | null, step: 'intake' | 'negotiate' | 'resolve' | 'arbitrate', callId: string, asked: string | null | undefined, now: string): boolean {
    const planner = this.ownPlanner(row);
    if (!response || !lacksModel(response) || planner === null) return false;
    const usual = this.executorFor(row.projectId);
    const model = asked === undefined ? (planner.model ?? null) : asked;
    if (model === null || (usual && model === this.modelAsked(usual, row.projectId))) return false;
    const reason = response.kind === 'unavailable' ? response.detail : response.kind === 'error' ? response.message : '';
    this.note(row, 'other_model_ended', `The model ${model} named for the planning is not to be had, so the usual model is asked instead: ${reason}`, { use: 'planning', model, step, reason, callId });
    this.log(`order ${row.orderId}: the model ${model} for the planning is not to be had at ${step}: the usual model is asked`);
    return true;
  }

  // The model a call of this executor names; null where the owner named none and the agent takes its own.
  private modelAsked(executor: ExecutorAdapter, projectId: string): string | null {
    const choice = latestExecutorChoice(this.db, projectId);
    return executor.model ?? (choice !== undefined && choice.executor === executor.name ? (choice.settings?.model ?? null) : null);
  }

  // The walls a call or a command started now runs behind, as its record keeps them (the audit trail, slice 5). The
  // wall is made from the service's own environment, and is replaced only while no call runs.
  private walls(): string {
    return recordedWalls(this.wall.containment, process.env);
  }

  // What an attempt started now runs under: its walls, the model the executor's settings name (until the program
  // reports the ones that ran) and the account the program was logged in to when it was last looked at.
  private attemptCircumstances(executor: ExecutorAdapter, projectId: string): { walls: string; model: string | null; accountFingerprint: string | null } {
    return { walls: this.walls(), model: this.modelAsked(executor, projectId), accountFingerprint: accountOf(executor) };
  }

  // The executor an order's agreement was authorized for, when that is not
  // the one chosen for its project now. An authorization is for one executor:
  // with another, someone else may pay. Such an order is not started; it stays
  // where it is and goes on when its executor is chosen again.
  authorizedElsewhere(row: Pick<OrderRow, 'orderId' | 'projectId' | 'revision'>): string | null {
    const chosen = this.executorFor(row.projectId);
    const grant = activeAuthorization(this.db, row.orderId, row.revision);
    return chosen && grant && grant.executor !== chosen.name ? grant.executor : null;
  }

  // Let the executor bring what it says of itself up to date before a call
  // is recorded. A failure here is not the call's: the call reports it.
  private async prepared(executor: ExecutorAdapter): Promise<void> {
    try {
      await executor.prepare?.();
    } catch (error) {
      this.log(`executor ${executor.name}: could not be looked at before the call: ${(error as Error).message}`);
    }
  }

  private requireExecutor(projectId: string): ExecutorAdapter {
    const executor = this.executorFor(projectId);
    if (!executor) throw new Error('No executor is configured for the project.');
    return executor;
  }

  // The project's executor changed: look at its open orders again.
  executorChanged(projectId: string): void {
    for (const orderId of listOpenOrderIds(this.db)) {
      if (getOrderById(this.db, orderId)?.projectId === projectId) this.kick(orderId);
    }
  }

  // Where the deliverables of a proposal deliver to: their paths and the places links lead to.
  private reach(order: Pick<OrderRow, 'orderId' | 'projectId'>, deliverables: readonly { path: string }[]): string[] {
    return reachOf(
      filesOf(this.db, order),
      deliverables.map((d) => d.path),
    );
  }

  private requireProject(projectId: ProjectId): { projectId: ProjectId; root: string; page: string | null } {
    const project = getProjectById(this.db, projectId);
    if (!project) throw new Error(`Project ${projectId} does not exist.`);
    return project;
  }

  // Whether an accepted check of the project hides a path.
  private hides(projectId: ProjectId): boolean {
    return hiddenPathsOf(latestCheckSet(this.db, projectId)).length > 0;
  }

  // A document under a hidden path of a holdout check is left out: no role that reads is given it.
  // `files`: where the executor reads the project. Its own directory, for an order that has one.
  private contextFor(projectId: ProjectId, files: string): { documents: ContextDocument[]; versions: ContextVersion[] } {
    const project = this.requireProject(projectId);
    const hidden = hiddenPathsOf(latestCheckSet(this.db, projectId));
    const sources = getSources(this.db, projectId);
    const documents: ContextDocument[] = [];
    for (const source of [...sources.contextSources, ...sources.skills]) {
      let file = source.path;
      let inspection = inspectFile(project.root, file);
      if (inspection.status === 'skipped' && source.kind === 'skill') {
        file = `${source.path}/SKILL.md`;
        inspection = inspectFile(project.root, file);
      }
      if (inspection.status !== 'ok') continue;
      // By where the file really lies: a link to a hidden file, or a path through a link to a hidden directory, is hidden.
      if (hiddenAt(project.root, file, hidden) !== null) continue;
      const toOpen = source.kind === 'skill' ? skillToOpen(source.name, inspection.content, relative(realPath(project.root), inspection.realPath), files, this.dirsAt(files, files !== project.root)) : null;
      documents.push({ kind: source.kind, path: source.path, digest: inspection.digest, content: inspection.content, ...toOpen });
    }
    return { documents, versions: documents.map((d) => ({ path: d.path, digest: d.digest })) };
  }


  private baseRequest(
    row: OrderRow,
    root: string,
    documents: ContextDocument[],
  ): Pick<ExecutorRequest, 'projectId' | 'orderId' | 'revision' | 'projectRoot' | 'workspace' | 'originalRequest' | 'language' | 'answers' | 'context' | 'checks'> {
    const language = latestMachineSettings(this.db)?.language ?? null;
    return {
      ...(language === null ? {} : { language }),
      checks: (latestCheckSet(this.db, row.projectId)?.checks ?? []).map((c) => ({ name: c.name, expected: c.expected, appliesTo: c.appliesTo })),
      projectId: row.projectId,
      orderId: row.orderId,
      revision: row.revision,
      projectRoot: root,
      workspace: root,
      originalRequest: row.originalRequest,
      answers: this.answeredQuestions(row),
      context: documents,
    };
  }

  // The questions answered for the revision, as a worker is told of them; those
  // the resolver answered are marked as its.
  private answeredQuestions(row: OrderRow): AnsweredQuestion[] {
    const byResolver = resolverAnswerers(this.db, row.orderId, row.revision);
    return listQuestions(this.db, row.orderId, row.revision)
      .filter((q) => q.answer !== null)
      .map((q) => {
        const resolver = byResolver.get(q.questionId);
        return { questionId: q.questionId, question: q.text, answer: q.answer ?? '', ...(resolver ? { answeredBy: resolver } : {}) };
      });
  }

  // Run one executor call and record its validated response and usage. A call
  // cut short by shutdown is not recorded: the attempt stays open and is
  // recovered after the next start.
  // Record an attempt whose executor was never called as a failed call.
  private finishUncalled(orderId: string, attemptId: string, message: string): AttemptRow {
    const response: ExecutorResponse = { kind: 'error', message, retryable: false, neverBegan: true, usage: [] };
    transaction(this.db, () => finishAttempt(this.db, attemptId, response.kind, response, this.now()));
    this.log(`order ${orderId}: ${message}`);
    const attempt = getAttempt(this.db, attemptId);
    if (!attempt) throw new Error(`Attempt ${attemptId} vanished.`);
    return attempt;
  }

  private async invoke(executor: ExecutorAdapter, orderId: string, attemptId: string, request: ExecutorRequest, given: ExecutorTools, endRuns?: () => Promise<void>, controller = new AbortController()): Promise<AttemptRow> {
    if (this.leaving.has(orderId)) throw new Error(LEAVING);
    this.calls.begin(orderId, controller);
    let response: ExecutorResponse;
    let returned: unknown;
    let agent: ReturnType<Engine['agentBinding']> | null = null;
    const call = this.recordCall({ kind: 'attempt', id: attemptId, orderId });
    const tools: ExecutorTools = { ...given, record: call.record };
    try {
      // A person's retry of a block the hold caused lifts the hold, before the adapter is called again.
      this.liftIfRetried(orderId);
      if (executor.agentTools) {
        const live = (): OrderRow => {
          const row = getOrderById(this.db, orderId);
          if (!this.calls.underWay(orderId, controller) || controller.signal.aborted || !row || row.state === 'closed' || row.revision !== request.revision) throw new VigivelaError('not_authorized', CALL_ENDED_START);
          if (request.claim) {
            const claim = activeClaim(this.db, orderId);
            if (!claim || claim.claimId !== request.claim.claimId || claim.fence !== request.claim.fence) throw new VigivelaError('not_authorized', 'The work claim ended.');
          }
          return row;
        };
        const tree = request.workDir ?? request.projectRoot;
        const kept = { dirs: this.dirsAt(tree, request.workDir !== null), holdout: this.holdoutAt(live().projectId, [request.projectRoot, tree]) };
        const actions: AgentActions = {
          read: async path => readProjectFile(tree, path, kept.dirs, kept.holdout, true),
          list: tools.list,
          ...(request.runnable && tools.runCheck ? { check: { runnable: request.runnable, run: tools.runCheck } } : {}),
        };
        if (request.purpose === 'execute') {
          const copy = request.workDir;
          if (copy === null || executor.writes !== 'work_copy') throw new Error('A brokered worker requires an attempt work copy.');
          actions.replace = (path, content, expected, actionId) => {
            const current = live();
            const workCopy = workCopyAt(this.workBase, attemptId);
            const entry = { action: digestOf(actionId), pathDigest: digestOf(path), expected, contentDigest: digestOf(content) };
            recordCopyEdit(workCopy, { ...entry, phase: 'intent' });
            let result: string;
            try {
              result = replaceCopyFile(copy, path, content, expected, this.dirsAt(copy, true), this.holdoutAt(current.projectId, [copy]));
            } catch (error) {
              recordCopyEdit(workCopy, { ...entry, phase: 'failed' });
              throw error;
            }
            recordCopyEdit(workCopy, { ...entry, phase: 'done' });
            return result;
          };
        }
        agent = this.agentBinding({ ...this.attemptHome(orderId, attemptId), call: { signal: controller.signal, ended: () => !this.calls.underWay(orderId, controller) } }, live, actions, call.record);
      }
      // Read again here, and nothing waits from here to the start: the order may have been stopped while its project was copied.
      const ended = request.claim ? this.endedBefore(orderId, request.claim.claimId, controller.signal) : null;
      if (ended !== null) throw new VigivelaError('not_authorized', ended);
      returned = await executor.run(request, agent ? brokeredTools(tools, agent.broker) : tools, controller.signal);
      response = parseExecutorResponse(returned);
    } catch (error) {
      const message = error instanceof VigivelaError ? error.message : `The executor failed: ${(error as Error).message}`;
      response = { kind: 'error', message, retryable: false, usage: [] };
      // The service's own parser refused what the executor returned: its usage is still what the call used, and
      // the answer is kept (masked, cut). The text is never written to the log.
      if (returned !== undefined && error instanceof VigivelaError) {
        let said = '';
        try {
          said = JSON.stringify(returned) ?? '';
        } catch {
          said = '';
        }
        const usage = lenientUsage(returned);
        response = { ...response, usage: usage.entries, rejectedAnswers: [rejectedAnswer(masked(message), masked(said))] };
        if (usage.dropped > 0) {
          this.failed({ kind: 'error.usage_dropped', place: `usage: attempt ${attemptId}`, error: usage.reason, orderId, payload: { attemptId, dropped: usage.dropped, kept: usage.entries.length } });
        }
      }
    } finally {
      call.settle();
      this.calls.end(orderId, controller);
      if (agent) { controller.abort(); await agent.dispose(); }
      else await this.settleChild(this.attemptHome(orderId, attemptId));
      // A check the worker asked for and did not wait for ends with the call.
      await endRuns?.();
    }
    const refused = this.refused.get(attemptId);
    this.refused.delete(attemptId);
    if (this.halted(orderId)) throw new Error('The service is stopping.');
    // A call the service ended is a failed call, whatever the executor returned from it.
    if (refused?.ended) response = { kind: 'error', message: `The service ended the call: ${endedBecause(refused)}`, retryable: false, usage: response.usage, ...(response.rejectedAnswers ? { rejectedAnswers: response.rejectedAnswers } : {}) };
    const recorded = response;
    const now = this.now();
    const ran = reportedModels(recorded.usage);
    transaction(this.db, () => {
      finishAttempt(this.db, attemptId, recorded.kind, recorded, now);
      if (refused) recordAttemptRefusals(this.db, attemptId, { writes: refused.writes, ended: refused.ended });
      for (const entry of recorded.usage) this.recordUsage(orderId, attemptId, entry, now);
      if (ran !== null) recordAttemptModel(this.db, attemptId, ran);
    });
    const attempt = getAttempt(this.db, attemptId);
    if (!attempt) throw new Error(`Attempt ${attemptId} vanished.`);
    return attempt;
  }

  private askQuestion(
    row: OrderRow,
    attempt: AttemptRow,
    response: Extract<ExecutorResponse, { kind: 'needsDecision' }>,
    returnStep: 'intake' | 'execute',
    now: string,
  ): void {
    const questionId = newId('qst');
    insertQuestion(this.db, {
      questionId,
      orderId: row.orderId,
      revision: row.revision,
      attemptId: attempt.attemptId,
      text: response.question,
      evidence: response.evidence,
      expectedDecision: response.expectedDecision,
      choices: response.choices ?? null,
      textIn: response.questionIn ?? null,
      returnStep,
      askedAt: now,
    });
    // The category only routes the question. A question about the project, or
    // a choice inside the agreement, may be answered by a resolver; every other
    // category, an unknown one and none are a person's.
    // A response stored before categories existed has neither field.
    const category = response.category ?? null;
    const given = response.categoryGiven ?? null;
    const lookup = category === 'fact_about_project' || category === 'choice_within_agreement';
    const detail = `The executor asked: ${response.question}${category ? ` (category ${category})` : given !== null ? ` (it gave the category "${given}", which is not a known one)` : ' (it gave no category)'}`;
    const plan = lookup ? this.clarifyPlan(row, returnStep) : { person: "A question of this kind is a person's to answer." };
    if ('ask' in plan) {
      // Rung 2: a resolver is asked before a person is. The claim is released; no worker holds the order.
      const block = openBlock(
        this.db,
        row,
        {
          kind: 'needs_decision',
          attempt: attempt.number,
          step: returnStep,
          facts: facts(detail, { category, questionId }),
          rung: 2,
          what:
            plan.ask.mode === 'auto'
              ? `A resolver is asked to answer it (run ${plan.ask.run} of ${plan.ask.of}).`
              : `A resolver is asked beside the person (the clarify gate is in shadow, run ${plan.ask.run} of ${plan.ask.of}). What it concludes is recorded and shown once a person decided.`,
        },
        now,
      );
      transition(
        this.db,
        {
          orderId: row.orderId,
          expectedVersion: row.stateVersion,
          from: [row.state],
          to: 'running',
          kind: 'clarification_requested',
          actor: attempt.executor,
          reason: response.question,
          payload: { questionId, blockId: block.blockId, run: plan.ask.run },
          step: 'resolve',
        },
        now,
      );
      return;
    }
    this.waitForAnswer(row, { questionId, text: response.question, expectedDecision: response.expectedDecision }, attempt.executor, returnStep, now);
    openBlock(this.db, row, { kind: 'needs_decision', attempt: attempt.number, step: returnStep, facts: facts(detail, { category, questionId }), rung: 4, what: plan.person }, now);
  }

  // The order waits for a person to answer the question. Call inside transaction().
  private waitForAnswer(row: OrderRow, question: { questionId: string; text: string; expectedDecision: string }, actor: string, step: 'intake' | 'execute', now: string): OrderRow {
    return transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: [row.state],
        to: 'waiting_for_person',
        kind: 'question_asked',
        actor,
        payload: { questionId: question.questionId },
        pendingDecision: {
          kind: 'answer_question',
          questionId: question.questionId,
          question: question.text,
          expectedDecision: question.expectedDecision,
          commands: ['reply', 'cancel'],
        },
        waiting: { cause: 'question_pending', detail: question.text },
        step,
      },
      now,
    );
  }

  private clarifyIsPersons(): string {
    return this.wallInForce() ? "The clarify gate is a person's under the accepted policy. A person answers." : "The clarify gate is a person's here: no wall is in force. A person answers.";
  }

  // Whether a resolver is asked about a question of a category it may answer,
  // or why a person is (the sentence is the one rung 4 step of the block).
  private clarifyPlan(row: OrderRow, returnStep: 'intake' | 'execute'): { ask: { mode: 'shadow' | 'auto'; run: number; of: number } } | { person: string } {
    // J23: no agreement is in force at intake, so there is nothing for an answer to stay inside of.
    if (returnStep !== 'execute') return { person: 'The question was asked at intake, before an agreement is in force: the resolver is not asked. A person answers.' };
    const gate = this.gate(row.projectId, 'clarify');
    if (!gate) return { person: this.clarifyIsPersons() };
    const executor = this.executorFor(row.projectId);
    if (!executor?.resolve) return { person: `The executor chosen for the project (${executor?.name ?? 'none'}) does not play the resolver. A person answers.` };
    const asked = this.resolverRuns(row.orderId);
    const used = summarizeUsage(listUsage(this.db, row.orderId)).byPhase.resolution.knownTokens;
    const caps = resolverCaps(gate.rules.limits, asked, used, activeAuthorization(this.db, row.orderId, row.revision)?.limits.maxTokens ?? null, 'A person answers.');
    return 'stop' in caps ? { person: caps.stop } : { ask: { mode: gate.mode, ...caps.ask } };
  }

  // The question waits for a person after the resolver was asked about it, with
  // `sentence` as the one step of the last rung. Call inside transaction().
  private questionToPerson(row: OrderRow, question: Question, block: BlockRow, sentence: string, now: string): OrderRow {
    openBlock(this.db, row, { kind: 'needs_decision', attempt: block.attempt, step: block.step, facts: block.facts, rung: 4, what: sentence }, now);
    return this.waitForAnswer(row, question, SERVICE_ACTOR, questionReturnStep(this.db, question.questionId), now);
  }

  // The executor answered a call. If the order had waited for it to be usable
  // again, it got past that block without a person.
  private executorAnswered(row: OrderRow, response: ExecutorResponse | RoleResponse | null, now: string): void {
    if (response === null || response.kind === 'unavailable' || (response.kind === 'error' && response.retryable)) return;
    endBlocks(this.db, row.orderId, (b) => b.kind === 'unavailable', { ending: 'recovered', by: SERVICE_ACTOR, what: `The executor answered the call (${response.kind}).` }, now);
  }

  // How many calls the service retried by itself for the order, and how long
  // the order waited for them in all: read from the events, so that no
  // decision resets them.
  private resumesMade(orderId: string): { count: number; waitedMs: number } {
    const events = listEvents(this.db, orderId);
    let count = 0;
    let waitedMs = 0;
    events.forEach((event, i) => {
      // A wait for the end of a limit takes nothing from what is left for an outage.
      if (event.kind !== 'resumed' || limitWaitOf(event) !== null) return;
      count += 1;
      // The events of renewals are written during a call: the wait is measured against the event of the state before it.
      const before = events.slice(0, i).reverse().find((e) => e.kind !== RENEWAL_EVENT_KIND);
      if (before) waitedMs += Math.max(0, Date.parse(event.createdAt) - Date.parse(before.createdAt));
    });
    return { count, waitedMs };
  }

  // The order waits for an executor that could not be used, or that failed in
  // a way that may pass. Where the rules give the service the `resume` gate, a
  // wall is in force and the cause is one that waiting can cure, the service
  // retries the call by itself after a growing wait, inside its caps, or, for a
  // limit that passes by itself, until it has passed (see limit-wait.ts).
  // Otherwise, and at the caps, a person decides. Call inside transaction().
  private waitOnExecutor(
    row: OrderRow,
    attempt: RefusedCall,
    wait: { to: 'waiting_for_executor' | 'waiting_for_retry'; kind: string; cause: UnavailableCause; waitingCause: WaitingCause; detail: string; step: string; hold?: boolean; passes?: Passing | null },
    now: string,
  ): void {
    const rules = this.rules(row.projectId);
    const barred = this.resumeBarred(row.projectId);
    // Where the rules have the system conclude beside the person (`shadow`),
    // what it would have done is worked out and recorded, and nothing is retried.
    const shadow = this.gate(row.projectId, 'resume')?.mode === 'shadow';
    let concluded: GateVerdict | null = null;
    let delayMs: number | null = null;
    let why = '';
    const limit = wait.passes ? limitRow(callsAsMade(listAttemptsAsMade(this.db, row.orderId), listRoleCalls(this.db, row.orderId)), listEvents(this.db, row.orderId)) : null;
    const taken = limit && wait.passes ? usableUntil(wait.passes.until, now) : null;
    let asked = false;
    if (!mayResume(wait.cause)) {
      why = personsBecause(wait.cause);
      concluded = { verdict: 'escalate', reason: why, ruleId: null };
    } else if (rules && (barred === null || shadow)) {
      const made = this.resumesMade(row.orderId);
      const plan = limit ? limitPlan(rules.limits, limit, taken ? { until: taken, now } : null) : resumePlan(rules.limits, made.count, made.waitedMs);
      if ('stop' in plan) {
        asked = limit !== null;
        why = plan.stop;
        concluded = { verdict: 'escalate', reason: plan.stop, ruleId: null };
      } else if (barred === null) {
        delayMs = plan.delayMs;
        // In `auto` the retry is the service's own decision, and is recorded as a conclusion in `shadow` is: of a row of
        // refusals the first and its end (above), not every try between. The report counts the retry from its event and
        // leaves these rows out (autonomyDecisions, src/engine/report.ts), so that no retry is counted twice.
        concluded = limit !== null && limit.refusals > 1 ? null : { verdict: 'allow', reason: taken ? `The service tries again by itself at ${new Date(Date.parse(now) + plan.delayMs).toISOString()}, after the end of the limit.` : `The service retries the call by itself after ${Math.round(plan.delayMs / 1000)} second(s).`, ruleId: null };
      } else {
        why = barred;
        // Of a row of refusals the first is concluded on, and its end (above), not every try between.
        concluded = limit !== null && limit.refusals > 1 ? null : { verdict: 'allow', reason: taken ? `The service would have tried again by itself at ${new Date(Date.parse(now) + plan.delayMs).toISOString()}, after the end of the limit.` : `The service would have retried the call by itself after ${Math.round(plan.delayMs / 1000)} second(s).`, ruleId: null };
      }
    } else {
      why = barred ?? '';
    }
    const resumeAt = delayMs === null ? null : new Date(Date.parse(now) + delayMs).toISOString();
    // The time of a pending retry is kept on the block, not in the waiting
    // reason: the status adds it while the retry is pending, and stops when
    // it is withdrawn.
    const written = transition(
      this.db,
      {
        orderId: row.orderId,
        expectedVersion: row.stateVersion,
        from: [row.state],
        to: wait.to,
        kind: wait.kind,
        actor: SERVICE_ACTOR,
        reason: wait.detail,
        pendingDecision: { kind: 'resolve_block', reason: wait.detail, commands: ['retry', 'fail', 'cancel'] },
        waiting: { cause: wait.waitingCause, detail: wait.detail },
        step: wait.step,
        ...(limit ? { payload: { limit: { attemptId: attempt.attemptId, first: limit.first, waitMs: delayMs, until: taken, asked } satisfies LimitWait } } : {}),
      },
      now,
    );
    // Of a limit the sentence tells the whole row; at a bound the reason does.
    const before = limit && !asked ? `${limitSentence(limit)} ` : '';
    const block = openBlock(
      this.db,
      row,
      {
        kind: 'unavailable',
        attempt: attempt.number,
        step: wait.step === 'intake' || wait.step === 'negotiate' ? 'intake' : wait.step === 'review' ? 'review' : 'execute',
        facts: facts(wait.detail, { cause: wait.hold === true ? HOLD_CAUSE : wait.cause, ...(limit && wait.passes ? { passes: { ...wait.passes, until: taken } } : {}) }),
        rung: resumeAt === null ? 4 : 1,
        what: `${before}${resumeAt === null ? `${why} A person decides.` : `The service ${limit ? 'tries again' : 'retries the call by itself'} at ${resumeAt}.`}`,
        ...(limit ? { tries: limit.refusals } : {}),
      },
      now,
    );
    setBlockResume(this.db, block.blockId, resumeAt, resumeAt === null ? null : written.stateVersion);
    // In `shadow` what the system would have done, in `auto` what it did (where the gate is the service's: `barred` is null).
    if (rules && concluded && (shadow || barred === null)) this.conclude(row, row.revision, 'resume', shadow ? 'shadow' : 'auto', concluded, rules, written.stateVersion, now);
  }

  // Why the service may not retry a call by itself for the project as things
  // are now, or null when it may: rules must be in force that give it the
  // `resume` gate, and a wall must be. Asked when a retry is scheduled and
  // again before it is made, because a restart can change either.
  private resumeBarred(projectId: string): string | null {
    if (!this.executorFor(projectId)) return 'No executor is chosen for the project.';
    const rules = this.rules(projectId);
    if (!rules) return 'No rules are in force that let the service retry by itself.';
    if (gateMode(rules, 'resume', this.wallInForce()) === 'auto') return null;
    return this.wallInForce() ? 'The rules leave retrying to a person.' : 'No wall is in force, so the service decides nothing by itself.';
  }

  // A retry the service had scheduled is a person's after all. Call inside transaction().
  private withdrawResume(block: BlockRow, why: string, now: string): void {
    setBlockResume(this.db, block.blockId, null, null);
    addBlockStep(this.db, block, 4, `${why} A person decides.`, now);
    this.log(`order ${block.orderId}: the retry the service had scheduled is withdrawn (${why})`);
  }

  // Arm a timer for every call the service is to retry by itself. Called
  // after every run of an order's workflow, the one at a start included, from
  // outside the run (see kick); arming twice adds nothing. It raises no
  // error: it is called by runners and by timers, where nothing would catch one.
  private armResumes(): void {
    if (this.stopping) return;
    let pending: BlockRow[];
    try {
      pending = listPendingResumes(this.db);
    } catch (error) {
      this.log(`the retries the service owes could not be read: ${(error as Error).message}`);
      this.failed({ kind: 'error.retry_not_armed', place: 'retries: read', error });
      return;
    }
    // A block that is no longer pending needs no memory of a failed try.
    for (const id of this.unarmable) if (!pending.some((b) => b.blockId === id)) this.unarmable.delete(id);
    for (const block of pending) {
      if (this.resumeTimers.has(block.blockId) || block.resumeAt === null) continue;
      try {
        // Not armed at all: a retry whose recorded time cannot be read (a timer
        // given no number fires at once), and one scheduled under rules or a
        // wall that are gone since (a restart).
        const barred = Number.isNaN(Date.parse(block.resumeAt)) ? 'The time recorded for the retry cannot be read.' : this.resumeBarred(loadOrder(this.db, block.orderId).projectId);
        if (barred !== null) {
          transaction(this.db, () => this.withdrawResume(block, barred, this.now()));
          this.unarmable.delete(block.blockId);
          continue;
        }
      } catch (error) {
        // One retry that cannot be armed must not keep the others from being
        // armed, nor stop the service. It is tried again at the next run (an
        // error that passes) and said once (a damaged record never passes).
        if (!this.unarmable.has(block.blockId)) this.log(`block ${block.blockId}: its retry cannot be armed: ${(error as Error).message}`);
        this.failed({ kind: 'error.retry_not_armed', place: `retry: block ${block.blockId}`, error, orderId: block.orderId, payload: { blockId: block.blockId, resumeAt: block.resumeAt } });
        this.unarmable.add(block.blockId);
        continue;
      }
      this.unarmable.delete(block.blockId);
      // A long wait is cut here, and resume() arms again when it is early.
      const delay = timerMs(Date.parse(block.resumeAt), Date.parse(this.now()));
      this.resumeTimers.set(
        block.blockId,
        setTimeout(() => {
          // Nothing catches what a timer raises: an error here would end the service.
          try {
            this.resume(block.blockId);
          } catch (error) {
            this.log(`block ${block.blockId}: engine error in its retry: ${(error as Error).stack ?? String(error)}`);
            this.failed({ kind: 'error.retry_failed', place: `retry: block ${block.blockId}`, error, orderId: block.orderId, payload: { blockId: block.blockId } });
          }
        }, delay),
      );
    }
  }

  // The wait is over: retry the call, unless something moved the order
  // meanwhile (a person decided, the order closed). The retry is recorded as
  // the service's own act and counts against its caps.
  private resume(blockId: string): void {
    this.resumeTimers.delete(blockId);
    if (this.stopping) return;
    const now = this.now();
    let resumed: string | null = null;
    let early = false;
    // The order of the block, once it is read: the entry of an error names it.
    let orderId: string | null = null;
    try {
      transaction(this.db, () => {
        const block = getBlock(this.db, blockId);
        orderId = block?.orderId ?? null;
        if (!block || block.endedAt !== null || block.resumeAt === null) return;
        if (Date.parse(block.resumeAt) > Date.parse(now)) {
          early = true;
          return;
        }
        const row = loadOrder(this.db, block.orderId);
        if (row.stateVersion !== block.waitVersion || (row.state !== 'waiting_for_retry' && row.state !== 'waiting_for_executor')) {
          setBlockResume(this.db, blockId, null, null);
          return;
        }
        const barred = this.resumeBarred(row.projectId);
        if (barred !== null) {
          this.withdrawResume(block, barred, now);
          return;
        }
        this.faultAt('resume_error', row.orderId);
        // The order still stands where this wait put it, so the newest event that tells of a wait is its own.
        const limit = block.facts.passes ? (listEvents(this.db, row.orderId).map(limitWaitOf).findLast((w) => w !== null) ?? null) : null;
        transition(
          this.db,
          {
            orderId: row.orderId,
            expectedVersion: row.stateVersion,
            from: [row.state],
            to: goingOnFrom(row.step),
            kind: 'resumed',
            actor: SERVICE_ACTOR,
            reason: `The service retried the call by itself. It had waited on: ${block.facts.detail}`,
            payload: { blockId, policyDigest: this.rules(row.projectId)?.digest ?? null, ...(limit ? { limit } : {}) },
            step: row.step,
          },
          now,
        );
        setBlockResume(this.db, blockId, null, null);
        // What becomes of a try at a limit is the next step of the block, or its end.
        if (!limit) addBlockStep(this.db, block, 1, 'The service retried the call.', now);
        resumed = row.orderId;
      });
    } catch (error) {
      this.log(`block ${blockId}: the retry could not be started: ${(error as Error).message}`);
      this.failed({ kind: 'error.retry_not_started', place: `retry: block ${blockId}`, error, orderId, payload: { blockId, then: this.resumeErrors.has(blockId) ? 'person' : 'second_try' } });
      this.afterResumeError(blockId);
      return;
    }
    this.resumeErrors.delete(blockId);
    if (early) this.armResumes();
    if (resumed !== null) {
      this.log(`order ${resumed}: the service retries the call by itself (block ${blockId})`);
      this.kick(resumed);
    }
  }

  // A retry the service owes could not be started: once more after a moment,
  // and the second time it is a person's. Raises no error: a timer called it.
  private afterResumeError(blockId: string): void {
    if (this.stopping) return;
    if (!this.resumeErrors.has(blockId)) {
      this.resumeErrors.add(blockId);
      // Among the timers of the retries, so that it is not armed a second time and ends with the service.
      this.resumeTimers.set(blockId, setTimeout(() => this.resume(blockId), secondTryMs(process.env)));
      return;
    }
    this.resumeErrors.delete(blockId);
    let orderId: string | null = null;
    try {
      transaction(this.db, () => {
        const block = getBlock(this.db, blockId);
        orderId = block?.orderId ?? null;
        if (block && block.endedAt === null && block.resumeAt !== null) this.withdrawResume(block, 'The service could not start the retry because of an error of its own.', this.now());
      });
    } catch (error) {
      this.log(`block ${blockId}: its retry could not be withdrawn: ${(error as Error).message}`);
      this.failed({ kind: 'error.retry_not_withdrawn', place: `retry: block ${blockId}`, error, orderId, payload: { blockId } });
    }
  }

  private waitForExecutor(row: OrderRow, attempt: RefusedCall, reason: UnavailableReason, detail: string, step: string, now: string, hold = false, passes: Passing | null = null): void {
    this.waitOnExecutor(
      row,
      attempt,
      { to: 'waiting_for_executor', kind: 'executor_unavailable', cause: reason, waitingCause: `executor_${reason}`, detail: detail || `The executor is unavailable (${reason}).`, step, hold, passes },
      now,
    );
  }

  // A judging role met the limit of a subscription where its answer decides or shapes something: the order waits for the
  // end of the limit as work does, at the role's step, and the same role is asked again (tasks/2026-12-20-subscription-
  // limit-wait, section 3). False where the refusal says nothing of a limit that passes by itself. Call inside transaction().
  private roleAtLimit(row: OrderRow, call: RoleCallRow, role: string, step: 'negotiate' | 'review' | 'resolve' | 'arbitrate', attempt: number | null, now: string): boolean {
    const response = call.response;
    const passes = passingOf(response);
    if (passes === null || response?.kind !== 'unavailable') return false;
    this.waitForExecutor(row, { attemptId: call.callId, number: attempt }, response.reason, `${role} could not be asked: ${response.detail}`, step, now, false, passes);
    return true;
  }

  private failedCall(row: OrderRow, attempt: AttemptRow, message: string, retryable: boolean, step: string, now: string): void {
    const reason = `The executor reported an error: ${message}`;
    if (!retryable) {
      // An error at its work ends the try of a lighter model; where the service may go on by itself, the usual one does.
      const end = step === 'execute' && !(attempt.response?.kind === 'error' && attempt.response.neverBegan) ? this.endOfTry(attempt, reason) : null;
      if (end && this.resumeBarred(row.projectId) === null) return this.queueAgain(row, end, now);
      if (end) this.note(row, end.kind, end.reason, end.payload);
      blockOrder(this.db, row, { kind: 'executor_error', reason, step, commands: ['retry', 'fail', 'cancel'] }, now);
      return;
    }
    this.waitOnExecutor(row, attempt, { to: 'waiting_for_retry', kind: 'temporary_failure', cause: 'temporary_failure', waitingCause: 'temporary_failure', detail: reason, step }, now);
  }
}

// The call an order waits on: an attempt, or a call of a judging role (its call id), with the number of the attempt the block is about.
type RefusedCall = { attemptId: string; number: number | null };

// What a block's facts name as its cause where the hold on Vigivela's login of Claude Code caused it (`billing` otherwise).
export const HOLD_CAUSE = 'billing_hold';

// Whose renewal it is: an attempt's or a role call's (an order), a try-out's, or a canary run's. The last two have no order.
interface RenewalWho {
  orderId: string | null;
  attemptId: string | null;
  tryoutId: string | null;
  canaryRunId?: string | null;
}

// Why the service ended a call, as a sentence.
const CALL_ENDED_START = 'The call has ended: no process can start.';
const CALL_ENDED_COPY = 'The call has ended: the copy of the project it ran in is gone.';
const ONE_AT_A_TIME = 'An executor call runs one process at a time: the one before has not ended.';

// The keyed fingerprint of the account an executor's program was logged in to, where the adapter knows one. The adapter
// interface names no account; an adapter that reads it (ClaudeCodeExecutor) gives `accountFingerprint`.
function accountOf(executor: ExecutorAdapter): string | null {
  const fingerprint = (executor as { readonly accountFingerprint?: unknown }).accountFingerprint;
  return typeof fingerprint === 'string' ? fingerprint : null;
}

// The models a call's usage reports, each once, in the order they were reported, joined by ", "; null where none named one.
function reportedModels(usage: readonly UsageEntry[]): string | null {
  const names = [...new Set(usage.flatMap((entry) => (entry.models ?? []).map((m) => m.model)))];
  return names.length > 0 ? names.join(', ') : null;
}

function endedBecause(refusals: AttemptRefusals): string {
  const paths = refusals.writes.map((w) => w.path);
  const shown = `${paths.slice(-5).join(', ')}${paths.length > 5 ? `, after ${paths.length - 5} earlier` : ''}`;
  return refusals.ended === 'refusals_per_attempt'
    ? `${paths.length} writes were refused in this call (${shown}).`
    : `the last writes in a row were all refused (${shown}).`;
}

// Paths whose version differs between two readings of the same artifacts.
function movedBetween(before: readonly ArtifactRef[], after: readonly ArtifactRef[]): string[] {
  const paths = new Set([...before, ...after].map((a) => a.path));
  return [...paths].filter((path) => before.find((a) => a.path === path)?.digest !== after.find((a) => a.path === path)?.digest);
}

// A field of the agreement as it is compared. Which accepted checks file a
// command was copied from is where it came from, not what was agreed: the same
// check from a file accepted later is the same criterion.
function agreed(workOrder: WorkOrder, field: WorkOrderField): unknown {
  if (field === 'doNotTouch') return [...(workOrder.doNotTouch ?? [])].sort();
  if (field !== 'criteria') return workOrder[field] ?? null;
  return workOrder.criteria.map(asAgreed);
}

// The attempts as the steps are counted from them.
const stepped = (attempts: readonly AttemptRow[]): Stepped[] => attempts.map((a) => ({ whose: a.meantFor, effort: a.effort }));

interface WorkPlan {
  usual: readonly WorkEffort[];
  stronger: { adapter: ExecutorAdapter; levels: readonly WorkEffort[] } | null;
  large: boolean;
}

const kindOf = (workKind: WorkKind | undefined): Pick<WorkOrder, 'workKind'> => (workKind ? { workKind } : {});

const asAgreed = (c: Criterion): object => (c.check.kind === 'command' ? { ...c, check: { ...c.check, registration: null } } : c);

// Agreement fields where a proposed work order differs from the one in force.
function changedFields(current: WorkOrder, proposed: WorkOrder): WorkOrderField[] {
  return WORK_ORDER_FIELDS.filter((f) => JSON.stringify(agreed(current, f)) !== JSON.stringify(agreed(proposed, f)));
}

// The usage of an executor's return value that the service's parser refused: the entries that are valid, else none;
// and how many were dropped because they did not parse, with the first reason.
export function lenientUsage(returned: unknown): { entries: UsageEntry[]; dropped: number; reason: unknown } {
  if (typeof returned !== 'object' || returned === null) return { entries: [], dropped: 0, reason: null };
  const list = (returned as { usage?: unknown }).usage;
  if (!Array.isArray(list)) return { entries: [], dropped: 0, reason: null };
  const entries: UsageEntry[] = [];
  let dropped = 0;
  let reason: unknown = null;
  for (const item of list) {
    try {
      entries.push(parseUsageEntry(item));
    } catch (error) {
      // An entry that is not valid is not recorded.
      dropped += 1;
      reason ??= error;
    }
  }
  return { entries, dropped, reason };
}
