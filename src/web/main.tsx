// The page the service serves on this machine: a side bar, a head, and one page at a time by its address.
import { Component, StrictMode, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { DoctorView, MachineSettingsView } from '../core/contracts.ts';
import type { ProjectsPage } from '../core/page-views.ts';
import { Adding } from './adding/adding.tsx';
import { AddressOfPage, Link, placeAt, projectAddress, usePath } from './address.tsx';
import { findingsToShow, Machine } from './machine.tsx';
import { Order } from './order/order.tsx';
import { Command, Icon, type IconName } from './parts.tsx';
import { Project } from './project.tsx';
import { Settings } from './settings/settings.tsx';
import { nameOf, Projects } from './projects.tsx';
import { colorsOf } from './colors.ts';
import { act, enter, useAsked, useStanding } from './service.ts';
import { TAGS, WORDS, type Language, type Words } from './words.ts';

// What the service keeps is read anew as it changes; this often for a folder that is gone.
const PROJECTS_EVERY_MS = 60_000;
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

// A fault in one page leaves the frame, and the way to another page, standing.
class Held extends Component<{ words: Words; children: ReactNode }, { broke: boolean }> {
  override state = { broke: false };
  static getDerivedStateFromError(): { broke: boolean } {
    return { broke: true };
  }
  override render(): ReactNode {
    const { words, children } = this.props;
    if (!this.state.broke) return children;
    return <section className="empty" role="alert"><span className="sign"><Icon name="alert" size={26} /></span><h1>{words.broke}</h1><p>{words.brokeHow}</p><Command text="vigivela status" words={words} /></section>;
  }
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
  const path = usePath();
  const place = placeAt(path);
  const words = WORDS[language];
  const onMachine = place.page === 'machine';
  const standing = useStanding();
  // The switch tells the agents too. A third language that the owner set by the command stays.
  const turn = (): void => {
    const next = language === 'zh' ? 'en' : 'zh';
    setLanguage(next);
    if (standing?.mayAct && (standing.language === null || Object.values(TAGS).includes(standing.language))) void act('machine.change', { language: TAGS[next] }).catch(() => {});
  };

  const projects = useAsked<ProjectsPage>('projects.page', {}, PROJECTS_EVERY_MS);
  const machine = useAsked<MachineSettingsView>('machine.show', {}, MACHINE_EVERY_MS);
  const doctor = useAsked<DoctorView>('doctor.show', { cwd: '/' }, onMachine ? MACHINE_EVERY_MS : DOCTOR_EVERY_MS, false);

  const list = projects.data?.projects ?? [];
  const colors = colorsOf(list);
  const waiting = list.reduce((sum, p) => sum + p.orders.waiting, 0);
  const problems = findingsToShow(doctor.data).filter((f) => f.level === 'problem').length;
  const lost = projects.trouble === 'lost';
  const projectId = 'projectId' in place ? place.projectId : null;
  const project = list.find((p) => p.projectId === projectId);
  // The order's own page says what it is called.
  const [called, setCalled] = useState<{ orderId: string; called: string } | null>(null);
  const order = place.page === 'order' ? (called?.orderId === place.orderId ? called.called : words.order) : null;
  const name = onMachine ? words.machine : place.page === 'add' ? words.add : projectId === null ? words.allProjects : (order ?? (place.page === 'settings' ? words.settings : project ? nameOf(project) : words.project));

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

  const shut = (): void => setDrawn(false);
  const link = (to: string, icon: IconName, text: string, count = 0): ReactNode => (
    <Link to={to} className={`nav ${path === to ? 'on' : ''}`} current={path === to} title={narrow ? text : undefined} onGo={shut}>
      <Icon name={icon} />
      <span>{text}</span>
      {count > 0 && <em className="count">{count}</em>}
    </Link>
  );

  return (
    <div className={`frame ${narrow ? 'narrow' : ''} ${drawn ? 'drawn' : ''}`}>
      <aside aria-label={words.menu}>
        <div className="logo">
          <Link to="/" label={`Vigivela, ${words.allProjects}`} onGo={shut}><Logo /><b>Vigivela</b></Link>
          <button type="button" className="square" aria-label={drawn ? words.closeMenu : narrow ? words.widen : words.narrow} onClick={() => (drawn ? setDrawn(false) : setNarrow(!narrow))}><Icon name="side" /></button>
        </div>
        <nav>
          {link('/', 'grid', words.allProjects, waiting)}
          {list.length > 0 && <p>{words.projects}</p>}
          <ul className="tree">
            {list.map((p) => (
              <li key={p.projectId}>
                <Link to={projectAddress(p.projectId)} title={p.root} className={`nav ${projectId === p.projectId ? 'on' : ''}`} current={projectId === p.projectId} onGo={shut}>
                  <i style={{ background: colors.get(p.projectId) }} />
                  <span>{nameOf(p)}</span>
                  {p.orders.waiting > 0 && <em className="count">{p.orders.waiting}</em>}
                </Link>
              </li>
            ))}
          </ul>
          {link('/add', 'plus', words.add)}
        </nav>
        <div className="low">
          <button type="button" className="nav" onClick={turn}><Icon name="words" /><span>{words.language}</span></button>
          <button type="button" role="switch" aria-checked={look === 'dark'} aria-label={words.dark} className="nav" onClick={() => setLook(look === 'dark' ? 'light' : 'dark')}><Icon name="moon" /><span>{words.dark}</span><i className={`switch ${look === 'dark' ? 'on' : ''}`} /></button>
          <Link to="/machine" className={`service ${lost ? 'lost' : problems > 0 ? 'bad' : ''} ${onMachine ? 'on' : ''}`} current={onMachine} onGo={shut}>
            <i />
            <span>{words.machine}<small>{lost ? words.lost : problems > 0 ? words.toFix(problems) : words.running}</small></span>
          </Link>
        </div>
      </aside>
      <button type="button" className="shade" aria-label={words.closeMenu} onClick={() => setDrawn(false)} />
      <div className="main">
        <header className="head">
          <button type="button" className="square burger" aria-label={words.openMenu} onClick={() => { setNarrow(false); setDrawn(true); }}><Icon name="side" /></button>
          <nav className="where" aria-label={words.whereYouAre}>
            {projectId !== null && <><Link to="/" className="up">{words.allProjects}</Link><Icon name="next" size={14} /></>}
            {(order !== null || place.page === 'settings') && projectId !== null && <><Link to={projectAddress(projectId)} className="up">{project ? nameOf(project) : words.project}</Link><Icon name="next" size={14} /></>}
            <b className="here" aria-current="page">{name}</b>
          </nav>
          <Sync trouble={projects.trouble} read={projects.data !== null} words={words} />
        </header>
        <main className={`body on-${place.page}`}>
          {lost && <section className="notice"><Icon name="alert" /><div><p>{words.lostHow}</p><Command text="vigivela dashboard" words={words} /></div></section>}
          <Held key={path} words={words}>
            {place.page === 'add' && <Adding projects={list} words={words} language={language} />}
            {place.page === 'machine' && <Machine doctor={doctor} machine={machine} words={words} language={language} />}
            {place.page === 'projects' && <Projects list={projects.data} machine={machine.data} words={words} language={language} />}
            {place.page === 'project' && <Project key={place.projectId} projectId={place.projectId} color={colors.get(place.projectId)} words={words} language={language} />}
            {place.page === 'settings' && <Settings key={place.projectId} projectId={place.projectId} words={words} language={language} />}
            {place.page === 'order' && <Order key={place.orderId} projectId={place.projectId} orderId={place.orderId} onCalled={setCalled} words={words} language={language} />}
          </Held>
        </main>
      </div>
    </div>
  );
}

function Sync({ trouble, read, words }: { trouble: 'out' | 'lost' | { said: string; gone: boolean } | null; read: boolean; words: (typeof WORDS)[Language] }): ReactNode {
  if (trouble === null) return <span className="sync">{read ? <><Icon name="ok" size={14} />{words.synced}</> : words.loading}</span>;
  return <span className="sync bad"><Icon name="alert" size={15} />{typeof trouble === 'object' ? trouble.said : words.lost}</span>;
}

// A new ticket pasted into a tab that is open already changes nothing but the end of its address, which loads nothing.
addEventListener('hashchange', () => {
  if (location.hash.startsWith('#ticket=')) location.reload();
});

void enter()
  .catch(() => false)
  .then((letIn) => createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode><AddressOfPage><App letIn={letIn} /></AddressOfPage></StrictMode>));
