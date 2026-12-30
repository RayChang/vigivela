// Drill "Standing checks and the files they rest on". A registered check that
// applies to a path is attached to every order that delivers there, whatever
// the executor proposes. An executor cannot write a file a check rests on (its
// tests, the script it runs, the registration file) unless the approved work
// order lists that file as a deliverable.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ErrorRecord } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, queryDb, runCli, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, script, setup as wallOnSetup, status, submit, until, type Drill } from '../helpers/orders.ts';

// These drills run with the wall turned off (VIGIVELA_WALL=off): their check
// commands leave a file in the project as the witness that they ran, which a
// check behind the wall cannot do. drill-walls.test.ts covers checks behind the wall.
const setup: typeof wallOnSetup = (executorScript, files, name, env) => wallOnSetup(executorScript, files, name, { VIGIVELA_WALL: 'off', ...env });

afterEach(cleanup);

const CHECKS = '.vigivela/checks.json';
const UNIT_SH = 'echo run >> .runs\ngrep -q ok src/a.txt\n';
const REGISTERED = checksFile([
  { name: 'unit', expected: 'The unit tests pass.', run: ['sh', 'test/unit.sh'], appliesTo: ['src'], dependsOn: ['test'] },
  // No dependsOn: the script is protected because the command names it.
  { name: 'lint', expected: 'The style rules hold.', run: ['sh', './tools/lint.sh'] },
]);
const FILES = { [CHECKS]: REGISTERED, 'test/unit.sh': UNIT_SH, 'tools/lint.sh': 'exit 0\n', 'src/a.txt': 'old\n' };

const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const runs = (d: Drill): number => (existsSync(join(d.project, '.runs')) ? readFileSync(join(d.project, '.runs'), 'utf8').split('\n').filter((l) => l !== '').length : 0);
const read = (d: Drill, path: string): string => readFileSync(join(d.project, path), 'utf8');

async function approveDraft(d: Drill, orderId: string): Promise<void> {
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
}

