// The page of one project: its orders, with labels, a filter and a search.
import type { ReactNode } from 'react';
import type { ProjectPage } from '../core/page-views.ts';
import { Link, orderAddress } from './address.tsx';
import { useAsked } from './service.ts';
import type { Language, Words } from './words.ts';

const EVERY_MS = 60_000;

export function Project({ projectId, words }: { projectId: string; color: string | undefined; words: Words; language: Language }): ReactNode {
  const page = useAsked<ProjectPage>('project.page', { projectId }, EVERY_MS);
  if (page.data === null) return <p className="reading">{typeof page.trouble === 'object' && page.trouble !== null ? page.trouble.said : words.loading}</p>;
  return <ul>{page.data.orders.map((row) => <li key={row.orderId}><Link to={orderAddress(projectId, row.orderId)}>{row.called}</Link></li>)}</ul>;
}
