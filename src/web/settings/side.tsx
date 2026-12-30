// The panel beside a project's settings: each change as "before → after", what it does to the orders that are open, and the
// one button that saves them.
import type { ReactNode } from 'react';
import type { DeliveryChoice, HostingService } from '../../core/contracts.ts';
import type { ProjectSettings } from '../../core/page-views.ts';
import { folderName, initCommand } from '../adding/plan.ts';
import { Link, projectAddress } from '../address.tsx';
import { Command, Icon, placeOf, Spin } from '../parts.tsx';
import { AGENTS, payerSaid, type Language, type Words } from '../words.ts';
import { ROW_WORDS, SETTINGS_WORDS, type SettingsWords } from '../words/settings.ts';
import { tokensSaid } from '../words/standing.ts';
import type { Change, Field, SettingsPlan } from './plan.ts';

export interface Saved {
  // What was saved last, and what of the last try was refused: from there on nothing was sent.
  any: boolean;
  refused: { changes: Change[]; said: string } | null;
  notes: string[];
}

const labelOf = (change: Change, language: Language): string => {
  const [{ labels }, { sum }] = [SETTINGS_WORDS[language], ROW_WORDS[language]];
  return change === 'docs' || change === 'results' || change === 'mainLine' || change === 'page' || change === 'who' || change === 'alone' ? sum[change] : labels[change];
};

// What came of the last try, said wherever the page is: also where the settings cannot be read any more.
export function Outcome({ saved, language }: { saved: Saved; language: Language }): ReactNode {
  const { refused } = saved;
  if (refused === null) return null;
  return <p className="refused" role="alert"><span><b>{SETTINGS_WORDS[language].notSaved}{refused.changes.map((change) => labelOf(change, language)).join(', ')}</b> <span lang="en">{refused.said.replace(/^Nothing was (saved|changed): /, '')}</span></span></p>;
}

interface Row {
  change: Change;
  label: string;
  // Null where there was nothing before that says more than its absence.
  was: string | null;
  now: string;
}

function rowsOf(settings: ProjectSettings, plan: SettingsPlan, language: Language): Row[] {
  const [own, rows] = [SETTINGS_WORDS[language], ROW_WORDS[language]];
  const request = (service: HostingService | null, host: string | null, used: string): string => {
    const where = rows.wayRequest(placeOf({ service, host }).name, rows.what[service ?? 'other']);
    return used === 'git' ? where : rows.requestWith(where, used);
  };
  const before = (d: DeliveryChoice): string => (d.way === 'request' ? request(d.remote.service, d.remote.host, d.with) : d.way === 'branch' ? rows.wayBranch : rows.wayDirectory);
  const after = (): string => {
    const { way } = plan;
    if (way?.kind === 'request') return request(plan.service, way.remote.host, plan.used);
    return way === null ? rows.asIs : way.kind === 'branch' ? rows.wayBranch : way.kind === 'make' ? rows.wayMake : rows.wayDirectory;
  };
  const { delivery, executor, look } = settings;
  const agent = (name: string | null): string => (name === null ? rows.none : (AGENTS[name] ?? name));
  const documents = (on: boolean): string[] => plan.documents.filter((d) => d.on === on && d.was !== on).map((d) => `${on ? '+' : '−'} ${d.skill ?? d.path}`);
  const field = (name: Field, text: string): string => text.trim() || (name === 'model' ? own.itsOwn : name === 'planningModel' ? own.asWork : own.usual);
  const said: Record<Change, () => Omit<Row, 'change' | 'label'>> = {
    docs: () => ({ was: null, now: [...plan.added.map((path) => `+ ${path}`), ...documents(true), ...documents(false), ...plan.dropped.map((path) => `− ${path}`)].join(', ') }),
    results: () => ({ was: before(delivery), now: after() }),
    mainLine: () => ({ was: delivery.way === 'directory' ? null : delivery.mainLine, now: plan.mainLine ?? '' }),
    page: () => ({ was: look.preview.offer?.page || rows.none, now: plan.page?.trim() || rows.none }),
    who: () => ({ was: agent(executor?.executor ?? null), now: agent(plan.agent?.connection.executor ?? null) }),
    payer: () => ({ was: executor ? payerSaid(executor.billingSource, language) : null, now: payerSaid(plan.payerNow ?? '', language) }),
    model: () => ({ was: field('model', plan.was.model), now: field('model', plan.fields.model) }),
    planningModel: () => ({ was: field('planningModel', plan.was.planningModel), now: field('planningModel', plan.fields.planningModel) }),
    attempts: () => ({ was: field('attempts', plan.was.attempts), now: field('attempts', plan.fields.attempts) }),
    minutes: () => ({ was: field('minutes', plan.was.minutes), now: field('minutes', plan.fields.minutes) }),
    lighterWork: () => ({ was: executor === null ? null : own.lighterWorkShort[plan.switches.lighterWork ? 'no' : 'yes'], now: own.lighterWorkShort[plan.switches.lighterWork ? 'yes' : 'no'] }),
    strongerWork: () => ({ was: executor === null ? null : own.strongerWorkShort[plan.switches.strongerWork ? 'no' : 'yes'], now: own.strongerWorkShort[plan.switches.strongerWork ? 'yes' : 'no'] }),
    tokens: () => ({ was: null, now: plan.tokens === null ? rows.none : tokensSaid(plan.tokens, language) }),
    alone: () => ({ was: plan.alone ? rows.aloneShort.no : rows.aloneShort.yes, now: plan.alone ? rows.aloneShort.yes : rows.aloneShort.no }),
  };
  return plan.changes.map((change) => ({ change, label: labelOf(change, language), ...said[change]() }));
}

