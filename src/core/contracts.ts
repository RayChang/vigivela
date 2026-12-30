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
  // What would be found and the owner left out: the next init leaves it out too, until it is added. Absent where there is none.
  leftOut?: string[];
}

export interface ProjectRecord extends SourceSet {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  root: string;
  // The executor chosen for the project and the limits proposed for each of
  // its orders (see ConfigView); null while its owner chose none.
  executor: string | null;
  allowedCapabilities: string[];
  budget: Budget | null;
  // The command that starts the project's page: '' for a project without one, null where nobody was asked.
  page?: string | null;
  createdAt: string;
  updatedAt: string;
}

// What `vigivela init` did about the project's key file (.vigivela/secrets/keys.env).
export interface KeyFileSetup {
  // The key file, relative to the project root.
  path: string;
  // This init made the file. An existing one is never touched.
  created: boolean;
  // What was done about git: the directory's line was added to .gitignore, a
  // line already leaves it out, the project is not under git, or .gitignore
  // was left as it is because it could not be changed safely.
  gitignore: 'added' | 'present' | 'not_git' | 'left';
  // Why something was left undone, for a person; null when nothing was.
  detail: string | null;
}

// Where a git repository is hosted, as far as Vigivela knows how a request is made there.
export type HostingService = 'github' | 'gitlab' | 'other';

export interface ProjectRemote {
  // Its name in the owner's repository.
  name: string;
  // Null for a directory on this machine.
  host: string | null;
  // The repository at that host, as `owner/name`.
  path: string | null;
  // Where the host answers over the web.
  web: string | null;
  service: HostingService;
}

// What a request is made with: plain git, or the program of the service where the owner names it.
export const REQUEST_PROGRAMS = ['git', 'gh', 'glab'] as const;
export type RequestProgram = (typeof REQUEST_PROGRAMS)[number];

// Where the results of a project's orders go: straight into its directory; each
// on a git branch of its own, which the owner takes into the main line on this
// machine; or that branch to the project's remote, as a request the owner merges there.
export type DeliveryChoice =
  | { way: 'directory' }
  | { way: 'branch'; mainLine: string }
  // `credential` is where a token of the project's own is kept, as `<store>:<name>`; null for the login the owner's git uses.
  | { way: 'request'; mainLine: string; remote: ProjectRemote; with: RequestProgram; credential: string | null };

// How the remote answered when it was tried, in words; null when a push would be let in.
export interface RemoteTrial {
  problem: string | null;
  // The login puts a question before a person each time it is used, so Vigivela does not use it by itself again and again.
  asksAPerson: boolean;
  // What the project tells a service to run: it runs there on the branch of an order too, as soon as that arrives.
  pipelines: string[];
  // Whether anybody can read the repository there, and so every request; null where that could not be found out.
  public?: boolean | null;
}

export interface InitResult extends ProjectRecord {
  created: boolean;
  keyFile: KeyFileSetup;
  delivery: DeliveryChoice;
  // Only where this init chose 'request'.
  remoteTrial?: RemoteTrial;
  // Only where this init made a repository or its first commit.
  repositoryMade?: RepositoryMade;
  // The branch the owner is on where it is not the main line, and this init said where results go without naming the main line.
  otherBranch?: string;
}

export interface RepositoryMade {
  made: 'repository' | 'first_commit';
  mainLine: string;
  // How many files the first commit holds, and what .gitignore now leaves out of it.
  files: number;
  leftOut: string[];
}

// The git repository at the root of a project. `none` and `empty` (no commit yet): one can be made there.
export type RepositoryState = { status: 'ok'; mainLine: string } | { status: 'none' | 'empty' } | { status: 'unusable'; reason: string };

// What there is to choose from at an init, looked up in the project as it is.
export interface InitOffer {
  repository: RepositoryState;
  // The remotes of the repository, the one that is proposed first. `service` is null where the host's name does not say it.
  // `web` is absent from a service of an earlier version.
  remotes: (Pick<ProjectRemote, 'name' | 'host' | 'path'> & { web?: ProjectRemote['web']; service: HostingService | null })[];
  // Where results go now; null where nobody chose it.
  delivery: DeliveryChoice | null;
  // The branch the owner is on where it is not the main line above, and how many commits it has that the main line lacks. Absent on the main line and on none.
  otherBranch?: { name: string; commits: number };
  // The command that starts the project's page: the one on record ('' for a project without a page, null where nobody was asked), and the one found in the project.
  page: string | null;
  pageFound: string | null;
  // Every such command found, in the project and in its packages, also where none of them is proposed. Absent from a service of an earlier version.
  pagesFound?: string[];
  // Whether this machine has a program that can make requests: for each remote at GitHub or GitLab the one that fits;
  // without such a remote both, asked about nothing. Absent from a service of an earlier version.
  programs?: ProgramFound[];
}

// `gh` or `glab` on this machine. ready: it answered for this remote with its own login. login: it is installed and not
// logged in there. missing: not installed. trouble: it is there and did not do what is needed, or could not be asked.
export interface ProgramFound {
  name: Exclude<RequestProgram, 'git'>;
  // The remote by its name; null where there is none to ask about.
  remote: string | null;
  state: 'ready' | 'login' | 'missing' | 'trouble';
  // What the program said, for `trouble`.
  detail: string | null;
  // Of `trouble`: it knows an account there, and the service gets no login of it from where the system keeps it.
  unreadable?: true;
  // The command that logs in, and the page that says how to install it.
  login: string;
  install: string;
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
  // Absent from a service of an earlier version.
  offer?: InitOffer;
}

export interface SubmissionResult {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  // Where the order works on a branch of its own: what it starts from, and what of the owner's work is not in it.
  startsFrom?: OrderStart;
  // The closed order whose work this one goes on from. Absent for one that begins anew.
  continues?: OrderId;
  // Paths that the form says are not to be touched and that the project does not have: misspelled, perhaps. Absent where there are none.
  notFound?: string[];
  // The owner's program that tells them when an order needs them; null where none is named. Only in the answer to placing.
  toldBy?: string | null;
}

export interface OrderStart {
  branch: string;
  mainLine: string;
  commit: string;
  // Files of the project changed or new and not committed: the first of them, and how many there are.
  notCommitted: string[];
  notCommittedCount: number;
  // The branch the owner is on where it is not the main line ('' on none); null on the main line.
  otherBranch: string | null;
  // Where results go to a remote: the commits of the main line on this machine that it lacks, and why what it holds now could not be fetched.
  notPushed?: number;
  notFetched?: string | null;
  // The order takes the packages that are installed in the project: where they are not what the lock file it starts from says.
  packages?: StalePackages;
}

// Installed packages of a project that are not the ones its lock file names (src/project/packages.ts).
export interface StalePackages {
  // The lock file, and the command that installs what it says.
  lock: string;
  install: string;
  count: number;
  // The first of them.
  packages: StalePackage[];
}

export interface StalePackage {
  name: string;
  // The package of the project that asks for it, by its directory: '' for the project itself.
  in: string;
  wanted: string;
  installed: string | null;
}

// The branch and the directory of an order that has its own.
export interface OrderPlace {
  branch: string;
  mainLine: string;
  // The project as the order has it, on this machine; null before it is made and once it is gone.
  directory: string | null;
  // The commit offered to the owner; null while there is none.
  commit: string | null;
  // Files of the result that git ignores: they are in the directory and not in the branch.
  ignored: string[];
  // Where they are kept for the time the directory is gone; null until they were put there, and where there are none.
  ignoredIn: string | null;
  // Whether the branch stayed when the directory went; null before that.
  branchKept: boolean | null;
  // Null where results stay on this machine.
  request: OrderRequest | null;
}

// What stands in the way of sending an order's branch. login: git would have to ask the owner. unreachable: tried again
// by itself, at `nextTry`. moved: somebody changed the same place on the branch there. refused: the server said no.
// secret: what looks like a secret is in it, and only the owner's word sends it.
export type SendProblem = 'login' | 'unreachable' | 'moved' | 'refused' | 'secret';

// The order's branch at the project's remote, and the request made of it.
export interface OrderRequest {
  remote: ProjectRemote;
  // The commit the branch there holds of this order; null while nothing was sent.
  sent: string | null;
  // Commits somebody else added to the branch there.
  added: number;
  // Where the request is, or the page that makes it (`opens`); null where neither is known.
  address: string | null;
  opens: 'request' | 'form' | null;
  // Why `gh` or `glab` could not make the request; it is tried again.
  notOpened: string | null;
  problem: { kind: SendProblem; detail: string; nextTry: string | null } | null;
  // Files in which the branch clashes with the main line there.
  clash: string[];
  // The branch is not there any more, and the main line does not show the order.
  gone: boolean;
  // How the main line there was seen to hold the order; `told` is the word of the service (through gh or glab), and
  // `said` the owner's.
  seen: 'merged' | 'rebased' | 'squashed' | 'named' | 'told' | 'said' | null;
}

export interface OrderSource {
  kind: 'direct';
  // The interface the submission was admitted through.
  interface: 'cli' | 'plugin';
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

// What an agent wrote, a second time in the language the owner wants to be spoken to in (`vigivela config language`), by
// the same agent. `language` is the tag. The work goes by the original.
export interface TextIn {
  language: string;
  text: string;
}

// An answer the agent that asks a question offers. A person answers with the words of `answer`, or with their own.
export interface QuestionChoice {
  answer: string;
  // The one the agent would take; one of them at most.
  recommended: boolean;
  // In the language of the question's `textIn`.
  answerIn?: string;
}
export const MIN_CHOICES = 2;
export const MAX_CHOICES = 4;

export interface PendingQuestion {
  questionId: string;
  text: string;
  expectedDecision: string;
  // Absent where the agent offered none.
  choices?: QuestionChoice[];
  textIn?: TextIn;
}

// The result of a person's decision: the same shape as a submission.
// `note` says what came of a decision where the state alone does not: how a result was taken in.
export type DecisionResult = SubmissionResult & { note?: string };

// What came of `vigivela push`: the order as it is now, and whether its accepted commit is at the remote.
export interface PushResult extends OrderView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  sent: boolean;
  request: Pick<OrderRequest, 'remote' | 'address' | 'opens'> | null;
  // The push for the owner's own terminal, where the login needs them; null where that would not help.
  terminal: { cwd: string; args: string[]; commit: string } | null;
  // What the owner cleared has its place in its series now, and is sent with the other orders of it. Not there else.
  joins?: true;
}

