// The folders of the machine the service runs on, one folder at a time.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { FolderList, FolderView } from '../../core/page-views.ts';
import { Dialog } from '../glass.tsx';
import { Icon, Mark, placeOf } from '../parts.tsx';
import { useAsked } from '../service.ts';
import type { AddingWords } from '../words/adding.ts';
import { folderName, stepsTo } from './plan.ts';

function Chips({ folder, own }: { folder: Pick<FolderView, 'projectId' | 'git' | 'closed'>; own: AddingWords }): ReactNode {
  const place = folder.git && folder.git.host !== null ? placeOf(folder.git) : null;
  return (
    <span className="chips">
      {folder.projectId !== null && <span className="tag had"><Icon name="ok" size={12} />{own.added}</span>}
      {folder.closed && <span className="tag">{own.closed}</span>}
      {folder.git && <span className="tag">{place ? <><Mark mark={place.mark} size={13} />{place.name}</> : <><Mark mark="git" size={13} />{own.noRemote}</>}</span>}
    </span>
  );
}

export function Chooser({ open, from, own, onClose, onChoose }: { open: boolean; from: string | null; own: AddingWords; onClose: () => void; onChoose: (path: string) => void }): ReactNode {
  return open ? <Open from={from} own={own} onClose={onClose} onChoose={onChoose} /> : null;
}

function Open({ from, own, onClose, onChoose }: { from: string | null; own: AddingWords; onClose: () => void; onChoose: (path: string) => void }): ReactNode {
  const [path, setPath] = useState(from);
  const [marked, setMarked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const { data, trouble } = useAsked<FolderList>('directories.list', { path }, 86_400_000, false);
  // What was shown stays until the next answer is there.
  const held = useRef<FolderList | null>(null);
  if (data) held.current = data;
  const list = data ?? held.current;
  const rows = useRef<HTMLUListElement>(null);
  // The row of the folder that was left is marked again on the way up.
  const left = useRef<string | null>(null);
  useEffect(() => {
    if (!data) return;
    const back = data.folders.find((f) => f.path === left.current);
    left.current = null;
    setMarked(back?.path ?? null);
    // An empty folder has no row: the list itself takes the focus, so that the keys go on to work.
    const row = rows.current?.querySelectorAll<HTMLElement>('[role="option"]')[back ? data.folders.indexOf(back) : 0];
    (row ?? rows.current)?.focus();
  }, [data]);

  const go = (to: string): void => {
    left.current = list?.path ?? null;
    setMarked(null);
    setPath(to);
  };
  const choosable = (folder: Pick<FolderView, 'projectId' | 'closed'> | undefined): boolean => folder !== undefined && folder.projectId === null && !folder.closed;
  const picked = list?.folders.find((f) => f.path === marked);
  // Nothing marked: the folder one is in.
  const target = picked ?? (list ? { ...list.self, path: list.path, name: folderName(list.path) } : undefined);
  const take = (to: string): void => {
    onChoose(to);
    onClose();
  };

  const onKey = (event: KeyboardEvent<HTMLUListElement>): void => {
    if (!list) return;
    const at = list.folders.findIndex((f) => f.path === marked);
    const mark = (index: number): void => {
      const to = list.folders[Math.max(0, Math.min(list.folders.length - 1, index))];
      if (!to) return;
      setMarked(to.path);
      (rows.current?.children[list.folders.indexOf(to)]?.firstElementChild as HTMLElement | null)?.focus();
    };
    if (event.key === 'ArrowDown') mark(at + 1);
    else if (event.key === 'ArrowUp') mark(at < 0 ? 0 : at - 1);
    else if (event.key === 'Home') mark(0);
    else if (event.key === 'End') mark(list.folders.length - 1);
    else if (event.key === 'ArrowRight' && picked && !picked.closed) go(picked.path);
    else if (event.key === 'ArrowLeft' && list.parent !== null) go(list.parent);
    else if (event.key === 'Enter' && picked && choosable(picked)) take(picked.path);
    else return;
    event.preventDefault();
  };

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={own.chooserTitle}
      about={own.chooserAbout}
      actions={[
        { label: own.cancel },
        { label: target && marked !== null ? own.take : own.takeThis(target?.name ?? ''), main: true, disabled: !choosable(target), onPress: () => target && take(target.path) },
      ]}
    >
      <div className="chooser-folders">
        <div className="way">
          <button type="button" className="up-one" aria-label={own.up} title={own.up} disabled={!list?.parent} onClick={() => list?.parent && go(list.parent)}><Icon name="up" size={16} /></button>
          <nav aria-label={own.way} ref={(at) => { if (at) at.scrollLeft = at.scrollWidth; }}>
            {list && stepsTo(list.path).map((step, i, all) => (
              <button type="button" key={step.path} aria-current={i === all.length - 1 ? 'location' : undefined} onClick={() => go(step.path)}>{step.name}</button>
            ))}
          </nav>
        </div>
        {trouble && typeof trouble === 'object' && <p className="refused" role="alert" lang="en">{trouble.said}</p>}
        <ul className="folders" role="listbox" aria-label={own.folders} ref={rows} tabIndex={list && list.folders.length === 0 ? 0 : -1} onKeyDown={onKey}>
          {list?.folders.map((folder, i) => (
            <li key={folder.path} role="presentation" className={folder.path === marked ? 'on' : folder.projectId !== null || folder.closed ? 'off' : undefined}>
              <div role="option" aria-selected={folder.path === marked} aria-disabled={!choosable(folder)} tabIndex={folder.path === marked || (marked === null && i === 0) ? 0 : -1} onClick={() => setMarked(folder.path)} onDoubleClick={() => !folder.closed && go(folder.path)}>
                <Icon name="folder" size={18} />
                <span className="name" title={folder.name}>{folder.name}</span>
                <Chips folder={folder} own={own} />
              </div>
              <button type="button" tabIndex={-1} aria-label={own.openIt(folder.name)} disabled={folder.closed} onClick={() => go(folder.path)}><Icon name="next" size={15} /></button>
            </li>
          ))}
          {list && list.folders.length === 0 && <li className="none" role="presentation">{list.self.closed ? own.closedHere : own.empty}</li>}
        </ul>
        {list?.more && <p className="dim">{own.more}</p>}
        <form onSubmit={(event) => { event.preventDefault(); if (typed.trim() !== '') go(typed.trim()); }}>
          <input value={typed} onChange={(e) => setTyped(e.target.value)} aria-label={own.pathLabel} placeholder={own.pathLabel} spellCheck={false} autoComplete="off" />
          <button type="submit" className="act act-side">{own.go}</button>
        </form>
        <p className="dim">{own.keys}</p>
      </div>
    </Dialog>
  );
}
