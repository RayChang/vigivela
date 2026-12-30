// Drill "A check that runs a command". The project owner registers commands in
// .vigivela/checks.json and accepts the file by its digest; an executor can
// only name a registered check. The service runs the accepted command once per
// review, without a shell, in the project root, with an environment that holds
// none of its own variables, and the exit status is the result.
import { Database } from 'bun:sqlite';
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CheckEvidence, ChecksView, CommandCheck, ErrorRecord } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, hasScript, isAlive, queryDb, runCli, runInTerminal, startService, waitFor } from '../helpers/harness.ts';
import {
  acceptChecks,
  checks,
  checksFile,
  decide,
  decideOk,
  inState,
  pendingKind,
  proposal,
  report,
  script,
  setup as wallOnSetup,
  status,
  submit,
  until,
  writeFiles,
  type Drill,
} from '../helpers/orders.ts';

// These drills run with the wall turned off (VIGIVELA_WALL=off). Their
// witness of whether and how often a command ran is a file the command writes
// into the project, which is independent of what the service records; behind
// the wall a check cannot write there. The same service code decides what
// runs in both modes. drill-walls.test.ts covers check commands behind the wall.
const setup: typeof wallOnSetup = (executorScript, files, name, env) => wallOnSetup(executorScript, files, name, { VIGIVELA_WALL: 'off', ...env });

afterEach(cleanup);

const CHECKS = '.vigivela/checks.json';

// A criterion that names a registered check, as an executor proposes it.
const named = (id: string, name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  id,
  expected: `the check ${name} passes`,
  check: { kind: 'command', name, ...extra },
});

const lines = (path: string): string[] => (existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter((l) => l !== '') : []);

async function pidFrom(path: string): Promise<number> {
  return waitFor(`a PID in ${path}`, async () => {
    const text = existsSync(path) ? readFileSync(path, 'utf8').trim() : '';
    return text === '' ? undefined : Number(text);
  });
}

