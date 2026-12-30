// The page of a project's settings: the questions of the page that adds one, filled with what is in force. Nothing is
// saved before the one button of the side panel; the checks alone go their own way, as they are tried first.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import type { InitResult } from '../../core/contracts.ts';
import type { ProjectSettings } from '../../core/page-views.ts';
import { FindChecks } from '../adding/after.tsx';
import { quoted } from '../adding/plan.ts';
import { Alone, Documents, PageCommand, Program, Results, Row, Who } from '../adding/rows.tsx';
import { Link } from '../address.tsx';
import { Command, Icon, Spin } from '../parts.tsx';
import { act, ask, Refused, useStanding } from '../service.ts';
import { payerSaid, type Language, type Words } from '../words.ts';
import { PROJECT_WORDS } from '../words/project.ts';
import { ROW_WORDS, SETTINGS_WORDS, type SettingsWords } from '../words/settings.ts';
import { tokensSaid } from '../words/standing.ts';
import { FIELDS, NOTHING_CHANGED, OF_ONE_AGENT, SWITCHES, partsOf, settingsPlan, settled, type Changed, type Part, type SettingsPlan } from './plan.ts';
import { Outcome, Side, type Saved } from './side.tsx';

interface Read {
  mainLine: string | null;
  settings: ProjectSettings;
}

// What is cleared once it is saved, by the request that saved it.
const SENT_BY: Record<Part['method'], (keyof Changed)[]> = {
  'project.init': ['docs', 'added', 'way', 'service', 'program', 'page'],
  'config.executor': ['agent', 'payer', ...FIELDS, ...SWITCHES],
  'policy.accept': ['alone'],
};
const without = (changed: Changed, keys: readonly (keyof Changed)[]): Changed => ({ ...changed, ...Object.fromEntries(keys.map((key) => [key, NOTHING_CHANGED[key]])) });

