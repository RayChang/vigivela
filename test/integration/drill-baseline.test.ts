// The baseline: what the tool criteria of a revision say about the project
// before any work under it. A criterion that already passes cannot show that
// the work was done, and a deliverable no tool check reads gets no machine
// evidence at review. The person sees both before approving; the baseline is
// taken again at approval and kept in the report. It warns and never blocks.
import { afterEach, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, runCli, type Sandbox } from '../helpers/harness.ts';
import { decideOk, inState, pendingKind, proposal, report, script, setup, status, submit, until } from '../helpers/orders.ts';

afterEach(cleanup);

const GUIDE = 'house style: sentence case\n';

// Rewrite stored records the way a build without the baseline wrote them.
function rewrite(sb: Sandbox, sql: string, orderId: string): void {
  const db = new Database(sb.dbPath);
  try {
    db.run('PRAGMA busy_timeout = 5000');
    assert.equal(db.query(sql).run(orderId).changes, 1);
  } finally {
    db.close();
  }
}

test('before approval the status names the criteria that already pass and the deliverables no tool check reads; the report keeps the baseline', async () => {
  const d = await setup(
    script([
      {
        match: 'release note',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [
                { path: 'note.md', description: 'The release note.' },
                { path: 'appendix.md', description: 'Background, judged by the person only.' },
                { path: 'docs', description: 'The published pages.' },
              ],
              criteria: [
                { id: 'A', expected: 'note.md exists', check: { kind: 'tool', tool: 'file_exists', path: 'note.md' } },
                { id: 'G', expected: 'the style guide asks for sentence case', check: { kind: 'tool', tool: 'text_contains', path: 'guide.md', text: 'sentence case' } },
                { id: 'P', expected: 'the page is published', check: { kind: 'tool', tool: 'file_exists', path: 'docs/index.md' } },
                { id: 'B', expected: 'reads well', check: { kind: 'human', instructions: 'Read note.md; is the tone right?' } },
              ],
            }),
          },
        ],
        execute: [
          {
            respond: 'artifacts',
            files: [
              { path: 'note.md', content: 'v1 is out.\n' },
              { path: 'appendix.md', content: 'background\n' },
              { path: 'docs/index.md', content: '# v1\n' },
            ],
          },
        ],
      },
    ]),
    { 'guide.md': GUIDE },
  );
  const orderId = await submit(d, 'Write the release note');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));

  const baseline = proposed.workOrder?.baseline;
  assert.ok(baseline, 'the draft carries a baseline');
  assert.deepEqual(Object.keys(baseline).sort(), ['alreadyPassing', 'checkedAt', 'criteria', 'uncheckedDeliverables']);
  assert.deepEqual(
    baseline.criteria.map((c) => [c.criterionId, c.result, c.evidence?.testedDigest ?? null]),
    [
      ['A', 'fail', null],
      ['G', 'pass', digestOf(GUIDE)],
      ['P', 'fail', null],
    ],
    'one result per tool criterion; the human criterion is not listed',
  );
  assert.deepEqual(baseline.alreadyPassing, ['G']);
  // docs is read through docs/index.md; nothing reads appendix.md.
  assert.deepEqual(baseline.uncheckedDeliverables, ['appendix.md']);
  assert.equal(proposed.waiting?.cause, 'approval_pending');
  assert.match(proposed.waiting?.detail ?? '', /needs approval before work starts\. Already passing now: G\. No tool check reads: appendix\.md\.$/);

  const plain = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(plain.stdout, /baseline: +A fail, G pass \(already true\), P fail; no tool check reads appendix\.md/);

  // The warnings do not block: the order runs and closes as usual.
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const judging = await until(d, orderId, 'a judgment request', pendingKind('judge_criteria'));
  await decideOk(d, 'approve', orderId, judging.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.deepEqual(closed.workOrder?.baseline?.alreadyPassing, ['G']);

  const view = await report(d, orderId);
  assert.deepEqual(view.report?.baseline, closed.workOrder?.baseline, 'the report carries the baseline of the delivered revision');
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /baseline: +A fail, G pass \(already true\), P fail; no tool check reads appendix\.md/);
});

test('when every tool criterion already passes, the person is told before approving and the report says so', async () => {
  const d = await setup(
    script([
      {
        match: 'result file',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        // The executor does nothing; the only criterion was true all along.
        execute: [{ respond: 'artifacts', files: [] }],
      },
    ]),
    { 'result.txt': 'left over from last week\n' },
  );
  const orderId = await submit(d, 'Write the result file');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  assert.deepEqual(proposed.workOrder?.baseline?.alreadyPassing, ['A']);
  assert.deepEqual(proposed.workOrder?.baseline?.uncheckedDeliverables, []);
  assert.match(proposed.waiting?.detail ?? '', /Every tool criterion already passes now \(A\), so the tool checks will not show whether the work was done\.$/);

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded', 'a warning, not a refusal');
  const view = await report(d, orderId);
  assert.deepEqual(view.report?.baseline?.alreadyPassing, ['A']);
  assert.deepEqual(view.report?.artifacts, []);
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(human.stdout, /baseline: +A pass \(already true\); every tool criterion already passed/);
});

