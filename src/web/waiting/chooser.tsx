// Who works the orders of a project, chosen among the AIs this machine has ready: where an order waits for just that.
import { useState, type ReactNode } from 'react';
import type { ConfigView } from '../../core/contracts.ts';
import type { OrderPage } from '../../core/page-views.ts';
import { AgentMark, AGENTS, Command, Icon, Spin } from '../parts.tsx';
import { act, useAsked } from '../service.ts';
import { payerSaid, type Language, type Words } from '../words.ts';
import { WAITING_WORDS } from '../words/waiting.ts';
import { choiceSent, choicesOf, type Ready } from './choosing.ts';

const EVERY_MS = 30_000;

export function Chooser({ page, words, language }: { page: OrderPage; words: Words; language: Language }): ReactNode {
  const own = WAITING_WORDS[language];
  const { projectId } = page.status;
  const asked = useAsked<ConfigView>('config.show', { projectId }, EVERY_MS, false);
  const [state, setState] = useState<{ busy: string | null; refused: string | null }>({ busy: null, refused: null });
  if (asked.data === null) return typeof asked.trouble === 'object' && asked.trouble !== null ? <p className="refused" lang="en">{asked.trouble.said}</p> : <p className="dim">{words.looking}</p>;
  const formerly = page.status.workOrder?.authorization?.executor ?? null;
  const { ready, not, byKey } = choicesOf(asked.data, formerly);
  const was = asked.data.executor;
  const choose = async (to: Ready): Promise<void> => {
    setState({ busy: to.executor, refused: null });
    try {
      await act('config.executor', { projectId, ...choiceSent(to, was) });
      asked.again();
      setState({ busy: null, refused: null });
    } catch (error) {
      setState({ busy: null, refused: (error as Error).message });
    }
  };
  return (
    <div className="chooser">
      {state.refused !== null && <p className="refused" role="alert" lang="en"><Icon name="alert" size={16} />{state.refused}</p>}
      {ready.map((c) => (
        <button key={c.executor} type="button" className="agent" disabled={state.busy !== null} onClick={() => void choose(c)}>
          <AgentMark executor={c.executor} size={18} />
          <span><b>{own.choose(AGENTS[c.executor] ?? c.executor)}</b><small>{own.ready(payerSaid(c.billingSource, language))}{c.executor === formerly && ` · ${own.formerly}`}</small></span>
          {state.busy === c.executor && <Spin />}
        </button>
      ))}
      {ready.length > 0 && <p className="dim">{own.setting}</p>}
      {byKey && <div className="run"><p>{own.byKey}</p><Command text="vigivela config executor model-api --credential <store>:<name>" words={words} /></div>}
      {ready.length === 0 && !byKey && <div className="run"><p>{own.noAgent}</p><Command text="vigivela setup" words={words} /></div>}
      {not.length > 0 && <p className="dim">{not.map((c) => `${AGENTS[c.executor] ?? c.executor}: ${own.notReady[c.status as keyof typeof own.notReady]}`).join(' · ')}</p>}
    </div>
  );
}