export function Settings({ projectId, words, language }: { projectId: string; words: Words; language: Language }): ReactNode {
  const own = SETTINGS_WORDS[language];
  const rows = ROW_WORDS[language];
  const mayAct = useStanding()?.mayAct !== false;
  const [read, setRead] = useState<Read | null>(null);
  const [trouble, setTrouble] = useState<{ said: string; gone: boolean } | null>(null);
  const [mainLine, setMainLine] = useState<string | null>(null);
  const [changed, setChanged] = useState<Changed>(NOTHING_CHANGED);
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Saved | null>(null);
  const [looking, setLooking] = useState(false);

  const saving = useRef(false);
  // Only the answer to the last question counts: another main line may have been named meanwhile.
  const turn = useRef(0);
  const look = useCallback(async (line: string | null): Promise<ProjectSettings | 'failed' | 'overtaken'> => {
    const mine = ++turn.current;
    setReading(true);
    try {
      const settings = await ask<ProjectSettings>('project.settings', { projectId, mainLine: line });
      if (mine !== turn.current) return 'overtaken';
      setRead({ mainLine: line, settings });
      // A main line that a command has set meanwhile is no choice any more.
      if (line !== null && settings.delivery.way !== 'directory' && settings.delivery.mainLine === line) setMainLine(null);
      setChanged((was) => settled(settings, was));
      setTrouble(null);
      setReading(false);
      return settings;
    } catch (error) {
      if (mine !== turn.current) return 'overtaken';
      setTrouble({ said: (error as Error).message, gone: error instanceof Refused && error.code === 'project_not_registered' });
      setReading(false);
      return 'failed';
    }
  }, [projectId]);
  useEffect(() => {
    void look(mainLine);
    // A program that was logged in to meanwhile, or a setting changed by a command, is seen when the page comes to the front.
    const front = (): void => {
      if (!document.hidden && !saving.current) void look(mainLine);
    };
    addEventListener('focus', front);
    return () => {
      turn.current += 1;
      removeEventListener('focus', front);
    };
  }, [look, mainLine]);

  if (read === null) {
    if (trouble === null) return <p className="reading">{own.reading}</p>;
    return (
      <section className="empty">
        <span className="sign"><Icon name="folder" size={26} /></span>
        <h1>{trouble.gone ? words.notThere : words.notRead}</h1>
        {saved?.any && <p>{saved.refused ? own.partUnseen : own.savedUnseen}</p>}
        {saved?.notes.map((note) => <p key={note}>{note}</p>)}
        {saved && <Outcome saved={saved} language={language} />}
        <p>{trouble.gone ? PROJECT_WORDS[language].removed : own.notRead}</p>
        <p className="dim" lang="en">{trouble.said}</p>
        <Link to="/" className="onward">{PROJECT_WORDS[language].toAll}<Icon name="arrow" size={15} /></Link>
      </section>
    );
  }

  const { settings } = read;
  const plan = settingsPlan(settings, changed, read.mainLine);
  const pick = (more: Partial<Changed>): void => {
    setSaved(null);
    // The model typed for one AI is not meant for another.
    setChanged((was) => settled(settings, { ...was, ...('agent' in more ? OF_ONE_AGENT : {}), ...more }));
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    saving.current = true;
    setSaved(null);
    let [left, line] = [changed, mainLine];
    const now: Saved = { any: false, refused: null, notes: [] };
    for (const part of partsOf(settings, plan, changed)) {
      try {
        const result = await act<unknown>(part.method, part.params);
        now.any = true;
        left = without(left, SENT_BY[part.method]);
        if (part.method === 'project.init') {
          line = null;
          const trial = (result as InitResult).remoteTrial;
          if (part.changes.some((change) => change === 'results' || change === 'mainLine')) now.notes = [...(trial?.problem ? [rows.remoteProblem(trial.problem)] : []), ...(trial?.public ? [rows.remotePublic] : [])];
        }
      } catch (error) {
        // What comes after may rest on it, such as the rules on where results go. All of it stays to be saved.
        now.refused = { changes: part.changes, said: (error as Error).message };
        break;
      }
    }
    // What was saved is shown as it is in force, in one go with the changes that are left.
    const next = await look(line);
    // What is on the page would else be of before, and look as if it were in force.
    if (next === 'failed') setRead(null);
    setChanged(typeof next === 'string' ? left : settled(next, left));
    if (line === null) setMainLine(null);
    setSaved(now);
    saving.current = false;
    setBusy(false);
  };

  const row = { look: settings.look, plan, picked: changed, pick, own: rows, words, language };
  const { root } = settings.look.preview;
  return (
    <div className="adding">
      <div className="adding-main">
        {trouble !== null && <p className="refused" role="alert" lang="en">{trouble.said}</p>}
        <fieldset className="all" disabled={!mayAct || busy}>
          <div className="add-card">
            <Documents {...row} fresh={own.fresh} onTurn={(d) => pick({ docs: { ...changed.docs, [d.path]: !d.on } })}>
              {plan.gone.filter((path) => !settings.look.preview.skipped.some((s) => s.path === path)).map((path) => <p key={path} className="dim">{own.gone(path)}</p>)}
            </Documents>
            <Results {...row} mainLine={mainLine} onMainLine={(name) => { setSaved(null); setMainLine(settings.delivery.way !== 'directory' && name === settings.delivery.mainLine ? null : name); }}>
              {plan.lost !== null && <p className="warn">{plan.lost.what === 'repository' ? own.lost.repository : own.lost[plan.lost.what](plan.lost.name)}</p>}
            </Results>
            {(plan.program || plan.token !== null) && (
              <section className="add-row follows">
                <div className="answer">
                  <Program {...row} onAgain={() => void look(mainLine)} busy={reading} />
                  {plan.token !== null && <><p className="dim">{own.token(plan.token)}</p><Command text={`cd ${quoted(root)} && vigivela config delivery --credential <store>:<name>`} words={words} /></>}
                </div>
              </section>
            )}
            <PageCommand {...row} />
            <Who {...row} none={plan.none}><Limits reach={settings.policy.reach} plan={plan} now={settings.executor} changed={changed} pick={pick} own={own} language={language} /></Who>
            <Alone {...row} trial={plan.changes.includes('alone')}>
              {plan.held && <><p className="warn">{own.held}</p><Command text={`cd ${quoted(root)} && vigivela policy`} words={words} /></>}
            </Alone>
            {plan.rulesFile !== null && (
              <Row icon="spark" title={rows.alone} ask={rows.aloneAsk}>
                <p>{plan.rulesFile.inForce ? own.rulesOwn : own.rulesChanged}</p>
                <Command text={`cd ${quoted(root)} && vigivela policy`} words={words} />
              </Row>
            )}
          </div>
        </fieldset>
        <Checks settings={settings} own={own} title={rows.checks} words={words}>
          {mayAct && settings.checks.upToDate && !looking && <button type="button" className="act act-side pick" onClick={() => setLooking(true)}>{settings.checks.accepted?.checks.length ? own.lookMore : own.look}</button>}
        </Checks>
        {looking && <FindChecks projectId={projectId} own={rows} words={words} onSaved={() => void look(mainLine)} />}
      </div>
      <Side settings={settings} plan={plan} saved={saved} busy={busy} behind={read.mainLine !== mainLine} mayAct={mayAct} onSave={() => void save()} onUndo={() => { setChanged(NOTHING_CHANGED); setMainLine(null); setSaved(null); }} words={words} language={language} />
    </div>
  );
}

