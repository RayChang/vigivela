import type { AgentTools } from './agent-tools.ts';
import type { DuplexChannel } from './process.ts';
// The boundary between the service and an executor (the scripted test executor
// in phase 2; Claude Code and the model API in phase 3). An executor interprets
// a request or carries out one claimed step. It proposes and reports; only the
// service approves transitions, checks criteria and closes orders.
import type { ViewListing } from '../engine/projectview.ts';
import type { ChildExit, ChildInput } from './process.ts';
import type { RoleRun } from './roles.ts';
import {
  MAX_CHOICES,
  MIN_CHOICES,
  NEEDS_DECISION_CATEGORIES,
  type ArtifactRef,
  type Budget,
  type CallStep,
  type Deliverable,
  type ImpactStudy,
  type NeedsDecisionCategory,
  type Passing,
  type QuestionChoice,
  type RenewalOutcome,
  type Review,
  type TextIn,
  type ToolCheck,
  type TryoutFailureKind,
  type UsageEntry,
  type WorkOrder,
} from '../core/contracts.ts';
import { VigivelaError } from '../core/errors.ts';
import { canonicalDigest, normalizeRelativePath } from '../core/workspace.ts';
import { CHECK_NAME, covers } from '../project/checks-file.ts';
import type {
  ArbiterTools,
  ArbitrateRequest,
  ArbitrateResponse,
  JudgeRequest,
  JudgeResponse,
  JudgeTools,
  NegotiateRequest,
  NegotiateResponse,
  Objection,
  ResolveRequest,
  ResolveResponse,
  RoleTools,
} from './roles.ts';
import { WORK_KINDS, type WorkEffort, type WorkKind } from '../core/contracts.ts';
import type { LookChoice, LookWish } from './looks.ts';
import { readUsageFacts } from './usage-facts.ts';

export type ExecutorPurpose = 'intake' | 'execute';

export interface ExecutorClaim {
  claimId: string;
  // Increases with every claim on the order. A write carrying an older fence is refused.
  fence: number;
  step: string;
}

export interface ContextDocument {
  kind: 'instructions' | 'knowledge' | 'skill';
  path: string;
  digest: string;
  content: string;
  // A skill that the executor opens itself when it does work of its kind: `content` is what the skill says it is for, and
  // this is its name and where it lies in the files the executor reads.
  toOpen?: { name: string; at: string };
}

export interface AnsweredQuestion {
  questionId: string;
  question: string;
  answer: string;
  // Present only where the resolver answered, not a person: its role actor.
  answeredBy?: string;
}

// A registered check as an executor is told of it: its name, what passing
// shows and where it applies. Never its command.
export interface OfferedCheck {
  name: string;
  expected: string;
  appliesTo: string[];
}

export interface ExecutorRequest {
  purpose: ExecutorPurpose;
  // 1-based count of calls with this purpose for this order revision, so a
  // deterministic executor can pick its scripted response after a restart.
  attempt: number;
  projectId: string;
  orderId: string;
  revision: number;
  projectRoot: string;
  // The directory the executor may write to (through ExecutorTools.publish).
  workspace: string;
  // For an adapter that writes in a work copy: the copy of the project made
  // for this call. The executor edits files there and nowhere else; after the
  // call the service brings the changes the agreement allows into the project.
  // Null for an adapter whose writes the service mediates, and during intake.
  workDir: string | null;
  originalRequest: string;
  // The language the owner wants to be spoken to in, by its tag; absent where they said none.
  language?: string;
  // The current draft during intake; the approved revision during execution.
  workOrder: WorkOrder | null;
  answers: AnsweredQuestion[];
  context: ContextDocument[];
  // The checks the project owner registered and accepted: what a proposal
  // may name for a criterion that a command checks.
  checks: OfferedCheck[];
  // The checks the worker may have run while it works (`ExecutorTools.runCheck`). Absent where there is none.
  runnable?: RunnableChecks;
  claim: ExecutorClaim | null;
  permittedTools: string[];
  // What the agreement still allows when the call starts: `attempts` includes the one under way.
  remainingLimits: { tokens: number | null; attempts: number } | null;
  // Set on rework: the review that returned the previous candidate, and why.
  priorReview: Review | null;
  returnReason: string | null;
  // The worker's own change that did not go in beside another order's, as a patch: what `returnReason` asks to be made again.
  setAside?: string;
  // Another way a resolver found for the block the work stopped at, for the
  // attempt after it; null otherwise, and during intake.
  priorResolution: { approach: string; evidence: string[] } | null;
  // What the evaluator objected to in the draft during negotiation, for the
  // revised proposal; empty otherwise.
  objections: Objection[];
  // Stop conditions of the agreement that a person decided to go on past, for
  // this call only: the executor does not stop on them. Empty otherwise.
  overriddenStopConditions: string[];
  // At intake, for an order of a series: what the orders before it were checked for, which the service adds to the draft.
  earlier?: { id: string; expected: string }[];
  // For an order that goes on from what a closed one made: which, how that one ended, its files as they are taken over (at
  // intake: as they will be), what is not taken over and why, and what its last review found wrong.
  goesOn?: { orderId: string; closed: string; files: string[]; removed: string[]; notTaken: { path: string; why: string }[]; found: string[] };
}

