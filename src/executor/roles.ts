import type { AgentTools } from './agent-tools.ts';
// The judging roles at the executor boundary. Beside the worker (`intake`,
// `execute`) an executor can be asked to play three roles, each a separate
// call with its own request type, its own tools and no memory of any other
// call:
//
//   evaluator  negotiate  reviews a draft contract before work starts
//              judge      judges the criteria tools cannot check
//   arbiter    arbitrate  decides a gate the owner's rules leave open
//   resolver   resolve    works on a block the worker could not get past
//
// What a role is given is its request and nothing else, so what a role cannot
// be told is settled by the types below:
//
// - `ArbitrateRequest` has no field for text an executor wrote. A proposed
//   change reaches the arbiter as structure: paths, identifiers, check kinds
//   and numbers. The only free text in it is the person's own request.
// - `JudgeRequest` has no field for what the worker said about its work.
//
// A role proposes and reports. The service validates what it returned (below)
// and acts on it; an answer out of shape is no answer, and a person decides.
import type { ViewListing } from '../engine/projectview.ts';
import {
  NEEDS_DECISION_CATEGORIES,
  WORK_ORDER_FIELDS,
  type ArtifactRef,
  type BlockFacts,
  type BlockKind,
  type BlockStep,
  type Budget,
  type Ceilings,
  type ChangeRules,
  type CriterionReview,
  type Gate,
  type LeftOutReason,
  type NeedsDecisionCategory,
  type Passing,
  type Review,
  type UsageEntry,
  type UsagePhase,
  type WorkOrder,
  type WorkOrderField,
} from '../core/contracts.ts';
import {
  UNAVAILABLE_REASON_LIST,
  fail,
  isRecord,
  parseProposal,
  str,
  strList,
  tokenCount,
  type AnsweredQuestion,
  type ContextDocument,
  type ExecutorChild,
  type ExecutorTools,
  type OfferedCheck,
  type SpawnOptions,
  passingIn,
  type UnavailableReason,
  type WorkOrderProposal,
} from './adapter.ts';
import { readUsageFacts } from './usage-facts.ts';
import type { UsePage } from './page-tools.ts';

export const ROLE_PURPOSES = ['negotiate', 'judge', 'arbitrate', 'resolve'] as const;
export type RolePurpose = (typeof ROLE_PURPOSES)[number];

export type RoleName = 'evaluator' | 'arbiter' | 'resolver';

export const ROLE_OF: Record<RolePurpose, RoleName> = { negotiate: 'evaluator', judge: 'evaluator', arbitrate: 'arbiter', resolve: 'resolver' };

// The usage phase of a role's calls. The service names it from the purpose;
// what an adapter says the phase is, is not used.
export const PHASE_OF: Record<RolePurpose, UsagePhase> = { negotiate: 'negotiation', judge: 'evaluation', arbitrate: 'arbitration', resolve: 'resolution' };

// Who decided, as records name a role: `evaluator:claude-code:opus`, and with an effort that was asked for `evaluator:claude-code:opus:high`.
export function roleActor(purpose: RolePurpose, executor: string, model: string | null, effort: string | null = null): string {
  return `${ROLE_OF[purpose]}:${executor}:${model ?? 'default'}${effort === null ? '' : `:${effort}`}`;
}

// What every role's request says about the order it is for.
interface RoleRequestBase {
  projectId: string;
  orderId: string;
  revision: number;
  // 1-based count of calls with this purpose for this order, so a
  // deterministic executor can pick its scripted response after a restart.
  call: number;
  // The ID of the role call that carries this request: one per call, whatever the order, the revision and the number of the call. A
  // canary run makes its role calls with no order's call number, so only this ID tells the calls apart in what they are counted by.
  roleCallId: string;
  // The person's own words: the anchor of every judgment.
  originalRequest: string;
}

// --- Evaluator: negotiate ------------------------------------------------------

export interface NegotiateRequest extends RoleRequestBase {
  purpose: 'negotiate';
  // The contract as the worker drafted it, with its baseline.
  draft: WorkOrder;
  context: ContextDocument[];
  checks: OfferedCheck[];
  // At the judgment the project's page can be opened in a browser. Absent where it cannot.
  page?: true;
  // Which round of the negotiation this is, and how many the rules allow.
  round: number;
  rounds: number;
}

