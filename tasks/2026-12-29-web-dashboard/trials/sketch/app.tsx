import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlassTabs, GlassSlideToConfirm } from '@/components/liquid-glass';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogClose, GlassDialogFooter } from '@/components/liquid-glass/glass-dialog';
import { Canvas, Card, Chip, Count, Icon, Mark, PLACES, Panel, Rail, Spin, type Edge, type Graph, type Look, type Pos } from './ui';
import data from './data.json';
import { CHECKS, LABEL, PHASES, STAGES, STAGE_PHASE, WORDS, byProject, cost, detail, dur, every, homeOf, key, kindOf, stats, sum, title, tw, usd, walk, wan, type Kind, type Order } from './model';

const since = (o: Order) => dur(walk(o).steps.at(-1)!.ms);
const hrefOf = (o: Order) => (key(o) === '0117HS' ? '#order-map' : key(o) === '0103ZH' ? '#order-dark' : `#order-${key(o)}`);
const Badge = ({ k }: { k: Kind }) => <span className={`badge ${k}`}>{k === 'run' ? <Spin s={13} /> : <Icon n={{ wait: 'hand', ok: 'ok', bad: 'x', off: 'minus' }[k]} s={13} />}{LABEL[k]}</span>;

/* ---------- the frame: side bar, head, main ---------- */
const PROJECTS = [{ id: 'project-a', path: '/home/you/project-a', dot: '#6a4df4', way: '在 GitHub 開合併請求' }, { id: 'project-b', path: '/home/you/project-a/.worktrees/project-b', dot: '#0b8aa3', way: '' }, { id: 'project-c', path: '/home/you/project-c', dot: '#a8741a', way: '' }];
type Proj = (typeof PROJECTS)[number];
const ordersOf = (p: Proj) => byProject[p.id] ?? []; const only = (l: Order[], k: Kind) => l.filter((o) => kindOf(o) === k);
function Frame({ here, trail, name, right, children, side, list, dark, setDark }: { here: string; trail?: { t: string; href: string }[]; name: string; right?: ReactNode; children: ReactNode; side?: ReactNode; list: Proj[]; dark: boolean; setDark: (v: boolean) => void }) {
  const waits = list.flatMap((x) => only(ordersOf(x), 'wait')); const [slim, setSlim] = useState(false); const [out, setOut] = useState(false);
  const item = (href: string, icon: string, t: string, on: boolean, extra?: ReactNode) => <a href={href} className={`nav ${on ? 'on' : ''}`} aria-current={on ? 'page' : undefined} title={slim ? t : undefined}><Icon n={icon} /><span>{t}</span>{extra}</a>;
  return <div className={`frame ${slim ? 'slim' : ''} ${out ? 'out' : ''}`}>
    <aside aria-label="選單">
      <div className="logo"><a href="#projects" aria-label="Vigivela，所有專案"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><rect width="28" height="28" rx="8" fill="var(--ink)" /><path d="m7.5 9 6 11 5-9.5" fill="none" stroke="var(--panel)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /><circle cx="20.5" cy="7.5" r="2.4" fill="#ff6a1f" /></svg><b>Vigivela</b></a><button type="button" className="sq" aria-label={slim ? '展開選單' : '收合選單'} onClick={() => { setSlim(!slim); setOut(false); }}><Icon n="side" /></button></div>
      <nav>
        {item(waits.length === 1 ? hrefOf(waits[0]!) : '#projects', 'bell', '等你處理', here === 'wait', waits.length > 0 && <em className="count">{waits.length}</em>)}
        {item('#projects', 'grid', '所有專案', here === 'projects')}
        <p>專案</p>
        <div className="tree">{list.map((p) => <a key={p.id} href={`#${p.id}`} className={`nav ${here === p.id ? 'on' : ''}`} title={p.id}><i style={{ background: p.dot }} /><span>{p.id}</span>{only(ordersOf(p), 'wait').length > 0 && <em className="count">{only(ordersOf(p), 'wait').length}</em>}</a>)}</div>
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
/** The one solid orange thing on a page: which order waits, and what the owner does next. */
const Strip = ({ o, p }: { o: Order; p?: Proj }) => <section className="strip" aria-label="等你處理"><span className="sweep" aria-hidden="true" /><div><small>等你處理，已經 {since(o)}</small><b>下一步：{ASKS.answer.next}</b><p>{p && `${p.id} 的`}「{title(o)}」做到一半停下來。{ASKS.answer.why}</p></div><a href={hrefOf(o)}>去回答<Icon n="arrow" s={17} /></a></section>;

/** Every order as one bar, in the order they were placed; the line below names the one pointed at. */
function Hist({ l }: { l: Order[] }) {
  const [on, setOn] = useState<Order | null>(null); const top = Math.max(1, ...l.map((o) => o.total));
  return <div className="hist"><div onMouseLeave={() => setOn(null)}>{l.slice().reverse().map((o, i) => <a key={o.id} href={hrefOf(o)} aria-label={`${title(o)}，${LABEL[kindOf(o)]}，${wan(o.total)} token`} onMouseEnter={() => setOn(o)} onFocus={() => setOn(o)}><i className={kindOf(o)} style={{ height: `${Math.max(5, (o.total / top) * 100)}%`, '--i': i } as React.CSSProperties} /></a>)}</div><p>{on ? `${title(on)}，${wan(on.total)} token` : '每根是一張訂單，越高用掉越多 token'}</p></div>;
}
const Legend = ({ s }: { s: ReturnType<typeof stats> }) => <ul className="legend">{(['ok', 'bad', 'off', 'run', 'wait'] as Kind[]).filter((k) => s.n(k)).map((k) => <li key={k}><i className={k} />{LABEL[k]}<b className="num">{s.n(k)}</b></li>)}</ul>;

/** A project: wide with its open orders while something is open, small otherwise. */
function ProjectCard({ x, i, drop }: { x: Proj; i: number; drop: () => void }) {
  const l = ordersOf(x); const s = stats(l); const open = [...only(l, 'wait'), ...only(l, 'run')]; const last = l[0];
  return <section className={`pj ${open.length ? 'busy' : ''}`} style={{ '--i': i } as React.CSSProperties}>
    <header><span className="tile" style={{ background: x.dot }}><Icon n="folder" /></span><div className="pj-name"><h2><a href={`#${x.id}`} title={x.id}>{x.id}</a></h2><p className="path" title={x.path}>{x.path.replace('/home/you/', '~/')}</p></div>{open.length > 0 && <div className="pj-how"><Chip>Claude Code，用你的訂閱</Chip><Chip><Mark n="github" s={14} />{x.way}</Chip></div>}<button type="button" className="chip act" aria-label={`移除 ${x.id}`} onClick={drop}><Icon n="trash" s={open.length ? 14 : 16} />{open.length > 0 && '移除'}</button></header>
    {open.length > 0 ? <div className="pj-now">
      <ul className="live">{open.map((o) => { const w = walk(o); const k = kindOf(o); return <li key={o.id}><a href={hrefOf(o)}><Badge k={k} /><b className="o-n">{title(o)}</b><span className="num dim">{k === 'wait' ? '等了' : '這一步'} {since(o)}，共 {wan(o.total)} token</span><Rail steps={STAGES} at={w.at} k={k} /></a></li>; })}</ul>
      <aside><Hist l={l} /><Legend s={s} /><dl className="trio"><div><dt>完成率</dt><dd className="num"><Count to={s.good / s.ended * 100} show={(n) => `${Math.round(n)}%`} /></dd></div><div><dt>token</dt><dd className="num"><Count to={s.total} show={wan} /></dd></div><div><dt>換算費用</dt><dd className="num">{usd(cost(s.tok))}</dd></div></dl></aside>
    </div> : last ? <a className="pj-last" href={hrefOf(last)}><small>最近一張訂單，{tw(last.closed ?? last.created)}</small><b>{title(last)}</b><span><Badge k={kindOf(last)} /><span className="num dim">共 {l.length} 張，{wan(s.total)} token</span></span></a>
      : <div className="pj-last"><small>還沒有訂單</small><p>在這個資料夾打開 Claude Code，說出你要做的事，並請它用 Vigivela 下單。</p></div>}
  </section>;
}

function Projects(p: Shared) {
  const [gone, setGone] = useState<Proj | null>(PROJECTS[0]!); const [open, setOpen] = useState(() => new URLSearchParams(location.search).get('open') === 'remove');
  const drop = (id: string) => p.setList((l) => l.filter((x) => x.id !== id)); const all = p.list.flatMap(ordersOf); const n = gone ? ordersOf(gone).length : 0; const left = gone ? ordersOf(gone).filter((o) => !o.closed).length : 0;
  const rank = (x: Proj) => { const l = ordersOf(x); return only(l, 'wait').length ? 0 : only(l, 'run').length ? 1 : l.length ? 2 : 3; }; const sorted = p.list.slice().sort((a, b) => rank(a) - rank(b));
  return <Frame {...p} here="projects" name="所有專案" right={<a href="#add" className="btn"><Icon n="plus" s={16} />新增專案</a>}>
    {p.list.flatMap((x) => only(ordersOf(x), 'wait').map((o) => <Strip key={o.id} o={o} p={x} />))}
    <div className="sec"><h1>{p.list.length} 個專案</h1><p>共 {all.length} 張訂單，{only(all, 'run').length} 張正在做，{only(all, 'wait').length ? `${only(all, 'wait').length} 張等你` : '沒有一張在等你'}</p></div>
    <div className="pjs">{sorted.map((x, i) => <ProjectCard key={x.id} x={x} i={i} drop={() => { setGone(x); setOpen(true); }} />)}<a href="#add" className="pj-add"><span><Icon n="plus" /></span><b>新增專案</b><small>選一個資料夾，其他都有建議值</small></a></div>
    <GlassDialog open={open} onOpenChange={(v: boolean) => setOpen(v)} alert><GlassDialogContent className="w-[min(30rem,calc(100%-2rem))]"><GlassDialogTitle>移除 {gone?.id}？</GlassDialogTitle>
      <GlassDialogDescription>{n ? `${n} 張訂單會一起清除，包括已結束的${left ? `，以及還沒完成的 ${left} 張（正在執行的會先停下）` : ''}。報告、用量和紀錄都會消失，無法復原。` : '這個專案沒有訂單，只會取消登記。'} 專案資料夾、程式碼和 GitHub 上的合併請求都不會動。</GlassDialogDescription>
      {gone && n ? <GlassSlideToConfirm key={gone.id} className="w-full" fillClassName="bg-[#d92d3a] text-white" pendingLabel="清除中" successLabel="已移除" onConfirm={() => new Promise<void>((r) => setTimeout(r, 700)).then(() => { setTimeout(() => { setOpen(false); drop(gone.id); }, 600); })}>滑到底，永久移除</GlassSlideToConfirm> : null}
      <GlassDialogFooter><GlassDialogClose>取消</GlassDialogClose>{gone && !n ? <GlassDialogClose variant="solid" onClick={() => drop(gone.id)}>移除</GlassDialogClose> : null}</GlassDialogFooter></GlassDialogContent></GlassDialog>
  </Frame>;
}

/* ---------- one project ---------- */

function Project({ at, ...p }: Shared & { at: Proj }) {
  const [tab, setTab] = useState('now'); const l = ordersOf(at);
  return <Frame {...p} here={at.id} trail={[{ t: '專案', href: '#projects' }]} name={at.id}>
    {l.length === 0 ? <div className="first"><span><Icon n="draft" s={26} /></span><h1>這個專案還沒有訂單</h1><ol className="how"><li>在 {at.path} 打開 Claude Code</li><li>說出你要做的事，並請它用 Vigivela 下單</li><li>回到這一頁，看訂單一步一步往前走</li></ol></div> : <>
      <div className="tabs-row"><GlassTabs aria-label="專案的頁面" value={tab} onValueChange={setTab} options={[{ value: 'now', label: '訂單' }, { value: 'use', label: '用量與費用' }]} /></div>
      {tab === 'now' ? <>{only(l, 'wait').map((o) => <Strip key={o.id} o={o} />)}<Figures l={l} /><Orders l={l} /></> : <Usage l={l} />}</>}
  </Frame>;
}

function Figures({ l }: { l: Order[] }) {
  const s = stats(l); const seg = (['ok', 'bad', 'off', 'run', 'wait'] as Kind[]).filter((k) => s.n(k)); const top = Math.max(...s.days.map((d) => d.t)); const r = s.ended ? s.good / s.ended : 0; const [lo, hi] = cost(s.tok);
  return <div className="figs">
    <Panel title="訂單狀態"><p className="big num"><Count to={l.length} show={(n) => String(Math.round(n))} /><small>張訂單</small></p><div className="seg">{seg.map((k) => <span key={k} className={k} style={{ flexGrow: s.n(k) }} title={`${LABEL[k]} ${s.n(k)}`} />)}</div><Legend s={s} /></Panel>
    <Panel title="完成率"><div className="ring-row"><svg viewBox="0 0 120 120" width="112" height="112" role="img" aria-label={`完成率 ${Math.round(r * 100)}%`}><circle cx="60" cy="60" r="50" className="ring-bg" /><circle cx="60" cy="60" r="50" className="ring-on" pathLength="100" style={{ '--v': 100 - r * 100 } as React.CSSProperties} transform="rotate(-90 60 60)" /><text x="60" y="68" textAnchor="middle" className="ring-t num">{Math.round(r * 100)}%</text></svg><dl><div><dt>結束的訂單</dt><dd className="num">{s.good} / {s.ended} 完成</dd></div><div><dt>一次就過驗收</dt><dd className="num">{s.once} / {s.seen}</dd></div></dl></div></Panel>
    <Panel title="每天的 token"><p className="big num"><Count to={s.total} show={wan} /></p><div className="spark">{s.days.map((d, i) => <div key={d.d} title={`${d.d}：${wan(d.t)}`}><span className="bar" style={{ height: `${(d.t / top) * 100}%`, '--i': i } as React.CSSProperties} /><small className="num">{d.d}</small></div>)}</div></Panel>
    <Panel title="換算費用">{s.priced ? <><p className="big num">US$<Count to={lo} show={(n) => n.toFixed(0)} />–<Count to={hi} show={(n) => n.toFixed(0)} /></p><p className="note">照 Claude Opus 5.6 的 API 牌價換算。你用的是訂閱，這不是帳單。</p>{s.each && <p className="note">平均每張完成的訂單 {usd(s.each)}</p>}</> : <><p className="big">算不出來</p><p className="note">訂單完成時，Vigivela 還沒有記錄用了哪個模型。</p></>}</Panel>
  </div>;
}

function Orders({ l: orders }: { l: Order[] }) {
  const [f, setF] = useState('all'); const [find, setFind] = useState(''); const n = (k: Kind) => orders.filter((o) => kindOf(o) === k).length; const q = find.trim().toLowerCase();
  const shown = orders.filter((o) => (f === 'all' || kindOf(o) === f) && (o.req.toLowerCase().includes(q) || title(o).toLowerCase().includes(q)));
  return <Panel title="訂單" className="orders" right={<input id="find" type="search" placeholder="搜尋訂單" aria-label="搜尋訂單" value={find} onChange={(e) => setFind(e.target.value)} />}>
    <div className="scroll"><GlassTabs size="md" aria-label="依狀態篩選" value={f} onValueChange={setF} options={[{ value: 'all', label: `全部 ${orders.length}` }, ...(Object.keys(LABEL) as Kind[]).map((k) => ({ value: k, label: `${LABEL[k]} ${n(k)}` }))]} /></div>
    <ul>{shown.map((o) => { const k = kindOf(o); const w = walk(o); const r = o.reviews.at(-1); return <li key={o.id}><a href={hrefOf(o)} className={k}><Badge k={k} /><span className="o-t"><b>{title(o)}</b><small lang="en">{o.req}</small></span><span className="track" title={`停在${STAGES[w.at]}`} aria-label={`走到${STAGES[w.at]}`}>{STAGES.map((s, i) => <i key={s} className={k === 'ok' || i < w.at ? 'on' : i === w.at ? k : ''} />)}</span><span className="num dim">{r ? `驗收 ${r[3]}/${r[2]}` : '未驗收'}</span><span className="num dim">{wan(o.total)}</span><span className="num dim">{tw(o.created)}</span></a></li>; })}{shown.length === 0 && <li className="none">沒有符合的訂單</li>}</ul>
  </Panel>;
}
function Usage({ l: orders }: { l: Order[] }) {
  const s = stats(orders); const { days, tok: all } = s; const peak = Math.max(...days.map((d) => d.t)); const unit = 10 ** Math.floor(Math.log10(peak)); const top = 4 * ([0.25, 0.5, 1, 2, 2.5].find((x) => x * unit * 4 >= peak) ?? 2.5) * unit; const ph = Object.entries(PHASES).map(([k, t]) => ({ t, v: sum((o) => o.phase[k] ?? 0, orders) })); const max = Math.max(...ph.map((x) => x.v)); const all5 = ph.reduce((a, x) => a + x.v, 0); const heavy = orders.slice().sort((a, b) => b.total - a.total).slice(0, 5);
  return <div className="use">
    <Panel title="每天的 token 用量" right={s.priced && <span className="key"><i />claude-opus-5-6</span>}><div className="cols">{[0, 1, 2, 3, 4].map((g) => <span key={g} className="grid" style={{ bottom: `${g * 25}%` }}><em className="num">{g ? wan((g * top) / 4) : '0'}</em></span>)}<div>{days.map((d, i) => <span key={d.d} title={`${d.d}：${wan(d.t)}`}><b className="num" style={{ bottom: `calc(${(d.t / top) * 100}% + 4px)` }}>{wan(d.t)}</b><i className="bar" style={{ height: `${(d.t / top) * 100}%`, '--i': i } as React.CSSProperties} /></span>)}</div></div><div className="cols-x">{days.map((d) => <span key={d.d} className="num">{d.d}</span>)}</div><p className="note">{s.priced ? '目前只用過一個模型。有第二個時，每根柱子會分色疊起來。' : '這張訂單完成時，Vigivela 還沒有記錄用了哪個模型。'}</p></Panel>
    <Panel title="token 花在哪個步驟"><ul className="rows">{ph.map((x, i) => <li key={x.t}><span>{x.t}</span><span className="rail"><i className="barx" style={{ width: `${(x.v / max) * 100}%`, '--i': i } as React.CSSProperties} /></span><b className="num">{wan(x.v)}</b><small className="num">{Math.round((x.v / all5) * 100)}%</small></li>)}</ul></Panel>
    {s.priced && <Panel title="各模型的用量與換算費用" className="wide"><div className="scroll"><table><thead><tr>{['模型', '新輸入', '輸出', '快取讀取', '快取寫入', '換算費用'].map((x) => <th key={x}>{x}</th>)}</tr></thead><tbody><tr>{['claude-opus-5-6', wan(all.fresh), wan(all.out), wan(all.read), wan(all.write), usd(cost(all))].map((x, i) => <td key={i} className="num">{x}</td>)}</tr></tbody></table></div><p className="note">快取寫入有兩種價格（保留 5 分鐘或 1 小時），現有紀錄沒有分，所以費用是一個範圍。這是照牌價換算，不是帳單。</p></Panel>}
    <Panel title={orders.length > 5 ? '用最多的 5 張訂單' : '每張訂單的用量'} className="wide"><ul className="rows long">{heavy.map((o, i) => <li key={o.id}><a href={hrefOf(o)}>{title(o)}</a><span className="rail"><i className="barx" style={{ width: `${(o.total / heavy[0]!.total) * 100}%`, '--i': i } as React.CSSProperties} /></span><b className="num">{wan(o.total)}</b><small className="num">{o.tok ? usd(cost(o.tok)) : '沒有費用'}</small></li>)}</ul></Panel>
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
  const w = useMemo(() => walk(o), [o]); const home = homeOf(o); const k0 = kindOf(o); const [ask, setAsk] = useState<Ask>('answer'); const [live, setLive] = useState<Live>({ at: w.at, look: o.closed ? 'end' : k0 === 'wait' ? 'wait' : 'run', ticks: null }); const [demo, setDemo] = useState(false); const [sel, setSel] = useState<number | null>(null);
  const checks = CHECKS[key(o)]; const k: Kind = live.look === 'wait' ? 'wait' : live.look === 'run' ? 'run' : k0; const real = !demo && ask === 'answer';
  const change = (a: Ask) => { setAsk(a); setDemo(false); setSel(null); setLive({ at: ASKS[a].at, look: 'wait', ticks: ASKS[a].at > 3 ? 9 : null }); };
  const play = async () => { setDemo(true); setSel(null); setLive({ at: 2, look: 'run', ticks: null }); await secs(3200); setLive({ at: 3, look: 'run', ticks: 0 }); for (let i = 1; i <= 5; i++) { await secs(700); setLive({ at: 3, look: 'run', ticks: i }); } await secs(700); setLive({ at: 4, look: 'run', ticks: 9 }); await secs(2200); setAsk('merge'); setLive({ at: 5, look: 'wait', ticks: 9 }); };
  const build = useCallback((narrow: boolean): Graph => {
    const okEnd = live.look === 'end' && k0 === 'ok'; const bare = okEnd && !o.pr; const look = (i: number): Look => (bare && i > 3 ? 'off' : okEnd ? 'done' : i < live.at ? 'done' : i > live.at ? 'next' : live.look === 'end' ? (k0 === 'bad' ? 'bad' : 'off') : live.look);
    const st = (i: number) => ({ done: '完成', run: '進行中', wait: '等你', next: '還沒到', bad: '失敗', off: bare ? '沒有這一步' : '已取消' })[look(i)]; const fresh = ask === 'approve' && live.look === 'wait'; const t = (i: number) => (w.per[i]!.ms > 999 && !(fresh && i > 1) ? <Chip><Icon n="clock" s={13} />{dur(w.per[i]!.ms)}</Chip> : null); const r = o.reviews.at(-1); const passed = live.ticks !== null;
    const say: ReactNode[] = [
      '把你的需求寫成訂單，列出怎麼算做好',
      w.per[1]!.n > 1 ? `另一個 AI 看過 ${w.per[1]!.n} 遍後同意` : '另一個 AI 看過，沒有異議',
      look(2) === 'wait' ? (ask === 'login' ? '登入過期，先停在這裡' : `第 ${w.per[2]!.n} 次做到一半，停下來問你`) : look(2) === 'run' ? `Claude Code 正在做第 ${w.per[2]!.n} 次` : look(2) === 'next' ? '由 Claude Code 動手做' : `Claude Code 做了 ${w.per[2]!.n} 次`,
      passed && live.ticks! >= 5 ? '17 項全部通過' : look(3) === 'run' && passed ? '逐項檢查成果' : look(3) === 'wait' ? (ask === 'judge' ? '有一項要你親自試' : '三次都沒全過，先停下來') : r && live.look === 'end' ? `${r[3]} / ${r[2]} 項通過${w.back ? `，退回過 ${w.back} 次` : ''}` : r && !fresh ? `上次 ${r[3]} / ${r[2]} 項通過${w.back ? '，已退回修正' : ''}` : '跑專案的檢查，再由另一個 AI 讀成果',
      bare ? '這張訂單沒有送出合併請求' : look(4) === 'wait' ? '成果在分支上等你收下' : o.pr && okEnd ? `合併請求 #${o.pr.split('/').pop()}` : '把成果送成 GitHub 合併請求',
      bare ? '紀錄裡沒有合併' : look(5) === 'wait' ? '合併請求 #12 等你按下合併' : okEnd ? '已合併進主線' : '最後由你按下合併',
    ];
    const icons = ['draft', 'eyes', 'code', 'check', 'send', 'merge'];
    const show = checks && !narrow && !fresh ? checks : []; const tick = (i: number, ok: boolean) => (live.ticks === null ? (ok ? 'ok' : 'bad') : live.ticks > i ? 'ok' : live.ticks === i ? 'run' : 'idle');
    const E = (from: number, to: number, a: Edge['a'], b: Edge['b']): Edge => ({ from: `s${from}`, to: `s${to}`, a, b, look: bare && to > 3 ? 'next' : okEnd || to < live.at ? 'done' : to === live.at ? (live.look === 'run' ? 'live' : live.look === 'wait' ? 'wait' : 'done') : 'next' });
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
  return <Frame {...p} here={k0 === 'wait' ? 'wait' : home} trail={[{ t: '專案', href: '#projects' }, { t: home, href: `#${home}` }]} name={title(o)} right={<Badge k={k} />} side={side}>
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
  const tone = (e: string) => (['correction', 'executor_error', 'limit_reached', 'failed', 'change_denied', 'objections_raised'].includes(e) ? 'bad' : ['question_asked', 'delivered', 'contract_proposed', 'judgment_requested'].includes(e) ? 'wait' : ['merged', 'accepted', 'admitted', 'joined', 'judged', 'approval'].includes(e) ? 'ok' : 'off');
  return <Panel title="紀錄" right={<span className="dim">最新的在最上面</span>}><table className="log"><thead><tr><th>時間</th><th>步驟</th><th>發生什麼</th><th>花了</th></tr></thead><tbody>{w.steps.slice().reverse().map((s, i) => <tr key={i} className={i === 0 && !o.closed ? `cur ${k}` : ''}><td className="num">{tw(s.ev[3])}</td><td>{STAGES[s.stage]}</td><td><i className={tone(s.ev[0])} />{WORDS[s.ev[0]] ?? s.ev[0]}</td><td className="num">{i === 0 && !o.closed ? '現在' : s.ms > 999 ? dur(s.ms) : ''}</td></tr>)}</tbody></table></Panel>;
}
function Detail({ o }: { o: Order }) {
  const [t, setT] = useState('crit'); const d = key(o) === '0117HS' ? detail.map : key(o) === '0103ZH' ? detail.dark : null; const r = o.reviews.at(-1); const how = { tool: '自動比對', command: '實際跑過', human: 'AI 讀過' } as Record<string, string>;
  const tabs = [['crit', '驗收項目'], ['use', '用量'], ['req', '你的需求']];
  return <Panel title={<span className="sub" role="tablist" aria-label="訂單內容">{tabs.map(([v, s]) => <button key={v} type="button" role="tab" aria-selected={t === v} onClick={() => setT(v!)}>{s}</button>)}</span>}>
    {t === 'crit' && (r ? <><p className="big num">{r[3]}<small>/ {r[2]} 項通過，第 {r[0]} 次驗收{d?.criteria.some((c) => c[3] === 'pending') ? `，${d.criteria.filter((c) => c[3] === 'pending').length} 項等你親自試` : ''}</small></p><div className="pips" aria-hidden="true">{Array.from({ length: r[2]! }, (_, i) => <i key={i} className={i < r[3]! ? 'on' : d && i >= r[2]! - d.criteria.filter((c) => c[3] === 'pending').length ? 'you' : d ? '' : 'none'} style={{ '--i': i } as React.CSSProperties} />)}</div>{d ? <ul className="crit">{d.criteria.slice().sort((a, b) => (a[3] === 'pass' ? 1 : 0) - (b[3] === 'pass' ? 1 : 0)).map((c) => <li key={c[0]}><span className={c[3] === 'pass' ? 'ok' : c[3] === 'fail' ? 'bad' : 'wait'}><Icon n={c[3] === 'pass' ? 'ok' : c[3] === 'fail' ? 'x' : 'hand'} s={13} /></span><span lang="en">{c[1]}</span><small>{c[3] === 'pending' ? '要你試' : how[c[2]]}</small></li>)}</ul> : <p className="note">灰色是沒過，或是要由人來試的項目。草圖只放了進行中兩張訂單的逐項內容。</p>}</> : <p className="note">這張訂單還沒有驗收過。</p>)}
    {t === 'use' && <dl className="facts">{[['AI 工作時間', o.work ? dur(o.work * 1000) : '當時沒有記錄'], ['token', wan(o.total)], ['換算費用（不是帳單）', o.tok ? usd(cost(o.tok)) : '當時沒有記錄'], ['模型', o.tok ? 'claude-opus-5-6' : '當時沒有記錄']].map(([a, b]) => <div key={a}><dt>{a}</dt><dd className="num">{b}</dd></div>)}</dl>}
    {t === 'req' && <p className="req" lang="en">{o.req}</p>}
  </Panel>;
}

/* ---------- adding a project: each answer puts a card on the canvas ---------- */
const ADD = [{ t: '資料夾', i: 'folder', q: '要加入哪個資料夾？', o: [] as string[], n: '選好之後，下面會自動填上建議值' }, { t: '參考文件', i: 'docs', q: 'AI 動手前要先讀哪些？', o: ['CLAUDE.md', 'README.md', 'docs/'], n: '從資料夾裡找到的，可以取消', many: true }, { t: '交付方式', i: 'send', q: '做好的成果送到哪裡？', o: ['在 GitHub 開合併請求', '留在這台機器的分支上', '直接寫進資料夾'], n: '找到主線 main 和遠端 origin' }, { t: '誰來做', i: 'people', q: '由哪個 AI 做，誰付錢？', o: ['Claude Code，用你的訂閱', 'Codex CLI，用你的訂閱'], n: '每台機器登入一次，所有專案共用，加入專案時不用再登入' }, { t: '自動程度', i: 'bolt', q: '可以自己開始、驗收、送出嗎？', o: ['可以，我只在最後合併', '每一步都先問我'], n: '之後隨時可以改' }, { t: '專案檢查', i: 'flask', q: '要找出專案的檢查並試跑嗎？', o: ['好，找到後試跑一次', '先不要'], n: '試跑在隔離的地方，不會改到檔案' }];
/** What requests are made with: the program of the service, where this machine has it, else plain git. */
type Has = 'ready' | 'login' | 'none'; const HAS: [Has, string][] = [['ready', '已安裝並登入'], ['login', '還沒登入'], ['none', '沒有安裝']];
const TOOLS = { github: { cmd: 'gh', name: 'GitHub', page: 'https://github.com/cli/cli#installation', gain: '就能自動開好合併請求，你只要合併。', without: '沒有它也能用：Vigivela 會推送分支，再給你一個填好內容的連結，由你送出。' }, gitlab: { cmd: 'glab', name: 'GitLab', page: 'https://docs.gitlab.com/cli/', gain: '就能在請求被關閉時知道，取消訂單時也會一起關掉。', without: '沒有它也能用：Git 照樣會開好合併請求。' } } as const;
const Install = ({ t }: { t: (typeof TOOLS)[keyof typeof TOOLS] }) => <a className="btn plain sm" href={t.page} target="_blank" rel="noopener noreferrer">{t.cmd} 安裝說明<span className="sr">（另開新分頁）</span><span aria-hidden="true">↗</span></a>;
function Tool({ at, has, plain, setPlain, check }: { at: 'github' | 'gitlab'; has: Has; plain: boolean; setPlain: (v: boolean) => void; check: () => void }) {
  const t = TOOLS[at]; const [busy, setBusy] = useState(false); const again = () => { setBusy(true); setTimeout(() => { setBusy(false); check(); }, 900); };
  return <div className={`tool ${has}`} role="status"><Icon n={has === 'ready' ? 'ok' : 'alert'} s={18} /><div>
    {has === 'ready' ? <><b>{plain ? '只用 Git' : `用 ${t.cmd} 開合併請求`}</b><p>{plain ? t.without.replace('沒有它也能用：', '') : `這台機器已經安裝並登入 ${t.cmd}，所以預設使用。`}</p></>
      : has === 'login' ? <><b>{t.cmd} 已安裝，但還沒登入</b><p>在終端機執行 <code>{t.cmd} auth login</code>，{t.gain}現在先用 Git。</p></>
      : <><b>建議安裝 {t.cmd}</b><p>這台機器沒有找到 {t.cmd}。裝好並登入後，{t.gain}{t.without}</p></>}
    <div className="tool-a">{has === 'ready' ? <button type="button" className="btn plain sm" onClick={() => setPlain(!plain)}>{plain ? `改用 ${t.cmd}` : '改成只用 Git'}</button> : <>{has === 'none' && <Install t={t} />}<button type="button" className="btn plain sm" onClick={again} disabled={busy}>{busy ? <><Spin s={13} />檢查中</> : '重新檢查'}</button></>}</div></div></div>;
}
const LOGS: [number, string][] = [[2, '兩個都已登入'], [1, '只登入 Claude Code'], [0, '都還沒登入']];
function Login({ n, check }: { n: number; check: () => void }) {
  const [busy, setBusy] = useState(false); const again = () => { setBusy(true); setTimeout(() => { setBusy(false); check(); }, 900); };
  return <div className="tool" role="status"><Icon n="alert" s={18} /><div><b>{n ? 'Codex CLI 還沒登入' : '還沒有登入任何 AI'}</b><p>在終端機執行 <code>vigivela login</code>，登入一次就好。{n ? '不用 Codex CLI 的話，可以不理它。' : '你也可以先加入專案，登入後再選由誰來做；在那之前訂單會等著。'}</p><div className="tool-a"><button type="button" className="btn plain sm" onClick={again} disabled={busy}>{busy ? <><Spin s={13} />檢查中</> : '重新檢查'}</button></div></div></div>;
}
const Both = ({ has }: { has: Has }) => <div className="both"><p>這台機器上可以開合併請求的工具：</p><ul>{(['github', 'gitlab'] as const).map((k) => <li key={k}><Mark n={k} s={16} /><b>{TOOLS[k].cmd}</b><span>{HAS.find((x) => x[0] === has)![1]}</span>{has === 'none' && <Install t={TOOLS[k]} />}</li>)}</ul></div>;
/** Chooses a folder of the machine the service runs on: the browser's own chooser never tells a page the path. */
const tree = data.folders as unknown as Record<string, [string, [string, string] | null][]>; const HOME = PROJECTS[0]!.path.split('/').slice(0, 3).join('/'); const join = (a: string, b: string) => (a === '/' ? `/${b}` : `${a}/${b}`);
const gitOf = (p: string) => { const i = p.lastIndexOf('/'); return tree[p.slice(0, i) || '/']?.find((x) => x[0] === p.slice(i + 1))?.[1] ?? null; };
const Repo = ({ g }: { g: [string, string] }) => <small className="repo" title={g[1] || '沒有遠端'}><Mark n={g[0]} s={15} />{g[0] === 'git' ? (g[1] ? g[1].split('/')[0] : '沒有遠端') : PLACES[g[0]]}</small>;
function FolderDialog({ open, set, pick, taken }: { open: boolean; set: (v: boolean) => void; pick: (p: string) => void; taken: string[] }) {
  const [at, setAt] = useState(HOME); const [sel, setSel] = useState(''); const go = (p: string) => { setAt(p); setSel(''); };
  const parts = at.split('/').filter(Boolean); const want = sel ? join(at, sel) : at; const used = taken.includes(want); const top = want === '/' || want === '/home' || want === HOME;
  return <GlassDialog open={open} onOpenChange={set}><GlassDialogContent className="w-[min(35rem,calc(100%-1.5rem))]" tint={0.86}><GlassDialogTitle>選擇資料夾</GlassDialogTitle>
    <GlassDialogDescription>這裡是執行 Vigivela 的機器（my-server）上的資料夾。</GlassDialogDescription>
    <div className="pk"><div className="pk-at"><button type="button" className="sq" aria-label="上一層" disabled={at === '/'} onClick={() => go(at.slice(0, at.lastIndexOf('/')) || '/')}><Icon n="up" s={17} /></button><nav aria-label="目前的資料夾"><button type="button" onClick={() => go('/')} aria-label="最上層">/</button>{parts.map((x, i) => <span key={i}>{i > 0 && <i>/</i>}<button type="button" onClick={() => go(`/${parts.slice(0, i + 1).join('/')}`)}>{x}</button></span>)}</nav>{at !== HOME && <button type="button" className="pk-home" onClick={() => go(HOME)}>家目錄</button>}</div>
      <ul key={at}>{(tree[at] ?? []).map(([n, git]) => { const p = join(at, n); return <li key={n} className={sel === n ? 'on' : ''}><button type="button" aria-pressed={sel === n} onClick={() => setSel(n)} onDoubleClick={() => go(p)}><Icon n="folder" s={18} /><span>{n}</span>{taken.includes(p) ? <small>已加入</small> : null}{git && <Repo g={git} />}</button><button type="button" className="sq" aria-label={`打開 ${n}`} onClick={() => go(p)}><Icon n="next" s={16} /></button></li>; })}{!(tree[at] ?? []).length && <li className="pk-none">裡面沒有其他資料夾</li>}</ul>
      <p className="pk-want">{used ? '這個資料夾已經加入了' : top ? '選一個資料夾；連按兩下，或按右邊的箭頭，可以打開它' : want}</p></div>
    <GlassDialogFooter><GlassDialogClose>取消</GlassDialogClose><GlassDialogClose variant="solid" disabled={used || top} onClick={() => pick(want)}>選擇{used || top ? '' : ` ${want.split('/').at(-1)}`}</GlassDialogClose></GlassDialogFooter></GlassDialogContent></GlassDialog>;
}

function Add(p: Shared) {
  const [dir, setDir] = useState(''); const [open, setOpen] = useState(false); const git = dir ? gitOf(dir) : null; const far = git && git[1] ? (git[0] === 'git' ? git[1].split('/')[0]! : PLACES[git[0]]!) : '';
  const [has, setHas] = useState<Has>('ready'); const [logs, setLogs] = useState(2); const login = (n: number) => { setLogs(n); setAns((s) => ({ ...s, 3: n ? (s[3]!.length && s[3]![0]! < n ? s[3]! : [0]) : [] })); }; const [plain, setPlain] = useState(false); const kind = git && (git[0] === 'github' || git[0] === 'gitlab') ? git[0] : null; const prog = kind && has === 'ready' && !plain ? TOOLS[kind].cmd : 'Git';
  const said = (i: number, x: number) => (i === 2 && x === 1 && dir && !git ? '在這裡建立 Git，留在分支上' : i === 2 && x === 0 ? (!far ? '在 GitHub 或 GitLab 開合併請求' : kind === 'gitlab' || (kind && prog === 'gh') ? `在 ${far} 開合併請求` : `推到 ${far}，由你送出合併請求`) : ADD[i]!.o[x]!); const [ready, setReady] = useState(false); const [ans, setAns] = useState<Record<number, number[]>>({ 1: [0, 1], 2: [0], 3: [0], 4: [0], 5: [0] });
  useEffect(() => { setReady(false); if (!dir) return; setAns((s) => ({ ...s, 2: [gitOf(dir)?.[1] ? 0 : 1] })); const t = setTimeout(() => setReady(true), 1100); return () => clearTimeout(t); }, [dir]);
  const val = (i: number) => (ans[i]!.map((x) => said(i, x)).join('、') || (i === 3 ? '還沒選，訂單會等著' : '不讀')) + (i === 2 && ans[2]![0] === 0 && kind ? `（用 ${prog}）` : ''); const name = dir.split('/').filter(Boolean).at(-1) ?? '';
  const row = (a: (typeof ADD)[number], i: number) => <section key={a.t} className={`set ${i && !ready ? 'later' : ''}`} style={{ '--i': i } as React.CSSProperties}>
    <div className="set-l"><span className="tile"><Icon n={a.i} /></span><div><h2>{a.t}</h2><p>{a.q}</p></div></div>
    <fieldset disabled={i > 0 && !ready}><legend className="sr">{a.t}</legend>{i === 0 && <div className={`file ${dir ? 'on' : ''}`}><button type="button" className={`btn ${dir ? 'plain' : ''}`} onClick={() => setOpen(true)}><Icon n="folder" s={17} />{dir ? '換一個' : '選擇資料夾'}</button><span className={dir ? 'path' : ''}>{dir || '還沒有選擇資料夾'}</span>{git && <Repo g={git} />}</div>}<div className="opts">{a.o.map((o, j) => { const on = ready && ans[i]!.includes(j); const no = ready && ((i === 2 && j === 0 && !far) || (i === 3 && j >= logs)); return <label key={o} className={`${on ? 'on' : ''} ${no ? 'no' : ''}`}><input type={a.many ? 'checkbox' : 'radio'} name={`a${i}`} disabled={no} checked={on} onChange={() => setAns((s) => ({ ...s, [i]: a.many ? (on ? s[i]!.filter((x) => x !== j) : [...s[i]!, j].sort()) : [j] }))} />{i === 2 && j === 0 && far && ready && <Mark n={git![0]} s={17} />}<span>{said(i, j)}</span>{i === 3 && ready && <small className={j < logs ? 'in' : ''}>{j < logs ? <><Icon n="ok" s={13} />已登入</> : '還沒登入'}</small>}</label>; })}</div>
      <small>{i === 0 && dir && !ready ? <><Spin s={13} />正在看這個資料夾裡有什麼</> : i === 2 && ready ? (!git ? '這個資料夾還沒有 Git。加入時會建立，並把現在的內容存成第一個版本' : far ? `遠端 origin 在 ${git[1]}` : '這個資料夾有用 Git，但沒有設定遠端') : a.n}</small>{i === 3 && ready && <>{logs < 2 && <Login n={logs} check={() => login(2)} />}<div className="try"><b>草圖專用</b><span>如果這台機器：</span>{LOGS.map(([k, w]) => <button key={k} type="button" aria-pressed={logs === k} onClick={() => login(k)}>{w}</button>)}</div></>}{i === 2 && ready && (kind ? ans[2]![0] === 0 && <Tool at={kind as 'github' | 'gitlab'} has={has} plain={plain} setPlain={setPlain} check={() => setHas('ready')} /> : !far && <Both has={has} />)}{i === 2 && ready && (kind || !far) && <div className="try"><b>草圖專用</b><span>如果這台機器：</span>{HAS.map(([k, w]) => <button key={k} type="button" aria-pressed={has === k} onClick={() => setHas(k)}>{w}</button>)}</div>}</fieldset></section>;
  const side = <aside className="insp last" aria-label="總結"><div className="insp-h"><small>{ready ? '都準備好了' : '先選一個資料夾'}</small><h2>{ready ? `加入 ${name}` : '新增專案'}</h2><p>{ready ? '其他項目已經填好建議值，不改也可以直接加入。' : '選好之後，其他項目會自動填上建議值。'}</p></div><div className="insp-in"><dl className="facts">{ADD.map((a, i) => <div key={a.t} className={ready ? '' : 'later'}><dt>{a.t}</dt><dd>{ready ? (i ? val(i) : dir) : ''}</dd></div>)}</dl><div className="acts"><button type="button" className="btn" disabled={!ready} onClick={() => { p.setList((l) => (l.some((x) => x.path === dir) ? l : [...l, { id: name, path: dir, dot: '#5b6270', way: '' }])); location.hash = 'projects'; }}>加入專案</button><a className="btn plain" href="#projects">取消</a></div><p className="note">建議值和指令 vigivela init 提議的一樣。加入之後都可以再改。</p></div></aside>;
  return <Frame {...p} here="add" trail={[{ t: '專案', href: '#projects' }]} name="新增專案" side={side}><div className="sets">{ADD.map(row)}</div><FolderDialog open={open} set={setOpen} pick={setDir} taken={p.list.map((x) => x.path)} /></Frame>;
}

type Shared = { list: Proj[]; setList: (f: (l: Proj[]) => Proj[]) => void; dark: boolean; setDark: (v: boolean) => void };
function App() {
  const [h, setH] = useState(() => location.hash.slice(1)); const [list, setList] = useState<Proj[]>(PROJECTS); const [dark, setDark] = useState(() => new URLSearchParams(location.search).get('dark') === '1');
  useEffect(() => { const f = () => { setH(location.hash.slice(1)); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  useEffect(() => { document.documentElement.classList.toggle('dark', dark); document.documentElement.style.colorScheme = dark ? 'dark' : 'light'; }, [dark]);
  const s: Shared = { list, setList, dark, setDark }; const o = h.startsWith('order-') ? every.find((x) => hrefOf(x) === `#${h}`) : undefined; const at = list.find((x) => x.id === h);
  return o ? <OrderPage key={h} o={o} {...s} /> : at ? <Project key={h} at={at} {...s} /> : h === 'add' ? <Add {...s} /> : <Projects {...s} />;
}
createRoot(document.getElementById('root')!).render(<App />);
