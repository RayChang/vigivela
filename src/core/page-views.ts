// What the page the service serves reads by requests only it makes (PAGE_ONLY_METHODS in protocol.ts). The page comes out
// of the same program as the service, so these shapes have no version and no reader but src/web/.
import type { ChecksView, ClosureOutcome, ConfigView, DeliveryChoice, DeliveryReport, ExecutorChoice, HostingService, InitPreview, MachineDefaultExecutor, OrderState, OrderStatus, PolicyRules, PolicyView, ProjectSummary, SeriesPlaceView, TextIn, UsageView } from './contracts.ts';
import type { OrderId, ProjectId } from './ids.ts';

// The way of an order, from left to right.
export const STAGES = ['draft', 'check', 'work', 'review', 'delivery', 'merge'] as const;
export type Stage = (typeof STAGES)[number];

// How a stage stands. waiting: for the owner. paused: for something else, such as the end of a limit or an order before
// it. stopped: the order ended here without a result. skipped: the order went past it, or has no such stage. next: not
// reached, or to be gone through again.
export const STAGE_STATES = ['done', 'working', 'waiting', 'paused', 'stopped', 'skipped', 'next'] as const;
export type StageState = (typeof STAGE_STATES)[number];

export interface StageView {
  stage: Stage;
  state: StageState;
  // How often the order came to it.
  times: number;
  // How long somebody was at work in it, without what is under way now (`workingSince`).
  workedMs: number;
  // When the order came to it last, and when it left; both null where it never did.
  since: string | null;
  until: string | null;
}

export type Stands = 'waiting' | 'working' | ClosureOutcome;

export type But = 'closes' | 'no_agreeing' | 'token' | 'last';

// An order as a row of a list.
export interface OrderRowView {
  orderId: OrderId;
  called: string;
  // The same in the owner's language, where the agent gave it.
  calledIn: TextIn | null;
  // What it asks its owner, while it does.
  asks: { text: string; textIn: TextIn | null } | null;
  stands: Stands;
  state: OrderState;
  // What it waits for, by the service's name for it; null where it does not wait.
  cause: string | null;
  // Where it is, null once it ended well.
  at: Stage | null;
  stages: StageState[];
  // When it came to be as it is.
  since: string;
  // When the service goes on by itself, where it waits for a time.
  goesOnAt: string | null;
  // Where its owner can do something else than its cause says; null mostly. closes: nothing is left but to close it.
  // no_agreeing: the change it proposes cannot be agreed to. token: it is sent with a token the owner named, not with
  // their login. last: the look its series stopped for holds nothing back but the delivery.
  but: But | null;
  tokens: number;
  // The points of its last review; null before the first.
  reviewed: { passed: number; total: number } | null;
  createdAt: string;
  closedAt: string | null;
  series: SeriesPlaceView | null;
  // The orders of its series that it begins after.
  after: { orderId: OrderId; called: string; calledIn: TextIn | null; done: boolean }[];
}

// An order as one bar of its project's chart.
export interface OrderBar {
  orderId: OrderId;
  called: string;
  calledIn: TextIn | null;
  stands: Stands;
  tokens: number;
}

// `lastIn`: what its last order is called, in the owner's language. `bars` and `usage` only for a project with open orders:
// its last orders, the oldest of them first, and its figures.
export type ProjectOverview = ProjectSummary & { open: OrderRowView[]; lastIn: TextIn | null; bars: OrderBar[]; usage: UsageView | null };

// `projects.page`: every registered project, with the orders under way.
export interface ProjectsPage {
  projects: ProjectOverview[];
}

// `project.page`: one project with all its orders, the newest first.
export interface ProjectPage {
  project: ProjectSummary;
  orders: OrderRowView[];
}

// One thing on record that happened to an order. `kind` is the service's own name for it, `reason` its words.
export interface Moment {
  at: string;
  kind: string;
  stage: Stage;
  // `person`, `service`, `reviewer`, or the program that did it.
  by: string;
  reason: string | null;
  from: OrderState;
  to: OrderState;
}

