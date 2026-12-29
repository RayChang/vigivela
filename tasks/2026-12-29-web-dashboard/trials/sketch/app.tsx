import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { GlassButton, GlassTabs, GlassSlideToConfirm } from '@/components/liquid-glass';
import { GlassDialog, GlassDialogContent, GlassDialogTitle, GlassDialogDescription, GlassDialogClose, GlassDialogFooter } from '@/components/liquid-glass/glass-dialog';
import { GlassInput } from '@/components/liquid-glass/glass-input';
import data from './data.json';

type Ev = [string, string, string, string, string];
type Order = { id: string; req: string; created: string; closed: string | null; outcome: string | null; state: string; ev: Ev[]; tok: { fresh: number; out: number; read: number; write: number }; phase: Record<string, number>; work: number; reviews: number[][]; pr: string | null; total: number };
const orders = (data.orders as unknown as Order[]).slice().reverse();
const NOW = Date.parse(data.now);
const tw = (s: string, withDate = true) => { const d = new Date(Date.parse(s) + 8 * 36e5).toISOString(); return withDate ? `${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}` : d.slice(11, 16); };
const dur = (ms: number) => { const s = Math.round(ms / 1000); if (s < 60) return `${s} 秒`; const m = Math.round(s / 60); if (m < 60) return `${m} 分鐘`; return `${Math.floor(m / 60)} 小時${m % 60 ? ` ${m % 60} 分` : ''}`; };
const wan = (n: number) => (n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()} 萬` : n.toLocaleString());
// Opus 5.6 list price, USD per million: output 20, cache read 0.20, fresh input 4, cache write 5 (5 min) or 8 (1 h).
const cost = (t: Order['tok']) => { const base = (t.fresh * 4 + t.out * 20 + t.read * 0.2) / 1e6; return [base + (t.write * 5) / 1e6, base + (t.write * 8) / 1e6] as const; };
const usd = ([a, b]: readonly [number, number]) => (b === 0 ? 'US$0' : `US$${a.toFixed(a < 10 ? 1 : 0)}–${b.toFixed(b < 10 ? 1 : 0)}`);
const kindOf = (o: Order) => (o.state === 'waiting_for_person' || o.state === 'blocked' ? 'wait' : o.closed === null ? 'run' : o.outcome === 'succeeded' ? 'ok' : o.outcome === 'failed' ? 'bad' : 'off');
const LABEL = { wait: '等你處理', run: '進行中', ok: '已完成', bad: '失敗', off: '已取消' } as const;
type Kind = keyof typeof LABEL;

const STAGES = ['擬訂單', '核對', '執行', '驗收', '交付', '等你合併', '完成'];
const stageOf = (e: Ev, prev: number): number => ({ intake_started: 0, objections_raised: 0, negotiation_requested: 1, admitted: 2, claimed: 2, question_asked: 2, clarification: 2, correction: 2, change_denied: 2, submitted: 3, limit_reached: 3, accepted: 4, delivered: 5, merged: 6 } as Record<string, number>)[e[0]] ?? prev;
const WORDS: Record<string, string> = { intake_started: '把需求寫成訂單', negotiation_requested: '另一個 AI 核對訂單', objections_raised: '核對提出異議，訂單改寫', admitted: '訂單成立', claimed: '開始執行', submitted: '交出成果，開始驗收', correction: '驗收發現問題，退回修正', question_asked: '停下來問你', clarification: '你回答了問題', limit_reached: '次數用完，停下來等你', accepted: '驗收通過', delivered: '送出合併請求', merged: '已合併，訂單結束', failed: '訂單以失敗結束', cancelled: '你取消了訂單', change_denied: '要求修改訂單，被規則拒絕', joined: '併入這一組訂單', retry: '再試一次' };

function Badge({ k }: { k: Kind }) {
  const c = { wait: 'bg-call text-[#1c0d02]', run: 'bg-[#12345a] text-[#b9d9fb]', ok: 'bg-[#12331a] text-[#a7ebb4]', bad: 'bg-[#431b1c] text-[#ffc0c0]', off: 'bg-[#22262e] text-mute' }[k];
  const i = { wait: <path d="M8 4v5M8 11.6v.4" />, run: <path d="M6 4.5 11 8l-5 3.5z" fill="currentColor" stroke="none" />, ok: <path d="m4.5 8.3 2.4 2.4 4.600-5" />, bad: <path d="m5 5 6 6m0-6-6 6" />, off: <path d="M4.5 8h7" /> }[k];
  return <span className={`inline-flex shrink-0 items-center gap-1 rounded-full py-0.5 pr-2.5 pl-1.5 text-[13px] font-medium whitespace-nowrap ${c}`}><svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{i}</svg>{LABEL[k]}</span>;
}
const Panel = ({ title, note, children, className = '' }: { title: string; note?: string; children: ReactNode; className?: string }) => (
  <section className={`rounded-2xl border border-line bg-panel p-5 ${className}`}><h2 className="m-0 text-[17px] font-semibold">{title}</h2>{note && <p className="mt-1 mb-0 text-[13.5px] text-mute">{note}</p>}<div className="mt-4">{children}</div></section>
);

/** The line every order travels. `at` places the open orders on it. */
function Line({ at, done, visits }: { at: { stage: number; kind: Kind; label: string; href?: string }[]; done: number; visits?: { n: number; ms: number }[] }) {
  const X = (i: number) => 70 + i * 143; const Y = 92; const reach = Math.max(done, ...at.map((a) => a.stage));
  return (
    <div className="dots overflow-x-auto rounded-2xl border border-line">
      <svg viewBox={visits ? '0 0 1000 176' : '0 0 1000 212'} className="block min-w-[860px]" role="img" aria-label={`訂單流程：${at.map((a) => `${a.label} 在「${STAGES[a.stage]}」${LABEL[a.kind]}`).join('；')}`}>
        <line x1={X(0)} x2={X(6)} y1={Y} y2={Y} stroke="#2b313c" strokeWidth="3" />
        {reach > 0 && <line x1={X(0)} x2={X(reach)} y1={Y} y2={Y} stroke="#338ced" strokeWidth="3" className="flow" />}
        {reach > 0 && [0, 1, 2, 3].map((i) => <circle key={i} r="4" fill="#9bd0ff" className="mover"><animateMotion dur="4.8s" begin={`${-i * 1.2}s`} repeatCount="indefinite" path={`M${X(0)} ${Y} L${X(reach)} ${Y}`} /></circle>)}
        {visits && visits[2]!.n > 1 && <g><path d={`M${X(3)} ${Y - 20} C ${X(3) - 10} 26, ${X(2) + 10} 26, ${X(2) + 3} ${Y - 25}`} fill="none" stroke="#a2abb9" strokeWidth="2" className="flow" /><text x={(X(2) + X(3)) / 2} y="30" textAnchor="middle" fill="#a2abb9" fontSize="13">退回修正 {visits[2]!.n - 1} 次</text></g>}
        {STAGES.map((s, i) => {
          const here = at.filter((a) => a.stage === i); const wait = here.some((a) => a.kind === 'wait'); const on = here.length > 0; const past = i < reach || (i === 6 && done === 6);
          const c = wait ? '#ff8a3d' : on ? '#338ced' : past ? '#1b3f66' : '#1a1e26';
          return <g key={s}>
            {on && <circle cx={X(i)} cy={Y} r="17" fill="none" stroke={c} strokeWidth="2.5" className="ring" />}
            <circle cx={X(i)} cy={Y} r="17" fill={c} stroke={on ? '#fff' : past ? '#338ced' : '#39414e'} strokeWidth="2" />
            {wait ? <path d={`M${X(i)} ${Y - 8}v9M${X(i)} ${Y + 6}v.6`} stroke="#1c0d02" strokeWidth="3.2" strokeLinecap="round" /> : past && !on ? <path d={`m${X(i) - 6} ${Y}l4 4.5 8-8.500`} fill="none" stroke="#cfe6ff" strokeWidth="2.4" strokeLinecap="round" /> : on ? <path d={`M${X(i) - 4} ${Y - 6}l10 6-10 6z`} fill="#fff" /> : null}
            <text x={X(i)} y={Y + 42} textAnchor="middle" fill={on ? '#fff' : '#a2abb9'} fontSize="15" fontWeight={on ? 600 : 400}>{s}</text>
            {visits && visits[i]!.ms > 0 && <text x={X(i)} y={Y + 62} textAnchor="middle" fill="#a2abb9" fontSize="13">{dur(visits[i]!.ms)}</text>}
            {!visits && here.map((a, j) => <a key={a.label} href={a.href}><rect x={X(i) - 66} y={Y + 54 + j * 30} width="132" height="25" rx="12.5" fill={a.kind === 'wait' ? '#ff8a3d' : '#12345a'} /><text x={X(i)} y={Y + 71 + j * 30} textAnchor="middle" fontSize="13" fontWeight="600" fill={a.kind === 'wait' ? '#1c0d02' : '#cfe6ff'}>{a.label}</text></a>)}
          </g>;
        })}
      </svg>
    </div>
  );
}

function Top({ trail, right }: { trail: { t: string; href?: string }[]; right?: ReactNode }) {
  return <header className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 md:px-6">
    <a href="#projects" className="flex items-center gap-2.5 text-ink no-underline"><svg width="30" height="22" viewBox="0 0 30 22" aria-hidden="true"><path d="M3 4 11 18 19 4" fill="none" stroke="#338ced" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" /><circle cx="26" cy="4" r="3.5" fill="#ff8a3d" /></svg><b className="text-[18px] tracking-tight">Vigivela</b></a>
    <nav aria-label="位置" className="flex flex-wrap items-center gap-2 text-mute">{trail.map((x) => <span key={x.t} className="flex items-center gap-2"><span aria-hidden="true" className="text-[#59616f]">/</span>{x.href ? <a className="text-mute hover:text-ink" href={x.href}>{x.t}</a> : <span className="text-ink">{x.t}</span>}</span>)}</nav>
    <div className="ml-auto flex items-center gap-2">{right}</div>
  </header>;
}

const waiting = orders.filter((o) => kindOf(o) === 'wait');
const running = orders.filter((o) => kindOf(o) === 'run');
const short = (o: Order) => (o.id.endsWith('7HS') ? '第一張' : '第二張');

function CallOut({ big, onSent }: { big?: boolean; onSent?: () => void }) {
  const o = waiting[0]!; const since = NOW - Date.parse(o.ev.at(-1)![3]);
  const [picked, pick] = useState<number | null>(null); const [sent, send] = useState(false); const [text, setText] = useState('');
  const picks = ['第一個做法（AI 建議）', '第二個做法', '第三個做法（AI 不建議）'];
  if (big && sent) return <section role="status" className="up mt-5 rounded-3xl border border-[#1f5a2c] bg-[#0f2415] p-6"><h2 className="m-0 text-[22px]">答案送出了，訂單會自己繼續</h2><p className="mb-0 text-[#b9d8c0]">下一步輪到 Claude Code：照你的回答接著執行。這是草圖，沒有真的送出。</p></section>;
  return <section aria-label="等你處理" className="up relative mt-5 overflow-hidden rounded-3xl bg-call p-5 text-[#1c0d02] md:p-7">
    <span aria-hidden="true" className="sweep mover absolute inset-y-0 left-0 w-1/4 bg-gradient-to-r from-transparent via-white/25 to-transparent" />
    <div className="relative flex flex-wrap items-end justify-between gap-5">
      <div className="max-w-[760px]">
        <p className="m-0 text-[15px] font-semibold">訂單停在這裡等你，已經 {dur(since)}</p>
        <h2 className="mt-1 mb-0 text-[26px] leading-tight font-bold md:text-[34px]">{big ? '下一步：選一個答案，它就會繼續' : '下一步：回答 1 個問題'}</h2>
        <p className="mt-2 mb-0 text-[16px]">AI 的問題（原文）：“One of the project’s own checks cannot pass here, and not because of this change. How should the order go on?”</p>
      </div>
      {!big && <a href="#order-map" className="flex h-12 items-center gap-2 rounded-full bg-[#1c0d02] px-6 text-[16px] font-semibold text-white no-underline">去回答 <span aria-hidden="true" className="nudge">→</span></a>}
    </div>
    {big && <div className="relative mt-5 grid gap-2.5">
      {picks.map((p, i) => <button key={p} type="button" aria-pressed={picked === i} onClick={() => pick(i)} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border-2 px-4 py-2.5 text-left text-[16px] font-medium ${picked === i ? 'border-[#1c0d02] bg-[#1c0d02] text-white' : 'border-[#1c0d02]/35 bg-[#ffb27f] text-[#1c0d02]'}`}><span className={`grid size-6 shrink-0 place-items-center rounded-full border-2 text-[13px] font-bold ${picked === i ? 'border-white' : 'border-current'}`}>{i + 1}</span>{p}</button>)}
      <label className="mt-1 text-[14px] font-medium" htmlFor="own">或自己寫</label>
      <textarea id="own" value={text} onChange={(e) => setText(e.target.value)} rows={2} className="w-full resize-y rounded-2xl border-2 border-[#1c0d02]/35 bg-[#ffe3d0] p-3 text-[16px] text-[#1c0d02]" />
      <div className="mt-1 flex flex-wrap items-center gap-3"><button type="button" disabled={picked === null && !text.trim()} onClick={() => { send(true); onSent?.(); }} className="h-12 cursor-pointer rounded-full bg-[#1c0d02] px-7 text-[16px] font-semibold text-white disabled:cursor-not-allowed disabled:bg-[#7a4a28] disabled:text-[#ffe3d0]">送出答案</button><span className="text-[14px]">送出後由 Claude Code 接著做，你不用再做別的。</span></div>
    </div>}
  </section>;
}