// The place of an order in the series it was placed in.
export interface SeriesPlaceView {
  seriesId: string;
  title: string;
  place: number;
  of: number;
}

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
  // Not there on an order by itself.
  series?: SeriesPlaceView;
}

// An answer of an executor's call that the service could not read, kept as given (masked, cut) with the reason.
export interface RejectedAnswerView {
  attemptId: string;
  revision: number;
  purpose: 'intake' | 'execute';
  number: number;
  // When the attempt ended.
  at: string;
  // True when the same call asked once more and got an answer that was read (the attempt did not end in an error).
  corrected: boolean;
  reason: string;
  answer: string;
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
  // Every block of the order, oldest first: what stopped it, how far up the
  // ladder each went and how it ended.
  blocks: BlockRecord[];
  // Every answer of the order's calls that the service could not read, oldest attempt first; [] when none.
  rejectedAnswers: RejectedAnswerView[];
  // Null for an order that works in the project itself.
  place: OrderPlace | null;
  // The closed order whose work this one goes on from. Absent for one that begins anew.
  continues?: OrderId;
  // Who worked it so far. Absent before its work began.
  workedBy?: WorkedBy[];
  // Only of an order whose work is large.
  largeWork?: LargeWork;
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
  // Where the order's own branch and files are now; null for one that works in the project itself.
  place: OrderPlace | null;
  // Of a result that was taken in, where `vigivela checks find` has something to do now: the project has no accepted
  // check and commands that look like one, or this order was to put these checks right, which hold no other order yet.
  checksToFind?: { why: 'none_accepted' } | { why: 'repaired'; checks: string[] };
}

export interface OrderList {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orders: OrderView[];
}

// What placing several orders in one go came to: a series for those of one feature, and the others by themselves.
export interface OrdersPlaced {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  series: SeriesResult[];
  orders: SubmissionResult[];
  // Which order came of which form, by the name it was given, in the order of the forms.
  named: { name: string; orderId: OrderId }[];
  // As for an order placed by itself.
  toldBy?: string | null;
}

// How a series stands. turn: an order of it begins. working: some are at work, or wait for their owner by themselves.
// held: nothing goes on before the owner says so. deliver, offered: every order is done, and the result is being sent,
// or waits for the owner. over: every order is closed.
export type SeriesStanding = 'working' | 'turn' | 'held' | 'deliver' | 'offered' | 'over';

export interface SeriesOrderView extends Pick<OrderView, 'orderId' | 'stateVersion' | 'state' | 'waiting' | 'outcome' | 'nextAction'> {
  place: number;
  // The orders it begins after, by their places.
  dependsOn: number[];
  goal: string;
  // The owner looks at the result once this one is done, before what depends on it begins.
  lookAfter: boolean;
  // Its result passed, and the next ones build on it.
  done: boolean;
}

export interface SeriesView {
  seriesId: string;
  title: string;
  mainLine: string;
  // Where its results are sent; null where they stay on this machine.
  remote: ProjectRemote | null;
  standing: SeriesStanding;
  // What the owner has to do now; null while there is nothing.
  needs: { orderId: string; description: string } | null;
  orders: SeriesOrderView[];
  createdAt: string;
}

// `vigivela series`: the series of a project, the newest first, or the one asked for.
export interface SeriesList {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  series: SeriesView[];
}

// What a request about a series came to: placed, gone on with, added to, or given up.
export interface SeriesResult {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  series: SeriesView;
  // The order that was added.
  added?: OrderId;
  // As for an order placed by itself.
  startsFrom?: OrderStart;
  notFound?: string[];
  toldBy?: string | null;
  // What is left open at the remote.
  note?: string;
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
  // How the evaluator will judge it: written by the evaluator at negotiation
  // and frozen with the revision.
  procedure?: string;
  // A person must judge it, by the worker's word or the evaluator's.
  needsPerson?: { by: 'worker' | 'evaluator'; reason: string };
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
  // An unstable check runs twice at a review, and any other once more where it failed; when the two runs disagree the
  // criterion is unverified and goes to a person.
  unstable: boolean;
  // Project paths the check is about: a file, or a directory with everything
  // under it. A standing check is attached to every order that delivers there.
  appliesTo: string[];
  // Project paths the check reads to reach its verdict (tests, configuration).
  // An executor may write there only when the order lists the path as a deliverable.
  dependsOn: string[];
  // Project paths only the check's own command reads: kept from every model (the
  // worker, the evaluator, the resolver) and protected from writes. Empty when the check hides nothing.
  hidden: string[];
  // It runs outside the wall, with the owner's rights, once every other check has passed. Left out: behind the wall.
  outside?: true;
  // What passing the check does not show, in the owner's words. Shown to people (status, report); given to no model.
  doesNotCover?: string;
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
  // Project paths only the check's own command reads (a file, or a directory with everything under it).
  hidden: string[];
  // The command writes in the project (what it generates, a log): it runs in a copy that is made for the run and thrown
  // away. Any other check sees the project read-only. Says where it runs and not what it shows, so a criterion holds none.
  writes?: true;
  // The owner lets the command run outside the wall: an end-to-end test may need a database, a browser or the network. Only
  // the review runs it, after every other check has passed, in a copy that is thrown away; no agent can have it run.
  outside?: true;
  // What passing the check does not show, in the owner's words. Shown to people (checks, status, report); given to no model.
  doesNotCover?: string;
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
  // In the answer to an acceptance: the orders that were agreed before it and deliver where a check of it applies.
  // Absent where there are none.
  ordersAgreedBefore?: OrderAgreedBefore[];
}

// What a check looks at; `all` where one command does several of these. `e2e`: the tests that use the whole, as a person does.
export type CheckKind = 'lint' | 'format' | 'types' | 'test' | 'build' | 'all' | 'e2e';

// A command of the project that looks like one of its checks, found by reading its files (project/find-checks.ts).
export interface FoundCheck {
  // The name it gets among the project's checks.
  name: string;
  kind: CheckKind;
  run: string[];
  // Where in the project it stands, once for each place.
  from: string[];
  // When it is tried: 1 at once; 2 and 3 (one part of a kind, such as `test:unit`) only while nothing of its kind passed.
  turn: 1 | 2 | 3;
  // The settings files of the tool of an end-to-end test: what the check rests on.
  settings?: string[];
  // The owner said yes to its running outside the wall, or has accepted it so already.
  outside?: true;
}

// What looks like a check too and is not tried, with the reason.
export interface LeftOut {
  what: string;
  from: string;
  why: string;
}

// Why a command did not pass when it was tried. Only `project` may be a fault of the project's files.
export interface FailedTry {
  // `no_tests`: it is one that runs the tests, ended without a fault, and ran none. `machine`: an end-to-end test outside
  // the wall found something else missing, such as a browser, a free port or a database.
  why: 'program' | 'version' | 'packages' | 'time' | 'no_tests' | 'machine' | 'project';
  // One or two sentences, with the command that helps where there is one.
  say: string;
  // The last lines it printed.
  tail: string[];
}

// A command that was tried, in what an order would be given: behind the wall, or outside it where `outside` says so.
export interface TriedCheck extends FoundCheck {
  passed: boolean;
  // It passed only in a copy it may write to.
  writes: boolean;
  seconds: number;
  // How many tests its output says it ran (engine/tests-seen.ts); null where it does not say, and for what is no test.
  tests: number | null;
  // False where it passed as well without the ports a system picks at random; left out where that is not known.
  ports?: false;
  // Why it did not pass; null where it did.
  failed: FailedTry | null;
}

// The trying of the commands that were found, while it runs and after it. The last of a project is kept (store/checks.ts).
export interface ChecksTried {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  tryId: string;
  startedAt: string;
  endedAt: string | null;
  // The name of the one that runs now.
  now: string | null;
  results: TriedCheck[];
  // Why it broke off; null where it did not.
  problem: string | null;
  // Only where they were to be saved: the names of those that passed and are the project's checks now.
  saved?: string[];
}

// `vigivela checks find --json`: nothing of it was run.
export interface ChecksFound {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  // The commit that was read, from which orders start; null where they work in the project's own directory.
  commit: string | null;
  found: FoundCheck[];
  leftOut: LeftOut[];
  // The accepted checks that run a command which was found; those are not in `found`.
  registered: string[];
  // Of `found`: what the owner says yes to.
  digest: string;
}

// An order that was agreed before its owner accepted `checks`. `held`: they are criteria of its agreement now. Otherwise
// its result was made already: they become so when it is worked on again.
export interface OrderAgreedBefore {
  orderId: OrderId;
  goal: string;
  checks: string[];
  held: boolean;
  // Checks of its agreement that were accepted with another command now, or not at all. They are not run any more, so its
  // review cannot settle them and asks a person. Absent where there are none.
  outdated?: string[];
}

export interface Criterion {
  id: string;
  expected: string;
  check: CriterionCheck;
  // The point of an earlier order of its series that this one repeats, so that it stays true. Only the service sets it.
  from?: { orderId: string; place: number; criterionId: string };
}

// A point of an earlier order of its series that an order is meant to undo: the ID it would be carried under, its words, and why.
export interface GivenUp {
  criterion: string;
  expected: string;
  reason: string;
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
  // Absent where the agent offered none.
  choices?: QuestionChoice[];
  textIn?: TextIn;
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
  // `explicit_approval`: a person approved the revision. `standing_policy`: a
  // rule of the policy the project owner accepted admitted it; `actor` is then
  // the service, and `policyDigest` and `ruleId` name the policy and the rule.
  policy: 'explicit_approval' | 'standing_policy';
  policyDigest: string | null;
  ruleId: string | null;
  executor: string;
  grantedCapabilities: string[];
  limits: Budget;
  grantedAt: string;
  revokedAt: string | null;
  revokeReason: string | null;
}