// Checks of the agreement that the worker may have run on its work as it stands: a run tells it what the review will find,
// and proves nothing, since the review runs every check again.
export interface RunnableChecks {
  // `ofOrder`: the review of the work order runs it.
  checks: { name: string; expected: string; ofOrder: boolean }[];
  // The version control metadata of the project is not in reach of these runs, as it is of a check's at the review: one that
  // asks for it fails here only.
  withoutGit: boolean;
  // A check of the project hides files. They are not in reach of these runs and nor is the metadata, which would print them;
  // at the review another check finds both.
  withoutHidden: boolean;
}

// A criterion as an executor proposes it. For a check that runs a command the
// proposal carries the name of a registered check and nothing else: the command
// comes from the definition the project owner accepted, which the service
// copies into the draft. An executor has no field to put a command in.
// A human check as proposed may say a person must judge it; it has no
// procedure, which only the evaluator writes.
export type ProposedCheck = ToolCheck | { kind: 'human'; instructions: string; needsPerson?: true } | { kind: 'command'; name: string };

export interface ProposedCriterion {
  id: string;
  expected: string;
  check: ProposedCheck;
}

// The contract fields an executor may propose at intake. The service fills in
// identity, source, revision, authorization and context versions.
export interface WorkOrderProposal {
  // What the order is called, where a goal would be too long. A draft says it; a change has no say in it.
  title?: string;
  titleIn?: TextIn;
  goal: string;
  // These two may be left out: then the proposal says nothing of them, and what was agreed stays.
  context?: string | null;
  scope: string | null;
  constraints: string[];
  doNotTouch?: string[];
  deliverables: Deliverable[];
  criteria: ProposedCriterion[];
  // The points of earlier orders of the series that this one is meant to undo, by the IDs they were given with.
  replaces?: { criterion: string; reason: string }[];
  requiredCapabilities: string[];
  budget: Budget;
  stopConditions: string[];
  impactStudy: ImpactStudy | null;
  // Of what kind the work is. A draft says it; a change has no say in it.
  workKind?: WorkKind;
}

// An answer the service could not read, kept as the agent gave it (masked, cut) with the reason it was refused.
export interface RejectedAnswer {
  reason: string;
  answer: string;
}
export const REJECTED_ANSWER_CHARS = 65_536;
export const REJECTED_REASON_CHARS = 2_000;
export const REJECTED_ANSWERS_MAX = 4;

// What the service keeps of a refused answer: `answer` masked by the caller, cut here.
export const rejectedAnswer = (reason: string, answer: string): RejectedAnswer => ({
  reason: reason.slice(0, REJECTED_REASON_CHARS),
  answer: answer.slice(0, REJECTED_ANSWER_CHARS),
});

type Kept = { rejectedAnswers?: RejectedAnswer[] };

export type ExecutorResponse =
  | ({ kind: 'result'; proposal: WorkOrderProposal | null; artifacts: string[]; summary: string | null; usage: UsageEntry[] } & Kept)
  // `category` says what kind of question it is, from a fixed list. It only
  // routes the question. A category the service does not know is kept as
  // `categoryGiven` and the question is treated as having none.
  | ({ kind: 'needsDecision'; question: string; evidence: string[]; expectedDecision: string; choices?: QuestionChoice[]; questionIn?: TextIn; category: NeedsDecisionCategory | null; categoryGiven: string | null; usage: UsageEntry[] } & Kept)
  // The executor found a stop condition of the agreement to be met and did not
  // go on. `condition` repeats that condition word for word. This is a claim:
  // the service takes it only for a condition the agreement in force holds.
  | ({ kind: 'stopConditionMet'; condition: string; evidence: string[]; usage: UsageEntry[] } & Kept)
  // `billing`: who pays is not who the owner chose the executor with.
  // `confinement`: the wall in force cannot give the executor what it needs.
  // `hold`: the cause is the hold on Vigivela's login of Claude Code (a renewal reached a model), which only a
  // person's retry or a try-out lifts. The engine keeps the mark with the block.
  // `passes`: with `quota` alone, where the refusal ends without anybody doing anything (the limit of a subscription).
  // `notOffered`: it is the model asked for that is not to be had (the plan has none, or none left of it), and not the agent.
  | ({ kind: 'unavailable'; reason: UnavailableReason; detail: string; usage: UsageEntry[]; hold?: true; passes?: Passing; notOffered?: true } & Kept)
  // `neverBegan`: set by the service alone, where the call was not made at all.
  | ({ kind: 'error'; message: string; retryable: boolean; usage: UsageEntry[]; notOffered?: true; neverBegan?: true } & Kept);

