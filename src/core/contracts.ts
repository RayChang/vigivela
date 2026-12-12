// Public records exchanged with clients. Every top-level record carries
// schemaVersion 1; change these shapes additively or bump the version.
import type { OrderId, ProjectId } from './ids.ts';

export const SCHEMA_VERSION = 1;

export const ORDER_STATES = [
  'received',
  'draft',
  'waiting_for_person',
  'queued',
  'running',
  'review',
  'waiting_for_executor',
  'waiting_for_retry',
  'blocked',
  'closed',
] as const;

export type OrderState = (typeof ORDER_STATES)[number];

export type SourceOrigin = 'discovered' | 'added';

export interface ContextSource {
  kind: 'instructions' | 'knowledge';
  path: string;
  digest: string;
  origin: SourceOrigin;
}

export interface SkillSource {
  kind: 'skill';
  name: string;
  path: string;
  digest: string;
  origin: SourceOrigin;
}

export type ProjectSource = ContextSource | SkillSource;

export interface SkippedSource {
  path: string;
  reason: string;
}

export interface SourceSet {
  contextSources: ContextSource[];
  skills: SkillSource[];
}

export interface ProjectRecord extends SourceSet {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  root: string;
  executor: null;
  allowedCapabilities: string[];
  budget: null;
  createdAt: string;
  updatedAt: string;
}

export interface InitResult extends ProjectRecord {
  created: boolean;
}

export interface InitPreview {
  schemaVersion: typeof SCHEMA_VERSION;
  root: string;
  registered: boolean;
  projectId: ProjectId | null;
  discovered: SourceSet;
  skipped: SkippedSource[];
  saved: SourceSet | null;
  toSave: SourceSet;
}

export interface SubmissionResult {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  revision: number;
  stateVersion: number;
  state: OrderState;
}

export interface OrderSource {
  kind: 'direct';
  interface: 'cli';
  requester: string | null;
}

export interface WaitingReason {
  cause: string;
  detail: string;
}

export interface NextAction {
  actor: 'person' | 'service' | 'executor';
  description: string;
}

export interface PendingQuestion {
  questionId: string;
  text: string;
  expectedDecision: string;
}

// The result of a person's decision: the same shape as a submission.
export type DecisionResult = SubmissionResult;

export interface OrderView {
  orderId: OrderId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  source: OrderSource;
  originalRequest: string;
  waiting: WaitingReason | null;
  // The open question, if the pending decision is an answer.
  pendingQuestion: PendingQuestion | null;
  pendingDecision: PendingDecision | null;
  outcome: ClosureOutcome | null;
  nextAction: NextAction;
  createdAt: string;
  updatedAt: string;
}

export interface OrderStatus extends OrderView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  // The current revision's work order (draft or approved) with its grant.
  workOrder: WorkOrder | null;
  // The latest review of the current revision.
  latestReview: Review | null;
  // The draft of a proposed change while it waits for a decision, else null.
  proposedWorkOrder: WorkOrder | null;
}

// `vigivela report`: the closure report once closed; for open work, the
// current state and what remains before closure. Later observations are
// linked here; the report itself never changes.
export interface ReportView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  report: DeliveryReport | null;
  remaining: string[];
  nextAction: NextAction;
  observations: Observation[];
}

export interface OrderList {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orders: OrderView[];
}

