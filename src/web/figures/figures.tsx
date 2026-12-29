// What the orders of a project came to and what they used, in figures and charts.
import type { ReactNode } from 'react';
import type { ProjectOverview } from '../../core/page-views.ts';
import type { Language, Words } from '../words.ts';

// At the right of a project's wide card in the list.
export function CardFigures(_: { project: ProjectOverview; words: Words; language: Language }): ReactNode {
  return null;
}

// Above the orders on a project's page.
export function ProjectFigures(_: { projectId: string; words: Words; language: Language }): ReactNode {
  return null;
}

// The second tab of a project's page.
export function Usage(_: { projectId: string; words: Words; language: Language }): ReactNode {
  return null;
}
