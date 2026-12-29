// Adding a project: a folder is chosen, and the rest fills in with what `init` proposes.
import type { ReactNode } from 'react';
import type { ProjectOverview } from '../../core/page-views.ts';
import type { Language, Words } from '../words.ts';

export function Adding({ words }: { projects: ProjectOverview[]; words: Words; language: Language }): ReactNode {
  return <h1>{words.add}</h1>;
}