function Limits({ reach, plan, now, changed, pick, own, language }: { reach: ProjectSettings['policy']['reach']; plan: SettingsPlan; now: ProjectSettings['executor']; changed: Changed; pick: (more: Partial<Changed>) => void; own: SettingsWords; language: Language }): ReactNode {
  const { payerNow, tokens } = plan;
  if (plan.agent === null) return null;
  return (
    <>
      {payerNow !== null && now !== null && (
        <div className="program">
          <p>{own.payerNow(payerSaid(payerNow, language), payerSaid(now.billingSource, language))}</p>
          {changed.payer === payerNow ? <p className="well">{own.agreed}</p> : <button type="button" className="act act-side small" onClick={() => pick({ payer: payerNow })}>{own.agree(payerSaid(payerNow, language))}</button>}
        </div>
      )}
      <div className="limits">
        {FIELDS.map((field) => (
          <label key={field}>
            <b>{own[field]}</b>
            <input name={field} value={plan.fields[field]} onChange={(e) => pick({ [field]: e.target.value })} aria-invalid={plan.wrong.includes(field)} inputMode={field === 'model' || field === 'planningModel' ? 'text' : 'decimal'} spellCheck={false} autoComplete="off" />
            <small>{plan.wrong.includes(field) ? own.wrong[field] : own[`${field}Hint`]}</small>
            {plan.beyondPlan.includes(field) && <em className="warn">{own.beyondPlan}</em>}
          </label>
        ))}
      </div>
      {SWITCHES.map((name) => (
        <label key={name} className="turn">
          <input type="checkbox" name={name} checked={plan.switches[name]} onChange={(e) => pick({ [name]: e.target.checked })} />
          <span>
            <b>{own[name]}</b><small>{own[`${name}Hint`]}</small>
            {plan.beyondPlan.includes(name) && <em className="warn">{own.beyondPlan}<br />{own.creditsOff}</em>}
            {plan.idle[name] !== undefined && <em className="warn">{own.idle(plan.idle[name], plan.fields.model.trim())}</em>}
          </span>
        </label>
      ))}
      {reach && <p className="dim">{own.reach(reach)}</p>}
      <p className="dim">{own.looks}</p>
      {tokens !== null && <p className="dim">{own.tokens(tokensSaid(tokens, language))}</p>}
    </>
  );
}

function Checks({ settings, own, title, words, children }: { settings: ProjectSettings; own: SettingsWords; title: string; words: Words; children: ReactNode }): ReactNode {
  const { checks } = settings;
  const list = checks.accepted?.checks ?? [];
  const command = `cd ${quoted(settings.look.preview.root)} && vigivela checks`;
  return (
    <div className="add-card">
      <Row icon="list" title={title} ask={own.checksAsk}>
        {list.length === 0 ? <p className="dim">{own.checksNone}</p> : <ul className="check-list plain">{list.map((check) => <li key={check.name}><code>{check.run.join(' ')}</code><span className="dim">{check.name}{check.outside ? ` · ${own.outsideWall}` : ''}</span></li>)}</ul>}
        {!checks.upToDate ? <><p className="warn">{checks.file.status === 'missing' ? own.checksGone : own.checksChanged}</p><Command text={command} words={words} /></> : list.length > 0 && <><p className="dim">{own.checksEdit}</p><Command text={command} words={words} /></>}
        {children}
      </Row>
    </div>
  );
}
