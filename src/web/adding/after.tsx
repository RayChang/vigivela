// What follows on the same page once the project is added: what of it was not done, and its checks.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ChecksFound, ChecksTried, FoundCheck, InitResult } from '../../core/contracts.ts';
import { Command, Icon, Spin } from '../parts.tsx';
import { act, ask, Lost, Refused, useStanding } from '../service.ts';
import type { Words } from '../words.ts';
import type { AddingWords } from '../words/adding.ts';
import { checkRows, toLetOutside } from './trying.ts';

export interface Part {
  key: 'agent' | 'alone';
  send: () => Promise<unknown>;
  // The same in a terminal.
  command: string;
  // Why it was refused; null once it is done.
  refused: string | null;
}

function NotDone({ part, own, words, onDone }: { part: Part; own: AddingWords; words: Words; onDone: (refused: string | null) => void }): ReactNode {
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
      <Command text={part.command} words={words} />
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
          <ul>{failed.map((part) => <NotDone key={part.key} part={part} own={own} words={words} onDone={(refused) => onPart(part.key, refused)} />)}</ul>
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

// Have the service try them, and follow it until it ends or this page is left. The service saves those that pass when the
// trying ends, whether this page is still open or not.
async function tryNow(params: { projectId: string; digest: string; outside?: string[] }, show: (state: ChecksTried) => void, left: () => boolean): Promise<ChecksTried> {
  const { projectId } = params;
  let state = await act<ChecksTried>('checks.try', { ...params, save: true });
  show(state);
  while (state.endedAt === null && !left()) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    // A service that does not answer for a moment goes on with it.
    state = await ask<ChecksTried>('checks.tried', { projectId, tryId: state.tryId }).catch((error) => {
      if (error instanceof Lost) return state;
      throw error;
    });
    show(state);
  }
  return state;
}

