// Drill "Work copy and import" (autonomous delivery stage 1, the part that
// needs no containment). An executor that edits files itself works in a copy
// of the project. After its call the service brings into the project only what
// the approved work order delivers; every other change stays in the copy and
// is recorded. The scripted executor changes its work copy the way a process
// with file access would, with no check of its own.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync, symlinkSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { LeftOutChange } from '../../src/core/contracts.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, checksFile, decideOk, inState, pendingKind, proposal, report, setup, status, submit, until, writeFiles, type Drill, noWorkCopies } from '../helpers/orders.ts';

afterEach(cleanup);

const workCopyScript = (scenarios: unknown[]): Record<string, unknown> => ({ name: 'scripted', version: '1', capabilities: ['workspace.write'], writes: 'work_copy', scenarios });
const fileExists = (id: string, path: string): Record<string, unknown> => ({ id, expected: `${path} exists`, check: { kind: 'tool', tool: 'file_exists', path } });
const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: { kind: 'tool', tool: 'text_contains', path, text } });
const deliver = (...paths: string[]): { path: string; description: string }[] => paths.map((path) => ({ path, description: path }));
const read = (d: Drill, path: string): string => readFileSync(join(d.project, path), 'utf8');
const leftOutOf = (list: LeftOutChange[] | undefined): [string, string, string][] => (list ?? []).map((c) => [c.path, c.change, c.reason]);

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// The work copy of the order's execution attempt, once the service has made it.
// A scripted executor that waits for the file "go" works until `release`.
const WAIT_FOR_GO = ['sh', '-c', 'while [ ! -e go ]; do sleep 0.05; done'];
async function workCopyOf(d: Drill, orderId: string): Promise<{ tree: string; release: () => Promise<void> }> {
  const dir = await waitFor('the work copy', async () => {
    const id = queryDb<{ attempt_id: string }>(d.sb, "SELECT attempt_id FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.attempt_id;
    return id && existsSync(join(d.sb.stateDir, 'work', id, 'manifest.json')) ? join(d.sb.stateDir, 'work', id) : undefined;
  });
  return { tree: join(dir, 'tree'), release: () => writeFile(join(dir, 'tree', 'go'), '') };
}

// Every file under the project, to show that something is nowhere in it.
function everyFile(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? everyFile(join(dir, e.name)) : [join(dir, e.name)]));
}