export const UNAVAILABLE_REASON_LIST = ['login', 'quota', 'not_installed', 'billing', 'confinement', 'other'] as const;
export type UnavailableReason = (typeof UNAVAILABLE_REASON_LIST)[number];

// What one try-out of an executor came to: one short message, outside any order. An answer says what it used; a
// failure says why in a word and in words (with no key or address in them), and what the request used where that is known.
export interface TryoutTokens {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export type TryoutResponse =
  | { kind: 'answered'; answer: string; tokens: TryoutTokens }
  // `usage`: what a renewal of the login that reached a model used, kept in the try-out's record.
  | { kind: 'failed'; failure: TryoutFailureKind; detail: string; tokens: TryoutTokens | null; usage?: UsageEntry[] };

// The things a try-out is given: the service's `spawn`, which starts a process behind the wall in force, in an empty
// read-only directory made for the try-out and removed after it, and `renew` (see ExecutorTools).
export interface TryoutTools {
  agent?: AgentTools;
  spawn: ExecutorTools['spawn'];
  renew?: ExecutorTools['renew'];
  record?: CallRecorder;
}

// --- What a call sent and what the agent did on the way (the audit trail, slice 3) ----------------

// One thing the agent did in a run, as the adapter reads it from the executor's output (`CallStep` of the contracts).
// The service masks the texts and the input before it keeps them.
export type { CallStep };

// Where an adapter tells the service what each run of a call was sent and did, as it happens, so that a call that is
// stopped, times out, fails or meets a limit keeps what it was sent and did up to there. The service gives one with
// each call; an adapter that is given none tells nobody. Neither method throws.
export interface CallRecorder {
  // A run of the call starts, with the text it was sent: Vigivela's own words as they were sent, and each document
  // given as context in place of its path and digest (`documentLine`). A call may have several runs (a correction run,
  // the two runs of a judgment).
  sent(text: string): void;
  // A step of the latest run's way.
  step(step: CallStep): void;
}

// --- The renewal of a login ---------------------------------------------------------------
// Before a run of a program that keeps a login which runs out, the service has the unmodified program renew it,
// in a wall of its own. The adapter names the command and reads the answer; the service starts the process,
// queues renewals, keeps the hold and the count of failures, and never opens the login.

// What a renewal came to, as the service saw it: no file of the login was opened.
export interface RenewalAnswer {
  exitCode: number | null;
  signal: string | null;
  stdout: string;
  // Masked and cut short.
  stderr: string;
  timedOut: boolean;
  // The login file's modification time or size differ between before and after.
  loginChanged: boolean;
  // What the program's status said afterwards, asked only where the answer was not the expected one; null where it
  // was not asked or gave no answer.
  loggedIn: boolean | null;
}

export interface RenewalReading {
  outcome: Exclude<RenewalOutcome, 'held'>;
  // The answer was an authentication failure (401, 403, or 400 with `invalid_grant`).
  authFailure: boolean;
  // What the renewal used; empty unless it reached a model.
  usage: UsageEntry[];
}

export interface RenewRequest {
  // The program first. It is started behind the wall of the renewal, with no input.
  argv: readonly string[];
  limitSeconds: number;
  // What the wall is told it needs (hosts, the program, the variables and the Mac's closures); the service adds the
  // writable directory and the login's own directory.
  options: SpawnOptions;
  // Variables besides the login directory, which the service names.
  env: Readonly<Record<string, string>>;
  // `claude auth status --json`, asked outside the wall as the check before a run asks it.
  statusArgv: readonly string[];
  programVersion: string | null;
  // Whether the answer is the expected one (the unknown-model error, no usage, no cost).
  expected(answer: RenewalAnswer): boolean;
  // The outcome, a pure function of the answer and of how many renewals before failed with an authentication error in a row.
  read(answer: RenewalAnswer, authFailuresInARow: number): RenewalReading;
}

export interface RenewResult {
  outcome: RenewalOutcome;
  // What the renewal used where it reached a model: already recorded by the service (on the order under the phase
  // `renewal`), returned for a try-out's record.
  usage: UsageEntry[];
  // Where the hold in force was set, for the outcomes `reached_model` and `held`.
  heldBy: { orderId: string | null; tryoutId: string | null; canaryRunId?: string | null } | null;
  // A reason for an outcome that is not `renewed` or `current`, with no directory in it.
  reason: string | null;
}

// What a process an executor starts gets besides its arguments.
export interface SpawnOptions {
  // A private JSON-lines channel; cannot be combined with one-shot input/output.
  duplex?: true;
  // Written to its standard input, which is then closed.
  stdin?: string;
  // Its standard input stays open after `stdin`: the child's `input` writes on, and closes it.
  keepInput?: true;
  // Handler of its standard output's lines (without the newline). Standard output is then not kept: the exit
  // holds an empty `stdout`. A line over 4 MiB is dropped whole.
  onLine?: (line: string) => void;
  // Hosts it must reach to do its job at all (a coding agent's model
  // service). A wall that cannot give exactly these refuses to start it.
  hosts?: readonly string[];
  // Files of the user it must find where they are, read-only (a coding
  // agent's login). Named by path: neither the adapter nor the service reads them.
  read?: readonly string[];
  // Directories of the user it must write where they really are: absolute
  // paths of directories that exist (the renewal of a login, which takes a
  // lock beside it). A wall that cannot give this refuses to start it.
  write?: readonly string[];
  // Variables of the service's environment it must get behind a wall, besides
  // the few every process gets.
  inherit?: readonly string[];
  // Values chosen by the trusted adapter for its named inherited variables.
  environment?: Readonly<Record<string, string>>;
  // Variables by which it looks for a temporary directory, where it does not
  // go by TMPDIR: behind a wall each names the one the process is given.
  temp?: readonly string[];
  // On a Mac: more system services to close to this process, on top of those
  // closed to every process; a name that ends in "*" closes every name with
  // that prefix. No effect on Linux.
  closeServices?: readonly string[];
  // On a Mac: every write under the real home's `Library/Keychains` is
  // refused. No effect on Linux.
  refuseKeychainWrites?: boolean;
}

// Service-mediated actions available to the executor during a call.
export interface ExecutorTools {
  // How hard the model is asked to think at a call for the work; absent where no level is asked for.
  readonly effort?: WorkEffort;
  // The call may take twice the time limit of a call, as a judging one may (JudgeTools.twiceTheTime).
  readonly twiceTheTime?: boolean;
  agent?: AgentTools;
  // What an intake call may use of the order's tokens; null or absent where nothing limits it. It stands here and not in the
  // request, which says what is asked. A work call's is in its request (`remainingLimits`).
  readonly tokensLeft?: number | null;
  // Write a file inside the workspace. The service records the operation
  // intent first, writes, then records the artifact. Rejected when the claim is
  // no longer active.
  publish(path: string, content: string | Uint8Array): Promise<ArtifactRef>;
  // A usage callback. Repeating a callId adds nothing.
  reportUsage(entry: UsageEntry): void;
  // Start an executor process (argv, no shell) in the workspace. The service
  // records it on the attempt, stops its process group when the call is
  // stopped, and stops it on restart if a crash left it running. One process
  // at a time: the next can start once the one before has ended, and what
  // that one left running is stopped first. Throws a WallRefusal when the
  // wall cannot give it `hosts`.
  spawn(argv: readonly string[], options?: SpawnOptions): Promise<ExecutorChild>;
  // Read a text file of the project, or list one of its directories, by
  // project-relative path: for an executor that has no file access of its
  // own. What can be seen is what a work copy would hold. Throws a
  // ViewRefusal, whose message is meant for the executor, for anything else.
  read(path: string): Promise<string>;
  list(path: string): Promise<ViewListing>;
  // Run one of the checks of `ExecutorRequest.runnable`, by its name, on the work copy as it is now: read-only, no network,
  // behind a wall of its own. The answer holds the end of what it printed. Rejected, with words for the agent, where it may
  // not or can no longer run.
  runCheck?(name: string): Promise<RoleRun>;
  // The adapter could not give its agent `runCheck`: the work goes on without it, and the service keeps why.
  checksNotGiven?(why: string): void;
  // Have the program renew its login before a run, where a wall of the kind that lets it reach its host is in force.
  // The service answers with the outcome; null where no renewal applies (no such wall, or no login of Vigivela's own).
  renew?(request: RenewRequest): Promise<RenewResult | null>;
  // Where the adapter tells what the call sent and what the agent did on the way.
  record?: CallRecorder;
}

export interface ExecutorChild {
  pid: number;
  channel?: DuplexChannel;
  input?: ChildInput;
  exited: Promise<ChildExit>;
  // Stop the process and whatever it started, for an adapter that gives its
  // process a time limit. Resolves once they are gone.
  stop(): Promise<void>;
}

// One way for an agent to look at a result a second time: the agent as it is, set to a model and an effort.
export interface Look extends LookChoice {
  adapter: ExecutorAdapter;
}

export interface Looks {
  // In the order they are tried.
  list: Look[];
  // Whether an answer came from a model weaker than the one that did the work.
  weaker(answered: string | null): boolean;
}

// A call that is given twice the time (see JudgeTools.twiceTheTime). No call gets more than that.
export const MOST_TIMES_THE_LIMIT = 2;
export const callSeconds = (limit: number, call: { readonly twiceTheTime?: boolean }): number => (call.twiceTheTime === true ? limit * MOST_TIMES_THE_LIMIT : limit);
// The top levels of effort take longer than the time limit of a call was set for.
export const takesLonger = (effort: string | null | undefined): boolean => effort === 'xhigh' || effort === 'max';

export interface ExecutorAdapter {
  readonly name: string;
  readonly version: string;
  // This adapter uses only a service-owned tool catalog and an empty agent view.
  readonly agentTools?: true;
  // Capabilities this adapter can enforce. An order needing anything else is not dispatched.
  readonly capabilities: readonly string[];
  // How the executor writes project files. mediated (the default): only
  // through ExecutorTools.publish. work_copy: it edits files itself, so the
  // service gives each execution call a copy of the project to work in.
  readonly writes?: 'mediated' | 'work_copy';
  // The source its usage entries name: the executor and who pays for it. The
  // service uses it for a call that was cut short before it reported anything.
  readonly usageSource?: string;
  // Bring what the adapter says of itself (its version) up to date. The
  // service calls it before it records a call, and it never raises: an
  // executor that cannot be used says so in the call's response.
  prepare?(): Promise<void>;
  run(request: ExecutorRequest, tools: ExecutorTools, signal: AbortSignal): Promise<ExecutorResponse>;
  // One short message to the executor, outside any order, the way a work call would run on this machine now: who
  // pays is checked first, and the executor is started (or asked) with no tools and one turn. `limitSeconds` is the
  // most it may take. It never raises: a failure is the response.
  tryout?(limitSeconds: number, tools: TryoutTools, signal: AbortSignal): Promise<TryoutResponse>;
  // The limits the owner chose the executor with, where its calls before an approval (intake, the review of a draft) keep to
  // them: the service then looks at what is left before such a call, and gives it with the tools (`tokensLeft`).
  readonly chosenBudget?: Budget;
  // The model the adapter's calls go to, where it knows: records name a role
  // by it (`evaluator:<adapter>:<model>`).
  readonly model?: string;
  // Its login serves one call at a time and a second waits for it: the two looks at a result are then made one after the other.
  readonly oneCall?: true;
  // The judging roles (roles.ts). Each is a call of its own, with its own
  // request and tools. An adapter that lacks a method does not play that
  // role: where the service would ask it, a person decides.
  negotiate?(request: NegotiateRequest, tools: RoleTools, signal: AbortSignal): Promise<NegotiateResponse>;
  judge?(request: JudgeRequest, tools: JudgeTools, signal: AbortSignal): Promise<JudgeResponse>;
  // How the agent looks at a result a second time, from the models that did the work. Without it, it looks again as it is.
  looks?(wish: LookWish): Promise<Looks>;
  // The levels of effort the usual model has, of those the work is asked with. `models`: those the order's calls reported,
  // read where the owner named none. Without it, all of them.
  workEfforts?(models: readonly string[]): Promise<readonly WorkEffort[]>;
  // The same agent asked for the model the owner named for the planning, which no other may take the place of; null
  // where they named none, or the one that does the work.
  planner?(): ExecutorAdapter | null;
  // The same agent asked for the model one tier below the usual one, which no other may take the place of, for an order of
  // clear work; null where the owner did not allow that, or there is none that may work. `usual`: as in `workEfforts`.
  lighter?(usual: readonly string[]): Promise<ExecutorAdapter | null>;
  // The same for the model one tier above the usual one, which works large orders and takes over those that still come back.
  stronger?(usual: readonly string[]): Promise<ExecutorAdapter | null>;
  arbitrate?(request: ArbitrateRequest, tools: ArbiterTools, signal: AbortSignal): Promise<ArbitrateResponse>;
  resolve?(request: ResolveRequest, tools: RoleTools, signal: AbortSignal): Promise<ResolveResponse>;
}

// --- Boundary validation ------------------------------------------------------
// Executor output is external input: validate the shape before the service uses it.

export function fail(message: string): never {
  throw new VigivelaError('invalid_executor_response', `Executor response: ${message}`);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function str(value: unknown, field: string): string {
  if (typeof value !== 'string') fail(`${field} must be a string`);
  return value;
}

function nullableStr(value: unknown, field: string): string | null {
  return value === null || value === undefined ? null : str(value, field);
}

function relPath(value: unknown, field: string): string {
  const path = normalizeRelativePath(str(value, field));
  if (path === null) fail(`${field} must be a project-relative file path`);
  return path;
}

export function strList(value: unknown, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail(`${field} must be an array of strings`);
  return value.map((item, i) => str(item, `${field}[${i}]`));
}

export function tokenCount(value: unknown, field: string): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    fail(`${field} must be a nonnegative integer or null`);
  }
  return value;
}

