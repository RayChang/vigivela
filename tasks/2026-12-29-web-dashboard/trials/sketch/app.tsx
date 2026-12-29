import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlassTabs, GlassSlideToConfirm } from '@/components/liquid-glass';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogClose, GlassDialogFooter } from '@/components/liquid-glass/glass-dialog';
import { Canvas, Card, Chip, Count, Icon, Panel, Spin, type Edge, type Graph, type Look, type Pos } from './ui';
import { CHECKS, LABEL, NOW, PHASES, STAGES, STAGE_PHASE, WORDS, all, cost, days, detail, dur, key, kindOf, orders, sum, title, tw, usd, walk, wan, type Kind, type Order } from './model';

const waiting = orders.filter((o) => kindOf(o) === 'wait'); const running = orders.filter((o) => kindOf(o) === 'run'); const closed = orders.filter((o) => o.closed);
const hrefOf = (o: Order) => (key(o) === '0117HS' ? '#order-map' : key(o) === '0103ZH' ? '#order-dark' : `#order-${key(o)}`);
const Badge = ({ k }: { k: Kind }) => <span className={`badge ${k}`}>{k === 'run' ? <Spin s={13} /> : <Icon n={{ wait: 'hand', ok: 'ok', bad: 'x', off: 'minus' }[k]} s={13} />}{LABEL[k]}</span>;