function Tokens() {
  const days = Object.entries(data.days as Record<string, Record<string, number>>).map(([d, v]) => ({ d, t: Object.values(v).reduce((a, b) => a + b, 0) })).sort((a, b) => a.d.localeCompare(b.d));
  const top = 4e7; const [on, set] = useState<string | null>(null);
  return <div><div className="relative ml-14 h-[190px]">
    {[0, 1, 2, 3, 4].map((g) => <div key={g} className="absolute inset-x-0 border-t border-line" style={{ bottom: `${g * 25}%` }}><span className="num absolute -top-2.5 -left-14 w-12 text-right text-[13px] text-mute">{g === 0 ? '0' : `${g},000萬`}</span></div>)}
    <div className="absolute inset-0 flex justify-around">{days.map((x, i) => <button key={x.d} type="button" aria-label={`${x.d}：${wan(x.t)} tokens`} onPointerEnter={() => set(x.d)} onPointerLeave={() => set(null)} onFocus={() => set(x.d)} onBlur={() => set(null)} className="relative flex h-full w-16 cursor-default items-end justify-center border-0 bg-transparent p-0">
      <span className="bar block w-6 rounded-t" style={{ height: `${(x.t / top) * 100}%`, background: on === x.d ? '#84b9f3' : '#338ced', animationDelay: `${i * 90}ms` }} />
      <span className="num absolute text-[13px] text-ink" style={{ bottom: `calc(${(x.t / top) * 100}% + 4px)` }}>{wan(x.t)}</span></button>)}</div>
  </div><div className="ml-14 flex justify-around pt-2">{days.map((x) => <span key={x.d} className="num w-16 text-center text-[13px] text-mute">{x.d}</span>)}</div></div>;
}
const sum = (f: (o: Order) => number) => orders.reduce((a, o) => a + f(o), 0);
const all = { fresh: sum((o) => o.tok.fresh), out: sum((o) => o.tok.out), read: sum((o) => o.tok.read), write: sum((o) => o.tok.write) };
const PH: Record<string, string> = { intake: '擬訂單', negotiation: '核對', execution: '執行', retry: '重做', evaluation: '驗收' };

