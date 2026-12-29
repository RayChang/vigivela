// The page of one order: its six stages on a canvas, and the records of one of them beside it.
import { useEffect, type ReactNode } from 'react';
import type { OrderPage } from '../../core/page-views.ts';
import { useAsked } from '../service.ts';
import type { Language, Words } from '../words.ts';

// Its request may be merged at the remote, which the service looks at when it is asked for the order.
const EVERY_MS = 20_000;

export function Order({ projectId, orderId, onCalled, words }: { projectId: string; orderId: string; onCalled: (is: { orderId: string; called: string }) => void; words: Words; language: Language }): ReactNode {
  const page = useAsked<OrderPage>('order.page', { projectId, orderId }, EVERY_MS);
  const called = page.data?.row.called;
  useEffect(() => {
    if (called !== undefined) onCalled({ orderId, called });
  }, [orderId, called, onCalled]);
  if (page.data === null) return <p className="reading">{typeof page.trouble === 'object' && page.trouble !== null ? page.trouble.said : words.loading}</p>;
  return <pre>{JSON.stringify(page.data.stages, null, 1)}</pre>;
}
