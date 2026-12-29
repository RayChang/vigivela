// Shared pieces: icons, the canvas with its cards and lines, small parts.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  draft: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h4" /></>,
  eyes: <><path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" /><path d="m9 11.8 2.2 2.200L15.2 10" /></>,
  code: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" /></>,
  check: <><path d="M10 6h10M10 12h10M10 18h10" /><path d="m3.5 6 1.3 1.300L7.3 5M3.5 12l1.3 1.300L7.3 11M3.5 18l1.3 1.300L7.3 17" /></>,
  send: <><path d="M12 15V4M8 8l4-4 4 4" /><path d="M4 14v5h16v-5" /></>,
  merge: <><circle cx="6.5" cy="5.5" r="2.5" /><circle cx="6.5" cy="18.5" r="2.5" /><circle cx="17.5" cy="14" r="2.5" /><path d="M6.5 8v8M6.5 8c0 4 4 6 8.5 6" /></>,
  alert: <><path d="M12 3.6 21 19.4H3z" /><path d="M12 10v4M12 16.9v.1" /></>, folder: <path d="M3 6.500h6l2 2.500h10v10H3z" />,
  bolt: <path d="M13 3 5 13.500h6L10 21l9-11h-6.500z" fill="currentColor" stroke="none" />,
  hand: <><path d="M12 7v6" /><path d="M12 17v.2" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z" /><path d="M10 20.500h4" /></>,
  grid: <><rect x="4" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" /><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" /><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" /></>,
  plus: <path d="M12 5v14M5 12h14" />, minus: <path d="M5 12h14" />, x: <path d="m6 6 12 12M18 6 6 18" />,
  ok: <path d="m5 12.5 4.5 4.500L19 7.5" />, arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  moon: <path d="M20 14.500A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.500z" />,
  side: <><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M9.5 4.500v15" /></>,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />, aim: <><circle cx="12" cy="12" r="6" /><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /></>,
  trash: <><path d="M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13" /></>, open: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v6H4V6h6" /></>,
  chart: <path d="M5 20V11M12 20V4M19 20v-6" />, clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.500V12l3 2" /></>,
  copy: <><rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.500v-4h-11v11h4" /></>, key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.5-8.500M16 7l3 3" /></>,
  up: <path d="M12 19V5M6 11l6-6 6 6" />, next: <path d="m9 5 7 7-7 7" />,
  docs: <><path d="M4 5.500c3-1.3 5.5-1 8 .5 2.5-1.5 5-1.8 8-.5V19c-3-1.3-5.5-1-8 .5-2.5-1.5-5-1.8-8-.5z" /><path d="M12 6v13.5" /></>, people: <><circle cx="9" cy="8.5" r="3.5" /><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M16 5.500a3.5 3.5 0 0 1 0 6.500M17.5 14.500c2.3.700 3.5 2.5 3.5 5.5" /></>, flask: <path d="M9.5 3.500h5M10.5 3.500V10L5 19.500h14L13.5 10V3.500M8 15h8" />,
};
export const Icon = ({ n, s = 18 }: { n: string; s?: number }) => <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={n === 'hand' || n === 'ok' ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{PATHS[n]}</svg>;
/** The marks of the places a repository can lie at, from Simple Icons (CC0). */
const MARKS: Record<string, string> = { github: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12', gitlab: 'm23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z', bitbucket: 'M.778 1.213a.768.768 0 00-.768.892l3.263 19.81c.084.5.515.868 1.022.873H19.95a.772.772 0 00.77-.646l3.27-20.03a.768.768 0 00-.768-.891zM14.52 15.53H9.522L8.17 8.466h7.561z', git: 'M13.09 23.549a1.54 1.54 0 0 1-2.18 0L.451 13.089a1.54 1.54 0 0 1 0-2.179l7.191-7.19 2.733 2.733a1.85 1.85 0 0 0 .964 2.326v6.66a1.849 1.849 0 1 0 1.54 0V8.957l2.508 2.508a1.85 1.85 0 1 0 1.09-1.09l-2.634-2.634a1.85 1.85 0 0 0-2.378-2.377L8.73 2.63 10.91.451a1.54 1.54 0 0 1 2.179 0l10.459 10.46a1.54 1.54 0 0 1 0 2.179z' };
export const PLACES: Record<string, string> = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket', git: 'Git' };
export const Mark = ({ n, s = 16 }: { n: string; s?: number }) => <svg className={`mark ${n}`} width={s} height={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d={MARKS[n]} /></svg>;
export const Spin = ({ s = 16 }: { s?: number }) => <svg className="spin" width={s} height={s} viewBox="0 0 16 16" aria-hidden="true">{Array.from({ length: 8 }, (_, i) => <rect key={i} x="7.2" y="1" width="1.6" height="4" rx=".8" fill="currentColor" opacity={0.15 + i * 0.11} transform={`rotate(${i * 45} 8 8)`} />)}</svg>;

export type Look = 'done' | 'run' | 'wait' | 'next' | 'bad' | 'off';
export const Chip = ({ children, tone }: { children: ReactNode; tone?: string }) => <span className={`chip ${tone ?? ''}`}>{children}</span>;

/** One card on the canvas: a tinted head with an icon, a body, chips. */
export function Card({ look, icon, title, status, children, chips, onOpen, picked, className = '', label, quiet }: { look: Look; icon: string; title: ReactNode; status?: ReactNode; children?: ReactNode; chips?: ReactNode; onOpen?: () => void; picked?: boolean; className?: string; label?: string; quiet?: boolean }) {
  return <article className={`card ${look} ${picked ? 'picked' : ''} ${className}`}>
    {look === 'wait' && <span className="halo" aria-hidden="true" />}
    {look === 'run' && !quiet && <span className="beam" aria-hidden="true" />}
    <div className="card-in">
      <div className="card-head"><span className="tile"><Icon n={icon} /></span><b className="grow">{onOpen ? <button type="button" className="card-open" aria-pressed={picked} aria-label={label} onClick={onOpen}>{title}</button> : title}</b><span className="card-status">{look === 'run' && !quiet && <Spin s={14} />}{status}</span></div>
      {children && <div className="card-body">{children}</div>}
      {chips && <div className="chips">{chips}</div>}
    </div>
  </article>;
}

/** The six steps of an order in one line; a light runs to the step it is at. */
export const Rail = ({ steps, at, k }: { steps: string[]; at: number; k: 'wait' | 'run' | 'ok' | 'bad' | 'off' }) => <ol className="rail6">{steps.map((s, i) => { const x = k === 'ok' || i < at ? 'on' : i === at ? k : 'to'; return <li key={s} className={x} aria-current={i === at ? 'step' : undefined}>{i > 0 && <i>{i === at && k === 'run' && <b />}</i>}<span>{x === 'run' ? <Spin s={13} /> : x === 'to' ? null : <Icon n={{ on: 'ok', wait: 'hand', bad: 'x', off: 'minus', ok: 'ok' }[x]} s={13} />}</span><small>{s}</small></li>; })}</ol>;

export type Pos = { x: number; y: number; w: number };
type Side = 't' | 'b' | 'l' | 'r';
export type Edge = { from: string; to: string; a: `${Side}${number}`; b: `${Side}${number}`; look: 'done' | 'live' | 'wait' | 'next' | 'back'; label?: string; mid?: number };
export type Graph = { nodes: { id: string; el: ReactNode }[]; edges: Edge[]; place: (h: Record<string, number>) => Record<string, Pos>; focus?: string };
type Pt = [number, number];
const round = (p: Pt[], r = 18) => p.map(([x, y], i) => {
  if (i === 0) return `M${x} ${y}`; if (i === p.length - 1) return `L${x} ${y}`;
  const [ax, ay] = p[i - 1]!; const [bx, by] = p[i + 1]!; const la = Math.hypot(x - ax, y - ay); const lb = Math.hypot(bx - x, by - y); const q = Math.min(r, la / 2, lb / 2) || 0.001;
  return `L${x + ((ax - x) / (la || 1)) * q} ${y + ((ay - y) / (la || 1)) * q}Q${x} ${y} ${x + ((bx - x) / (lb || 1)) * q} ${y + ((by - y) / (lb || 1)) * q}`;
}).join('');
const at = (p: Pos, h: number, s: string): Pt => { const t = Number(s.slice(1)); return s[0] === 'l' ? [p.x, p.y + h * t] : s[0] === 'r' ? [p.x + p.w, p.y + h * t] : [p.x + p.w * t, s[0] === 't' ? p.y : p.y + h]; };
function route(a: Pt, sa: string, b: Pt, sb: string, mid = 0.5): Pt[] {
  const H = (s: string) => s === 'l' || s === 'r'; const [x1, y1] = a; const [x2, y2] = b;
  if (H(sa) && H(sb)) { const m = x1 + (x2 - x1) * mid; return [a, [m, y1], [m, y2], b]; }
  if (!H(sa) && !H(sb)) { const m = y1 + (y2 - y1) * mid; return [a, [x1, m], [x2, m], b]; }
  return H(sa) ? [a, [x2, y1], b] : [a, [x1, y2], b];
}

export function Canvas({ build, tabs, note }: { build: (narrow: boolean) => Graph; tabs?: ReactNode; note?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const els = useRef(new Map<string, HTMLDivElement>()); const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 }); const [hs, setHs] = useState<Record<string, number>>({});
  const [cam, setCam] = useState<{ x: number; y: number; k: number } | null>(null); const [held, hold] = useState(false); const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const narrow = size.w > 0 && size.w < 720; const g = useMemo(() => build(narrow), [build, narrow]);
  const measure = () => setHs((old) => { const n: Record<string, number> = {}; els.current.forEach((e, k) => { n[k] = e.offsetHeight; }); return Object.keys(n).length === Object.keys(old).length && Object.keys(n).every((k) => n[k] === old[k]) ? old : n; });
  useLayoutEffect(() => { const el = box.current!; const ro = new ResizeObserver(() => { setSize({ w: el.clientWidth, h: el.clientHeight }); measure(); }); ro.observe(el); els.current.forEach((e) => ro.observe(e)); measure(); return () => ro.disconnect(); }, [g]);
  const ready = size.w > 0 && g.nodes.every((n) => hs[n.id] !== undefined); const pos = useMemo(() => g.place(hs), [g, hs]);
  const b = useMemo(() => { const v = g.nodes.filter((n) => pos[n.id]).map((n) => ({ ...pos[n.id]!, h: hs[n.id] ?? 0 })); return { x: Math.min(...v.map((p) => p.x)), y: Math.min(...v.map((p) => p.y)), r: Math.max(...v.map((p) => p.x + p.w)), b: Math.max(...v.map((p) => p.y + p.h)) }; }, [g, pos, hs]);
  const top = tabs ? 76 : 30; const foot = 74; const bw = b.r - b.x; const bh = b.b - b.y;
  const fit = (() => { const k = Math.max(0.5, Math.min(1.12, (size.w - 56) / bw, (size.h - top - foot) / bh)); return { k, x: (size.w - bw * k) / 2 - b.x * k, y: top + Math.max(0, (size.h - top - foot - bh * k) / 2) - b.y * k }; })();
  const c = narrow ? { k: 1, x: (size.w - bw) / 2 - b.x, y: (tabs ? 68 : 24) - b.y } : cam ?? fit;
  const zoom = (f: number) => { const k = Math.min(1.6, Math.max(0.4, c.k * f)); setCam({ k, x: size.w / 2 - ((size.w / 2 - c.x) / c.k) * k, y: size.h / 2 - ((size.h / 2 - c.y) / c.k) * k }); };
  const aim = () => { const p = g.focus ? pos[g.focus] : undefined; if (!p) return setCam(null); const k = 1.2; setCam({ k, x: size.w / 2 - (p.x + p.w / 2) * k, y: size.h / 2 - 20 - (p.y + (hs[g.focus!] ?? 0) / 2) * k }); };
  const lines = ready ? g.edges.filter((e) => pos[e.from] && pos[e.to]).map((e) => { const p = route(at(pos[e.from]!, hs[e.from]!, e.a), e.a[0]!, at(pos[e.to]!, hs[e.to]!, e.b), e.b[0]!, e.mid); const mid = p[1]!; const m2 = p[2] ?? p[1]!; return { ...e, d: round(p), end: p.at(-1)!, start: p[0]!, lx: (mid[0] + m2[0]) / 2, ly: (mid[1] + m2[1]) / 2 }; }) : [];
  return <div ref={box} className={`canvas ${held ? 'held' : ''} ${narrow ? 'narrow' : ''}`} style={narrow ? { height: bh + (tabs ? 68 : 24) + 28 } : undefined}
    onPointerDown={(e) => { if (narrow || (e.target as Element).closest('button,a,input,textarea,label,select,summary')) return; drag.current = { x: e.clientX, y: e.clientY, cx: c.x, cy: c.y }; hold(true); (e.currentTarget as Element).setPointerCapture(e.pointerId); }}
    onPointerMove={(e) => { const d = drag.current; if (d) setCam({ k: c.k, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y }); }} onPointerUp={() => { drag.current = null; hold(false); }} onPointerCancel={() => { drag.current = null; hold(false); }}>
    <div className={`world ${ready ? 'ready' : ''}`} style={{ transform: `translate(${c.x}px,${c.y}px) scale(${c.k})` }}>
      <svg className="lines" aria-hidden="true">
        {lines.map((l, i) => <g key={`${l.from}-${l.to}-${l.look}`} className={`line ${l.look}`} style={{ '--i': i } as CSSProperties}>
          <path d={l.d} className="base" pathLength={l.look === 'done' ? 1 : undefined} />
          {(l.look === 'live' || l.look === 'wait') && <path d={l.d} className="flow" />}
          {l.look === 'live' && [0, 1, 2].map((n) => <circle key={`${n}${l.d}`} r="3.6" className="mover"><animateMotion dur="2.400s" begin={`${-n * 0.8}s`} repeatCount="indefinite" path={l.d} /></circle>)}
          <circle cx={l.start[0]} cy={l.start[1]} r="4.5" className="port" /><circle cx={l.end[0]} cy={l.end[1]} r="4.5" className="port" />
          {l.label && <foreignObject x={l.lx - 60} y={l.ly - 13} width="120" height="26"><span className="line-label">{l.label}</span></foreignObject>}
        </g>)}
      </svg>
      {g.nodes.map((n, i) => { const p = pos[n.id] ?? { x: 0, y: 0, w: 240 }; return <div key={n.id} ref={(e) => { if (e) els.current.set(n.id, e); else els.current.delete(n.id); }} className="spot" style={{ width: p.w, transform: `translate(${p.x}px,${p.y}px)` }}><div className="pop" style={{ '--i': i } as CSSProperties}>{n.el}</div></div>; })}
    </div>
    {tabs && <div className="canvas-tabs">{tabs}</div>}
    {!narrow && <div className="bar" role="toolbar" aria-label="畫布"><button type="button" aria-label="縮小" onClick={() => zoom(1 / 1.2)}><Icon n="minus" s={16} /></button><span className="num zoom">{Math.round(c.k * 100)}%</span><button type="button" aria-label="放大" onClick={() => zoom(1.2)}><Icon n="plus" s={16} /></button><i /><button type="button" onClick={() => setCam(null)}><Icon n="fit" s={16} />看全圖</button>{g.focus && <button type="button" onClick={aim}><Icon n="aim" s={16} />目前步驟</button>}{note && <><i />{note}</>}</div>}
  </div>;
}

export const Panel = ({ title, right, children, className = '' }: { title: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) => <section className={`panel ${className}`}><header><h2>{title}</h2><div>{right}</div></header><div className="panel-in">{children}</div></section>;

/** A number that counts up when it first shows. */
export function Count({ to, show }: { to: number; show: (n: number) => string }) {
  const [v, set] = useState(() => (matchMedia('(prefers-reduced-motion:reduce)').matches ? to : 0));
  useEffect(() => { if (v === to) return; const t0 = performance.now(); let f = 0; const tick = (t: number) => { const p = Math.min(1, (t - t0) / 900); set(to * (1 - (1 - p) ** 3)); if (p < 1) f = requestAnimationFrame(tick); else set(to); }; f = requestAnimationFrame(tick); return () => cancelAnimationFrame(f); }, [to]);
  return <>{show(v)}</>;
}