function runsOf(d: Drill, orderId: string): { criterion_id: string; check_name: string; outcome: string | null; ended_at: string | null }[] {
  return queryDb(d.sb, 'SELECT criterion_id, check_name, outcome, ended_at FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId);
}

const reviewCount = (d: Drill, orderId: string): number => queryDb<{ n: number }>(d.sb, 'SELECT count(*) AS n FROM reviews WHERE order_id = ?', orderId)[0]?.n ?? -1;

// One order whose single deliverable is report.txt, checked by file A and by the named checks.
function reportScenario(match: string, names: string[], contents: string[], budget = { maxTokens: null, maxAttempts: 3 }): Record<string, unknown> {
  const p = proposal({
    deliverables: [{ path: 'report.txt', description: 'The count.' }],
    criteria: [{ id: 'A', expected: 'report.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'report.txt' } }, ...names.map((n, i) => named(`T${i + 1}`, n))],
    budget,
  });
  return {
    match,
    intake: [
      { respond: 'proposal', proposal: p },
      { respond: 'proposal', proposal: p },
    ],
    execute: contents.map((content) => ({ respond: 'artifacts', files: [{ path: 'report.txt', content }] })),
  };
}

// What came of trying the commands of a project, as `vigivela checks find` keeps it.
function keepTryIn(d: Drill, ...results: unknown[]): void {
  const db = new Database(d.sb.dbPath);
  db.query("INSERT INTO project_check_tries (try_id, project_id, started_at, ended_at, problem, results) SELECT 'try_1', project_id, '2026-12-30T10:00:00.000Z', '2026-12-30T10:10:00.000Z', NULL, ? FROM projects").run(JSON.stringify(results));
  db.close();
}

const NOT_COVERED = 'Says nothing about how the report looks.';

async function approveDraft(d: Drill, orderId: string): Promise<void> {
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
}

test('a registered check decides by its exit status: failing sends the work back with the output, passing closes the order', async () => {
  const totalSh = 'echo run >> .runs\nif grep -q "total: 3" report.txt; then echo "the total is 3"; else echo "expected total: 3" >&2; exit 1; fi\n';
  const d = await setup(script([reportScenario('count report', ['total'], ['total: 2\n', 'total: 3\n'])]), {
    [CHECKS]: checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', 'tools/total.sh'], dependsOn: ['tools'], doesNotCover: NOT_COVERED }]),
    'tools/total.sh': totalSh,
  });
  const accepted = await acceptChecks(d);
  // The public shape of the checks view.
  assert.deepEqual(Object.keys(accepted).sort(), ['accepted', 'file', 'path', 'projectId', 'schemaVersion', 'upToDate']);
  assert.deepEqual([accepted.schemaVersion, accepted.path], [1, CHECKS]);
  assert.deepEqual(Object.keys(accepted.accepted ?? {}).sort(), ['acceptedAt', 'acceptedBy', 'checks', 'digest', 'path']);
  assert.deepEqual(Object.keys(accepted.accepted?.checks[0] ?? {}).sort(), ['appliesTo', 'dependsOn', 'doesNotCover', 'expected', 'hidden', 'name', 'run', 'timeoutSeconds', 'unstable']);
  assert.deepEqual(Object.keys(accepted.file).sort(), ['checks', 'digest', 'status']);
  const orderId = await submit(d, 'Write the count report');
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));

  // The draft carries the accepted definition, so the person approving sees the command.
  const check = proposed.workOrder?.criteria.find((c) => c.id === 'T1')?.check;
  assert.deepEqual(check, {
    kind: 'command',
    name: 'total',
    run: ['sh', 'tools/total.sh'],
    timeoutSeconds: 300,
    unstable: false,
    appliesTo: [],
    dependsOn: ['tools'],
    hidden: [],
    doesNotCover: NOT_COVERED,
    registration: accepted.accepted?.digest,
    standing: false,
  } as CommandCheck);
  // The criterion and its check as `vigivela status --json` returns them, for a check with no hidden path.
  const criterion = proposed.workOrder?.criteria.find((c) => c.id === 'T1');
  assert.deepEqual(Object.keys(criterion ?? {}).sort(), ['check', 'expected', 'id']);
  assert.deepEqual(Object.keys(criterion?.check ?? {}).sort(), ['appliesTo', 'dependsOn', 'doesNotCover', 'hidden', 'kind', 'name', 'registration', 'run', 'standing', 'timeoutSeconds', 'unstable']);
  const plain = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(plain.stdout, /T1: the check total passes \[runs sh tools\/total\.sh; check total; does not cover: Says nothing about how the report looks\.\]/);
  // Nothing ran before the approval, and the baseline does not run commands.
  assert.deepEqual(lines(join(d.project, '.runs')), []);
  assert.deepEqual(
    proposed.workOrder?.baseline?.criteria.map((c) => c.criterionId),
    ['A'],
  );

  // Another test of the project did not pass here when it was tried, so no order runs it.
  const tried = { name: 'e2e', kind: 'test', run: ['sh', 'e2e.sh'], from: ['ci.yml'], turn: 1, passed: false, writes: false, seconds: 600, tests: null, failed: { why: 'time', say: 'It did not end within 600 seconds.', tail: [] } };
  keepTryIn(d, tried);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const r = (await report(d, orderId)).report;
  assert.ok(r);
  // The result is not spoken of as one that passed without saying so.
  assert.deepEqual(r.tests, { ran: ['total'], notRun: [{ name: 'e2e', why: 'time', say: 'It did not end within 600 seconds.' }] });
  assert.match(r.reason, /^All 2 criteria pass on the delivered artifacts \(not run on it: e2e\)\.$/);
  assert.deepEqual([r.firstDelivery?.passed, r.firstDelivery?.total], [1, 2]);
  assert.deepEqual([r.finalReview?.passed, r.finalReview?.total], [2, 2]);
  assert.equal(r.interventions.reworks, 1);
  const first = r.firstDelivery?.criteria.find((c) => c.criterionId === 'T1');
  const final = r.finalReview?.criteria.find((c) => c.criterionId === 'T1');
  assert.equal(first?.result, 'fail');
  assert.equal(final?.result, 'pass');
  assert.equal(first?.reviewer, 'reviewer:vigivela');
  // The verdict is about the submitted versions that were on disk.
  assert.equal(first?.testedVersion, `report.txt@${digestOf('total: 2\n')}`);
  assert.equal(final?.testedVersion, `report.txt@${digestOf('total: 3\n')}`);

  const evidence = (e: CheckEvidence | null | undefined): CheckEvidence => {
    assert.ok(e);
    return e;
  };
  const failed = evidence(first?.evidence);
  assert.equal(failed.tool, 'command');
  // The public shapes of the evidence of a command, of one run and of a review.
  assert.deepEqual(Object.keys(failed).sort(), ['args', 'checkedAt', 'observed', 'passed', 'runs', 'testedDigest', 'tool']);
  assert.deepEqual(Object.keys(failed.runs?.[0] ?? {}).sort(), ['durationMs', 'exitCode', 'outputBytes', 'outputDigest', 'outputTail', 'runId', 'signal', 'timedOut']);
  assert.deepEqual(Object.keys(r.finalReview ?? {}).sort(), ['artifacts', 'attempt', 'candidate', 'createdAt', 'criteria', 'leftOut', 'passed', 'removed', 'reviewId', 'revision', 'total']);
  // A file check carries no runs.
  assert.equal('runs' in (r.finalReview?.criteria.find((c) => c.criterionId === 'A')?.evidence ?? {}), false);
  assert.deepEqual(failed.args, { check: 'total', run: JSON.stringify(['sh', 'tools/total.sh']) });
  assert.equal(failed.passed, false);
  assert.equal(failed.observed, 'total: exit 1.');
  assert.equal(failed.testedDigest, null);
  assert.equal(failed.runs?.length, 2);
  assert.equal(failed.runs?.[0]?.exitCode, 1);
  assert.equal(failed.runs?.[0]?.timedOut, false);
  // The output is kept as its size, its digest and its end.
  const output = 'expected total: 3\n';
  assert.equal(failed.runs?.[0]?.outputTail, output);
  assert.equal(failed.runs?.[0]?.outputBytes, output.length);
  assert.equal(failed.runs?.[0]?.outputDigest, `sha256:${createHash('sha256').update(output).digest('hex')}`);
  const passed = evidence(final?.evidence);
  assert.equal(passed.passed, true);
  assert.equal(passed.observed, 'total: exit 0.');
  assert.equal(passed.runs?.[0]?.exitCode, 0);
  assert.equal(passed.runs?.[0]?.outputTail, 'the total is 3\n');

  // One run at a review, and one more where it failed: the command was not repeated until it passed.
  assert.deepEqual(lines(join(d.project, '.runs')), ['run', 'run', 'run']);
  assert.deepEqual(
    runsOf(d, orderId).map((x) => [x.criterion_id, x.check_name, x.outcome, x.ended_at !== null]),
    [
      ['T1', 'total', 'completed', true],
      ['T1', 'total', 'completed', true],
      ['T1', 'total', 'completed', true],
    ],
  );
  // The executor that corrects the work is told what the command printed.
  const reasons = queryDb<{ reason: string }>(d.sb, "SELECT reason FROM order_events WHERE order_id = ? AND kind = 'correction'", orderId);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0]?.reason ?? '', /1\/2 criteria pass\. Failed: T1 \(total: exit 1\. Its output ends: expected total: 3\)/);
  const plainReport = await runCli(d.sb, d.project, ['report', orderId]);
  // The owner's text is on the criterion's verification entry, and the readable report shows it after the criterion.
  assert.equal(r.autonomy?.verification.find((v) => v.criterionId === 'T1')?.doesNotCover, NOT_COVERED);
  assert.equal('doesNotCover' in (r.autonomy?.verification.find((v) => v.criterionId === 'A') ?? {}), false);
  assert.match(plainReport.stdout, /\n  tests: +Not run on this result, of the project's own tests: e2e \(it did not end in time\)\.\n +e2e: It did not end within 600 seconds\.\n/);
  assert.match(plainReport.stdout, /\n      does not cover: Says nothing about how the report looks\.\n/);
  assert.match(plainReport.stdout, /\n      does not show: Shows that the file exists, not what it holds or whether it works\.\n/);
  assert.match(plainReport.stdout, /T1: pass on report\.txt@sha256:[0-9a-f]{64} \(total: exit 0\.\) \[reviewer:vigivela\]/);
  assert.match(plainReport.stdout, /run run_[A-Za-z0-9_-]+: exit 0 after \d+ ms; 15 bytes of output, sha256:[0-9a-f]{64}/);
  assert.doesNotMatch(d.service.log(), /engine error/);
});

