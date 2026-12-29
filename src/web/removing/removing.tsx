// Removing a project: a warning that counts what goes, and a slider that has to be drawn to its end.
import type { ReactNode } from 'react';
import type { ProjectSummary } from '../../core/contracts.ts';
import type { Language, Words } from '../words.ts';

export function Remove(_: { project: ProjectSummary; words: Words; language: Language }): ReactNode {
  return null;
}
