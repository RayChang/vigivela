// The colour a project is known by, on its card and beside its name.
import type { ProjectSummary } from '../core/contracts.ts';

// None is orange, which says "you" everywhere on the page.
const COLORS = ['#6a4df4', '#0b8aa3', '#a8741a', '#c03a86', '#3d7a2e', '#4a63c9', '#7a5a45', '#5c6b80'];

// Out of its own ID, so that it stays when another project is removed. Of two that would have the same one, the later takes
// the next that is free: IDs sort by the time of registration, so a new project never changes the colour of an older one.
export function colorsOf(list: readonly Pick<ProjectSummary, 'projectId'>[]): Map<string, string> {
  const colors = new Map<string, string>();
  const taken = new Set<number>();
  for (const id of list.map((p) => p.projectId).sort()) {
    if (taken.size === COLORS.length) taken.clear();
    let at = [...id].reduce((n, letter) => (n * 31 + letter.charCodeAt(0)) % 9973, 0) % COLORS.length;
    while (taken.has(at)) at = (at + 1) % COLORS.length;
    taken.add(at);
    colors.set(id, COLORS[at] as string);
  }
  return colors;
}