function CheckList({ found, tried, own }: { found: readonly FoundCheck[]; tried: ChecksTried | null; own: AddingWords }): ReactNode {
  return (
    <ul className="check-list">
      {checkRows(found, tried).map(({ check, state, result }) => (
        <li key={check.name} className={state}>
          <span className="state">{state === 'running' ? <Spin /> : <Icon name={state === 'passed' ? 'ok' : state === 'failed' ? 'x' : 'minus'} size={13} />}{own.check[state]}</span>
          <code>{check.run.join(' ')}</code>
          <span className="dim">{check.name}{check.outside ? ` · ${own.outsideWall}` : ''}</span>
          {result?.failed && (
            <>
              <p lang="en">{result.failed.say}</p>
              {result.failed.tail.length > 0 && <pre tabIndex={0}>{result.failed.tail.join('\n')}</pre>}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

// The end-to-end tests that did not pass behind the wall: whether they may run outside it. Nothing is chosen beforehand,
// and what it opens is said before the button.
function LetOutside({ projectId, own, mayAct, onSaved }: { projectId: string; own: AddingWords; mayAct: boolean; onSaved: (() => void) | undefined }): ReactNode {
  const [found, setFound] = useState<ChecksFound | null>(null);
  const [tried, setTried] = useState<ChecksTried | null>(null);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const over = useRef(false);
  useEffect(() => {
    over.current = false;
    // Read again: what passed is a check of the project by now, and the list another one.
    void ask<ChecksFound>('checks.find', { projectId }).then((look) => !over.current && setFound(look), (error) => !over.current && setRefused((error as Error).message));
    return () => {
      over.current = true;
    };
  }, [projectId]);
  const asked = toLetOutside(found?.found ?? []);
  if (!found || asked.length === 0) return refused === null ? null : <p className="refused" role="alert" lang="en">{refused}</p>;
  const run = async (): Promise<void> => {
    setBusy(true);
    setRefused(null);
    try {
      const state = await tryNow({ projectId, digest: found.digest, outside: asked.map((check) => check.name) }, setTried, () => over.current);
      if (state.saved?.length && !over.current) onSaved?.();
    } catch (error) {
      setTried(null);
      setRefused((error as Error).message);
    }
    setBusy(false);
  };
  const running = tried !== null && tried.endedAt === null;
  return (
    <section className="let-outside">
      <h3>{own.outsideTitle}</h3>
      <p>{own.outsideWhy}</p>
      <CheckList found={asked} tried={tried} own={own} />
      {asked.some((check) => check.turn > 1) && asked.some((check) => check.turn === 1) && <p className="dim">{own.outsideParts(asked.filter((check) => check.turn > 1).map((check) => check.name).join(', '))}</p>}
      <p className="warn">{own.outsideMeans}</p>
      {running && <p className="dim">{own.goesOn}</p>}
      {tried?.problem && <p className="refused" role="alert" lang="en">{tried.problem}</p>}
      {tried?.saved?.length ? <p className="well" role="status"><Icon name="ok" size={15} />{own.outsideSaved(tried.saved.join(', '))}</p> : tried && !running && !tried.problem && <p role="status">{own.outsideNot}</p>}
      {refused !== null && <p className="refused" role="alert" lang="en">{refused}</p>}
      {mayAct && (
        <div className="pair">
          {!running && !tried?.saved?.length && <button type="button" className="act act-side" disabled={busy} onClick={() => void run()}>{own.outsideYes}</button>}
          {running && <button type="button" className="act act-side" onClick={() => void act('checks.stop-trying', { projectId, tryId: tried.tryId }).catch((error) => setRefused((error as Error).message))}>{own.stop}</button>}
        </div>
      )}
    </section>
  );
}

type Finding = { found: ChecksFound } | { has: true } | { unaccepted: string } | { failed: string } | null;

export function FindChecks({ projectId, own, words, onSaved }: { projectId: string; own: AddingWords; words: Words; onSaved?: () => void }): ReactNode {
  const mayAct = useStanding()?.mayAct !== false;
  const [finding, setFinding] = useState<Finding>(null);
  const [turn, setTurn] = useState(0);
  const [tried, setTried] = useState<ChecksTried | null>(null);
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
      (error) => !left && setFinding(error instanceof Refused && error.code === 'checks_changed' ? { unaccepted: error.message } : { failed: (error as Error).message }),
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
    try {
      const state = await tryNow({ projectId, digest: found.digest }, setTried, () => over.current);
      if (state.saved?.length && !over.current) onSaved?.();
    } catch (error) {
      setTried(null);
      setRefused((error as Error).message);
    }
    setBusy(false);
  };
  const stop = (): void => void (tried && act('checks.stop-trying', { projectId, tryId: tried.tryId }).catch((error) => setRefused((error as Error).message)));

  const running = tried !== null && tried.endedAt === null;
  const saved = tried?.saved?.length ? tried.saved : null;
  return (
    <section className="add-block checks-found">
      <h2>{own.checks}</h2>
      {finding === null && <p className="dim"><Spin /> {own.finding}</p>}
      {finding && 'has' in finding && <p>{own.haveChecks}</p>}
      {finding && 'unaccepted' in finding && <><p className="refused" role="alert" lang="en">{finding.unaccepted}</p><p className="dim">{own.unaccepted}</p><Command text="vigivela checks show" words={words} /></>}
      {finding && 'failed' in finding && <p className="refused" role="alert" lang="en">{finding.failed}</p>}
      {found && found.found.length === 0 && <p>{own.foundNone}</p>}
      {found && found.found.length > 0 && !skipped && (
        <>
          <p>{own.found(found.found.length)}</p>
          <CheckList found={found.found} tried={tried} own={own} />
          {!tried && <p className="dim">{own.runHow}</p>}
          {running && tried?.now === null && <p className="dim"><Spin /> {own.preparing}</p>}
          {running && <p className="dim">{own.goesOn}</p>}
          {tried?.problem && <p className="refused" role="alert"><span lang="en">{tried.problem}</span> {own.stopped}</p>}
          {!running && saved && <p className="well" role="status"><Icon name="ok" size={15} />{own.saved(saved.join(', '))}</p>}
          {!running && !busy && tried && tried.problem === null && !tried.results.some((r) => r.passed) && <p role="status">{own.nonePassed}</p>}
          {!running && !busy && tried && tried.problem === null && <LetOutside projectId={projectId} own={own} mayAct={mayAct} onSaved={onSaved} />}
        </>
      )}
      {refused !== null && <p className="refused" role="alert" lang="en">{refused}</p>}
      {skipped && <p className="dim">{own.later}</p>}
      {mayAct && (
        <div className="pair">
          {found && found.found.length > 0 && !saved && !skipped && !running && <button type="button" className="act act-main" disabled={busy} onClick={() => void run()}>{own.run}</button>}
          {found && found.found.length > 0 && !tried && !skipped && <button type="button" className="act act-side" onClick={() => setSkipped(true)}>{own.skip}</button>}
          {running && <button type="button" className="act act-side" onClick={stop}>{own.stop}</button>}
          {(finding && ('unaccepted' in finding || 'failed' in finding)) || (tried && !running && !saved) ? <button type="button" className="act act-side" onClick={() => { setTried(null); setTurn((n) => n + 1); }}>{own.findAgain}</button> : null}
        </div>
      )}
    </section>
  );
}