// What a field of the draft must say for the evaluator to agree.
export interface Objection {
  field: WorkOrderField;
  mustSay: string;
}

// How the evaluator will judge a criterion only a judgment can settle.
export interface CriterionProcedure {
  criterionId: string;
  procedure: string;
}

// A criterion the evaluator will not judge: a person must.
export interface PersonMark {
  criterionId: string;
  reason: string;
}

// The IDs of the criteria a procedure is agreed for before the work: those only a judgment settles. One that repeats a
// point of an earlier order of the series has its procedure already.
export const judgmentIds = (draft: WorkOrder): Set<string> => new Set(draft.criteria.filter((c) => c.check.kind === 'human' && c.from === undefined).map((c) => c.id));

export type NegotiateResponse =
  | { kind: 'agree'; procedures: CriterionProcedure[]; needsPerson: PersonMark[]; usage: UsageEntry[] }
  | { kind: 'object'; objections: Objection[]; usage: UsageEntry[] }
  | RoleFailure;

// --- Evaluator: judge ----------------------------------------------------------

export interface JudgeCriterion {
  criterionId: string;
  expected: string;
  // The procedure the evaluator wrote at negotiation, frozen with the revision.
  procedure: string;
}

// What the order changed in a file that was there before it, in the lines of the file as it is now: from and to, both
// counted, and the lines after which something was taken out (0: at the start).
export interface ChangedLines {
  lines: [number, number][];
  removedAfter: number[];
}

// `made`: the order made the file. Without it and without `changed`, the service does not know what the file was before.
export type JudgeArtifact = ArtifactRef & { changed?: ChangedLines; made?: true };

export interface JudgeRequest extends RoleRequestBase {
  purpose: 'judge';
  workOrder: WorkOrder;
  criteria: JudgeCriterion[];
  // The candidate: the versions of the submitted files the review read, and what the order changed in each.
  artifacts: JudgeArtifact[];
  // The files the order took out and that are gone from the candidate. Absent where there are none.
  removed?: string[];
  // What the service established about the other criteria in this review.
  evidence: CriterionReview[];
  // Whether the owner's rules let the evaluator run commands on the candidate.
  mayRun: boolean;
  // The project's page can be opened in a browser (`JudgeTools.page`). Absent where it cannot.
  page?: true;
  context: ContextDocument[];
  // The answers on record to the questions the worker asked during the work,
  // oldest first. A question is the worker's wording and is not in the request.
  answers: JudgeAnswer[];
}

// An answer on record to a question asked during the work. `answeredBy` is there
// only where the resolver answered, and holds its actor.
export interface JudgeAnswer {
  questionId: string;
  answer: string;
  answeredBy?: string;
}

export const VERDICTS = ['pass', 'fail', 'cannot_judge'] as const;
export type Verdict = (typeof VERDICTS)[number];

export interface CriterionVerdict {
  criterionId: string;
  verdict: Verdict;
  // The runs the verdict rests on: IDs the `run` tool returned in this call.
  runs: string[];
  // Whether a pass rests on a run of the work or on reading it. Absent in an answer stored before the evaluator was asked.
  how?: 'ran' | 'read';
  note: string;
}

// Something broken in a file of the candidate that no criterion speaks of, with
// the criterion it stands nearest to. The service lets it fail that criterion
// (src/engine/judging.ts), so that the work goes back as for any failed one.
// `criterionId` may name one it was not asked about: the fault counts all the same.
export interface JudgeFinding {
  criterionId: string;
  path: string;
  what: string;
  // The fault was in the file before the order. Counted only where the service knows the file was there.
  before?: true;
}

// `findings` is absent in an answer stored before the evaluator was asked for them.
export type JudgeResponse = { kind: 'verdicts'; verdicts: CriterionVerdict[]; findings?: JudgeFinding[]; usage: UsageEntry[] } | RoleFailure;

// A command the evaluator names to be run, for an adapter whose evaluator names them first and is given what came of
// them after (Claude Code at judgment): the criterion it serves, the argument vector (no shell) and, optionally, how
// long it may run.
export interface JudgeCommand {
  criterionId: string;
  argv: string[];
  timeoutSeconds?: number;
}

// The most commands one judgment names: the number the service lets the evaluator run in one call.
export const MAX_JUDGE_COMMANDS = 20;

