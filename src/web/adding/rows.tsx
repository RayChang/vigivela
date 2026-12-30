// The questions of the page that adds a project, one row each. The page of its settings puts the same ones.
import { useState, type ReactNode } from 'react';
import type { HostingService, ProgramFound } from '../../core/contracts.ts';
import type { AddingLook } from '../../core/page-views.ts';
import { AgentMark, Command, Icon, Mark, placeOf, type IconName } from '../parts.tsx';
import { AGENTS, payerSaid, type Language, type Words } from '../words.ts';
import type { AddingWords } from '../words/adding.ts';
import type { Document, Picked, Plan, Way } from './plan.ts';

export interface RowProps {
  look: AddingLook;
  plan: Plan;
  picked: Picked;
  pick: (change: Partial<Picked>) => void;
  own: AddingWords;
  words: Words;
  language: Language;
}

export function Row({ icon, title, ask, children }: { icon: IconName; title: string; ask: string; children: ReactNode }): ReactNode {
  return (
    <section className="add-row">
      <header>
        <span className="tile"><Icon name={icon} size={17} /></span>
        <div><h2>{title}</h2><p>{ask}</p></div>
      </header>
      <div className="answer">{children}</div>
    </section>
  );
}

function Choice({ name, on, disabled = false, onPick, children }: { name: string; on: boolean; disabled?: boolean; onPick: () => void; children: ReactNode }): ReactNode {
  return (
    <label className={on ? 'choice on' : 'choice'}>
      <input type="radio" name={name} checked={on} disabled={disabled} onChange={onPick} />
      <span>{children}</span>
    </label>
  );
}

export function Documents({ look, plan, picked, pick, own, onTurn, fresh, children }: RowProps & { onTurn: (document: Document) => void; fresh?: string; children?: ReactNode }): ReactNode {
  const [typed, setTyped] = useState('');
  const add = (): void => {
    const path = typed.trim();
    if (path !== '' && !picked.added.includes(path)) pick({ added: [...picked.added, path] });
    setTyped('');
  };
  return (
    <Row icon="docs" title={own.docs} ask={own.docsAsk}>
      <p className="dim">{plan.documents.length === 0 ? own.docsNone : own.docsFound}</p>
      <ul className="documents">
        {plan.documents.map((d) => (
          <li key={d.path}>
            <label>
              <input type="checkbox" checked={d.on} onChange={() => onTurn(d)} />
              <span>{d.skill === null ? d.path : own.skill(d.skill)}</span>
              {d.fresh && fresh !== undefined && <em className="tag">{fresh}</em>}
            </label>
          </li>
        ))}
        {picked.added.map((path) => (
          <li key={path} className="added">
            <span>{path}</span>
            <button type="button" aria-label={own.remove(path)} onClick={() => pick({ added: picked.added.filter((p) => p !== path) })}><Icon name="x" size={12} /></button>
          </li>
        ))}
      </ul>
      {children}
      {look.preview.skipped.length > 0 && (
        <ul className="skipped">
          {look.preview.skipped.map((s) => <li key={s.path}>{own.skipped}{s.path} <span lang="en">({s.reason})</span></li>)}
        </ul>
      )}
      <form className="line" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={own.addPath} placeholder={own.addPath} spellCheck={false} autoComplete="off" />
        <button type="submit" className="act act-side">{own.add}</button>
      </form>
    </Row>
  );
}

const placeOfWay = (way: Way & { kind: 'request' }, service: HostingService | null) => placeOf({ service: way.remote.service ?? service, host: way.remote.host });