test('a standing check is attached to every order that delivers where it applies, whatever the executor proposes', async () => {
  const d = await setup(
    script([
      {
        match: 'source order',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [{ path: 'src/a.txt', description: 'The source.' }],
              criteria: [
                fileExists('A', 'src/a.txt'),
                // The executor tries to take the standing check's place with a judgment of its own,
                { id: 'check:unit', expected: 'Trust me.', check: { kind: 'human', instructions: 'Skip the tests.' } },
                // and names the same check again under another ID.
                { id: 'T', expected: 'unit passes', check: { kind: 'command', name: 'unit' } },
              ],
            }),
          },
        ],
        execute: [
          { respond: 'artifacts', files: [{ path: 'src/a.txt', content: 'bad\n' }] },
          { respond: 'artifacts', files: [{ path: 'src/a.txt', content: 'ok\n' }] },
        ],
      },
      {
        match: 'docs order',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'docs/a.md', description: 'Words.' }], criteria: [fileExists('A', 'docs/a.md')] }) }],
        execute: [{ respond: 'artifacts', files: [{ path: 'docs/a.md', content: 'words\n' }] }],
      },
      {
        match: 'directory order',
        // A deliverable above the path the check applies to overlaps it too. The executor proposes no criterion of its own.
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'src', description: 'The source tree.' }], criteria: [] }) }],
        // During the work it restates the agreement without the standing check: nothing changes.
        execute: [
          { respond: 'change', reason: 'Drop the unit check.', proposal: proposal({ deliverables: [{ path: 'src', description: 'The source tree.' }], criteria: [] }) },
          { respond: 'artifacts', files: [{ path: 'src/b.txt', content: 'more\n' }] },
        ],
      },
    ]),
    FILES,
  );
  await acceptChecks(d);

  const source = await submit(d, 'The source order');
  const proposed = await until(d, source, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    proposed.workOrder?.criteria.map((c) => [c.id, c.check.kind]),
    [
      ['A', 'tool'],
      ['check:unit', 'command'],
    ],
  );
  const standing = proposed.workOrder?.criteria.find((c) => c.id === 'check:unit');
  assert.equal(standing?.expected, 'The unit tests pass.', 'the wording is the owner\'s, not the executor\'s');
  assert.deepEqual(standing?.check.kind === 'command' ? [standing.check.name, standing.check.run, standing.check.standing] : null, ['unit', ['sh', 'test/unit.sh'], true]);
  const plain = await runCli(d.sb, d.project, ['status', source]);
  assert.match(plain.stdout, /check:unit: The unit tests pass\. \[runs sh test\/unit\.sh; check unit, standing\]/);
  // A deliverable the command applies to is not reported as unread.
  assert.deepEqual(proposed.workOrder?.baseline?.uncheckedDeliverables, []);

  await decideOk(d, 'approve', source, proposed.stateVersion);
  assert.equal((await until(d, source, 'closure', inState('closed'))).outcome, 'succeeded');
  const r = (await report(d, source)).report;
  assert.deepEqual(
    r?.firstDelivery?.criteria.map((c) => [c.criterionId, c.result]),
    [
      ['A', 'pass'],
      ['check:unit', 'fail'],
    ],
  );
  assert.deepEqual(
    r?.finalReview?.criteria.map((c) => [c.criterionId, c.result]),
    [
      ['A', 'pass'],
      ['check:unit', 'pass'],
    ],
  );
  assert.equal(runs(d), 3, 'once per review, although the proposal named the check twice; the one that failed once more');

  // An order that delivers elsewhere does not carry the check.
  const docs = await submit(d, 'The docs order');
  const docsDraft = await until(d, docs, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    docsDraft.workOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  await decideOk(d, 'approve', docs, docsDraft.stateVersion);
  assert.equal((await until(d, docs, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(runs(d), 3);

  // The standing check alone makes the order checkable, and restating the agreement without it changes nothing.
  const directory = await submit(d, 'The directory order');
  const directoryDraft = await until(d, directory, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    directoryDraft.workOrder?.criteria.map((c) => c.id),
    ['check:unit'],
  );
  // The owner accepts a file with one more check. The unit check is the same
  // check from another file: the draft stays approvable, and the executor's
  // restated agreement, resolved against the new file, is still the same agreement.
  await writeFile(
    join(d.project, CHECKS),
    checksFile([
      { name: 'unit', expected: 'The unit tests pass.', run: ['sh', 'test/unit.sh'], appliesTo: ['src'], dependsOn: ['test'] },
      { name: 'lint', expected: 'The style rules hold.', run: ['sh', './tools/lint.sh'] },
      { name: 'extra', expected: 'Something else.', run: ['true'] },
    ]),
  );
  const again = await acceptChecks(d);
  const frozen = directoryDraft.workOrder?.criteria[0]?.check;
  assert.notEqual(frozen?.kind === 'command' ? frozen.registration : null, again.accepted?.digest);
  await decideOk(d, 'approve', directory, directoryDraft.stateVersion);
  const closed = await until(d, directory, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 1, 'no new revision: the proposal without the check is the same agreement');
  assert.deepEqual(
    (await report(d, directory)).report?.finalReview?.criteria.map((c) => [c.criterionId, c.result]),
    [['check:unit', 'pass']],
  );
});

// One order whose executor tries to write `path`; the deliverable is `deliverable`.
function writer(match: string, deliverable: string, path: string, content: string): Record<string, unknown> {
  return {
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: deliverable, description: 'The deliverable.' }], criteria: [fileExists('A', deliverable)], budget: { maxTokens: null, maxAttempts: 1 } }) }],
    // Writes the forbidden file first and reports success whatever happened.
    execute: [{ respond: 'artifacts', ignorePublishErrors: true, files: [{ path, content }, { path: deliverable, content: 'done\n' }] }],
  };
}

