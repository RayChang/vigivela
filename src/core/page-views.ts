// What the page the service serves reads by requests only it makes (PAGE_ONLY_METHODS in protocol.ts). The page comes out
// of the same program as the service, so these shapes have no version and no reader but src/web/.
import type { ClosureOutcome, DeliveryReport, OrderState, OrderStatus, ProjectSummary, SeriesPlaceView, TextIn, UsageSummary } from './contracts.ts';
import type { OrderId } from './ids.ts';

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
  tokens: number;
  // The points of its last review; null before the first.
  reviewed: { passed: number; total: number } | null;
  createdAt: string;
  closedAt: string | null;
  series: SeriesPlaceView | null;
  // The orders of its series that it begins after.
  after: { orderId: OrderId; called: string; calledIn: TextIn | null; done: boolean }[];
}

// `lastIn`: what its last order is called, in the owner's language.
export type ProjectOverview = ProjectSummary & { open: OrderRowView[]; lastIn: TextIn | null };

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
  usage: UsageSummary;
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