export function Results({ look, plan, pick, own, mainLine, onMainLine, children }: RowProps & { mainLine: string | null; onMainLine: (name: string | null) => void; children?: ReactNode }): ReactNode {
  const offer = look.preview.offer;
  const status = offer?.repository;
  const { way } = plan;
  // The one asked for shows at once, before the answer is there.
  const line = mainLine ?? plan.mainLine;
  return (
    <Row icon="send" title={own.results} ask={own.resultsAsk}>
      {children}
      {status?.status === 'unusable' && <p className="warn" lang="en">{own.unusable(status.reason.replace(/ Name it with --main-line .*$/, ''))}</p>}
      <fieldset className="choices">
        <legend className="sr">{own.resultsAsk}</legend>
        {plan.ways.map((w) => {
          const service = w.kind === 'request' ? (w.remote.service ?? (w.key === way?.key ? plan.service : null)) : null;
          const place = w.kind === 'request' ? placeOfWay(w, service) : null;
          return (
            <Choice key={w.key} name="way" on={w.key === way?.key} onPick={() => pick({ way: w.key, service: null, program: null })}>
              {w.kind === 'request' && place ? (
                <><Mark mark={place.mark} />{own.wayRequest(place.name, own.what[service ?? 'other'])}</>
              ) : w.kind === 'branch' ? own.wayBranch : w.kind === 'make' ? own.wayMake : own.wayDirectory}
            </Choice>
          );
        })}
      </fieldset>
      {way && (plan.mainLine !== null || way.kind === 'directory' || way.kind === 'make') && (
        <p className="dim">
          {way.kind === 'request' ? own.saysRequest(way.remote.name, way.remote.path ?? '', plan.mainLine ?? '') : way.kind === 'branch' ? own.saysBranch(plan.mainLine ?? '') : way.kind === 'directory' ? own.saysDirectory : status?.status === 'empty' ? own.saysMakeEmpty : own.saysMakeNone}
        </p>
      )}
      {plan.asksService !== null && (
        <fieldset className="choices">
          <legend>{own.whichService(plan.asksService)}</legend>
          {(['github', 'gitlab', 'other'] as const).map((s) => <Choice key={s} name="service" on={plan.service === s} onPick={() => pick({ service: s, program: null })}>{own.services[s]}</Choice>)}
        </fieldset>
      )}
      {plan.branches.length > 0 && (
        <label className="picker">
          <b>{own.mainLine}</b>
          <span>
            <select value={line ?? ''} onChange={(e) => onMainLine(e.target.value || null)}>
              {plan.mainLine === null && <option value="">{own.mainLineChoose}</option>}
              {plan.branches.map((name) => <option key={name} value={name}>{name === offer?.otherBranch?.name ? own.whereYouAre(name) : name}</option>)}
            </select>
            <Icon name="next" size={15} />
          </span>
          <small>{own.mainLineHint}</small>
        </label>
      )}
      {plan.mainLine !== null && offer?.otherBranch && <p className="dim">{own.onBranch(offer.otherBranch.name, offer.otherBranch.commits, plan.mainLine)}</p>}
    </Row>
  );
}

function InstallLink({ found, own }: { found: ProgramFound; own: AddingWords }): ReactNode {
  return <a className="outward" href={found.install} target="_blank" rel="noreferrer">{own.installPage(found.name)}<Icon name="open" size={13} /><span className="sr">{own.newTab}</span></a>;
}

// How to get a program that is not ready.
function Remedy({ found, own, words }: { found: ProgramFound; own: AddingWords; words: Words }): ReactNode {
  if (found.state === 'missing') return <><p>{own.notInstalled(found.name)}</p><InstallLink found={found} own={own} /></>;
  if (found.state === 'login') return <><p>{own.notLoggedIn(found.name)}</p><Command text={found.login} words={words} /></>;
  if (found.unreadable) return <><p>{own.unreadable}</p><Command text="vigivela service stop && vigivela dashboard" words={words} /><p>{own.stillShut}</p><Command text={found.login} words={words} /></>;
  return <><p>{own.trouble(found.name)}</p><p className="said" lang="en">{found.detail}</p><Command text={found.login} words={words} /></>;
}

export function Program({ plan, pick, own, words, onAgain, busy }: RowProps & { onAgain: () => void; busy: boolean }): ReactNode {
  const again = <button type="button" className="act act-side small" disabled={busy} onClick={onAgain}>{own.again}</button>;
  if (plan.program) {
    const { found, used } = plan.program;
    return (
      <div className="program">
        {found.state === 'ready' ? (
          <>
            <p><b>{used === 'git' ? own.gitChosen(found.name) : own.uses(found.name)}</b></p>
            {used !== 'git' && <p className="dim">{own.usesWhy(found.name)}</p>}
            <p className="dim">{own.adds[found.name]}</p>
            <button type="button" className="act act-side small" onClick={() => pick({ program: used === 'git' ? found.name : 'git' })}>{used === 'git' ? own.useProgram(found.name) : own.gitOnly}</button>
          </>
        ) : used !== 'git' ? (
          // It was chosen for the project and cannot be used now.
          <>
            <p><b>{own.needed(found.name)}</b></p>
            <Remedy found={found} own={own} words={words} />
            <div className="pair">{again}<button type="button" className="act act-side small" onClick={() => pick({ program: 'git' })}>{own.gitOnly}</button></div>
          </>
        ) : (
          <>
            <p><b>{found.unreadable ? own.shut(found.name) : own.recommend[found.state](found.name)}</b></p>
            <p className="dim">{own.adds[found.name]}{own.without}</p>
            <Remedy found={found} own={own} words={words} />
            {again}
          </>
        )}
      </div>
    );
  }
  if (plan.programsToKnow.length === 0) return null;
  return (
    <div className="program">
      <p>{own.noRemoteYet}</p>
      <ul>
        {plan.programsToKnow.map((found) => (
          <li key={found.name}>
            <b>{found.name}</b> <span className="tag">{own.state[found.state]}</span>
            {found.state !== 'ready' && <Remedy found={found} own={own} words={words} />}
          </li>
        ))}
      </ul>
      {again}
    </div>
  );
}