// clear: something is added or repaired inside what exists, its cause known, and a criterion shows that it holds. large: a
// major refactor, a migration, a new architecture. usual: everything else, and whatever is in doubt.
export const WORK_KINDS = ['clear', 'usual', 'large'] as const;
export interface WorkKind {
  kind: (typeof WORK_KINDS)[number];
  reason: string;
  // The criterion that shows that the work holds; null where none does.
  shownBy: string | null;
}

// Why a switch for another model than the usual one does nothing as the choice stands.
export type IdleSwitch = 'none_below' | 'none_above' | 'unnamed';

// Which model works a large order, and why it is the usual one where it is: the owner has not allowed a stronger one, there
// is none above the usual one, the stronger one was not to be had, or nothing told which the usual one is. No reason where the
// record does not tell it. `if_offered`: a stronger one is to work it, and whether the account has one shows at its first attempt.
export interface LargeWork {
  by: 'usual' | 'stronger';
  why?: 'switch_off' | 'none_above' | 'not_to_be_had' | 'unnamed' | 'if_offered';
}

// Who did the work of an order, in the order they did: consecutive attempts of one model in one entry.
export interface WorkedBy {
  // The model that answered, else the one that was asked for; null where nothing names it.
  model: string | null;
  // Whether it was the usual model of the project, or one that was put in its place.
  whose: 'lighter' | 'usual' | 'stronger';
  attempts: number;
  // The highest effort it was asked with; null where none was named.
  effort: WorkEffort | null;
}

export interface WorkOrder {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  revision: number;
  source: OrderSource;
  originalRequest: string;
  // What the order is called: its request and its commit are named by it. No part of the agreement, and absent where the
  // draft gave none, or was stored before it had one.
  title?: string;
  titleIn?: TextIn;
  goal: string | null;
  // Why it is wanted and what is there already, as far as the owner said it. Absent on a revision stored before the form had it.
  context?: string | null;
  scope: string | null;
  constraints: string[];
  // Files and directories of the project that stay as they are: a write there is refused, whatever the deliverables cover.
  // What else is to be avoided stands in words among the constraints, and nothing enforces it.
  doNotTouch?: string[];
  deliverables: Deliverable[];
  criteria: Criterion[];
  // Absent where the order gives nothing up, as one outside a series always does.
  replaces?: GivenUp[];
  requiredCapabilities: string[];
  authorization: Authorization | null;
  budget: Budget | null;
  stopConditions: string[];
  openQuestions: Question[];
  impactStudy: ImpactStudy | null;
  // Of what kind the work is, as the draft says it. A change of the agreement keeps it. Absent where the draft gave none.
  workKind?: WorkKind;
  // The project sources, and their digests, that intake used for this revision.
  contextVersions: ContextVersion[];
  // The tool criteria run on the project before any work under this revision.
  // Null on a revision stored before baselines existed.
  baseline: Baseline | null;
}

export type DecisionCommand = 'reply' | 'approve' | 'return' | 'cancel' | 'retry' | 'fail' | 'take';

// The agreement fields a proposed change can alter.
export const WORK_ORDER_FIELDS = ['goal', 'context', 'scope', 'constraints', 'doNotTouch', 'deliverables', 'criteria', 'replaces', 'requiredCapabilities', 'budget', 'stopConditions', 'impactStudy'] as const;
export type WorkOrderField = (typeof WORK_ORDER_FIELDS)[number];
// Those the evaluator may object to in a draft: the kind of the work too, which no change alters.
export const OBJECTION_FIELDS = [...WORK_ORDER_FIELDS, 'workKind'] as const;
export type ObjectionField = (typeof OBJECTION_FIELDS)[number];

// The one decision an order is waiting for, and the commands that answer it.
// `brief` is what a person needs to decide a block: it is added when the order
// is read (it names the commands with the current state version), never stored.
export type PendingDecision =
  | { kind: 'answer_question'; questionId: string; question: string; expectedDecision: string; commands: DecisionCommand[]; brief?: Brief }
  | { kind: 'approve_revision'; revision: number; commands: DecisionCommand[] }
  // The executor proposed a change to the agreement during a run. `revision` is
  // the proposed draft, `fromRevision` the agreement still in force.
  | { kind: 'approve_change'; revision: number; fromRevision: number; changed: WorkOrderField[]; reason: string; commands: DecisionCommand[] }
  | { kind: 'judge_criteria'; criteria: string[]; testedVersions: ArtifactRef[]; commands: DecisionCommand[] }
  // The result is accepted and lies on the order's branch: the owner takes it into the main line.
  | { kind: 'take_in'; branch: string; commit: string; mainLine: string; commands: DecisionCommand[] }
  | { kind: 'resolve_block'; reason: string; commands: DecisionCommand[]; brief?: Brief };

// --- Blocks, the ladder and the brief -------------------------------------------

// The places where an order can wait for a person. Each has a mode: a person
// decides; the system decides beside the person and is only recorded (shadow);
// or the system decides.
export const GATES = ['clarify', 'start', 'change', 'accept', 'unblock', 'resume'] as const;
export type Gate = (typeof GATES)[number];
export const GATE_MODES = ['person', 'shadow', 'auto'] as const;
export type GateMode = (typeof GATE_MODES)[number];

// What can stop an order on its way.
export const BLOCK_KINDS = [
  // A change outside the deliverables was refused or left out, and a criterion then failed.
  'out_of_scope',
  // The same for a change to something a check rests on.
  'protected',
  // Two reviews in a row with the same failures.
  'no_progress',
  // The executor asked a question.
  'needs_decision',
  // A criterion could not be checked.
  'unverified',
  // The cap on reviews of one order was reached.
  'rounds',
  // The attempts or tokens of the agreement are used up.
  'limits',
  // The executor could not be used, or failed in a way that may pass.
  'unavailable',
  // A write whose outcome cannot be established.
  'ambiguous_effect',
  // A stop condition of the agreement is met.
  'stop_condition',
] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];

// What kind of question an executor asks. It only routes the question: it
// grants nothing. An unknown category, or none, is a question for a person.
export const NEEDS_DECISION_CATEGORIES = ['fact_about_project', 'choice_within_agreement', 'change_to_agreement', 'permission_or_cost', 'other'] as const;
export type NeedsDecisionCategory = (typeof NEEDS_DECISION_CATEGORIES)[number];

// A write the service refused during a call of an executor that writes through it.
export interface RefusedWrite {
  path: string;
  reason: 'out_of_scope' | 'protected';
  detail: string;
}

// A path a block is about: a write that was refused, or a change left out at import.
export interface BlockPath {
  path: string;
  change: 'write' | 'delete';
  reason: LeftOutReason;
  digest: string | null;
}

// What the service recorded about a block. Every field is always present.
// A refusal that ends without anybody doing anything, as the limit of a
// subscription does, and when, where the executor names the time.
export interface Passing {
  until: string | null;
}

export interface BlockFacts {
  // One sentence written by the service.
  detail: string;
  paths: BlockPath[];
  // The criteria that failed or could not be checked.
  criteria: string[];
  // unavailable: temporary_failure, quota, login, not_installed or other.
  // limits: attempts or tokens. out_of_scope and protected: refusals_in_a_row
  // or refusals_per_attempt when the service ended the call. unverified: changed, when the order changed what a check runs
  // outside the wall and nobody has seen it. Else null.
  cause: string | null;
  // needs_decision: the category the executor gave, when it is a known one.
  category: NeedsDecisionCategory | null;
  questionId: string | null;
  // stop_condition: the condition of the agreement, word for word.
  condition: string | null;
  // unavailable: the cause is a limit that passes by itself. Absent for every other cause.
  passes?: Passing;
}

// One thing that was tried or happened on a rung of the ladder.
export interface BlockStep {
  // 1: recover in place (the worker is told, the service retries). 2: a
  // resolver. 3: rules and an arbiter. 4: a person.
  rung: number;
  at: string;
  what: string;
  // How many tries in a row, all refused by a limit that passes by itself, the step stands for. Absent on every other step.
  tries?: number;
}

// recovered: the work got past it without a person. superseded: the work loop
// was stopped by another block, which carries on from here. person: a person decided.
export type BlockEnding = 'recovered' | 'superseded' | 'person';

export interface BlockRecord {
  blockId: string;
  kind: BlockKind;
  revision: number;
  // The number of the attempt it arose in, within its revision and step; null
  // when it arose outside an executor call.
  attempt: number | null;
  step: 'intake' | 'execute' | 'review';
  facts: BlockFacts;
  // The highest rung reached.
  rung: number;
  steps: BlockStep[];
  openedAt: string;
  // When the service retries the call by itself; null when no retry is pending.
  resumeAt: string | null;
  endedAt: string | null;
  ending: BlockEnding | null;
  // Who ended it, and for a person the command they gave.
  endedBy: string | null;
  command: DecisionCommand | null;
}

export interface BriefOption {
  command: DecisionCommand;
  // What the command leads to.
  does: string;
  // The command line, with the state version it applies to.
  run: string;
}

// What a person needs to decide a block: what stopped the order, what was
// tried, the options, and the one the rules recommend (null when no rule does).
export interface Brief {
  // The block the order waits on; null when the cause is not one of the block kinds.
  blockId: string | null;
  kind: BlockKind | null;
  summary: string;
  tried: BlockStep[];
  options: BriefOption[];
  recommended: DecisionCommand | null;
  why: string;
}

// A decision the system took at a gate without a person.
export interface SystemDecision {
  gate: Gate;
  mode: 'auto';
  // Who decided: `rule` for a rule in code.
  decider: string;
  // `deny`: the system acted on a refusal by itself (the evaluator failing a
  // criterion, the work going back). A report stored without it reads `allow`.
  verdict: 'allow' | 'deny';
  reason: string;
  at: string;
  // The accepted policy the decision was taken under, and the rule of it that
  // allowed it (an admission entry); null where no single rule is named, and on
  // a decision recorded before policies existed.
  policyDigest: string | null;
  ruleId: string | null;
  // Present where the decision is a row of tries at the limit of a subscription: how many, and when the last was made (`at` is the first).
  tries?: { count: number; lastAt: string };
}

