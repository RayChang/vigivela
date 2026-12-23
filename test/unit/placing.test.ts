// The form of an order as a person fills it in (src/core/order-form.ts), what a proposal may say of it, and where an order
// stands for somebody who stays until it starts (src/cli/placing.ts).
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import { plain, stageOf } from '../../src/cli/placing.ts';
import type { OrderStatus } from '../../src/core/contracts.ts';
import { EMPTY_FORM, FormError, pathsNotToTouch, requestFromForm } from '../../src/core/order-form.ts';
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
  assert.equal('doNotTouch' in parseProposal(proposal()), false, 'a change that does not speak of it is not one that empties it');
  const deliver = (path: string) => proposal({ deliverables: [{ path, description: 'd' }], doNotTouch: ['src/old'] });
  assert.throws(() => parseProposal(deliver('src/old/a.ts')), /deliverables names src\/old\/a\.ts, and doNotTouch says that src\/old stays as it is/);
  assert.doesNotThrow(() => parseProposal(deliver('src')), 'a directory may hold a place that stays as it is');
  assert.throws(() => parseProposal(proposal({ doNotTouch: ['../x'] })), /doNotTouch\[0\]/);
});

test('what an agent wrote cannot steer the terminal it is shown in', () => {
  assert.equal(plain('Goal\n  one\x1b[2A\x1b[2Ktwo\r\x9b1A\tthree'), 'Goal\n  one[2A[2Ktwo1A\tthree');
});

test('where an order stands for its owner until the work starts', () => {
  const at = (over: Record<string, unknown>): string => {
    const base = { state: 'draft', pendingQuestion: null, pendingDecision: null, workOrder: null, nextAction: { actor: 'executor', description: 'x' } };
    return stageOf({ ...base, ...over } as unknown as OrderStatus).kind;
  };
  const agreed = { workOrder: { authorization: {} } };
  const owner = { nextAction: { actor: 'person', description: 'x' } };
  assert.equal(at({ state: 'received', nextAction: { actor: 'service', description: 'x' } }), 'busy');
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