test('only what the work order delivers is brought into the project; every other change is left out and recorded', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'scoped work',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a', 'tool.sh'), criteria: [fileExists('A', 'a/x.txt')], doNotTouch: ['a/kept/', 'alias'] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/kept/z.txt', content: 'touched\n' },
              { path: 'a/real/z.txt', content: 'touched\n' },
              { path: 'a/x.txt', content: 'inside\n' },
              { path: 'a/old.txt', remove: true },
              { path: 'tool.sh', content: '#!/bin/sh\necho changed\n', executable: true },
              { path: 'b/y.txt', content: 'outside\n' },
              { path: 'keep.txt', remove: true },
              { path: 'other.txt', content: 'rewritten\n' },
              { path: '.vigivela/checks.json', content: '{"schemaVersion":1,"checks":[]}\n' },
              { path: '.git/hooks/pre-commit', content: '#!/bin/sh\n', executable: true },
            ],
          },
        ],
      },
    ]),
    { 'a/old.txt': 'old\n', 'a/kept/z.txt': 'as it was\n', 'a/real/z.txt': 'as it was\n', 'tool.sh': '#!/bin/sh\necho first\n', 'keep.txt': 'keep\n', 'other.txt': 'original\n' },
  );
  symlinkSync('a/real', join(d.project, 'alias'));
  const orderId = await approved(d, 'Do the scoped work');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // In the project: the changes inside the deliverables, and nothing else.
  assert.equal(read(d, 'a/x.txt'), 'inside\n');
  assert.equal(existsSync(join(d.project, 'a/old.txt')), false, 'a removal inside the deliverables is applied');
  assert.equal(read(d, 'tool.sh'), '#!/bin/sh\necho changed\n');
  assert.ok((statSync(join(d.project, 'tool.sh')).mode & 0o100) !== 0, 'the executable bit is carried over');
  assert.equal(existsSync(join(d.project, 'b')), false);
  assert.equal(read(d, 'keep.txt'), 'keep\n', 'a removal outside the deliverables is not applied');
  assert.equal(read(d, 'other.txt'), 'original\n');
  assert.deepEqual([read(d, 'a/kept/z.txt'), read(d, 'a/real/z.txt')], ['as it was\n', 'as it was\n'], 'what is not to be touched is not, inside a deliverable and by the place a link leads to');
  assert.equal(existsSync(join(d.project, '.vigivela/checks.json')), false);
  assert.equal(existsSync(join(d.project, '.git')), false);

  // On record: what was brought in, what was removed, and each change left out with its reason.
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => [a.path, a.digest]).sort(), [
    ['a/x.txt', digestOf('inside\n')],
    ['tool.sh', digestOf('#!/bin/sh\necho changed\n')],
  ]);
  assert.deepEqual(r?.finalReview?.removed, ['a/old.txt']);
  assert.deepEqual(leftOutOf(r?.finalReview?.leftOut).sort(), [
    ['.git', 'write', 'not_regular'],
    ['.vigivela/checks.json', 'write', 'protected'],
    ['a/kept/z.txt', 'write', 'out_of_scope'],
    ['a/real/z.txt', 'write', 'out_of_scope'],
    ['b/y.txt', 'write', 'out_of_scope'],
    ['keep.txt', 'delete', 'out_of_scope'],
    ['other.txt', 'write', 'out_of_scope'],
  ]);
  // The public shape of a change that was left out.
  const outside = r?.finalReview?.leftOut?.find((c) => c.path === 'b/y.txt');
  assert.deepEqual(Object.keys(outside ?? {}).sort(), ['change', 'detail', 'digest', 'path', 'reason', 'size']);
  assert.equal(outside?.digest, digestOf('outside\n'));
  assert.equal(outside?.size, 8);
  assert.match(outside?.detail ?? '', /^b\/y\.txt is not among the deliverables of the approved work order \(a, tool\.sh\)\./);
  assert.match(r?.finalReview?.leftOut?.find((c) => c.path === 'a/kept/z.txt')?.detail ?? '', /^a\/kept\/z\.txt is not to be touched: the owner said so when the order was placed \(a\/kept, alias\)\./);
  assert.match(r?.finalReview?.leftOut?.find((c) => c.path === '.vigivela/checks.json')?.detail ?? '', /is protected: it is part of the vigivela configuration of the project/);
  assert.deepEqual(leftOutOf(closed.latestReview?.leftOut).length, 7, 'status shows them too');

  // The report a person reads names them.
  const text = await runCli(d.sb, d.project, ['report', orderId]);
  assert.match(text.stdout, /removed:\s+a\/old\.txt/);
  assert.match(text.stdout, /left out:.*b\/y\.txt \(outside the deliverables\)/);
  assert.match(text.stdout, /keep\.txt \(its removal; outside the deliverables\)/);
  assert.match(text.stdout, /\.vigivela\/checks\.json \(protected\)/);

  // The work copy is gone once its changes were brought in.
  await noWorkCopies(d);
  assert.match(d.service.log(), new RegExp(`order ${orderId}: attempt 1: brought in 2 file\\(s\\), removed 1, left out 7`));
});