export function PageCommand({ look, plan, pick, own }: RowProps): ReactNode {
  if (plan.page === null) return null;
  // A single one that is proposed stands in the field already.
  const choose = plan.pages.some((command) => command !== look.preview.offer?.pageFound);
  return (
    <Row icon="screen" title={own.page} ask={own.pageAsk}>
      {choose && (
        <fieldset className="choices">
          <legend className="sr">{own.pageAsk}</legend>
          {plan.pages.map((command) => <Choice key={command} name="page" on={plan.page === command} onPick={() => pick({ page: command })}><code>{command}</code></Choice>)}
        </fieldset>
      )}
      <input className="command-line" value={plan.page} onChange={(e) => pick({ page: e.target.value })} aria-label={own.pageLabel} placeholder={own.pageLabel} spellCheck={false} autoComplete="off" />
      <p className="dim">{plan.pages.length === 0 ? own.pageNotFound : own.pageHint}</p>
    </Row>
  );
}

export function Who({ plan, pick, own, words, language, none = plan.agent === null, children }: RowProps & { none?: boolean; children?: ReactNode }): ReactNode {
  const ready = plan.agents.some((a) => a.selectable);
  return (
    <Row icon="key" title={own.who} ask={own.whoAsk}>
      <fieldset className="agents">
        <legend className="sr">{own.whoAsk}</legend>
        {plan.agents.map((a) => {
          const { executor, billingSource, status } = a.connection;
          return (
            <div key={executor} className="agent">
              <Choice name="agent" on={a.chosen} disabled={!a.selectable} onPick={() => pick({ agent: executor })}>
                <b><AgentMark executor={executor} size={15} />{AGENTS[executor] ?? executor}</b>
                <small>{a.selectable ? own.ready : own.agentState[status]} · {billingSource === null ? own.payerUnknown : own.paidBy(payerSaid(billingSource, language))}</small>
              </Choice>
              {a.command !== null && <Command text={a.command} words={words} />}
            </div>
          );
        })}
        {ready && <Choice name="agent" on={none} onPick={() => pick({ agent: 'none' })}>{own.agentNone}</Choice>}
      </fieldset>
      <p className="dim">{!ready ? own.noAgentReady : none ? own.noneSays : own.loginOnce}</p>
      {children}
    </Row>
  );
}

export function Alone({ plan, pick, own, trial = true, children }: RowProps & { trial?: boolean; children?: ReactNode }): ReactNode {
  if (plan.alone === null) return null;
  return (
    <Row icon="spark" title={own.alone} ask={own.aloneAsk}>
      <fieldset className="choices">
        <legend className="sr">{own.aloneAsk}</legend>
        <Choice name="alone" on={plan.alone} onPick={() => pick({ alone: true })}>{own.aloneYes}</Choice>
        <Choice name="alone" on={!plan.alone} onPick={() => pick({ alone: false })}>{own.aloneNo}</Choice>
      </fieldset>
      {plan.alone && trial && <p className="dim">{own.aloneTrial}</p>}
      {children}
    </Row>
  );
}

export function Checks({ look, plan, pick, own }: RowProps): ReactNode {
  if (!look.wallInForce) return null;
  return (
    <Row icon="list" title={own.checks} ask={own.checksAsk}>
      <fieldset className="choices">
        <legend className="sr">{own.checksAsk}</legend>
        <Choice name="checks" on={plan.checks} onPick={() => pick({ checks: true })}>{own.checksYes}</Choice>
        <Choice name="checks" on={!plan.checks} onPick={() => pick({ checks: false })}>{own.checksNo}</Choice>
      </fieldset>
      <p className="dim">{own.checksSays}</p>
    </Row>
  );
}
