// What to do next about an order that waits for its owner: the head of the panel at the side of its page. The step as a
// sentence on orange, why, what has to be known to decide, and the control that does it.
import { useId, useState, type ReactNode } from 'react';
import type { Brief, LargeWork, WorkOrder } from '../../core/contracts.ts';
import type { OrderPage } from '../../core/page-views.ts';
import { kindWords, largeWords } from '../../core/words.ts';
import { Link, orderAddress } from '../address.tsx';
import { Lasting } from '../order/bits.tsx';
import { Command, Icon, placeOf, Spin } from '../parts.tsx';
import { act, Lost, Refused, useStanding } from '../service.ts';
import type { Language, Words } from '../words.ts';
import { WAITING_WORDS } from '../words/waiting.ts';
import { toldOf } from './causes.ts';
import { changesOf } from './changes.ts';
import { Chooser } from './chooser.tsx';
import { CHOOSES } from './choosing.ts';
import { answerOf, didIt, movesOf, shownIn, type Answer, type Move } from './moves.ts';

interface Said {
  page: OrderPage;
  words: Words;
  language: Language;
}

// Another state is another question: what was typed for the former one is not sent for this one. That a decision came too
// late is still said then.
export function NextStep(said: Said): ReactNode {
  const now = `${said.page.status.stateVersion} ${said.page.row.cause}`;
  const [late, setLate] = useState<string | null>(null);
  return <Step key={now} {...said} late={late !== null && late !== now} onLate={() => setLate(now)} />;
}

// Beyond this a question is no headline: it stands below, on white.
const SHORT = 170;

function Step({ page, words, language, late, onLate }: Said & { late: boolean; onLate: () => void }): ReactNode {
  const own = WAITING_WORDS[language];
  const { row, status } = page;
  const mayAct = useStanding()?.mayAct !== false;
  const told = toldOf(row.cause, row.but);
  const question = row.asks === null ? null : shownIn(row.asks.text, row.asks.textIn, language);
  const answer = answerOf(page, language);
  const moves = movesOf(page);
  const short = question !== null && question.shown.length <= SHORT;
  return (
    <section className="next-step" aria-label={own.label}>
      <header>
        <small><Waited from={row.since} language={language} /></small>
        <h2>{own.next(told?.next[language] ?? own.unknown)}</h2>
        <p>{short ? question.shown : (told?.why[language] ?? status.waiting?.detail ?? status.nextAction.description)}</p>
      </header>
      {late && <p className="refused" role="alert"><Icon name="alert" size={16} />{own.moved}</p>}
      {question !== null && !short && <p className="asked">{question.shown}</p>}
      <Known page={page} words={words} language={language} />
      {!mayAct ? <InTerminal choose={row.cause !== null && CHOOSES.has(row.cause)} moves={[...(answer ? [answer.move] : []), ...moves]} words={words} language={language} /> : (
        <>
          {row.cause !== null && CHOOSES.has(row.cause) && <Chooser page={page} words={words} language={language} />}
          <Decide answer={answer} moves={moves} onLate={onLate} language={language} />
        </>
      )}
      {question?.original != null && <details><summary>{own.original}</summary><p lang="en">{question.original}</p></details>}
      <details>
        <summary>{own.service}</summary>
        {status.waiting && <p lang="en">{status.waiting.detail}</p>}
        <p lang="en">{status.nextAction.description}</p>
      </details>
    </section>
  );
}

// The sentence holds a time that goes on, so it is made around it.
function Waited({ from, language }: { from: string; language: Language }): ReactNode {
  const [before, after] = WAITING_WORDS[language].stopped('\0').split('\0');
  return <>{before}<Lasting from={from} language={language} />{after}</>;
}

// The ways on of an order that goes on by itself, for an owner who would not wait: out of the way until asked for.
export function StepIn({ page, words, language }: Said): ReactNode {
  const mayAct = useStanding()?.mayAct !== false;
  const moves = movesOf(page);
  if (moves.length === 0) return null;
  return (
    <details className="step-in">
      <summary>{WAITING_WORDS[language].otherwise}</summary>
      {mayAct ? <Decide key={page.status.stateVersion} answer={null} moves={moves} onLate={() => {}} language={language} /> : <InTerminal choose={false} moves={moves} words={words} language={language} />}
    </details>
  );
}