test('the baseline is taken again at approval and binds the bytes that were there then', async () => {
  const HAND = 'written by hand while the order waited\n';
  const PUBLISHED = 'written by the executor\n';
  const d = await setup(
    script([
      {
        match: 'result file',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: PUBLISHED }] }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the result file');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  assert.deepEqual(proposed.workOrder?.baseline?.alreadyPassing, []);
  assert.match(proposed.waiting?.detail ?? '', /needs approval before work starts\.$/, 'nothing to warn about yet');

  await writeFile(join(d.project, 'result.txt'), HAND);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  const kept = closed.workOrder?.baseline;
  assert.deepEqual(kept?.alreadyPassing, ['A']);
  assert.equal(kept?.criteria[0]?.evidence?.testedDigest, digestOf(HAND), 'the baseline read the file as it was at approval');
  assert.ok((kept?.checkedAt ?? '') > (proposed.workOrder?.baseline?.checkedAt ?? ''), 'taken again, later');

  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.baseline, kept);
  assert.equal(r?.finalReview?.criteria[0]?.evidence?.testedDigest, digestOf(PUBLISHED), 'the review read the delivered file');
});

test('a proposed change shows the baseline of the proposed draft, and approving it keeps that baseline for the new revision', async () => {
  const A = { id: 'A', expected: 'notes.txt lists the items', check: { kind: 'tool', tool: 'text_contains', path: 'notes.txt', text: 'items:' } };
  const B = { id: 'B', expected: 'notes.txt starts with a title', check: { kind: 'tool', tool: 'text_contains', path: 'notes.txt', text: '# Notes' } };
  const deliverables = [{ path: 'notes.txt', description: 'The notes.' }];
  const d = await setup(
    script([
      {
        match: 'notes file',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables, criteria: [A] }) }],
        execute: [
          {
            when: { revision: 1 },
            then: { respond: 'change', reason: 'The notes need a title line.', proposal: proposal({ deliverables, criteria: [A, B] }) },
            else: { respond: 'artifacts', files: [{ path: 'notes.txt', content: '# Notes\nitems: 3\n' }] },
          },
        ],
      },
    ]),
    { 'notes.txt': '# Notes\n' },
  );
  const orderId = await submit(d, 'Write the notes file');
  const proposed = await until(d, orderId, 'the first approval', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  const asked = await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  assert.deepEqual(asked.workOrder?.baseline?.alreadyPassing, [], 'revision 1 keeps its own baseline');
  assert.deepEqual(
    asked.proposedWorkOrder?.baseline?.criteria.map((c) => [c.criterionId, c.result]),
    [
      ['A', 'fail'],
      ['B', 'pass'],
    ],
  );
  assert.deepEqual(asked.proposedWorkOrder?.baseline?.alreadyPassing, ['B']);
  assert.match(asked.waiting?.detail ?? '', /Revision 1 stays in force until a decision\. Already passing now: B\.$/);
  const plain = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(plain.stdout, /baseline: +A fail\n/, 'the baseline of the revision in force');
  assert.match(plain.stdout, /proposed: +revision 2 baseline: A fail, B pass \(already true\)/, 'the baseline of the proposed revision');

  await decideOk(d, 'approve', orderId, asked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.revision, 2);
  const r = (await report(d, orderId)).report;
  assert.equal(r?.revision, 2);
  assert.deepEqual(r?.baseline?.alreadyPassing, ['B']);
});

test('a criterion that cannot be checked is named before approval', async () => {
  const d = await setup(
    script([
      {
        match: 'linked file',
        intake: [
          {
            respond: 'proposal',
            proposal: proposal({
              deliverables: [{ path: 'out/result.txt', description: 'The result.' }],
              criteria: [{ id: 'A', expected: 'out/result.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'out/result.txt' } }],
            }),
          },
        ],
        execute: [],
      },
    ]),
  );
  // A directory link that leads outside the project: the check may not follow it.
  await mkdir(join(d.sb.base, 'elsewhere'));
  await symlink(join(d.sb.base, 'elsewhere'), join(d.project, 'out'));
  const orderId = await submit(d, 'Check the linked file');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  assert.deepEqual(
    proposed.workOrder?.baseline?.criteria.map((c) => [c.criterionId, c.result]),
    [['A', 'unverified']],
  );
  assert.deepEqual(proposed.workOrder?.baseline?.alreadyPassing, []);
  assert.match(proposed.waiting?.detail ?? '', /Cannot be checked as written: A \(.+\)\.$/);
  const plain = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(plain.stdout, /baseline: +A unverified/);
});

test('records written before the baseline existed read with a null baseline', async () => {
  const d = await setup(
    script([
      {
        match: 'result file',
        intake: [{ respond: 'proposal', proposal: proposal() }],
        execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
      },
    ]),
  );
  const orderId = await submit(d, 'Write the result file');
  const proposed = await until(d, orderId, 'approval', pendingKind('approve_revision'));
  assert.ok(proposed.workOrder?.baseline);

  rewrite(d.sb, "UPDATE order_revisions SET work_order = json_remove(work_order, '$.baseline') WHERE order_id = ?", orderId);
  const old = await status(d, orderId);
  assert.equal(old.workOrder?.baseline, null, 'the field is present and null');
  const plain = await runCli(d.sb, d.project, ['status', orderId]);
  assert.equal(plain.code, 0, plain.stderr);
  assert.doesNotMatch(plain.stdout, /baseline:/);

  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  rewrite(d.sb, "UPDATE reports SET report = json_remove(report, '$.baseline') WHERE order_id = ?", orderId);
  const view = await report(d, orderId);
  assert.equal(view.report?.outcome, 'succeeded');
  assert.equal(view.report?.baseline, null, 'the field is present and null');
  const human = await runCli(d.sb, d.project, ['report', orderId]);
  assert.equal(human.code, 0, human.stderr);
  assert.doesNotMatch(human.stdout, /baseline:/);
});