// What came of one such command: the service's record of the run, or why it did not run (refused by the owner's
// rules, could not start, stopped).
export type CommandOutcome = { command: JudgeCommand; run: RoleRun } | { command: JudgeCommand; notRun: string };

// --- Arbiter -------------------------------------------------------------------

// A criterion as the arbiter is told of it: its identifier, the kind of its
// check and, for a check with a name of the owner's or the service's, that name.
// Never its wording.
export interface ArbiterCriterion {
  id: string;
  kind: 'tool' | 'command' | 'human';
  check: string | null;
}

export interface ArbitrateRequest {
  purpose: 'arbitrate';
  projectId: string;
  orderId: string;
  revision: number;
  call: number;
  // The ID of the role call that carries this request (see RoleRequestBase).
  roleCallId: string;
  gate: Gate;
  // The person's own words.
  originalRequest: string;
  // The owner's rules that bound the decision.
  rules: { policyDigest: string; change: ChangeRules; ceilings: Ceilings | null };
  // The agreement in force, as structure.
  agreement: { deliverables: string[]; criteria: ArbiterCriterion[]; budget: Budget | null };
  // The proposed change, as structure. `budget` is the proposed one where it differs.
  change: { pathsAdded: string[]; criteriaAdded: ArbiterCriterion[]; budget: Budget | null };
  // What the service recorded about the order.
  facts: {
    leftOut: { path: string; reason: LeftOutReason }[];
    failedCriteria: string[];
    // Of the paths the change adds, those the review names where it says what failed.
    addedPathsNamed: string[];
    knownTokens: number;
    attempts: number;
    widenings: number;
    requests: number;
  };
}

export const ARBITER_VERDICTS = ['allow', 'deny', 'escalate'] as const;
export type ArbiterVerdict = (typeof ARBITER_VERDICTS)[number];

export type ArbitrateResponse =
  // `rules` names the rules the arbiter applied, in its own words.
  { kind: 'decision'; verdict: ArbiterVerdict; rules: string[]; reason: string; usage: UsageEntry[] } | RoleFailure;

// --- Resolver ------------------------------------------------------------------

export interface ResolveRequest extends RoleRequestBase {
  purpose: 'resolve';
  workOrder: WorkOrder;
  // What stopped the order, as the service recorded it.
  block: { kind: BlockKind; attempt: number | null; facts: BlockFacts; steps: BlockStep[] };
  // The worker's question, when the block is one: the resolver answers it.
  question: { question: string; evidence: string[]; category: NeedsDecisionCategory } | null;
  reviews: Review[];
  answers: AnsweredQuestion[];
  context: ContextDocument[];
  checks: OfferedCheck[];
  // What the resolver may still use of the order's tokens; null where the agreement sets no limit.
  remainingTokens: number | null;
}

export type ResolveResponse =
  // Another way to reach the goal inside the agreement, for the next attempt.
  | { kind: 'approach'; approach: string; evidence: string[]; usage: UsageEntry[] }
  // The agreement must change. The proposal passes the `change` gate like any other.
  | { kind: 'change'; proposal: WorkOrderProposal; reason: string; usage: UsageEntry[] }
  // The goal cannot be reached under the rules; `options` is what a person could decide.
  | { kind: 'impossible'; reason: string; options: string[]; usage: UsageEntry[] }
  // The answer to the worker's question. `assumed` marks a default taken
  // because the project does not say: it is reported as an assumption.
  | { kind: 'answer'; answer: string; assumed: boolean; evidence: string[]; usage: UsageEntry[] }
  | RoleFailure;

// --- Common --------------------------------------------------------------------

// `hold`: the cause is the hold on Vigivela's login of Claude Code (a renewal reached a model); a person's retry lifts it.
// `notOffered`: the model that was asked for is not to be had; another may be.
export type RoleFailure = { kind: 'unavailable'; reason: UnavailableReason; detail: string; usage: UsageEntry[]; hold?: true; passes?: Passing; notOffered?: true } | { kind: 'error'; message: string; retryable: boolean; usage: UsageEntry[]; notOffered?: true };

export type RoleRequest = NegotiateRequest | JudgeRequest | ArbitrateRequest | ResolveRequest;
export type RoleResponse = NegotiateResponse | JudgeResponse | ArbitrateResponse | ResolveResponse;

