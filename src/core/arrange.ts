// Orders placed together: which of them make up a feature, and which of those need the result of which, as their forms
// say under "Part of" and "Depends on". The dependencies are a graph: it may branch and come together again, and only a
// cycle is refused. An order that names no feature stands alone. Nothing is guessed: what does not come out is refused,
// with the names of the orders meant and what to write.
import { FormError, relationIn, type Relation } from './order-form.ts';

export interface NamedForm {
  // What the others call it by: the name of its file.
  name: string;
  request: string;
  // The owner wants to look at the result before what depends on it begins.
  lookAfter: boolean;
}

export interface Group {
  // The feature; null for one order that stands alone.
  title: string | null;
  // Each after all it depends on.
  forms: Arranged[];
}

export interface Arranged extends NamedForm {
  // Which orders of the group it depends on, by their places in `forms`.
  dependsOn: number[];
}

// The name of a form's file: what is before its ending, without the directory.
export const nameOfForm = (path: string): string => path.replace(/^.*[\\/]/, '').replace(/\.(?:md|markdown|txt)$/i, '');

const folded = (text: string): string => text.normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();

// Whether two names, of orders or of features, are the same, whoever typed them.
export const sameWords = (a: string, b: string): boolean => folded(a) === folded(b);

interface Node {
  form: NamedForm;
  partOf: string | null;
  needs: Node[];
}

const listed = (names: readonly string[]): string => names.map((name) => `"${name}"`).join(', ').replace(/, ([^,]*)$/, ' and $1');

export function arrange(forms: readonly NamedForm[]): Group[] {
  const nodes = related(forms);
  const groups: Group[] = [];
  const done = new Set<Node>();
  for (const node of nodes) {
    if (done.has(node)) continue;
    const { partOf } = node;
    const members = partOf === null ? [node] : nodes.filter((n) => n.partOf !== null && sameWords(n.partOf, partOf));
    if (partOf !== null && members.length === 1) {
      throw new FormError(`"${node.form.name}" is the only order here that is part of "${partOf}". Place the others of it in the same go, or leave "Part of" out of an order that stands alone.`);
    }
    for (const m of members) {
      done.add(m);
      if (m.form.lookAfter && !members.some((n) => n.needs.includes(m))) throw new FormError(`Nothing depends on "${m.form.name}", so nothing is held up for a look at it: what it makes waits for you anyway.`);
    }
    const line = inOrder(members);
    groups.push({ title: partOf, forms: line.map(({ form, needs }) => ({ ...form, dependsOn: needs.map((n) => line.indexOf(n)).sort((a, b) => a - b) })) });
  }
  return groups;
}

// Each form with what it says, and the orders it depends on found among the others.
function related(forms: readonly NamedForm[]): Node[] {
  const twice = forms.find((f, i) => forms.findIndex((g) => sameWords(g.name, f.name)) !== i);
  if (twice) throw new FormError(`Two of the orders are called "${twice.name}". An order is called by the name of its file, so give each file a name of its own.`);
  const said = forms.map((form) => relationOf(form));
  const nodes = forms.map((form, i): Node => ({ form, partOf: said[i]?.partOf ?? null, needs: [] }));
  for (const [i, node] of nodes.entries()) {
    const { name } = node.form;
    for (const need of said[i]?.dependsOn ?? []) {
      const says = `"${name}" depends on "${need}"`;
      if (node.partOf === null) throw new FormError(`${says} and does not say what the two are part of. Write the name of the feature under "Part of" in each of its orders.`);
      const found = nodes.find((n) => sameWords(n.form.name, nameOfForm(need)));
      if (found === undefined) throw new FormError(`${says}, which is not among the orders placed here: ${listed(forms.map((f) => f.name))}. An order is called by the name of its file, one on a line.`);
      if (found === node) throw new FormError(`${says}, which is itself.`);
      if (found.partOf === null || !sameWords(found.partOf, node.partOf)) {
        throw new FormError(`${says}, and the two are not part of the same feature: "${name}" is part of "${node.partOf}", and "${found.form.name}" ${found.partOf === null ? 'names none' : `of "${found.partOf}"`}. Each feature goes in by itself, so an order can only depend on one of its own feature.`);
      }
      if (!node.needs.includes(found)) node.needs.push(found);
    }
  }
  return nodes;
}

function relationOf(form: NamedForm): Relation {
  try {
    return relationIn(form.request);
  } catch (error) {
    if (error instanceof FormError) throw new FormError(`In "${form.name}": ${error.message}`);
    throw error;
  }
}

// The orders of a feature, each after all it depends on, and else as they were given.
function inOrder(members: readonly Node[]): Node[] {
  const line: Node[] = [];
  while (line.length < members.length) {
    const next = members.find((m) => !line.includes(m) && m.needs.every((n) => line.includes(n)));
    if (next === undefined) throw new FormError(`These orders wait for each other, so none of them can begin: ${cycleIn(members.filter((m) => !line.includes(m)))}.`);
    line.push(next);
  }
  return line;
}

// One cycle among orders that each depend on another of them, in words.
function cycleIn(left: readonly Node[]): string {
  const way: Node[] = [];
  let at = left[0];
  while (at !== undefined && !way.includes(at)) {
    way.push(at);
    at = at.needs.find((n) => left.includes(n));
  }
  const round = at === undefined ? way : [...way.slice(way.indexOf(at)), at];
  return round.map((n, i) => `${['', ' depends on '][i] ?? ', which depends on '}"${n.form.name}"`).join('');
}
