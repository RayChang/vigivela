// The page that adds a project, as `vigivela init` does in a terminal: the folder first, then the rest filled in with what
// is proposed. Nothing is saved before the one button of the side panel.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { InitResult } from '../../core/contracts.ts';
import type { AddingLook, ProjectOverview } from '../../core/page-views.ts';
import { Link, projectAddress } from '../address.tsx';
import { Command, Icon, Mark, placeOf, Spin } from '../parts.tsx';
import { act, useAsked, useStanding, type Asked } from '../service.ts';
import { AGENTS, type Language, type Words } from '../words.ts';
import { ADDING_WORDS, type AddingWords } from '../words/adding.ts';
import { After, type Part } from './after.tsx';
import { Chooser } from './chooser.tsx';
import { executorCommand, executorSent, folderName, initCommand, initSent, isAnswered, NOTHING_PICKED, type Picked, type Plan, planOf, policySent } from './plan.ts';
import { Alone, Checks, Documents, PageCommand, Program, Results, Row, Who } from './rows.tsx';

interface Looked extends Asked<AddingLook> {
  folder: string;
}

// Asks about a folder, so that nothing is asked while none is chosen. It draws nothing.
function Looking({ folder, mainLine, onLooked }: { folder: string; mainLine: string | null; onLooked: (looked: Looked) => void }): null {
  const asked = useAsked<AddingLook>('adding.look', { path: folder, mainLine }, 86_400_000, false);
  const { data, trouble, busy } = asked;
  useEffect(() => onLooked({ ...asked, folder }), [folder, data, trouble, busy]);
  return null;
}

interface Added {
  result: InitResult;
  parts: Part[];
  checks: boolean;
}

export function Adding({ words, language }: { projects: ProjectOverview[]; words: Words; language: Language }): ReactNode {
  const own = ADDING_WORDS[language];
  const [folder, setFolder] = useState<string | null>(null);
  const [mainLine, setMainLine] = useState<string | null>(null);
  const [picked, setPicked] = useState<Picked>(NOTHING_PICKED);
  const [choosing, setChoosing] = useState(false);
  const [added, setAdded] = useState<Added | null>(null);
  const choose = (path: string): void => {
    setFolder(path);
    setMainLine(null);
    setPicked(NOTHING_PICKED);
  };
  const [looked, setLooked] = useState<Looked | null>(null);
  const asked = looked !== null && looked.folder === folder ? looked : null;
  // What was shown of this folder stays while it is looked at again.
  const held = useRef<{ folder: string; look: AddingLook } | null>(null);
  if (folder !== null && asked?.data) held.current = { folder, look: asked.data };
  const look = folder === null ? null : (asked?.data ?? (held.current?.folder === folder ? held.current.look : null));

  // A program that was installed or logged in to meanwhile is seen when the page comes to the front again.
  const again = useRef<() => void>(() => {});
  again.current = asked?.again ?? (() => {});
  useEffect(() => {
    if (folder === null) return;
    const front = (): void => {
      if (!document.hidden) again.current();
    };
    addEventListener('focus', front);
    document.addEventListener('visibilitychange', front);
    return () => {
      removeEventListener('focus', front);
      document.removeEventListener('visibilitychange', front);
    };
  }, [folder]);

  const plan = look ? planOf(look, picked) : null;
  const trouble = asked?.trouble && typeof asked.trouble === 'object' ? asked.trouble.said : null;
  const root = added?.result.root ?? look?.preview.root ?? folder;
  const rows = look && plan && !look.preview.registered ? { look, plan, picked, pick: (change: Partial<Picked>) => setPicked((was) => ({ ...was, ...change })), own, words, language } : null;

  return (
    <div className="adding">
      {folder !== null && <Looking folder={folder} mainLine={mainLine} onLooked={setLooked} />}
      <div className="adding-main">
        <div className="add-card">
          <Row icon="folder" title={own.folder} ask={own.folderAsks}>
            {root === null ? (
              <p className="dim">{own.noneChosen}</p>
            ) : (
              <p className="chosen">
                <code>{root}</code>
                {look?.preview.offer?.remotes[0] && <span className="tag"><Mark mark={placeOf(look.preview.offer.remotes[0]).mark} />{placeOf(look.preview.offer.remotes[0]).name}</span>}
              </p>
            )}
            {!added && <button type="button" className={root === null ? 'act act-main pick' : 'act act-side pick'} onClick={() => setChoosing(true)}>{root === null ? own.choose : own.change}</button>}
            {look?.preview.registered && !added && <p>{own.already} {look.preview.projectId && <Link to={projectAddress(look.preview.projectId)} className="onward">{own.toProject}<Icon name="arrow" size={15} /></Link>}</p>}
          </Row>
        </div>
        {added ? (
          <After
            added={added.result}
            parts={added.parts}
            checks={added.checks}
            own={own}
            words={words}
            onPart={(key, refused) => setAdded((was) => was && { ...was, parts: was.parts.map((p) => (p.key === key ? { ...p, refused } : p)) })}
          />
        ) : (
          <>
            {folder === null && <p className="add-hint">{own.thenFilled}</p>}
            {folder !== null && !look && !trouble && <p className="add-hint"><Spin /> {own.reading}</p>}
            {trouble !== null && <p className="refused" role="alert" lang="en">{trouble}</p>}
            {rows && (
              <div className="add-card">
                <Documents {...rows} onTurn={(d) => rows.pick({ left: d.on ? [...picked.left, d.path] : picked.left.filter((path) => path !== d.path) })} />
                <Results key={rows.look.preview.root} {...rows} mainLine={mainLine} onMainLine={setMainLine} />
                {(rows.plan.program || rows.plan.programsToKnow.length > 0) && (
                  <section className="add-row follows"><div className="answer"><Program {...rows} onAgain={() => again.current()} busy={asked?.busy ?? false} /></div></section>
                )}
                <PageCommand {...rows} />
                <Who {...rows} />
                <Alone {...rows} />
                <Checks {...rows} />
              </div>
            )}
          </>
        )}
      </div>
      <Side look={look} looking={asked?.data == null && trouble === null} answered={isAnswered(asked?.data ?? null, mainLine, plan)} plan={plan} picked={picked} added={added} root={root} own={own} words={words} onAdded={setAdded} />
      <Chooser open={choosing} from={root === null ? null : root} own={own} onClose={() => setChoosing(false)} onChoose={choose} />
    </div>
  );
}