// A command the evaluator ran through the service, as it is told of it.
export interface RoleRun {
  runId: string;
  exitCode: number | null;
  signal: string | null;
  timedOut: boolean;
  outputTail: string;
  // Set where the command printed more than `outputTail` holds.
  outputCut?: true;
  // What the service has to say about the run, where the output may mislead.
  note?: string;
}

// How much of the end of a command's output the evaluator is given, in characters. It judges from what it is shown, and the
// record of a run (2000 characters) was too little: asked to print a source file, it saw the last lines and could pass nothing.
export const EVALUATOR_OUTPUT_CHARS = 16_000;

// What a role may do during its call. A role writes nothing.
export interface RoleTools {
  agent?: AgentTools;
  // What the call may use of the order's tokens; null or absent where nothing limits it (a canary run belongs to no order).
  // It stands here and not in the request: the digest of a request is evidence of what the role was asked, and what is left
  // must not bear on a judgment. The resolver's is in its request (`remainingTokens`), because it is told.
  readonly tokensLeft?: number | null;
  // A usage callback. Repeating a callId adds nothing.
  reportUsage(entry: Omit<UsageEntry, 'phase'>): void;
  // Read a text file of the project, or list one of its directories, as the
  // worker's tools do.
  read(path: string): Promise<string>;
  list(path: string): Promise<ViewListing>;
  // Start a process of the role (argv, no shell), for an adapter that has file
  // access of its own: the same signature and contract as
  // `ExecutorTools.spawn`. It starts behind the wall with the project
  // read-only, as a work copy would hold it (no secrets directory, no hidden
  // path of an accepted check, no version control metadata), and nothing can be written there.
  // The service records it on the role call, stops its group when the call is
  // stopped or ends, and stops it at the next start if a crash left it
  // running. One process at a time. A canary run's judge calls have no role call: their process is recorded on the run.
  spawn(argv: readonly string[], options?: SpawnOptions): Promise<ExecutorChild>;
  // Have the program renew its login before a run (see `ExecutorTools.renew`). Null where no renewal applies.
  renew?: ExecutorTools['renew'];
  // Where the adapter tells what the call sent and what the agent did on the way (see `ExecutorTools.record`).
  record?: ExecutorTools['record'];
}

export interface JudgeTools extends RoleTools {
  // The call may take twice the time the owner set for one: it may have to wait for a command of the other look at the same
  // result, which is made at the same time.
  readonly twiceTheTime?: boolean;
  // Run a command (argv, no shell) on the candidate: behind the wall, with the
  // project read-only, no network and no credentials. The service records the
  // run; a `pass` counts only when it cites one. Throws where the owner's
  // rules do not let the evaluator run commands.
  // `leftSeconds` is what the call has left: it holds for the wait for a turn, where the call has one to wait for, and for
  // the command together. `timeoutSeconds` counts from the command's own start.
  run(argv: readonly string[], options?: { criterionId?: string; timeoutSeconds?: number; leftSeconds?: number }): Promise<RoleRun>;
  // One step on the project's page in a browser behind the wall; the first starts both. All steps of the call are one run,
  // whose ID the first answer tells. Present where the request says `page`.
  page?: UsePage;
}

// The arbiter reads nothing and runs nothing: it has its request. A process of
// its own starts behind the wall in an empty directory, with no view of the
// project at all.
export type ArbiterTools = Pick<RoleTools, 'reportUsage' | 'spawn' | 'renew' | 'agent' | 'record'>;

// --- Boundary validation -------------------------------------------------------
// What a role returns is external input: validate the shape before the service uses it.

// Text a role wrote is kept, shown and handed on; it is bounded.
const MAX_TEXT = 8000;
const MAX_ITEMS = 64;

function text(value: unknown, field: string): string {
  const s = str(value, field);
  if (s.trim() === '') fail(`${field} must not be empty`);
  if (s.length > MAX_TEXT) fail(`${field} must be at most ${MAX_TEXT} characters`);
  return s;
}

function list(value: unknown, field: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_ITEMS) fail(`${field} must be an array of at most ${MAX_ITEMS} entries`);
  return value;
}

function texts(value: unknown, field: string): string[] {
  return list(value, field).map((item, i) => text(item, `${field}[${i}]`));
}

// A usage entry of a role. The phase an adapter gives is not read.
function roleUsage(value: unknown, phase: UsagePhase): UsageEntry[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) fail('usage must be an array');
  return value.map((entry, i) => parseRoleUsage(entry, phase, `usage[${i}]`));
}