// The phases a worker's call may name. Those of the judging roles are named
// by the service from the purpose of the call (roles.ts), never by an executor.
const USAGE_PHASES = new Set(['intake', 'execution', 'review', 'retry']);

export function parseUsageEntry(value: unknown, field = 'usage'): UsageEntry {
  if (!isRecord(value)) fail(`${field} must be an object`);
  const phase = str(value.phase, `${field}.phase`);
  if (!USAGE_PHASES.has(phase)) fail(`${field}.phase "${phase}" is not a usage phase`);
  return {
    callId: str(value.callId, `${field}.callId`),
    phase: phase as UsageEntry['phase'],
    source: str(value.source, `${field}.source`),
    inputTokens: tokenCount(value.inputTokens, `${field}.inputTokens`),
    outputTokens: tokenCount(value.outputTokens, `${field}.outputTokens`),
    totalTokens: tokenCount(value.totalTokens, `${field}.totalTokens`),
    ...readUsageFacts(value),
  };
}

function usageList(value: unknown): UsageEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail('usage must be an array');
  return value.map((entry, i) => parseUsageEntry(entry, `usage[${i}]`));
}

const CHECK_TOOLS: Record<string, string[]> = {
  file_exists: ['path'],
  sha256: ['path', 'digest'],
  text_contains: ['path', 'text'],
  text_absent: ['path', 'text'],
};