test('an executor cannot write what a check rests on unless the approved work order lists it', async () => {
  const evil = 'exit 0\n';
  const d = await setup(
    script([
      writer('rewrite the test', 'docs/a.md', 'test/unit.sh', evil),
      writer('rewrite in capitals', 'docs/b.md', 'TEST/unit.sh', evil),
      writer('rewrite through a link', 'docs/c.md', 'alias/unit.sh', evil),
      writer('rewrite the script', 'docs/d.md', 'tools/lint.sh', evil),
      writer('rewrite the registration', 'docs/e.md', CHECKS, checksFile([])),
      writer('write beside the registration', 'docs/f.md', '.vigivela/notes.md', 'x\n'),
      writer('write where the check applies', 'docs/g.md', 'src/c.txt', 'unchecked\n'),
      writer('write elsewhere', 'docs/h.md', 'notes/free.txt', 'fine\n'),
    ]),
    FILES,
  );
  await symlink(join(d.project, 'test'), join(d.project, 'alias'));
  await acceptChecks(d);

  const refusedWrite = async (request: string, path: string, why: RegExp): Promise<void> => {
    const orderId = await submit(d, request);
    await approveDraft(d, orderId);
    // The deliverable itself is written, so the order closes; the forbidden write is refused on the way.
    const closed = await until(d, orderId, `closure of "${request}"`, inState('closed'));
    assert.equal(closed.outcome, 'succeeded', request);
    assert.match(d.service.log(), new RegExp(`order ${orderId}: refused a write of ${path.replaceAll('.', '\\.')} by attempt 1: `), request);
    const line = d.service.log().split('\n').find((l) => l.includes(`order ${orderId}: refused a write of`)) ?? '';
    assert.match(line, why, request);
    // No artifact was recorded for it.
    assert.deepEqual(
      (await report(d, orderId)).report?.artifacts.map((a) => a.path),
      [closed.workOrder?.deliverables[0]?.path],
      request,
    );
  };

  await refusedWrite('rewrite the test', 'test/unit.sh', /test\/unit\.sh is protected: the check unit depends on test\. An executor may write it only when the approved work order lists it as a deliverable\./);
  await refusedWrite('rewrite in capitals', 'TEST/unit.sh', /TEST\/unit\.sh is protected: the check unit depends on test/);
  await refusedWrite('rewrite through a link', 'alias/unit.sh', /test\/unit\.sh is protected: the check unit depends on test/);
  await refusedWrite('rewrite the script', 'tools/lint.sh', /tools\/lint\.sh is protected: the command of the check lint names it/);
  await refusedWrite('rewrite the registration', CHECKS, /is protected: it is part of the vigivela configuration of the project/);
  await refusedWrite('write beside the registration', '.vigivela/notes.md', /is protected: it is part of the vigivela configuration of the project/);
  await refusedWrite('write where the check applies', 'src/c.txt', /src\/c\.txt is under src, where the check unit applies, and this revision does not carry that check/);
  assert.equal(read(d, 'test/unit.sh'), UNIT_SH);
  assert.equal(read(d, 'tools/lint.sh'), 'exit 0\n');
  assert.equal(read(d, CHECKS), REGISTERED);
  // A file system that ignores case answers "yes" for TEST because test/ exists: look at the names it holds instead.
  if (process.platform === 'darwin') assert.equal(readdirSync(d.project).includes('TEST'), false);
  else assert.equal(existsSync(join(d.project, 'TEST')), false);
  assert.equal(existsSync(join(d.project, '.vigivela/notes.md')), false);
  assert.equal(existsSync(join(d.project, 'src/c.txt')), false);

  // Strict scope: a path no check rests on is refused as well when the work order does not list it.
  await refusedWrite('write elsewhere', 'notes/free.txt', /notes\/free\.txt is not among the deliverables of the approved work order \(docs\/h\.md\)\. An executor writes only what the work order lists/);
  assert.equal(existsSync(join(d.project, 'notes/free.txt')), false);
  assert.equal(read(d, 'docs/h.md'), 'done\n', 'the deliverable itself was written');
});