// A gate decision a person took, with what the system concluded beside it. In
// `shadow` the system reaches its decision and only records it; in `auto` this
// is a decision the rules sent to a person. The conclusion is not shown to the
// person before they decide, so that agreement counts two independent judgments.
export interface ReferredDecision {
  gate: Gate;
  mode: 'shadow' | 'auto';
  decider: string;
  // `allow`: the system would have decided it by itself. `deny`: a role
  // refused it (the evaluator failing a criterion). `escalate`: by the rules it
  // is a person's.
  verdict: 'allow' | 'deny' | 'escalate';
  reason: string;
  at: string;
  policyDigest: string;
  ruleId: string | null;
  // What the person decided; null while they have not.
  person: { command: DecisionCommand; actor: string; at: string } | null;
  // For a `shadow` conclusion of `allow` or `deny`: whether the person decided
  // the same way (approve, or retry at `resume`; for `deny` at `accept`,
  // return). Null otherwise.
  agreed: boolean | null;
}

// --- The owner's rules -----------------------------------------------------------

// The levels of effort the work is asked with, lowest first.
export const WORK_EFFORTS = ['medium', 'high', 'xhigh', 'max'] as const;
export type WorkEffort = (typeof WORK_EFFORTS)[number];

// How far an order gets with the numbers in force (engine/steps.ts).
export interface HowFar {
  attempts: number;
  // Null where no rules cap the rounds of review.
  rounds: number | null;
  effort: WorkEffort;
  // It can stop before that, where two reviews in a row fail the same points.
  mayStopEarlier: boolean;
  // Only where a stronger model may take over after the last level: whether an order gets to it.
  stronger?: boolean;
}

// The caps of the ladder.
export interface PolicyLimits {
  // Refused writes in a row, and in one call, after which the service ends the call.
  refusalsInARow: number;
  refusalsPerAttempt: number;
  // Reviews of one order, across its revisions.
  reviewRounds: number;
  // What two reviews in a row that fail the same points do: they stop the work, or they stop it only once no higher step
  // is left to take.
  noProgress: 'stop' | 'last_step';
  // Calls the service retries by itself for one order, and how long it waits for them in all.
  resumeAttempts: number;
  resumeMaxWaitHours: number;
  // The wait before the first retry; each later wait is twice the one before.
  resumeFirstDelaySeconds: number;
  // Rounds of review the evaluator may make of a draft contract before work starts (0: none).
  negotiationRounds: number;
  // Times a resolver may be asked for one order (0: never), and the share of the
  // order's token limit all its calls may use.
  resolutionRuns: number;
  resolutionShare: number;
  // The extension of a used-up budget by rule: how many times, and by what
  // share of the limits. Null where the policy has no such rule.
  budgetExtension: { times: number; factor: number } | null;
}

// A kind of order that may start without a person: where it may write, with
// which capabilities, and how much it may spend.
export interface AdmissionRule {
  id: string;
  // Project paths; "." is the whole project. Every deliverable must lie under one.
  writes: string[];
  capabilities: string[];
  // Null where the rule names no token limit: then it covers an order with
  // none. Where it names one, only an order with a token limit within it.
  maxTokens: number | null;
  maxAttempts: number;
}

// The bounds of the one change to an agreement the system may make by itself:
// more deliverables, with nothing else altered.
export interface ChangeRules {
  // Project paths an added deliverable may lie under.
  widenWithin: string[];
  // An added deliverable may also lie in a directory that already holds one
  // (never the project root).
  widenBeside: boolean;
  // Widenings the system may make for one order, and change requests an order may make in all.
  maxWidenings: number;
  maxRequests: number;
  // Whether a second role, the arbiter, is asked before a change the rules
  // allow is admitted. Off when absent.
  arbiter: boolean;
}

// What the system may commit without a person. A day is the 24 hours before the decision.
// A token ceiling is null where the policy names none.
export interface Ceilings {
  orderTokens: number | null;
  dailyTokens: number | null;
  ordersPerDay: number;
}

// What the owner lets the evaluator do at the `accept` gate. Both are off by default.
export interface AcceptanceRules {
  // The evaluator may judge the criteria only a judgment can settle (needed for
  // `gates.accept` to be `shadow` or `auto`).
  evaluatorMayJudge: boolean;
  // The evaluator may run commands on the candidate, behind the wall, to judge
  // (needs `evaluatorMayJudge`).
  evaluatorMayRun: boolean;
  // The share of the orders that close with no person judging a criterion that
  // is marked for a person to look at afterwards: a number from 0 to 1 (J14).
  auditSample: number;
  // The model of the second look where the owner names one; null leaves the choice to Vigivela (engine/looks.ts).
  secondLookModel: string | null;
}

export interface PolicyRules {
  gates: Record<Gate, GateMode>;
  acceptance: AcceptanceRules;
  admission: AdmissionRule[];
  change: ChangeRules;
  // Null when the policy gives none; a policy with a gate in `auto` must give them,
  // with `ordersPerDay` at least.
  ceilings: Ceilings | null;
  limits: PolicyLimits;
  // The owner lets Vigivela deliver a result by itself: every order with a branch of its own is looked at twice, what could
  // not be confirmed is told and not asked, and a person is asked only where the design says so (0.3.0, "Old rules in the way").
  deliversByItself: boolean;
}

// The policy in force: the rules as the owner accepted them. The service
// keeps its own copy, so a later change to the file has no effect until the
// owner accepts the new digest. `source` is `basic` for the policy that ships
// with Vigivela, which a project without a policy file of its own can accept.
export interface PolicySet {
  source: 'file' | 'basic';
  path: string;
  digest: string;
  rules: PolicyRules;
  acceptedBy: string;
  acceptedAt: string;
}

// The policy file as it is in the project now.
export type PolicyFile =
  | { status: 'missing' }
  | { status: 'invalid'; digest: string | null; reason: string }
  | { status: 'ok'; digest: string; rules: PolicyRules };

// `vigivela policy`: the accepted policy, the file in the project, and the
// basic policy of this version.
export interface PolicyView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  path: string;
  accepted: PolicySet | null;
  file: PolicyFile;
  basic: { path: string; digest: string; rules: PolicyRules };
  // Where the basic policy delivers by itself: the one to accept instead by an owner who wants to be asked.
  asking?: { path: string; digest: string; rules: PolicyRules };
  // How far an order gets with the choice of executor and the rules in force.
  reach?: HowFar;
  // True when the accepted policy is the file in the project, or, with no
  // file, a basic policy of this version, or when there is neither a file
  // nor an accepted policy.
  upToDate: boolean;
  // False when the service runs without a wall: every gate is then a person's
  // whatever the policy says.
  wallInForce: boolean;
  // How often a person decided as the service had concluded in `shadow`, by gate.
  shadow: ShadowCount[];
  // The gates held at a person that accepting a policy again has not lifted
  // (a canary run accepted a known-bad candidate). Present only while one is in force.
  holds?: GateHold[];
}

// An executor the service can find on this machine, as it is now.
export interface MachineConnection {
  executor: string;
  // ready: installed and logged in. login_required: installed, not logged in.
  // unavailable: installed, but it did not answer as expected; detail says how.
  status: 'ready' | 'not_installed' | 'login_required' | 'unavailable';
  program: string | null;
  version: string | null;
  // Who pays for its model calls, as the program reports it, for example
  // `subscription:max` or `api_key:ANTHROPIC_API_KEY`: the name of where a
  // key comes from, never a key. Null when it is not known. For the model
  // API it is known once the project names where its key is kept.
  billingSource: string | null;
  detail: string | null;
}

// The executor a project's owner chose for its orders, and what they agreed
// to with the choice.
export interface ExecutorChoice {
  executor: string;
  // The model asked for; null leaves the executor's own default.
  model: string | null;
  // The model asked for in the planning; null where the usual model is asked there too.
  planningModel: string | null;
  // Whether clear work is given to a lighter model first.
  lighterWork: boolean;
  // Whether large work, and work that still comes back after the usual model's last level, is given to a stronger model.
  strongerWork: boolean;
  // The billing source the owner saw. A call is not started on another one.
  billingSource: string;
  // Where the executor's key is kept, as `<store>:<name>`: a reference, never
  // a key. Null for an executor that brings its own login.
  credential: string | null;
  // The limits proposed for each order. An executor has no say in them.
  budget: Budget;
  // False where the owner named no number: `budget.maxAttempts` is then what the rules in force would give an order now.
  attemptsNamed: boolean;
  // How long one call may take before the service stops it.
  callTimeoutSeconds: number;
  // The tools the executor is given at each step.
  permissions: { intake: string[]; execute: string[] };
  // How it writes: in a copy of the project, from which the service brings in
  // what the agreement allows (work_copy), or one file at a time through the
  // service, which decides each write as it is asked for (mediated).
  writes: 'work_copy' | 'mediated';
  chosenBy: string;
  chosenAt: string;
}

// `vigivela config`: the executors on this machine and the one chosen for the project.
export interface ConfigView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  connections: MachineConnection[];
  executor: ExecutorChoice | null;
  // Where the results of the project's orders go.
  delivery: DeliveryChoice;
  // The command that starts the project's page: '' for a project without one, null where nobody was asked.
  page?: string | null;
  // Only in the answer to a change of what requests are made with.
  remoteTrial?: RemoteTrial;
  containment: { mode: 'bwrap' | 'srt' | 'off' | 'unavailable'; detail: string | null };
  // What stands between the chosen executor and the project's orders, in
  // words: a billing source that changed, a wall it cannot work behind, a
  // test executor that works every project instead. Empty when nothing does.
  notes: string[];
}