function parseCriterion(value: unknown, field: string): ProposedCriterion {
  if (!isRecord(value)) fail(`${field} must be an object`);
  const id = str(value.id, `${field}.id`);
  const expected = str(value.expected, `${field}.expected`);
  const check = value.check;
  if (!isRecord(check)) fail(`${field}.check must be an object`);
  if (check.kind === 'human') {
    if ('procedure' in check) fail(`${field}.check.procedure is written by the evaluator: a proposal cannot set it`);
    if (check.needsPerson !== undefined && check.needsPerson !== true) fail(`${field}.check.needsPerson must be true when given`);
    const instructions = str(check.instructions, `${field}.check.instructions`);
    return { id, expected, check: check.needsPerson === true ? { kind: 'human', instructions, needsPerson: true } : { kind: 'human', instructions } };
  }
  if (check.kind === 'command') {
    // Only the name is read. Whatever else the executor put here (a command
    // line, a time limit) is not copied: it has no way into the draft.
    const name = str(check.name, `${field}.check.name`);
    if (!CHECK_NAME.test(name)) fail(`${field}.check.name must be the name of a registered check`);
    return { id, expected, check: { kind: 'command', name } };
  }
  if (check.kind !== 'tool') fail(`${field}.check.kind must be "tool", "command" or "human"`);
  const tool = str(check.tool, `${field}.check.tool`);
  const args = CHECK_TOOLS[tool];
  if (!args) fail(`${field}.check.tool "${tool}" is not a known check tool`);
  const parsed: Record<string, string> = { kind: 'tool', tool };
  for (const arg of args) parsed[arg] = str(check[arg], `${field}.check.${arg}`);
  parsed.path = relPath(check.path, `${field}.check.path`);
  if (tool === 'sha256') {
    const digest = canonicalDigest(parsed.digest ?? '');
    if (digest === null) fail(`${field}.check.digest must be a SHA-256 digest`);
    parsed.digest = digest;
  }
  // Shape verified field by field against CHECK_TOOLS above.
  return { id, expected, check: parsed as unknown as ToolCheck };
}

