// The second tab of a project's page: tokens by day and by step, the models with their converted cost, and how many of
// the last orders needed nobody. Every chart has its numbers as text too.
import type { CSSProperties, ReactNode } from 'react';
import type { NumbersView, UsageView } from '../../core/contracts.ts';
import { dollarsSaid } from '../../core/prices.ts';
import { Icon } from '../parts.tsx';
import { useAsked } from '../service.ts';
import { FIGURE_WORDS } from '../words/figures.ts';
import { tokensSaid } from '../words/standing.ts';
import type { Language, Words } from '../words.ts';
import { EVERY_MS, Panel, Pending } from './figures.tsx';
import { axisSaid, coloursOf, dayName, named, percentSaid, seriesOf, stackOf, ticksOf, type Series } from './scale.ts';

const seriesClass = (series: Series): string => (typeof series === 'number' ? `m${series}` : series);
const seriesName = (series: Series, colours: ReadonlyMap<string, number>, language: Language): string =>
  series === 'others' ? FIGURE_WORDS[language].others : series === 'unnamed' ? FIGURE_WORDS[language].unnamed : ([...colours].find(([, colour]) => colour === series)?.[0] ?? '');

export function Usage({ projectId, words, language }: { projectId: string; words: Words; language: Language }): ReactNode {
  const usage = useAsked<UsageView>('usage.show', { projectId }, EVERY_MS);
  const numbers = useAsked<NumbersView>('numbers.show', { projectId }, EVERY_MS);
  const own = FIGURE_WORDS[language];
  const view = usage.data;
  if (view === null) return <Pending asked={usage} words={words} />;
  const colours = coloursOf(view.days, view.models);
  return (
    <div className="fig-usage">
      {view.calls === 0 ? <p className="fig-empty">{own.nothing}</p> : (
        <>
          <div className="fig-pair">
            <Days view={view} colours={colours} language={language} />
            <Steps view={view} language={language} />
          </div>
          <Models view={view} colours={colours} language={language} />
        </>
      )}
      {numbers.data === null ? <Pending asked={numbers} words={words} /> : <Alone view={numbers.data} language={language} />}
    </div>
  );
}