export function parseRoleUsage(value: unknown, phase: UsagePhase, field = 'usage'): UsageEntry {
  if (!isRecord(value)) fail(`${field} must be an object`);
  return {
    callId: str(value.callId, `${field}.callId`),
    phase,
    source: str(value.source, `${field}.source`),
    inputTokens: tokenCount(value.inputTokens, `${field}.inputTokens`),
    outputTokens: tokenCount(value.outputTokens, `${field}.outputTokens`),
    totalTokens: tokenCount(value.totalTokens, `${field}.totalTokens`),
    ...readUsageFacts(value),
  };
}

const UNAVAILABLE_REASONS: ReadonlySet<string> = new Set(UNAVAILABLE_REASON_LIST);

function failure(value: Record<string, unknown>, usage: UsageEntry[]): RoleFailure | null {
  const missing = value.notOffered === true ? { notOffered: true as const } : {};
  if (value.kind === 'unavailable') {
    const reason = str(value.reason, 'reason');
    if (!UNAVAILABLE_REASONS.has(reason)) fail(`reason "${reason}" is not recognized`);
    return { kind: 'unavailable', reason: reason as UnavailableReason, detail: str(value.detail, 'detail'), usage, ...(value.hold === true ? { hold: true as const } : {}), ...passingIn(value, reason), ...missing };
  }
  if (value.kind === 'error') {
    if (typeof value.retryable !== 'boolean') fail('retryable must be a boolean');
    return { kind: 'error', message: str(value.message, 'message'), retryable: value.retryable, usage, ...missing };
  }
  return null;
}

// A criterion a role names must be one it was asked about, and named once.
function criterionId(value: unknown, field: string, known: ReadonlySet<string>, seen: Set<string>): string {
  const id = str(value, field);
  if (!known.has(id)) fail(`${field} "${id.slice(0, 80)}" is not a criterion of the request`);
  if (seen.has(id)) fail(`${field} "${id.slice(0, 80)}" is named twice`);
  seen.add(id);
  return id;
}

// `humanCriteria`: the IDs of the draft's criteria only a judgment can settle.
export function parseNegotiateResponse(value: unknown, humanCriteria: ReadonlySet<string>): NegotiateResponse {
  if (!isRecord(value)) fail('must be an object');
  const usage = roleUsage(value.usage, PHASE_OF.negotiate);
  const failed = failure(value, usage);
  if (failed) return failed;
  if (value.kind === 'agree') {
    const seen = new Set<string>();
    const procedures = list(value.procedures, 'procedures').map((item, i) => {
      if (!isRecord(item)) fail(`procedures[${i}] must be an object`);
      return { criterionId: criterionId(item.criterionId, `procedures[${i}].criterionId`, humanCriteria, seen), procedure: text(item.procedure, `procedures[${i}].procedure`) };
    });
    const needsPerson = list(value.needsPerson, 'needsPerson').map((item, i) => {
      if (!isRecord(item)) fail(`needsPerson[${i}] must be an object`);
      return { criterionId: criterionId(item.criterionId, `needsPerson[${i}].criterionId`, humanCriteria, seen), reason: text(item.reason, `needsPerson[${i}].reason`) };
    });
    return { kind: 'agree', procedures, needsPerson, usage };
  }
  if (value.kind === 'object') {
    const objections = list(value.objections, 'objections').map((item, i) => {
      if (!isRecord(item)) fail(`objections[${i}] must be an object`);
      const field = WORK_ORDER_FIELDS.find((f) => f === item.field);
      if (!field) fail(`objections[${i}].field must be one of ${WORK_ORDER_FIELDS.join(', ')}`);
      return { field, mustSay: text(item.mustSay, `objections[${i}].mustSay`) };
    });
    // An objection names what must change: none is not an objection.
    if (objections.length === 0) fail('objections must name at least one field');
    return { kind: 'object', objections, usage };
  }
  return fail(`unknown kind ${JSON.stringify(value.kind)}`);
}