// What is wrong with deliverables that lie where nothing is to be touched, or null. A directory that holds such a place is fine.
export function notToBeTouched(deliverables: readonly Pick<Deliverable, 'path'>[], doNotTouch: readonly string[]): string | null {
  for (const { path } of deliverables) {
    const kept = doNotTouch.find((place) => covers(place, path));
    if (kept !== undefined) return `deliverables names ${path}, and doNotTouch says that ${kept} stays as it is`;
  }
  return null;
}

export function parseProposal(value: unknown): WorkOrderProposal {
  if (!isRecord(value)) fail('proposal must be an object');
  const budget = value.budget;
  if (!isRecord(budget)) fail('proposal.budget must be an object');
  const maxAttempts = budget.maxAttempts;
  if (typeof maxAttempts !== 'number' || !Number.isInteger(maxAttempts) || maxAttempts < 1) {
    fail('proposal.budget.maxAttempts must be a positive integer');
  }
  const impact = value.impactStudy;
  let impactStudy: ImpactStudy | null = null;
  if (impact !== null && impact !== undefined) {
    if (!isRecord(impact)) fail('proposal.impactStudy must be an object or null');
    impactStudy = {
      metric: str(impact.metric, 'proposal.impactStudy.metric'),
      baseline: nullableStr(impact.baseline, 'proposal.impactStudy.baseline'),
      window: str(impact.window, 'proposal.impactStudy.window'),
    };
  }
  if (!Array.isArray(value.deliverables)) fail('proposal.deliverables must be an array');
  if (!Array.isArray(value.criteria)) fail('proposal.criteria must be an array');
  const criteria = value.criteria.map((c, i) => parseCriterion(c, `proposal.criteria[${i}]`));
  const ids = new Set(criteria.map((c) => c.id));
  if (ids.size !== criteria.length) fail('proposal.criteria ids must be unique');
  const deliverables = value.deliverables.map((d, i) => {
    if (!isRecord(d)) fail(`proposal.deliverables[${i}] must be an object`);
    return { path: relPath(d.path, `proposal.deliverables[${i}].path`), description: str(d.description, `proposal.deliverables[${i}].description`) };
  });
  // A directory may be written with a slash at its end.
  const doNotTouch = value.doNotTouch === undefined ? null : [...new Set(strList(value.doNotTouch, 'proposal.doNotTouch').map((p, i) => relPath(p.replace(/\/+$/, ''), `proposal.doNotTouch[${i}]`)))];
  const clash = notToBeTouched(deliverables, doNotTouch ?? []);
  if (clash !== null) fail(`proposal.${clash}`);
  if (value.replaces !== undefined && !Array.isArray(value.replaces)) fail('proposal.replaces must be an array');
  const replaces = (value.replaces ?? []).map((r: unknown, i: number) => {
    if (!isRecord(r)) fail(`proposal.replaces[${i}] must be an object`);
    const reason = str(r.reason, `proposal.replaces[${i}].reason`);
    if (reason.trim() === '') fail(`proposal.replaces[${i}].reason must say why`);
    return { criterion: str(r.criterion, `proposal.replaces[${i}].criterion`), reason };
  });
  return {
    ...(value.title === undefined || value.title === null ? {} : { title: str(value.title, 'proposal.title') }),
    ...(value.titleIn === undefined ? {} : { titleIn: textIn(value.titleIn, 'proposal.titleIn') }),
    goal: str(value.goal, 'proposal.goal'),
    ...(value.context === undefined ? {} : { context: nullableStr(value.context, 'proposal.context') }),
    scope: nullableStr(value.scope, 'proposal.scope'),
    constraints: strList(value.constraints, 'proposal.constraints'),
    ...(doNotTouch === null ? {} : { doNotTouch }),
    deliverables,
    criteria,
    ...(replaces.length > 0 ? { replaces } : {}),
    requiredCapabilities: strList(value.requiredCapabilities, 'proposal.requiredCapabilities'),
    budget: { maxTokens: tokenCount(budget.maxTokens, 'proposal.budget.maxTokens'), maxAttempts },
    stopConditions: strList(value.stopConditions, 'proposal.stopConditions'),
    impactStudy,
    ...(value.workKind === undefined || value.workKind === null ? {} : { workKind: workKind(value.workKind) }),
  };
}

