// This machine: what orders need to run here, as `vigivela doctor` finds it. It only looks; a command puts things right.
import type { ReactNode } from 'react';
import type { DoctorFinding, DoctorView, MachineSettingsView } from '../core/contracts.ts';
import { AGENTS, Command, Icon, Spin, type IconName } from './parts.tsx';
import type { Asked } from './service.ts';
import { COMMANDS, FINDINGS_ZH, since, type Language, type Words } from './words.ts';

const GROUPS: { name: keyof Words['groups']; icon: IconName; checks: DoctorFinding['check'][] }[] = [
  { name: 'wall', icon: 'shield', checks: ['wall'] },
  { name: 'agents', icon: 'spark', checks: ['executor'] },
  { name: 'notice', icon: 'bell', checks: ['notice'] },
  { name: 'service', icon: 'server', checks: ['service', 'dashboard'] },
];
const SIGNS: Record<DoctorFinding['level'], IconName> = { ok: 'ok', attention: 'hand', problem: 'x' };

// Where Vigivela has no login of its own for Claude Code, that the program is not logged in says the same thing twice.
export const findingsToShow = (view: DoctorView | null): DoctorFinding[] =>
  (view?.findings ?? []).filter((f, _, all) => !(f.code === 'agent_login' && f.subject === 'claude-code' && all.some((other) => other.code === 'login_missing')));

export function Machine({ doctor, machine, words, language }: { doctor: Asked<DoctorView>; machine: Asked<MachineSettingsView>; words: Words; language: Language }): ReactNode {
  const view = doctor.data;
  const again = (): void => {
    doctor.again();
    machine.again();
  };
  return (
    <>
      <div className="sum">
        {view !== null && <h1 className={view.ready ? 'good' : 'wrong'}><Icon name={view.ready ? 'ok' : 'alert'} size={22} />{view.ready ? words.ready : words.notReady}</h1>}
        <p>{words.machineHow}</p>
        <button type="button" className="again" disabled={doctor.busy} onClick={again}>{doctor.busy ? <><Spin />{words.looking}</> : words.again}</button>
      </div>
      {typeof doctor.trouble === 'object' && doctor.trouble !== null && <section className="notice"><Icon name="alert" /><div><p lang="en">{doctor.trouble.said}</p></div></section>}
      {view === null ? doctor.trouble === null && <p className="reading">{words.looking}</p> : (
        <div className="groups">
          {GROUPS.map(({ name, icon, checks }) => (
            <section key={name} className="group">
              <header><Icon name={icon} size={17} /><h2>{words.groups[name]}</h2></header>
              <ul>
                {name === 'agents' && machine.data !== null && <Chosen machine={machine.data} words={words} language={language} />}
                {findingsToShow(view).filter((f) => checks.includes(f.check)).map((f) => <Finding key={`${f.code}${f.subject}`} finding={f} words={words} language={language} />)}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

// The AI for new projects, and whether it was ever heard to answer.
function Chosen({ machine, words, language }: { machine: MachineSettingsView; words: Words; language: Language }): ReactNode {
  const chosen = machine.defaultExecutor;
  if (chosen === null) return <li className="attention"><span className="sign"><Icon name="hand" size={14} /></span><div><p>{words.chosenNone}</p><Command text="vigivela setup" words={words} /></div></li>;
  const { tried } = chosen;
  return (
    <li className={tried === null ? 'attention' : 'ok'}>
      <span className="sign"><Icon name={tried === null ? 'hand' : 'ok'} size={14} /></span>
      <div><p>{words.chosen(AGENTS[chosen.executor] ?? chosen.executor, chosen.model)}</p><p className="dim">{tried === null ? words.untried : words.tried(since(tried.at, language))}</p></div>
    </li>
  );
}

function Finding({ finding, words, language }: { finding: DoctorFinding; words: Words; language: Language }): ReactNode {
  const { code, facts, level, summary, remedy } = finding;
  const own = language === 'zh' && code !== undefined ? FINDINGS_ZH[code]?.(facts ?? {}, (at) => since(at, language)) : undefined;
  const command = level !== 'ok' && code !== undefined ? COMMANDS[code]?.(facts ?? {}) : undefined;
  return (
    <li className={level}>
      <span className="sign"><Icon name={SIGNS[level]} size={14} /></span>
      <div>
        <p>{own ?? summary}</p>
        {command !== undefined && <Command text={command} words={words} />}
        {remedy !== null && (own === undefined ? <p className="dim">{remedy}</p> : <details><summary>{words.said}</summary><p lang="en">{summary} {remedy}</p></details>)}
      </div>
    </li>
  );
}
