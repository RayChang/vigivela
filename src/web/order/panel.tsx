// The panel at the side: what to do, or that there is nothing to do, and then the records of one stage.
import type { ReactNode, Ref } from 'react';
import type { OrderPage, Stage } from '../../core/page-views.ts';
import { Link, orderAddress } from '../address.tsx';
import { AGENTS, Icon, Spin } from '../parts.tsx';
import type { Language, Words } from '../words.ts';
import { ORDER_WORDS, kindSaid } from '../words/order.ts';
import { clock, STAGE_NAMES, waitsFor } from '../words/standing.ts';
import { shownIn } from '../waiting/moves.ts';
import { NextStep, StepIn } from '../waiting/next-step.tsx';
import { Lasting } from './bits.tsx';
import { stateSaid } from './canvas.tsx';
import { atStage } from './canvas-map.ts';

interface Said {
  page: OrderPage;
  words: Words;
  language: Language;
}

export function Panel({ page, words, language, picked, records }: Said & { picked: Stage; records: Ref<HTMLElement> }): ReactNode {
  return (
    <aside className="order-side" aria-label={ORDER_WORDS[language].nextPanel}>
      {page.row.stands === 'waiting' ? <NextStep page={page} words={words} language={language} /> : <Calm page={page} words={words} language={language} />}
      <StageRecords key={picked} stage={picked} page={page} words={words} language={language} records={records} />
    </aside>
  );
}

function Calm({ page, words, language }: Said): ReactNode {
  const own = ORDER_WORDS[language];
  const { row, status } = page;
  if (row.stands !== 'working') {
    const last = page.moments.at(-1);
    const why = page.report?.reason ?? last?.reason ?? null;
    return (
      <div className={`calm ${row.stands}`}>
        <Icon name={row.stands === 'succeeded' ? 'ok' : row.stands === 'failed' ? 'x' : 'minus'} />
        <div>
          <b>{words.stands[row.stands]}</b>
          {last && <p>{kindSaid(own, last.kind, last.reason)}</p>}
          {why && <p className="own-words" lang="en">{why}</p>}
        </div>
      </div>
    );
  }
  const call = page.calls.findLast((c) => c.endedAt === null);
  const waits = page.workingSince === null ? waitsFor(row.cause, language) : null;
  return (
    <>
      <div className="calm">
        {page.workingSince === null ? <Icon name="clock" /> : <Spin size={18} />}
        <div>
          <b>{own.nothing}</b>
          {page.workingSince !== null ? (
            <p><AtWork who={call ? (AGENTS[call.executor] ?? call.executor) : own.service} from={page.workingSince} language={language} /></p>
          ) : (
            <p>{waits === null ? own.queued : own.waitsFor(waits)}</p>
          )}
          {row.goesOnAt !== null && <p>{own.goesOn(clock(row.goesOnAt, language))}</p>}
          {page.workingSince === null && row.after.length > 0 && (
            <p>
              {own.after}
              {row.after.filter((o) => !o.done).map((o) => <Link key={o.orderId} to={orderAddress(status.projectId, o.orderId)} className="before">{shownIn(o.called, o.calledIn, language).shown}</Link>)}
            </p>
          )}
        </div>
      </div>
      <StepIn page={page} words={words} language={language} />
    </>
  );
}

// The sentence holds a time that goes on, so it is made around it.
function AtWork({ who, from, language }: { who: string; from: string; language: Language }): ReactNode {
  const [before, after] = ORDER_WORDS[language].atWork(who, '\0').split('\0');
  return <>{before}<Lasting from={from} language={language} />{after}</>;
}

function StageRecords({ stage: name, page, words, language, records }: Said & { stage: Stage; records: Ref<HTMLElement> }): ReactNode {
  const own = ORDER_WORDS[language];
  const stage = page.stages.find((s) => s.stage === name);
  if (!stage) return null;
  const { place } = page.status;
  const here = atStage(page.stages) === name;
  const running = here && stage.state === 'working' ? page.workingSince : null;
  const calls = page.calls.filter((c) => c.stage === name);
  const moments = page.moments.map((m, i) => ({ ...m, i })).filter((m) => m.stage === name).reverse();
  const checks = name === 'work' && here && page.row.stands !== 'succeeded' ? page.workerChecks : [];
  const address = place?.request?.address;
  // An order not begun has its first stage, and nothing was done in it yet.
  const ran = stage.times > 1 || (stage.times > 0 && (moments.length > 0 || stage.workedMs > 0)) ? stage.times : 0;
  return (
    <section className="stage-records" ref={records}>
      <header>
        <small>{stateSaid(stage, { page, words, language })}</small>
        <h2>{STAGE_NAMES[name][language]}</h2>
        <p>{own.purpose[name]}</p>
      </header>
      {checks.length > 0 && (
        <>
          <h3>{own.workerChecks}</h3>
          <ul className="rows">
            {checks.map((check) => (
              <li key={`${check.name} ${check.startedAt}`} className={check.ok === null ? '' : check.ok ? 'good' : 'wrong'}>
                {check.ok !== null ? <Icon name={check.ok ? 'ok' : 'x'} size={14} /> : check.endedAt === null && running !== null ? <Spin size={14} /> : <Icon name="minus" size={14} />}
                <span>{check.name}</span>
                <small>{check.ok !== null ? own.results[check.ok ? 'pass' : 'fail'] : check.endedAt === null && running !== null ? own.running : own.noResult}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      {(stage.workedMs > 999 || running !== null || ran > 0) && (
        <dl className="stage-facts">
          {(stage.workedMs > 999 || running !== null) && <div><dt>{own.time}</dt><dd><Lasting ms={stage.workedMs} from={running} language={language} /></dd></div>}
          {ran > 0 && <div><dt>{own.ran}</dt><dd>{ran}</dd></div>}
        </dl>
      )}
      {(name === 'delivery' || name === 'merge') && place && stage.state !== 'skipped' && (
        <>
          <dl className="stage-facts">
            <div><dt>{own.branch}</dt><dd className="code">{place.branch}</dd></div>
            <div><dt>{own.mainLine}</dt><dd className="code">{place.mainLine}</dd></div>
          </dl>
          {address && /^https?:/.test(address) && (
            <a className="to-request" href={address} target="_blank" rel="noopener noreferrer">
              <Icon name="open" size={15} />{own.openRequest}<span className="sr">{own.newTab}</span>
            </a>
          )}
        </>
      )}
      {calls.length > 0 && (
        <>
          <h3>{own.calls}</h3>
          <ul className="rows">
            {calls.map((call) => (
              <li key={`${call.role} ${call.number} ${call.startedAt}`}>
                <span>
                  {AGENTS[call.executor] ?? call.executor} · {own.roles[call.role]}
                  <small>{call.model ?? own.noModel}</small>
                </span>
                <small>{call.endedAt === null ? own.underWay : <Lasting ms={Date.parse(call.endedAt) - Date.parse(call.startedAt)} from={null} language={language} />}</small>
              </li>
            ))}
          </ul>
        </>
      )}
      <h3>{own.happened}</h3>
      {moments.length === 0 ? <p className="dim">{own.nothingYet}</p> : (
        <ul className="rows">
          {moments.map((m) => (
            <li key={m.i}>
              <small>{clock(m.at, language)}</small>
              <span>{kindSaid(own, m.kind, m.reason)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