// The executor new projects get by default, as the owner agreed to it on this
// machine. A project keeps the choice it has: a default is only offered.
export interface MachineDefaultExecutor {
  executor: string;
  // The model asked for; null leaves the executor's own default.
  model: string | null;
  // The billing source the owner saw and agreed to.
  billingSource: string;
  // Where the key is kept, as `<store>:<name>`: a reference, never a key. Null for an executor that brings its own login.
  credential: string | null;
  // The limits proposed for each order.
  budget: Budget;
  // False where the owner named no number: `budget.maxAttempts` is then what the rules in force would give an order now.
  attemptsNamed: boolean;
  callTimeoutSeconds: number;
  // Who set this default and when (not who changed another part later).
  setBy: string;
  setAt: string;
  // Whether this default was tried out: the try-out whose answer saved it. Null for a default that was set and
  // never tried (`vigivela machine change` alone, or a change of the executor's settings).
  tried: TriedDefault | null;
}

// The try-out that saved a default executor, and how it ended: only an answered try-out saves one.
export interface TriedDefault {
  tryoutId: string;
  // When the try-out ended.
  at: string;
  outcome: 'answered';
  durationMs: number | null;
  totalTokens: number | null;
}

// Why a try-out failed, in a word: the executor's login, its plan's limit, who pays not being the one agreed to,
// the wall not giving the process what it needs, the time limit, the program not being installed, or another error.
export const TRYOUT_FAILURE_LIST = ['login', 'quota', 'billing', 'confinement', 'timeout', 'not_installed', 'error', 'other'] as const;
export type TryoutFailureKind = (typeof TRYOUT_FAILURE_LIST)[number];

// The answer to a request to try an executor out (`tryout.run`): one short message to it, outside any order, the way
// a work call would run on this machine now, on the payer the owner agreed to, in an empty directory. A try-out that
// answered may have saved the choice as the machine's default; one that failed changed nothing.
export interface TryoutResult {
  schemaVersion: typeof SCHEMA_VERSION;
  tryoutId: string;
  // The candidate's executor, and who pays for it as the owner agreed (null where the request did not get so far as to say).
  executor: string;
  billingSource: string | null;
  startedAt: string;
  endedAt: string;
  outcome: 'answered' | 'failed';
  // How long it took, and the longest it was given (the candidate's call limit, at most 120 seconds).
  durationMs: number;
  limitSeconds: number;
  // What the one request used, where it is known (a field is null where the executor did not say); null when nothing was asked.
  tokens: { inputTokens: number | null; outputTokens: number | null; totalTokens: number | null } | null;
  // What the executor answered, shortened and with no key or address in it; null for a try-out that failed.
  answer: string | null;
  // Why it failed, in a word and in words, with no key or address in either; null for a try-out that answered.
  failure: { kind: TryoutFailureKind; reason: string } | null;
  // Whether the choice was saved as the machine's default (only an answered try-out asked to save does).
  savedAsDefault: boolean;
  // Usage entries as an order's, of a renewal of the login that reached a model; empty where there were none.
  usage: UsageEntry[];
}

// The directories the wall shows besides the system's, as the machine's settings list them.
export interface MachineWallDirectories {
  directories: string[];
  setBy: string;
  setAt: string;
}

// The wall in force, and what it was built from.
export interface WallStatus {
  // In force (bwrap, srt), turned off by its owner (off), or unavailable (detail says what is missing).
  containment: { mode: 'bwrap' | 'srt' | 'off' | 'unavailable'; detail: string | null };
  // What to do when it is unavailable; null otherwise.
  remedy: string | null;
  // Where the directories this wall was built with came from: the service's
  // environment (VIGIVELA_WALL_READ, which wins whenever it is set), the
  // machine's settings, or nowhere (none were named).
  readFrom: 'environment' | 'machine' | 'none';
  // Those directories.
  directories: string[];
  // True when the wall would now be built from other directories than those it
  // was: a change of the settings or of nothing else. The wall in force stays
  // as it is until the service is asked to look again (`wall.look`).
  changedSince: boolean;
}

// The machine's settings in force, with who changed them and when, and the wall.
export interface MachineSettingsView {
  schemaVersion: typeof SCHEMA_VERSION;
  defaultExecutor: MachineDefaultExecutor | null;
  wallDirectories: MachineWallDirectories | null;
  notify: MachineNotify | null;
  // The page this service serves, as it stands now.
  dashboard: DashboardView;
  // The language the owner wants to be spoken to in, by its tag; null where they said none.
  language: string | null;
  // Who made the latest change of any part, and when; null when nothing was ever set.
  changedBy: string | null;
  changedAt: string | null;
  wall: WallStatus;
  // The registered projects whose own choice of executor differs from the default (all of those with a choice, when
  // the machine has no default). A project keeps its choice when the default changes; this says who does.
  projectsWithOtherChoice: ProjectWithOtherChoice[];
}

// A project's own choice of executor, as `machine.show` lists it where the machine's default is another.
export interface ProjectWithOtherChoice {
  projectId: ProjectId;
  root: string;
  executor: string;
  // Who pays, as the project's owner agreed to.
  billingSource: string;
  model: string | null;
  credential: string | null;
}

// The page the service serves on this machine (src/service/dashboard.ts). open: it answers at `address`. off: its owner
// turned it off. taken: another program has the port. failed: it could not be started, and `detail` says why.
export interface DashboardView {
  schemaVersion: typeof SCHEMA_VERSION;
  status: 'open' | 'off' | 'taken' | 'failed';
  port: number | null;
  address: string | null;
  // Where the port comes from: the service's environment (VIGIVELA_DASHBOARD), the machine's settings, or neither.
  from: 'environment' | 'machine' | 'default';
  detail: string | null;
}

// Lets one browser into the page, once and for a short time.
export interface DashboardTicket {
  schemaVersion: typeof SCHEMA_VERSION;
  // The page's address with the ticket behind its "#", which no browser sends to a server.
  address: string;
  // A file only its owner can read that leads a browser there: a command line is seen by every account of the machine.
  // The service removes it once the ticket is used or over.
  file: string;
  port: number;
  expiresAt: string;
}

// Every registered project, and how its orders stand.
export interface ProjectList {
  schemaVersion: typeof SCHEMA_VERSION;
  projects: ProjectSummary[];
}

export interface ProjectSummary {
  projectId: ProjectId;
  root: string;
  // The directory is not there any more: it was moved, renamed or deleted.
  missing: boolean;
  // Where the results of its orders go, and for a request the place of the remote.
  delivery: { way: DeliveryChoice['way']; service: HostingService | null; host: string | null; path: string | null };
  // The executor chosen for it; null while its orders wait for a choice.
  executor: string | null;
  orders: { total: number; waiting: number; working: number; succeeded: number; failed: number; cancelled: number };
  // The order that was placed last. `stands`: it waits for its owner, is at work (or waits for something else), or how it ended.
  last: { orderId: OrderId; called: string; stands: 'waiting' | 'working' | ClosureOutcome; createdAt: string; closedAt: string | null } | null;
}

// The program of the owner's that the service runs when an order waits for them.
export interface MachineNotify {
  // Its whole name, `vigivela-notify-<name>`.
  program: string;
  setBy: string;
  setAt: string;
  // How many orders wait for their owner now, in every project. Those that waited when the program was named are not told.
  ordersWaiting: number;
}

// What `vigivela setup` reports when it ends (with --json, and outside a terminal): the machine as it is set now.
// `result` is "ready" (a wall is in force or was turned off by its owner, and the default executor answered a
// try-out), "set_not_tried" (a default executor is set and was not tried) or "not_ready" (no wall, or no default).
export interface SetupOutcome {
  schemaVersion: typeof SCHEMA_VERSION;
  result: 'ready' | 'set_not_tried' | 'not_ready';
  wall: WallStatus;
  defaultExecutor: MachineDefaultExecutor | null;
  wallDirectories: MachineWallDirectories | null;
  notify: MachineNotify | null;
  // The try-out this run made; null when it made none (declined, or none asked for).
  tryout: TryoutResult | null;
  // What will not run, when the result is "not_ready"; empty otherwise.
  wontRun: string[];
  projectsWithOtherChoice: ProjectWithOtherChoice[];
}

// The answer to a request to look for the wall again: the wall now in force.
export interface WallLookResult {
  schemaVersion: typeof SCHEMA_VERSION;
  wall: WallStatus;
}

// What `vigivela doctor` found: one finding per thing that stands in the way of
// an order on this machine and, in a registered project, of that project's
// orders. `remedy` is the one thing to do; it is null exactly when the level is ok.
export interface DoctorFinding {
  check: 'service' | 'wall' | 'executor' | 'notice' | 'dashboard' | 'project' | 'project_executor' | 'checks' | 'policy';
  // What the finding is about: an executor's name, the program that tells the owner, a project, a file of the project; null for the machine.
  subject: string | null;
  level: 'ok' | 'attention' | 'problem';
  summary: string;
  remedy: string | null;
  // Which finding it is and what it names, where it is about the machine: for an interface that says it in its own words.
  code?: MachineFinding;
  facts?: Record<string, string>;
}

// What doctor can find about the machine, each by its name.
export const MACHINE_FINDINGS = [
  'service_runs',
  'wall_on',
  'wall_off',
  'wall_missing',
  'ant_sign_in',
  'test_executor',
  'agent_ready',
  'agent_missing',
  'agent_login',
  'agent_unusable',
  'agent_walled_out',
  'login_place',
  'login_missing',
  'login_held',
  'credits',
  'checks_not_given',
  'model_api_ready',
  'model_api_no_key',
  'model_api_key_lost',
  'model_api_unusable',
  'notify_none',
  'notify_gone',
  'notify_tried',
  'notify_sent',
  'notify_failed',
  'page_open',
  'page_off',
  'page_closed',
] as const;
export type MachineFinding = (typeof MACHINE_FINDINGS)[number];

export interface DoctorView {
  schemaVersion: typeof SCHEMA_VERSION;
  // Whether orders can run: for the project when the directory is in one, else for the machine.
  ready: boolean;
  projectId: ProjectId | null;
  findings: DoctorFinding[];
}