function InTerminal({ choose, moves, words, language }: { choose: boolean; moves: readonly Move[]; words: Words; language: Language }): ReactNode {
  return (
    <div className="in-terminal">
      <p>{WAITING_WORDS[language].onlyReads}</p>
      {choose && <div><b>{WAITING_WORDS[language].chooseThere}</b><Command text="vigivela config" words={words} /></div>}
      {moves.map((move) => <div key={move.command}><b>{move.label[language]}</b><Command text={move.command} words={words} /></div>)}
    </div>
  );
}

// The buttons, and what is written with one: an answer has its form open, a reason asks for it once its button is pressed.
function Decide({ answer, moves, onLate, language }: { answer: Answer | null; moves: readonly Move[]; onLate: () => void; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const [chosen, setChosen] = useState<Move | null>(null);
  const [state, setState] = useState<{ is: 'open' | 'sending' } | { is: 'sent'; note: string | null; over: boolean } | { is: 'refused'; said: string; own: boolean }>({ is: 'open' });
  const send = async (move: Move, text: string | null): Promise<void> => {
    setState({ is: 'sending' });
    try {
      const done = await act<{ note?: string; sent?: boolean; joins?: true }>(move.method, { ...move.params, ...(text === null ? {} : { text }) });
      if (!didIt(move.method, done)) return setState({ is: 'refused', said: own.notSent, own: true });
      setState({ is: 'sent', note: done.note ?? null, over: move.method === 'order.fail' || move.method === 'order.cancel' || move.method === 'order.take' });
    } catch (error) {
      if (error instanceof Refused && error.code === 'stale_state') {
        onLate();
        setState({ is: 'refused', said: own.moved, own: true });
      } else if (error instanceof Lost) setState({ is: 'refused', said: own.lost, own: true });
      else setState({ is: 'refused', said: (error as Error).message, own: false });
    }
  };
  if (state.is === 'sent') {
    return <div className="step-sent" role="status"><Icon name="ok" size={20} /><div><b>{own.sent}</b>{state.note !== null && <p lang="en">{state.note}</p>}</div></div>;
  }
  const busy = state.is === 'sending';
  const button = (move: Move): ReactNode => (
    <button key={move.command} type="button" className={`act act-${move.weight}`} disabled={busy} onClick={() => (move.says === null ? void send(move, null) : setChosen(move))}>
      {busy && chosen === null && move.weight === 'main' ? <><Spin />{own.sending}</> : move.label[language]}
    </button>
  );
  const loud = moves.filter((move) => move.weight !== 'quiet');
  const quiet = moves.filter((move) => move.weight === 'quiet');
  const goesOn = answer !== null || loud.some((move) => move.weight === 'main' && !['order.take', 'order.fail', 'order.push'].includes(move.method));
  return (
    <div className="decide">
      {state.is === 'refused' && <p className="refused" role="alert" lang={state.own ? undefined : 'en'}><Icon name="alert" size={16} />{state.said}</p>}
      {chosen !== null ? <Reason move={chosen} busy={busy} onBack={() => setChosen(null)} onSend={(text) => void send(chosen, text)} language={language} /> : (
        <>
          {answer !== null && <AnswerForm answer={answer} busy={busy} onSend={(text) => void send(answer.move, text)} language={language} />}
          {loud.length > 0 && <div className="acts">{loud.map(button)}</div>}
          {goesOn && <p className="then"><Icon name="arrow" size={15} />{own.goesOn}</p>}
          {quiet.length > 0 && <div className="acts low">{quiet.map(button)}</div>}
        </>
      )}
    </div>
  );
}

function AnswerForm({ answer, busy, onSend, language }: { answer: Answer; busy: boolean; onSend: (text: string) => void; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const id = useId();
  const [picked, setPicked] = useState<string | null>(null);
  const [text, setText] = useState('');
  const words = text.trim() === '' ? picked : text.trim();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (words !== null && !busy) onSend(words);
      }}
    >
      {answer.choices.length > 0 && (
        <fieldset disabled={busy}>
          <legend className="sr">{own.answers}</legend>
          {answer.choices.map((c) => (
            <label key={c.answer} className={picked === c.answer ? 'on' : ''}>
              <input type="radio" name={id} checked={picked === c.answer} onChange={() => { setPicked(c.answer); setText(''); }} />
              <span>{c.shown}</span>
              {c.recommended && <em>{own.proposed}</em>}
            </label>
          ))}
        </fieldset>
      )}
      <label className="own" htmlFor={`${id}t`}>{answer.choices.length > 0 ? own.own : own.ownOnly}</label>
      <textarea id={`${id}t`} rows={answer.choices.length > 0 ? 2 : 4} value={text} disabled={busy} onChange={(event) => { setText(event.target.value); setPicked(null); }} />
      <button type="submit" className="act act-main" disabled={busy || words === null}>{busy ? <><Spin />{own.sending}</> : answer.move.label[language]}</button>
    </form>
  );
}