export interface ErrorRecord {
  schemaVersion: typeof SCHEMA_VERSION;
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

// ---------------------------------------------------------------------------
// Phase 2: work orders, decisions, reviews, usage and closure reports.
// ---------------------------------------------------------------------------

// How a criterion is checked. Tool checks run in the service against the
// actual artifact bytes; executor text never satisfies them. Paths are
// project-relative and must stay inside the authorized workspace.
export type ToolCheck =
  | { kind: 'tool'; tool: 'file_exists'; path: string }
  | { kind: 'tool'; tool: 'sha256'; path: string; digest: string }
  | { kind: 'tool'; tool: 'text_contains'; path: string; text: string }
  | { kind: 'tool'; tool: 'text_absent'; path: string; text: string };

export interface HumanCheck {
  kind: 'human';
  instructions: string;
}

// A check that runs a command. The command never comes from an executor: a
// proposal can only name a check that the project owner registered in the
// project's checks file and accepted (`vigivela checks accept`). The service
// copies the accepted definition into the criterion, so the person approving
// the revision sees the command, and it is frozen with the revision.
export interface CommandCheck {
  kind: 'command';
  // The name of the registered check.
  name: string;
  // The argument vector. It runs without a shell, in the project root.
  run: string[];
  timeoutSeconds: number;
  // An unstable check runs twice at a review; when the two runs disagree the
  // criterion is unverified and goes to a person.
  unstable: boolean;
  // Project paths the check is about: a file, or a directory with everything
  // under it. A standing check is attached to every order that delivers there.
  appliesTo: string[];
  // Project paths the check reads to reach its verdict (tests, configuration).
  // An executor may write there only when the order lists the path as a deliverable.
  dependsOn: string[];
  // The digest of the accepted checks file the definition was copied from.
  registration: string;
  // True when the service attached the check because of the order's
  // deliverables; false when the proposal named it.
  standing: boolean;
}

export type CriterionCheck = ToolCheck | CommandCheck | HumanCheck;
export type CheckToolName = ToolCheck['tool'];

// One check as the project owner registered it.
export interface RegisteredCheck {
  name: string;
  // What must be observable when the check passes; the criterion's `expected`.
  expected: string;
  run: string[];
  timeoutSeconds: number;
  unstable: boolean;
  appliesTo: string[];
  dependsOn: string[];
}

// The registered checks in force: the content of the checks file as the owner
// accepted it. The service keeps its own copy, so a later change to the file
// has no effect until the owner accepts the new digest.
export interface CheckSet {
  path: string;
  digest: string;
  checks: RegisteredCheck[];
  acceptedBy: string;
  acceptedAt: string;
}

// The checks file as it is in the project now.
export type ChecksFile =
  | { status: 'missing' }
  | { status: 'invalid'; digest: string | null; reason: string }
  | { status: 'ok'; digest: string; checks: RegisteredCheck[] };

// `vigivela checks`: the accepted checks and the file in the project.
export interface ChecksView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  path: string;
  accepted: CheckSet | null;
  file: ChecksFile;
  // True when the file in the project is the accepted one, or when there is
  // neither a file nor an accepted set.
  upToDate: boolean;
}

export interface Criterion {
  id: string;
  expected: string;
  check: CriterionCheck;
}

export interface Deliverable {
  path: string;
  description: string;
}

// Limits approved for one revision. maxTokens null means no token budget.
export interface Budget {
  maxTokens: number | null;
  maxAttempts: number;
}

// Requested when the user asks about project impact. A null baseline is a
// known gap, shown as such, not a zero.
export interface ImpactStudy {
  metric: string;
  baseline: string | null;
  window: string;
}

export interface Question {
  questionId: string;
  text: string;
  evidence: string[];
  expectedDecision: string;
  askedAt: string;
  answer: string | null;
  answeredAt: string | null;
}

export interface ContextVersion {
  path: string;
  digest: string;
}

