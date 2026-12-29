// Every registered project: who needs a look comes first, and one with open orders takes the whole width.
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { MachineSettingsView, ProjectSummary } from '../core/contracts.ts';
import { STAGES, type OrderRowView, type ProjectOverview, type ProjectsPage } from '../core/page-views.ts';
import { Link, orderAddress, projectAddress } from './address.tsx';
import { CardFigures } from './figures/figures.tsx';
import { Remove } from './removing/removing.tsx';
import { barOf, needFirst, type Bar } from './orders.ts';
import { AGENTS, Badge, Command, Icon, Mark, placeOf, Spin, useNow, type IconName, type Stands } from './parts.tsx';
import { shownIn } from './waiting/moves.ts';
import { Strip } from './waiting/strip.tsx';
import { PROJECT_WORDS } from './words/project.ts';
import { durationSaid, STAGE_NAMES, STAGE_STATE_NAMES, standing, tokensSaid } from './words/standing.ts';
import { act, useStanding } from './service.ts';
import { since, TAGS, type Language, type Words } from './words.ts';

export const nameOf = (project: ProjectSummary): string => project.root.split('/').at(-1) || project.root;

// None is orange, which says "you" everywhere on the page.
const COLORS = ['#6a4df4', '#0b8aa3', '#a8741a', '#c03a86', '#3d7a2e', '#4a63c9', '#7a5a45', '#5c6b80'];
// By the order they were registered in, which their IDs sort by: a new one takes the next colour and changes no other's.
export const colorsOf = (list: ProjectSummary[]): Map<string, string> => new Map(list.map((p) => p.projectId).sort().map((id, i) => [id, COLORS[i % COLORS.length] as string]));

const isOpen = ({ orders }: ProjectSummary): boolean => orders.waiting + orders.working > 0;
const rank = (p: ProjectSummary): number => (p.orders.waiting > 0 ? 0 : p.orders.working > 0 ? 1 : p.orders.total > 0 ? 2 : 3);
const byNeed = (a: ProjectSummary, b: ProjectSummary): number => rank(a) - rank(b) || (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? '') || a.root.localeCompare(b.root);

const STANDS: readonly Stands[] = ['succeeded', 'failed', 'cancelled', 'working', 'waiting'];

export const Tile = ({ color }: { color: string | undefined }): ReactNode => <span className="tile" style={{ background: color }}><Icon name="folder" /></span>;

export const Gone = ({ words }: { words: Words }): ReactNode => <span className="chip bad" title={words.goneWhy}><Icon name="alert" size={14} />{words.gone}</span>;

// Who does the work of a project, and where its results go.
export function Facts({ project: { delivery, executor }, words }: { project: ProjectSummary; words: Words }): ReactNode {
  const at = placeOf(delivery);
  return (
    <>
      <span className="chip"><Icon name="spark" size={14} />{executor === null ? words.noAgent : (AGENTS[executor] ?? executor)}</span>
      <span className="chip">
        {delivery.way === 'request' ? <Mark mark={at.mark} /> : <Icon name={delivery.way === 'branch' ? 'side' : 'folder'} size={14} />}
        {delivery.way === 'request' ? words.request(at.name) : words[delivery.way]}
      </span>
    </>
  );
}

export function Projects({ list, machine, words, language }: { list: ProjectsPage | null; machine: MachineSettingsView | null; words: Words; language: Language }): ReactNode {
  if (list === null) return <p className="reading">{words.loading}</p>;
  const { projects } = list;
  const colors = colorsOf(projects);
  const sum = (key: 'total' | 'working' | 'waiting'): number => projects.reduce((n, p) => n + p.orders[key], 0);
  // Nothing of the machine was ever set: `vigivela setup` was not run.
  const setUp = machine === null || machine.changedAt !== null || machine.defaultExecutor !== null;
  return (
    <>
      {!setUp && (
        <section className="notice first">
          <Icon name="key" />
          <div>
            <h2>{words.setup}</h2>
            <p>{words.setupHow}</p>
            <Command text="vigivela setup" words={words} />
          </div>
        </section>
      )}
      <Strip all={projects.flatMap((p) => p.open.map((row) => ({ projectId: p.projectId, project: nameOf(p), row })))} language={language} />
      <InLanguage words={words} language={language} />
      {projects.length === 0 ? (
        <section className="empty">
          <span className="sign"><Icon name="folder" size={26} /></span>
          <h1>{words.noProject}</h1>
          <p>{words.noProjectHow}</p>
          <Link to="/add" className="onward">{words.add}<Icon name="arrow" size={15} /></Link>
          <Command text="vigivela init" words={words} />
        </section>
      ) : (
        <>
          <div className="sum"><h1>{words.count(projects.length)}</h1><p>{words.sum(sum('total'), sum('working'), sum('waiting'))}</p></div>
          <ul className="projects">{projects.slice().sort(byNeed).map((p, i) => <Project key={p.projectId} project={p} color={colors.get(p.projectId)} place={i} words={words} language={language} />)}
            <li className="project add" style={{ '--i': projects.length } as CSSProperties}><Link to="/add"><Icon name="plus" /><b>{words.add}</b></Link></li>
          </ul>
        </>
      )}
    </>
  );
}