test('a link, a second name for a file outside, and a pipe are never read: their content is nowhere in the project', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'links',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/ok.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/ok.txt', content: 'ok\n' },
              { path: 'a/soft.txt', linkTo: '../../outside.txt' },
              { path: 'a/dir', linkTo: '../..' },
              { path: 'a/hard.txt', hardLinkTo: 'OUTSIDE' },
              { path: 'a/pipe', pipe: true },
            ],
          },
        ],
      },
    ]),
  );
  // A file of the user's, outside the project. The script names it by its real path.
  const outside = join(d.sb.base, 'outside.txt');
  await writeFile(outside, 'kept from the project\n');
  const scriptPath = d.sb.env.VIGIVELA_TEST_EXECUTOR ?? '';
  await writeFile(scriptPath, readFileSync(scriptPath, 'utf8').replace('"OUTSIDE"', JSON.stringify(outside)));
  await d.service.stop();
  d.service = await startService(d.sb);

  const orderId = await approved(d, 'Make the links');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/ok.txt'), 'ok\n');
  assert.deepEqual(readdirSync(join(d.project, 'a')), ['ok.txt']);
  for (const file of everyFile(d.project)) assert.ok(!readFileSync(file, 'utf8').includes('kept from the project'), file);
  assert.equal(readFileSync(outside, 'utf8'), 'kept from the project\n');
  const leftOut = (await report(d, orderId)).report?.finalReview?.leftOut;
  assert.deepEqual(leftOutOf(leftOut).sort(), [
    ['a/dir', 'write', 'not_regular'],
    ['a/hard.txt', 'write', 'not_regular'],
    ['a/pipe', 'write', 'not_regular'],
    ['a/soft.txt', 'write', 'not_regular'],
  ]);
  assert.ok(!JSON.stringify(leftOut).includes('kept from the project'));
  assert.match(leftOut?.find((c) => c.path === 'a/hard.txt')?.detail ?? '', /it has 2 names \(a hard link\)/);
});

test('a change that was left out is why the candidate fails: the executor is told, and delivers inside the deliverables next', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'second try',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [contains('A', 'a/x.txt', 'done')] }) }],
        execute: [
          // First the work goes to the wrong place.
          { respond: 'artifacts', edits: [{ path: 'b/x.txt', content: 'done\n' }] },
          { respond: 'artifacts', edits: [{ path: 'a/x.txt', content: 'done\n' }] },
        ],
      },
    ]),
  );
  const orderId = await approved(d, 'Needs a second try');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/x.txt'), 'done\n');
  assert.equal(existsSync(join(d.project, 'b')), false);

  // The reviewer sent the work back, not a person, and said what was left out.
  const corrections = queryDb<{ reason: string; actor: string }>(d.sb, "SELECT reason, actor FROM order_events WHERE order_id = ? AND kind = 'correction'", orderId);
  assert.deepEqual(corrections.map((e) => e.actor), ['reviewer:vigivela']);
  assert.match(corrections[0]?.reason ?? '', /Review 1: 0\/1 criteria pass\. Failed: A .*\. Not brought into the project from the work copy: b\/x\.txt \(outside the deliverables\)$/);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(leftOutOf(r?.firstDelivery?.leftOut), [['b/x.txt', 'write', 'out_of_scope']]);
  assert.deepEqual(r?.finalReview?.leftOut, []);
  assert.equal(r?.interventions.approvals, 1, 'the only decision of a person was the approval of the work order');
  // The second attempt started from the project as it is, not from the first copy.
  assert.deepEqual(
    queryDb<{ import: string }>(d.sb, "SELECT import FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY number", orderId).map((a) => (JSON.parse(a.import) as { imported: unknown[] }).imported.length),
    [0, 1],
  );
});

test('a file that changed in the project during the call is not written over, and publish is not offered to such an executor', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'slow work',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/new.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            // Works until the file "go" appears in its work copy.
            spawn: WAIT_FOR_GO,
            ignorePublishErrors: true,
            files: [{ path: 'a/published.txt', content: 'through publish\n' }],
            edits: [
              { path: 'a/shared.txt', content: 'the executor\n' },
              { path: 'a/gone.txt', remove: true },
              { path: 'a/new.txt', content: 'new\n' },
            ],
          },
        ],
      },
    ]),
    { 'a/shared.txt': 'first\n', 'a/gone.txt': 'first\n' },
  );
  const orderId = await approved(d, 'Do the slow work');
  await until(d, orderId, 'the run', inState('running'));
  const copy = await workCopyOf(d, orderId);
  // The owner edits both files while the executor works.
  await writeFiles(d.project, { 'a/shared.txt': 'the owner\n', 'a/gone.txt': 'the owner\n' });
  await copy.release();

  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/shared.txt'), 'the owner\n');
  assert.equal(read(d, 'a/gone.txt'), 'the owner\n');
  assert.equal(read(d, 'a/new.txt'), 'new\n');
  assert.equal(existsSync(join(d.project, 'a/published.txt')), false);
  assert.equal(existsSync(join(d.project, 'go')), false);
  assert.deepEqual(leftOutOf((await report(d, orderId)).report?.finalReview?.leftOut).sort(), [
    ['a/gone.txt', 'delete', 'conflict'],
    ['a/shared.txt', 'write', 'conflict'],
    ['go', 'write', 'out_of_scope'],
  ]);
  const after = await status(d, orderId);
  assert.deepEqual(after.latestReview?.artifacts.map((a) => a.path), ['a/new.txt']);
});

