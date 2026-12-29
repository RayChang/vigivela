// What follows on the same page once the project is added: what of it was not done, and its checks.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChecksFound, ChecksTried, ChecksView, InitResult } from '../../core/contracts.ts';
import { Command, Icon, Spin } from '../parts.tsx';
import { act, ask, useStanding } from '../service.ts';
import type { Words } from '../words.ts';
import type { AddingWords } from '../words/adding.ts';
import { initCommand, quoted } from './plan.ts';
import { checkRows } from './trying.ts';

export interface Part {
  key: 'agent' | 'alone';
  send: () => Promise<unknown>;
  // Why it was refused; null once it is done.
  refused: string | null;
}

function NotDone({ part, root, own, words, onDone }: { part: Part; root: string; own: AddingWords; words: Words; onDone: (refused: string | null) => void }): ReactNode {
  const [busy, setBusy] = useState(false);
  const again = async (): Promise<void> => {
    setBusy(true);
    await part.send().then(() => onDone(null), (error) => onDone((error as Error).message));
    setBusy(false);
  };
  return (
    <li>
      <b>{part.key === 'agent' ? own.partAgent : own.partAlone}</b>
      <p className="refused" role="alert" lang="en">{part.refused}</p>
      <button type="button" className="act act-side" disabled={busy} onClick={() => void again()}>{own.retry}</button>
      <p className="dim">{own.inTerminal}</p>
      <Command text={part.key === 'agent' ? `cd ${quoted(root)} && vigivela config executor` : initCommand(root)} words={words} />
    </li>
  );
}

export function After({ added, parts, checks, own, words, onPart }: { added: InitResult; parts: Part[]; checks: boolean; own: AddingWords; words: Words; onPart: (key: Part['key'], refused: string | null) => void }): ReactNode {
  const failed = parts.filter((p) => p.refused !== null);
  const trial = added.remoteTrial;
  return (
    <>
      {failed.length > 0 && (
        <section className="add-block bad">
          <h2>{own.notDone}</h2>
          <ul>{failed.map((part) => <NotDone key={part.key} part={part} root={added.root} own={own} words={words} onDone={(refused) => onPart(part.key, refused)} />)}</ul>
        </section>
      )}
      {(trial?.problem || trial?.public) && (
        <section className="add-block">
          {trial.problem !== null && <p>{own.remoteProblem(trial.problem)}</p>}
          {trial.public && <p>{own.remotePublic}</p>}
        </section>
      )}
      {checks ? <FindChecks projectId={added.projectId} own={own} words={words} /> : <section className="add-block"><p className="dim">{own.later}</p></section>}
    </>
  );
}

type Finding = { found: ChecksFound } | { has: true } | { unaccepted: string } | null;

function FindChecks({ projectId, own, words }: { projectId: string; own: AddingWords; words: Words }): ReactNode {
  const mayAct = useStanding()?.mayAct !== false;
  const [finding, setFinding] = useState<Finding>(null);
  const [turn, setTurn] = useState(0);
  const [tried, setTried] = useState<ChecksTried | null>(null);
  const [saved, setSaved] = useState<string[] | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const over = useRef(false);
  useEffect(() => {
    over.current = false;
    return () => {
      over.current = true;
    };
  }, []);
  useEffect(() => {
    let left = false;
    setFinding(null);
    setRefused(null);
    void ask<ChecksFound>('checks.find', { projectId }).then(
      (found) => !left && setFinding(found.found.length === 0 && found.registered.length > 0 ? { has: true } : { found }),
      (error) => !left && setFinding({ unaccepted: (error as Error).message }),
    );
    return () => {
      left = true;
    };
  }, [projectId, turn]);
  const found = finding && 'found' in finding ? finding.found : null;

  const run = async (): Promise<void> => {
    if (!found) return;
    setBusy(true);
    setRefused(null);
    setSaved(null);
    try {
      let state = await act<ChecksTried>('checks.try', { projectId, digest: found.digest });
      setTried(state);
      while (state.endedAt === null && !over.current) {
        await new Promise((resolve) => setTimeout(resolve, 500));
        state = await ask<ChecksTried>('checks.tried', { projectId, tryId: state.tryId });
        setTried(state);
      }
      if (state.problem === null && state.results.some((r) => r.passed) && !over.current) {
        await act<ChecksView>('checks.save', { projectId, tryId: state.tryId, repair: [] });
        setSaved(state.results.filter((r) => r.passed).map((r) => r.name));
      }
    } catch (error) {
      setRefused((error as Error).message);
    }
    setBusy(false);
  };
  const stop = (): void => void (tried && act('checks.stop-trying', { projectId, tryId: tried.tryId }).catch((error) => setRefused((error as Error).message)));

  const running = tried !== null && tried.endedAt === null;
  return (
    <section className="add-block checks-found">
      <h2>{own.checks}</h2>
      {finding === null && <p className="dim"><Spin /> {own.finding}</p>}
      {finding && 'has' in finding && <p>{own.haveChecks}</p>}
      {finding && 'unaccepted' in finding && <><p className="refused" role="alert" lang="en">{finding.unaccepted}</p><p className="dim">{own.unaccepted}</p><Command text="vigivela checks show" words={words} /></>}
      {found && found.found.length === 0 && <p>{own.foundNone}</p>}
      {found && found.found.length > 0 && !skipped && (
        <>
          <p>{own.found(found.found.length)}</p>
          <ul className="check-list">
            {checkRows(found.found, tried).map(({ check, state, result }) => (
              <li key={check.name} className={state}>
                <span className="state">{state === 'running' ? <Spin /> : <Icon name={state === 'passed' ? 'ok' : state === 'failed' ? 'x' : 'minus'} size={13} />}{own.check[state]}</span>
                <code>{check.run.join(' ')}</code>
                <span className="dim">{check.name}</span>
                {result?.failed && (
                  <>
                    <p lang="en">{result.failed.say}</p>
                    {result.failed.tail.length > 0 && <pre tabIndex={0}>{result.failed.tail.join('\n')}</pre>}
                  </>
                )}
              </li>
            ))}
          </ul>
          {!tried && <p className="dim">{own.runHow}</p>}
          {running && tried?.now === null && <p className="dim"><Spin /> {own.preparing}</p>}
          {tried?.problem && <p className="refused" role="alert"><span lang="en">{tried.problem}</span> {own.stopped}</p>}
          {!running && saved && <p className="well" role="status"><Icon name="ok" size={15} />{own.saved(saved.join(', '))}</p>}
          {!running && !busy && tried && tried.problem === null && !tried.results.some((r) => r.passed) && <p role="status">{own.nonePassed}</p>}
          {!running && busy && tried && <p className="dim"><Spin /> {own.saving}</p>}
        </>
      )}
      {refused !== null && <p className="refused" role="alert" lang="en">{refused}</p>}
      {skipped && <p className="dim">{own.later}</p>}
      {mayAct && (
        <div className="pair">
          {found && found.found.length > 0 && !saved && !skipped && !running && <button type="button" className="act act-main" disabled={busy} onClick={() => void run()}>{own.run}</button>}
          {found && found.found.length > 0 && !tried && !skipped && <button type="button" className="act act-side" onClick={() => setSkipped(true)}>{own.skip}</button>}
          {running && <button type="button" className="act act-side" onClick={stop}>{own.stop}</button>}
          {(finding && 'unaccepted' in finding) || (tried && !running && !saved) ? <button type="button" className="act act-side" onClick={() => { setTried(null); setTurn((n) => n + 1); }}>{own.findAgain}</button> : null}
        </div>
      )}
    </section>
  );
}
