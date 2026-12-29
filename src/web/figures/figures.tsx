// What the orders of a project came to and what they used: on the project's card in the list, and above its orders. The
// second tab of the project's page is in usage.tsx.
import type { CSSProperties, ReactNode } from 'react';
import type { ListPrice, UsageView } from '../../core/contracts.ts';
import type { OrderRowView, ProjectOverview, Stands } from '../../core/page-views.ts';
import { dollarsSaid } from '../../core/prices.ts';
import { Link, orderAddress } from '../address.tsx';
import { countsOf } from '../orders.ts';
import { Counted, useCounted } from '../parts.tsx';
import { useAsked, type Asked } from '../service.ts';
import { shownIn } from '../waiting/moves.ts';
import { FIGURE_WORDS } from '../words/figures.ts';
import { tokensSaid } from '../words/standing.ts';
import type { Language, Words } from '../words.ts';
import { completion, dayName } from './scale.ts';

export { Usage } from './usage.tsx';

export const EVERY_MS = 60_000;
const STANDS: readonly Stands[] = ['succeeded', 'failed', 'cancelled', 'working', 'waiting'];

export const Panel = ({ title, aside, children, className = '' }: { title: string; aside?: ReactNode; children: ReactNode; className?: string }): ReactNode => (
  <section className={`fig-panel ${className}`}>
    <header><h2>{title}</h2>{aside}</header>
    <div className="fig-body">{children}</div>
  </section>
);

// Before the first answer: that it is being read, or why it could not be.
export function Pending({ asked, words }: { asked: Asked<unknown>; words: Words }): ReactNode {
  const trouble = typeof asked.trouble === 'object' ? asked.trouble : null;
  return <p className="reading">{trouble === null ? words.loading : <>{words.notRead} <span lang="en">{trouble.said}</span></>}</p>;
}

const Legend = ({ counts, words }: { counts: Record<Stands, number>; words: Words }): ReactNode => (
  <ul className="legend fig-legend">{STANDS.filter((s) => counts[s] > 0).map((s) => <li key={s}><i className={s} />{words.stands[s]}<b>{counts[s]}</b></li>)}</ul>
);

// Whether some of the tokens are in no cost.
const leavesOut = ({ price, unnamed, unmeasuredCalls }: Pick<UsageView, 'price' | 'unnamed' | 'unmeasuredCalls'>): boolean => (price?.unpriced.length ?? 0) > 0 || unnamed.tokens > 0 || unmeasuredCalls > 0;

const Stat = ({ label, value }: { label: string; value: ReactNode }): ReactNode => <div><dt>{label}</dt><dd>{value}</dd></div>;

const percentSaid = (n: number): string => `${Math.round(n)}%`;
const Tally = ({ tokens, language }: { tokens: number; language: Language }): ReactNode => <Counted value={tokens} said={(n) => tokensSaid(Math.round(n), language)} />;
// Both ends of the range grow alike.
const Dollars = ({ price }: { price: ListPrice }): ReactNode => <Counted value={price.high} said={(n) => dollarsSaid(n === price.high ? price : { ...price, low: (price.low * n) / price.high, high: n })} />;

