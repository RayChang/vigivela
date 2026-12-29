// The six stages as cards on a dotted ground, joined by lines, with the checks under the review. A picture: it can be
// dragged and zoomed, and nothing on it can be moved or wired. A narrow frame shows one column that does not move.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type FocusEvent, type PointerEvent, type ReactNode } from 'react';
import { STAGES, type OrderPage, type Stage, type StageView } from '../../core/page-views.ts';
import { AGENTS, Icon, Spin, type IconName } from '../parts.tsx';
import type { Language, Words } from '../words.ts';
import { ORDER_WORDS, type OrderWords } from '../words/order.ts';
import { durationSaid, STAGE_NAMES, STAGE_STATE_NAMES, standing } from '../words/standing.ts';
import { Lasting } from './bits.tsx';
import { atStage, boundsOf, centredOn, checksOf, edgesOf, fitted, NARROW_BELOW, placesOf, widthsOf, wiresOf, zoomedAbout, type Camera, type CheckNode, type EdgeLook, type Frame } from './canvas-map.ts';

const ICONS: Record<Stage, IconName> = { draft: 'draft', check: 'eyes', work: 'code', review: 'list', delivery: 'send', merge: 'merge' };
// So far a pointer moves before it drags the picture; less is a click.
const DRAG_FROM = 5;
// Lines without dashes, which draw themselves.
const DRAWN: readonly EdgeLook[] = ['done', 'live', 'wait'];
// Dots that follow each other on a line, and on one that leads to the owner.
const MOTES = [0, 1, 2];
const RESULT_ICONS: Record<CheckNode['result'], IconName> = { pass: 'ok', fail: 'x', unverified: 'alert', pending: 'minus' };

interface Said {
  page: OrderPage;
  words: Words;
  language: Language;
}

// Its turn has come, and nobody is at work on it yet.
const toBegin = (stage: StageView, page: OrderPage): boolean => stage.state === 'working' && page.workingSince === null;

export function stateSaid(stage: StageView, { page, words, language }: Said): string {
  if (stage.state === 'stopped') return words.stands[page.row.stands];
  if (toBegin(stage, page)) return ORDER_WORDS[language].queuedState;
  return STAGE_STATE_NAMES[stage.state][language];
}

function lineOf(stage: StageView, { page, language }: Said, own: OrderWords): string {
  const { row, status } = page;
  const { state } = stage;
  if (state === 'skipped') return own.skipped;
  if (toBegin(stage, page)) return own.queued;
  if (state === 'stopped' && !(stage.stage === 'review' && row.reviewed)) return own.endedHere;
  if (state === 'waiting' || state === 'paused') {
    const why = standing(row, language);
    return why === null ? own.line[stage.stage].now : why.charAt(0).toUpperCase() + why.slice(1);
  }
  if (stage.stage === 'review' && row.reviewed && state !== 'working') return (state === 'next' ? own.reviewedBefore : own.reviewed)(row.reviewed.passed, row.reviewed.total);
  if (stage.stage === 'work' && state === 'working') {
    const call = page.calls.findLast((c) => c.role === 'worker' && c.endedAt === null);
    if (call) return `${AGENTS[call.executor] ?? call.executor} · ${own.line.work.now}`;
  }
  if (stage.stage === 'merge' && state === 'done' && status.place) return `${own.line.merge.done} (${status.place.mainLine})`;
  return own.line[stage.stage][state === 'working' ? 'now' : state === 'done' ? 'done' : 'next'];
}

function StageCard({ stage, picked, here, arrived, onPick, ...said }: Said & { stage: StageView; picked: boolean; here: boolean; arrived: boolean; onPick: () => void }): ReactNode {
  const { page, language } = said;
  const own = ORDER_WORDS[language];
  const name = STAGE_NAMES[stage.stage][language];
  const state = stateSaid(stage, said);
  const running = here && stage.state === 'working' ? page.workingSince : null;
  const look = stage.state === 'stopped' ? (page.row.stands === 'failed' ? 'bad' : 'off') : toBegin(stage, page) ? 'paused' : stage.state;
  const icon: IconName = stage.state === 'waiting' ? 'hand' : ICONS[stage.stage];
  const points = stage.stage === 'draft' ? (page.status.workOrder?.criteria.length ?? 0) : 0;
  const long = stage.workedMs > 999 || running !== null;
  return (
    <article className={`stage-card ${look} ${picked ? 'picked' : ''} ${arrived ? 'arrived' : ''}`}>
      <div className="stage-head">
        <span className="stage-tile"><Icon name={icon} /></span>
        <h2><button type="button" aria-pressed={picked} aria-current={here ? 'step' : undefined} aria-label={`${name}, ${state}`} onClick={onPick}>{name}</button></h2>
        <span className="stage-state">
          {look === 'working' && <Spin />}
          {stage.state === 'done' && <Icon name="ok" size={13} />}
          {look === 'bad' && <Icon name="x" size={13} />}
          {state}
        </span>
      </div>
      <p>{lineOf(stage, said, own)}</p>
      {(long || stage.times > 1 || points > 0) && (
        <div className="stage-chips">
          {long && <span className="chip"><Icon name="clock" size={13} /><Lasting ms={stage.workedMs} from={running} language={language} /></span>}
          {stage.times > 1 && <span className="chip">{own.times(stage.times)}</span>}
          {points > 0 && <span className="chip">{own.points(points)}</span>}
        </div>
      )}
    </article>
  );
}