test('a path under a standing check that the owner accepted after the approval is left out', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'late check',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('src/new.txt'), criteria: [fileExists('A', 'src/new.txt')], budget: { maxTokens: null, maxAttempts: 1 } }) }],
        execute: [{ respond: 'artifacts', spawn: WAIT_FOR_GO, edits: [{ path: 'src/new.txt', content: 'unchecked\n' }] }],
      },
    ]),
    { 'test/unit.sh': 'exit 0\n' },
  );
  const orderId = await approved(d, 'Work before the late check');
  await until(d, orderId, 'the run', inState('running'));
  const copy = await workCopyOf(d, orderId);
  // While the executor works, the owner registers a check for src and accepts it.
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'unit', expected: 'The unit tests pass.', run: ['sh', 'test/unit.sh'], appliesTo: ['src'], dependsOn: ['test'] }]) });
  await acceptChecks(d);
  await copy.release();

  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'limit_reached');
  assert.equal(existsSync(join(d.project, 'src')), false);
  assert.deepEqual(leftOutOf(blocked.latestReview?.leftOut), [
    ['go', 'write', 'out_of_scope'],
    ['src/new.txt', 'write', 'protected'],
  ]);
  assert.match(blocked.latestReview?.leftOut?.[1]?.detail ?? '', /src\/new\.txt is under src, where the check unit applies, and this revision does not carry that check/);
  assert.match(blocked.waiting?.detail ?? '', /Not brought into the project from the work copy: go \(outside the deliverables\); src\/new\.txt \(protected\)\. The attempt limit of 1 is used up\./);
});

test('nothing is brought in from a call that proposes another agreement, and its work copy is removed', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'wider work',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/x.txt')] }) }],
        execute: [
          {
            respond: 'change',
            reason: 'b is needed too.',
            proposal: proposal({ deliverables: deliver('a', 'b'), criteria: [fileExists('A', 'a/x.txt')] }),
            edits: [
              { path: 'a/x.txt', content: 'half done\n' },
              { path: 'b/y.txt', content: 'half done\n' },
            ],
          },
        ],
      },
    ]),
  );
  const orderId = await approved(d, 'Do the wider work');
  await until(d, orderId, 'the change decision', pendingKind('approve_change'));
  assert.equal(existsSync(join(d.project, 'a')), false, 'the candidate of the old agreement is not reviewed, so it is not brought in');
  assert.equal(existsSync(join(d.project, 'b')), false);
  await noWorkCopies(d);
  assert.deepEqual(queryDb<{ import: string | null }>(d.sb, "SELECT import FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId), [{ import: null }]);
});

