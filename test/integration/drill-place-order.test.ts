// Placing an order (0.3.0, slice 4): `vigivela submit` stays in a terminal until the work starts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SubmissionResult } from '../../src/core/contracts.ts';
import { cleanup, hasScript, openTerminal, runCli } from '../helpers/harness.ts';
import { inState, proposal, script, setup, status, until } from '../helpers/orders.ts';

afterEach(cleanup);

test.skipIf(!hasScript)('in a terminal submit asks, shows the form, takes the yes and says when the work started; who leaves earlier loses nothing', async () => {
  const d = await setup(
    script([
      {
        match: 'A page of books',
        intake: [
          { respond: 'question', question: '1. Which colour?\n2. How many?', expectedDecision: 'A colour and a number.', category: 'other' },
          { respond: 'proposal', proposal: proposal({ context: 'The shop opens in May.', constraints: ['No pictures.'], doNotTouch: ['docs'] }) },
        ],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
      },
      { match: 'Something slow', intake: [{ respond: 'wait' }], execute: [] },
    ]),
    { 'old/a.txt': 'x\n' },
  );
  d.sb.env.VIGIVELA_TEST_TIMES = 'wait_look_ms=50';
  writeFileSync(join(d.project, 'order.md'), '# Goal\nA page of books\n\n# Do not touch\nold/\nmissing.txt\n');

  const at = openTerminal(d.sb, d.project, ['submit', '--file', 'order.md']);
  const orderId = /Order (ord_\w+) saved/.exec(await at.waitFor(/Order ord_\w+ saved/))?.[1] ?? '';
  await at.waitFor('not in the project: missing.txt');
  await at.waitFor(/1\. Which colour\?\r?\n2\. How many\?/);
  await at.waitFor('an empty line: ');
  at.send('1. blue\n2. ten\n\n');
  const form = await at.waitFor('Start the work? [y/N] ');
  assert.match(form, /Context\r?\n +The shop opens in May\./);
  assert.match(form, /Done looks like\r?\n +- result\.txt exists\r?\n +a program looks for result\.txt/);
  assert.match(form, /Do not touch\r?\n +- old\r?\n +- missing\.txt\r?\n +- docs/, 'the paths of the owner stand first, whatever the draft says');
  assert.match(form, /Avoid, and taken for granted\r?\n +- No pictures\./);
  assert.equal((await status(d, orderId)).state, 'waiting_for_person', 'nothing starts before the answer');
  at.send('y\n');
  await at.waitFor('Started. You can leave now.');
  assert.equal((await at.end()).code, 0);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(closed.workOrder?.doNotTouch, ['old', 'missing.txt', 'docs']);
  assert.equal(closed.workOrder?.openQuestions[0]?.answer, '1. blue\n2. ten');

  const slow = openTerminal(d.sb, d.project, ['submit', 'Something slow']);
  await slow.waitFor('is drafting the work order');
  slow.send('\x03');
  const left = /Order (ord_\w+) goes on without you/.exec(await slow.waitFor(/Order ord_\w+ goes on without you/))?.[1] ?? '';
  await slow.end();
  assert.equal((await status(d, left)).state, 'draft');

  // Outside a terminal it answers at once, as before; and a form that is not filled in places nothing.
  assert.equal((await runCli(d.sb, d.project, ['submit', 'Something slow again', '--json'])).json<SubmissionResult>().state, 'received');
  writeFileSync(join(d.project, 'order.md'), (await runCli(d.sb, d.project, ['submit', '--form'])).stdout);
  const empty = await runCli(d.sb, d.project, ['submit', '--file', 'order.md']);
  assert.equal(empty.code, 2);
  assert.match(empty.stderr, /The form in order\.md cannot be placed\. Its goal is empty/);
});
