// The form of an order as a person fills it in (src/core/order-form.ts), what a proposal may say of it, and where an order
// stands for somebody who stays until it starts (src/cli/placing.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { changedForm, filledForm } from '../../src/cli/format.ts';
import { plain } from '../../src/cli/format.ts';
import { stageOf, stageWords } from '../../src/cli/placing.ts';
import type { OrderStatus, WorkOrder } from '../../src/core/contracts.ts';
import { EMPTY_FORM, FormError, goalIn, pathsNotToTouch, requestFromForm } from '../../src/core/order-form.ts';
import { parseProposal } from '../../src/executor/adapter.ts';
import { proposal } from '../helpers/orders.ts';

const refused = (text: string, why: RegExp): void => void assert.throws(() => requestFromForm(text), (e) => e instanceof FormError && why.test(e.message), text);

test('a filled form becomes the request in the words of its owner, without hints and empty parts', () => {
  const filled = EMPTY_FORM.replace('# Context', 'A page that lists the books.\n\n# Context')
    .replace('# Avoid', '- src/old/\n- `docs/a file.md`\n* ./src/old\n"old.txt"\n\n# Avoid')
    .replace('# Check your work', '- Ten books are shown.\n\n```sh\n# Not a heading\nls\n```\n\n## Phone\n\n- The same on a phone.\n\n# Check your work');
  const request = requestFromForm(`\uFEFF${filled.replaceAll('\n', '\r\n')}`);
  assert.equal(
    request,
    '# Goal\n\nA page that lists the books.\n\n# Done looks like\n\n- Ten books are shown.\n\n```sh\n# Not a heading\nls\n```\n\n## Phone\n\n- The same on a phone.\n\n# Do not touch\n\n- src/old/\n- `docs/a file.md`\n* ./src/old\n"old.txt"',
  );
  assert.deepEqual(pathsNotToTouch(request), ['src/old', 'docs/a file.md', 'old.txt']);
});

test('a form that cannot be placed says what is wrong with it', () => {
  refused(EMPTY_FORM, /goal is empty/);
  refused('Make a page.', /no heading of the form/);
  refused('Hello\n# Goal\nx', /text before its first heading: Hello/);
  refused('# Goal\nx\n# Gaol\ny', /"Gaol"\. The headings are Goal, Context, /);
  refused('# Goal\nx\n# goal\ny', /"Goal" twice/);
  for (const line of ['../other', '/etc', 'src/*.ts', '.']) refused(`# Goal\nx\n# Do not touch\n- ${line}`, /one path on a line, inside the project, and this is none/);
});

test('only a request in the shape of the form names paths by its headings', () => {
  assert.deepEqual(pathsNotToTouch('Write a page.\n\n# Do not touch\n\n- src'), []);
  assert.deepEqual(pathsNotToTouch('# GOAL\n\nx\n\n# do not touch\n\nsrc\n../out'), ['src']);
});

test('a proposal says what is not to be touched, and is refused where it delivers just that', () => {
  assert.deepEqual(parseProposal(proposal({ doNotTouch: ['src/', 'src', 'docs/a.md'], context: 'Since May.' })).doNotTouch, ['src', 'docs/a.md']);
  assert.throws(() => parseProposal(proposal({ replaces: [{ criterion: 'earlier:1:A', reason: ' ' }] })), /replaces\[0\]\.reason must say why/);
  assert.equal('doNotTouch' in parseProposal(proposal()), false, 'a change that does not speak of it is not one that empties it');
  const deliver = (path: string) => proposal({ deliverables: [{ path, description: 'd' }], doNotTouch: ['src/old'] });
  assert.throws(() => parseProposal(deliver('src/old/a.ts')), /deliverables names src\/old\/a\.ts, and doNotTouch says that src\/old stays as it is/);
  assert.doesNotThrow(() => parseProposal(deliver('src')), 'a directory may hold a place that stays as it is');
  assert.throws(() => parseProposal(proposal({ doNotTouch: ['../x'] })), /doNotTouch\[0\]/);
  // Of what kind the work is: a draft that does not say it is taken, and one that says another kind is not.
  const kind = { kind: 'clear', reason: 'One line.', shownBy: 'A' } as const;
  assert.deepEqual([parseProposal(proposal({ workKind: kind })).workKind, 'workKind' in parseProposal(proposal()), 'workKind' in parseProposal(proposal({ workKind: null }))], [kind, false, false]);
  assert.throws(() => parseProposal(proposal({ workKind: { ...kind, kind: 'easy' } })), /workKind\.kind must be one of clear, usual, large/);
});

test('a draft is shown as the form, and one that was changed by what is different in it', () => {
  const criterion = (expected: string, instructions: string, needsPerson = false): unknown => ({ id: 'A', expected, check: { kind: 'human', instructions, needsPerson } });
  const draft = (over: Record<string, unknown>): WorkOrder => ({ goal: 'A list.', context: null, scope: 'The page.', criteria: [criterion('It adds.', '1. Open it.\n2. Add one.')], deliverables: [{ path: 'a.js', description: 'The list.' }], constraints: ['No packages.'], stopConditions: [], ...over }) as unknown as WorkOrder;
  const before = draft({});
  assert.equal(filledForm(before), '  Goal\n    A list.\n  Limits\n    The page.\n  Done looks like\n    - It adds.\n      looked at: 1. Open it.\n        2. Add one.\n  May change\n    - a.js: The list.\n  Avoid, and taken for granted\n    - No packages.');
  assert.equal(changedForm(before, before), '');
  assert.equal(
    changedForm(before, draft({ scope: 'The page and its style.', criteria: [criterion('It adds.', 'Add one.', true), criterion('It is neat.', 'Look.')], constraints: [] })),
    '  Limits\n    The page and its style.\n  Done looks like\n    - It adds.\n      for you to try: Add one.\n    - It is neat.\n      looked at: Look.\n  Avoid, and taken for granted\n    no longer: No packages.',
  );
  assert.equal(changedForm(draft({ constraints: ['One.\nTwo.'] }), draft({ constraints: [] })), '  Avoid, and taken for granted\n    no longer: One.\n      Two.');
});