// One call of a program for the order: the worker's, or a judging role's.
export interface OrderCall {
  stage: Stage;
  role: 'worker' | 'evaluator' | 'arbiter' | 'resolver';
  executor: string;
  model: string | null;
  // Its number among the calls of its kind.
  number: number;
  startedAt: string;
  endedAt: string | null;
}

// A check of the project that the worker ran while it works. `ok` is null while it runs, or where it came to no result.
export interface WorkerCheck {
  name: string;
  ok: boolean | null;
  startedAt: string;
  endedAt: string | null;
}

// The series of an order as its page shows it.
export interface SeriesOnPage {
  seriesId: string;
  title: string;
  orders: { orderId: OrderId; place: number; called: string; calledIn: TextIn | null; stands: Stands; done: boolean }[];
  // Where it waits for the owner's word, told at this order: the one to look at, or one that ended without a result; and
  // the places of those that depend on it.
  stop: { orderId: OrderId; place: number; why: 'look' | 'ended'; holds: number[] } | null;
}

// `order.page`: everything the page of one order shows.
export interface OrderPage {
  project: Pick<ProjectSummary, 'projectId' | 'root' | 'missing' | 'delivery'>;
  row: OrderRowView;
  status: OrderStatus;
  series: SeriesOnPage | null;
  stages: StageView[];
  // Since when somebody is at work on it, to be added to `workedMs` of the stage it is at; null while nobody is.
  workingSince: string | null;
  // How often it was sent back to work: by a review, and by the owner.
  sentBack: { byReview: number; byOwner: number };
  // Oldest first.
  moments: Moment[];
  calls: OrderCall[];
  // Of the attempt under way, or of the last one.
  workerChecks: WorkerCheck[];
  // By the same count as the project's figures.
  usage: Pick<UsageView, 'tokens' | 'calls' | 'unmeasuredCalls' | 'steps' | 'models' | 'unnamed'>;
  // Null while it is open.
  report: DeliveryReport | null;
}

// `changes.since`: `mark` is another one as soon as anything the service keeps has changed.
export interface Changes {
  mark: string;
  // Whether the page takes the owner's decisions: only where a wall is in force, as else the agents could take the page's key.
  mayAct: boolean;
  // The language the owner wants to be spoken to in, by its tag; null where they said none.
  language: string | null;
}

// `directories.list`: the folders in one folder of the service's machine, by name; no files, no hidden ones.
export interface FolderList {
  // The folder looked into, with links resolved; the owner's home where none was asked for.
  path: string;
  // Null at the root of the machine.
  parent: string | null;
  home: string;
  folders: FolderView[];
  // There are more than are listed.
  more: boolean;
  // The folder itself, as one of the list of its parent.
  self: Omit<FolderView, 'name'>;
}

export interface FolderView {
  name: string;
  path: string;
  // The project registered at this very folder.
  projectId: ProjectId | null;
  // Null for a folder that is no git repository of its own. `service` is null where the host's name does not say it, and
  // `host` where the repository has no remote.
  git: { host: string | null; service: HostingService | null } | null;
  // The owner's account may not look into it.
  closed: boolean;
}

// `adding.look`: what `init` would propose for a folder, with what the page needs beside it.
export interface AddingLook {
  preview: InitPreview;
  // The branches of this machine that can be the main line, the last one worked on first. Empty without a repository.
  branches: string[];
  // The agents of this machine with their logins, and the machine's default.
  connections: ConfigView['connections'];
  machineDefault: MachineDefaultExecutor | null;
  wallInForce: boolean;
  // The rules a project without a policy file of its own can have: Vigivela works by itself, or asks each time.
  rules: { byItself: { digest: string; rules: PolicyRules }; asking: { digest: string; rules: PolicyRules } } | null;
}

// `project.settings`: what is in force for a project, beside what can be chosen for it.
export interface ProjectSettings {
  look: AddingLook;
  // Null while its orders wait for a choice.
  executor: ExecutorChoice | null;
  delivery: DeliveryChoice;
  policy: PolicyView;
  checks: ChecksView;
}