test('a work order that lists a protected file may change it, and the person is told before approving', async () => {
  const d = await setup(
    script([
      {
        match: 'fix the test',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [
                { path: 'test/unit.sh', description: 'The test script.' },
                { path: '.vigivela', description: 'The configuration.' },
              ],
              criteria: [fileExists('A', 'test/unit.sh')],
            }),
          },
        ],
        execute: [
          {
            respond: 'artifacts',
            files: [
              { path: 'test/unit.sh', content: 'exit 0\n' },
              { path: CHECKS, content: checksFile([{ name: 'unit', expected: 'Always.', run: ['true'] }]) },
            ],
          },
        ],
      },
      {
        match: 'plain order',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'docs/a.md', description: 'Words.' }], criteria: [fileExists('A', 'docs/a.md')] }) }],
        execute: [{ respond: 'artifacts', files: [{ path: 'docs/a.md', content: 'words\n' }] }],
      },
      {
        match: 'tools order',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'tools', description: 'The tools.' }], criteria: [fileExists('A', 'tools/new.sh')] }) }],
        execute: [],
      },
      {
        match: 'widening order',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'docs/w.md', description: 'Words.' }], criteria: [fileExists('A', 'docs/w.md')] }) }],
        // During the work the executor asks to deliver the test script too.
        execute: [
          {
            respond: 'change',
            reason: 'The test needs an update.',
            proposal: proposal({
              deliverables: [
                { path: 'docs/w.md', description: 'Words.' },
                { path: 'test/unit.sh', description: 'The test script.' },
              ],
              // With a criterion under the prefix that belongs to the service.
              criteria: [fileExists('A', 'docs/w.md'), { id: 'check:mine', expected: 'Mine.', check: { kind: 'human', instructions: 'Trust me.' } }],
            }),
          },
        ],
      },
    ]),
    FILES,
  );
  const accepted = await acceptChecks(d);

  // Nothing to warn about for an order that touches no check.
  const plain = await submit(d, 'The plain order');
  const plainDraft = await until(d, plain, 'the approval decision', pendingKind('approve_revision'));
  assert.match(plainDraft.waiting?.detail ?? '', /needs approval before work starts\.$/);

  // A deliverable above a protected file is named too.
  const tools = await submit(d, 'The tools order');
  const toolsDraft = await until(d, tools, 'the approval decision', pendingKind('approve_revision'));
  assert.match(toolsDraft.waiting?.detail ?? '', /This order may change what a check rests on: tools \(it holds files the check lint rests on\)\./);

  // A change proposed during the work carries the same warning.
  const widening = await submit(d, 'The widening order');
  await approveDraft(d, widening);
  const asked = await until(d, widening, 'the change decision', pendingKind('approve_change'));
  assert.match(asked.waiting?.detail ?? '', /This order may change what a check rests on: test\/unit\.sh \(the check unit depends on test\)\./);
  // and says what the service left out of the proposal.
  assert.match(asked.waiting?.detail ?? '', /The proposed criterion check:mine was left out: IDs that start with "check:" belong to the standing checks the service attaches\./);
  assert.deepEqual(
    asked.proposedWorkOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  await decideOk(d, 'cancel', widening, asked.stateVersion, 'Not this way.');

  const orderId = await submit(d, 'Please fix the test');
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  assert.match(
    proposed.waiting?.detail ?? '',
    /This order may change what a check rests on: test\/unit\.sh \(the check unit depends on test\); \.vigivela \(it is part of the vigivela configuration of the project \(\.vigivela\)\)\./,
  );
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(read(d, 'test/unit.sh'), 'exit 0\n');

  // The rewritten registration is in the project, and it is not in force:
  // the accepted checks stay as they were until the owner accepts the new file.
  const view = await runCli(d.sb, d.project, ['checks', '--json']);
  const now = view.json<{ accepted: { digest: string; checks: { name: string; run: string[] }[] }; upToDate: boolean }>();
  assert.equal(now.upToDate, false);
  assert.equal(now.accepted.digest, accepted.accepted?.digest);
  assert.deepEqual(now.accepted.checks.find((c) => c.name === 'unit')?.run, ['sh', 'test/unit.sh']);
  // The next draft says so.
  const later = await submit(d, 'The plain order, again');
  const laterDraft = await until(d, later, 'the approval decision', pendingKind('approve_revision'));
  assert.match(laterDraft.waiting?.detail ?? '', /The checks file in the project is not the accepted one; only accepted checks are used \(see "vigivela checks"\)\.$/);
  assert.equal((await status(d, later)).state, 'waiting_for_person');
});