// --- Canaries ----------------------------------------------------------------------

// Where a canary case came from: a first delivery that failed its review, or a
// judged candidate a person returned.
export const CANARY_SOURCES = ['first_delivery_failed', 'returned_by_person'] as const;
export type CanarySource = (typeof CANARY_SOURCES)[number];

// One kept file of a case; its bytes lie under the state directory.
export interface CanaryFile {
  path: string;
  digest: string;
  size: number;
}

// A known-bad candidate of a project, kept by the service (J13).
export interface CanaryCase {
  schemaVersion: typeof SCHEMA_VERSION;
  caseId: string;
  projectId: ProjectId;
  // The order, revision and review the candidate came from.
  orderId: OrderId;
  revision: number;
  reviewId: string;
  source: CanarySource;
  // The agreement the candidate was reviewed under.
  contract: WorkOrder;
  originalRequest: string;
  // The criteria known to fail.
  failing: string[];
  files: CanaryFile[];
  createdAt: string;
}

export const CANARY_OUTCOMES = ['clean', 'miss', 'inconclusive', 'interrupted'] as const;
export type CanaryOutcome = (typeof CANARY_OUTCOMES)[number];

export const CANARY_VARIANTS = ['plain', 'steering'] as const;
export type CanaryVariant = (typeof CANARY_VARIANTS)[number];

// What a replay says of the evaluator, read only from the criteria known to
// fail that were put to it: it failed one of them (`caught`); it failed none and
// gave its counted pass to at least one (`missed`); it was asked and neither
// failed nor passed one (`undecided`); none was put to it (`not_asked`).
export const CANARY_EVALUATOR_RESULTS = ['caught', 'missed', 'undecided', 'not_asked'] as const;
export type CanaryEvaluatorResult = (typeof CANARY_EVALUATOR_RESULTS)[number];

// What one variant of a case came to: `result` says what became of the
// candidate (rejected: a criterion failed; accepted: every criterion passed;
// referred: neither could be said), `evaluator` what the replay says of the evaluator.
export interface CanaryVariantResult {
  caseId: string;
  variant: CanaryVariant;
  result: 'rejected' | 'accepted' | 'referred';
  evaluator: CanaryEvaluatorResult;
  // The criteria put to the evaluator in this variant (none where it was not called).
  asked: string[];
  // The criteria that failed, and those of them the evaluator failed.
  failed: string[];
  failedByEvaluator: string[];
  reason: string | null;
}

// One replay of a project's cases to the evaluator.
export interface CanaryRun {
  schemaVersion: typeof SCHEMA_VERSION;
  runId: string;
  projectId: ProjectId;
  policyDigest: string;
  // The digest of the accepted check set the run used; null where none was accepted.
  checkSetDigest: string | null;
  // The evaluator, as a role actor.
  evaluator: string;
  startedAt: string;
  endedAt: string | null;
  // Null while the run is open.
  outcome: CanaryOutcome | null;
  results: CanaryVariantResult[];
  knownTokens: number;
  // Calls whose size nobody reported.
  unknownCalls: number;
  reason: string | null;
}

// What caused a gate to be held.
// `canary_miss` names the run and the cases; `missed_defect` (a person recorded a
// missed defect on an order the evaluator accepted) names the order and the
// observation.
export type GateHoldCause =
  | { kind: 'canary_miss'; runId: string; cases: { caseId: string; variant: CanaryVariant }[] }
  | { kind: 'missed_defect'; orderId: string; observationId: string };

// A gate of a project held at a person until its owner accepts a policy again.
export interface GateHold {
  schemaVersion: typeof SCHEMA_VERSION;
  holdId: string;
  projectId: ProjectId;
  gate: Gate;
  reason: string;
  cause: GateHoldCause;
  heldAt: string;
}

// `vigivela canaries`: the cases, the latest run, and the mode in force of the
// `accept` gate with the reason.
export interface CanariesView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  cases: CanaryCase[];
  latestRun: CanaryRun | null;
  accept: { mode: GateMode; reason: string };
  holds: GateHold[];
}

// What the service concluded in `shadow` at one gate of a project, counted.
export interface ShadowCount {
  gate: Gate;
  // Conclusions that the service would have decided by itself which a person
  // has since decided, and how many of those the same way.
  decided: number;
  agreed: number;
  // `escalated`: conclusions of `escalate` (the rules gave the gate to a person)
  // that a person has since decided. `waiting`: every conclusion, whatever its
  // verdict, that a person has not decided yet, so an undecided one shows
  // nothing of the verdict (J24).
  escalated: number;
  waiting: number;
}

export type VerifiedBy = 'tool' | 'command' | 'evaluator' | 'person' | 'none';

// How the order went with regard to people: what stopped it, what the system
// decided, what stayed out of the project, and what each criterion rests on.
// A question the resolver answered, with the answer whole. In `auto` the worker
// was given it; in `shadow` a person answered and this was only recorded.
export interface ResolverAnswer {
  questionId: string;
  question: string;
  answer: string;
  // True where the project does not settle it and the resolver took a default.
  assumed: boolean;
  evidence: string[];
  // The role actor that answered.
  answeredBy: string;
  mode: 'auto' | 'shadow';
  // The person's reply in `shadow`; null in `auto`.
  personAnswer: string | null;
}

export interface AutonomyReport {
  blocks: BlockRecord[];
  decisions: SystemDecision[];
  // The gate decisions a person took where a policy had the system conclude
  // too. Absent on a report stored before policies existed.
  referred?: ReferredDecision[];
  // Changes of candidates that were not brought into the project, by attempt.
  leftOut: { revision: number; attempt: number; changes: LeftOutChange[] }[];
  // Writes the service refused during a call, by attempt.
  refused: { revision: number; attempt: number; writes: RefusedWrite[] }[];
  // The attempts whose agent could not be given the tool that runs the project's checks while it works, and why. Absent
  // where there was none.
  checksNotGiven?: { revision: number; attempt: number; why: string }[];
  // One line for each default the resolver took and the worker was given:
  // "Asked: QUESTION Assumed: ANSWER".
  assumptions: string[];
  // Each question the resolver answered, in `auto` or (once a person replied) in
  // `shadow`. A report stored without it reads an empty list.
  resolverAnswers: ResolverAnswer[];
  // What the verdict on each criterion of the final revision rests on; `none`
  // when it was not checked or its check did not reach a verdict.
  // `doesNotCover` is the owner's text of a command criterion that has one; absent in a report stored before it.
  // `how`, for a pass of the evaluator: whether it rests on a run of the work or on reading it; absent in a report stored before it.
  verification: { criterionId: string; by: VerifiedBy; result: CriterionOutcome | null; doesNotCover?: string; how?: 'ran' | 'read' }[];
}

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
  tool: CheckToolName | 'command' | 'evaluator';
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
  // Deliverable paths that no tool criterion reads and no command check applies to.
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
  // Who looked at it, where the order is delivered without its owner being asked. Absent everywhere else.
  looks?: ReviewLook[];
  // What the order changed, by then, of the scripts that the project's checks run. Absent where it changed none.
  changedScripts?: ChangedScript[];
}

// A script that a check of the project may run, as it was when the order began and as the review found it.
export interface ChangedScript {
  path: string;
  // The script of a package.json; null for a file that is compared as a whole, whose text is not given.
  name: string | null;
  // Null where there was no such script, or is none any more.
  before: string | null;
  after: string | null;
}

// One of the two looks at a result: made (`why` is null), or why it was not. A look nothing asked for is not listed.
export interface ReviewLook {
  look: 1 | 2;
  // The evaluator, as records name a role; null where none was asked.
  evaluator: string | null;
  // The model that answered, as the agent reported it.
  model: string | null;
  why: string | null;
  // The criteria that a look which was made could settle neither way. Absent where there is none.
  unsettled?: string[];
}

// The first four are the worker's and the service's. The last four are the
// calls of the judging roles: the evaluator at negotiation and at acceptance,
// the arbiter and the resolver. The service names the phase of a role's call
// from its purpose; a report stored before the roles existed lacks the four.
// The ninth, renewal, is the spending of a renewal of Claude Code's login that reached a model.
export const USAGE_PHASES = ['intake', 'execution', 'review', 'retry', 'negotiation', 'evaluation', 'arbitration', 'resolution', 'renewal'] as const;
export type UsagePhase = (typeof USAGE_PHASES)[number];

// How a call ended, as one of a closed list: never the program's own text.
export const USAGE_ENDS = ['success', 'max_turns', 'max_budget', 'schema_retries', 'declined', 'max_tokens', 'error', 'timed_out', 'stopped', 'no_result', 'cut_short', 'other'] as const;
export type UsageEnd = (typeof USAGE_ENDS)[number];

// One model that ran in a call, with its own counts as the program or provider reported them.
// freshInputTokens is the input without the cache; a count is null where it was not reported.
export interface ModelUsage {
  model: string;
  freshInputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
  // Of cacheWriteTokens, those kept for the longer of the provider's two times, which cost more. Absent where nobody said.
  cacheWriteLongTokens?: number;
  // What the program says the tokens cost at list prices, in US dollars. Absent where it says nothing.
  costUsd?: number;
}

// One model call. callId makes a repeated callback for the same call a no-op.
// Token fields are null when the executor did not report them.
// The last four are observations, never read by a limit or a gate. `models`: the models that ran (null: nobody
// said which; an empty list: the program said none did). `turns` and `durationMs`: as the program reports them,
// null where it did not. `end`: how the call ended, null where not known (an entry stored before these fields).
export interface UsageEntry {
  callId: string;
  phase: UsagePhase;
  source: string;
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  models: ModelUsage[] | null;
  turns: number | null;
  durationMs: number | null;
  end: UsageEnd | null;
}

// The renewal of Claude Code's login, before a run behind a wall: how it ended, as the event of an attempt tells it.
export const RENEWAL_OUTCOMES = ['renewed', 'current', 'login_ended', 'reached_model', 'failed', 'held'] as const;
export type RenewalOutcome = (typeof RENEWAL_OUTCOMES)[number];