// The page speaks the language of the browser, and the agents have not been told of it: whoever never touches the switch
// would get English titles on a page of their own language.
const NOT_WANTED = 'vigivela-titles-as-written';
function InLanguage({ words, language }: { words: Words; language: Language }): ReactNode {
  const standing = useStanding();
  const [state, setState] = useState<'asks' | 'busy' | 'over' | { refused: string }>(() => (localStorage.getItem(NOT_WANTED) === null ? 'asks' : 'over'));
  if (standing === null || standing.language !== null || TAGS[language] === 'en' || state === 'over') return null;
  const no = (): void => {
    localStorage.setItem(NOT_WANTED, 'yes');
    setState('over');
  };
  const yes = async (): Promise<void> => {
    setState('busy');
    await act('machine.change', { language: TAGS[language] }).then(() => setState('over'), (error) => setState({ refused: (error as Error).message }));
  };
  return (
    <section className="notice calm-notice">
      <Icon name="words" />
      <div>
        <p>{words.inLanguage}</p>
        {typeof state === 'object' && <p className="refused" role="alert" lang="en">{state.refused}</p>}
        {standing.mayAct ? <p className="pair"><button type="button" className="act act-side" disabled={state === 'busy'} onClick={() => void yes()}>{words.inLanguageYes}</button><button type="button" className="act act-quiet" onClick={no}>{words.inLanguageNo}</button></p> : <Command text={`vigivela config language ${TAGS[language]}`} words={words} />}
      </div>
    </section>
  );
}

function Project({ project, color, place, words, language }: { project: ProjectOverview; color: string | undefined; place: number; words: Words; language: Language }): ReactNode {
  const { orders, last, open } = project;
  const wide = open.length > 0;
  const shown = STANDS.filter((stands) => orders[stands] > 0);
  const counted = (
    <>
      <div className="bar" aria-hidden="true">{shown.map((stands) => <i key={stands} className={stands} style={{ flexGrow: orders[stands] }} />)}</div>
      <ul className="legend">{shown.map((stands) => <li key={stands}><i className={stands} />{words.stands[stands]}<b>{orders[stands]}</b></li>)}</ul>
    </>
  );
  return (
    <li className={`project ${isOpen(project) ? 'open' : ''}`} style={{ '--i': place } as CSSProperties}>
      <header>
        <Tile color={color} />
        <div className="name"><h2><Link to={projectAddress(project.projectId)} title={nameOf(project)}>{nameOf(project)}</Link></h2><p className="path" title={project.root}>{project.root}</p></div>
        {project.missing && <Gone words={words} />}
        {wide && <div className="facts"><Facts project={project} words={words} /></div>}
        <Remove project={project} words={words} language={language} />
      </header>
      {!wide && <div className="facts"><Facts project={project} words={words} /></div>}
      {wide ? (
        <div className="wide">
          <div>
            <ul className="live" aria-label={PROJECT_WORDS[language].openOrders}>
              {needFirst(open).slice(0, OPEN_SHOWN).map((row) => <Open key={row.orderId} projectId={project.projectId} row={row} words={words} language={language} />)}
            </ul>
            {open.length > OPEN_SHOWN && <Link to={projectAddress(project.projectId)} className="more-open">{PROJECT_WORDS[language].moreOpen(open.length - OPEN_SHOWN)}<Icon name="arrow" size={15} /></Link>}
          </div>
          <CardFigures project={project} words={words} language={language} />
        </div>
      ) : last === null ? (
        <div className="last"><small>{words.none}</small><p>{words.first}</p></div>
      ) : (
        <>
          <div className="last">
            <small>{words.last(since(last.closedAt ?? last.createdAt, language))}</small>
            <b>{shownIn(last.called, project.lastIn, language).shown}</b>
            <span><Badge stands={last.stands} words={words} /><span className="dim">{words.of(orders.total)}</span></span>
          </div>
          {counted}
        </>
      )}
    </li>
  );
}

// More of them stand on the project's page.
const OPEN_SHOWN = 5;
const STAGE_SIGNS: Record<Bar, IconName | null> = { done: 'ok', working: null, waiting: 'hand', paused: 'clock', skipped: 'minus', failed: 'x', cancelled: 'minus', next: null };

// One open order with its six stages as a line.
function Open({ projectId, row, words, language }: { projectId: string; row: OrderRowView; words: Words; language: Language }): ReactNode {
  return (
    <li>
      <div className="live-head">
        <Badge stands={row.stands} words={words} />
        <Link to={orderAddress(projectId, row.orderId)} className="live-title">{shownIn(row.called, row.calledIn, language).shown}</Link>
        <span className="dim"><Elapsed row={row} language={language} /><span>{PROJECT_WORDS[language].tokens(tokensSaid(row.tokens, language))}</span></span>
      </div>
      <ol className="line6" aria-label={PROJECT_WORDS[language].stages}>
        {STAGES.map((stage, i) => {
          const state = row.stages[i] ?? 'next';
          const bar = barOf(state, row.stands);
          const sign = STAGE_SIGNS[bar];
          return (
            <li key={stage} className={bar} aria-current={stage === row.at ? 'step' : undefined}>
              {i > 0 && <i aria-hidden="true">{bar === 'working' && <b />}</i>}
              <span aria-hidden="true">{bar === 'working' ? <Spin /> : sign !== null && <Icon name={sign} size={13} />}</span>
              <small>{STAGE_NAMES[stage][language]}</small>
              <span className="sr">{STAGE_STATE_NAMES[state][language]}</span>
            </li>
          );
        })}
      </ol>
    </li>
  );
}

// A part of its own: it draws anew every second.
function Elapsed({ row, language }: { row: OrderRowView; language: Language }): ReactNode {
  const time = durationSaid(useNow() - Date.parse(row.since), language);
  const own = PROJECT_WORDS[language];
  const why = row.stages.includes('paused') ? standing(row, language) : null;
  return <span>{row.stands === 'waiting' ? own.waited(time) : why !== null ? own.onHold(why, time) : own.atStep(time)}</span>;
}