// `asked`: the IDs of the criteria the evaluator was asked to judge. One it was
// not asked about is refused. With `complete`, a criterion it leaves out is
// refused too: the service asks for exactly one verdict per criterion.
export function parseJudgeResponse(value: unknown, asked: ReadonlySet<string>, complete = false): JudgeResponse {
  if (!isRecord(value)) fail('must be an object');
  const usage = roleUsage(value.usage, PHASE_OF.judge);
  const failed = failure(value, usage);
  if (failed) return failed;
  if (value.kind !== 'verdicts') return fail(`unknown kind ${JSON.stringify(value.kind)}`);
  const seen = new Set<string>();
  const verdicts = list(value.verdicts, 'verdicts').map((item, i) => {
    if (!isRecord(item)) fail(`verdicts[${i}] must be an object`);
    const verdict = VERDICTS.find((v) => v === item.verdict);
    if (!verdict) fail(`verdicts[${i}].verdict must be one of ${VERDICTS.join(', ')}`);
    return {
      criterionId: criterionId(item.criterionId, `verdicts[${i}].criterionId`, asked, seen),
      verdict,
      runs: strList(item.runs, `verdicts[${i}].runs`).slice(0, MAX_ITEMS),
      // No reason to ask again: any other word is the careful one.
      ...(item.how === undefined || item.how === null ? {} : { how: item.how === 'ran' ? ('ran' as const) : ('read' as const) }),
      note: text(item.note, `verdicts[${i}].note`),
    };
  });
  if (complete) {
    const missing = [...asked].filter((id) => !seen.has(id));
    if (missing.length > 0) fail(`verdicts must give a verdict for every criterion asked; none is given for ${missing.map((id) => `"${id.slice(0, 80)}"`).join(', ')}`);
  }
  // Several findings may stand nearest to one criterion.
  const findings = list(value.findings, 'findings').map((item, i): JudgeFinding => {
    if (!isRecord(item)) fail(`findings[${i}] must be an object`);
    if (item.before !== undefined && item.before !== null && typeof item.before !== 'boolean') fail(`findings[${i}].before must be true or false`);
    return {
      criterionId: text(item.criterionId, `findings[${i}].criterionId`),
      path: text(item.path, `findings[${i}].path`),
      what: text(item.what, `findings[${i}].what`),
      ...(item.before === true ? { before: true as const } : {}),
    };
  });
  return { kind: 'verdicts', verdicts, ...(findings.length > 0 ? { findings } : {}), usage };
}

// The commands the evaluator named, from its answer: `asked` are the criteria it was asked about. An answer out of
// shape (more commands than a call may run included) is no answer.
export function parseJudgeCommands(value: unknown, asked: ReadonlySet<string>): JudgeCommand[] {
  if (!isRecord(value)) fail('must be an object');
  if (value.kind !== 'commands') fail(`kind must be "commands", not ${JSON.stringify(value.kind)}`);
  if (!Array.isArray(value.commands)) fail('commands must be an array');
  if (value.commands.length > MAX_JUDGE_COMMANDS) fail(`commands must name at most ${MAX_JUDGE_COMMANDS} commands, not ${value.commands.length}`);
  return value.commands.map((item, i): JudgeCommand => {
    if (!isRecord(item)) fail(`commands[${i}] must be an object`);
    const id = str(item.criterionId, `commands[${i}].criterionId`);
    if (!asked.has(id)) fail(`commands[${i}].criterionId "${id.slice(0, 80)}" is not a criterion of the request`);
    if (!Array.isArray(item.argv) || item.argv.length === 0 || item.argv.length > MAX_ITEMS) fail(`commands[${i}].argv must be an array of 1 to ${MAX_ITEMS} strings`);
    const argv = item.argv.map((a, j) => {
      const part = str(a, `commands[${i}].argv[${j}]`);
      if (part.length > MAX_TEXT) fail(`commands[${i}].argv[${j}] must be at most ${MAX_TEXT} characters`);
      return part;
    });
    if (argv[0] === '') fail(`commands[${i}].argv must start with the program to run`);
    const timeout = item.timeoutSeconds;
    if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isFinite(timeout) || timeout <= 0)) fail(`commands[${i}].timeoutSeconds must be a positive number of seconds`);
    return { criterionId: id, argv, ...(timeout === undefined ? {} : { timeoutSeconds: timeout as number }) };
  });
}

export function parseArbitrateResponse(value: unknown): ArbitrateResponse {
  if (!isRecord(value)) fail('must be an object');
  const usage = roleUsage(value.usage, PHASE_OF.arbitrate);
  const failed = failure(value, usage);
  if (failed) return failed;
  if (value.kind !== 'decision') return fail(`unknown kind ${JSON.stringify(value.kind)}`);
  const verdict = ARBITER_VERDICTS.find((v) => v === value.verdict);
  if (!verdict) fail(`verdict must be one of ${ARBITER_VERDICTS.join(', ')}`);
  return { kind: 'decision', verdict, rules: texts(value.rules, 'rules'), reason: text(value.reason, 'reason'), usage };
}

