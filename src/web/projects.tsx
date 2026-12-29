// Every registered project: who needs a look comes first, and one with an order under way takes the whole width.
import type { CSSProperties, ReactNode } from 'react';
import type { MachineSettingsView, ProjectSummary } from '../core/contracts.ts';
import type { ProjectsPage } from '../core/page-views.ts';
import { Link, projectAddress } from './address.tsx';
import { AGENTS, Badge, Command, Icon, Mark, placeOf, type Stands } from './parts.tsx';
import { since, type Language, type Words } from './words.ts';

export const nameOf = (project: ProjectSummary): string => project.root.split('/').at(-1) || project.root;

// None is orange, which says "you" everywhere on the page.
const COLORS = ['#6a4df4', '#0b8aa3', '#a8741a', '#c03a86', '#3d7a2e', '#4a63c9', '#7a5a45', '#5c6b80'];
// By the order they were registered in, which their IDs sort by: a new one takes the next colour and changes no other's.
export const colorsOf = (list: ProjectSummary[]): Map<string, string> => new Map(list.map((p) => p.projectId).sort().map((id, i) => [id, COLORS[i % COLORS.length] as string]));

const isOpen = ({ orders }: ProjectSummary): boolean => orders.waiting + orders.working > 0;
const rank = (p: ProjectSummary): number => (p.orders.waiting > 0 ? 0 : p.orders.working > 0 ? 1 : p.orders.total > 0 ? 2 : 3);
const byNeed = (a: ProjectSummary, b: ProjectSummary): number => rank(a) - rank(b) || (b.last?.createdAt ?? '').localeCompare(a.last?.createdAt ?? '') || a.root.localeCompare(b.root);

const STANDS: readonly Stands[] = ['succeeded', 'failed', 'cancelled', 'working', 'waiting'];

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
      {projects.length === 0 ? (
        <section className="empty">
          <span className="sign"><Icon name="folder" size={26} /></span>
          <h1>{words.noProject}</h1>
          <p>{words.noProjectHow}</p>
          <Command text="vigivela init" words={words} />
        </section>
      ) : (
        <>
          <div className="sum"><h1>{words.count(projects.length)}</h1><p>{words.sum(sum('total'), sum('working'), sum('waiting'))}</p></div>
          <ul className="projects">{projects.slice().sort(byNeed).map((p, i) => <Project key={p.projectId} project={p} color={colors.get(p.projectId)} place={i} words={words} language={language} />)}</ul>
        </>
      )}
    </>
  );
}

function Project({ project, color, place, words, language }: { project: ProjectSummary; color: string | undefined; place: number; words: Words; language: Language }): ReactNode {
  const { delivery, orders, last, executor } = project;
  const at = placeOf(delivery);
  const shown = STANDS.filter((stands) => orders[stands] > 0);
  return (
    <li className={`project ${isOpen(project) ? 'open' : ''}`} style={{ '--i': place } as CSSProperties}>
      <header>
        <span className="tile" style={{ background: color }}><Icon name="folder" /></span>
        <div className="name"><h2><Link to={projectAddress(project.projectId)}>{nameOf(project)}</Link></h2><p className="path" title={project.root}>{project.root}</p></div>
        {project.missing && <span className="chip bad" title={words.goneWhy}><Icon name="alert" size={14} />{words.gone}</span>}
      </header>
      <div className="facts">
        <span className="chip"><Icon name="spark" size={14} />{executor === null ? words.noAgent : (AGENTS[executor] ?? executor)}</span>
        <span className="chip">
          {delivery.way === 'request' ? <Mark mark={at.mark} /> : <Icon name={delivery.way === 'branch' ? 'side' : 'folder'} size={14} />}
          {delivery.way === 'request' ? words.request(at.name) : words[delivery.way]}
        </span>
      </div>
      {last === null ? (
        <div className="last"><small>{words.none}</small><p>{words.first}</p></div>
      ) : (
        <>
          <div className="last">
            <small>{words.last(since(last.closedAt ?? last.createdAt, language))}</small>
            <b>{last.called}</b>
            <span><Badge stands={last.stands} words={words} /><span className="dim">{words.of(orders.total)}</span></span>
          </div>
          <div className="bar" aria-hidden="true">{shown.map((stands) => <i key={stands} className={stands} style={{ flexGrow: orders[stands] }} />)}</div>
          <ul className="legend">{shown.map((stands) => <li key={stands}><i className={stands} />{words.stands[stands]}<b>{orders[stands]}</b></li>)}</ul>
        </>
      )}
    </li>
  );
}