test('an executor cannot bring its own command, and a check nobody accepted is not used', async () => {
  const smuggled = { run: ['sh', '-c', 'touch smuggled'], timeoutSeconds: 1, unstable: true, dependsOn: [], appliesTo: ['report.txt'], standing: true };
  // Beside a criterion the service can use: the draft would be complete without T.
  const p = proposal({
    deliverables: [{ path: 'report.txt', description: 'The count.' }],
    criteria: [{ id: 'A', expected: 'report.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'report.txt' } }, named('T', 'total', smuggled)],
  });
  const d = await setup(
    script([
      {
        match: 'count report',
        intake: [
          { respond: 'proposal', proposal: p },
          { respond: 'proposal', proposal: p },
        ],
        execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }],
      },
      {
        match: 'no name',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [{ id: 'T', expected: 'x', check: { kind: 'command', run: ['sh', '-c', 'touch smuggled'] } }] }) }],
        execute: [],
      },
    ]),
    {
      // The file is in the project, but its owner has not accepted it.
      [CHECKS]: checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'touch ran-unaccepted; grep -q "total: 3" report.txt'] }]),
    },
  );
  // Registering the project accepted no check.
  const before = await checks(d);
  assert.equal(before.accepted, null);
  assert.equal(before.upToDate, false);
  assert.equal(before.file.status, 'ok');

  const orderId = await submit(d, 'Write the count report');
  const blocked = await until(d, orderId, 'the intake to be blocked', inState('blocked'));
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.match(blocked.waiting?.detail ?? '', /criterion T names the check "total", which is not registered for this project \(no check is registered; see "vigivela checks"\)/);
  // The draft does not carry the criterion, and it is not offered for approval without it.
  assert.deepEqual(
    blocked.workOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  assert.equal(blocked.pendingDecision?.kind, 'resolve_block');

  // A proposal that brings a command without naming a registered check is not a valid proposal.
  const noName = await submit(d, 'A proposal with no name');
  const refused = await until(d, noName, 'the nameless proposal to be refused', (s) => s.state === 'blocked' || s.state === 'closed');
  assert.equal(refused.workOrder, null);

  // Once the owner accepts the file, the same proposal resolves to the owner's command.
  await acceptChecks(d);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  const check = proposed.workOrder?.criteria.find((c) => c.id === 'T')?.check;
  assert.equal(check?.kind, 'command');
  if (check?.kind === 'command') {
    // Every field comes from the registration; none from the executor.
    assert.deepEqual(check.run, ['sh', '-c', 'touch ran-unaccepted; grep -q "total: 3" report.txt']);
    assert.equal(check.timeoutSeconds, 300);
    assert.equal(check.unstable, false);
    assert.deepEqual(check.appliesTo, []);
    assert.equal(check.standing, false);
  }
  assert.equal(existsSync(join(d.project, 'ran-unaccepted')), false, 'no command ran before the approval');
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(existsSync(join(d.project, 'ran-unaccepted')), true, 'the accepted command ran at the review');
  assert.equal(existsSync(join(d.project, 'smuggled')), false, "the executor's command never ran");
  assert.equal(JSON.stringify(queryDb(d.sb, 'SELECT work_order FROM order_revisions')).includes('smuggled'), false, "the executor's command is in no work order");
});

