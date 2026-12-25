// The form of an order, as a person fills it in: goal, context, done looks
// like, check your work, do not touch, avoid, part of, depends on. A filled form
// is sent as the request, in the owner's own words: the agent and the evaluators
// read it as it stands. The program itself reads three parts of it: the paths
// under "Do not touch", since a write there is refused, and "Part of" and
// "Depends on", which say how the order stands to others placed with it.
import { MAX_TITLE_CHARS } from './protocol.ts';
import { normalizeRelativePath } from './workspace.ts';

const HEADINGS = ['Goal', 'Context', 'Done looks like', 'Check your work', 'Do not touch', 'Avoid', 'Part of', 'Depends on'] as const;
type Heading = (typeof HEADINGS)[number];

const HINTS: Record<Heading, string> = {
  Goal: 'What is to be true when it is done, in one or two sentences. The only part that has to be filled in.',
  Context: 'Why it is wanted, and what is there already.',
  'Done looks like': 'What you will see when it is done, one line for each thing.',
  'Check your work': 'How each of these can be checked: what to open, what to do, what shows then.',
  'Do not touch': 'Files and directories that stay as they are, one path on a line, from the top of the project. A change there is refused.',
  Avoid: 'Anything else that is not wanted, in words.',
  'Part of': 'Only for one of several orders that make up a feature and go in together: the name of the feature, the same in each of them.',
  'Depends on': 'Which of these orders have to be done before this one can begin: the names of their files, one on a line. Orders that do not depend on each other are worked at the same time.',
};

export const EMPTY_FORM = `${HEADINGS.map((h) => `# ${h}\n\n<!-- ${HINTS[h]} -->\n`).join('\n')}`;

export class FormError extends Error {}

const withoutHints = (text: string): string => text.replace(/<!--[\s\S]*?-->/g, '');

// The parts under each top heading. A line that looks like a heading inside a fenced block is none.
function partsOf(text: string): { before: string; parts: { heading: string; body: string }[] } {
  const parts: { heading: string; lines: string[] }[] = [];
  const before: string[] = [];
  let fence: string | null = null;
  // Some editors begin a file with a mark of its encoding.
  for (const line of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^ {0,3}(```+|~~~+)/.exec(line)?.[1]?.slice(0, 3) ?? null;
    if (mark !== null && (fence === null || fence === mark)) fence = fence === null ? mark : null;
    const heading = fence === null ? /^# +(.+?)\s*#*$/.exec(line)?.[1] : undefined;
    if (heading !== undefined) parts.push({ heading, lines: [] });
    else (parts.at(-1)?.lines ?? before).push(line);
  }
  return { before: before.join('\n').trim(), parts: parts.map((p) => ({ heading: p.heading, body: p.lines.join('\n').trim() })) };
}

const known = (heading: string): Heading | null => HEADINGS.find((h) => h.toLowerCase() === heading.toLowerCase()) ?? null;

// What a line says without a mark of a list and quotes; empty for a mark alone.
const bare = (line: string): string => line.trim().replace(/^[-*+](?: +|$)/, '').replace(/^([`"'])(.*)\1$/, '$2').trim();

// The paths of a list, one on a line; and the lines that are none.
function pathsIn(body: string): { paths: string[]; not: string[] } {
  const paths: string[] = [];
  const not: string[] = [];
  for (const line of body.split('\n')) {
    const written = bare(line);
    if (written === '') continue;
    const path = /[*?]/.test(written) ? null : normalizeRelativePath(written.replace(/^\.\//, '').replace(/\/+$/, ''));
    if (path === null) not.push(written);
    else if (!paths.includes(path)) paths.push(path);
  }
  return { paths, not };
}

// The request a filled form makes: the form without its hints and its empty parts. Throws a FormError with what is wrong.
export function requestFromForm(text: string): string {
  const { before, parts } = partsOf(withoutHints(text));
  if (parts.length === 0) throw new FormError('It has no heading of the form. "vigivela submit --form" prints an empty one.');
  if (before !== '') throw new FormError(`There is text before its first heading: ${before.split('\n')[0]}`);
  const filled = new Map<Heading, string>();
  for (const { heading, body } of parts) {
    const name = known(heading);
    if (name === null) throw new FormError(`It has a heading the form does not have: "${heading}". The headings are ${HEADINGS.join(', ')}; one inside a part begins with ##.`);
    if (filled.has(name)) throw new FormError(`It has the heading "${name}" twice.`);
    filled.set(name, body);
  }
  if (!filled.get('Goal')) throw new FormError('Its goal is empty, and it is the one part that has to be filled in.');
  const { not } = pathsIn(filled.get('Do not touch') ?? '');
  if (not.length > 0) throw new FormError(`"Do not touch" takes one path on a line, inside the project, and this is none: ${not[0]}. What is not a path goes under "Avoid".`);
  const request = HEADINGS.flatMap((h) => (filled.get(h) ? [`# ${h}\n\n${filled.get(h)}`] : [])).join('\n\n');
  relationIn(request);
  return request;
}

// What a request asks for, to name the order by: the goal of one in the shape of the form, else all of it.
export const goalIn = (request: string): string => partsOf(request).parts.find((p) => known(p.heading) === 'Goal')?.body || request;

// The paths that a request in the shape of the form says are not to be touched; none for any other request.
export function pathsNotToTouch(request: string): string[] {
  return pathsIn(partIn(request, 'Do not touch')).paths;
}

// How an order stands to others placed with it: the feature it is part of, and the orders whose results it needs, by their names.
export interface Relation {
  partOf: string | null;
  dependsOn: string[];
}

// What a request in the shape of the form says of that; nothing for any other request. Throws a FormError where "Part of" is no name.
export function relationIn(request: string): Relation {
  const lines = (heading: 'Part of' | 'Depends on'): string[] => partIn(request, heading).split('\n').flatMap((l) => bare(l).replace(/\s+/g, ' ') || []);
  const [partOf = null, ...more] = lines('Part of');
  if (more.length > 0 || (partOf?.length ?? 0) > MAX_TITLE_CHARS) throw new FormError(`"Part of" takes the name of one feature, on one line of at most ${MAX_TITLE_CHARS} characters.`);
  return { partOf, dependsOn: lines('Depends on') };
}

// A part of a request in the shape of the form; empty for any other request. A form that was sent as a text has its hints still.
function partIn(request: string, heading: Heading): string {
  const { parts } = partsOf(withoutHints(request));
  if (!parts.some((p) => known(p.heading) === 'Goal')) return '';
  return parts.find((p) => known(p.heading) === heading)?.body ?? '';
}
