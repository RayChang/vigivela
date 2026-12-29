// The recorded orders of the moment 2026-12-28 20:28, and what the pages work out from them.
import data from './data.json';
export type Ev = [string, string, string, string, string];
export type Tok = { fresh: number; out: number; read: number; write: number };
export type Order = { id: string; req: string; created: string; closed: string | null; outcome: string | null; state: string; ev: Ev[]; tok: Tok | null; phase: Record<string, number>; work: number; reviews: number[][]; pr: string | null; total: number };
export const orders = (data.orders as unknown as Order[]).slice().reverse();
export const NOW = Date.parse(data.now);
const noted = (o: Order): Order => { const ev = o.ev.filter((e) => e[0] !== 'login_renewal'); return { ...o, ev: ev.map((e, i) => (e[0] === 'approval' && ev[i - 1]?.[0] === 'judgment_requested' ? ['judged', ...e.slice(1)] as Ev : e)) }; };
export const byProject: Record<string, Order[]> = { 'project-a': orders, 'project-b': (data.other as unknown as Order[]).map(noted), 'project-c': [] };
export const every = Object.values(byProject).flat();
export const homeOf = (o: Order) => Object.keys(byProject).find((k) => byProject[k]!.includes(o))!;
export const detail = data.detail as unknown as Record<'map' | 'dark', { criteria: [string, string, string, string | null][] }>;
export const key = (o: Order) => o.id.slice(-6);
const TITLES: Record<string, string> = Object.fromEntries((data.orders as { id: string }[]).concat(data.other as { id: string }[]).map((o, i) => [o.id.slice(-6), `訂單 ${i + 1}`]));
export const title = (o: Order) => TITLES[key(o)] ?? o.req;
export const tw = (s: string, how: 'full' | 'time' | 'sec' = 'full') => { const d = new Date(Date.parse(s) + 8 * 36e5).toISOString(); return how === 'full' ? `${d.slice(5, 7)}/${d.slice(8, 10)} ${d.slice(11, 16)}` : d.slice(11, how === 'time' ? 16 : 19); };
export const dur = (ms: number) => { const s = Math.round(ms / 1000); if (s < 60) return `${s} 秒`; const m = Math.floor(s / 60); if (m < 10 && s % 60) return `${m} 分 ${s % 60} 秒`; if (m < 60) return `${m} 分鐘`; const h = Math.floor(m / 60); return `${h} 小時${m % 60 ? ` ${m % 60} 分` : ''}`; };
export const wan = (n: number) => (n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString()} 萬` : Math.round(n).toLocaleString());
// Opus 5.6 list price, USD per million: output 20, cache read 0.20, fresh input 4, cache write 5 (5 min) or 8 (1 h).
export const cost = (t: Tok) => { const base = (t.fresh * 4 + t.out * 20 + t.read * 0.2) / 1e6; return [base + (t.write * 5) / 1e6, base + (t.write * 8) / 1e6] as const; };
export const usd = ([a, b]: readonly [number, number]) => (b === 0 ? 'US$0' : `US$${a.toFixed(b < 10 ? 1 : 0)}–${b.toFixed(b < 10 ? 1 : 0)}`);
export type Kind = 'wait' | 'run' | 'ok' | 'bad' | 'off';
export const kindOf = (o: Order): Kind => (o.state === 'waiting_for_person' || o.state === 'blocked' ? 'wait' : o.closed === null ? 'run' : o.outcome === 'succeeded' ? 'ok' : o.outcome === 'failed' ? 'bad' : 'off');
export const LABEL: Record<Kind, string> = { wait: '等你處理', run: '進行中', ok: '已完成', bad: '失敗', off: '已取消' };
export const STAGES = ['擬訂單', '核對', '執行', '驗收', '交付', '合併'];
export const WORDS: Record<string, string> = { intake_started: '開始把需求寫成訂單', negotiation_requested: '交給另一個 AI 核對', objections_raised: '核對提出異議，訂單改寫', admitted: '核對同意，訂單成立', claimed: '開始執行', submitted: '交出成果，開始驗收', correction: '驗收沒有全過，退回修正', question_asked: '停下來問你', clarification: '你回答了問題', limit_reached: '次數用完，停下來等你', accepted: '驗收通過，準備交付', delivered: '合併請求已送出，等你合併', merged: '已合併，訂單結束', failed: '訂單以失敗結束', cancelled: '你取消了訂單', change_denied: '要求修改訂單，被規則拒絕', joined: '做好了，等同一組的其他訂單', retry: '再試一次', request_news: '合併請求有新消息', contract_proposed: '核對同意，等你批准', approval: '你批准了', judgment_requested: '等你親自試', judged: '你試過，說對', executor_error: '執行中斷' };
/** Where an event puts the order: the step it is at from then on. A review goes on after its checks sent the work back, until the work starts again. */
const stageOf = (e: Ev, prev: number): number => (e[0] === 'correction' ? (e[1] === 'review' ? 3 : 2) : ({ intake_started: 0, objections_raised: 0, negotiation_requested: 1, admitted: 2, claimed: 2, question_asked: 2, clarification: 2, submitted: 3, limit_reached: 3, contract_proposed: 1, approval: 2, executor_error: 2, retry: 2, judgment_requested: 3, judged: 3, accepted: 4, joined: 4, delivered: 5, merged: 5 } as Record<string, number>)[e[0]] ?? prev);
export type Step = { ev: Ev; stage: number; ms: number };
export function walk(o: Order) {
  let prev = 0; const steps: Step[] = o.ev.map((ev, i) => { prev = stageOf(ev, prev); const next = o.ev[i + 1]; return { ev, stage: prev, ms: (next ? Date.parse(next[3]) : o.closed ? Date.parse(ev[3]) : NOW) - Date.parse(ev[3]) }; });
  const at = steps.at(-1)?.stage ?? 0; const per = STAGES.map((_, i) => { const mine = steps.filter((s) => s.stage === i); return { ms: mine.reduce((a, s) => a + (['question_asked', 'limit_reached', 'delivered', 'joined', 'contract_proposed', 'judgment_requested', 'executor_error'].includes(s.ev[0]) ? 0 : s.ms), 0), n: mine.filter((s) => ['intake_started', 'negotiation_requested', 'claimed', 'submitted', 'accepted', 'delivered'].includes(s.ev[0])).length }; });
  return { steps, at, per, back: o.ev.filter((e) => e[0] === 'correction').length };
}
export const sum = (f: (o: Order) => number, l: Order[]) => l.reduce((a, o) => a + f(o), 0);
const day = (s: string) => tw(s).slice(0, 5);
/** What a page shows of a list of orders. The price is known only where the model was recorded. */
export function stats(l: Order[]) {
  const ended = l.filter((o) => o.closed); const good = ended.filter((o) => o.outcome === 'succeeded'); const seen = ended.filter((o) => o.reviews.length > 0); const priced = l.filter((o) => o.tok && o.total > 0); const t = (k: keyof Tok) => sum((o) => o.tok?.[k] ?? 0, l); const tok: Tok = { fresh: t('fresh'), out: t('out'), read: t('read'), write: t('write') };
  const days = l === orders ? Object.entries(data.days as Record<string, Record<string, number>>).map(([d, v]) => ({ d, t: Object.values(v).reduce((a, b) => a + b, 0) })).sort((a, b) => a.d.localeCompare(b.d)) : [...new Set(l.map((o) => day(o.created)))].map((d) => ({ d, t: sum((o) => o.total, l.filter((o) => day(o.created) === d)) }));
  const news = l.map((o) => o.ev.at(-1)![3]).sort().at(-1);
  return { ended: ended.length, good: good.length, seen: seen.length, once: seen.filter((o) => o.reviews.length === 1).length, total: sum((o) => o.total, l), tok, priced: priced.length > 0, days, news, each: good.length ? ([0, 1] as const).map((i) => sum((o) => (o.tok ? cost(o.tok)[i] : 0), good) / good.length) as unknown as readonly [number, number] : null, n: (k: Kind) => l.filter((o) => kindOf(o) === k).length };
}
export const PHASES: Record<string, string> = { intake: '擬訂單', negotiation: '核對', execution: '執行', retry: '退回重做', evaluation: '驗收' };
export const STAGE_PHASE = [['intake'], ['negotiation'], ['execution', 'retry'], ['evaluation'], [], []];
export type Check = { name: string; what: string; ok: boolean; time: string };
export const CHECKS: Record<string, Check[]> = {
  '0117HS': [{ name: 'lint', what: '格式', ok: true, time: '2 秒' }, { name: 'unit', what: '單元測試', ok: false, time: '3 秒' }, { name: 'web-types', what: '型別', ok: true, time: '16 秒' }, { name: 'web-unit', what: '網頁測試', ok: true, time: '42 秒' }, { name: '另一個 AI', what: '讀過兩遍', ok: true, time: '5 分' }],
  '0103ZH': [{ name: 'lint', what: '格式', ok: true, time: '2 秒' }, { name: 'unit', what: '單元測試', ok: false, time: '3 秒' }, { name: 'web-types', what: '型別', ok: true, time: '21 秒' }, { name: 'web-unit', what: '網頁測試', ok: true, time: '45 秒' }, { name: '另一個 AI', what: '2 項要你親自試', ok: true, time: '5 分' }],
};
