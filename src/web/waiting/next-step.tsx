// What to do next about an order that waits for its owner: the head of the panel at the side of its page.
import type { ReactNode } from 'react';
import type { OrderPage } from '../../core/page-views.ts';
import type { Language, Words } from '../words.ts';

export function NextStep({ page }: { page: OrderPage; words: Words; language: Language }): ReactNode {
  return <section className="next-step"><p>{page.status.nextAction.description}</p></section>;
}