function summary(plan: Plan, root: string, own: AddingWords): [string, string][] {
  const { way } = plan;
  const place = way?.kind === 'request' ? placeOf({ service: plan.service, host: way.remote.host }).name : '';
  const results = way === null ? own.asIs : way.kind === 'request' ? own.wayRequest(place, own.what[plan.service ?? 'other']) : way.kind === 'branch' ? own.wayBranch : way.kind === 'make' ? own.wayMake : own.wayDirectory;
  const on = plan.documents.filter((d) => d.on).map((d) => d.skill ?? d.path.split('/').at(-1) ?? d.path);
  const rows: [string, string][] = [
    [own.sum.folder, folderName(root)],
    [own.sum.docs, on.length === 0 ? own.none : on.join(', ')],
    [own.sum.results, plan.program && plan.program.used !== 'git' ? own.requestWith(results, plan.program.used) : results],
  ];
  if ((way?.kind === 'request' || way?.kind === 'branch') && plan.mainLine) rows.push([own.sum.mainLine, plan.mainLine]);
  if (plan.page !== null) rows.push([own.sum.page, plan.page.trim() || own.none]);
  rows.push([own.sum.who, plan.agent ? (AGENTS[plan.agent.connection.executor] ?? plan.agent.connection.executor) : own.none]);
  if (plan.alone !== null) rows.push([own.sum.alone, plan.alone ? own.aloneShort.yes : own.aloneShort.no]);
  rows.push([own.sum.checks, plan.checks ? own.checksShort.yes : own.checksShort.no]);
  return rows;
}

function Side({ look, looking, answered, plan, picked, added, root, own, words, onAdded }: { look: AddingLook | null; looking: boolean; answered: boolean; plan: Plan | null; picked: Picked; added: Added | null; root: string | null; own: AddingWords; words: Words; onAdded: (added: Added) => void }): ReactNode {
  const mayAct = useStanding()?.mayAct !== false;
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<{ root: string; said: string } | null>(null);
  const name = root === null ? '' : folderName(root);
  const ready = look !== null && plan !== null && !look.preview.registered;
  // Another main line was named, and what is shown is still of the one before.
  const behind = ready && looking;

  const submit = async (): Promise<void> => {
    if (!ready) return;
    setBusy(true);
    setRefused(null);
    try {
      const result = await act<InitResult>('project.init', initSent(look, plan, picked));
      const { projectId } = result;
      const parts: Part[] = [];
      const executor = executorSent(look, plan);
      if (executor) parts.push({ key: 'agent', send: () => act('config.executor', { projectId, ...executor }), command: executorCommand(result.root, executor), refused: null });
      const policy = policySent(look, plan);
      if (policy) parts.push({ key: 'alone', send: () => act('policy.accept', { projectId, ...policy }), command: initCommand(result.root), refused: null });
      for (const part of parts) await part.send().catch((error) => (part.refused = (error as Error).message));
      onAdded({ result, parts, checks: plan.checks });
    } catch (error) {
      setRefused({ root: look.preview.root, said: (error as Error).message });
    }
    setBusy(false);
  };

  return (
    <aside className="adding-side">
      {added ? (
        <>
          {added.parts.every((p) => p.refused === null) && <p className="side-state well"><Icon name="ok" size={15} />{own.allSet}</p>}
          <h1>{own.addedTitle(name)}</h1>
          <p className="dim">{own.firstHow}</p>
          <Link to={projectAddress(added.result.projectId)} className="act act-main">{own.firstOrder}<Icon name="arrow" size={15} /></Link>
        </>
      ) : (
        <>
          <p className="side-state">{ready ? <><Icon name="ok" size={15} />{own.allSet}</> : own.chooseFirst}</p>
          <h1>{own.title(name)}</h1>
          <p className="dim">{ready ? own.unchanged : own.thenProposed}</p>
          {ready && <dl>{summary(plan, look.preview.root, own).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
          {mayAct ? (
            <button type="button" className="act act-main" disabled={!ready || !answered || busy} onClick={() => void submit()}>{busy ? <><Spin />{own.adding}</> : behind ? <><Spin />{own.reading}</> : own.submit}</button>
          ) : (
            <>
              <p>{own.onlyShows}</p>
              <Command text={ready ? initCommand(look.preview.root) : 'vigivela init'} words={words} />
            </>
          )}
          {refused && refused.root === look?.preview.root && <p className="refused" role="alert"><span><b>{own.refused}</b> <span lang="en">{refused.said.replace(/^Nothing was saved: /, '')}</span></span></p>}
          <Link to="/" className="act act-side">{own.cancel}</Link>
          <p className="dim">{own.same}</p>
        </>
      )}
    </aside>
  );
}