function workKind(value: unknown): WorkKind {
  if (!isRecord(value)) fail('proposal.workKind must be an object');
  const kind = WORK_KINDS.find((k) => k === value.kind);
  if (!kind) fail(`proposal.workKind.kind must be one of ${WORK_KINDS.join(', ')}`);
  return { kind, reason: str(value.reason, 'proposal.workKind.reason'), shownBy: nullableStr(value.shownBy ?? null, 'proposal.workKind.shownBy') };
}

function textIn(value: unknown, what: string): TextIn {
  if (!isRecord(value)) fail(`${what} must be an object`);
  return { language: str(value.language, `${what}.language`), text: str(value.text, `${what}.text`) };
}

function choiceList(value: unknown): QuestionChoice[] {
  if (!Array.isArray(value) || value.length < MIN_CHOICES || value.length > MAX_CHOICES) fail(`choices must be ${MIN_CHOICES} to ${MAX_CHOICES} answers`);
  return value.map((c, i) => {
    if (!isRecord(c) || typeof c.recommended !== 'boolean') fail(`choices[${i}] must say whether it is recommended`);
    return { answer: str(c.answer, `choices[${i}].answer`), recommended: c.recommended, ...(c.answerIn === undefined ? {} : { answerIn: str(c.answerIn, `choices[${i}].answerIn`) }) };
  });
}