function Reason({ move, busy, onBack, onSend, language }: { move: Move; busy: boolean; onBack: () => void; onSend: (text: string) => void; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const id = useId();
  const [text, setText] = useState('');
  const closes = move.weight === 'quiet' || move.method === 'order.fail';
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim() !== '' && !busy) onSend(text.trim());
      }}
    >
      <b>{move.label[language]}</b>
      <label className="own" htmlFor={id}>{closes ? own.why : own.reason}</label>
      <textarea id={id} rows={3} autoFocus value={text} disabled={busy} onChange={(event) => setText(event.target.value)} />
      <div className="acts">
        <button type="submit" className={`act act-${closes ? 'grave' : 'main'}`} disabled={busy || text.trim() === ''}>{busy ? <><Spin />{own.sending}</> : own.send}</button>
        <button type="button" className="act act-side" disabled={busy} onClick={onBack}>{own.back}</button>
      </div>
      {closes && move.method !== 'series.cancel' && <p className="then"><Icon name="arrow" size={15} />{own.over}</p>}
    </form>
  );
}

// --- What has to be known to decide -----------------------------------------------

function Known({ page, words, language }: Said): ReactNode {
  const own = WAITING_WORDS[language];
  const { status, row, series } = page;
  const pending = status.pendingDecision;
  if (series?.stop) return <Series page={page} words={words} language={language} />;
  switch (pending?.kind) {
    case 'approve_revision':
      return status.workOrder && <Agreement order={status.workOrder} largeWork={status.largeWork} language={language} />;
    case 'approve_change': {
      const { workOrder: now, proposedWorkOrder: then } = status;
      return (
        <>
          <dl className="known"><div><dt>{own.reasonOf}</dt><dd lang="en">{pending.reason}</dd></div></dl>
          {now && then && changesOf(now, then, pending.changed).map(({ field, out, into }) => (
            <div key={field} className="change">
              <h3>{own.fields[field]}</h3>
              <ul>
                {out.map((line) => <li key={`-${line}`} className="out"><Icon name="minus" size={13} /><span className="sr">{own.gone}: </span><del lang="en">{line}</del></li>)}
                {out.length + into.length === 0 && <li>{own.inside} <code>vigivela status {status.orderId}</code></li>}
                {into.map((line) => <li key={`+${line}`} className="in"><Icon name="plus" size={13} /><span className="sr">{own.added}: </span><span lang="en">{line}</span></li>)}
              </ul>
            </div>
          ))}
        </>
      );
    }
    case 'judge_criteria':
      return (
        <>
          <div className="to-judge">
            <h3>{own.toJudge}</h3>
            <ol>
              {(status.workOrder?.criteria ?? []).filter((c) => pending.criteria.includes(c.id)).map((c) => (
                <li key={c.id}><b lang="en">{c.expected}</b>{c.check.kind === 'human' && c.check.instructions.trim() !== c.expected.trim() && <p lang="en">{c.check.instructions}</p>}</li>
              ))}
            </ol>
          </div>
          {status.place === null ? <p className="dim">{own.resultThere}</p> : <TryIt orderId={status.orderId} words={words} language={language} />}
        </>
      );
    case 'take_in':
      return <Result page={page} words={words} language={language} />;
    case 'resolve_block':
      return (
        <>
          {row.cause === 'check_changed' && <p className="asked" lang="en">{pending.reason}</p>}
          {row.cause === 'executor_login' && <div className="run"><p>{own.loginInTerminal}</p><Command text="vigivela login" words={words} /></div>}
          {pending.brief && <Tried brief={pending.brief} language={language} />}
        </>
      );
    default:
      return null;
  }
}

