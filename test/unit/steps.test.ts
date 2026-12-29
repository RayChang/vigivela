// The way of an order through its stages (src/service/steps.ts), from its events and from how it stands now. With a real
// service behind it: test/integration/dashboard.test.ts.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { OrderState } from '../../src/core/contracts.ts';
import type { StageState } from '../../src/core/page-views.ts';
import { wayOf, type Now } from '../../src/service/steps.ts';

type Event = Parameters<typeof wayOf>[1][number];
const at = (minute: number): string => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
const event = (minute: number, kind: string, fromState: OrderState, toState: OrderState, actor = 'service'): Event => ({ kind, actor, reason: null, fromState, toState, createdAt: at(minute), payload: null });
const now = (state: OrderState, more: Partial<Now> = {}): Now => ({ state, step: null, decision: null, cause: null, ownersTurn: false, outcome: null, hasBranch: true, ...more });
const states = (events: Event[], n: Now): string => wayOf(at(0), events, n).stages.map((s) => ({ done: 'D', working: 'W', waiting: '!', paused: 'P', stopped: 'X', skipped: '-', next: '.' })[s.state satisfies StageState]).join('');

const DRAFTED = [event(1, 'intake_started', 'received', 'draft'), event(3, 'negotiation_requested', 'draft', 'draft'), event(4, 'objections_raised', 'draft', 'draft', 'evaluator:claude-code'), event(6, 'negotiation_requested', 'draft', 'draft')];
const ADMITTED = [...DRAFTED, event(7, 'admitted', 'draft', 'queued')];
const WORKED = [...ADMITTED, event(8, 'claimed', 'queued', 'running'), event(18, 'submitted', 'running', 'review', 'claude-code')];
const SENT_BACK = [...WORKED, event(20, 'correction', 'review', 'queued', 'reviewer:vigivela'), event(21, 'claimed', 'queued', 'running')];
const ACCEPTED = [...SENT_BACK, event(25, 'submitted', 'running', 'review', 'claude-code'), event(27, 'accepted', 'review', 'running', 'reviewer:vigivela')];
const DELIVERED = [...ACCEPTED, event(28, 'delivered', 'running', 'waiting_for_person')];

test('an order stands at one stage: what came before is done or was passed over, what comes after is yet to come', () => {
  assert.equal(states([], now('received')), 'W.....');
  assert.equal(states([], now('received', { cause: 'series_turn' })), 'P.....');
  assert.equal(states([], now('received', { cause: 'intake_not_started', ownersTurn: true })), '!.....');
  assert.equal(states(DRAFTED, now('draft', { step: 'negotiate' })), 'DW....');
  assert.equal(states([DRAFTED[0]!, event(2, 'contract_proposed', 'draft', 'waiting_for_person')], now('waiting_for_person', { decision: 'approve_revision', ownersTurn: true })), 'D!....');
  assert.equal(states([DRAFTED[0]!, event(2, 'admitted', 'draft', 'queued')], now('queued', { step: 'execute' })), 'D-W...', 'without a cross-check');
  assert.equal(states(WORKED, now('review', { step: 'review' })), 'DDDW..');
  assert.equal(states(SENT_BACK, now('running', { step: 'execute' })), 'DDW...', 'sent back: the review is to come again');
  assert.equal(states([...SENT_BACK, event(22, 'question_asked', 'running', 'waiting_for_person')], now('waiting_for_person', { step: 'execute', decision: 'answer_question', ownersTurn: true })), 'DD!...');
  assert.equal(states([...SENT_BACK, event(22, 'executor_unavailable', 'running', 'waiting_for_executor')], now('waiting_for_executor', { step: 'execute', cause: 'quota' })), 'DDP...');
  assert.equal(states(ACCEPTED, now('running', { step: 'deliver' })), 'DDDDW.');
  assert.equal(states(DELIVERED, now('waiting_for_person', { step: 'deliver', decision: 'take_in', cause: 'request_open', ownersTurn: true })), 'DDDDD!');
  assert.equal(states(DELIVERED, now('waiting_for_person', { step: 'deliver', decision: 'take_in', cause: 'push_refused', ownersTurn: true })), 'DDDD!.', 'the branch did not leave this machine');
});

test('a closed order is through, or stands where it ended; without a branch there is nothing to deliver', () => {
  assert.equal(states([...DELIVERED, event(40, 'merged', 'waiting_for_person', 'closed')], now('closed', { outcome: 'succeeded' })), 'DDDDDD');
  assert.equal(states([...WORKED, event(20, 'accepted', 'review', 'closed')], now('closed', { outcome: 'succeeded', hasBranch: false })), 'DDDD--');
  const cancelled = wayOf(at(0), [...SENT_BACK, event(30, 'cancelled', 'waiting_for_person', 'closed', 'person:a')], now('closed', { outcome: 'cancelled' }));
  assert.deepEqual(cancelled.stages.map((s) => s.state), ['done', 'done', 'stopped', 'next', 'next', 'next']);
  assert.deepEqual([cancelled.at, cancelled.stages[2]?.until, cancelled.since], ['work', at(30), at(30)]);
});

test('how often and how long: the time at work is counted for each stage, a wait and the renewal of a login are not', () => {
  const asked = [...SENT_BACK, event(23, 'question_asked', 'running', 'waiting_for_person', 'claude-code'), event(60, 'clarification', 'waiting_for_person', 'queued', 'person:a'), event(61, 'claimed', 'queued', 'running'), event(63, 'login_renewal', 'running', 'running')];
  const way = wayOf(at(0), asked, now('running', { step: 'execute' }));
  assert.deepEqual(way.stages.map((s) => [s.times, s.workedMs / 60_000]), [[2, 4], [2, 2], [2, 14], [1, 2], [0, 0], [0, 0]]);
  assert.deepEqual([way.since, way.workingSince, way.sentBack], [at(61), at(63), { byReview: 1, byOwner: 0 }]);
  assert.equal(wayOf(at(0), asked.slice(0, -3), now('waiting_for_person', { step: 'execute', decision: 'answer_question', ownersTurn: true })).workingSince, null);
  assert.deepEqual(way.moments.map((m) => [m.kind, m.stage, m.by]).slice(3, 9), [
    ['negotiation_requested', 'check', 'service'],
    ['admitted', 'work', 'service'],
    ['claimed', 'work', 'service'],
    ['submitted', 'work', 'claude-code'],
    ['correction', 'review', 'reviewer'],
    ['claimed', 'work', 'service'],
  ]);
  assert.ok(way.moments.every((m) => m.kind !== 'login_renewal'));
});