function Project() {
  const [f, setF] = useState('all'); const [find, setFind] = useState('');
  const closed = orders.filter((o) => o.closed); const ok = closed.filter((o) => o.outcome === 'succeeded').length; const reviewed = closed.filter((o) => o.reviews.length > 0); const once = reviewed.filter((o) => o.reviews.length === 1).length;
  const n = (k: Kind) => orders.filter((o) => kindOf(o) === k).length;
  const shown = orders.filter((o) => (f === 'all' || kindOf(o) === f) && o.req.toLowerCase().includes(find.trim().toLowerCase()));
  const phases = Object.entries(PH).map(([k, t]) => ({ t, v: sum((o) => o.phase[k] ?? 0) })); const max = Math.max(...phases.map((p) => p.v));
  const total = phases.reduce((a, p) => a + p.v, 0);
  return <><Top trail={[{ t: 'acme' }]} right={<GlassButton size="md" onClick={() => { location.hash = 'projects'; }}>所有專案</GlassButton>} />
    <main className="mx-auto max-w-[1240px] px-4 pb-20 md:px-6">
      <h1 className="m-0 text-[34px] leading-tight font-semibold tracking-tight">acme</h1>
      <CallOut />
      <div className="up mt-4" style={{ animationDelay: '80ms' }}><Line done={0} at={[...waiting.map((o) => ({ stage: 2, kind: 'wait' as Kind, label: `${short(o)}　等你`, href: '#order-map' })), ...running.map((o) => ({ stage: 2, kind: 'run' as Kind, label: `${short(o)}　執行中`, href: '#order-dark' }))]} /></div>
      <dl className="mt-4 mb-0 grid grid-cols-2 gap-px overflow-hidden rounded-2xl border border-line bg-line lg:grid-cols-4">
        {[['完成率', `${Math.round((ok / closed.length) * 100)}%`, `${closed.length} 張結束，${ok} 張完成`], ['一次就過驗收', `${once} / ${reviewed.length}`, '沒有被退回修正的訂單'], ['用掉的 token', wan(all.fresh + all.out + all.read + all.write), `AI 工作 ${dur(sum((o) => o.work) * 1000)}`], ['換算費用', usd(cost(all)), '照 API 牌價估算；你用的是訂閱，這不是帳單']].map(([t, v, s]) => <div key={t} className="bg-panel p-5"><dt className="text-[14px] text-mute">{t}</dt><dd className="num m-0 mt-1 text-[28px] leading-tight font-semibold tracking-tight">{v}</dd><dd className="m-0 mt-1 text-[13.5px] text-mute">{s}</dd></div>)}
      </dl>
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="每天的 token 用量" note="目前只用過一個模型：claude-opus-5-6。有第二個時，每根柱子會分色疊起來。"><Tokens /></Panel>
        <Panel title="token 花在哪個步驟" note={`執行佔 ${Math.round((phases[2]!.v / total) * 100)}%，驗收佔 ${Math.round((phases[4]!.v / total) * 100)}%。`}><div className="grid gap-3.5">{phases.map((p, i) => <div key={p.t} title={`${p.t}：${wan(p.v)}`} className="grid grid-cols-[56px_minmax(0,1fr)_76px] items-center gap-3"><span className="text-[14px]">{p.t}</span><span className="block h-4"><span className="barx block h-full rounded-r bg-flow" style={{ width: `${(p.v / max) * 100}%`, animationDelay: `${i * 70}ms` }} /></span><span className="num text-right text-[14px]">{wan(p.v)}</span></div>)}</div></Panel>
      </div>
      <Panel className="mt-4" title="各模型的用量與換算費用" note="快取寫入有兩種價格（保留 5 分鐘或 1 小時），現有紀錄沒有分，所以費用是一個範圍。"><div className="overflow-x-auto"><table className="num w-full min-w-[640px] border-collapse text-right text-[14.5px]"><thead className="text-[13.5px] text-mute"><tr>{['模型', '新輸入', '輸出', '快取讀取', '快取寫入', '換算費用'].map((h, i) => <th key={h} className={`border-b border-line pb-2 font-medium ${i === 0 ? 'text-left' : ''}`}>{h}</th>)}</tr></thead><tbody><tr>{['claude-opus-5-6', wan(all.fresh), wan(all.out), wan(all.read), wan(all.write), usd(cost(all))].map((c, i) => <td key={i} className={`pt-3 ${i === 0 ? 'text-left font-medium' : ''}`}>{c}</td>)}</tr></tbody></table></div></Panel>
      <div className="mt-10 flex flex-wrap items-center justify-between gap-4"><h2 className="m-0 text-[24px] font-semibold tracking-tight">訂單</h2><GlassInput aria-label="搜尋訂單" placeholder="搜尋訂單" clearLabel="清除" value={find} onValueChange={(v: string) => setFind(v)} className="w-full sm:w-72" /></div>
      <div className="mt-3 overflow-x-auto py-1"><GlassTabs highlightClassName="bg-[#338ced]" aria-label="依狀態篩選" value={f} onValueChange={setF} options={[{ value: 'all', label: `全部 ${orders.length}` }, ...(Object.keys(LABEL) as Kind[]).map((k) => ({ value: k, label: `${LABEL[k]} ${n(k)}` }))]} /></div>
      <ul className="mt-3 mb-0 list-none overflow-hidden rounded-2xl border border-line bg-panel p-0">{shown.map((o) => { const k = kindOf(o); const href = o.id.endsWith('7HS') ? '#order-map' : o.id.endsWith('3ZH') ? '#order-dark' : `#order-${o.id.slice(-6)}`; const r = o.reviews.at(-1);
        return <li key={o.id} className="border-b border-line last:border-0"><a href={href} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3.5 text-ink no-underline hover:bg-[#181c23] md:grid-cols-[104px_minmax(0,1fr)_110px_90px_108px] ${k === 'wait' ? 'bg-[#2a1a0f]' : ''}`}><span className="order-2 md:order-none"><Badge k={k} /></span><span className="truncate" lang="en">{o.req}</span><span className="num hidden text-right text-[14px] text-mute md:block">{r ? `驗收 ${r[3]}/${r[2]}` : '尚未驗收'}</span><span className="num hidden text-right text-[14px] text-mute md:block">{wan(o.total)}</span><span className="num order-3 text-[14px] text-mute md:order-none md:text-right">{tw(o.created)}</span></a></li>; })}{shown.length === 0 && <li className="p-6 text-mute">沒有符合的訂單。</li>}</ul>
    </main></>;
}

function OrderPage({ o }: { o: Order }) {
  const [answered, setAnswered] = useState(false); const waits = kindOf(o) === 'wait'; const k: Kind = waits && answered ? 'run' : kindOf(o); let prev = 0; const visits = STAGES.map(() => ({ n: 0, ms: 0 }));
  const steps = o.ev.map((e, i) => { const next = o.ev[i + 1]; const st = stageOf(e, prev); const ms = (next ? Date.parse(next[3]) : o.closed ? Date.parse(e[3]) : NOW) - Date.parse(e[3]); if (['claimed', 'intake_started', 'negotiation_requested', 'submitted', 'accepted', 'delivered', 'merged'].includes(e[0])) visits[st]!.n++; if (e[0] !== 'question_asked') visits[st]!.ms += ms; prev = st; return { e, ms, last: !next }; });
  const r = o.reviews.at(-1); const waitMs = steps.filter((s) => ['question_asked', 'delivered', 'limit_reached'].includes(s.e[0])).reduce((a, s) => a + s.ms, 0);
  return <><Top trail={[{ t: 'acme', href: '#acme' }, { t: '訂單' }]} right={<GlassButton size="md" onClick={() => { location.hash = 'acme'; }}>回到訂單列表</GlassButton>} />
    <main className="mx-auto max-w-[1240px] px-4 pb-20 md:px-6">
      <Badge k={k} /><h1 className="mt-2 mb-0 max-w-[900px] text-[26px] leading-snug font-semibold tracking-tight" lang="en">{o.req}</h1>
      {waits && <CallOut big onSent={() => setAnswered(true)} />}
      <div className="up mt-4"><Line done={o.closed && o.outcome === 'succeeded' ? 6 : 0} at={o.closed ? [] : [{ stage: prev, kind: k, label: STAGES[prev]! }]} visits={visits} /></div>
      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Panel title="每一步" note="時間是停在那一步多久。"><ol className="m-0 list-none p-0">{steps.map(({ e, ms, last }, i) => { const w = last && k === 'wait'; const act = last && k === 'run'; const c = w ? '#ff8a3d' : act ? '#338ced' : ['correction', 'limit_reached', 'failed', 'change_denied', 'objections_raised'].includes(e[0]) ? '#eb6263' : '#4d6d92';
          return <li key={i} className="up relative grid grid-cols-[22px_minmax(0,1fr)_auto] gap-3 pb-4 last:pb-0" style={{ animationDelay: `${i * 45}ms` }}>{i < steps.length - 1 && <span aria-hidden="true" className="absolute top-5 bottom-0 left-[10px] w-0.5 bg-line" />}<svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">{(w || act) && <circle cx="11" cy="11" r="5" fill="none" stroke={c} strokeWidth="2" className="ring" />}<circle cx="11" cy="11" r="5" fill={c} /></svg><span className={w || act ? 'font-semibold' : ''}>{WORDS[e[0]] ?? e[0]}{(w || act) && <span className="ml-2 text-[13.5px] font-normal text-mute">現在在這裡</span>}</span><span className="num text-right text-[14px] text-mute">{tw(e[3])}{ms > 0 && <span className="ml-3 inline-block w-[92px]">{dur(ms)}</span>}</span></li>; })}</ol></Panel>
        <div className="grid content-start gap-4">
          <Panel title="驗收">{r ? <><p className="num m-0 text-[28px] leading-tight font-semibold">{r[3]} / {r[2]} 項通過</p><div className="mt-3 flex gap-[3px]" aria-hidden="true">{Array.from({ length: r[2]! }, (_, i) => <span key={i} className="h-5 flex-1 rounded-[3px]" style={{ background: i < r[3]! ? '#2fbf4a' : '#3a414d' }} />)}</div><p className="mt-3 mb-0 text-[14px] text-mute">第 {r[0]} 次驗收，{tw(o.reviews.at(-1)![1] as unknown as string)}。正式版會逐項列出，並分清楚「實際跑過」和「只讀過」。</p></> : <p className="m-0 text-mute">還沒開始驗收。</p>}</Panel>
          <Panel title="用量"><dl className="m-0 grid grid-cols-[auto_1fr] gap-y-2.5">{[['AI 工作時間', dur(o.work * 1000)], ['等你的時間', dur(waitMs)], ['token', wan(o.total)], ['換算費用', usd(cost(o.tok))], ['模型', 'claude-opus-5-6']].map(([a, b]) => <div key={a} className="contents"><dt className="text-mute">{a}</dt><dd className="num m-0 text-right">{b}</dd></div>)}</dl></Panel>
          {o.pr && o.closed && <a href={o.pr} className="rounded-2xl border border-line bg-panel p-5 text-ink">在 GitHub 看合併請求 #{o.pr.split('/').pop()}</a>}
        </div>
      </div>
    </main></>;
}

const PROJECTS = [{ id: 'acme', path: '/home/me/acme', n: orders.length, wait: 1, run: 1 }, { id: 'acme-pilot', path: '/home/me/acme-pilot', n: 1, wait: 0, run: 0 }, { id: 'first-try', path: '/home/me/first-try', n: 0, wait: 0, run: 0 }];
const ADD = [{ t: '資料夾', q: '要加入哪個資料夾？', o: ['/home/me/one', '/home/me/two', '/home/me/three'], n: '只列出你家目錄底下的資料夾。' }, { t: '參考文件', q: 'AI 動手前要先讀哪些文件？', o: ['README.md', 'AGENTS.md', 'docs/'], n: '從資料夾裡找到的，可以取消勾選。', many: true }, { t: '交付方式', q: '做好的成果要送到哪裡？', o: ['在 GitHub 開合併請求（建議）', '留在這台機器的分支上', '直接寫進資料夾'], n: '主線：develop，遠端：origin。' }, { t: '誰來做', q: '由哪個 AI 執行，誰付錢？', o: ['Claude Code，用你的訂閱', 'Codex CLI，用你的訂閱'], n: '登入要在終端機做，這裡只能選已經登入的。' }, { t: '自動程度', q: '可以自己開始、驗收、送出嗎？', o: ['可以，我只在最後合併', '每一步都先問我'], n: '接著會找出專案的檢查指令，問過你才試跑。' }];

function Projects() {
  const [list, setList] = useState(PROJECTS); const [gone, setGone] = useState<(typeof PROJECTS)[number] | null>(PROJECTS[0]!); const demo = new URLSearchParams(location.search).get('open'); const [open, setOpen] = useState(demo === 'remove'); const [adding, setAdding] = useState(demo === 'add'); const [step, setStep] = useState(0); const [ans, setAns] = useState<Record<number, number[]>>({ 0: [0], 1: [0, 1, 2], 2: [0], 3: [0], 4: [0] });
  const a = ADD[step]!;
  return <><Top trail={[]} right={<GlassButton size="lg" material="tinted" className="bg-flow text-white" onClick={() => { setStep(0); setAdding(true); }}>新增專案</GlassButton>} />
    <main className="mx-auto max-w-[1240px] px-4 pb-20 md:px-6">
      <h1 className="mt-4 mb-0 text-[34px] leading-tight font-semibold tracking-tight md:text-[44px]">1 張訂單在等你</h1>
      <p className="mt-2 mb-6 text-mute">這台機器登記了 {list.length} 個專案。</p>
      <ul className="m-0 grid list-none gap-3 p-0">{list.map((p, i) => <li key={p.id} className={`up grid items-center gap-x-6 gap-y-4 rounded-2xl border p-5 md:grid-cols-[minmax(0,1fr)_auto_auto] ${p.wait ? 'border-call bg-[#1d140d]' : 'border-line bg-panel'}`} style={{ animationDelay: `${i * 70}ms` }}>
        <div><a href={p.id === 'acme' ? '#acme' : '#projects'} className="text-[20px] font-semibold text-ink no-underline hover:underline">{p.id}</a><div className="font-mono text-[13px] break-all text-mute">{p.path}</div></div>
        <div className="flex flex-wrap items-center gap-2">{p.wait > 0 && <Badge k="wait" />}{p.run > 0 && <Badge k="run" />}<span className="num text-[14px] text-mute">{p.n ? `共 ${p.n} 張訂單` : '還沒有訂單'}</span></div>
        <div className="flex gap-2.5">{p.wait > 0 && <a href="#order-map" className="flex h-10 items-center rounded-full bg-call px-5 font-semibold text-[#1c0d02] no-underline">去回答</a>}<GlassButton size="md" onClick={() => { setGone(p); setOpen(true); }}>移除</GlassButton></div></li>)}</ul>
    </main>
    <GlassDialog open={open} onOpenChange={(v: boolean) => setOpen(v)} alert><GlassDialogContent className="w-[min(30rem,calc(100%-2rem))]"><GlassDialogTitle>移除 {gone?.id}？</GlassDialogTitle>
      <GlassDialogDescription>{gone?.n ? `${gone.n} 張訂單會一起清除，包括已完成的${gone.run + gone.wait ? `，以及還沒完成的 ${gone.run + gone.wait} 張（正在執行的會先停下）` : ''}。報告、用量和紀錄都會消失，無法復原。` : '這個專案沒有訂單，只會取消登記。'} 專案資料夾、程式碼和 GitHub 上的合併請求都不會動。</GlassDialogDescription>
      {gone?.n ? <GlassSlideToConfirm key={gone.id} className="w-full" fillClassName="bg-[#dc3c3d] text-white" pendingLabel="清除中" successLabel="已移除" onConfirm={() => new Promise<void>((r) => setTimeout(r, 700)).then(() => { setTimeout(() => { setOpen(false); setList((l) => l.filter((x) => x.id !== gone.id)); }, 600); })}>滑到底，永久移除</GlassSlideToConfirm> : null}
      <GlassDialogFooter><GlassDialogClose>取消</GlassDialogClose>{gone && !gone.n ? <GlassDialogClose variant="solid" onClick={() => setList((l) => l.filter((x) => x.id !== gone.id))}>移除</GlassDialogClose> : null}</GlassDialogFooter></GlassDialogContent></GlassDialog>
    <GlassDialog open={adding} onOpenChange={(v: boolean) => setAdding(v)}><GlassDialogContent className="w-[min(36rem,calc(100%-2rem))]"><GlassDialogTitle>新增專案</GlassDialogTitle>
      <ol className="m-0 flex list-none gap-1.5 p-0" aria-label="步驟">{ADD.map((x, i) => <li key={x.t} aria-current={i === step ? 'step' : undefined} className="flex-1 text-[13px]"><span className="mb-1.5 block h-1.5 rounded-full transition-colors" style={{ background: i <= step ? '#338ced' : '#59616f' }} />{x.t}</li>)}</ol>
      <fieldset key={step} className="up m-0 grid gap-2 border-0 p-0"><legend className="mb-3 p-0 text-[18px] font-semibold">{a.q}</legend>{a.o.map((o, i) => { const on = ans[step]!.includes(i); return <label key={o} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-2xl border px-4 ${on ? 'border-flow bg-[#12345a]' : 'border-[#4a5362] bg-[#1a1e26]'}`}><input type={a.many ? 'checkbox' : 'radio'} name={`s${step}`} checked={on} onChange={() => setAns((s) => ({ ...s, [step]: a.many ? (on ? s[step]!.filter((x) => x !== i) : [...s[step]!, i]) : [i] }))} className="size-4 accent-[#338ced]" /><span className="break-all text-white">{o}</span></label>; })}<p className="m-0 mt-1 text-[14px]">{a.n}</p></fieldset>
      <div className="flex justify-between gap-3"><GlassButton size="lg" onClick={() => (step ? setStep(step - 1) : setAdding(false))}>{step ? '上一步' : '取消'}</GlassButton><GlassButton size="lg" material="tinted" className="bg-flow text-white" onClick={() => (step < ADD.length - 1 ? setStep(step + 1) : setAdding(false))}>{step < ADD.length - 1 ? '下一步' : '加入專案'}</GlassButton></div></GlassDialogContent></GlassDialog></>;
}

function App() {
  const [h, setH] = useState(() => location.hash.slice(1)); useEffect(() => { const f = () => { setH(location.hash.slice(1)); scrollTo(0, 0); }; addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  const o = useMemo(() => (h === 'order-map' ? orders.find((x) => x.id.endsWith('7HS')) : h === 'order-dark' ? orders.find((x) => x.id.endsWith('3ZH')) : h.startsWith('order-') ? orders.find((x) => x.id.endsWith(h.slice(6))) : undefined), [h]);
  return <div key={h}>{o ? <OrderPage o={o} /> : h === 'acme' ? <Project /> : <Projects />}<footer className="mx-auto max-w-[1240px] px-4 pb-8 text-[13.5px] text-mute md:px-6">草圖：按鈕不會真的動到任何東西。</footer></div>;
}
createRoot(document.getElementById('root')!).render(<App />);
