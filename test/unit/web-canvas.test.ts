import { describe, expect, test } from 'bun:test';
import type { OrderState } from '../../src/core/contracts.ts';
import { STAGES, type OrderPage } from '../../src/core/page-views.ts';
import { wayOf, type Now } from '../../src/service/steps.ts';
import { boundsOf, checksOf, edgesOf, fitted, placesOf, wiresOf, type Box, type EdgeLook, type Point } from '../../src/web/order/canvas-map.ts';

type Ev = [kind: string, to: OrderState, actor?: string];
const CHECKS = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

function order(events: Ev[], now: Partial<Now>): OrderPage {
  let from: OrderState = 'received';
  const happened = events.map(([kind, to, actor = 'service'], i) => {
    const event = { kind, actor, reason: null, fromState: from, toState: to, createdAt: new Date(Date.UTC(2000, 0, 1, 0, i + 1)).toISOString(), payload: null };
    from = to;
    return event;
  });
  const way = wayOf(new Date(Date.UTC(2000, 0, 1)).toISOString(), happened, { state: 'received', step: null, decision: null, cause: null, ownersTurn: false, outcome: null, hasBranch: true, ...now });
  const criteria = CHECKS.map((name) => ({ id: name, expected: name, check: { kind: 'command', name } }));
  const reviewed = CHECKS.map((name) => ({ criterionId: name, result: 'pass', reviewer: 'reviewer:vigivela', evidence: null }));
  return { stages: way.stages, sentBack: way.sentBack, status: { workOrder: { criteria }, latestReview: { criteria: reviewed } } } as unknown as OrderPage;
}

const DRAFT: Ev[] = [['intake_started', 'draft'], ['negotiation_requested', 'draft'], ['admitted', 'queued']];
const WORK: Ev[] = [...DRAFT, ['claimed', 'running']];
const SENT: Ev[] = [...WORK, ['submitted', 'review'], ['correction', 'queued', 'reviewer:vigivela'], ['claimed', 'running']];
const ORDERS = {
  atWork: order(WORK, { state: 'running', step: 'execute' }),
  waiting: order([...WORK, ['question_asked', 'waiting_for_person']], { state: 'waiting_for_person', step: 'execute', cause: 'question_pending', ownersTurn: true }),
  sentBack: order(SENT, { state: 'running', step: 'execute' }),
  cancelled: order([...DRAFT.slice(0, 2), ['contract_proposed', 'waiting_for_person'], ['cancelled', 'closed']], { state: 'closed', outcome: 'cancelled' }),
  noBranch: order([...WORK, ['submitted', 'review'], ['accepted', 'closed']], { state: 'closed', outcome: 'succeeded', hasBranch: false }),
};

// Cards of unlike heights, as their words make them.
function drawn(page: OrderPage, narrow: boolean): { boxes: Record<string, Box>; page: OrderPage } {
  const checks = checksOf(page);
  const heights = Object.fromEntries([...STAGES, ...checks.map((c) => c.id)].map((id, i) => [id, 60 + ((i * 47) % 130)]));
  return { page, boxes: placesOf(checks, heights, narrow, narrow ? 340 : 900) };
}

const onBorder = ([x, y]: Point, box: Box): boolean => {
  const within = x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h;
  return within && [x - box.x, box.x + box.w - x, y - box.y, box.y + box.h - y].some((d) => Math.abs(d) < 0.001);
};

describe('the canvas of an order', () => {
  for (const narrow of [false, true]) {
    test(`no card lies on another, and every line joins its cards (${narrow ? 'narrow' : 'wide'})`, () => {
      for (const page of Object.values(ORDERS)) {
        const { boxes } = drawn(page, narrow);
        const all = Object.entries(boxes);
        const lying = all.flatMap(([id, a], i) => all.slice(i + 1).filter(([, b]) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).map(([other]) => `${id} on ${other}`));
        expect(lying).toEqual([]);
        const wires = wiresOf(edgesOf(page, checksOf(page), narrow), boxes);
        expect(wires.length).toBeGreaterThanOrEqual(5);
        for (const wire of wires) expect([onBorder(wire.start, boxes[wire.from] as Box), onBorder(wire.end, boxes[wire.to] as Box)]).toEqual([true, true]);
      }
    });
  }

  test('the lines say how far the order got', () => {
    const looks = (page: OrderPage): EdgeLook[] => edgesOf(page, [], true).map((e) => e.look);
    expect(looks(ORDERS.atWork)).toEqual(['done', 'live', 'next', 'next', 'next']);
    expect(looks(ORDERS.waiting)).toEqual(['done', 'wait', 'next', 'next', 'next']);
    expect(looks(ORDERS.sentBack)).toEqual(['done', 'live', 'next', 'back', 'next', 'next']);
    expect(looks(ORDERS.cancelled)).toEqual(['done', 'next', 'next', 'next', 'next']);
    expect(looks(ORDERS.noBranch)).toEqual(['done', 'done', 'done', 'next', 'next']);
  });

  test('the whole picture fits its frame', () => {
    const all = boundsOf(drawn(ORDERS.sentBack, false).boxes);
    for (const frame of [{ w: 690, h: 420 }, { w: 1100, h: 640 }]) {
      const camera = fitted(all, frame);
      const [left, top] = [camera.x + all.x * camera.k, camera.y + all.y * camera.k];
      expect(left).toBeGreaterThanOrEqual(0);
      expect(top).toBeGreaterThanOrEqual(0);
      expect(left + all.w * camera.k).toBeLessThanOrEqual(frame.w);
      expect(top + all.h * camera.k).toBeLessThanOrEqual(frame.h);
    }
  });

  test('a point left for the owner stands apart from what the second reader passed', () => {
    const human = (id: string, reviewer: string, result: string) => ({ criterionId: id, result, reviewer, evidence: null });
    const criteria = ['r', 's', 't'].map((id) => ({ id, expected: id, check: { kind: 'human', instructions: 'Look.' } }));
    const page = { status: { workOrder: { criteria }, latestReview: { criteria: [human('r', 'evaluator:claude-code', 'pass'), human('s', 'person', 'pending'), human('t', 'person:ann', 'pass')] } } } as unknown as OrderPage;
    expect(checksOf(page).map((c) => [c.kind, c.result, c.passed, c.total])).toEqual([['reader', 'pass', 1, 1], ['owner', 'pending', 1, 2]]);
  });
});