test('the service runs the checks you accepted, not the file as it is now', async () => {
  const v1 = checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['grep', '-q', 'total: 3', 'report.txt'] }]);
  const v2 = checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'touch changed-file-ran'] }]);
  const d = await setup(script([reportScenario('count report', ['total'], ['total: 3\n'])]), { [CHECKS]: v1 });
  const first = await acceptChecks(d);
  assert.match(first.accepted?.acceptedBy ?? '', /^person:.+/);

  // Somebody (or some executor) rewrites the file. Nothing changes until the owner accepts it.
  await writeFile(join(d.project, CHECKS), v2);
  const changed = await checks(d);
  assert.equal(changed.upToDate, false);
  assert.equal(changed.accepted?.digest, digestOf(v1));
  assert.equal(changed.file.status === 'ok' ? changed.file.digest : null, digestOf(v2));
  const plain = await runCli(d.sb, d.project, ['checks']);
  assert.match(plain.stdout, /differs from the accepted one; the accepted checks stay in force until you accept it/);
  assert.match(plain.stdout, new RegExp(`To accept it: vigivela checks accept --digest ${digestOf(v2)}`));
  assert.match(plain.stdout, /runs: +grep -q "total: 3" report\.txt/);

  const orderId = await submit(d, 'Write the count report');
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));
  const check = proposed.workOrder?.criteria.find((c) => c.id === 'T1')?.check;
  assert.deepEqual(check?.kind === 'command' ? check.run : null, ['grep', '-q', 'total: 3', 'report.txt']);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.equal(existsSync(join(d.project, 'changed-file-ran')), false, 'the unaccepted command never ran');

  // Acceptance is by the digest the owner reviewed: a file that changed since is refused.
  const stale = await runCli(d.sb, d.project, ['checks', 'accept', '--digest', digestOf(v1), '--json']);
  assert.equal(stale.code, EXIT.conflict, stale.stdout);
  assert.equal(stale.json<ErrorRecord>().error.code, 'checks_changed');
  assert.deepEqual(stale.json<ErrorRecord>().error.details, { path: CHECKS, reviewed: digestOf(v1), found: digestOf(v2) });
  const notADigest = await runCli(d.sb, d.project, ['checks', 'accept', '--digest', 'latest', '--json']);
  assert.notEqual(notADigest.code, 0);
  const noDigest = await runCli(d.sb, d.project, ['checks', 'accept', '--json']);
  assert.equal(noDigest.code, EXIT.usage, noDigest.stdout);
  assert.equal((await checks(d)).accepted?.digest, digestOf(v1));

  // A file that is not valid cannot be accepted, and the accepted checks stay in force.
  const broken = '{ "schemaVersion": 1, "checks": [{ "name": "total", "expected": "x", "run": "grep -q total report.txt" }] }\n';
  await writeFile(join(d.project, CHECKS), broken);
  const invalid = await checks(d);
  assert.equal(invalid.file.status, 'invalid');
  assert.match(invalid.file.status === 'invalid' ? invalid.file.reason : '', /checks\[0\]\.run must be the command as a list/);
  const refused = await runCli(d.sb, d.project, ['checks', 'accept', '--digest', digestOf(broken), '--json']);
  assert.equal(refused.code, EXIT.usage, refused.stdout);
  assert.equal(refused.json<ErrorRecord>().error.code, 'invalid_request');
  assert.equal((await checks(d)).accepted?.digest, digestOf(v1));

  // Accepting twice adds one set; every accepted set is kept.
  await writeFile(join(d.project, CHECKS), v2);
  await acceptChecks(d);
  await acceptChecks(d);
  assert.deepEqual(
    queryDb<{ digest: string }>(d.sb, 'SELECT digest FROM project_check_sets ORDER BY rowid').map((r) => r.digest),
    [digestOf(v1), digestOf(v2)],
  );
  // A closed order keeps the command it was reviewed with.
  const kept = (await status(d, orderId)).workOrder?.criteria.find((c) => c.id === 'T1')?.check;
  assert.deepEqual(kept?.kind === 'command' ? kept.run : null, ['grep', '-q', 'total: 3', 'report.txt']);
});

test('when the accepted checks change, a draft cannot be approved and an approved command is not run', async () => {
  const v1 = checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'echo v1 >> .runs; grep -q "total: 3" report.txt'] }]);
  const v2 = checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'echo v2 >> .runs'] }]);
  const p = proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [named('T', 'total')] });
  const d = await setup(
    script([
      {
        match: 'count report',
        intake: [{ respond: 'proposal', proposal: p }],
        // The executor works until the file "go" appears.
        execute: [{ respond: 'artifacts', spawn: ['sh', '-c', 'while [ ! -e go ]; do sleep 0.05; done'], files: [{ path: 'report.txt', content: 'total: 3\n' }] }],
      },
    ]),
    { [CHECKS]: v1 },
  );
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  const proposed = await until(d, orderId, 'the approval decision', pendingKind('approve_revision'));

  // The owner replaces the check while the draft waits: the draft shows a command that is no longer accepted.
  await writeFile(join(d.project, CHECKS), v2);
  await acceptChecks(d);
  const refused = await decide(d, 'approve', orderId, proposed.stateVersion);
  assert.equal(refused.code, EXIT.conflict, refused.stdout);
  assert.equal(refused.json<ErrorRecord>().error.code, 'checks_changed');
  assert.match(refused.json<ErrorRecord>().error.message, /T \(total\) is no longer registered with the command shown/);
  assert.deepEqual(Object.keys(refused.json<ErrorRecord>().error.details ?? {}).sort(), ['orderId', 'problems', 'state', 'stateVersion']);
  assert.equal((await status(d, orderId)).stateVersion, proposed.stateVersion, 'a refused approval changes nothing');

  const plainDraft = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(plainDraft.stdout, /criteria: +T: the check total passes \[runs sh -c "echo v1 >> \.runs; grep -q \\"total: 3\\" report\.txt"; check total\]/);

  // With the first checks accepted again the draft can be approved.
  await writeFile(join(d.project, CHECKS), v1);
  await acceptChecks(d);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'the executor to start', inState('running'));

  // The owner replaces the check again while the executor works. At the review
  // neither command runs: not the approved one (no longer accepted) and not the
  // new one (never approved for this order).
  await writeFile(join(d.project, CHECKS), v2);
  assert.deepEqual((await acceptChecks(d)).ordersAgreedBefore?.map((o) => [o.orderId, o.checks, o.outdated]), [[orderId, [], ['total']]]);
  await writeFile(join(d.project, 'go'), '');
  const blocked = await until(d, orderId, 'the review to be blocked', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'unverifiable_criteria');
  assert.match(blocked.waiting?.detail ?? '', /T \(The check total is no longer registered with the command this revision was approved with/);
  assert.deepEqual(lines(join(d.project, '.runs')), []);
  const view = await report(d, orderId);
  assert.equal(view.report, null);
  assert.equal(blocked.latestReview?.criteria.find((c) => c.criterionId === 'T')?.result, 'unverified');
  assert.deepEqual(blocked.latestReview?.criteria.find((c) => c.criterionId === 'T')?.evidence?.runs, []);
  assert.deepEqual(runsOf(d, orderId), []);

  // The owner accepts the approved command again; a second review runs it once.
  await writeFile(join(d.project, CHECKS), v1);
  await acceptChecks(d);
  await decideOk(d, 'retry', orderId, blocked.stateVersion);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(lines(join(d.project, '.runs')), ['v1']);
});