test('an order is named by the goal of its form, or by the whole of a request without one', () => {
  assert.equal(goalIn('# Goal\n\nThe menu closes.\n\n# Avoid\n\n- New packages\n'), 'The menu closes.');
  assert.equal(goalIn('Let the menu close'), 'Let the menu close');
});

test('what an agent wrote cannot steer the terminal it is shown in', () => {
  assert.equal(plain('Goal\n  one\x1b[2A\x1b[2Ktwo\r\x9b1A\tthree'), 'Goal\n  one[2A[2Ktwo1A\tthree');
  // Nor turn the order in which a line is read, or break it where no line ends.
  assert.equal(plain('rm \u202e-x\u2066 a\u2028b\u202c 👩‍💻'), 'rm -x ab 👩‍💻');
});

test('where an order stands for its owner until the work starts', () => {
  const at = (over: Record<string, unknown>): string => {
    const base = { state: 'draft', pendingQuestion: null, pendingDecision: null, workOrder: null, nextAction: { actor: 'executor', description: 'x' } };
    return stageOf({ ...base, ...over } as unknown as OrderStatus).kind;
  };
  const agreed = { workOrder: { authorization: {} } };
  const owner = { nextAction: { actor: 'person', description: 'x' } };
  assert.deepEqual(stageOf({ state: 'received', pendingQuestion: null, pendingDecision: null, nextAction: { actor: 'service', description: "Make the order's own copy." } } as unknown as OrderStatus), { kind: 'busy', doing: 'The order is being prepared.' });
  assert.equal(at({ state: 'received', ...owner }), 'held', 'no executor is chosen');
  assert.equal(at({ state: 'waiting_for_person', pendingQuestion: { text: 'q', expectedDecision: 'e' } }), 'question');
  assert.equal(at({ state: 'waiting_for_person', pendingDecision: { kind: 'approve_revision' }, ...owner }), 'approve');
  assert.equal(at({ state: 'queued', ...agreed }), 'started');
  assert.equal(at({ state: 'queued', ...agreed, ...owner }), 'held', 'the executor was taken away');
  assert.equal(at({ state: 'waiting_for_executor' }), 'held', 'the draft waits for a login or the end of a limit');
  assert.equal(at({ state: 'blocked' }), 'held');
  for (const state of ['running', 'review', 'blocked', 'waiting_for_executor', 'waiting_for_person']) assert.equal(at({ state, ...agreed }), 'started', state);
  assert.equal(at({ state: 'closed', ...agreed }), 'closed');
  assert.deepEqual(stageOf({ state: 'draft', pendingQuestion: null, pendingDecision: null, nextAction: { actor: 'executor', description: 'Claude Code is drafting the work order from the request (attempt 1, started 10:02 UTC, 3 min ago).' } } as unknown as OrderStatus), {
    kind: 'busy',
    doing: 'Claude Code is drafting the work order from the request.',
  });
});

test('one who has no terminal is told what there is to do, with the command for it, and nothing while the draft is made', () => {
  const words = (over: Record<string, unknown>): string | null =>
    stageWords({ orderId: 'ord_1', stateVersion: 7, state: 'draft', outcome: null, waiting: null, pendingQuestion: null, pendingDecision: null, workOrder: null, nextAction: { actor: 'executor', description: 'x' }, ...over } as unknown as OrderStatus);
  const workOrder = { goal: 'A list.', context: null, scope: null, criteria: [], constraints: [], deliverables: [], stopConditions: [], authorization: {} };
  assert.equal(words({}), null);
  assert.equal(
    words({ state: 'waiting_for_person', pendingQuestion: { text: 'Which colour?', expectedDecision: 'A colour.' } }),
    'Order ord_1 has a question:\nWhich colour?\n  (A colour.)\nTo answer: vigivela reply ord_1 "<answer>" --at 7',
  );
  assert.equal(
    words({ state: 'waiting_for_person', pendingDecision: { kind: 'approve_revision' }, waiting: { detail: 'You start each order.' }, workOrder }),
    'Order ord_1 waits for a yes before it starts. You start each order.\nThis is what will be done:\n  Goal\n    A list.\nTo start it: vigivela approve ord_1 --at 7\nTo give it up: vigivela cancel ord_1 "<reason>" --at 7',
  );
  assert.equal(words({ state: 'running', workOrder }), 'Order ord_1 has started. This is what will be done:\n  Goal\n    A list.\nHow far it is: vigivela status ord_1');
  assert.equal(words({ state: 'received', nextAction: { actor: 'person', description: 'Choose one.' }, waiting: { detail: 'No executor.' } }), 'Order ord_1 has not started. No executor.\nChoose one.');
  assert.equal(words({ state: 'closed', outcome: 'succeeded' }), 'Order ord_1 is closed (succeeded). What came of it: vigivela report ord_1');
});