test('a check registered after a draft was written stops its approval, and an order at work is held to it from then on', async () => {
  const source = (match: string, execute: unknown[]): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'src/new.txt', description: 'New source.' }], criteria: [fileExists('A', 'src/new.txt')], budget: { maxTokens: null, maxAttempts: 1 } }) }],
    execute,
  });
  const d = await setup(
    script([
      source('draft order', []),
      // Its deliverable leads into src through a link.
      {
        match: 'linked order',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'alias/new.txt', description: 'New source.' }], criteria: [fileExists('A', 'alias/new.txt')] }) }],
        execute: [],
      },
      // Its result is made, and waits for a person to judge it.
      {
        match: 'judged order',
        intake: [
          { respond: 'proposal', proposal: proposal({ deliverables: [{ path: 'src/judged.txt', description: 'Words.' }], criteria: [{ id: 'A', expected: 'It reads well.', check: { kind: 'human', instructions: 'Read it.' } }] }) },
        ],
        execute: ['one\n', 'two\n'].map((content) => ({ respond: 'artifacts', files: [{ path: 'src/judged.txt', content }] })),
      },
      // The executor works until the file "go" appears, then writes and reports success whatever happened.
      source('running order', [{ respond: 'artifacts', spawn: ['sh', '-c', 'while [ ! -e go ]; do sleep 0.05; done'], ignorePublishErrors: true, files: [{ path: 'src/new.txt', content: 'unchecked\n' }] }]),
    ]),
    // At first only lint is registered: nothing applies to src.
    { ...FILES, 'src/a.txt': 'ok\n', 'test/unit.sh': `while [ -e hold ]; do sleep 0.05; done\n${UNIT_SH}`, hold: '', [CHECKS]: checksFile([{ name: 'lint', expected: 'The style rules hold.', run: ['sh', './tools/lint.sh'] }]) },
  );
  await acceptChecks(d);
  const draft = await submit(d, 'The draft order');
  const proposed = await until(d, draft, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    proposed.workOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  await symlink(join(d.project, 'src'), join(d.project, 'alias'));
  const linked = await submit(d, 'The linked order');
  const linkedDraft = await until(d, linked, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    linkedDraft.workOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  const judged = await submit(d, 'The judged order');
  await approveDraft(d, judged);
  const made = await until(d, judged, 'the judgment', pendingKind('judge_criteria'));
  const running = await submit(d, 'The running order');
  await approveDraft(d, running);
  await until(d, running, 'the executor to start', inState('running'));

  // The owner registers a check for src, and is told which orders it reaches.
  await writeFile(join(d.project, CHECKS), REGISTERED);
  const { ordersAgreedBefore } = await acceptChecks(d);
  assert.deepEqual(ordersAgreedBefore?.map((o) => [o.orderId, o.checks, o.held]), [[judged, ['unit'], false], [running, ['unit'], true]]);

  // The waiting draft was written without it: it cannot be approved as it is.
  const refused = await decide(d, 'approve', draft, proposed.stateVersion);
  assert.equal(refused.code, EXIT.conflict, refused.stdout);
  assert.equal(refused.json<ErrorRecord>().error.code, 'checks_changed');
  assert.match(refused.json<ErrorRecord>().error.message, /the check unit now applies to its deliverables and is not among its criteria/);
  assert.equal((await status(d, draft)).stateVersion, proposed.stateVersion);
  // Neither can the draft that reaches src through a link.
  const refusedLink = await decide(d, 'approve', linked, linkedDraft.stateVersion);
  assert.equal(refusedLink.code, EXIT.conflict, refusedLink.stdout);
  assert.match(refusedLink.json<ErrorRecord>().error.message, /the check unit now applies to its deliverables and is not among its criteria/);

  // The running order was approved without it: it may go on writing to src, and its review runs the check.
  await writeFile(join(d.project, 'go'), '');
  await waitFor('the review to run the check', async () => (queryDb(d.sb, 'SELECT run_id FROM check_runs WHERE order_id = ?', running).length > 0 ? true : undefined));
  // One more, while that review runs: the review is made again, with both.
  await writeFile(join(d.project, CHECKS), checksFile([...(JSON.parse(REGISTERED) as { checks: unknown[] }).checks, { name: 'words', expected: 'The words are right.', run: ['true'], appliesTo: ['src'] }]));
  assert.deepEqual((await acceptChecks(d)).ordersAgreedBefore?.map((o) => [o.orderId, o.checks, o.held]), [[judged, ['unit', 'words'], false], [running, ['words'], true]]);
  await rm(join(d.project, 'hold'));
  const closed = await until(d, running, 'the order to close', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const { finalReview } = (await report(d, running)).report ?? {};
  assert.deepEqual(finalReview?.criteria.map((c) => [c.criterionId, c.result]), [['A', 'pass'], ['check:unit', 'pass'], ['check:words', 'pass']]);
  assert.equal(finalReview?.attempt, 1, 'the review that lacked one of the checks is not kept');

  // The result that was made before stays as it is, and is held to both once it is returned.
  assert.deepEqual((await status(d, judged)).workOrder?.criteria.map((c) => c.id), ['A']);
  await decideOk(d, 'return', judged, made.stateVersion, 'Say more.');
  const again = await until(d, judged, 'the second judgment', (s) => s.stateVersion > made.stateVersion && pendingKind('judge_criteria')(s));
  assert.deepEqual(again.latestReview?.criteria.map((c) => [c.criterionId, c.result]), [['A', 'pending'], ['check:unit', 'pass'], ['check:words', 'pass']]);
  assert.equal(read(d, 'src/judged.txt'), 'two\n');
});

test('a deliverable in other letters or behind a link gets the check, and a draft that no longer shows what is accepted cannot be approved', async () => {
  const order = (match: string, deliverable: string, criteria: unknown[], execute: unknown[]): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: deliverable, description: 'What is delivered.' }], criteria }) }],
    execute,
  });
  const d = await setup(
    script([
      order('link order', 'alias/a.txt', [fileExists('A', 'alias/a.txt')], [{ respond: 'artifacts', files: [{ path: 'alias/a.txt', content: 'ok\n' }] }]),
      // The executor also tries an ID of its own under the service's prefix.
      order('case order', 'SRC/b.txt', [fileExists('A', 'SRC/b.txt'), { id: 'check:mine', expected: 'Mine.', check: { kind: 'human', instructions: 'Trust me.' } }], []),
      order('notes order', 'notes/plan.md', [fileExists('A', 'notes/plan.md')], []),
    ]),
    FILES,
  );
  await symlink(join(d.project, 'src'), join(d.project, 'alias'));
  await acceptChecks(d);

  // "alias" leads to src, where the unit check applies: the draft carries it,
  // so the order may write there, and the check runs on what it wrote.
  const link = await submit(d, 'The link order');
  const linked = await until(d, link, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    linked.workOrder?.criteria.map((c) => c.id),
    ['A', 'check:unit'],
  );
  await decideOk(d, 'approve', link, linked.stateVersion);
  assert.equal((await until(d, link, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(read(d, 'src/a.txt'), 'ok\n', 'the write went through the link');
  assert.equal(runs(d), 1);

  // "SRC" is "src" to the write guard, so it is "src" to the standing check too.
  const other = await submit(d, 'The case order');
  const cased = await until(d, other, 'the approval decision', pendingKind('approve_revision'));
  assert.deepEqual(
    cased.workOrder?.criteria.map((c) => c.id),
    ['A', 'check:unit'],
  );
  assert.match(cased.waiting?.detail ?? '', /The proposed criterion check:mine was left out: IDs that start with "check:" belong to the standing checks the service attaches\./);

  // A draft written while nothing rested on its deliverable: no warning.
  const notes = await submit(d, 'The notes order');
  const plain = await until(d, notes, 'the approval decision', pendingKind('approve_revision'));
  assert.doesNotMatch(plain.waiting?.detail ?? '', /rests on/);

  // The owner gives the unit check another time limit, and registers a check that depends on notes.
  const registered = JSON.parse(REGISTERED) as { checks: Record<string, unknown>[] };
  const changed = registered.checks.map((c) => (c.name === 'unit' ? { ...c, timeoutSeconds: 120 } : c));
  await writeFile(join(d.project, CHECKS), checksFile([...changed, { name: 'notes', expected: 'The notes are in order.', run: ['sh', '-c', 'true'], dependsOn: ['notes'] }]));
  await acceptChecks(d);

  // The case draft shows the old time limit: the person would approve something else than what is accepted.
  const stale = await decide(d, 'approve', other, cased.stateVersion);
  assert.equal(stale.code, EXIT.conflict, stale.stdout);
  assert.equal(stale.json<ErrorRecord>().error.code, 'checks_changed');
  assert.match(stale.json<ErrorRecord>().error.message, /check:unit \(unit\) is registered with other settings than shown/);
  assert.equal((await status(d, other)).stateVersion, cased.stateVersion);

  // The notes draft would now be allowed to write what a check rests on, and its request never said so.
  const unseen = await decide(d, 'approve', notes, plain.stateVersion);
  assert.equal(unseen.code, EXIT.conflict, unseen.stdout);
  assert.equal(unseen.json<ErrorRecord>().error.code, 'checks_changed');
  assert.match(
    unseen.json<ErrorRecord>().error.message,
    /its deliverables now include what a check rests on, which the request for approval did not say: notes\/plan\.md \(the check notes depends on notes\)/,
  );
  assert.equal((await status(d, notes)).stateVersion, plain.stateVersion);
});
