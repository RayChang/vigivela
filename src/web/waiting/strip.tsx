// The orange strip above a list: the order that waits longest, what to do about it, and one button that leads there.
import type { ReactNode } from 'react';
import { Link, orderAddress } from '../address.tsx';
import { Lasting } from '../order/bits.tsx';
import { Icon } from '../parts.tsx';
import type { Language } from '../words.ts';
import { WAITING_WORDS } from '../words/waiting.ts';
import { toldOf } from './causes.ts';
import { longestFirst, shownIn, type Waiting } from './moves.ts';

export function Strip({ all, language }: { all: readonly Waiting[]; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const [first, ...others] = longestFirst(all);
  if (!first) return null;
  const { row, project, projectId } = first;
  const told = toldOf(row.cause, row.but);
  const called = shownIn(row.called, row.calledIn, language).shown;
  const why = row.asks === null ? told?.why[language] : shownIn(row.asks.text, row.asks.textIn, language).shown;
  const [before, after] = own.waited('\0').split('\0');
  return (
    <section className="strip" aria-label={own.label}>
      <div>
        <small>{before}<Lasting from={row.since} language={language} />{after}</small>
        <h2>{own.strip(told?.next[language] ?? own.unknown)}</h2>
        <p><b>{project === null ? called : own.of(project, called)}</b> {why}</p>
        {others.length > 0 && <small className="more">{own.more(others.length)}</small>}
      </div>
      <Link to={orderAddress(projectId, row.orderId)} className="go">{own.go}<Icon name="arrow" size={17} /></Link>
    </section>
  );
}