export interface Authorization {
  authorizationId: string;
  revision: number;
  actor: string;
  policy: 'explicit_approval';
  executor: string;
  grantedCapabilities: string[];
  limits: Budget;
  grantedAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

export interface WorkOrder {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  revision: number;
  source: OrderSource;
  originalRequest: string;
  goal: string | null;
  scope: string | null;
  constraints: string[];
  deliverables: Deliverable[];
  criteria: Criterion[];
  requiredCapabilities: string[];
  authorization: Authorization | null;
  budget: Budget | null;
  stopConditions: string[];
  openQuestions: Question[];
  impactStudy: ImpactStudy | null;
  // The project sources, and their digests, that intake used for this revision.
  contextVersions: ContextVersion[];
  // The tool criteria run on the project before any work under this revision.
  // Null on a revision stored before baselines existed.
  baseline: Baseline | null;
}

export type DecisionCommand = 'reply' | 'approve' | 'return' | 'cancel' | 'retry' | 'fail';

// The agreement fields a proposed change can alter.
export const WORK_ORDER_FIELDS = ['goal', 'scope', 'constraints', 'deliverables', 'criteria', 'requiredCapabilities', 'budget', 'stopConditions', 'impactStudy'] as const;
export type WorkOrderField = (typeof WORK_ORDER_FIELDS)[number];

// The one decision an order is waiting for, and the commands that answer it.
export type PendingDecision =
  | { kind: 'answer_question'; questionId: string; question: string; expectedDecision: string; commands: DecisionCommand[] }
  | { kind: 'approve_revision'; revision: number; commands: DecisionCommand[] }
  // The executor proposed a change to the agreement during a run. `revision` is
  // the proposed draft, `fromRevision` the agreement still in force.
  | { kind: 'approve_change'; revision: number; fromRevision: number; changed: WorkOrderField[]; reason: string; commands: DecisionCommand[] }
  | { kind: 'judge_criteria'; criteria: string[]; testedVersions: ArtifactRef[]; commands: DecisionCommand[] }
  | { kind: 'resolve_block'; reason: string; commands: DecisionCommand[] };

export interface ArtifactRef {
  path: string;
  digest: string;
  size: number;
}

// One run of a check command. The exit status is the result; the output is
// kept as its size, its digest and its last characters.
export interface CommandRun {
  runId: string;
  // Null when the process was ended by a signal.
  exitCode: number | null;
  signal: string | null;
  // The service stopped it at the check's time limit.
  timedOut: boolean;
  durationMs: number;
  // Standard output and standard error together, in the order they arrived.
  outputBytes: number;
  outputDigest: string;
  outputTail: string;
}

// What a tool check observed. `testedDigest` is the digest of the artifact
// bytes the check read, so the result is bound to that version. A command
// check (`tool` is "command") reads whatever its command reads, so it has no
// such digest: `runs` holds its runs, and the criterion's tested version lists
// the submitted artifact versions that were on disk around the runs.
export interface CheckEvidence {
  tool: CheckToolName | 'command';
  args: Record<string, string>;
  passed: boolean;
  observed: string;
  testedDigest: string | null;
  checkedAt: string;
  runs?: CommandRun[];
}

export type CriterionOutcome = 'pass' | 'fail' | 'pending' | 'unverified';

// What the tool criteria of a revision say about the project before any work
// under it. It is taken when the revision is proposed and again when it is
// approved; the approved one is kept. A criterion that already passes cannot
// show that the work was done, and a deliverable no tool check reads gets no
// machine evidence at review.
export interface Baseline {
  checkedAt: string;
  // One result per tool criterion that reads a file, in the order of the work
  // order. A check that runs a command is not run for the baseline. Human
  // criteria are not listed.
  criteria: CriterionReview[];
  // The tool criteria that pass on the project as it is.
  alreadyPassing: string[];
  // Deliverable paths that no tool criterion reads.
  uncheckedDeliverables: string[];
}

export interface CriterionReview {
  criterionId: string;
  result: CriterionOutcome;
  testedVersion: string | null;
  evidence: CheckEvidence | null;
  reviewer: string;
}

// Why a change an executor made in its work copy was not brought into the
// project. out_of_scope: no deliverable of the approved work order covers the
// path. protected: a check rests on the path, or a standing check applies
// there that the revision does not carry. not_regular: the entry is a link, a
// device, a socket, a pipe or a file with a second name (a hard link), whose
// content could come from outside the work copy. too_large: over the size
// limit of an import. conflict: the file in the project changed after the
// work copy was made, so the change was made against another version.
export type LeftOutReason = 'out_of_scope' | 'protected' | 'not_regular' | 'too_large' | 'conflict';

export interface LeftOutChange {
  path: string;
  change: 'write' | 'delete';
  reason: LeftOutReason;
  detail: string;
  // What the work copy held at that path, when it was a file that was read.
  digest: string | null;
  size: number | null;
}

export interface Review {
  reviewId: string;
  revision: number;
  // The number of this review within the revision, starting at one.
  attempt: number;
  // The number of the execution attempt whose candidate this review read. Two
  // reviews with the same number read one candidate: the second repeats the
  // first, it is not rework. Null in a report stored before reviews said so.
  candidate: number | null;
  artifacts: ArtifactRef[];
  criteria: CriterionReview[];
  passed: number;
  total: number;
  createdAt: string;
  // What the reviewed candidate changed in its work copy that was not brought
  // into the project. Empty for an executor whose writes the service mediates.
  // Absent in a report stored before work copies existed.
  leftOut?: LeftOutChange[];
  // The project paths the candidate removed. Absent like `leftOut`.
  removed?: string[];
}

export type UsagePhase = 'intake' | 'execution' | 'review' | 'retry';

// One model call. callId makes a repeated callback for the same call a no-op.
// Token fields are null when the executor did not report them.
export interface UsageEntry {
  callId: string;
  phase: UsagePhase;
  source: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
}

export interface UsageBreakdown {
  calls: number;
  measuredCalls: number;
  knownTokens: number;
}

// totalTokens is null as soon as one distinct call has no count; knownTokens
// and the per-phase breakdown keep what was measured.
export interface UsageSummary {
  totalTokens: number | null;
  knownTokens: number;
  calls: number;
  unmeasuredCalls: number;
  byPhase: Record<UsagePhase, UsageBreakdown>;
  sources: string[];
}

export type InterventionKind = 'clarification' | 'approval' | 'correction' | 'rework' | 'cancellation' | 'retry' | 'failure';

export interface Intervention {
  kind: InterventionKind;
  actor: string;
  stateVersion: number;
  reason: string | null;
  at: string;
}

export interface InterventionSummary {
  corrections: number;
  reworks: number;
  clarifications: number;
  approvals: number;
  events: Intervention[];
}

export interface Timing {
  createdAt: string;
  closedAt: string;
  queueMs: number;
  executionMs: number;
  hostWaitMs: number;
  humanWaitMs: number;
  retries: number;
}

export type ClosureOutcome = 'succeeded' | 'failed' | 'cancelled';

export interface DeliveryReport {
  schemaVersion: typeof SCHEMA_VERSION;
  orderId: OrderId;
  projectId: ProjectId;
  revision: number;
  outcome: ClosureOutcome;
  reason: string;
  executor: string | null;
  artifacts: ArtifactRef[];
  firstDelivery: Review | null;
  finalReview: Review | null;
  interventions: InterventionSummary;
  usage: UsageSummary;
  timing: Timing;
  unresolvedCriteria: string[];
  exceptions: string[];
  impactStudy: ImpactStudy | null;
  // Revisions the final one superseded, with their reviews. `firstDelivery`
  // and `finalReview` belong to the final revision.
  earlierRevisions: EarlierRevision[];
  // The baseline of the final revision; null on a report stored before
  // baselines existed.
  baseline: Baseline | null;
  closedAt: string;
}

export interface EarlierRevision {
  revision: number;
  status: 'approved' | 'superseded';
  approvedAt: string | null;
  reviews: Review[];
}

export type ObservationKind = 'missed_defect' | 'false_rejection' | 'impact_measurement';

// Evidence found after closure, linked to the original report.
export interface Observation {
  observationId: string;
  orderId: OrderId;
  kind: ObservationKind;
  reviewId: string | null;
  // The criterion whose judgment was wrong. Null on a missed defect means that
  // no criterion covered the defect; `reviewId` is then the final review.
  criterionId: string | null;
  value: string | null;
  note: string;
  actor: string;
  observedAt: string;
}