/* ---------- the frame: side bar, head, main ---------- */
const PROJECTS = [{ id: 'project-a', path: '/home/you/project-a', n: orders.length, wait: 1, run: 1, dot: '#d1430a' }, { id: 'project-b', path: '/home/you/project-a/.worktrees/project-b', n: 1, wait: 0, run: 0, dot: '#7a5cff' }, { id: 'project-c', path: '/home/you/project-c', n: 0, wait: 0, run: 0, dot: '#0c9bb5' }];
type Proj = (typeof PROJECTS)[number];
function Frame({ here, trail, name, right, children, side, list, dark, setDark }: { here: string; trail?: { t: string; href: string }[]; name: string; right?: ReactNode; children: ReactNode; side?: ReactNode; list: Proj[]; dark: boolean; setDark: (v: boolean) => void }) {
  const [slim, setSlim] = useState(false); const [out, setOut] = useState(false);
  const item = (href: string, icon: string, t: string, on: boolean, extra?: ReactNode) => <a href={href} className={`nav ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined} title={slim ? t : undefined}><Icon n={icon} /><span>{t}</span>{extra}</a>;
  return <div className={`frame ${slim ? 'slim' : ''} ${out ? 'out' : ''}`}>
    <aside aria-label="選單">
      <div className="logo"><a href="#projects" aria-label="Vigivela，所有專案"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="8" fill="var(--ink)" /><path d="m7.5 9 6 11 5-9.5" fill="none" stroke="var(--panel)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="20.5" cy="7.5" r="2.4" fill="#ff6a1f" /></svg><b>Vigivela</b></a><button type="button" className="sq" aria-label={slim ? '展開選單' : '收合選單'} onClick={() => { setSlim(!slim); setOut(false); }}><Icon n="side" /></button></div>
      <nav>
        {item('#order-map', 'bell', '等你處理', here === 'wait', <em className="count">{waiting.length}</em>)}
        {item('#projects', 'grid', '所有專案', here === 'projects')}
        <p>專案</p>
        <div className="tree">{list.map((p) => <a key={p.id} href={p.id === 'project-a' ? '#project-a' : '#projects'} className={`nav ${here === p.id ? 'on' : ''}`} title={p.id}><i style={{ background: p.dot }} /><span>{p.id}</span>{p.wait > 0 && <em className="count">{p.wait}</em>}</a>)}</div>
        {item('#add', 'plus', '新增專案', here === 'add')}
      </nav>
      <div className="low"><button type="button" role="switch" aria-checked={dark} className="nav" onClick={() => setDark(!dark)}><Icon n="moon" /><span>深色模式</span><i className={`sw ${dark ? 'on' : ''}`} /></button><div className="svc"><i /><span>服務執行中<small>127.0.0.1:8485</small></span></div></div>
    </aside>
    <button type="button" className="shade" aria-label="關上選單" onClick={() => setOut(false)} />
    <div className="main">
      <header className="head"><button type="button" className="sq burger" aria-label="打開選單" onClick={() => { setSlim(false); setOut(true); }}><Icon n="side" /></button><nav aria-label="位置">{trail?.map((x) => <span key={x.t}><a href={x.href}>{x.t}</a><i>/</i></span>)}<b className="here">{name}</b></nav><div className="head-r"><span className="sync"><Icon n="ok" s={14} />已同步</span>{right}</div></header>
      <div className={`body ${side ? 'with' : ''}`}><main>{children}<p className="foot">草圖：重現 2026/12/28 20:28 的真實狀態，數字取自當時的紀錄。中文的訂單標題、問題和選項是照英文原文翻寫的。按鈕不會真的動到任何東西。</p></main>{side}</div>
    </div>
  </div>;
}

/* ---------- all projects ---------- */
function Projects(p: Shared) {
  const [gone, setGone] = useState<Proj | null>(PROJECTS[0]!); const [open, setOpen] = useState(() => new URLSearchParams(location.search).get('open') === 'remove');
  const drop = useCallback((id: string) => p.setList((l) => l.filter((x) => x.id !== id)), [p.setList]);
  const build = useCallback((narrow: boolean): Graph => {
    const w = narrow ? 326 : 460; const hot = p.list.filter((x) => x.wait);
    return {
      nodes: [
        { id: 'svc', el: <Card look="done" icon="bolt" title="Vigivela 服務" status="執行中">這台機器登記了 {p.list.length} 個專案</Card> },
        ...p.list.map((x) => ({ id: x.id, el: <Card look={x.wait ? 'wait' : x.run ? 'run' : 'off'} icon="folder" title={<a href={x.id === 'project-a' ? '#project-a' : '#projects'}>{x.id}</a>} status={x.wait ? `${x.wait} 張等你` : x.n ? '閒置' : '沒有訂單'} chips={<><Chip>{x.n ? `共 ${x.n} 張訂單` : '還沒有訂單'}</Chip>{x.run > 0 && <Chip tone="blue"><Spin s={12} />{x.run} 張進行中</Chip>}<button type="button" className="chip act" onClick={() => { setGone(x); setOpen(true); }}><Icon n="trash" s={14} />移除</button></>}><span className="path">{x.path}</span></Card> })),
        ...hot.map((x) => ({ id: `go-${x.id}`, el: <Next href="#order-map" big="回答 1 個問題" small={title(waiting[0]!)} go="去回答" /> })),
        { id: 'add', el: <a href="#add" className="plus"><span><Icon n="plus" /></span>新增專案</a> },
      ],
      edges: [...p.list.map((x): Edge => ({ from: 'svc', to: x.id, a: narrow ? 'b0.08' : 'r0.5', b: narrow ? 'l0.5' : 'l0.5', look: x.wait || x.run ? 'live' : 'done', mid: 0.5 })), ...hot.map((x): Edge => ({ from: x.id, to: `go-${x.id}`, a: narrow ? 'b0.5' : 'r0.5', b: narrow ? 't0.5' : 'l0.5', look: 'wait' })), { from: 'svc', to: 'add', a: narrow ? 'b0.08' : 'r0.5', b: 'l0.5', look: 'next' }],
      place: (h) => { const out: Record<string, Pos> = {}; if (narrow) { let y = 0; out.svc = { x: 0, y, w: w }; y += (h.svc ?? 0) + 28; for (const x of p.list) { out[x.id] = { x: 48, y, w: w - 48 }; y += (h[x.id] ?? 0) + 24; if (x.wait) { out[`go-${x.id}`] = { x: 48, y, w: w - 48 }; y += (h[`go-${x.id}`] ?? 0) + 28; } } out.add = { x: 48, y, w: w - 48 }; return out; }
        let y = 0; for (const x of p.list) { out[x.id] = { x: 340, y, w }; if (x.wait) out[`go-${x.id}`] = { x: 340 + w + 80, y: y + ((h[x.id] ?? 0) - (h[`go-${x.id}`] ?? 0)) / 2, w: 260 }; y += (h[x.id] ?? 0) + 40; } out.add = { x: 340, y, w: 200 }; out.svc = { x: 0, y: (y + (h.add ?? 0)) / 2 - (h.svc ?? 0) / 2, w: 250 }; return out; },
    };
  }, [p.list]);
  return <Frame {...p} here="projects" name="所有專案" right={<a href="#add" className="btn"><Icon n="plus" s={16} />新增專案</a>}>
    <Canvas build={build} tall />
    <GlassDialog open={open} onOpenChange={(v: boolean) => setOpen(v)} alert><GlassDialogContent className="w-[min(30rem,calc(100%-2rem))]"><GlassDialogTitle>移除 {gone?.id}？</GlassDialogTitle>
      <GlassDialogDescription>{gone?.n ? `${gone.n} 張訂單會一起清除，包括已結束的${gone.run + gone.wait ? `，以及還沒完成的 ${gone.run + gone.wait} 張（正在執行的會先停下）` : ''}。報告、用量和紀錄都會消失，無法復原。` : '這個專案沒有訂單，只會取消登記。'} 專案資料夾、程式碼和 GitHub 上的合併請求都不會動。</GlassDialogDescription>
      {gone?.n ? <GlassSlideToConfirm key={gone.id} className="w-full" fillClassName="bg-[#d92d3a] text-white" pendingLabel="清除中" successLabel="已移除" onConfirm={() => new Promise<void>((r) => setTimeout(r, 700)).then(() => { setTimeout(() => { setOpen(false); drop(gone.id); }, 600); })}>滑到底，永久移除</GlassSlideToConfirm> : null}
      <GlassDialogFooter><GlassDialogClose>取消</GlassDialogClose>{gone && !gone.n ? <GlassDialogClose variant="solid" onClick={() => drop(gone.id)}>移除</GlassDialogClose> : null}</GlassDialogFooter></GlassDialogContent></GlassDialog>
  </Frame>;
}
/** The one solid orange thing on a canvas: what the owner does next. */
const Next = ({ href, big, small, go }: { href: string; big: string; small: string; go: string }) => <a href={href} className="todo"><span className="sweep" aria-hidden="true" /><small>下一步</small><b>{big}</b><span className="todo-s">{small}</span><span className="todo-go">{go}<Icon n="arrow" s={16} /></span></a>;

/* ---------- one project ---------- */
function Project(p: Shared) {
  const [tab, setTab] = useState('now');
  const build = useCallback((narrow: boolean): Graph => {
    const A = waiting[0]!; const B = running[0]!; const wa = walk(A); const n = (k: Kind) => orders.filter((o) => kindOf(o) === k).length;
    return {
      focus: 'A',
      nodes: [
        { id: 'root', el: <Card look="done" icon="folder" title="project-a" chips={<><Chip>Claude Code</Chip><Chip>訂閱</Chip></>}>主線 develop，成果送成 GitHub 合併請求</Card> },
        { id: 'A', el: <Card look="wait" icon="hand" title={<a href="#order-map">{title(A)}</a>} status="等你" chips={<><Chip>停在執行</Chip><Chip><Icon n="clock" s={13} />{dur(wa.steps.at(-1)!.ms)}</Chip><Chip>{wan(A.total)} token</Chip></>}>執行到一半停下來，要你回答問題</Card> },
        { id: 'B', el: <Card look="run" icon="code" title={<a href="#order-dark">{title(B)}</a>} status="執行中" chips={<><Chip>第 2 次執行</Chip><Chip><Icon n="clock" s={13} />{dur(walk(B).steps.at(-1)!.ms)}</Chip><Chip>{wan(B.total)} token</Chip></>}>驗收退回 1 次，正在修正</Card> },
        { id: 'go', el: <Next href="#order-map" big="回答 1 個問題" small="選一個答案，它就會繼續" go="去回答" /> },
        { id: 'pr', el: <Card look="next" icon="merge" title="合併請求" status="還沒到">兩張同一組，都做好才一起送出，最後由你合併</Card> },
        { id: 'old', el: <Card look="off" icon="check" title="已結束" status={`${closed.length} 張`} chips={<><Chip tone="green">{n('ok')} 完成</Chip><Chip tone="red">{n('bad')} 失敗</Chip><Chip>{n('off')} 取消</Chip></>} /> },
      ],
      edges: [{ from: 'root', to: 'A', a: narrow ? 'b0.5' : 'r0.5', b: narrow ? 't0.5' : 'l0.5', look: 'live' }, { from: 'A', to: 'go', a: narrow ? 'b0.5' : 'r0.5', b: narrow ? 't0.5' : 'l0.5', look: 'wait' }, ...(narrow ? [] : [{ from: 'root', to: 'B', a: 'r0.5', b: 'l0.5', look: 'live' }, { from: 'root', to: 'old', a: 'b0.5', b: 't0.5', look: 'done' }, { from: 'go', to: 'pr', a: 'b0.5', b: 't0.5', look: 'next' }] as Edge[]), { from: 'B', to: 'pr', a: narrow ? 'b0.5' : 'r0.5', b: narrow ? 't0.5' : 'l0.5', look: 'next' }],
      place: (h) => { const H = (k: string) => h[k] ?? 0; if (narrow) { let y = 0; const out: Record<string, Pos> = {}; for (const [k, gap] of [['root', 36], ['A', 36], ['go', 28], ['B', 36], ['pr', 28], ['old', 0]] as const) { out[k] = { x: 0, y, w: 326 }; y += H(k) + gap; } return out; }
        const c = 320; const d = c + 370 + 84; const yb = Math.max(H('A'), H('go')) + 64; const end = yb + Math.max(H('B'), H('pr')); const yr = (Math.max(H('A'), H('go')) + yb + H('B')) / 2 - H('root') / 2 - 40; return { A: { x: c, y: (Math.max(H('A'), H('go')) - H('A')) / 2, w: 370 }, go: { x: d, y: 0, w: 270 }, B: { x: c, y: yb, w: 370 }, pr: { x: d, y: yb + (H('B') - H('pr')) / 2, w: 270 }, root: { x: 0, y: yr, w: 236 }, old: { x: 0, y: Math.max(end - H('old'), yr + H('root') + 40), w: 236 } }; },
    };
  }, []);
  return <Frame {...p} here="project-a" trail={[{ t: '專案', href: '#projects' }]} name="project-a" right={<a href="#order-map" className="btn hot"><Icon n="hand" s={16} />去回答</a>}>
    <div className="tabs-row"><GlassTabs aria-label="專案的頁面" value={tab} onValueChange={setTab} options={[{ value: 'now', label: '現在' }, { value: 'use', label: '用量與費用' }]} /></div>
    {tab === 'now' ? <><Canvas build={build} /><Figures /><Orders /></> : <Usage />}
  </Frame>;
}
const okN = closed.filter((o) => o.outcome === 'succeeded').length; const reviewed = closed.filter((o) => o.reviews.length > 0); const once = reviewed.filter((o) => o.reviews.length === 1).length; const total = all.fresh + all.out + all.read + all.write; const [lo, hi] = cost(all);
function Figures() {
  const seg = (['ok', 'bad', 'off', 'run', 'wait'] as Kind[]).map((k) => ({ k, n: orders.filter((o) => kindOf(o) === k).length })); const top = Math.max(...days.map((d) => d.t)); const r = okN / closed.length;
  return <div className="figs">
    <Panel title="訂單狀態"><p className="big num"><Count to={orders.length} show={(n) => String(Math.round(n))} /><small>張訂單</small></p><div className="seg">{seg.map((s) => <span key={s.k} className={s.k} style={{ flexGrow: s.n }} title={`${LABEL[s.k]} ${s.n}`} />)}</div><ul className="legend">{seg.map((s) => <li key={s.k}><i className={s.k} />{LABEL[s.k]}<b className="num">{s.n}</b></li>)}</ul></Panel>
    <Panel title="完成率"><div className="ring-row"><svg viewBox="0 0 120 120" width="112" height="112" role="img" aria-label={`完成率 ${Math.round(r * 100)}%`}><circle cx="60" cy="60" r="50" className="ring-bg" /><circle cx="60" cy="60" r="50" className="ring-on" pathLength="100" style={{ '--v': 100 - r * 100 } as React.CSSProperties} transform="rotate(-90 60 60)" /><text x="60" y="68" textAnchor="middle" className="ring-t num">{Math.round(r * 100)}%</text></svg><dl><div><dt>結束的訂單</dt><dd className="num">{okN} / {closed.length} 完成</dd></div><div><dt>一次就過驗收</dt><dd className="num">{once} / {reviewed.length}</dd></div></dl></div></Panel>
    <Panel title="每天的 token"><p className="big num"><Count to={total} show={wan} /></p><div className="spark">{days.map((d, i) => <div key={d.d} title={`${d.d}：${wan(d.t)}`}><span className="bar" style={{ height: `${(d.t / top) * 100}%`, '--i': i } as React.CSSProperties} /><small className="num">{d.d}</small></div>)}</div></Panel>
    <Panel title="換算費用"><p className="big num">US$<Count to={lo} show={(n) => n.toFixed(0)} />–<Count to={hi} show={(n) => n.toFixed(0)} /></p><p className="note">照 Claude Opus 5.6 的 API 牌價換算。你用的是訂閱，這不是帳單。</p><p className="note">平均每張完成的訂單 {usd([sum((o) => cost(o.tok)[0], closed.filter((o) => o.outcome === 'succeeded')) / okN, sum((o) => cost(o.tok)[1], closed.filter((o) => o.outcome === 'succeeded')) / okN])}</p></Panel>
  </div>;
}
function Orders() {
  const [f, setF] = useState('all'); const [find, setFind] = useState(''); const n = (k: Kind) => orders.filter((o) => kindOf(o) === k).length; const q = find.trim().toLowerCase();
  const shown = orders.filter((o) => (f === 'all' || kindOf(o) === f) && (o.req.toLowerCase().includes(q) || title(o).toLowerCase().includes(q)));
  return <Panel title="訂單" className="orders" right={<input id="find" type="search" placeholder="搜尋訂單" aria-label="搜尋訂單" value={find} onChange={(e) => setFind(e.target.value)} />}>
    <div className="scroll"><GlassTabs size="md" aria-label="依狀態篩選" value={f} onValueChange={setF} options={[{ value: 'all', label: `全部 ${orders.length}` }, ...(Object.keys(LABEL) as Kind[]).map((k) => ({ value: k, label: `${LABEL[k]} ${n(k)}` }))]} /></div>
    <ul>{shown.map((o) => { const k = kindOf(o); const w = walk(o); const r = o.reviews.at(-1); return <li key={o.id}><a href={hrefOf(o)} className={k}><Badge k={k} /><span className="o-t"><b>{title(o)}</b><small lang="en">{o.req}</small></span><span className="track" title={`停在${STAGES[w.at]}`} aria-label={`走到${STAGES[w.at]}`}>{STAGES.map((s, i) => <i key={s} className={k === 'ok' || i < w.at ? 'on' : i === w.at ? k : ''} />)}</span><span className="num dim">{r ? `驗收 ${r[3]}/${r[2]}` : '未驗收'}</span><span className="num dim">{wan(o.total)}</span><span className="num dim">{tw(o.created)}</span></a></li>; })}{shown.length === 0 && <li className="none">沒有符合的訂單</li>}</ul>
  </Panel>;
}
function Usage() {
  const top = 4e7; const ph = Object.entries(PHASES).map(([k, t]) => ({ t, v: sum((o) => o.phase[k] ?? 0) })); const max = Math.max(...ph.map((x) => x.v)); const all5 = ph.reduce((a, x) => a + x.v, 0); const heavy = orders.slice().sort((a, b) => b.total - a.total).slice(0, 5);
  return <div className="use">
    <Panel title="每天的 token 用量" right={<span className="key"><i />claude-opus-5-6</span>}><div className="cols">{[0, 1, 2, 3, 4].map((g) => <span key={g} className="grid" style={{ bottom: `${g * 25}%` }}><em className="num">{g ? `${g},000 萬` : '0'}</em></span>)}<div>{days.map((d, i) => <span key={d.d} title={`${d.d}：${wan(d.t)}`}><b className="num" style={{ bottom: `calc(${(d.t / top) * 100}% + 4px)` }}>{wan(d.t)}</b><i className="bar" style={{ height: `${(d.t / top) * 100}%`, '--i': i } as React.CSSProperties} /></span>)}</div></div><div className="cols-x">{days.map((d) => <span key={d.d} className="num">{d.d}</span>)}</div><p className="note">目前只用過一個模型。有第二個時，每根柱子會分色疊起來。</p></Panel>
    <Panel title="token 花在哪個步驟"><ul className="rows">{ph.map((x, i) => <li key={x.t}><span>{x.t}</span><span className="rail"><i className="barx" style={{ width: `${(x.v / max) * 100}%`, '--i': i } as React.CSSProperties} /></span><b className="num">{wan(x.v)}</b><small className="num">{Math.round((x.v / all5) * 100)}%</small></li>)}</ul></Panel>
    <Panel title="各模型的用量與換算費用" className="wide"><div className="scroll"><table><thead><tr>{['模型', '新輸入', '輸出', '快取讀取', '快取寫入', '換算費用'].map((x) => <th key={x}>{x}</th>)}</tr></thead><tbody><tr>{['claude-opus-5-6', wan(all.fresh), wan(all.out), wan(all.read), wan(all.write), usd(cost(all))].map((x, i) => <td key={i} className="num">{x}</td>)}</tr></tbody></table></div><p className="note">快取寫入有兩種價格（保留 5 分鐘或 1 小時），現有紀錄沒有分，所以費用是一個範圍。這是照牌價換算，不是帳單。</p></Panel>
    <Panel title="用最多的 5 張訂單" className="wide"><ul className="rows long">{heavy.map((o, i) => <li key={o.id}><a href={hrefOf(o)}>{title(o)}</a><span className="rail"><i className="barx" style={{ width: `${(o.total / heavy[0]!.total) * 100}%`, '--i': i } as React.CSSProperties} /></span><b className="num">{wan(o.total)}</b><small className="num">{usd(cost(o.tok))}</small></li>)}</ul></Panel>
  </div>;
}

/* ---------- one order ---------- */
type Ask = 'answer' | 'approve' | 'judge' | 'take' | 'merge' | 'decide' | 'login';
const ASKS: Record<Ask, { at: number; tab: string; next: string; why: string; who: string }> = {
  answer: { at: 2, tab: '回答問題', next: '選一個答案', why: '「unit」這項檢查過不了，原因是 Bun 的版本，和這次的改動無關：服務用 1.4.5，專案固定用 1.3.11。', who: '送出後 Claude Code 會接著做，你不用再做別的。' },
  approve: { at: 1, tab: '批准訂單', next: '看過訂單，讓它開始', why: '訂單寫好了，另一個 AI 也核對過。開始前要你點頭。', who: '批准後 Claude Code 就開始做，你不用再做別的。' },
  judge: { at: 3, tab: '親自試', next: '試一下，說它對不對', why: '其他項目都過了，剩這一項只有你能判斷。', who: '你說對，就繼續交付；說不對，就退回修正。' },
  take: { at: 4, tab: '收下成果', next: '把成果收進主線', why: '全部驗收通過，成果放在一個分支上等你。', who: '收下後訂單就結束。' },
  merge: { at: 5, tab: '合併', next: '到 GitHub 合併', why: '合併請求已經開好，檢查都過了。', who: '合併後這裡會自己結束，不用回來按。' },
  decide: { at: 3, tab: '決定怎麼繼續', next: '決定怎麼繼續', why: '驗收三次都沒全過，所以先停下來，沒有再花 token。', who: '選好後它會照著走。' },
  login: { at: 2, tab: '重新登入', next: '在終端機重新登入', why: 'Claude Code 的登入過期了。登入只能在終端機做。', who: '登入後訂單會自己繼續，不用回來按。' },
};
const PICKS: Partial<Record<Ask, [string, string, boolean?][]>> = {
  answer: [['改用 Bun 1.3.11 跑檢查，再繼續', '和專案自己的 CI 一樣，不改任何檔案', true], ['這次放行，接受這一項沒過', '其他 16 項都通過了'], ['用 1.4.5 重新產生那個檔案', 'AI 不建議：專案自己的 CI 可能會過不了']],
  decide: [['再試一次，並加上我的說明', '多給它一次機會', true], ['照現在的樣子收下', '接受沒過的項目'], ['取消這張訂單', '程式碼不會動']],
};
const secs = (n: number) => new Promise((r) => setTimeout(r, n));

type Live = { at: number; look: 'wait' | 'run' | 'end'; ticks: number | null };
function OrderPage({ o, ...p }: Shared & { o: Order }) {
  const w = useMemo(() => walk(o), [o]); const k0 = kindOf(o); const [ask, setAsk] = useState<Ask>('answer'); const [live, setLive] = useState<Live>({ at: w.at, look: o.closed ? 'end' : k0 === 'wait' ? 'wait' : 'run', ticks: null }); const [demo, setDemo] = useState(false); const [sel, setSel] = useState<number | null>(null);
  const checks = CHECKS[key(o)]; const k: Kind = live.look === 'wait' ? 'wait' : live.look === 'run' ? 'run' : k0; const real = !demo && ask === 'answer';
  const change = (a: Ask) => { setAsk(a); setDemo(false); setSel(null); setLive({ at: ASKS[a].at, look: 'wait', ticks: ASKS[a].at > 3 ? 9 : null }); };
  const play = async () => { setDemo(true); setSel(null); setLive({ at: 2, look: 'run', ticks: null }); await secs(3200); setLive({ at: 3, look: 'run', ticks: 0 }); for (let i = 1; i <= 5; i++) { await secs(700); setLive({ at: 3, look: 'run', ticks: i }); } await secs(700); setLive({ at: 4, look: 'run', ticks: 9 }); await secs(2200); setAsk('merge'); setLive({ at: 5, look: 'wait', ticks: 9 }); };
  const build = useCallback((narrow: boolean): Graph => {
    const okEnd = live.look === 'end' && k0 === 'ok'; const look = (i: number): Look => (okEnd ? 'done' : i < live.at ? 'done' : i > live.at ? 'next' : live.look === 'end' ? (k0 === 'bad' ? 'bad' : 'off') : live.look);
    const st = (i: number) => ({ done: '完成', run: '進行中', wait: '等你', next: '還沒到', bad: '失敗', off: '已取消' })[look(i)]; const fresh = ask === 'approve' && live.look === 'wait'; const t = (i: number) => (w.per[i]!.ms > 999 && !(fresh && i > 1) ? <Chip><Icon n="clock" s={13} />{dur(w.per[i]!.ms)}</Chip> : null); const r = o.reviews.at(-1); const passed = live.ticks !== null;
    const say: ReactNode[] = [
      '把你的需求寫成訂單，列出怎麼算做好',
      w.per[1]!.n > 1 ? `另一個 AI 看過 ${w.per[1]!.n} 遍後同意` : '另一個 AI 看過，沒有異議',
      look(2) === 'wait' ? (ask === 'login' ? '登入過期，先停在這裡' : `第 ${w.per[2]!.n} 次做到一半，停下來問你`) : look(2) === 'run' ? `Claude Code 正在做第 ${w.per[2]!.n} 次` : look(2) === 'next' ? '由 Claude Code 動手做' : `Claude Code 做了 ${w.per[2]!.n} 次`,
      passed && live.ticks! >= 5 ? '17 項全部通過' : look(3) === 'run' && passed ? '逐項檢查成果' : look(3) === 'wait' ? (ask === 'judge' ? '有一項要你親自試' : '三次都沒全過，先停下來') : r && live.look === 'end' ? `${r[3]} / ${r[2]} 項通過${w.back ? `，退回過 ${w.back} 次` : ''}` : r && !fresh ? `上次 ${r[3]} / ${r[2]} 項通過${w.back ? '，已退回修正' : ''}` : '跑專案的檢查，再由另一個 AI 讀成果',
      look(4) === 'wait' ? '成果在分支上等你收下' : o.pr && okEnd ? `合併請求 #${o.pr.split('/').pop()}` : '把成果送成 GitHub 合併請求',
      look(5) === 'wait' ? '合併請求 #12 等你按下合併' : okEnd ? '已合併進主線' : '最後由你按下合併',
    ];
    const icons = ['draft', 'eyes', 'code', 'check', 'send', 'merge'];
    const show = checks && !narrow && !fresh ? checks : []; const tick = (i: number, ok: boolean) => (live.ticks === null ? (ok ? 'ok' : 'bad') : live.ticks > i ? 'ok' : live.ticks === i ? 'run' : 'idle');
    const E = (from: number, to: number, a: Edge['a'], b: Edge['b']): Edge => ({ from: `s${from}`, to: `s${to}`, a, b, look: okEnd || to < live.at ? 'done' : to === live.at ? (live.look === 'run' ? 'live' : live.look === 'wait' ? 'wait' : 'done') : 'next' });
    return {
      focus: `s${live.at}`,
      nodes: [...STAGES.map((s, i) => ({ id: `s${i}`, el: <Card look={look(i)} icon={look(i) === 'wait' ? 'hand' : icons[i]!} title={s} label={`${s}，${st(i)}`} status={st(i)} picked={sel === i} onOpen={() => setSel(i === live.at && live.look === 'wait' ? null : i)} chips={<>{t(i)}{i === 0 && r && <Chip>{r[2]} 項驗收條件</Chip>}{i === 2 && <Chip>{o.phase.execution && !fresh ? `${wan((o.phase.execution ?? 0) + (o.phase.retry ?? 0))} token` : 'Claude Code'}</Chip>}{look(i) === 'wait' && <Chip tone="hot">下一步：{ASKS[ask].next}</Chip>}</>}>{say[i]}</Card> })), ...show.map((c, i) => ({ id: `c${i}`, el: <div className={`mini ${tick(i, c.ok)}`}><span>{tick(i, c.ok) === 'run' ? <Spin s={14} /> : <Icon n={{ ok: 'ok', bad: 'x', idle: 'minus' }[tick(i, c.ok) as 'ok' | 'bad' | 'idle']} s={14} />}</span><div><b>{c.name}</b><small>{c.what}，{c.time}</small></div></div> }))],
      edges: narrow ? [0, 1, 2, 3, 4].map((i) => E(i, i + 1, 'b0.5', 't0.5')) : [E(0, 1, 'b0.5', 't0.5'), E(1, 2, 'r0.5', 'l0.5'), E(2, 3, 'b0.36', 't0.36'), ...(w.back && !passed && !fresh ? [{ from: 's3', to: 's2', a: 't0.68', b: 'b0.68', look: 'back', label: `退回 ${w.back} 次` } as Edge] : []), E(3, 4, 'r0.5', 'l0.5'), E(4, 5, 'b0.5', 't0.5'), ...show.map((_, i): Edge => ({ from: 's3', to: `c${i}`, a: 'b0.5', b: 't0.5', look: live.at === 3 && live.look === 'run' ? 'live' : 'back' }))],
      place: (h) => { const H = (id: string) => h[id] ?? 0; const out: Record<string, Pos> = {}; if (narrow) { let y = 0; for (let i = 0; i < 6; i++) { out[`s${i}`] = { x: 0, y, w: 326 }; y += H(`s${i}`) + 34; } return out; }
        const [a, b, gap] = [230, 262, 54]; const x1 = a + gap; const x2 = x1 + b + gap; const mid = Math.max(H('s2'), 120) + 62; out.s2 = { x: x1, y: 0, w: b }; out.s3 = { x: x1, y: mid, w: b }; const span = Math.max(mid + H('s3'), H('s0') + 46 + H('s1')); out.s0 = { x: 0, y: 0, w: a }; out.s1 = { x: 0, y: span - H('s1'), w: a }; out.s4 = { x: x2, y: 0, w: a }; out.s5 = { x: x2, y: span - H('s5'), w: a };
        const cw = (x2 + a - 4 * 10) / 5; show.forEach((_, i) => { out[`c${i}`] = { x: i * (cw + 10), y: span + 56, w: cw }; }); return out; },
    };
  }, [o, w, live, ask, sel, checks, k0]);
  const side = <aside className={`insp ${live.look === 'wait' && sel === null ? 'hot' : ''}`} aria-label={live.look === 'wait' ? '下一步' : '這一步的內容'} key={`${ask}-${sel}-${live.look}-${live.at}`}>
    {live.look === 'wait' && sel === null ? <AskPanel ask={ask} since={real ? dur(w.steps.at(-1)!.ms) : null} o={o} send={play} demo={demo} /> : <StepPanel o={o} w={w} i={sel ?? live.at} live={live} demo={demo} back={sel !== null && live.look === 'wait' ? () => setSel(null) : undefined} k={k} />}
  </aside>;
  return <Frame {...p} here={k0 === 'wait' ? 'wait' : 'project-a'} trail={[{ t: '專案', href: '#projects' }, { t: 'project-a', href: '#project-a' }]} name={title(o)} right={<Badge k={k} />} side={side}>
    <Canvas build={build} note={demo ? <span className="fast">{live.look === 'wait' ? '示範停在這裡，又輪到你' : '示範快轉中，不是真的進度'}</span> : undefined} />
    {k0 === 'wait' && <div className="try"><b>草圖專用</b><span>看看其他等你的情況：</span>{(Object.keys(ASKS) as Ask[]).map((a) => <button key={a} type="button" aria-pressed={ask === a && !demo} onClick={() => change(a)}>{ASKS[a].tab}</button>)}</div>}
    <div className="two"><Log w={w} o={o} k={k0} /><Detail o={o} /></div>
  </Frame>;
}
function AskPanel({ ask, since, o, send, demo }: { ask: Ask; since: string | null; o: Order; send: () => void; demo: boolean }) {
  const a = ASKS[ask]; const picks = PICKS[ask]; const [pick, setPick] = useState<number | null>(null); const [text, setText] = useState(''); const [no, setNo] = useState(false); const [did, setDid] = useState(''); const [cp, setCp] = useState(false);
  if (did) return <div className="sent" role="status"><span><Icon n="ok" s={26} /></span><h2>{did}</h2><p>{a.who}<br />這是草圖，沒有真的送出。</p></div>;
  const act = (main: string, other: string, done: string) => <div className="acts">{no ? <><textarea id="why" rows={3} placeholder="哪裡不對？寫一兩句就好" value={text} onChange={(e) => setText(e.target.value)} /><button type="button" className="btn hot" disabled={!text.trim()} onClick={() => setDid('已退回')}>送出，退回修正</button><button type="button" className="btn plain" onClick={() => setNo(false)}>取消</button></> : <><button type="button" className="btn hot" onClick={() => setDid(done)}>{main}</button><button type="button" className="btn plain" onClick={() => setNo(true)}>{other}</button></>}</div>;
  return <>
    <div className="ask"><span className="sweep" aria-hidden="true" /><small>{since ? `停在這裡等你，已經 ${since}` : demo ? '示範：又輪到你了' : '示意內容'}</small><h2>下一步：{a.next}</h2><p>{a.why}</p></div>
    <div className="insp-in">
      {picks && <><fieldset><legend className="sr">答案</legend>{picks.map(([t, s, rec], i) => <label key={t} className={pick === i ? 'on' : ''}><input type="radio" name="pick" checked={pick === i} onChange={() => setPick(i)} /><span><b>{t}</b><small>{s}</small></span>{rec && <em>AI 建議</em>}</label>)}</fieldset><label className="own" htmlFor="own">或自己寫</label><textarea id="own" rows={2} value={text} onChange={(e) => { setText(e.target.value); setPick(null); }} />{ask === 'answer' && <details><summary>看 AI 的原文</summary><p lang="en">The check “unit” cannot pass here because of the Bun version the service uses, not because of this work. The service runs Bun 1.4.5; the project pins 1.3.11. Can you have the service run this project’s checks with Bun 1.3.11 and then let the order go on? If not, may this order be accepted with that one failing test?</p></details>}<div className="acts"><button type="button" className="btn hot" disabled={pick === null && !text.trim()} onClick={() => (ask === 'answer' ? send() : setDid('決定送出了'))}>送出{ask === 'answer' ? '答案' : ''}</button></div></>}
      {ask === 'approve' && <><dl className="facts"><div><dt>要做什麼</dt><dd>{title(o)}</dd></div><div><dt>怎麼算做好</dt><dd>17 項，其中 4 項是專案自己的檢查</dd></div><div><dt>不會動到</dt><dd>其他頁面</dd></div></dl>{act('批准，開始做', '退回，我要改', '批准了')}</>}
      {ask === 'judge' && <><ol className="how"><li>打開測試網址</li><li>做一次平常會做的事</li><li>看結果是不是你要的</li></ol>{act('對，就是這樣', '不對', '記下來了')}</>}
      {ask === 'take' && <><dl className="facts"><div><dt>改了什麼</dt><dd>5 個檔案</dd></div><div><dt>驗收</dt><dd>17 / 17 項通過</dd></div></dl>{act('收進主線', '退回', '已收進主線')}</>}
      {ask === 'merge' && <><dl className="facts"><div><dt>合併請求</dt><dd>#12，和「另一張訂單」一起</dd></div><div><dt>驗收</dt><dd>17 / 17 項通過</dd></div></dl><div className="acts"><button type="button" className="btn hot" onClick={() => setDid('在 GitHub 打開了')}>打開合併請求 #12<Icon n="open" s={16} /></button></div></>}
      {ask === 'login' && <><div className="cmd"><code>vigivela login</code><button type="button" className="sq" aria-label="複製指令" onClick={() => { navigator.clipboard?.writeText('vigivela login').catch(() => {}); setCp(true); }}><Icon n={cp ? 'ok' : 'copy'} s={17} /></button></div><ol className="how"><li>在這台機器打開終端機</li><li>貼上這行指令，照畫面登入</li></ol></>}
      <p className="who"><Icon n="arrow" s={15} />{a.who}</p>
    </div>
  </>;
}
const WHAT = ['Claude Code 把需求寫成訂單：要做什麼、怎麼算做好、哪些不能動。', '另一個 AI 看訂單有沒有漏洞，有異議就改寫。', 'Claude Code 在隔離的地方動手做，做完才交出來。', '先跑專案自己的檢查，再由另一個 AI 對照訂單讀成果。', '把通過的成果送出去。', '最後一步由你決定。'];
function StepPanel({ o, w, i, live, demo, back, k }: { o: Order; w: ReturnType<typeof walk>; i: number; live: Live; demo: boolean; back?: () => void; k: Kind }) {
  const mine = w.steps.filter((s) => s.stage === i); const now = i === live.at && live.look === 'run'; const tok = STAGE_PHASE[i]!.reduce((a, x) => a + (o.phase[x] ?? 0), 0);
  return <>{back && <button type="button" className="back-ask" onClick={back}><Icon n="hand" s={17} />回到等你回答的問題</button>}
    <div className="insp-h"><small>{live.look === 'end' ? (i !== live.at ? (i < live.at ? '已經做過' : '沒有走到') : k === 'ok' ? '已完成' : `${LABEL[k]}，停在這一步`) : now ? '現在在這一步' : i < live.at ? '已經做過' : '還沒到'}</small><h2>{STAGES[i]}</h2><p>{WHAT[i]}</p></div>
    <div className="insp-in">
      {now && <div className="calm"><Spin s={18} /><div><b>你不用做任何事</b><small>{demo ? '示範快轉中' : `Claude Code 正在做，已經 ${dur(w.steps.at(-1)!.ms)}`}</small></div></div>}
      {now && !demo && key(o) === '0103ZH' && <><h3>這一次它自己跑過的檢查</h3><ul className="ran"><li className="bad"><Icon n="x" s={14} />unit<small className="num">20:26:43</small></li><li className="ok"><Icon n="ok" s={14} />lint<small className="num">20:26:57</small></li><li className="ok"><Icon n="ok" s={14} />web-types<small className="num">20:27:15</small></li><li className="run"><Spin s={14} />web-unit<small>正在跑</small></li></ul></>}
      <dl className="facts">{w.per[i]!.ms > 999 && <div><dt>花了多久</dt><dd className="num">{dur(w.per[i]!.ms)}</dd></div>}{w.per[i]!.n > 0 && <div><dt>第幾次</dt><dd className="num">{w.per[i]!.n}</dd></div>}{tok > 0 && <div><dt>token</dt><dd className="num">{wan(tok)}</dd></div>}</dl>
      {mine.length > 0 && <><h3>這一步的紀錄</h3><ul className="mine">{mine.map((s, j) => <li key={j}><small className="num">{tw(s.ev[3], 'sec')}</small>{WORDS[s.ev[0]] ?? s.ev[0]}</li>)}</ul></>}
    </div></>;
}
function Log({ w, o, k }: { w: ReturnType<typeof walk>; o: Order; k: Kind }) {
  const tone = (e: string) => (['correction', 'limit_reached', 'failed', 'change_denied', 'objections_raised'].includes(e) ? 'bad' : e === 'question_asked' || e === 'delivered' ? 'wait' : ['merged', 'accepted', 'admitted', 'joined'].includes(e) ? 'ok' : 'off');
  return <Panel title="紀錄" right={<span className="dim">最新的在最上面</span>}><table className="log"><thead><tr><th>時間</th><th>步驟</th><th>發生什麼</th><th>花了</th></tr></thead><tbody>{w.steps.slice().reverse().map((s, i) => <tr key={i} className={i === 0 && !o.closed ? `cur ${k}` : ''}><td className="num">{tw(s.ev[3])}</td><td>{STAGES[s.stage]}</td><td><i className={tone(s.ev[0])} />{WORDS[s.ev[0]] ?? s.ev[0]}</td><td className="num">{i === 0 && !o.closed ? '現在' : s.ms > 999 ? dur(s.ms) : ''}</td></tr>)}</tbody></table></Panel>;
}
function Detail({ o }: { o: Order }) {
  const [t, setT] = useState('crit'); const d = key(o) === '0117HS' ? detail.map : key(o) === '0103ZH' ? detail.dark : null; const r = o.reviews.at(-1); const how = { tool: '自動比對', command: '實際跑過', human: 'AI 讀過' } as Record<string, string>;
  const tabs = [['crit', '驗收項目'], ['use', '用量'], ['req', '你的需求']];
  return <Panel title={<span className="sub" role="tablist" aria-label="訂單內容">{tabs.map(([v, s]) => <button key={v} type="button" role="tab" aria-selected={t === v} onClick={() => setT(v!)}>{s}</button>)}</span>}>
    {t === 'crit' && (r ? <><p className="big num">{r[3]}<small>/ {r[2]} 項通過，第 {r[0]} 次驗收{d?.criteria.some((c) => c[3] === 'pending') ? `，${d.criteria.filter((c) => c[3] === 'pending').length} 項等你親自試` : ''}</small></p><div className="pips" aria-hidden="true">{Array.from({ length: r[2]! }, (_, i) => <i key={i} className={i < r[3]! ? 'on' : d && i >= r[2]! - d.criteria.filter((c) => c[3] === 'pending').length ? 'you' : d ? '' : 'none'} style={{ '--i': i } as React.CSSProperties} />)}</div>{d ? <ul className="crit">{d.criteria.slice().sort((a, b) => (a[3] === 'pass' ? 1 : 0) - (b[3] === 'pass' ? 1 : 0)).map((c) => <li key={c[0]}><span className={c[3] === 'pass' ? 'ok' : c[3] === 'fail' ? 'bad' : 'wait'}><Icon n={c[3] === 'pass' ? 'ok' : c[3] === 'fail' ? 'x' : 'hand'} s={13} /></span><span lang="en">{c[1]}</span><small>{c[3] === 'pending' ? '要你試' : how[c[2]]}</small></li>)}</ul> : <p className="note">灰色是沒過，或是要由人來試的項目。草圖只放了進行中兩張訂單的逐項內容。</p>}</> : <p className="note">這張訂單還沒有驗收過。</p>)}
    {t === 'use' && <dl className="facts">{[['AI 工作時間', dur(o.work * 1000)], ['token', wan(o.total)], ['換算費用（不是帳單）', usd(cost(o.tok))], ['模型', 'claude-opus-5-6']].map(([a, b]) => <div key={a}><dt>{a}</dt><dd className="num">{b}</dd></div>)}</dl>}
    {t === 'req' && <p className="req" lang="en">{o.req}</p>}
  </Panel>;
}

/* ---------- adding a project: each answer puts a card on the canvas ---------- */
const ADD = [{ t: '資料夾', i: 'folder', q: '要加入哪個資料夾？', o: ['/home/you/project-d', '/home/you/project-e', '/home/you/project-f'], n: '只列出你家目錄底下的資料夾' }, { t: '參考文件', i: 'docs', q: 'AI 動手前要先讀哪些？', o: ['CLAUDE.md', 'README.md', 'docs/'], n: '從資料夾裡找到的，可以取消', many: true }, { t: '交付方式', i: 'send', q: '做好的成果送到哪裡？', o: ['在 GitHub 開合併請求', '留在這台機器的分支上', '直接寫進資料夾'], n: '找到主線 main 和遠端 origin' }, { t: '誰來做', i: 'people', q: '由哪個 AI 做，誰付錢？', o: ['Claude Code，用你的訂閱', 'Codex CLI，用你的訂閱'], n: '這裡只能選已經登入的' }, { t: '自動程度', i: 'bolt', q: '可以自己開始、驗收、送出嗎？', o: ['可以，我只在最後合併', '每一步都先問我'], n: '之後隨時可以改' }, { t: '專案檢查', i: 'flask', q: '要找出專案的檢查並試跑嗎？', o: ['好，找到後試跑一次', '先不要'], n: '試跑在隔離的地方，不會改到檔案' }];
function Add(p: Shared) {
  const [step, setStep] = useState(0); const [ans, setAns] = useState<Record<number, number[]>>({ 0: [0], 1: [0, 1], 2: [0], 3: [0], 4: [0], 5: [0] }); const [done, setDone] = useState(false); const last = ADD.length;
  const val = (i: number) => ans[i]!.map((x) => ADD[i]!.o[x]).join('、') || '不讀';
  const build = useCallback((narrow: boolean): Graph => ({
    focus: `a${Math.min(step, last - 1)}`,
    nodes: ADD.slice(0, step + 1).map((a, i) => ({ id: `a${i}`, el: i === step && !done ? <Card look="run" icon={a.i} title={a.t} status={`${i + 1} / ${last}`} quiet className="form">
      <fieldset><legend>{a.q}</legend>{a.o.map((o, j) => { const on = ans[i]!.includes(j); return <label key={o} className={on ? 'on' : ''}><input type={a.many ? 'checkbox' : 'radio'} name={`a${i}`} checked={on} onChange={() => setAns((s) => ({ ...s, [i]: a.many ? (on ? s[i]!.filter((x) => x !== j) : [...s[i]!, j].sort()) : [j] }))} /><span>{o}</span></label>; })}<small>{a.n}</small></fieldset>
      <div className="form-go"><button type="button" className="btn" onClick={() => (step < last - 1 ? setStep(step + 1) : setDone(true))}>{step < last - 1 ? '下一步' : '看總結'}<Icon n="arrow" s={15} /></button></div></Card> : <Card look="done" icon={a.i} title={a.t} status="選好了" label={`改${a.t}`} onOpen={() => { setStep(i); setDone(false); }}>{val(i)}</Card> })),
    edges: ADD.slice(1, step + 1).map((_, j): Edge => { const i = j + 1; const down = narrow || i % 2 === 1; return { from: `a${i - 1}`, to: `a${i}`, a: down ? 'b0.5' : 'r0.5', b: down ? 't0.5' : 'l0.5', look: i === step && !done ? 'live' : 'done' }; }),
    place: (h) => { const out: Record<string, Pos> = {}; const H = (i: number) => h[`a${i}`] ?? 0; if (narrow) { let y = 0; for (let i = 0; i <= step; i++) { out[`a${i}`] = { x: 0, y, w: 326 }; y += H(i) + 34; } return out; } for (let i = 0; i <= step; i++) { const col = Math.floor(i / 2); out[`a${i}`] = { x: col * 372, y: i % 2 ? H(i - 1) + 64 : 0, w: 296 }; } return out; },
  }), [step, ans, done]);
  const side = <aside className="insp last" aria-label="總結"><div className="insp-h"><small>{done ? '都選好了' : '還沒有登記任何東西'}</small><h2>新增專案</h2><p>按下「加入專案」之前都可以改，點畫布上的卡片就能回去。</p></div><div className="insp-in"><dl className="facts">{ADD.map((a, i) => <div key={a.t} className={i > step ? 'later' : ''}><dt>{a.t}</dt><dd>{i < step || done ? val(i) : i === step ? '正在選' : ''}</dd></div>)}</dl><div className="acts"><button type="button" className="btn" disabled={!done} onClick={() => { location.hash = 'projects'; }}>加入專案</button><a className="btn plain" href="#projects">取消</a></div><p className="note">預設值和指令 vigivela init 提議的一樣，一路按「下一步」就能完成。</p></div></aside>;
  return <Frame {...p} here="add" trail={[{ t: '專案', href: '#projects' }]} name="新增專案" side={side}><Canvas build={build} tall /></Frame>;
}

type Shared = { list: Proj[]; setList: (f: (l: Proj[]) => Proj[]) => void; dark: boolean; setDark: (v: boolean) => void };
function App() {
  const [h, setH] = useState(() => location.hash.slice(1)); const [list, setList] = useState<Proj[]>(PROJECTS); const [dark, setDark] = useState(() => new URLSearchParams(location.search).get('dark') === '1');
  useEffect(() => { const f = () => { setH(location.hash.slice(1)); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; }, [dark]);
  const s: Shared = { list, setList, dark, setDark }; const o = h === 'order-map' ? waiting[0] : h === 'order-dark' ? running[0] : h.startsWith('order-') ? orders.find((x) => key(x) === h.slice(6)) : undefined;
  return o ? <OrderPage key={h} o={o} {...s} /> : h === 'project-a' ? <Project {...s} /> : h === 'add' ? <Add {...s} /> : <Projects {...s} />;
}
createRoot(document.getElementById('root')!).render(<App />);