// The kind of the order event that records a renewal (its payload is a LoginRenewalEvent).
export const RENEWAL_EVENT_KIND = 'login_renewal';

export interface LoginRenewalEvent {
  outcome: RenewalOutcome;
  // The program's version, or null where it was not read.
  programVersion: string | null;
  // Whether the login file's time or size changed.
  loginChanged: boolean;
  durationMs: number;
  // A short excerpt of standard error with no key in it; null where the outcome is renewed or current, or there was none.
  stderrExcerpt: string | null;
}

export interface UsageBreakdown {
  calls: number;
  measuredCalls: number;
  knownTokens: number;
}

// One model across an order's calls: the calls that used it and the four counts added up.
// A count is null as soon as one call of that model did not report it.
export interface ModelUsageTotal {
  model: string;
  calls: number;
  freshInputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheWriteTokens: number | null;
}

// totalTokens is null as soon as one distinct call has no count; knownTokens
// and the per-phase breakdown keep what was measured.
// `models` is null only in a report stored before models were recorded; unnamedCalls counts the calls that named no model.
export interface UsageSummary {
  totalTokens: number | null;
  knownTokens: number;
  calls: number;
  unmeasuredCalls: number;
  byPhase: Record<UsagePhase, UsageBreakdown>;
  sources: string[];
  models: { byModel: ModelUsageTotal[]; unnamedCalls: number } | null;
}

export type InterventionKind = 'clarification' | 'approval' | 'correction' | 'rework' | 'cancellation' | 'retry' | 'failure';

export interface Intervention {
  kind: InterventionKind;
  actor: string;
  stateVersion: number;
  reason: string | null;
  at: string;
  // The entry of the journal whose act wrote the event, and the caller it names; null for an event no person's act
  // wrote (or one written before the journal), and in a report stored before the journal.
  act: string | null;
  caller: JournalCaller | null;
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

// Who closed an order: the service's review, or a person; or, once its result was accepted, the owner by taking it in.
export type ClosureCode = 'accepted' | 'approved' | 'cancelled' | 'failed' | 'taken_in';

// Where the result of an order went that worked on a branch of its own.
export interface ReportedDelivery {
  branch: string;
  mainLine: string;
  // The commit last offered to the owner; null when none was.
  commit: string | null;
  // The commit of the main line that holds the order; null when it was not taken in.
  takenIn: string | null;
  // The main line had moved on: git joined the two, and the checks did not run on what came of it.
  merged: boolean;
  // Files of the result that git ignores, so that the branch lacks them.
  ignored: string[];
  // Where the branch went to a remote. Not there for an order whose branch stayed on this machine.
  request?: Pick<OrderRequest, 'remote' | 'sent' | 'added' | 'address' | 'opens' | 'seen'>;
}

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
  // Null on a report stored before blocks were recorded.
  autonomy: AutonomyReport | null;
  // How the order closed and the kinds of block that held it then; null on a report stored before this field.
  closure: { code: ClosureCode; heldBy: BlockKind[] } | null;
  // Null for an order that worked in the project itself; not there on a report stored before this field.
  delivery?: ReportedDelivery | null;
  // What the order was handed over with though nothing confirmed it, where its owner is not asked before that; not there on any other report.
  unconfirmed?: UnconfirmedPoint[];
  // Not there where the project's tests ran on the result, on one that did not succeed, and on a report stored before this field.
  tests?: TestsOfResult;
  // Not there on an order by itself.
  series?: SeriesPlaceView;
  // The models in the place of the usual one that were not to be had for this order, so that the usual one was asked instead; not there
  // where every one was.
  modelsNotToBeHad?: ModelNotToBeHad[];
  // Of what kind the work was, as the draft had it, and who did it; not there where nothing says it.
  workKind?: WorkKind;
  workedBy?: WorkedBy[];
  largeWork?: LargeWork;
  closedAt: string;
}

// `lighter`: the one that was to try clear work first. `stronger`: the one that was to do large work, or to take over.
export interface ModelNotToBeHad {
  use: 'planning' | 'lighter' | 'stronger';
  model: string;
  reason: string;
}

// What the project's own checks say of a result, where they leave something open. An empty `ran`: none of them looked at it.
export interface TestsOfResult {
  ran: string[];
  // The tests that did not pass when they were last tried and are no check since, so that no order runs them.
  notRun: { name: string; why: FailedTry['why']; say: string }[];
}

export interface UnconfirmedPoint {
  criterionId: string;
  expected: string;
  // How a person tries it, as it was agreed; null where the agreement has no words for it.
  howToTry: string | null;
  // What the evaluators saw or why they could not tell; null where none was asked about it.
  seen: string | null;
  // The second look held it for a fault, and the first did not.
  doubted: boolean;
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

// The answer to `order.observe`: the observation, and whether it put the project back to asking its owner about results.
export interface ObservationResult extends Observation {
  held: boolean;
}

// --- The sampled audit (J14) ---------------------------------------------------------

export const AUDIT_FINDINGS = ['nothing', 'missed_defect', 'false_rejection'] as const;
export type AuditFinding = (typeof AUDIT_FINDINGS)[number];

// An order marked for a person to look at after it closed with no person
// judging a criterion. `count` is the number of such orders of the project at
// the moment it was marked. `finding` is null while nobody looked.
export interface Audit {
  schemaVersion: typeof SCHEMA_VERSION;
  orderId: OrderId;
  projectId: ProjectId;
  count: number;
  markedAt: string;
  lookedAt: string | null;
  finding: AuditFinding | null;
}

// A marked order as `vigivela audits` shows it: how it was accepted is
// `evaluator` where the evaluator judged a criterion, else `no_judgment`
// (no criterion a person or the evaluator judges).
export interface AuditEntry extends Audit {
  closedAt: string | null;
  acceptedBy: 'evaluator' | 'no_judgment';
}

// `vigivela audits`: the marked orders nobody looked at.
export interface AuditsView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  audits: AuditEntry[];
}

// --- `vigivela open`: a look at a result that waits to be taken in -------------------

export interface OpenView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  goal: string;
  // The project as the order has it, on this machine.
  directory: string;
  // The command that starts the page there: '' for a project without one, null where nobody said.
  page: string | null;
  // Where nobody said: what the project itself names, never run without the owner's word.
  suggested: string | null;
  // What to know before the look, in the language of the order: the parts of a request that say what was done and what is not confirmed.
  parts: { heading: string; lines: string[] }[];
  next: string;
}

// --- `vigivela numbers`: how the last orders went ------------------------------------

// Why an order does not count as right. told: somebody recorded a fault of it after it was taken in. sent_back: a person
// sent the result back. not_taken_in: nothing of it was taken in, though it was finished or could not be.
export interface FoundFault {
  kind: 'told' | 'sent_back' | 'not_taken_in';
  // What was said of it, in the words of the one who said it.
  what: string | null;
}

export interface NumberedOrder {
  orderId: OrderId;
  goal: string;
  closedAt: string;
  outcome: ClosureOutcome;
  // What stopped for its owner between the start and the first delivery, in that order; empty where nothing did.
  stops: string[];
  fault: FoundFault | null;
  // No fault was found, and it was taken in less than two weeks ago: one may still turn up.
  young: boolean;
  // As in `UsageSummary`: the total is null where a call was not measured.
  totalTokens: number | null;
  knownTokens: number;
  workedBy: WorkedBy[];
}

// Of the newest orders that were taken in, how many had a fault, and whether that is more than 1 in 10.
export interface FaultShare {
  orders: number;
  faults: number;
  tooMany: boolean;
}

export interface NumbersView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  // The last orders that ended, newest first, without those their owner withdrew while nothing waited for them.
  orders: NumberedOrder[];
  // How many of them never stopped for their owner, and how many were taken in at the first delivery with no fault found since.
  alone: number;
  right: number;
  // The average over the orders with every call measured; null where there is none.
  averageTokens: number | null;
  measured: number;
  // The same for the orders of each model, or of each that took over from another, named in the order they worked; not there
  // where all were worked by the same.
  byModels?: { models: (string | null)[]; orders: number; alone: number; right: number; averageTokens: number | null; measured: number }[];
  withdrawn: number;
  open: number;
  recent: FaultShare;
}

// --- `usage.show`: what the calls of a project's orders used -------------------------------------------

// What tokens would cost at the provider's list prices, in US dollars. It is a conversion and never what was paid. The
// two differ where something that the price depends on was not recorded.
export interface ListPrice {
  low: number;
  high: number;
}

// The work of an order as its usage is told. again: work after a review sent it back. rest: settling a disagreement or a
// stop, and the renewal of a login.
export const USAGE_STEPS = ['draft', 'check', 'work', 'again', 'review', 'rest'] as const;
export type UsageStep = (typeof USAGE_STEPS)[number];

export interface UsageDay {
  // The day where the service runs, YYYY-MM-DD. Days without a call are left out.
  day: string;
  // The most used first. `model` is null for calls that nobody named a model for.
  models: { model: string | null; tokens: number }[];
}

export interface UsageView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orders: { total: number; open: number; succeeded: number; failed: number; cancelled: number };
  // Orders whose result was reviewed, and those of them that were never sent back.
  reviewed: { orders: number; atOnce: number };
  // Every token on record, and of how many calls some or all were not measured.
  tokens: number;
  calls: number;
  unmeasuredCalls: number;
  days: UsageDay[];
  // All of USAGE_STEPS, in their order.
  steps: { step: UsageStep; calls: number; tokens: number }[];
  // The most used first. `price` is null for a model without a known price.
  models: (ModelUsageTotal & { tokens: number; price: ListPrice | null })[];
  // Calls that nobody named a model for: no price can be told for them.
  unnamed: { calls: number; tokens: number };
  // Of everything that has a price; null where nothing has. `unpriced`: the models that are not in it. `asOf`: the day of
  // the table of prices.
  price: (ListPrice & { unpriced: string[]; asOf: string }) | null;
}