// At the right of a project's wide card in the list.
export function CardFigures({ project, words, language }: { project: ProjectOverview; words: Words; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const { bars, usage, orders } = project;
  const top = Math.max(1, ...bars.map((bar) => bar.tokens));
  const rate = completion(orders).percent;
  const used = bars.some((bar) => bar.tokens > 0);
  const price = usage?.price ?? null;
  return (
    <div className="fig-card">
      {used && <ul className="fig-orders" aria-label={own.chart}>
        {bars.map((bar, i) => {
          const said = own.orderBar(shownIn(bar.called, bar.calledIn, language).shown, words.stands[bar.stands], tokensSaid(bar.tokens, language));
          return (
            <li key={bar.orderId}>
              <Link to={orderAddress(project.projectId, bar.orderId)} label={said}>
                <i className={bar.stands} style={{ height: `${(100 * bar.tokens) / top}%`, '--i': i } as CSSProperties} />
                <span className="fig-tip" aria-hidden="true">{said}</span>
              </Link>
            </li>
          );
        })}
      </ul>}
      <p className="fig-note">{!usage?.calls ? own.nothing : usage.tokens === 0 ? own.notMeasured(usage.calls) : !used ? own.notLately(bars.length) : orders.total > bars.length ? own.lastBars(bars.length) : own.bars}</p>
      <Legend counts={orders} words={words} />
      <dl className="fig-stats">
        <Stat label={own.completion} value={rate === null ? '—' : <Counted value={rate} said={percentSaid} />} />
        <Stat label={own.tokens} value={usage === null ? '—' : <Tally tokens={usage.tokens} language={language} />} />
        <Stat label={own.cost} value={price === null ? own.unknown : <Dollars price={price} />} />
      </dl>
      {price !== null && usage !== null && <p className="fig-note">{own.notBill}{leavesOut(usage) && own.gap + own.partOnly}</p>}
    </div>
  );
}

// Above the orders on a project's page.
export function ProjectFigures({ projectId, orders, words, language }: { projectId: string; orders: OrderRowView[]; words: Words; language: Language }): ReactNode {
  const usage = useAsked<UsageView>('usage.show', { projectId }, EVERY_MS);
  if (usage.data === null) return <Pending asked={usage} words={words} />;
  const counts = countsOf(orders);
  return (
    <div className="fig-tiles">
      <div className="fig-four">
        <States counts={counts} words={words} language={language} />
        <Completion view={usage.data} language={language} />
        <Tokens view={usage.data} language={language} />
        <Cost view={usage.data} language={language} />
      </div>
    </div>
  );
}

function States({ counts, words, language }: { counts: Record<Stands | 'all', number>; words: Words; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  return (
    <Panel title={own.states}>
      <p className="fig-big"><Counted value={counts.all} said={(n) => String(Math.round(n))} /><small>{own.orders(counts.all)}</small></p>
      <div className="bar fig-split" aria-hidden="true">{STANDS.filter((s) => counts[s] > 0).map((s) => <i key={s} className={s} style={{ flexGrow: counts[s] }} />)}</div>
      <Legend counts={counts} words={words} />
    </Panel>
  );
}

// Round its middle, with the length of the circle taken as 100.
const RING = 100 / (2 * Math.PI);

function Completion({ view, language }: { view: UsageView; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const { succeeded, failed, cancelled } = view.orders;
  const { closed, percent } = completion(view.orders);
  const shown = useCounted(percent ?? 0);
  return (
    <Panel title={own.completion}>
      <div className="fig-ring">
        <svg viewBox="0 0 42 42" aria-hidden="true">
          <circle cx="21" cy="21" r={RING} />
          {shown > 0 && <circle className="fill" cx="21" cy="21" r={RING} strokeDasharray={`${shown} 100`} transform="rotate(-90 21 21)" />}
          <text x="21" y="21">{percent === null ? '—' : percentSaid(shown)}</text>
        </svg>
        {closed === 0 ? <p className="fig-note">{own.noneClosed}</p> : (
          <dl className="fig-facts">
            <Stat label={own.closed} value={own.done(succeeded, closed)} />
            <div><dd className="fig-note">{own.ended(failed, cancelled)}</dd></div>
            {view.reviewed.orders > 0 && <Stat label={own.atOnce} value={own.outOf(view.reviewed.atOnce, view.reviewed.orders)} />}
          </dl>
        )}
      </div>
    </Panel>
  );
}

const RECENT_DAYS = 7;

function Tokens({ view, language }: { view: UsageView; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const days = view.days.slice(-RECENT_DAYS).map(({ day, models }) => ({ day, tokens: models.reduce((n, m) => n + m.tokens, 0) }));
  const top = Math.max(1, ...days.map((d) => d.tokens));
  return (
    <Panel title={own.tokens}>
      <p className="fig-big"><Tally tokens={view.tokens} language={language} /></p>
      {days.length > 0 && (
        <ul className="fig-mini" aria-label={own.recentDays}>
          {days.map(({ day, tokens }, i) => {
            const said = `${dayName(day)}: ${tokensSaid(tokens, language)}`;
            return (
              <li key={day} title={said}>
                <span><i style={{ height: `${(100 * tokens) / top}%`, '--i': i } as CSSProperties} /></span>
                <small aria-hidden="true">{dayName(day)}</small>
                <b className="sr">{said}</b>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function Cost({ view, language }: { view: UsageView; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const { price } = view;
  return (
    <Panel title={own.cost}>
      {price === null ? (
        <>
          <p className="fig-big fig-none">{own.unknown}</p>
          <p className="fig-note">{view.calls === 0 ? own.nothing : view.models.length === 0 ? own.noModel : own.noPrice}</p>
        </>
      ) : (
        <>
          <p className="fig-big"><Dollars price={price} /></p>
          <p className="fig-note">{own.atList}{leavesOut(view) && own.gap + own.partOnly}</p>
        </>
      )}
    </Panel>
  );
}
