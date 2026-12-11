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

export interface OrderView {
  orderId: OrderId;
  revision: number;
  stateVersion: number;
  state: OrderState;
  source: OrderSource;
  originalRequest: string;
  waiting: WaitingReason | null;
  pendingQuestion: null;
  nextAction: NextAction;
  createdAt: string;
  updatedAt: string;
}

export interface OrderStatus extends OrderView {
  schemaVersion: typeof SCHEMA_VERSION;
  projectId: ProjectId;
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