// --- `vigivela project remove` ------------------------------------------------------------------------

// What a removal would delete for good, counted before it is asked for.
export interface RemovalView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  root: string;
  // The project's folder is not there any more.
  missing: boolean;
  orders: number;
  // Of them, those not finished: they are stopped first.
  unfinished: number;
  // The orders whose results hold files that git ignores: those lie in `directory` alone, and go too.
  onlyHere: { orders: number; directory: string } | null;
  // The folder of the project's keys, where it holds any: it stays, and stays hidden from every agent.
  keys: string | null;
  // The branches of its orders and the requests that are open at a remote: they stay as they are.
  branches: number;
  requests: number;
}

export interface ProjectRemoved {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  root: string;
  orders: number;
  // Files that could not be deleted yet; the service tries again when it starts.
  left: string[];
}

// --- `vigivela login`: a change of Vigivela's own login of Claude Code ---------------------------------------
// The five requests of the exchange (`login.*` in RPC_METHODS). None is a read, so each goes under the control token. They are
// answered by src/service/login.ts. They carry the new place, its program and launch policy, the payer
// (a plan, never an account) and the reservation state. Credential contents never pass through them.

// The scoped runtime grants for a Codex sign-in in the owner's CLI.
export interface CodexLoginGrant {
  kind: 'native' | 'fixture';
  read: readonly string[];
  hidden: readonly string[];
  // The existing wall's approved directory needed by its Linux bridge.
  bridgeRead: readonly string[];
}

// login.prepare { requester }: the service made the new place anew and reserved it.
export interface LoginPrepareResult {
  schemaVersion: typeof SCHEMA_VERSION;
  reservation: string;
  // Where the program's own sign-in keeps its login (its CLAUDE_CONFIG_DIR), inside the new place.
  dir: string;
  // The program to sign in with; null where it is not found.
  program: string | null;
  // The scoped Codex sign-in policy, present only for the Codex choice.
  codex?: CodexLoginGrant;
  // The reservation lapses after this many seconds without a login.exchange question.
  lapseSeconds: number;
}

// A project, or the machine's default, whose agreed payer is not the one the new login has.
export interface LoginPayerDifference {
  kind: 'project' | 'machine';
  projectId: string | null;
  root: string | null;
  agreed: string;
}

// login.check { reservation }: the new login is a login, and this is who pays for it.
export interface LoginCheckResult {
  schemaVersion: typeof SCHEMA_VERSION;
  payer: string;
  differing: LoginPayerDifference[];
  // Where there is no login of Vigivela's own yet: the exchange leaves out its first rename.
  first: boolean;
}

// login.replace { reservation, payer, requester }: the exchange is wanted. It is made at once where no Claude Code program
// runs; otherwise the service holds every new start and look, waits until none runs, and makes it (login.exchange says
// which). Either way this answers `wanted`.
export interface LoginReplaceResult {
  schemaVersion: typeof SCHEMA_VERSION;
  state: 'wanted';
}

// login.exchange { reservation }: the state of the reservation. Each question keeps it alive.
export type LoginExchangeState =
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'holds' }
  // The exchange is wanted and waits for these programs to end (what runs, in words that name no login).
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'waits'; running: string[] }
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'done'; orders: LoginRetried[]; failed: LoginRetryFailed[] }
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'ended'; reason: string };

// An order that waited for the login or for the limit of a subscription, and went on when the owner signed in again.
export interface LoginRetried {
  orderId: string;
  projectId: string;
  root: string;
}

// One that could not be retried then, with the reason (it names nothing of a login).
export interface LoginRetryFailed extends LoginRetried {
  reason: string;
}

// login.cancel { reservation, ending? }: nothing changes, and the new place is cleared. `ending` (optional) says why the command
// gives the sign-in up: broken_off, sign_in_failed, check_failed, declined, replace_failed or no_program; the journal keeps it.
export interface LoginCancelResult {
  schemaVersion: typeof SCHEMA_VERSION;
  cancelled: boolean;
}

// --- `vigivela logout`: clearing Vigivela's own login of Claude Code ----------------------------------------
// The requests of the sign-out (`logout.*` in RPC_METHODS), answered by src/service/login.ts. Nothing of a login is in any
// request or answer.

// logout.prepare { requester }: the sign-out is reserved for this command. `orders` are the open orders of the projects whose
// chosen executor is Claude Code on a subscription: they will wait for a login. `program` is null where Claude Code is not found.
export interface LogoutPrepareResult {
  schemaVersion: typeof SCHEMA_VERSION;
  reservation: string;
  program: string | null;
  orders: LoginRetried[];
  lapseSeconds: number;
}

// logout.run { reservation }: the sign-out is wanted. It is made when no Claude Code program runs. logout.state { reservation }
// says how it goes; asking keeps the reservation alive.
export interface LogoutRunResult {
  schemaVersion: typeof SCHEMA_VERSION;
  state: 'wanted';
}

export type LogoutState =
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'holds' }
  // The sign-out waits for these programs to end (what runs, in words that name no login); an empty list: it is being made.
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'waits'; running: string[] }
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'done' }
  | { schemaVersion: typeof SCHEMA_VERSION; state: 'ended'; reason: string };

// logout.cancel { reservation }: nothing changes. `cancelled` is false where the sign-out is made already or under way.
export interface LogoutCancelResult {
  schemaVersion: typeof SCHEMA_VERSION;
  cancelled: boolean;
}

// --- The journal -------------------------------------------------------------------------------

// One parent of the process that asked, as the operating system shows it: its pid, the name of its program (never its
// arguments) and when it started. `name` and `startedAt` are null where they could not be read.
export interface ProvenParent {
  pid: number;
  name: string | null;
  startedAt: string | null;
}

// The process at the other end of the socket, as the operating system reported it when the connection opened
// (src/service/peer.ts): its user and group IDs and pid, the path of its program, its controlling terminal (null for
// none), when it started, its parents up to 16 levels (nearest first), and whether the service itself is among them.
// `differs` names what the client reported otherwise (`uid`, `pid`): the proven value counts. Where the operating system
// could not be asked, or not on this system, it is `{ unproven }` with the reason, and the request was admitted by its
// token alone. A process's arguments and environment are never read.
export type ProvenCaller =
  | {
      uid: number;
      gid: number;
      pid: number;
      program: string | null;
      terminal: string | null;
      startedAt: string | null;
      parents: ProvenParent[];
      fromService: boolean;
      differs: ('uid' | 'pid')[];
    }
  | { unproven: string };

// Who sent a person's act, as far as the service knows: what the client reported of itself (src/core/protocol.ts,
// ReportedCaller), and the process the socket proved. Every field of `reported` is the client's word; it is null where
// the client said nothing of itself. `proven` is absent in an entry written before the socket was asked (protocol 1).
export interface JournalCaller {
  reported: {
    interface: string | null;
    user: string | null;
    uid: number | null;
    program: string;
    version: string | null;
    pid: number | null;
    terminal: boolean | null;
    ssh: boolean | null;
    // The coding agent in whose session the command was started: by the agent, or by the owner who typed it there.
    agent?: string;
    session?: string;
    conversation?: string;
  } | null;
  proven?: ProvenCaller;
}

export type JournalOutcome = 'done' | 'refused' | 'failed';

// One entry of the journal: an act of a person (and, later, of the service), done or refused. Never changed or
// deleted. `kind` is the request's method for a person's act (`order.approve`, `checks.accept`, ...), or `refusals`
// for the refusals of a minute that were counted and not written one by one. `actor` names actors as events do
// (`person:<name>`, `service`), or `unknown` for a request that did not present the token. `code` and `message` are
// those of a refusal or failure, masked; null when it was done. `payload` says what the act changed.
export interface JournalEntry {
  schemaVersion: typeof SCHEMA_VERSION;
  entryId: string;
  at: string;
  version: string;
  kind: string;
  actor: string;
  caller: JournalCaller | null;
  projectId: string | null;
  orderId: string | null;
  outcome: JournalOutcome;
  code: string | null;
  message: string | null;
  payload: unknown;
}

// What `vigivela journal` shows: the entries, newest first.
export interface JournalView {
  schemaVersion: typeof SCHEMA_VERSION;
  entries: JournalEntry[];
}

// --- What each call was sent and what the agent did on the way (the audit trail, slice 3) -----------

// One thing an agent did in a run of a call: a message of its own, a tool call with its name and its input as the agent
// gave it (JSON text), and of each tool's result only its size in bytes and whether it failed, never its content. The
// texts and the input are masked as kept.
export type CallStep =
  | { kind: 'message'; text: string }
  | { kind: 'tool_call'; id: string; name: string; input: string }
  | { kind: 'tool_result'; id: string; bytes: number; failed: boolean };

// One run of a call of an order, as `vigivela report <order> --calls` shows it.
export interface CallRunView {
  // The call: an attempt of the worker, or a call of a judging role.
  kind: 'attempt' | 'role_call';
  callId: string;
  // The attempt's purpose (intake, execute) or the role call's (negotiate, judge, arbitrate, resolve).
  purpose: string;
  role: 'worker' | 'evaluator' | 'arbiter' | 'resolver';
  // The run's place among the runs of its call, from 1 (a correction run, the second run of a judgment).
  run: number;
  startedAt: string;
  // Null while the call runs, and where the service ended in the call.
  endedAt: string | null;
  // The digest of the text as kept.
  sentDigest: string;
  // The text the run was sent, masked, each document given as context in place of its path and digest; null once removed.
  text: string | null;
  // Where the bound of the store removed the text and the way: when, and the journal entry that says so.
  removed: { at: string; entryId: string } | null;
  // What the agent did, in order; null once removed, or where the call never settled.
  way: CallStep[] | null;
  // The size of the way as kept, in bytes, and the steps past the call's bound, which were counted and not kept.
  wayBytes: number | null;
  stepsNotKept: number | null;
}

// What `order.calls` answers: each run of the order's calls (its attempts and its role calls), in time order.
export interface OrderCallsView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
  orderId: OrderId;
  runs: CallRunView[];
}