function Days({ view, colours, language }: { view: UsageView; colours: ReadonlyMap<string, number>; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const days = view.days.map((day) => ({ day: day.day, parts: stackOf(day, colours), tokens: day.models.reduce((n, m) => n + m.tokens, 0) }));
  const ticks = ticksOf(Math.max(0, ...days.map((d) => d.tokens)));
  const top = ticks.at(-1) || 1;
  const n = days.length;
  const shown = [...new Set(days.flatMap((d) => d.parts.map((p) => p.series)))].sort((a, b) => (typeof a === 'number' ? a : a === 'others' ? 6 : 7) - (typeof b === 'number' ? b : b === 'others' ? 6 : 7));
  return (
    <Panel
      title={own.byDay}
      aside={<ul className="fig-keys">{shown.map((series) => <li key={series}><i className={seriesClass(series)} />{seriesName(series, colours, language)}</li>)}</ul>}
    >
      <div className={`fig-days ${n > 24 ? 'many' : ''} ${n <= 4 ? 'few' : n <= 8 ? 'some' : ''}`}>
        <ul className="fig-axis" aria-hidden="true">{ticks.map((tick) => <li key={tick} style={{ bottom: `${(100 * tick) / top}%` }}>{axisSaid(tick, language)}</li>)}</ul>
        <div className="fig-plot">
          {ticks.map((tick) => <hr key={tick} style={{ bottom: `${(100 * tick) / top}%` }} />)}
          <ol>
            {days.map(({ day, parts, tokens }, i) => {
              const each = parts.map((p) => `${seriesName(p.series, colours, language)} ${tokensSaid(p.tokens, language)}`);
              // The readout hangs from the side of its column that has the room.
              const at: CSSProperties = i < n / 2 ? { left: `${(100 * i) / n}%` } : { right: `${(100 * (n - 1 - i)) / n}%` };
              return (
                <li key={day} tabIndex={0} aria-label={`${dayName(day)}: ${tokensSaid(tokens, language)}; ${each.join(', ')}`}>
                  <span className="fig-column" style={{ height: `${(100 * tokens) / top}%`, '--i': i } as CSSProperties}>
                    {parts.map((part) => <i key={part.series} className={seriesClass(part.series)} style={{ flexGrow: part.tokens }} />)}
                  </span>
                  {n <= 8 && <b className="fig-value" style={{ bottom: `${(100 * tokens) / top}%` }} aria-hidden="true">{tokensSaid(tokens, language)}</b>}
                  {named(i, n) && <small aria-hidden="true">{dayName(day)}</small>}
                  <span className="fig-tip" style={at} aria-hidden="true">
                    <b>{dayName(day)}: {tokensSaid(tokens, language)}</b>
                    {parts.map((part) => <span key={part.series}><i className={seriesClass(part.series)} /><span>{tokensSaid(part.tokens, language)} <em>{seriesName(part.series, colours, language)}</em></span></span>)}
                  </span>
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <details className="fig-table-of">
        <summary>{own.asTable}</summary>
        <table className="fig-plain">
          <thead><tr><th scope="col">{own.day}</th><th scope="col">{own.model}</th><th scope="col">{own.tokens}</th></tr></thead>
          <tbody>
            {view.days.flatMap(({ day, models }) => models.map((m) => <tr key={`${day} ${m.model}`}><td>{dayName(day)}</td><td>{m.model ?? own.unnamed}</td><td>{tokensSaid(m.tokens, language)}</td></tr>))}
          </tbody>
        </table>
      </details>
    </Panel>
  );
}

function Steps({ view, language }: { view: UsageView; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const steps = view.steps.filter((step) => step.step !== 'rest' || step.calls > 0);
  const top = Math.max(1, ...steps.map((step) => step.tokens));
  return (
    <Panel title={own.byStep}>
      <ul className="fig-steps">
        {steps.map(({ step, tokens }, i) => (
          <li key={step}>
            <span>{own.steps[step]}</span>
            <span className="fig-track" aria-hidden="true"><i style={{ width: `${(100 * tokens) / top}%`, '--i': i } as CSSProperties} /></span>
            <b>{tokensSaid(tokens, language)}</b>
            <small>{percentSaid(tokens, view.tokens)}</small>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Models({ view, colours, language }: { view: UsageView; colours: ReadonlyMap<string, number>; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const { price } = view;
  const counted = (n: number | null): string => (n === null ? own.unknown : tokensSaid(n, language));
  const heads = [own.freshInput, own.output, own.cacheRead, own.cacheWrite] as const;
  const counts = ['freshInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'] as const;
  const totals = counts.map((key) => view.models.reduce<number | null>((sum, m) => (sum === null || m[key] === null ? null : sum + m[key]), 0));
  return (
    <Panel title={own.byModel}>
      {view.models.length > 0 && (
        <table className="fig-models">
          <thead><tr><th scope="col">{own.model}</th>{heads.map((head) => <th key={head} scope="col">{head}</th>)}<th scope="col">{own.cost}</th></tr></thead>
          <tbody>
            {view.models.map((m) => (
              <tr key={m.model}>
                <th scope="row"><i className={seriesClass(seriesOf(m.model, colours))} />{m.model}</th>
                {counts.map((key, i) => <td key={key} data-label={heads[i]}>{counted(m[key])}</td>)}
                <td data-label={own.cost}>{m.price === null ? own.unknown : dollarsSaid(m.price)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">{own.total}</th>
              {totals.map((total, i) => <td key={counts[i]} data-label={heads[i]}>{counted(total)}</td>)}
              <td data-label={own.cost}>{price === null ? own.unknown : dollarsSaid(price)}</td>
            </tr>
          </tfoot>
        </table>
      )}
      <p className="fig-note fig-say">
        <Icon name="alert" size={15} />
        <span>
          {price === null ? (view.models.length === 0 ? own.noModel : own.noPrice) : own.conversion(price.asOf)}
          {price !== null && price.low !== price.high && own.gap + own.range}
          {price !== null && price.unpriced.length > 0 && own.gap + own.unpriced(price.unpriced.join(', '))}
          {view.models.length > 0 && view.unnamed.tokens > 0 && own.gap + own.unnamedOut(tokensSaid(view.unnamed.tokens, language))}
          {view.unmeasuredCalls > 0 && own.gap + own.unmeasured(view.unmeasuredCalls)}
        </span>
      </p>
    </Panel>
  );
}

function Alone({ view, language }: { view: NumbersView; language: Language }): ReactNode {
  const own = FIGURE_WORDS[language];
  const n = view.orders.length;
  return (
    <Panel title={own.withoutYou}>
      {n === 0 ? <p className="fig-note">{own.noneEnded}</p> : (
        <>
          <p className="fig-note">{own.lastEnded(n)}</p>
          <ul className="fig-alone">
            {([[view.alone, own.alone], [view.right, own.right]] as const).map(([count, said]) => (
              <li key={said}>
                <b>{own.outOf(count, n)}</b>
                <span>{said}</span>
                <span className="fig-track" aria-hidden="true"><i style={{ width: `${(100 * count) / n}%` }} /></span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}
