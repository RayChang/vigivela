// Every step on record, the newest first, with how long it was until the next one.
import type { ReactNode } from 'react';
import type { OrderPage } from '../../core/page-views.ts';
import { Icon, type IconName } from '../parts.tsx';
import type { Language } from '../words.ts';
import { ORDER_WORDS, kindSaid } from '../words/order.ts';
import { clock, durationSaid, STAGE_NAMES } from '../words/standing.ts';

const BAD = ['correction', 'executor_error', 'limit_reached', 'failed', 'change_denied', 'objections_raised', 'review_failed', 'delivery_failed', 'service_error', 'no_progress', 'rounds', 'blocked'];
const GOOD = ['accepted', 'admitted', 'approval', 'merged', 'joined', 'taken_in', 'resolved'];
const YOURS = ['question_asked', 'contract_proposed', 'judgment_requested', 'needs_decision'];
const toneOf = (kind: string): [string, IconName] | null => (BAD.includes(kind) ? ['wrong', 'x'] : GOOD.includes(kind) ? ['good', 'ok'] : YOURS.includes(kind) ? ['yours', 'hand'] : null);

export function Steps({ page, language }: { page: OrderPage; language: Language }): ReactNode {
  const own = ORDER_WORDS[language];
  const { moments } = page;
  const open = page.row.closedAt === null;
  return (
    <section className="order-panel record">
      <header><h2>{own.record}</h2><span className="dim">{own.newest}</span></header>
      <div className="record-in">
        {moments.length === 0 ? <p className="dim empty-said">{own.nothingYet}</p> : (
          <table>
            <thead><tr><th>{own.when}</th><th>{own.stage}</th><th>{own.what}</th><th>{own.took}</th></tr></thead>
            <tbody>
              {moments.map((m, i) => {
                const next = moments[i + 1];
                const tone = toneOf(m.kind);
                const said = kindSaid(own, m.kind, m.reason);
                return (
                  <tr key={i} className={next === undefined && open ? 'current' : ''}>
                    <td className="at">{clock(m.at, language)}</td>
                    <td className="of">{STAGE_NAMES[m.stage][language]}</td>
                    <td className="happened">
                      <div className="happened-in">
                      <span className={`mark-tone ${tone?.[0] ?? ''}`}>{tone ? <Icon name={tone[1]} size={11} /> : null}</span>
                      <div>
                        {said}
                        {m.reason !== null && m.reason !== '' && m.reason !== said && <details><summary>{own.said}</summary><p lang="en">{m.reason}</p></details>}
                      </div>
                      </div>
                    </td>
                    <td className="took">{next ? durationSaid(Date.parse(next.at) - Date.parse(m.at), language) : open ? own.now : ''}</td>
                  </tr>
                );
              }).reverse()}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
