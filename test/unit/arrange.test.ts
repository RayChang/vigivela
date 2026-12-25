// How orders placed together stand to each other, as their forms say (src/core/arrange.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { arrange, nameOfForm, type NamedForm } from '../../src/core/arrange.ts';
import { EMPTY_FORM, FormError, relationIn, requestFromForm } from '../../src/core/order-form.ts';

const form = (name: string, partOf = '', dependsOn = '', lookAfter = false): NamedForm => ({
  name,
  request: requestFromForm(`# Goal\n${name} is there.\n# Part of\n${partOf}\n# Depends on\n${dependsOn.split(' ').join('\n')}\n`),
  lookAfter,
});
// Each order with the places of those it depends on.
const groups = (...forms: NamedForm[]): [string | null, string][] =>
  arrange(forms).map((g) => [g.title, g.forms.map((f) => `${f.name}${f.lookAfter ? '!' : ''}${f.dependsOn.length > 0 ? `(${f.dependsOn.map((i) => g.forms[i]?.name).join('+')})` : ''}`).join(' ')]);
const refused = (why: string, ...forms: NamedForm[]): void => void assert.throws(() => arrange(forms), (e) => e instanceof FormError && (assert.equal(e.message, why), true));

test('the orders of a feature are a graph that may branch and come together, whatever order they are given in; the others stand alone', () => {
  assert.deepEqual(
    groups(form('typo'), form('sync', 'Offline', 'store page'), form('page', 'offline ', '`Open.md`'), form('store', 'Offline', '- open'), form('b', 'Dark mode'), form('open', 'Offline', '', true), form('a', 'Dark mode')),
    [
      [null, 'typo'],
      ['Offline', 'open! page(open) store(open) sync(page+store)'],
      ['Dark mode', 'b a'],
    ],
  );
  assert.deepEqual(groups(form('a', 'P'), form('b', 'P', 'a a.md')), [['P', 'a b(a)']]);
  assert.deepEqual(['a/b/two-words.md', 'x.MARKDOWN', 'v1.2', 'notes.txt'].map(nameOfForm), ['two-words', 'x', 'v1.2', 'notes']);
});

test('only a filled part says something: the hints of an empty form that was sent as a text are none', () => {
  assert.deepEqual(relationIn(EMPTY_FORM.replace('# Goal', '# Goal\n\nA page.')), { partOf: null, dependsOn: [] });
  assert.deepEqual(relationIn('Write a page.\n\n# Part of\n\nx'), { partOf: null, dependsOn: [] }, 'a request that is no form');
});

test('what cannot be worked is refused, with the orders meant and what to write', () => {
  refused('"b" depends on "a" and does not say what the two are part of. Write the name of the feature under "Part of" in each of its orders.', form('a'), form('b', '', 'a'));
  refused('"b" depends on "x", which is not among the orders placed here: "a", "b" and "c". An order is called by the name of its file, one on a line.', form('a', 'P'), form('b', 'P', 'x'), form('c'));
  refused('Two of the orders are called "A". An order is called by the name of its file, so give each file a name of its own.', form('a', 'P'), form('A'), form('b', 'P', 'a'));
  refused('"b" depends on "b", which is itself.', form('a', 'P'), form('b', 'P', 'b'));
  const apart = 'Each feature goes in by itself, so an order can only depend on one of its own feature.';
  refused(`"b" depends on "a", and the two are not part of the same feature: "b" is part of "P", and "a" of "Q". ${apart}`, form('a', 'Q'), form('b', 'P', 'a'));
  refused(`"b" depends on "a", and the two are not part of the same feature: "b" is part of "P", and "a" names none. ${apart}`, form('a'), form('b', 'P', 'a'));
  refused('"a" is the only order here that is part of "P". Place the others of it in the same go, or leave "Part of" out of an order that stands alone.', form('a', 'P'), form('b'));
  refused('These orders wait for each other, so none of them can begin: "a" depends on "b", which depends on "a".', form('a', 'P', 'b'), form('b', 'P', 'a'));
  refused(
    'These orders wait for each other, so none of them can begin: "b" depends on "d", which depends on "c", which depends on "b".',
    form('a', 'P'),
    form('e', 'P', 'b'),
    form('b', 'P', 'a d'),
    form('c', 'P', 'b'),
    form('d', 'P', 'c'),
  );
  const look = (name: string): string => `Nothing depends on "${name}", so nothing is held up for a look at it: what it makes waits for you anyway.`;
  refused(look('b'), form('a', 'P'), form('b', 'P', 'a', true));
  refused(look('c'), form('c', '', '', true), form('d'));
  refused('In "a": "Part of" takes the name of one feature, on one line of at most 200 characters.', { name: 'a', request: '# Goal\nx\n\n# Part of\n\nP\nQ', lookAfter: false });
});
