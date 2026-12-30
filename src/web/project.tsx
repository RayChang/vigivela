// The page of one project: its orders, with labels, a filter and a search.
import type { ReactNode } from 'react';
import { STAGES, type OrderRowView, type ProjectPage } from '../core/page-views.ts';
import { Link, orderAddress, settingsAddress, useQuery } from './address.tsx';
import { Tabs } from './glass.tsx';
import { ProjectFigures, Usage } from './figures/figures.tsx';
import { Remove } from './removing/removing.tsx';
import { barOf, choicesOf, countsOf, filtered, showOf } from './orders.ts';
import { Badge, Icon, Stale } from './parts.tsx';
import { Facts, Gone, nameOf, Tile } from './projects.tsx';
import { useAsked } from './service.ts';
import { shownIn } from './waiting/moves.ts';
import { Strip } from './waiting/strip.tsx';
import { PROJECT_WORDS } from './words/project.ts';
import { clock, STAGE_NAMES, STAGE_STATE_NAMES, standing, tokensSaid } from './words/standing.ts';
import type { Language, Words } from './words.ts';

const EVERY_MS = 60_000;

export function Project({ projectId, color, words, language }: { projectId: string; color: string | undefined; words: Words; language: Language }): ReactNode {
  const page = useAsked<ProjectPage>('project.page', { projectId }, EVERY_MS);
  const own = PROJECT_WORDS[language];
  const [asked, setPart] = useQuery('part');
  const part = asked === 'usage' ? 'usage' : 'orders';
  const said = typeof page.trouble === 'object' ? page.trouble : null;
  if (said !== null && (said.gone || page.data === null)) {
    return (
      <section className="empty">
        <span className="sign"><Icon name="folder" size={26} /></span>
        <h1>{said.gone ? words.notThere : words.notRead}</h1>
        {said.gone && <p>{own.removed}</p>}
        <p className="dim" lang="en">{said.said}</p>
        <Link to="/" className="onward">{own.toAll}<Icon name="arrow" size={15} /></Link>
      </section>
    );
  }
  if (page.data === null) return <p className="reading">{words.loading}</p>;
  const { project, orders } = page.data;
  return (
    <>
      {said !== null && <Stale said={said.said} words={words} />}
      <header className="proj-head">
        <Tile color={color} />
        <div className="proj-name"><h1>{nameOf(project)}</h1><p>{project.root}</p></div>
        <div className="proj-facts">
          {project.missing && <Gone words={words} />}
          <Facts project={project} words={words} />
          {!project.missing && <Link to={settingsAddress(projectId)} className="onward"><Icon name="sliders" size={16} />{words.settings}</Link>}
          <Remove project={project} words={words} language={language} />
        </div>
      </header>
      {project.missing && <p className="proj-gone">{words.goneWhy}</p>}
      <Strip all={orders.map((row) => ({ projectId, project: null, row }))} language={language} />
      {orders.length === 0 ? (
        <section className="empty">
          <span className="sign"><Icon name="draft" size={26} /></span>
          <h2>{own.noOrders}</h2>
          <ol className="first-steps">{own.steps(project.root).map((step) => <li key={step}>{step}</li>)}</ol>
        </section>
      ) : (
        <>
          <ProjectFigures projectId={projectId} orders={orders} words={words} language={language} />
          <Tabs label={own.parts} value={part} onChange={(value) => setPart(value === 'usage' ? value : '')} options={[{ value: 'orders', label: own.orders }, { value: 'usage', label: own.usage }]} />
          {part === 'usage' ? <Usage projectId={projectId} words={words} language={language} /> : <Orders projectId={projectId} orders={orders} words={words} language={language} />}
        </>
      )}
    </>
  );
}

function Orders({ projectId, orders, words, language }: { projectId: string; orders: OrderRowView[]; words: Words; language: Language }): ReactNode {
  const own = PROJECT_WORDS[language];
  const [asked, setShow] = useQuery('show');
  const [find, setFind] = useQuery('find');
  const show = showOf(asked);
  const counts = countsOf(orders);
  const shown = filtered(orders, show, find);
  const options = choicesOf(counts, show).map((value) => ({ value, label: `${value === 'all' ? own.all : words.stands[value]} ${counts[value]}` }));
  return (
    <section className="orders">
      <header>
        <h2>{own.orders}</h2>
        <label>
          <Icon name="search" size={15} />
          <input type="search" value={find} placeholder={own.search} aria-label={own.search} onChange={(event) => setFind(event.target.value)} />
        </label>
      </header>
      <div className="orders-filter"><Tabs label={own.filter} small value={show} onChange={(value) => setShow(value === 'all' ? '' : value)} options={options} /></div>
      {shown.length === 0 ? (
        <div className="orders-none" role="status">
          <p>{own.noHit}</p>
          <button type="button" className="onward" onClick={() => { setShow(''); setFind(''); }}>{own.clear}</button>
        </div>
      ) : (
        <ul>{shown.map((row) => <li key={row.orderId}><Row projectId={projectId} row={row} words={words} language={language} /></li>)}</ul>
      )}
    </section>
  );
}

function Row({ projectId, row, words, language }: { projectId: string; row: OrderRowView; words: Words; language: Language }): ReactNode {
  const own = PROJECT_WORDS[language];
  const why = standing(row, language);
  const stages = STAGES.map((stage, i) => ({ stage, state: row.stages[i] ?? 'next' }));
  const said = `${own.stages}: ${stages.map(({ stage, state }) => `${STAGE_NAMES[stage][language]} ${STAGE_STATE_NAMES[state][language]}`).join(', ')}`;
  return (
    <Link to={orderAddress(projectId, row.orderId)} className={`ord ${row.stands}`}>
      <span className="ord-state"><Badge stands={row.stands} words={words} /></span>
      <span className="ord-what">
        <b>{shownIn(row.called, row.calledIn, language).shown}</b>
        <small>
          {why !== null && <span>{why}</span>}
          {row.series !== null && <span>{own.series(row.series.title, row.series.place, row.series.of)}</span>}
          {row.after.length > 0 && <span>{own.after(row.after.map((before) => shownIn(before.called, before.calledIn, language).shown))}</span>}
          {row.goesOnAt !== null && <span>{own.goesOn(clock(row.goesOnAt, language))}</span>}
        </small>
      </span>
      <span className="ord-track" title={said}>
        {stages.map(({ stage, state }) => <i key={stage} className={barOf(state, row.stands)} aria-hidden="true" />)}
        <span className="sr">{said}</span>
      </span>
      <span className="ord-reviewed">{row.reviewed !== null && own.reviewed(row.reviewed.passed, row.reviewed.total)}</span>
      <span className="ord-tokens">{own.tokens(tokensSaid(row.tokens, language))}</span>
      <time dateTime={row.closedAt ?? row.since}>{clock(row.closedAt ?? row.since, language)}</time>
    </Link>
  );
}
