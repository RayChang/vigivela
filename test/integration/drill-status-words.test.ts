// What `vigivela status` says of who acts next, in the owner's words (tasks/2026-12-20-plain-order-status). The
// sentences of a role's call are asserted in the drills that hold such a call open.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { cleanup, runCli } from '../helpers/harness.ts';
import { decide, decideOk, inState, pendingKind, proposal, script, setup, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const STARTED = 'started \\d\\d:\\d\\d UTC, (just now|\\d+ min ago)';

test('while the agent drafts and works, the status says who, in which attempt and since when', async () => {
  const d = await setup(
    script([
      { match: 'held draft', intake: [{ respond: 'wait' }] },
      {
        match: 'held work',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [{ id: 'A', expected: 'It reads well.', check: { kind: 'human', instructions: 'Read it.' } }] }) }],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'one\n' }] }, { respond: 'wait' }],
      },
    ]),
  );
  const drafting = await submit(d, 'held draft');
  const draft = await until(d, drafting, 'the draft', inState('draft'));
  assert.equal(draft.nextAction.actor, 'executor');
  assert.match(draft.nextAction.description, new RegExp(`^Scripted is drafting the work order from the request \\(attempt 1, ${STARTED}\\)\\.$`));

  const orderId = await submit(d, 'held work');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  const at = `--at ${proposed.stateVersion}`;
  assert.deepEqual(proposed.nextAction, {
    actor: 'person',
    description: `Read the work order (revision 1), then start the work with vigivela approve ${orderId} ${at}, or close the order with vigivela cancel ${orderId} "<reason>" ${at}.`,
  });
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const judging = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
  assert.match(judging.nextAction.description, /^Judge A on the files that were checked: vigivela approve /);
  await decideOk(d, 'return', orderId, judging.stateVersion, 'Say more.');

  const running = await until(d, orderId, 'the second attempt', inState('running'));
  assert.equal(running.nextAction.actor, 'executor');
  assert.match(running.nextAction.description, new RegExp(`^Scripted is working on the order \\(attempt 2, ${STARTED}\\)\\.$`));
  const shown = (await runCli(d.sb, d.project, ['status', orderId])).stdout;
  assert.match(shown, new RegExp(`^ {2}next action: +executor: Scripted is working on the order \\(attempt 2, ${STARTED}\\)\\.$`, 'm'));
});

test('every command in a sentence for the person is one the command line takes as it stands', async () => {
  const REASON = 'The request needs a second file.';
  const d = await setup(
    script([
      {
        match: 'change',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [{ respond: 'change', reason: REASON, proposal: proposal({ deliverables: [{ path: 'result.txt', description: 'The result.' }, { path: 'more.txt', description: 'More.' }] }) }],
      },
    ]),
  );
  const orderId = await submit(d, 'change');
  const commands = async (): Promise<string[][]> => {
    const said = (await status(d, orderId)).nextAction.description;
    const found = [...said.matchAll(/vigivela (\w+) (ord_\w+)( "<\w+>")? --at (\d+)/g)].map((m) => [m[1] ?? '', m[3] ?? '']);
    assert.equal(found.length, said.split(/vigivela (?!config)/).length - 1, `each command is whole: ${said}`);
    return found;
  };
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(await commands(), [['approve', ''], ['cancel', ' "<reason>"']]);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const asked = await until(d, orderId, 'the change', pendingKind('approve_change'));
  assert.deepEqual(await commands(), [['approve', ''], ['return', ' "<reason>"'], ['cancel', ' "<reason>"']]);
  // As the sentence gives it, and without the reason it used to leave out.
  assert.notEqual((await runCli(d.sb, d.project, ['cancel', orderId, '--at', String(asked.stateVersion), '--json'])).code, 0);
  assert.equal((await decide(d, 'cancel', orderId, asked.stateVersion, '<reason>')).code, 0);
});