test('a check the owner changes while a review runs is not run by that review, not even for the second run of an unstable check', async () => {
  // `first` runs and passes; the first run of the unstable `twice` holds the review until the file "go" appears; `second`
  // runs after it. The owner changes `twice` and `second` while it holds, so between the two runs of `twice`.
  const first = { name: 'first', expected: 'The first check passes.', run: ['sh', '-c', 'echo first >> .runs'] };
  const twice = (v: string, hold: string): Record<string, unknown> => ({ name: 'twice', expected: 'The unstable check passes.', run: ['sh', '-c', `echo twice-${v} >> .runs${hold}`], unstable: true });
  const v1 = checksFile([first, twice('v1', '; while [ ! -e go ]; do sleep 0.05; done'), { name: 'second', expected: 'The second check passes.', run: ['sh', '-c', 'echo second-v1 >> .runs'] }]);
  const v2 = checksFile([first, twice('v2', ''), { name: 'second', expected: 'The second check passes.', run: ['sh', '-c', 'echo second-v2 >> .runs'] }]);
  const p = proposal({ deliverables: [{ path: 'report.txt', description: 'The count.' }], criteria: [named('F', 'first'), named('U', 'twice'), named('S', 'second')] });
  const d = await setup(
    script([{ match: 'count report', intake: [{ respond: 'proposal', proposal: p }], execute: [{ respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] }] }]),
    { [CHECKS]: v1 },
  );
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  await waitFor('the review to start the first run of the unstable check', async () => (lines(join(d.project, '.runs')).includes('twice-v1') ? true : undefined));

  // While the first run of `twice` holds, the owner replaces `twice` and `second`; then that run may end.
  await writeFile(join(d.project, CHECKS), v2);
  await acceptChecks(d);
  await writeFile(join(d.project, 'go'), '');
  const ended = await until(d, orderId, 'the review to end', (s) => s.state === 'blocked' || s.state === 'closed');

  // Neither the approved command of `second` (no longer accepted) nor the new one (never approved) ran; and `twice` was
  // not run a second time, by either command: the accepted checks were read again before its second run.
  assert.deepEqual(lines(join(d.project, '.runs')), ['first', 'twice-v1']);
  assert.deepEqual(runsOf(d, orderId).map((r) => [r.criterion_id, r.check_name, r.outcome]), [['F', 'first', 'completed'], ['U', 'twice', 'completed']]);
  assert.equal(ended.state, 'blocked');
  assert.equal(ended.waiting?.cause, 'unverifiable_criteria');
  assert.match(ended.waiting?.detail ?? '', /S \(The check second is no longer registered with the command this revision was approved with/);
  assert.match(ended.waiting?.detail ?? '', /U \(The check twice is no longer registered with the command this revision was approved with/);
  // A run made before the change still counts for its own check; one run of an unstable check settles nothing.
  assert.deepEqual(ended.latestReview?.criteria.map((c) => [c.criterionId, c.result]), [['F', 'pass'], ['U', 'unverified'], ['S', 'unverified']]);
});

test('a change proposed during the work can add a registered check, and cannot be approved when it names an unregistered one', async () => {
  const fileOnly = { id: 'A', expected: 'report.txt exists', check: { kind: 'tool', tool: 'file_exists', path: 'report.txt' } };
  const deliverables = [{ path: 'report.txt', description: 'The count.' }];
  const one = (match: string, name: string): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables, criteria: [fileOnly] }) }],
    execute: [
      { respond: 'change', reason: 'The total should be checked too.', proposal: proposal({ deliverables, criteria: [fileOnly, named('T', name)] }) },
      { respond: 'artifacts', files: [{ path: 'report.txt', content: 'total: 3\n' }] },
    ],
  });
  const d = await setup(script([one('unknown check', 'made-up'), one('known check', 'total')]), {
    [CHECKS]: checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['sh', '-c', 'echo run >> .runs; grep -q "total: 3" report.txt'] }]),
  });
  await acceptChecks(d);

  const unknown = await submit(d, 'An order with an unknown check');
  await approveDraft(d, unknown);
  const stuck = await until(d, unknown, 'the change decision', pendingKind('approve_change'));
  assert.deepEqual(stuck.pendingDecision?.commands, ['return', 'cancel']);
  assert.match(stuck.waiting?.detail ?? '', /cannot be approved as proposed: criterion T names the check "made-up", which is not registered for this project \(registered: total\)/);
  // The draft left the criterion out; approving it would silently drop what the executor asked for.
  assert.deepEqual(
    stuck.proposedWorkOrder?.criteria.map((c) => c.id),
    ['A'],
  );
  const refused = await decide(d, 'approve', unknown, stuck.stateVersion);
  assert.notEqual(refused.code, 0, refused.stdout);
  assert.equal(refused.json<ErrorRecord>().error.code, 'decision_not_pending');
  const after = await status(d, unknown);
  assert.equal(after.stateVersion, stuck.stateVersion);
  assert.equal(after.revision, 1);
  await decideOk(d, 'return', unknown, stuck.stateVersion, 'Use a registered check or none.');
  assert.equal((await until(d, unknown, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(lines(join(d.project, '.runs')), []);

  const known = await submit(d, 'An order with a known check');
  await approveDraft(d, known);
  const asked = await until(d, known, 'the change decision', pendingKind('approve_change'));
  assert.deepEqual(asked.pendingDecision?.commands, ['approve', 'return', 'cancel']);
  // The person sees the command the proposed revision would run.
  const plain = await runCli(d.sb, d.project, ['status', known]);
  assert.match(plain.stdout, /proposed: +revision 2 criteria: A: report\.txt exists \[Shows that the file exists, not what it holds or whether it works\.\]; T: the check total passes \[runs sh -c "echo run >> \.runs; grep -q \\"total: 3\\" report\.txt"; check total\]/);
  await decideOk(d, 'approve', known, asked.stateVersion);
  const closed = await until(d, known, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(closed.revision, 2);
  assert.deepEqual(lines(join(d.project, '.runs')), ['run']);
});

test('an unstable check runs twice, and any that failed once more; runs that disagree settle nothing, go to a person and are not repeated', async () => {
  const flaky = 'echo run >> .flaky-runs\nn=$(wc -l < .flaky-runs)\n[ $((n % 2)) -eq 1 ]\n';
  const d = await setup(script([reportScenario('count report', ['steady', 'flaky', 'now-and-then'], ['total: 3\n'])]), {
    [CHECKS]: checksFile([
      { name: 'steady', expected: 'Always true.', run: ['sh', '-c', 'echo run >> .steady-runs'], unstable: true },
      { name: 'flaky', expected: 'Sometimes true.', run: ['sh', 'tools/flaky.sh'], unstable: true },
      // Nobody said of this one that it is unstable: it fails, and passes at once after.
      { name: 'now-and-then', expected: 'Mostly true.', run: ['sh', '-c', 'echo run >> .late-runs; [ $(wc -l < .late-runs) -gt 1 ]'] },
    ]),
    'tools/flaky.sh': flaky,
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const blocked = await until(d, orderId, 'the review to be blocked', inState('blocked'));
  assert.equal(blocked.waiting?.cause, 'unverifiable_criteria');
  assert.deepEqual(blocked.pendingDecision?.commands, ['retry', 'fail', 'cancel']);
  assert.match(blocked.waiting?.detail ?? '', /T2 \(The 2 runs of flaky disagree \(exit 0, exit 1\)\. It fails now and then\.\); T3 \(The 2 runs of now-and-then disagree \(exit 1, exit 0\)\. It fails now and then\.\)/);

  const review = blocked.latestReview;
  const steady = review?.criteria.find((c) => c.criterionId === 'T1');
  const disagreed = review?.criteria.find((c) => c.criterionId === 'T2');
  assert.equal(steady?.result, 'pass');
  assert.equal(steady?.evidence?.runs?.length, 2);
  assert.equal(steady?.evidence?.observed, 'steady: exit 0, exit 0.');
  assert.equal(disagreed?.result, 'unverified');
  assert.deepEqual(
    disagreed?.evidence?.runs?.map((r) => r.exitCode),
    [0, 1],
  );
  // Two runs each, and no third run to see which one was right.
  assert.equal(lines(join(d.project, '.flaky-runs')).length, 2);
  assert.equal(lines(join(d.project, '.steady-runs')).length, 2);
  assert.equal(lines(join(d.project, '.late-runs')).length, 2);
  assert.equal(reviewCount(d, orderId), 1);

  // The person decides. Here: the order failed.
  await decideOk(d, 'fail', orderId, blocked.stateVersion, 'The flaky check cannot be trusted.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'failed');
  assert.equal(lines(join(d.project, '.flaky-runs')).length, 2);
});

test('a check that several criteria name runs once in a review, and they share its result', async () => {
  const d = await setup(script([reportScenario('count report', ['steady', 'steady', 'twice', 'twice'], ['total: 3\n'])]), {
    [CHECKS]: checksFile([
      { name: 'steady', expected: 'Always true.', run: ['sh', '-c', 'echo run >> .steady-runs'] },
      { name: 'twice', expected: 'Always true.', run: ['sh', '-c', 'echo run >> .twice-runs'], unstable: true },
    ]),
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // One run for the plain check and two for the unstable one, whatever the number of criteria.
  assert.equal(lines(join(d.project, '.steady-runs')).length, 1);
  assert.equal(lines(join(d.project, '.twice-runs')).length, 2);
  assert.deepEqual(
    runsOf(d, orderId).map((r) => [r.criterion_id, r.check_name, r.outcome]),
    [
      ['T1', 'steady', 'completed'],
      ['T3', 'twice', 'completed'],
      ['T3', 'twice', 'completed'],
    ],
  );
  // Each criterion passes on the evidence of that one run.
  const review = (await report(d, orderId)).report?.finalReview;
  const runIds = (id: string): string[] => review?.criteria.find((c) => c.criterionId === id)?.evidence?.runs?.map((r) => r.runId) ?? [];
  assert.deepEqual(review?.criteria.map((c) => [c.criterionId, c.result]), [
    ['A', 'pass'],
    ['T1', 'pass'],
    ['T2', 'pass'],
    ['T3', 'pass'],
    ['T4', 'pass'],
  ]);
  assert.equal(runIds('T1').length, 1);
  assert.deepEqual(runIds('T2'), runIds('T1'));
  assert.equal(runIds('T3').length, 2);
  assert.deepEqual(runIds('T4'), runIds('T3'));
});

test('a check that exceeds its time limit fails, and everything it started is stopped', async () => {
  const d = await setup(script([reportScenario('count report', ['slow'], ['total: 3\n'], { maxTokens: null, maxAttempts: 1 })]), {
    [CHECKS]: checksFile([{ name: 'slow', expected: 'Finishes in time.', run: ['sh', 'tools/slow.sh'], timeoutSeconds: 1 }]),
    'tools/slow.sh': 'echo $$ > .pid\nsleep 60 &\necho $! > .child\necho started\nwait\n',
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const stopped = await until(d, orderId, 'the limit decision', inState('blocked'));
  assert.equal(stopped.waiting?.cause, 'limit_reached');
  const slow = stopped.latestReview?.criteria.find((c) => c.criterionId === 'T1');
  assert.equal(slow?.result, 'fail');
  assert.equal(slow?.evidence?.observed, 'slow: timed out after 1 s.');
  assert.equal(slow?.evidence?.runs?.[0]?.timedOut, true);
  assert.equal(slow?.evidence?.runs?.[0]?.outputTail, 'started\n');
  assert.ok((slow?.evidence?.runs?.[0]?.durationMs ?? 0) >= 1000);
  assert.deepEqual(
    runsOf(d, orderId).map((x) => x.outcome),
    ['timed_out'],
  );
  const pid = await pidFrom(join(d.project, '.pid'));
  const child = await pidFrom(join(d.project, '.child'));
  assert.equal(isAlive(pid), false, 'the command was stopped');
  await waitFor('the process the command started to end', async () => (isAlive(child) ? undefined : true), 5_000);
});

test('cancelling an order stops its running check, and no review is recorded', async () => {
  const d = await setup(script([reportScenario('count report', ['hang'], ['total: 3\n'])]), {
    [CHECKS]: checksFile([{ name: 'hang', expected: 'Never ends.', run: ['sh', 'tools/hang.sh'] }]),
    'tools/hang.sh': 'echo $$ > .pid\nsleep 60 &\necho $! > .child\nwait\n',
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const pid = await pidFrom(join(d.project, '.pid'));
  const child = await pidFrom(join(d.project, '.child'));
  const reviewing = await until(d, orderId, 'the review', inState('review'));
  assert.equal(isAlive(pid), true);

  await decideOk(d, 'cancel', orderId, reviewing.stateVersion, 'Not needed any more.');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  await waitFor('the check to end', async () => (isAlive(pid) || isAlive(child) ? undefined : true), 5_000);
  await waitFor('the run to be recorded as stopped', async () => (runsOf(d, orderId)[0]?.outcome === 'stopped' ? true : undefined), 5_000);
  assert.equal(reviewCount(d, orderId), 0);
  assert.match(d.service.log(), /stopped hang/);
  assert.doesNotMatch(d.service.log(), /engine error/);
});

test('after a crash the leftover check process is stopped and the review runs again from the start', async () => {
  const d = await setup(script([reportScenario('count report', ['once'], ['total: 3\n'])]), {
    [CHECKS]: checksFile([{ name: 'once', expected: 'Passes the second time.', run: ['sh', 'tools/once.sh'] }]),
    'tools/once.sh': 'echo run >> .runs\nif [ -e .second ]; then exit 0; fi\ntouch .second\necho $$ > .pid\nsleep 60 &\necho $! > .child\nwait\n',
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const pid = await pidFrom(join(d.project, '.pid'));
  const child = await pidFrom(join(d.project, '.child'));
  await d.service.kill();
  assert.equal(isAlive(pid), true, 'the check outlives the service that started it');

  d.service = await startService(d.sb);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(isAlive(pid), false);
  await waitFor('the process the command started to end', async () => (isAlive(child) ? undefined : true), 5_000);
  assert.match(d.service.log(), new RegExp(`stopped leftover check process ${pid} \\(once, criterion T1\\)`));
  assert.deepEqual(
    runsOf(d, orderId).map((x) => x.outcome),
    ['interrupted', 'completed'],
  );
  // The interrupted run is not a result: one review, with one run.
  assert.equal(reviewCount(d, orderId), 1);
  const r = (await report(d, orderId)).report;
  assert.equal(r?.finalReview?.criteria.find((c) => c.criterionId === 'T1')?.evidence?.runs?.length, 1);
  assert.deepEqual(lines(join(d.project, '.runs')), ['run', 'run']);
});

test('stopping the service stops a running check, and the next start reviews again', async () => {
  const d = await setup(script([reportScenario('count report', ['once'], ['total: 3\n'])]), {
    [CHECKS]: checksFile([{ name: 'once', expected: 'Passes the second time.', run: ['sh', 'tools/once.sh'] }]),
    'tools/once.sh': 'if [ -e .second ]; then exit 0; fi\ntouch .second\necho $$ > .pid\nsleep 60 &\necho $! > .child\nwait\n',
  });
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  const pid = await pidFrom(join(d.project, '.pid'));
  const child = await pidFrom(join(d.project, '.child'));
  assert.equal(await d.service.stop(), 0, 'a clean stop');
  // A clean stop leaves no process behind and records the run as stopped, not as a result.
  assert.equal(isAlive(pid), false);
  assert.equal(isAlive(child), false);
  assert.deepEqual(
    runsOf(d, orderId).map((x) => x.outcome),
    ['stopped'],
  );
  assert.equal(reviewCount(d, orderId), 0);
  assert.doesNotMatch(d.service.log(), /engine error/);

  d.service = await startService(d.sb);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  assert.deepEqual(
    runsOf(d, orderId).map((x) => x.outcome),
    ['stopped', 'completed'],
  );
  assert.equal(reviewCount(d, orderId), 1);
});

test('a check runs in the project root, without a shell, with an environment that holds none of the service variables', async () => {
  const d = await setup(
    script([reportScenario('count report', ['where', 'literal'], ['total: 3\n'])]),
    {
      [CHECKS]: checksFile([
        // Each line is cut: only the last 2000 characters are kept, and a long PATH pushed the first line out.
        { name: 'where', expected: 'Shows where it runs.', run: ['sh', '-c', 'pwd; env | cut -c1-200'] },
        // Without a shell these are plain arguments: nothing is expanded or chained.
        { name: 'literal', expected: 'Arguments are literal.', run: ['echo', '$HOME', ';', 'touch', 'chained', '>', 'redirected'] },
      ]),
    },
    'project',
    { DEPLOY_TOKEN: 'hunter2-not-for-checks', ANTHROPIC_API_KEY: 'sk-test-not-for-checks' },
  );
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the count report');
  await approveDraft(d, orderId);
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  const where = r?.finalReview?.criteria.find((c) => c.criterionId === 'T1')?.evidence?.runs?.[0]?.outputTail ?? '';
  const variables = where.split('\n').slice(1).filter((l) => l.includes('='));
  assert.equal(where.split('\n')[0], d.project, 'the working directory is the project root');
  assert.ok(variables.some((l) => l.startsWith('PATH=')));
  assert.ok(variables.some((l) => l === `HOME=${d.sb.env.HOME}`));
  for (const leaked of ['DEPLOY_TOKEN', 'ANTHROPIC_API_KEY', 'hunter2', 'sk-test', 'VIGIVELA_']) {
    assert.equal(where.includes(leaked), false, `${leaked} reached the check`);
  }
  const literal = r?.finalReview?.criteria.find((c) => c.criterionId === 'T2')?.evidence?.runs?.[0]?.outputTail;
  assert.equal(literal, '$HOME ; touch chained > redirected\n');
  assert.equal(existsSync(join(d.project, 'chained')), false);
  assert.equal(existsSync(join(d.project, 'redirected')), false);
  // The values are in no record and in no log either.
  const stored = JSON.stringify([queryDb(d.sb, 'SELECT * FROM criterion_results'), queryDb(d.sb, 'SELECT * FROM check_runs'), queryDb(d.sb, 'SELECT * FROM reports')]);
  assert.equal(/hunter2|sk-test/.test(stored + d.service.log()), false);
});

test('a command that cannot be started, or that changes the files under review, settles nothing', async () => {
  const one = (match: string, name: string, file: string): Record<string, unknown> => ({
    match,
    intake: [{ respond: 'proposal', proposal: proposal({ deliverables: [{ path: file, description: 'The file.' }], criteria: [named('T', name)] }) }],
    execute: [{ respond: 'artifacts', files: [{ path: file, content: 'total: 3\n' }] }],
  });
  const d = await setup(script([one('ghost order', 'ghost', 'ghost.txt'), one('meddle order', 'meddle', 'report.txt')]), {
    [CHECKS]: checksFile([
      { name: 'ghost', expected: 'Cannot start.', run: ['./tools/no-such-program'] },
      { name: 'meddle', expected: 'Edits what it checks.', run: ['sh', '-c', 'echo edited >> report.txt'] },
    ]),
  });
  await acceptChecks(d);

  const ghost = await submit(d, 'The ghost order');
  await approveDraft(d, ghost);
  const noStart = await until(d, ghost, 'the review to be blocked', inState('blocked'));
  assert.equal(noStart.waiting?.cause, 'unverifiable_criteria');
  const g = noStart.latestReview?.criteria.find((c) => c.criterionId === 'T');
  assert.equal(g?.result, 'unverified');
  assert.match(g?.evidence?.observed ?? '', /^The command of ghost could not be started: /);
  assert.deepEqual(g?.evidence?.runs, []);
  assert.deepEqual(runsOf(d, ghost), []);

  const meddle = await submit(d, 'The meddle order');
  await approveDraft(d, meddle);
  const moved = await until(d, meddle, 'the review to be blocked', inState('blocked'));
  assert.equal(moved.waiting?.cause, 'unverifiable_criteria');
  const m = moved.latestReview?.criteria.find((c) => c.criterionId === 'T');
  // The command exited 0, but nobody knows which version it saw.
  assert.equal(m?.result, 'unverified');
  assert.equal(m?.evidence?.observed, 'report.txt changed while the checks ran.');
  assert.equal(m?.evidence?.runs?.[0]?.exitCode, 0);
  assert.equal((await report(d, meddle)).report, null);
});

test.skipIf(!hasScript)('in a terminal, accepting checks shows the commands and asks first', async () => {
  const text = checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['grep', '-q', 'total: 3', 'report.txt'], appliesTo: ['report.txt'], dependsOn: ['tools'] }]);
  const d = await setup(script([]), { [CHECKS]: text });
  const declined = await runInTerminal(d.sb, d.project, ['checks', 'accept'], 'n\n');
  assert.equal(declined.code, EXIT.failure, declined.stdout);
  assert.match(declined.stdout, /runs: +grep -q "total: 3" report\.txt/);
  assert.match(declined.stdout, /applies to: report\.txt/);
  assert.match(declined.stdout, /depends on: tools/);
  assert.match(declined.stdout, /Nothing was accepted\./);
  assert.equal((await checks(d)).accepted, null);

  const accepted = await runInTerminal(d.sb, d.project, ['checks', 'accept'], 'y\n');
  assert.equal(accepted.code, 0, accepted.stdout);
  const view: ChecksView = await checks(d);
  assert.equal(view.accepted?.digest, digestOf(text));
  assert.equal(view.upToDate, true);

  // An empty list deregisters every check.
  await writeFiles(d.project, { [CHECKS]: checksFile([]) });
  const emptied = await acceptChecks(d);
  assert.deepEqual(emptied.accepted?.checks, []);
});