function CheckCard({ check, waits, language }: { check: CheckNode; waits: boolean; language: Language }): ReactNode {
  const own = ORDER_WORDS[language];
  const yours = waits && check.result === 'pending';
  const said = check.kind === 'check' ? own.results[check.result] : own.readerSaid(check.passed, check.total);
  return (
    <div className={`check-card ${yours ? 'yours' : check.result}`}>
      <span><Icon key={check.result} name={yours ? 'hand' : RESULT_ICONS[check.result]} size={14} /></span>
      <div>
        <b>{check.name ?? own[check.kind === 'owner' ? 'owner' : 'reader']}</b>
        <small>{yours ? `${said} · ${own.yourTry}` : check.kind !== 'check' && check.result !== 'pass' ? `${said} · ${own.results[check.result]}` : said}{check.durationMs !== null && ` · ${durationSaid(check.durationMs, language)}`}</small>
      </div>
    </div>
  );
}

export function Canvas({ page, words, language, picked, onPick }: Said & { picked: Stage; onPick: (stage: Stage) => void }): ReactNode {
  const own = ORDER_WORDS[language];
  const box = useRef<HTMLDivElement>(null);
  const spots = useRef(new Map<string, HTMLDivElement>());
  const [frame, setFrame] = useState<Frame>({ w: 0, h: 0 });
  const [heights, setHeights] = useState<Record<string, number>>({});
  // Null shows the whole picture, whatever the size of the frame.
  const [chosen, setChosen] = useState<Camera | null>(null);
  const [held, setHeld] = useState(false);
  const drag = useRef<{ x: number; y: number; from: Camera; moved: boolean } | null>(null);
  // A drag that ends on a card is no click on it.
  const dragged = useRef(false);

  const narrow = frame.w > 0 && frame.w < NARROW_BELOW;
  const checks = checksOf(page);
  const ids = [...STAGES, ...checks.map((c) => c.id)];
  const names = ids.join('\n');

  useLayoutEffect(() => {
    const measure = (): void => {
      const el = box.current;
      if (!el) return;
      setFrame((old) => (old.w === el.clientWidth && old.h === el.clientHeight ? old : { w: el.clientWidth, h: el.clientHeight }));
      setHeights((old) => {
        const now = Object.fromEntries([...spots.current].map(([id, spot]) => [id, spot.offsetHeight]));
        return Object.keys(now).length === Object.keys(old).length && Object.entries(now).every(([id, h]) => old[id] === h) ? old : now;
      });
    };
    const watch = new ResizeObserver(measure);
    for (const el of [box.current, ...spots.current.values()]) if (el) watch.observe(el);
    measure();
    return () => watch.disconnect();
  }, [names]);

  const ready = frame.w > 0 && ids.every((id) => heights[id] !== undefined);
  const widths = widthsOf(checks, narrow, frame.w);
  const places = placesOf(checks, heights, narrow, frame.w);
  const all = boundsOf(places);
  const camera: Camera = narrow ? { k: 1, x: (frame.w - all.w) / 2, y: 20 } : (chosen ?? fitted(all, frame));
  const wires = ready ? wiresOf(edgesOf(page, checks, narrow), places) : [];
  const here = atStage(page.stages);
  const sent = page.sentBack.byReview + page.sentBack.byOwner;
  // An order that moves on while it is looked at hands its light to the next card, once.
  const [stood, setStood] = useState(here);
  const [handed, setHanded] = useState<{ from: Stage; to: Stage } | null>(null);
  if (stood !== here) {
    setStood(here);
    setHanded({ from: stood, to: here });
  }
  const over = handed && wires.find((wire) => wire.from === handed.from && wire.to === handed.to);
  const zoom = (factor: number): void => setChosen(zoomedAbout(camera, factor, [frame.w / 2, frame.h / 2]));

  // The wheel scrolls the page; with ctrl or cmd held it zooms, which only a listener that is not passive may take.
  const wheel = useRef((_: WheelEvent): void => {});
  wheel.current = (event) => {
    if (narrow || !(event.ctrlKey || event.metaKey) || !box.current) return;
    event.preventDefault();
    const edge = box.current.getBoundingClientRect();
    setChosen(zoomedAbout(camera, Math.exp(-event.deltaY / 300), [event.clientX - edge.left, event.clientY - edge.top]));
  };
  useEffect(() => {
    const el = box.current;
    const turned = (event: WheelEvent): void => wheel.current(event);
    el?.addEventListener('wheel', turned, { passive: false });
    return () => el?.removeEventListener('wheel', turned);
  }, []);

  const down = (event: PointerEvent<HTMLDivElement>): void => {
    if (narrow || event.button !== 0 || (event.target as Element).closest('.canvas-bar')) return;
    drag.current = { x: event.clientX, y: event.clientY, from: camera, moved: false };
    dragged.current = false;
  };
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (!d) return;
    if (!d.moved) {
      if (Math.hypot(event.clientX - d.x, event.clientY - d.y) < DRAG_FROM) return;
      d.moved = true;
      setHeld(true);
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    setChosen({ k: d.from.k, x: d.from.x + event.clientX - d.x, y: d.from.y + event.clientY - d.y });
  };
  const drop = (): void => {
    dragged.current = drag.current?.moved ?? false;
    drag.current = null;
    setHeld(false);
  };
  // A card the keyboard reaches is brought into view.
  const reached = (id: string, event: FocusEvent): void => {
    const at = places[id];
    if (narrow || !at || !event.target.matches(':focus-visible')) return;
    const [left, top] = [camera.x + at.x * camera.k, camera.y + at.y * camera.k];
    if (left < 0 || top < 0 || left + at.w * camera.k > frame.w || top + at.h * camera.k > frame.h) setChosen(centredOn(at, frame, camera.k));
  };

  const spot = (id: string, i: number, child: ReactNode): ReactNode => (
    <div
      key={id}
      className="spot"
      style={{ width: widths[id], transform: `translate(${places[id]?.x ?? 0}px,${places[id]?.y ?? 0}px)` }}
      ref={(el) => {
        if (el) spots.current.set(id, el);
        return () => void spots.current.delete(id);
      }}
      onFocus={(event) => reached(id, event)}
    >
      <div className="pop" style={{ '--i': i } as CSSProperties}>{child}</div>
    </div>
  );

  return (
    <section
      ref={box}
      className={`order-canvas ${narrow ? 'column' : ''} ${held ? 'held' : ''}`}
      style={narrow && ready ? { height: all.h + 42 } : undefined}
      aria-label={own.canvas}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={drop}
      onPointerCancel={drop}
      onClickCapture={(event) => {
        // `detail` is 0 for a click by the keyboard.
        if (dragged.current && event.detail > 0) event.stopPropagation();
        dragged.current = false;
      }}
    >
      <div className={`world ${ready ? 'ready' : ''}`} style={{ transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.k})` }} onAnimationEnd={(event) => event.animationName === 'arrive' && setHanded(null)}>
        <svg className="wires" aria-hidden="true">
          {wires.map((wire) => (
            <g key={`${wire.from}-${wire.to}-${wire.look}`} className={`wire ${wire.look}`}>
              <path d={wire.d} className="base" pathLength={DRAWN.includes(wire.look) ? 1 : undefined} style={{ '--i': STAGES.indexOf(wire.to as Stage) } as CSSProperties} />
              <circle cx={wire.start[0]} cy={wire.start[1]} r="4" />
              <circle cx={wire.end[0]} cy={wire.end[1]} r="4" />
              {wire.look === 'back' && (
                <foreignObject x={wire.mid[0] - 70} y={wire.mid[1] - 13} width="140" height="26"><span className="wire-label">{own.sentBack(sent)}</span></foreignObject>
              )}
            </g>
          ))}
        </svg>
        {wires.map((wire) => {
          const at = { offsetPath: `path("${wire.d}")` };
          const id = `${wire.from}-${wire.to}-${wire.look}`;
          return (
            <Fragment key={id}>
              {(wire.look === 'live' || wire.look === 'wait') && MOTES.map((n) => <i key={n} className={`mote ${wire.look}`} style={{ ...at, '--n': n } as CSSProperties} />)}
            </Fragment>
          );
        })}
        {over && <i className="mote handed" style={{ offsetPath: `path("${over.d}")` }} />}
        {page.stages.map((stage, i) => spot(stage.stage, i, <StageCard stage={stage} picked={picked === stage.stage} here={here === stage.stage} arrived={handed?.to === stage.stage} onPick={() => onPick(stage.stage)} page={page} words={words} language={language} />))}
        {checks.map((check, i) => spot(check.id, 6 + i, <CheckCard check={check} waits={page.row.cause === 'judgment_pending'} language={language} />))}
      </div>
      {sent > 0 && <p className="sr">{own.sentBackWhy(page.sentBack.byReview, page.sentBack.byOwner)}</p>}
      {!narrow && (
        <div className="canvas-bar" role="toolbar" aria-label={own.tools}>
          <button type="button" aria-label={own.zoomOut} onClick={() => zoom(1 / 1.2)}><Icon name="minus" size={16} /></button>
          <span className="zoom">{Math.round(camera.k * 100)}%</span>
          <button type="button" aria-label={own.zoomIn} onClick={() => zoom(1.2)}><Icon name="plus" size={16} /></button>
          <i />
          <button type="button" onClick={() => setChosen(null)}><Icon name="fit" size={16} />{own.whole}</button>
          <button type="button" onClick={() => places[here] && setChosen(centredOn(places[here], frame))}><Icon name="aim" size={16} />{own.current}</button>
        </div>
      )}
    </section>
  );
}