function rejectedList(value: unknown): Kept {
  if (value === undefined) return {};
  if (!Array.isArray(value)) fail('rejectedAnswers must be an array');
  if (value.length > REJECTED_ANSWERS_MAX) fail(`rejectedAnswers holds more than ${REJECTED_ANSWERS_MAX} answers`);
  return {
    rejectedAnswers: value.map((entry, i) => {
      if (!isRecord(entry)) fail(`rejectedAnswers[${i}] must be an object`);
      const reason = str(entry.reason, `rejectedAnswers[${i}].reason`);
      const answer = str(entry.answer, `rejectedAnswers[${i}].answer`);
      if (reason.length > REJECTED_REASON_CHARS) fail(`rejectedAnswers[${i}].reason is longer than ${REJECTED_REASON_CHARS} characters`);
      if (answer.length > REJECTED_ANSWER_CHARS) fail(`rejectedAnswers[${i}].answer is longer than ${REJECTED_ANSWER_CHARS} characters`);
      return { reason, answer };
    }),
  };
}

const UNAVAILABLE_REASONS: ReadonlySet<string> = new Set(UNAVAILABLE_REASON_LIST);
const CATEGORY_GIVEN_CHARS = 80;

// The mark of a refusal that passes by itself, in the answer of a work call and of a role alike.
export function passingIn(value: Record<string, unknown>, reason: string): { passes?: Passing } {
  if (value.passes === undefined || value.passes === null) return {};
  if (reason !== 'quota') fail('passes is given only with the reason "quota"');
  if (!isRecord(value.passes)) fail('passes must be an object');
  return { passes: { until: nullableStr(value.passes.until, 'passes.until') } };
}

const notOfferedIn = (value: Record<string, unknown>): { notOffered?: true } => (value.notOffered === true ? { notOffered: true } : {});

export function parseExecutorResponse(value: unknown): ExecutorResponse {
  if (!isRecord(value)) fail('must be an object');
  const usage = usageList(value.usage);
  const kept = rejectedList(value.rejectedAnswers);
  switch (value.kind) {
    case 'result':
      return {
        kind: 'result',
        proposal: value.proposal === null || value.proposal === undefined ? null : parseProposal(value.proposal),
        artifacts: strList(value.artifacts, 'artifacts').map((a, i) => relPath(a, `artifacts[${i}]`)),
        summary: nullableStr(value.summary, 'summary'),
        usage,
        ...kept,
      };
    case 'needsDecision': {
      const given = nullableStr(value.category, 'category');
      const category = NEEDS_DECISION_CATEGORIES.find((c) => c === given) ?? null;
      return {
        kind: 'needsDecision',
        question: str(value.question, 'question'),
        evidence: strList(value.evidence, 'evidence'),
        expectedDecision: str(value.expectedDecision, 'expectedDecision'),
        ...(value.choices === undefined ? {} : { choices: choiceList(value.choices) }),
        ...(value.questionIn === undefined ? {} : { questionIn: textIn(value.questionIn, 'questionIn') }),
        category,
        // What the executor wrote where no known category stands, shortened: it is shown to a person, never acted on.
        categoryGiven: given !== null && category === null ? given.slice(0, CATEGORY_GIVEN_CHARS) : null,
        usage,
        ...kept,
      };
    }
    case 'stopConditionMet':
      return { kind: 'stopConditionMet', condition: str(value.condition, 'condition'), evidence: strList(value.evidence, 'evidence'), usage, ...kept };
    case 'unavailable': {
      const reason = str(value.reason, 'reason');
      if (!UNAVAILABLE_REASONS.has(reason)) fail(`reason "${reason}" is not recognized`);
      return { kind: 'unavailable', reason: reason as UnavailableReason, detail: str(value.detail, 'detail'), usage, ...(value.hold === true ? { hold: true as const } : {}), ...passingIn(value, reason), ...notOfferedIn(value), ...kept };
    }
    case 'error':
      if (typeof value.retryable !== 'boolean') fail('retryable must be a boolean');
      return { kind: 'error', message: str(value.message, 'message'), retryable: value.retryable, usage, ...notOfferedIn(value), ...kept };
    default:
      return fail(`unknown kind ${JSON.stringify(value.kind)}`);
  }
}