// What a change does to the orders that are open; null where it does nothing to them.
function effectOf(change: Change, settings: ProjectSettings, plan: SettingsPlan, own: SettingsWords): string | null {
  if (change === 'page' || change === 'tokens') return null;
  if (change === 'mainLine') return own.effects.results;
  if (change === 'results') return [plan.sameRemote ? own.effects.program : own.effects.results, ...(plan.plainThere ? [own.effects.plainThere] : []), ...(plan.tokenDropped === null ? [] : [own.tokenDropped(plan.tokenDropped)])].join(' ');
  if (change === 'who') return plan.none ? own.effects.none : settings.executor === null ? own.effects.some : own.effects.who;
  if (change === 'model' || change === 'planningModel' || change === 'minutes') return own.effects.calls;
  if (change === 'alone' && plan.alone && settings.delivery.way === 'directory') return `${own.effects.alone} ${own.effects.aloneFolder}`;
  return own.effects[change];
}

export function Side({ settings, plan, saved, busy, behind, mayAct, onSave, onUndo, words, language }: { settings: ProjectSettings; plan: SettingsPlan; saved: Saved | null; busy: boolean; behind: boolean; mayAct: boolean; onSave: () => void; onUndo: () => void; words: Words; language: Language }): ReactNode {
  const own = SETTINGS_WORDS[language];
  const { root } = settings.look.preview;
  const { projectId } = settings.policy;
  const rows = rowsOf(settings, plan, language);
  const none = rows.length === 0;
  const stands = plan.needsLine ? own.needsLine : plan.wrong.length > 0 ? own.needsRight : null;
  return (
    <aside className="adding-side">
      <p className={none && saved?.any ? 'side-state well' : 'side-state'} role="status">{none ? (saved?.any ? <><Icon name="ok" size={15} />{own.saved}</> : own.unchanged) : own.changed(rows.length)}</p>
      <h1>{own.title(folderName(root))}</h1>
      {saved?.notes.map((note) => <p key={note}>{note}</p>)}
      {none && mayAct && <p className="dim">{own.how}</p>}
      {!none && (
        <dl>
          {rows.map(({ change, label, was, now }) => {
            const effect = effectOf(change, settings, plan, own);
            return (
              <div key={change}>
                <dt>{label}</dt>
                <dd>{was !== null && <><s><span className="sr">{own.from} </span>{was}</s> → </>}{now}</dd>
                {effect !== null && <dd className="effect">{effect}</dd>}
              </div>
            );
          })}
        </dl>
      )}
      {saved && <Outcome saved={saved} language={language} />}
      {!none && stands !== null && <p className="refused">{stands}</p>}
      {mayAct ? (
        <>
          <button type="button" className="act act-main" disabled={none || busy || behind || stands !== null} onClick={onSave}>{busy ? <><Spin />{own.saving}</> : behind ? <><Spin />{own.reading}</> : own.save}</button>
          {!none && <button type="button" className="act act-side" disabled={busy} onClick={onUndo}>{own.undo}</button>}
        </>
      ) : (
        <>
          <p>{own.onlyShows}</p>
          <Command text={initCommand(root)} words={words} />
        </>
      )}
      <Link to={projectAddress(projectId)} className="act act-side">{own.back}</Link>
    </aside>
  );
}