function Agreement({ order, largeWork, language }: { order: WorkOrder; largeWork: LargeWork | undefined; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const title = order.title === undefined ? null : shownIn(order.title, order.titleIn, language);
  return (
    <>
      <dl className="known">
        <div><dt>{own.goal}</dt><dd>{title && title.original !== null && <b>{title.shown}</b>}<span lang="en">{order.goal ?? order.title}</span></dd></div>
        {(order.doNotTouch?.length ?? 0) > 0 && <div><dt>{own.untouched}</dt><dd className="code">{order.doNotTouch?.join(', ')}</dd></div>}
        {order.workKind && <div><dt>{own.kind}</dt><dd><b>{kindWords(order.workKind, language)}</b><span>{order.workKind.reason}{largeWork && <><br />{largeWords(largeWork, language)}</>}</span></dd></div>}
        {order.budget && <div><dt>{own.attempts}</dt><dd>{order.budget.maxAttempts}</dd></div>}
      </dl>
      <details open>
        <summary>{own.criteria}: {own.points(order.criteria.length)}</summary>
        <ol className="lines">{order.criteria.map((c) => <li key={c.id} lang="en">{c.expected}</li>)}</ol>
      </details>
    </>
  );
}

const TryIt = ({ orderId, words, language }: { orderId: string; words: Words; language: Language }): ReactNode => (
  <div className="run"><p>{WAITING_WORDS[language].tryIt}</p><Command text={`vigivela open ${orderId}`} words={words} /></div>
);

function Result({ page, words, language }: Said): ReactNode {
  const own = WAITING_WORDS[language];
  const { status, row, project } = page;
  const request = status.place?.request ?? null;
  const review = row.reviewed;
  const at = placeOf(project.delivery);
  const word = own.request[at.mark === 'github' || at.mark === 'gitlab' ? at.mark : 'other'];
  const address = request?.address != null && /^https?:/.test(request.address) ? request.address : null;
  return (
    <>
      {address !== null && (row.cause === 'request_open' || row.cause === 'request_to_open' || row.cause === 'request_clash') && (
        <a className="act act-main" href={address} target="_blank" rel="noopener noreferrer">
          {row.cause === 'request_to_open' ? own.makeRequest(at.name, word) : own.openRequest(at.name, word)}<Icon name="open" size={16} /><span className="sr">{own.newTab}</span>
        </a>
      )}
      {review !== null && <dl className="known"><div><dt>{own.result}</dt><dd>{own.reviewed(review.passed, review.total)}</dd></div></dl>}
      {row.cause === 'request_clash' && request && <><div className="to-judge"><h3>{own.clash}</h3><ul>{request.clash.map((file) => <li key={file} className="code">{file}</li>)}</ul></div><p className="dim">{own.clashHow}</p></>}
      {request?.problem && <p className="problem-said" lang="en">{request.problem.detail}</p>}
      {row.but === 'token' ? <div className="run"><p>{own.tokenHow}</p><Command text="vigivela config delivery --credential <store>:<name>" words={words} /></div> : row.cause === 'push_needs_login' ? <div className="run"><p>{own.sendInTerminal}</p><Command text={`vigivela push ${status.orderId}`} words={words} /></div> : <TryIt orderId={status.orderId} words={words} language={language} />}
    </>
  );
}

function Tried({ brief, language }: { brief: Brief; language: Language }): ReactNode {
  return (
    <>
      <p className="problem-said" lang="en">{brief.summary}</p>
      {brief.tried.length > 0 && <details><summary>{WAITING_WORDS[language].tried}</summary><ul className="lines">{brief.tried.map((step, i) => <li key={i} lang="en">{step.what}</li>)}</ul></details>}
    </>
  );
}

function Series({ page, words, language }: Said): ReactNode {
  const own = WAITING_WORDS[language];
  const { series, status } = page;
  if (!series) return null;
  return (
    <>
      <div className="series-now">
        <h3>{own.series}: <span lang="en">{series.title}</span></h3>
        <ol>
          {series.orders.map((o) => (
            <li key={o.orderId} className={o.orderId === series.stop?.orderId ? 'at-it' : ''}>
              <Link to={orderAddress(status.projectId, o.orderId)}>{shownIn(o.called, o.calledIn, language).shown}</Link>
              <small className={o.done ? 'succeeded' : o.stands}>{own.stands[o.done ? 'succeeded' : o.stands]}</small>
            </li>
          ))}
        </ol>
      </div>
      {series.stop?.why === 'look' && <TryIt orderId={series.stop.orderId} words={words} language={language} />}
      <p className="dim">{own.addHow}</p>
    </>
  );
}