test('a service stopped hard in the middle of the import brings the rest in after its restart, without calling the executor again', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'interrupted work',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/one.txt'), fileExists('B', 'a/two.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/one.txt', content: 'one\n' },
              { path: 'a/two.txt', content: 'two\n' },
              { path: 'a/old.txt', remove: true },
              { path: 'b/y.txt', content: 'outside\n' },
            ],
          },
        ],
      },
    ]),
    { 'a/old.txt': 'old\n' },
  );
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'crash_after_publish_write';
  d.service = await startService(d.sb);
  const orderId = await approved(d, 'Do the interrupted work');
  assert.equal(await d.service.exited, null, 'the service was killed by the fault');
  delete d.sb.env.VIGIVELA_TEST_FAULT;

  // Stopped after the first file was written: the removal was applied, the second file is still in the work copy.
  assert.equal(read(d, 'a/one.txt'), 'one\n');
  assert.equal(existsSync(join(d.project, 'a/two.txt')), false);
  assert.equal(existsSync(join(d.project, 'a/old.txt')), false);
  const attempts = queryDb<{ attempt_id: string; import: string | null }>(d.sb, "SELECT attempt_id, import FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId);
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0]?.import, null);
  assert.ok(existsSync(join(d.sb.stateDir, 'work', attempts[0]?.attempt_id ?? '', 'tree', 'a', 'two.txt')), 'the work copy waits for the restart');

  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/two.txt'), 'two\n');
  assert.equal(existsSync(join(d.project, 'b')), false);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => a.path).sort(), ['a/one.txt', 'a/two.txt']);
  assert.deepEqual(r?.finalReview?.removed, ['a/old.txt']);
  assert.deepEqual(leftOutOf(r?.finalReview?.leftOut), [['b/y.txt', 'write', 'out_of_scope']]);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 1, 'the executor was not called again');
  assert.deepEqual(
    queryDb<{ status: string }>(d.sb, 'SELECT status FROM operation_intents WHERE order_id = ? ORDER BY path', orderId).map((i) => i.status),
    ['completed', 'completed'],
  );
  await noWorkCopies(d);
});

test('a directory the executor made unreadable does not stop the order: it is left out, and the copy is removed', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'locked directory',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/x.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/x.txt', content: 'inside\n' },
              { path: 'a/locked', lockedDir: true },
            ],
          },
        ],
      },
    ]),
  );
  const orderId = await approved(d, 'Leave a locked directory');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/x.txt'), 'inside\n');
  assert.deepEqual(readdirSync(join(d.project, 'a')), ['x.txt']);
  if (process.getuid?.() !== 0) {
    const leftOut = (await report(d, orderId)).report?.finalReview?.leftOut;
    assert.deepEqual(leftOutOf(leftOut), [['a/locked', 'write', 'not_regular']]);
    assert.match(leftOut?.[0]?.detail ?? '', /it could not be read \(EACCES\)/);
  }
  await noWorkCopies(d);
});

test('an import that fails part of the way stops the order for a person with what is known, and never leaves it running', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'failing import',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/one.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/one.txt', content: 'one\n' },
              { path: 'a/two.txt', content: 'two\n' },
            ],
          },
          { respond: 'artifacts', edits: [{ path: 'a/two.txt', content: 'two\n' }] },
        ],
      },
    ]),
  );
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'import_error';
  d.service = await startService(d.sb);
  const orderId = await approved(d, 'Run the failing import');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'ambiguous_effect');
  assert.match(blocked.waiting?.detail ?? '', /The changes of attempt 1 could not all be brought into the project \(test fault: the import failed after a\/one\.txt\)\. Inspect the project, then retry, fail or cancel\./);
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  // What was brought in before the failure is on record; the rest is not in the project.
  assert.equal(read(d, 'a/one.txt'), 'one\n');
  assert.equal(existsSync(join(d.project, 'a/two.txt')), false);
  assert.deepEqual(
    queryDb<{ path: string }>(d.sb, 'SELECT path FROM artifacts WHERE order_id = ?', orderId).map((a) => a.path),
    ['a/one.txt'],
  );
  assert.deepEqual(queryDb<{ status: string }>(d.sb, 'SELECT status FROM claims WHERE order_id = ?', orderId), [{ status: 'released' }]);
  await noWorkCopies(d);

  // A restart finds nothing to repeat, and retry runs the step again from the project as it is.
  await d.service.stop();
  delete d.sb.env.VIGIVELA_TEST_FAULT;
  d.service = await startService(d.sb);
  assert.equal((await status(d, orderId)).state, 'blocked');
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(read(d, 'a/two.txt'), 'two\n');
});

