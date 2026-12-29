// The way of an order through its six stages, for the page: drawn from the recorded events, which are never changed. It
// decides nothing; where an order is and what it waits for is the engine's word (`now`).
import { RENEWAL_EVENT_KIND, type OrderState } from '../core/contracts.ts';
import { STAGES, type Moment, type Stage, type StageState, type StageView } from '../core/page-views.ts';
import type { OrderEvent } from '../store/engine.ts';

type Happened = Pick<OrderEvent, 'kind' | 'actor' | 'reason' | 'fromState' | 'toState' | 'createdAt' | 'payload'>;

// How the order stands now, as the service describes it.
export interface Now {
  state: OrderState;
  step: string | null;
  // The kind of the decision its owner has before them, and what it waits for.
  decision: string | null;
  cause: string | null;
  // The next step is the owner's.
  ownersTurn: boolean;
  outcome: 'succeeded' | 'failed' | 'cancelled' | null;
  // It works on a branch of its own: without one there is nothing to deliver or to merge.
  hasBranch: boolean;
}

// What the kinds that name a stage by themselves say. Every other kind is read by the state it leads to.
const LEADS_TO: Readonly<Record<string, Stage>> = {
  intake_started: 'draft',
  objections_raised: 'draft',
  negotiation_requested: 'check',
  contract_proposed: 'check',
  submitted: 'review',
  put_on_top: 'review',
  changed_after_review: 'review',
  judgment_requested: 'review',
  series_done: 'delivery',
  secret_found: 'delivery',
  secret_cleared: 'delivery',
  delivered: 'merge',
  joined: 'merge',
  request_news: 'merge',
  request_closed: 'merge',
  merged: 'merge',
  taken_in: 'merge',
};
const BY_STEP: Readonly<Record<string, Stage>> = { intake: 'draft', negotiate: 'check', execute: 'work', resolve: 'work', arbitrate: 'work', review: 'review' };
// The result is ready and has not left this machine.
const NOT_SENT: ReadonlySet<string> = new Set(['push_needs_login', 'push_waits', 'push_refused', 'secret_found']);
const AT_WORK: ReadonlySet<OrderState> = new Set(['draft', 'running', 'review']);

// Told with the stage they end; every other one with the stage it leads to.
const ENDS: ReadonlySet<string> = new Set(['contract_proposed', 'submitted', 'correction', 'accepted', 'delivered']);

const before = (a: Stage, b: Stage): boolean => STAGES.indexOf(a) < STAGES.indexOf(b);

function stageAfter(event: Happened, at: Stage): Stage {
  if (event.kind === 'accepted') return event.toState === 'closed' ? 'review' : 'delivery';
  const named = LEADS_TO[event.kind];
  if (named !== undefined) return named;
  switch (event.toState) {
    case 'draft':
      return before(at, 'work') ? at : 'draft';
    case 'queued':
      return 'work';
    case 'running':
      return at === 'delivery' ? at : 'work';
    case 'review':
      return 'review';
    default:
      return at;
  }
}

function stageNow(now: Now, walked: Stage): Stage {
  if (now.state === 'closed') return walked;
  if (now.decision === 'approve_revision') return 'check';
  if (now.decision === 'judge_criteria') return 'review';
  if (now.decision === 'take_in') return NOT_SENT.has(now.cause ?? '') ? 'delivery' : 'merge';
  if (now.step === 'deliver') return walked === 'merge' ? 'merge' : 'delivery';
  return BY_STEP[now.step ?? ''] ?? walked;
}

function stateNow(now: Now): StageState {
  if (now.state === 'closed') return now.outcome === 'succeeded' ? 'done' : 'stopped';
  if (now.ownersTurn) return 'waiting';
  return AT_WORK.has(now.state) || now.state === 'queued' || (now.state === 'received' && now.cause !== 'series_turn') ? 'working' : 'paused';
}

export interface Way {
  stages: StageView[];
  // Null for an order that ended well: it is through.
  at: Stage | null;
  // When it came to be as it is.
  since: string;
  // Since when somebody is at work on it, on top of what its stage says; null while nobody is.
  workingSince: string | null;
  sentBack: { byReview: number; byOwner: number };
  moments: Moment[];
}

export function wayOf(createdAt: string, events: readonly Happened[], now: Now): Way {
  const seen = new Map<Stage, Omit<StageView, 'stage' | 'state'>>([['draft', { times: 1, workedMs: 0, since: createdAt, until: null }]]);
  const moments: Moment[] = [];
  const sentBack = { byReview: 0, byOwner: 0 };
  let at: Stage = 'draft';
  let state: OrderState = 'received';
  let last = createdAt;
  let since = createdAt;
  const moveTo = (next: Stage, when: string): void => {
    if (next === at) return;
    const left = seen.get(at);
    if (left) left.until = when;
    const was = seen.get(next);
    seen.set(next, { times: (was?.times ?? 0) + 1, workedMs: was?.workedMs ?? 0, since: when, until: null });
    at = next;
  };
  for (const event of events) {
    const here = seen.get(at);
    if (here && AT_WORK.has(state)) here.workedMs += Math.max(0, Date.parse(event.createdAt) - Date.parse(last));
    last = event.createdAt;
    // The renewal of a login changes nothing about the order.
    if (event.kind === RENEWAL_EVENT_KIND) continue;
    const next = stageAfter(event, at);
    if (event.kind === 'correction') sentBack[event.actor.startsWith('person:') ? 'byOwner' : 'byReview'] += 1;
    if (event.toState !== state || next !== at) since = event.createdAt;
    moments.push({ at: event.createdAt, kind: event.kind, stage: ENDS.has(event.kind) ? at : next, by: event.actor.split(':')[0] as string, reason: event.reason, from: event.fromState, to: event.toState });
    moveTo(next, event.createdAt);
    state = event.toState;
  }
  moveTo(stageNow(now, at), last);
  const through = now.state === 'closed' && now.outcome === 'succeeded';
  const place = STAGES.indexOf(at);
  const stages = STAGES.map((stage, i): StageView => {
    const known = seen.get(stage) ?? { times: 0, workedMs: 0, since: null, until: null };
    const never = (stage === 'delivery' || stage === 'merge') && !now.hasBranch;
    const mine: StageState = never ? 'skipped' : i < place || through ? (known.times > 0 ? 'done' : 'skipped') : i === place ? stateNow(now) : 'next';
    return { stage, state: mine, ...known, ...(i === place && now.state === 'closed' ? { until: known.until ?? last } : {}) };
  });
  return { stages, at: through ? null : at, since, workingSince: AT_WORK.has(now.state) ? last : null, sentBack, moments };
}
