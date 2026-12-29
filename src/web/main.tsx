// The page the service serves on this machine: a side bar, a head, and one page at a time by its address.
import { StrictMode, useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { DoctorView, MachineSettingsView, ProjectList } from '../core/contracts.ts';
import { findingsToShow, Machine } from './machine.tsx';
import { Command, Icon, type IconName } from './parts.tsx';
import { colorsOf, nameOf, Projects } from './projects.tsx';
import { enter, useAsked } from './service.ts';
import { WORDS, type Language } from './words.ts';

const PROJECTS_EVERY_MS = 5_000;
const MACHINE_EVERY_MS = 60_000;
// This one starts the agents' programs to ask them who is logged in.
const DOCTOR_EVERY_MS = 10 * 60_000;

function useKept<T extends string>(name: string, first: T): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => (localStorage.getItem(name) as T | null) ?? first);
  return [
    value,
    (next) => {
      localStorage.setItem(name, next);
      setValue(next);
    },
  ];
}

// The address, changed without loading the page again.
function useAddress(): [string, (event: MouseEvent<HTMLAnchorElement>) => void] {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const moved = (): void => setPath(location.pathname);
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, []);
  const go = (event: MouseEvent<HTMLAnchorElement>): void => {
    // A click that opens another tab is the browser's.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
    event.preventDefault();
    history.pushState(null, '', event.currentTarget.href);
    setPath(location.pathname);
  };
  return [path, go];
}

const Logo = (): ReactNode => (
  <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
    <rect width="28" height="28" rx="8" fill="var(--ink)" />
    <path d="m7.500 9 6 11 5-9.500" fill="none" stroke="var(--panel)" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="20.500" cy="7.500" r="2.4" fill="#ff6a1f" />
  </svg>
);

function App({ letIn }: { letIn: boolean }): ReactNode {
  const [language, setLanguage] = useKept<Language>('vigivela-language', navigator.language.startsWith('zh') ? 'zh' : 'en');
  const [look, setLook] = useKept<'light' | 'dark'>('vigivela-look', 'light');
  const [narrow, setNarrow] = useState(false);
  const [drawn, setDrawn] = useState(false);
  const [path, go] = useAddress();
  const words = WORDS[language];
  const onMachine = path === '/machine';

  const projects = useAsked<ProjectList>('projects.list', {}, PROJECTS_EVERY_MS);
  const machine = useAsked<MachineSettingsView>('machine.show', {}, MACHINE_EVERY_MS);
  const doctor = useAsked<DoctorView>('doctor.show', { cwd: '/' }, onMachine ? MACHINE_EVERY_MS : DOCTOR_EVERY_MS);

  const list = projects.data?.projects ?? [];
  const colors = colorsOf(list);
  const waiting = list.reduce((sum, p) => sum + p.orders.waiting, 0);
  const problems = findingsToShow(doctor.data).filter((f) => f.level === 'problem').length;
  const lost = projects.trouble === 'lost';
  const name = onMachine ? words.machine : words.allProjects;

  useEffect(() => {
    document.documentElement.lang = language === 'zh' ? 'zh-Hant-TW' : 'en';
    document.documentElement.classList.toggle('dark', look === 'dark');
    document.title = `${waiting > 0 ? `(${waiting}) ` : ''}${name} · Vigivela`;
  }, [language, look, waiting, name]);

  if (projects.trouble === 'out') {
    return (
      <main className="locked">
        <Logo />
        <h1>{words.locked}</h1>
        {!letIn && <p>{words.used}</p>}
        <p>{words.lockedHow}</p>
        <Command text="vigivela dashboard" words={words} />
        <button type="button" className="quiet" onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}>{words.language}</button>
      </main>
    );
  }

  const link = (href: string, icon: IconName, text: string, count = 0): ReactNode => (
    <a
      href={href}
      className={`nav ${path === href ? 'on' : ''}`}
      aria-current={path === href ? 'page' : undefined}
      title={narrow ? text : undefined}
      onClick={(event) => {
        go(event);
        setDrawn(false);
      }}
    >
      <Icon name={icon} />
      <span>{text}</span>
      {count > 0 && <em className="count">{count}</em>}
    </a>
  );

  return (
    <div className={`frame ${narrow ? 'narrow' : ''} ${drawn ? 'drawn' : ''}`}>
      <aside aria-label={words.menu}>
        <div className="logo">
          <a href="/" aria-label={`Vigivela, ${words.allProjects}`} onClick={go}><Logo /><b>Vigivela</b></a>
          <button type="button" className="square" aria-label={drawn ? words.closeMenu : narrow ? words.widen : words.narrow} onClick={() => (drawn ? setDrawn(false) : setNarrow(!narrow))}><Icon name="side" /></button>
        </div>
        <nav>
          {link('/', 'grid', words.allProjects, waiting)}
          {list.length > 0 && <p>{words.projects}</p>}
          <ul className="tree">
            {list.map((p) => (
              <li key={p.projectId} title={p.root}>
                <i style={{ background: colors.get(p.projectId) }} />
                <span>{nameOf(p)}</span>
                {p.orders.waiting > 0 && <em className="count">{p.orders.waiting}</em>}
              </li>
            ))}
          </ul>
        </nav>
        <div className="low">
          <button type="button" className="nav" onClick={() => setLanguage(language === 'zh' ? 'en' : 'zh')}><Icon name="words" /><span>{words.language}</span></button>
          <button type="button" role="switch" aria-checked={look === 'dark'} aria-label={words.dark} className="nav" onClick={() => setLook(look === 'dark' ? 'light' : 'dark')}><Icon name="moon" /><span>{words.dark}</span><i className={`switch ${look === 'dark' ? 'on' : ''}`} /></button>
          <a href="/machine" className={`service ${lost ? 'lost' : problems > 0 ? 'bad' : ''} ${onMachine ? 'on' : ''}`} aria-current={onMachine ? 'page' : undefined} onClick={(event) => { go(event); setDrawn(false); }}>
            <i />
            <span>{words.machine}<small>{lost ? words.lost : problems > 0 ? words.toFix(problems) : words.running}</small></span>
          </a>
        </div>
      </aside>
      <button type="button" className="shade" aria-label={words.closeMenu} onClick={() => setDrawn(false)} />
      <div className="main">
        <header className="head">
          <button type="button" className="square burger" aria-label={words.openMenu} onClick={() => { setNarrow(false); setDrawn(true); }}><Icon name="side" /></button>
          <b className="here">{name}</b>
          <Sync trouble={projects.trouble} read={projects.data !== null} words={words} />
        </header>
        <main className="body">
          {lost && <section className="notice"><Icon name="alert" /><div><p>{words.lostHow}</p><Command text="vigivela dashboard" words={words} /></div></section>}
          {onMachine ? <Machine doctor={doctor} machine={machine} words={words} language={language} /> : <Projects list={projects.data} machine={machine.data} words={words} language={language} />}
        </main>
      </div>
    </div>
  );
}

function Sync({ trouble, read, words }: { trouble: 'out' | 'lost' | { said: string } | null; read: boolean; words: (typeof WORDS)[Language] }): ReactNode {
  if (trouble === null) return <span className="sync">{read ? <><Icon name="ok" size={14} />{words.synced}</> : words.loading}</span>;
  return <span className="sync bad"><Icon name="alert" size={15} />{typeof trouble === 'object' ? trouble.said : words.lost}</span>;
}

// A new ticket pasted into a tab that is open already changes nothing but the end of its address, which loads nothing.
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#ticket=')) location.reload();
});

void enter()
  .catch(() => false)
  .then((letIn) => createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><App letIn={letIn} /></StrictMode>));
