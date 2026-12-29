// What the canvas of an order draws, worked out without a browser: the cards, where they lie, the lines between them and
// how each looks, and how the whole picture is shown in its frame.
import type { CriterionOutcome, CriterionReview } from '../../core/contracts.ts';
import { STAGES, type OrderPage, type Stage, type StageView } from '../../core/page-views.ts';

// Under the review: a check of the project, by its `name`; the second reader; or what is left for the owner to judge.
export interface CheckNode {
  id: string;
  kind: 'check' | 'reader' | 'owner';
  name: string | null;
  result: CriterionOutcome;
  durationMs: number | null;
  passed: number;
  total: number;
}

export type EdgeLook = 'done' | 'live' | 'wait' | 'next' | 'back' | 'hang';
export type Side = 't' | 'b' | 'l' | 'r';
export interface Edge {
  from: string;
  to: string;
  // The side of the card, and how far along it.
  a: [Side, number];
  b: [Side, number];
  look: EdgeLook;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Point = [number, number];
export interface Wire extends Edge {
  d: string;
  start: Point;
  end: Point;
  mid: Point;
}
export interface Camera {
  x: number;
  y: number;
  k: number;
}
export interface Frame {
  w: number;
  h: number;
}

export const NARROW_BELOW = 680;
const SIDE = 230;
const MIDDLE = 262;
const GAP = 54;
const WHOLE = 2 * SIDE + MIDDLE + 2 * GAP;

const WORST: readonly CriterionOutcome[] = ['fail', 'unverified', 'pending', 'pass'];
const worst = (results: CriterionOutcome[]): CriterionOutcome => WORST.find((r) => results.includes(r)) ?? 'pending';

export function checksOf(page: OrderPage): CheckNode[] {
  const { workOrder, latestReview } = page.status;
  if (!workOrder || !latestReview) return [];
  const commands = new Map<string, CriterionReview[]>();
  const [read, left]: [CriterionReview[], CriterionReview[]] = [[], []];
  for (const review of latestReview.criteria) {
    const check = workOrder.criteria.find((c) => c.id === review.criterionId)?.check;
    if (check?.kind === 'command') commands.set(check.name, [...(commands.get(check.name) ?? []), review]);
    else if (check?.kind === 'human') (review.reviewer.startsWith('evaluator:') ? read : left).push(review);
  }
  const node = (id: string, kind: CheckNode['kind'], name: string | null, mine: CriterionReview[]): CheckNode => {
    // One run of a check may prove several points: the longest is how long it ran.
    const times = mine.flatMap((r) => (r.evidence?.runs ? [r.evidence.runs.reduce((sum, run) => sum + run.durationMs, 0)] : []));
    return { id, kind, name, result: worst(mine.map((r) => r.result)), durationMs: times.length > 0 ? Math.max(...times) : null, passed: mine.filter((r) => r.result === 'pass').length, total: mine.length };
  };
  return [
    ...[...commands].map(([name, mine]) => node(`check:${name}`, 'check', name, mine)),
    ...(read.length > 0 ? [node('reader', 'reader', null, read)] : []),
    ...(left.length > 0 ? [node('owner', 'owner', null, left)] : []),
  ];
}

// The stage the order is at; for one that ended well, the last it went through.
export function atStage(stages: readonly StageView[]): Stage {
  const here = stages.find((s) => s.state === 'working' || s.state === 'waiting' || s.state === 'paused' || s.state === 'stopped');
  return here?.stage ?? stages.findLast((s) => s.state === 'done')?.stage ?? 'draft';
}

function lookInto(stages: readonly StageView[], to: number): EdgeLook {
  const at = STAGES.indexOf(atStage(stages));
  const state = stages[to]?.state;
  if (to > at || (state === 'skipped' && (STAGES[to] === 'delivery' || STAGES[to] === 'merge'))) return 'next';
  if (to < at) return 'done';
  return state === 'working' ? 'live' : state === 'waiting' ? 'wait' : 'done';
}

export function edgesOf(page: OrderPage, checks: readonly CheckNode[], narrow: boolean): Edge[] {
  const forward = (to: number, a: Edge['a'], b: Edge['b']): Edge => ({ from: STAGES[to - 1] as Stage, to: STAGES[to] as Stage, a, b, look: lookInto(page.stages, to) });
  const down = (to: number, at = 0.5): Edge => forward(to, ['b', at], ['t', at]);
  const across = (to: number): Edge => forward(to, ['r', 0.5], ['l', 0.5]);
  const sent = page.sentBack.byReview + page.sentBack.byOwner;
  const back: Edge[] = sent > 0 ? [{ from: 'review', to: 'work', a: ['t', 0.68], b: ['b', 0.68], look: 'back' }] : [];
  if (narrow) return [down(1), down(2), down(3, 0.36), ...back, down(4), down(5)];
  return [down(1), across(2), down(3, 0.36), ...back, across(4), down(5), ...checks.map((c): Edge => ({ from: 'review', to: c.id, a: ['b', 0.5], b: ['t', 0.5], look: 'hang' }))];
}

// The column of a narrow frame.
const columnOf = (room: number): number => Math.min(380, Math.max(240, room - 24));

export function widthsOf(checks: readonly CheckNode[], narrow: boolean, room: number): Record<string, number> {
  const column = columnOf(room);
  const stages = Object.fromEntries(STAGES.map((s) => [s, narrow ? column : s === 'work' || s === 'review' ? MIDDLE : SIDE]));
  const columns = Math.min(5, checks.length);
  const mini = narrow ? (column - 28) / 2 : (WHOLE - (columns - 1) * 10) / columns;
  return { ...stages, ...Object.fromEntries(checks.map((c) => [c.id, mini])) };
}

export function placesOf(checks: readonly CheckNode[], heights: Record<string, number>, narrow: boolean, room: number): Record<string, Box> {
  const widths = widthsOf(checks, narrow, room);
  const h = (id: string): number => heights[id] ?? 0;
  const out: Record<string, Box> = {};
  const put = (id: string, x: number, y: number): void => {
    out[id] = { x, y, w: widths[id] as number, h: h(id) };
  };
  // Rows of checks, from `top` down; answers where the next card may begin.
  const grid = (columns: number, gap: number, top: number): number => {
    let y = top;
    for (let i = 0; i < checks.length; i += columns) {
      const row = checks.slice(i, i + columns);
      row.forEach((c, n) => put(c.id, n * ((widths[c.id] as number) + gap), y));
      y += Math.max(...row.map((c) => h(c.id))) + 10;
    }
    return y;
  };
  if (narrow) {
    let y = 0;
    for (const stage of STAGES) {
      put(stage, 0, y);
      y += h(stage) + 40;
      // Two beside each other, with the way down to the next stage between them.
      if (stage === 'review' && checks.length > 0) y = grid(2, 28, y - 24) + 30;
    }
    return out;
  }
  const middle = SIDE + GAP;
  const right = middle + MIDDLE + GAP;
  const below = Math.max(h('work'), 120) + 62;
  const span = Math.max(below + h('review'), h('draft') + 46 + h('check'), h('delivery') + 46 + h('merge'));
  put('draft', 0, 0);
  put('check', 0, span - h('check'));
  put('work', middle, 0);
  put('review', middle, below);
  put('delivery', right, 0);
  put('merge', right, span - h('merge'));
  if (checks.length > 0) grid(Math.min(5, checks.length), 10, span + 56);
  return out;
}

const pointOn = (box: Box, [side, along]: [Side, number]): Point => {
  if (side === 'l') return [box.x, box.y + box.h * along];
  if (side === 'r') return [box.x + box.w, box.y + box.h * along];
  return [box.x + box.w * along, side === 't' ? box.y : box.y + box.h];
};

// Straight pieces with rounded corners.
function rounded(points: Point[], radius = 18): string {
  return points
    .map(([x, y], i) => {
      const before = points[i - 1];
      const after = points[i + 1];
      if (!before) return `M${x} ${y}`;
      if (!after) return `L${x} ${y}`;
      const [a, b] = [Math.hypot(x - before[0], y - before[1]), Math.hypot(after[0] - x, after[1] - y)];
      const r = Math.min(radius, a / 2, b / 2);
      const toward = ([px, py]: Point, length: number): string => (length === 0 ? `${x} ${y}` : `${x + ((px - x) / length) * r} ${y + ((py - y) / length) * r}`);
      return `L${toward(before, a)}Q${x} ${y} ${toward(after, b)}`;
    })
    .join('');
}

export function wiresOf(edges: readonly Edge[], boxes: Record<string, Box>): Wire[] {
  return edges.flatMap((edge) => {
    const [from, to] = [boxes[edge.from], boxes[edge.to]];
    if (!from || !to) return [];
    const start = pointOn(from, edge.a);
    const end = pointOn(to, edge.b);
    const sideways = edge.a[0] === 'l' || edge.a[0] === 'r';
    // What hangs under the review turns just above its card, below every card of a stage.
    const turn = sideways ? (start[0] + end[0]) / 2 : edge.look === 'hang' ? end[1] - 28 : (start[1] + end[1]) / 2;
    const corners: [Point, Point] = sideways ? [[turn, start[1]], [turn, end[1]]] : [[start[0], turn], [end[0], turn]];
    const mid: Point = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
    return [{ ...edge, start, end, mid, d: rounded([start, ...corners, end]) }];
  });
}

export function boundsOf(boxes: Record<string, Box>): Box {
  const all = Object.values(boxes);
  const [x, y] = [Math.min(...all.map((b) => b.x)), Math.min(...all.map((b) => b.y))];
  return { x, y, w: Math.max(...all.map((b) => b.x + b.w)) - x, h: Math.max(...all.map((b) => b.y + b.h)) - y };
}

const scale = (k: number): number => Math.min(1.6, Math.max(0.35, k));

// The whole picture in the middle of the frame, clear of what floats at its foot.
export function fitted(all: Box, frame: Frame, top = 24, foot = 74): Camera {
  const k = scale(Math.min(1.12, (frame.w - 48) / all.w, (frame.h - top - foot) / all.h));
  return { k, x: (frame.w - all.w * k) / 2 - all.x * k, y: top + Math.max(0, (frame.h - top - foot - all.h * k) / 2) - all.y * k };
}

// What is under the point stays under it.
export function zoomedAbout(camera: Camera, factor: number, [px, py]: Point): Camera {
  const k = scale(camera.k * factor);
  return { k, x: px - ((px - camera.x) / camera.k) * k, y: py - ((py - camera.y) / camera.k) * k };
}

export const centredOn = (box: Box, frame: Frame, k = 1.2): Camera => ({ k, x: frame.w / 2 - (box.x + box.w / 2) * k, y: frame.h / 2 - 20 - (box.y + box.h / 2) * k });
