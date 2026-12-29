// Removing a project: a warning that counts what goes, and a slider that has to be drawn to its end.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { ProjectRemoved, ProjectSummary, RemovalView } from '../../core/contracts.ts';
import { useGo, usePath } from '../address.tsx';
import { Dialog, SlideToConfirm } from '../glass.tsx';
import { Command, Icon } from '../parts.tsx';
import { act, ask, Lost, Refused, useStanding } from '../service.ts';
import { REMOVING_WORDS } from '../words/removing.ts';
import type { Language, Words } from '../words.ts';

const nameOf = (root: string): string => root.split('/').findLast((part) => part !== '') ?? root;

// What was removed last is told above the list: the project's own card and page are gone by then.
let last: { name: string; result: ProjectRemoved } | null = null;
const readers = new Set<() => void>();
const tell = (next: typeof last): void => {
  last = next;
  for (const changed of [...readers]) changed();
};

export function Removed({ language }: { language: Language }): ReactNode {
  const own = REMOVING_WORDS[language];
  const said = useSyncExternalStore(
    (changed) => {
      readers.add(changed);
      return () => readers.delete(changed);
    },
    () => last,
  );
  if (said === null) return null;
  const { name, result } = said;
  return (
    <section className="notice removed" role="status">
      <Icon name="ok" />
      <div>
        <p>{own.removed(name, result.orders)}</p>
        {result.left.length > 0 && <><p>{own.left}</p><ul>{result.left.map((path) => <li key={path}><code>{path}</code></li>)}</ul></>}
      </div>
      <button type="button" aria-label={own.close} title={own.close} onClick={() => tell(null)}><Icon name="x" size={16} /></button>
    </section>
  );
}

export function Remove({ project, words, language }: { project: ProjectSummary; words: Words; language: Language }): ReactNode {
  const own = REMOVING_WORDS[language];
  const name = nameOf(project.root);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="remove" aria-label={own.removeIt(name)} title={own.removeIt(name)} onClick={() => setOpen(true)}><Icon name="trash" size={17} /></button>
      {open && <Asked project={project} name={name} words={words} language={language} onClose={() => setOpen(false)} />}
    </>
  );
}

function Asked({ project, name, words, language, onClose }: { project: ProjectSummary; name: string; words: Words; language: Language; onClose: () => void }): ReactNode {
  const own = REMOVING_WORDS[language];
  const mayAct = useStanding()?.mayAct !== false;
  const go = useGo();
  const path = usePath();
  const { projectId } = project;
  const [view, setView] = useState<RemovalView | null>(null);
  const [busy, setBusy] = useState(false);
  // What the page says of a refusal, and the service's own words where it has any.
  const [trouble, setTrouble] = useState<{ said: string; own: string | null } | null>(null);
  const told = (error: unknown): void => setTrouble(error instanceof Lost ? { said: own.lost, own: null } : { said: own.refused, own: (error as Error).message });
  const count = (): Promise<void> => ask<RemovalView>('project.removal', { projectId }).then(setView, told);
  useEffect(() => void count(), []);

  const remove = async (): Promise<void> => {
    if (view === null) return;
    setBusy(true);
    setTrouble(null);
    try {
      const result = await act<ProjectRemoved>('project.remove', { projectId, orders: view.orders });
      tell({ name, result });
      if (path !== '/') go('/');
      onClose();
    } catch (error) {
      setBusy(false);
      told(error);
      if (error instanceof Refused && error.code === 'stale_state') {
        await count();
        setTrouble({ said: own.moved, own: null });
      }
      throw error;
    }
  };

  const none = view?.orders === 0;
  const { delivery } = project;
  return (
    <Dialog
      open
      grave
      onClose={() => { if (!busy) onClose(); }}
      title={own.title(name)}
      about={view === null ? own.reading : none ? own.aboutNone : own.about(view.orders, view.unfinished)}
      actions={[{ label: own.cancel, disabled: busy }]}
    >
      <div className="removal">
        <p className="removal-at"><code>{project.root}</code></p>
        {view !== null && (
          <div className="removal-parts">
            <section className="goes">
              <h3><Icon name="trash" size={15} />{own.goes}</h3>
              <ul>
                {!none && <li>{own.records}</li>}
                <li>{own.accepted}</li>
                {view.unfinished > 0 && <li>{own.stopped}</li>}
                {view.onlyHere !== null && <li className="heed">{own.onlyHere(view.onlyHere.orders)}<code>{view.onlyHere.directory}</code></li>}
              </ul>
            </section>
            <section className="stays">
              <h3><Icon name="shield" size={15} />{own.stays}</h3>
              <ul>
                <li>{own.folder(view.missing)}</li>
                {!none && delivery.way !== 'directory' && <li>{own.branches}</li>}
                {view.requests > 0 && <li>{own.requests(view.requests, own.what[delivery.service === 'github' || delivery.service === 'gitlab' ? delivery.service : 'other'])}</li>}
                {view.keys !== null && <li>{own.keys}</li>}
              </ul>
            </section>
          </div>
        )}
        {trouble !== null && <p className="refused" role="alert">{trouble.said}{trouble.own !== null && <> <span lang="en">{trouble.own}</span></>}</p>}
        {view !== null && !mayAct && <div className="removal-out"><p>{own.inTerminal}</p><Command text={`vigivela project remove ${/^[\w@%+=:,./-]+$/.test(project.root) ? project.root : `'${project.root.replaceAll("'", `'\\''`)}'`}`} words={words} /></div>}
        {view !== null && mayAct && (none ? <button type="button" className="act act-grave" disabled={busy} onClick={() => void remove().catch(() => {})}>{busy ? own.busy : own.yes}</button> : <SlideToConfirm label={own.slide(view.orders)} busy={own.busy} done={own.done} failed={own.failed} onConfirm={remove} />)}
      </div>
    </Dialog>
  );
}
