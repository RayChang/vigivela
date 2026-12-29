// The page of one order: its six stages on a canvas, and the records of one of them beside it.
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { OrderPage, Stage } from '../../core/page-views.ts';
import { Link, projectAddress } from '../address.tsx';
import { Badge, Stale } from '../parts.tsx';
import { useAsked } from '../service.ts';
import type { Language, Words } from '../words.ts';
import { shownIn } from '../waiting/moves.ts';
import { ORDER_WORDS } from '../words/order.ts';
import { clock, standing } from '../words/standing.ts';
import { Ago } from './bits.tsx';
import { Canvas } from './canvas.tsx';
import { atStage } from './canvas-map.ts';
import { Detail } from './detail.tsx';
import { Panel, StageRecords } from './panel.tsx';
import { Steps } from './record.tsx';

// Its request may be merged at the remote, which the service looks at when it is asked for the order.
const EVERY_MS = 20_000;

export function Order({ projectId, orderId, onCalled, words, language }: { projectId: string; orderId: string; onCalled: (is: { orderId: string; called: string }) => void; words: Words; language: Language }): ReactNode {
  const page = useAsked<OrderPage>('order.page', { projectId, orderId }, EVERY_MS);
  const called = page.data ? shownIn(page.data.row.called, page.data.row.calledIn, language).shown : undefined;
  useEffect(() => {
    if (called !== undefined) onCalled({ orderId, called });
  }, [orderId, called, onCalled]);
  const said = typeof page.trouble === 'object' ? page.trouble : null;
  if (page.data === null || said?.gone) {
    if (said === null) return <p className="reading">{words.loading}</p>;
    return (
      <section className="empty">
        <h1>{said.gone ? words.notThere : words.notRead}</h1>
        <p lang="en">{said.said}</p>
        <Link to={projectAddress(projectId)} className="to-project">{ORDER_WORDS[language].toProject}</Link>
      </section>
    );
  }
  return <>{said && <Stale said={said.said} words={words} />}<Shown page={page.data} words={words} language={language} /></>;
}

// As in order.css: from here on there is one column, and the records come after the picture for the keyboard too.
const ONE_COLUMN = matchMedia('(max-width:1100px)');
const onWidth = (tell: () => void): (() => void) => {
  ONE_COLUMN.addEventListener('change', tell);
  return () => ONE_COLUMN.removeEventListener('change', tell);
};

function Shown({ page, words, language }: { page: OrderPage; words: Words; language: Language }): ReactNode {
  const own = ORDER_WORDS[language];
  const { row } = page;
  // Null follows the order as it goes on.
  const [picked, setPicked] = useState<Stage | null>(null);
  const shown = picked ?? atStage(page.stages);
  const records = useRef<HTMLElement>(null);
  const oneColumn = useSyncExternalStore(onWidth, () => ONE_COLUMN.matches);
  const recorded = <StageRecords key={shown} stage={shown} page={page} words={words} language={language} records={records} />;
  const why = standing(row, language);
  const { shown: title, original } = shownIn(row.called, row.calledIn, language);
  const pick = (stage: Stage): void => {
    setPicked(stage);
    requestAnimationFrame(() => records.current?.scrollIntoView({ block: 'nearest' }));
  };
  return (
    <div className="order">
      <header className="order-head">
        <h1>{title}</h1>
        {original !== null && <details className="original"><summary>{own.originalTitle}</summary><p>{original}</p></details>}
        <p>
          <Badge stands={row.stands} words={words} />
          {why !== null && <span className="why">{why}</span>}
          <span className="dim">{own.placed(clock(row.createdAt, language), '\0').split('\0')[0]}<Ago at={row.createdAt} language={language} /></span>
        </p>
      </header>
      <Panel page={page} words={words} language={language}>{!oneColumn && recorded}</Panel>
      <div className="order-main">
        <Canvas page={page} words={words} language={language} picked={shown} onPick={pick} />
        {oneColumn && recorded}
        <div className="order-below">
          <Steps page={page} language={language} />
          <Detail page={page} language={language} />
        </div>
      </div>
    </div>
  );
}