// `question`: whether the resolver was asked a question. Only then may it answer one.
export function parseResolveResponse(value: unknown, question: boolean): ResolveResponse {
  if (!isRecord(value)) fail('must be an object');
  const usage = roleUsage(value.usage, PHASE_OF.resolve);
  const failed = failure(value, usage);
  if (failed) return failed;
  switch (value.kind) {
    case 'approach':
      return { kind: 'approach', approach: text(value.approach, 'approach'), evidence: texts(value.evidence, 'evidence'), usage };
    case 'change':
      return { kind: 'change', proposal: parseProposal(value.proposal), reason: text(value.reason, 'reason'), usage };
    case 'impossible':
      return { kind: 'impossible', reason: text(value.reason, 'reason'), options: texts(value.options, 'options'), usage };
    case 'answer':
      if (!question) fail('an answer was given, but no question was asked');
      if (typeof value.assumed !== 'boolean') fail('assumed must be a boolean');
      return { kind: 'answer', answer: text(value.answer, 'answer'), assumed: value.assumed, evidence: texts(value.evidence, 'evidence'), usage };
    default:
      return fail(`unknown kind ${JSON.stringify(value.kind)}`);
  }
}

// The categories of question a resolver may answer: the others are a person's.
export const RESOLVABLE_CATEGORIES: readonly NeedsDecisionCategory[] = NEEDS_DECISION_CATEGORIES.filter((c) => c === 'fact_about_project' || c === 'choice_within_agreement');

// --- An answer asked for once more --------------------------------------------------------------

// The answer of a role as the service reads it for its request: what the engine's own reading refuses for its shape is refused here.
export function parseRoleResponse(request: RoleRequest, value: unknown): RoleResponse {
  switch (request.purpose) {
    case 'negotiate':
      return parseNegotiateResponse(value, judgmentIds(request.draft));
    case 'judge':
      return parseJudgeResponse(value, new Set(request.criteria.map((c) => c.criterionId)), true);
    case 'arbitrate':
      return parseArbitrateResponse(value);
    case 'resolve':
      return parseResolveResponse(value, request.question !== null);
  }
}

const records = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const word = (value: unknown): string => (typeof value === 'string' ? value.trim().toLowerCase() : '');

// What a corrected answer changed that it had to keep, or null. The role that corrects has no tools and sees nothing of the
// project: it may put right how it said something, and decide nothing. So the kind stays, and an arbiter's verdict; a criterion
// that was failed stays failed, one passes only where the first answer passed it, and no finding is dropped.
export function changedByCorrection(first: Record<string, unknown>, second: Record<string, unknown>): string | null {
  if (word(first.kind) !== word(second.kind)) return `the corrected answer changed the kind from ${JSON.stringify(first.kind ?? null)} to ${JSON.stringify(second.kind ?? null)}`;
  if (second.kind === 'decision' && word(first.verdict) !== word(second.verdict)) return `the corrected answer changed the verdict from ${JSON.stringify(first.verdict ?? null)} to ${JSON.stringify(second.verdict ?? null)}`;
  if (second.kind !== 'verdicts') return null;
  for (const verdict of records(second.verdicts)) {
    const before = records(first.verdicts).filter((v) => v.criterionId === verdict.criterionId).map((v) => word(v.verdict));
    const now = word(verdict.verdict);
    if (now === 'pass' && (before.length === 0 || before.some((v) => v !== 'pass'))) return `the corrected answer passes ${JSON.stringify(verdict.criterionId)}, which the first did not`;
    if (now !== 'fail' && before.includes('fail')) return `the corrected answer no longer fails ${JSON.stringify(verdict.criterionId)}`;
  }
  if (records(second.findings).length < records(first.findings).length) return 'the corrected answer dropped a finding';
  const old = (answer: Record<string, unknown>): unknown[] => records(answer.findings).filter((f) => f.before === true).map((f) => f.what);
  if (old(second).some((what) => !old(first).includes(what))) return 'the corrected answer calls a finding older than the work, which the first did not';
  return null;
}