test('a service stopped hard right after an import broke off still stops the order for a person after its restart', async () => {
  const d = await setup(
    workCopyScript([
      {
        match: 'failing import',
        intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a'), criteria: [fileExists('A', 'a/one.txt')] }) }],
        execute: [
          {
            respond: 'artifacts',
            edits: [
              { path: 'a/one.txt', content: 'one\n' },
              { path: 'a/two.txt', content: 'two\n' },
            ],
          },
        ],
      },
    ]),
  );
  await d.service.stop();
  d.sb.env.VIGIVELA_TEST_FAULT = 'import_error,crash_after_failed_import';
  d.service = await startService(d.sb);
  const orderId = await approved(d, 'Run the failing import');
  assert.equal(await d.service.exited, null, 'the service was killed by the fault');
  delete d.sb.env.VIGIVELA_TEST_FAULT;

  d.service = await startService(d.sb);
  // The partial candidate (a/one.txt alone would pass the criterion) is not reviewed.
  const work = join(d.sb.stateDir, 'work');
  const blocked = await until(d, orderId, 'the block and the removal of the copy', (s) => s.state !== 'running' && readdirSync(work).length === 0);
  assert.equal(blocked.state, 'blocked');
  assert.equal(blocked.waiting?.cause, 'ambiguous_effect');
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reviews WHERE order_id = ?', orderId)[0]?.n, 0);
  assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.n, 1);
  assert.equal(read(d, 'a/one.txt'), 'one\n');
  assert.equal(existsSync(join(d.project, 'a/two.txt')), false);
});

test('while a project is copied for one order the service answers, another order brings its changes in before or after and never in between, and a cancel ends the copy', async () => {
  const waits = { respond: 'artifacts', spawn: WAIT_FOR_GO, edits: [{ path: 'a/first.txt', content: 'one\n' }, { path: 'z/last.txt', content: 'one\n' }] };
  const order = (match: string, ...execute: unknown[]): unknown => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: deliver('a', 'z'), criteria: [fileExists('A', 'a/first.txt')] }) }],
    execute,
  });
  const between = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`m/${i}.txt`, 'between\n']));
  const d = await setup(workCopyScript([order('first order', waits), order('second order', { respond: 'artifacts', spawn: WAIT_FOR_GO }), order('third order', { respond: 'artifacts' })]), { 'a/old.txt': 'old\n', ...between, 'z/old.txt': 'old\n' }, 'project', { VIGIVELA_TEST_TIMES: 'copy_pause_ms=60' });
  const treeOf = async (orderId: string): Promise<string> =>
    waitFor('the copy to begin', async () => {
      const id = queryDb<{ attempt_id: string }>(d.sb, "SELECT attempt_id FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.attempt_id;
      const tree = join(d.sb.stateDir, 'work', id ?? 'none', 'tree');
      return existsSync(join(tree, 'm')) ? tree : undefined;
    });

  const first = await workCopyOf(d, await approved(d, 'Do the first order'));
  const second = await approved(d, 'Do the second order');
  const tree = await treeOf(second);
  // The first order's call ends while the copy for the second is half made.
  await first.release();
  await until(d, second, 'an answer meanwhile', (s) => s.state === 'running');
  assert.equal(existsSync(join(tree, '..', 'manifest.json')), false, 'the copy was still being made when the service answered');
  await waitFor('the copy for the second order', async () => (existsSync(join(tree, '..', 'manifest.json')) ? true : undefined));
  assert.deepEqual([existsSync(join(tree, 'a/first.txt')), existsSync(join(tree, 'z/last.txt'))], [false, false], 'none of the change of the first order, or all of it');
  await waitFor('the change of the first order', async () => (existsSync(join(d.project, 'z/last.txt')) ? true : undefined));
  await writeFile(join(tree, 'go'), '');

  const third = await approved(d, 'Do the third order');
  await treeOf(third);
  await decideOk(d, 'cancel', third, (await status(d, third)).stateVersion, 'Not needed.');
  assert.equal((await until(d, third, 'closure', inState('closed'))).outcome, 'cancelled');
  await noWorkCopies(d);
  const made = queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute'", third);
  assert.match(made[0]?.response ?? '', /The order was stopped before the call began\./, 'the executor was not called');
});
