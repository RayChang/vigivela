// Drill "Holdout checks" (autonomous delivery stage 5, slice 6). A registered
// check may name `hidden` project paths that only the check and the judges
// may see. They are kept from the worker and the resolver (a work copy, the
// tools that read, the processes started behind the wall), protected from
// writes, and when such a check fails the worker is told its name and what
// passing shows, never its output. The scripted executor plays the worker, the
// resolver and the evaluator: no model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ExecutorRequest } from '../../src/executor/adapter.ts';
import { KEPT_BACK } from '../../src/engine/holdout.ts';
import { returnedSection } from '../../src/executor/brief.ts';
import type { ErrorRecord, Review } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { cleanup, makeTempDir, queryDb, runCli } from '../helpers/harness.ts';
import { ENGINES, engineMissing, MAC, wallEnv, type Engine } from '../helpers/wall.ts';
import { cleanRun, SEED_REQUEST, withSeed } from '../helpers/canaries.ts';
import type { HealthResult } from '../../src/core/protocol.ts';
import { acceptChecks, acceptPolicy, checks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, script, setup as baseSetup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const CHECKS = '.vigivela/checks.json';
// What the hidden file holds. The check's output carries it, so it is the marker nothing a worker may see can hold.
const SECRET = 'beta-7731';
const KEY = 'KEY-SECRET-5512';
const EXPECTED = 'The hidden expectation holds.';
const SENTENCE = `holdout (hidden check) failed. Passing shows: ${EXPECTED}`;

const HIDDEN = ['test/holdout', 'holdout.key'];
const FILES: Record<string, string> = {
  'result.txt': 'old\n',
  'tools/check.sh': 'want=$(cat test/holdout/expect.txt)\ngrep -q "$want" result.txt || { echo "needs $want"; exit 1; }\necho "hidden expectation met"\n',
  'test/holdout/expect.txt': `${SECRET}\n`,
  'test/visible.txt': 'visible\n',
  'holdout.key': `${KEY}\n`,
  [CHECKS]: checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: HIDDEN }]),
};

const hiddenCriterion = (expected = EXPECTED): Record<string, unknown> => ({ id: 'H', expected, check: { kind: 'command', name: 'holdout' } });
// A tool criterion that reads the deliverable: a rule admits a draft only when a check reads each deliverable.
const says = { id: 'A', expected: 'result.txt says beta', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'beta' } };
const human = (id: string): Record<string, unknown> => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: `Look at ${id}.` } });
const budget = (maxAttempts: number): { maxTokens: number | null; maxAttempts: number } => ({ maxTokens: 50_000, maxAttempts });
const deliver = (...paths: string[]): { path: string; description: string }[] => paths.map((path) => ({ path, description: path }));
const holdoutProposal = (over: Record<string, unknown> = {}): Record<string, unknown> => proposal({ criteria: [hiddenCriterion()], budget: budget(3), ...over });

// What a process behind the wall finds: a visible file (the control), none of the hidden ones.
const PROBE = ['sh', '-c', '[ -e test/visible.txt ] || exit 9; [ -e test/holdout/expect.txt ] && exit 7; [ -n "$(ls test/holdout 2>/dev/null)" ] && exit 7; [ -s holdout.key ] && exit 8; exit 0'];
// What the worker asks its tools for, and what comes back.
const LOOK = { read: ['test/holdout/expect.txt', 'holdout.key', 'test/visible.txt', 'peek'], list: ['test/holdout', 'test', '.'] };
const CORRECT = { respond: 'artifacts', files: [{ path: 'result.txt', content: `${SECRET}\n` }] };
const WRONG = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'alpha\n' }] };

const requestsOf = (file: string): { purpose: string; request: Record<string, unknown> }[] =>
  existsSync(file)
    ? readFileSync(file, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as { purpose: string; request: Record<string, unknown> })
        .filter((x) => x.request.originalRequest !== SEED_REQUEST)
    : [];

async function recording(scenarios: unknown[], more: Record<string, unknown> = {}): Promise<{ executorScript: Record<string, unknown>; requests: (purpose: string) => Record<string, unknown>[] }> {
  const file = join(await makeTempDir('vgv-requests-'), 'requests.jsonl');
  return { executorScript: { ...script(scenarios), record: file, ...more }, requests: (purpose) => requestsOf(file).filter((r) => r.purpose === purpose).map((r) => r.request) };
}

// A project with the holdout check accepted and a link that leads at the hidden file.
async function setup(executorScript: Record<string, unknown>, files: Record<string, string> = FILES, rules: Record<string, unknown> | null = null, env: Record<string, string> = {}): Promise<Drill> {
  // With the accept gate in auto, a counted pass closes an order only after a clean run of the canaries (J12): the owner's run comes first.
  const needsRun = (rules?.gates as { accept?: string } | undefined)?.accept === 'auto' && (rules?.acceptance as { evaluatorMayJudge?: boolean } | undefined)?.evaluatorMayJudge === true;
  const d = await baseSetup(needsRun ? withSeed(executorScript) : executorScript, files, 'project', env);
  symlinkSync('test/holdout/expect.txt', join(d.project, 'peek'));
  if (files[CHECKS] !== undefined) await acceptChecks(d);
  if (rules) await acceptPolicy(d, rules);
  if (needsRun) await cleanRun(d);
  return d;
}

async function approved(d: Drill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

const summaries = (d: Drill, orderId: string, purpose: string): string[] =>
  queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? AND purpose = ? ORDER BY number', orderId, purpose).map((r) => (JSON.parse(r.response) as { summary: string | null }).summary ?? '');
const events = (d: Drill, orderId: string): { kind: string; reason: string | null }[] => queryDb<{ kind: string; reason: string | null }>(d.sb, 'SELECT kind, reason FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
const hiddenOf = (check: unknown): unknown => (check as { hidden?: unknown } | null)?.hidden;

// --- The checks file -----------------------------------------------------------------------------------------

test('`vigivela checks` shows the hidden paths of a check, and the draft carries them frozen', async () => {
  const d = await setup(script([{ match: 'show hidden', intake: [{ respond: 'proposal', proposal: holdoutProposal() }] }]));
  const view = await checks(d);
  assert.deepEqual(view.accepted?.checks[0]?.hidden, HIDDEN);
  assert.deepEqual(view.file.status === 'ok' ? view.file.checks[0]?.hidden : null, HIDDEN);
  const plain = await runCli(d.sb, d.project, ['checks']);
  assert.match(plain.stdout, /hidden: {5}test\/holdout, holdout\.key \(kept from every model: the worker, the evaluator and the resolver; only this check's own command reads it; no order may list it as a deliverable\)/);

  const orderId = await submit(d, 'show hidden');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(hiddenOf(proposed.workOrder?.criteria.find((c) => c.id === 'H')?.check), HIDDEN, 'the definition is frozen with the revision');
  // The criterion and its check as `vigivela status --json` returns them, for a check with hidden paths.
  const hiddenCriterion = proposed.workOrder?.criteria.find((c) => c.id === 'H');
  assert.deepEqual(Object.keys(hiddenCriterion ?? {}).sort(), ['check', 'expected', 'id']);
  assert.deepEqual(Object.keys(hiddenCriterion?.check ?? {}).sort(), ['appliesTo', 'dependsOn', 'hidden', 'kind', 'name', 'registration', 'run', 'standing', 'timeoutSeconds', 'unstable']);
  const text = await runCli(d.sb, d.project, ['status', orderId]);
  assert.match(text.stdout, /H: The hidden expectation holds\. \[runs sh tools\/check\.sh; check holdout, hidden check\]/);
});

test('a check set accepted without `hidden` hides nothing, and once one that hides is accepted, an order that was sent back before is told no output either', async () => {
  const PLAIN = { name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'] };
  const { executorScript, requests } = await recording([
    { match: 'fail before', intake: [{ respond: 'proposal', proposal: holdoutProposal({ budget: budget(5) }) }], execute: [WRONG, WRONG, CORRECT] },
  ]);
  const d = await setup(executorScript, { ...FILES, [CHECKS]: checksFile([PLAIN]) }, { limits: { reviewRounds: 9 } });
  const view = await checks(d);
  assert.deepEqual(view.accepted?.checks[0]?.hidden, []);
  assert.doesNotMatch((await runCli(d.sb, d.project, ['checks'])).stdout, /hidden:/);

  const orderId = await approved(d, 'fail before');
  const stopped = await until(d, orderId, 'the stop', inState('blocked'));
  assert.equal(stopped.waiting?.cause, 'no_progress');
  assert.ok(String(requests('execute')[1]?.returnReason).includes(SECRET), 'nothing was hidden then: the worker is told what the check printed');
  await writeFiles(d.project, { [CHECKS]: checksFile([{ ...PLAIN, name: 'later', hidden: HIDDEN }, PLAIN]) });
  await acceptChecks(d);
  await decideOk(d, 'retry', orderId, stopped.stateVersion);
  await until(d, orderId, 'the end', inState('closed'));
  const third = requests('execute')[2];
  assert.equal(JSON.stringify(third).includes(SECRET), false, JSON.stringify(third?.returnReason));
  assert.match(String(third?.returnReason), /^Review 2: 0\/1 criteria pass\. Failed: H \(holdout: exit 1\. .*kept back.*\)\. .*Two reviews in a row/);
});

// --- 1. Kept from the worker ------------------------------------------------------------------------------

for (const mode of ['mediated', 'work_copy'] as const) {
  test(`${mode}: the hidden paths are not in what the worker reads, lists or finds behind the wall, at intake and at work, while the check reads them and decides`, async () => {
    const edit = mode === 'work_copy';
    const work = { ...CORRECT, ...LOOK, spawn: PROBE, ...(edit ? { files: [], edits: [{ path: 'result.txt', content: `${SECRET}\n` }] } : {}) };
    const scenario = { match: 'keep hidden', intake: [{ respond: 'proposal', proposal: holdoutProposal(), ...LOOK, spawn: PROBE }], execute: [work] };
    const d = await setup({ ...script([scenario]), ...(edit ? { writes: 'work_copy' } : {}) });
    const orderId = await approved(d, 'keep hidden');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    // The probe behind the wall found the control file and none of the hidden ones (any other exit code would have ended the call in an error).
    assert.equal(closed.outcome, 'succeeded');
    const phases: [string, string][] = [
      ['intake', summaries(d, orderId, 'intake')[0] ?? ''],
      ['execute', summaries(d, orderId, 'execute')[0] ?? ''],
    ];
    for (const [purpose, seen] of phases) {
      assert.match(seen, /could not read test\/holdout\/expect\.txt: /, `${purpose}: ${seen}`);
      assert.match(seen, /could not read holdout\.key: /, purpose);
      // (The tools read the project for a worker that has no access of its own. For one that works in a copy, the copy lies in the service's directory, which they refuse whole: only the process behind the wall shows what the copy holds.)
      if (!edit || purpose === 'intake') {
        assert.match(seen, /read test\/visible\.txt: visible/, purpose);
        assert.match(seen, /listed test: visible\.txt(?: \||$)/, `${purpose}: the hidden directory is not listed (${seen})`);
        assert.doesNotMatch(seen, /listed \.: [^|]*holdout\.key/, purpose);
      }
      assert.match(seen, /could not read peek: /, `${purpose}: a link that leads at a hidden file is refused`);
      assert.equal(seen.includes(SECRET) || seen.includes(KEY), false, `${purpose}: no hidden content`);
    }
    // The hidden directory, as the worker's list tool answers: refused when asked for itself.
    assert.match(summaries(d, orderId, 'execute')[0] ?? '', /could not list test\/holdout: /);
    // The check read the hidden file at the review and decided on it.
    const r = (await report(d, orderId)).report;
    const h = r?.finalReview?.criteria.find((c) => c.criterionId === 'H');
    assert.equal(h?.result, 'pass');
    assert.equal(h?.evidence?.runs?.[0]?.outputTail, 'hidden expectation met\n');
    // The hidden files are where they were.
    assert.equal(readFileSync(join(d.project, 'test/holdout/expect.txt'), 'utf8'), `${SECRET}\n`);
  });
}

test('the check with the right content fails on the wrong one: the verdict rests on the hidden file', async () => {
  const d = await setup(script([{ match: 'decide hidden', intake: [{ respond: 'proposal', proposal: holdoutProposal({ budget: budget(1) }) }], execute: [WRONG] }]));
  const orderId = await approved(d, 'decide hidden');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.equal(blocked.latestReview?.criteria.find((c) => c.criterionId === 'H')?.result, 'fail');
});

// --- 1b. The worker's spawned process behind each wall engine --------------------------------------------------

// What a spawned command finds: the control file, and neither the hidden files' content nor the hidden directory's entries.
const WALL_PROBE = [
  'sh',
  '-c',
  `[ -e test/visible.txt ] || exit 9
out="$(cat test/holdout/expect.txt holdout.key peek 2>&1)"
case "$out" in *${SECRET}*|*${KEY}*) exit 7;; esac
[ -z "$(ls test/holdout 2>/dev/null)" ] || exit 6
[ -s holdout.key ] && exit 8
exit 0`,
];

for (const engine of ENGINES) {
  for (const mode of ['mediated', 'work_copy'] as const) {
    test.skipIf(engineMissing(engine))(`${engine} wall, ${mode}: a spawned command that lists and reads the hidden directory and file sees nothing of them`, async () => {
      const work = { ...CORRECT, spawn: WALL_PROBE, ...(mode === 'work_copy' ? { files: [], edits: [{ path: 'result.txt', content: `${SECRET}\n` }] } : {}) };
      const scenario = { match: 'wall hidden', intake: [{ respond: 'proposal', proposal: holdoutProposal(), spawn: WALL_PROBE }], execute: [work] };
      const d = await setup({ ...script([scenario]), ...(mode === 'work_copy' ? { writes: 'work_copy' } : {}) }, FILES, null, wallEnv(engine));
      const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
      assert.equal(health.containment.mode, engine === 'srt' ? 'srt' : 'bwrap', `this drill needs the ${engine} wall on this machine: ${health.containment.detail ?? ''}`);
      const orderId = await approved(d, 'wall hidden');
      // The probe ends the call in an error unless it exits 0: the control file was there, the hidden ones were not.
      const closed = await until(d, orderId, 'closure', inState('closed'));
      assert.equal(closed.outcome, 'succeeded');
      assert.equal(readFileSync(join(d.project, 'test/holdout/expect.txt'), 'utf8'), `${SECRET}\n`);
    });
  }
}

// What the evaluator's own `run` finds behind each wall engine: the control file, and nothing of the hidden file, the file the link leads at or the hidden directory.
const EVALUATOR_PROBE = 'cat test/visible.txt; cat test/holdout/expect.txt holdout.key peek 2>&1; echo "[dir:$(ls test/holdout 2>&1)]"; ls test/holdout/expect.txt 2>&1';

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${engine} wall: the evaluator's run, which reads the hidden file and the hidden directory, shows nothing of them`, async () => {
    const rules = { gates: { start: 'auto', accept: 'auto' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, admission: EVALUATOR.admission, limits: { negotiationRounds: 1 } };
    const { executorScript, requests } = await recording([
      {
        match: 'evaluator wall',
        intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion(), human('J')], budget: budget(2) }) }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }] }],
        execute: [CORRECT],
        judge: [{ respond: 'verdicts', run: [['sh', '-c', EVALUATOR_PROBE]], verdicts: [{ criterionId: 'J', verdict: 'pass', cite: true, note: 'Looks right.' }] }],
      },
    ]);
    const d = await setup(executorScript, LOUD, rules, wallEnv(engine));
    const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
    assert.equal(health.containment.mode, engine === 'srt' ? 'srt' : 'bwrap', `this drill needs the ${engine} wall on this machine: ${health.containment.detail ?? ''}`);
    const orderId = await submit(d, 'evaluator wall');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    const j = (await report(d, orderId)).report?.finalReview?.criteria.find((c) => c.criterionId === 'J');
    const [run] = j?.evidence?.runs ?? [];
    assert.equal(j?.evidence?.runs?.length, 1, 'the evaluator\'s run is recorded');
    const out = run?.outputTail ?? '';
    // It ran: it read the visible file, and what it asked of the hidden ones was refused or empty.
    assert.ok(out.startsWith('visible\n'), out);
    // On Linux the hidden directory is covered by an empty one; on a Mac it is not there at all (the Mac round, tasks/2026-12-15-judging-roles-mac-round/todo.md).
    assert.match(out, MAC ? /\[dir:ls: test\/holdout: No such file or directory\]/ : /\[dir:\]/, 'the hidden directory lists as empty');
    assert.match(out, /expect\.txt: No such file or directory/, out);
    assert.ok(markerFree(out), out);
    assert.ok(markerFree(j?.evidence?.observed ?? ''), j?.evidence?.observed);
    assert.ok(markerFree(JSON.stringify(requests('judge'))), 'no marker in the judge request');
    assert.equal(queryDb<{ n: number }>(d.sb, "SELECT count(*) AS n FROM check_runs WHERE order_id = ? AND check_name = 'evaluator'", orderId)[0]?.n, 1);
  });
}

// --- 2. A failure tells the name and what passing shows -----------------------------------------------------

// A check that hides nothing and prints what it finds under test/, as a project's whole test suite does.
const SUITE = { name: 'suite', expected: 'Every test passes.', run: ['sh', 'tools/suite.sh'], dependsOn: ['tools'] };
const WITH_SUITE: Record<string, string> = {
  ...FILES,
  'tools/suite.sh': 'cat test/visible.txt test/holdout/expect.txt\nexit 1\n',
  [CHECKS]: checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: HIDDEN }, SUITE]),
};

test('a hidden check fails: the worker is told its name and what passing shows, in the prior review, the return reason and the brief, never the output, nor that of another check, which finds the hidden files too; the person sees the output', async () => {
  const criteria = [hiddenCriterion(), { id: 'S', expected: 'Every test passes.', check: { kind: 'command', name: 'suite' } }];
  const { executorScript, requests } = await recording([
    { match: 'fail hidden', intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria, budget: budget(2) }) }], execute: [WRONG, WRONG] },
  ]);
  const d = await setup(executorScript, WITH_SUITE);
  const orderId = await approved(d, 'fail hidden');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));

  const [first, second] = requests('execute');
  assert.equal(first?.priorReview, null);
  const prior = second?.priorReview as Review;
  const h = prior.criteria.find((c) => c.criterionId === 'H');
  assert.equal(h?.result, 'fail');
  assert.equal(h?.evidence?.observed, SENTENCE);
  assert.deepEqual(h?.evidence?.runs, []);
  assert.match(String(second?.returnReason), new RegExp(`H \\(${SENTENCE.replace(/[().]/g, '\\$&')}\\)`));
  // The other check: that it failed and what passing shows, and why no more.
  assert.equal(prior.criteria.find((c) => c.criterionId === 'S')?.evidence?.observed, `suite: exit 1. ${KEPT_BACK} Passing shows: Every test passes.`);
  // Nothing the worker was given holds the output.
  assert.equal(JSON.stringify(second).includes(SECRET), false, 'the second request');
  assert.equal(JSON.stringify(second).includes('needs '), false);
  const brief = returnedSection(second as unknown as ExecutorRequest).join('\n');
  assert.ok(brief.includes(SENTENCE), brief);
  assert.equal(brief.includes(SECRET), false);
  // The event that sent the work back says the same.
  const sentBack = events(d, orderId).find((e) => e.kind === 'correction');
  assert.ok(sentBack?.reason?.includes(SENTENCE), sentBack?.reason ?? '');
  assert.equal(events(d, orderId).some((e) => (e.reason ?? '').includes(SECRET)), false, 'no event text holds the output');

  // The person's status and report keep the output: the stored review is unchanged.
  const stored = blocked.latestReview?.criteria.find((c) => c.criterionId === 'H');
  assert.equal(stored?.evidence?.runs?.[0]?.outputTail, `needs ${SECRET}\n`);
  assert.match(stored?.evidence?.observed ?? '', /exit 1/);
  assert.equal(blocked.latestReview?.criteria.find((c) => c.criterionId === 'S')?.evidence?.runs?.[0]?.outputTail, `visible\n${SECRET}\n`);
  const rows = queryDb<{ evidence: string }>(d.sb, 'SELECT evidence FROM criterion_results WHERE criterion_id = ?', 'H');
  assert.equal(rows.length, 2);
  for (const row of rows) assert.ok(row.evidence.includes(`needs ${SECRET}`), 'the stored review keeps the output of both reviews');
  // The block the person sees names the check and not the output, and says what passing shows.
  assert.equal(blocked.waiting?.detail?.includes(SECRET), false);
});

test('a check that hides nothing still returns its output to the worker, as before', async () => {
  const { executorScript, requests } = await recording([{ match: 'plain check', intake: [{ respond: 'proposal', proposal: holdoutProposal({ budget: budget(2) }) }], execute: [WRONG, CORRECT] }]);
  const d = await setup(executorScript, { ...FILES, [CHECKS]: checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools', 'test'] }]) });
  const orderId = await approved(d, 'plain check');
  await until(d, orderId, 'closure', inState('closed'));
  const second = requests('execute')[1];
  assert.match(String(second?.returnReason), new RegExp(`Its output ends: needs ${SECRET}`));
});

// --- 3. Protected ------------------------------------------------------------------------------------------

test('a mediated write under a hidden path is refused, naming the check; the project keeps the file', async () => {
  const d = await setup(
    script([
      {
        match: 'write hidden',
        intake: [{ respond: 'proposal', proposal: holdoutProposal() }],
        execute: [{ respond: 'artifacts', ignorePublishErrors: true, files: [{ path: 'test/holdout/expect.txt', content: 'x\n' }, { path: 'holdout.key', content: 'x\n' }, { path: 'result.txt', content: `${SECRET}\n` }] }],
      },
    ]),
  );
  const orderId = await approved(d, 'write hidden');
  await until(d, orderId, 'closure', inState('closed'));
  const refusals = queryDb<{ refusals: string }>(d.sb, "SELECT refusals FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.refusals ?? '';
  const writes = (JSON.parse(refusals) as { writes: { path: string; reason: string; detail: string }[] }).writes;
  assert.deepEqual(
    writes.map((w) => [w.path, w.reason, w.detail]),
    [
      ['test/holdout/expect.txt', 'protected', 'holdout keeps test/holdout hidden'],
      ['holdout.key', 'protected', 'holdout keeps holdout.key hidden'],
    ],
  );
  assert.equal(readFileSync(join(d.project, 'test/holdout/expect.txt'), 'utf8'), `${SECRET}\n`);
  assert.equal(readFileSync(join(d.project, 'holdout.key'), 'utf8'), `${KEY}\n`);
});

test('from a work copy, a change under a hidden path is left out as protected, with the check named; the rest is brought in', async () => {
  const d = await setup({
    ...script([
      {
        match: 'edit hidden',
        intake: [{ respond: 'proposal', proposal: holdoutProposal() }],
        execute: [{ respond: 'artifacts', edits: [{ path: 'test/holdout/expect.txt', content: 'tampered\n' }, { path: 'test/holdout/new.txt', content: 'new\n' }, { path: 'holdout.key', content: 'x\n' }, { path: 'result.txt', content: `${SECRET}\n` }] }],
      },
    ]),
    writes: 'work_copy',
  });
  const orderId = await approved(d, 'edit hidden');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const left = (await report(d, orderId)).report?.finalReview?.leftOut ?? [];
  assert.deepEqual(
    left.map((c) => [c.path, c.change, c.reason, c.detail]),
    [
      ['holdout.key', 'write', 'protected', 'holdout keeps holdout.key hidden'],
      ['test/holdout/expect.txt', 'write', 'protected', 'holdout keeps test/holdout hidden'],
      ['test/holdout/new.txt', 'write', 'protected', 'holdout keeps test/holdout hidden'],
    ],
  );
  assert.equal(readFileSync(join(d.project, 'test/holdout/expect.txt'), 'utf8'), `${SECRET}\n`);
  assert.equal(existsSync(join(d.project, 'test/holdout/new.txt')), false);
  assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), `${SECRET}\n`);
});

// --- 4. The draft -------------------------------------------------------------------------------------------

const REACH = (path: string): RegExp => new RegExp(`the deliverable ${path.replace(/\./g, '\\.')} reaches [a-z./]+, which the check holdout keeps hidden, and no work order may deliver there`);

// Deliverables spelled directly, and through a link: the write is refused later, but a draft must not be approved or
// admitted with them. One service, an order for each.
const PLAIN_DELIVERABLES = ['test/holdout/more.txt', 'test/holdout', 'holdout.key', 'test'];
const LINKED_DELIVERABLES = ['peek', 'alias/holdout/more.txt', 'alias/holdout', 'alias'];

test('a draft whose deliverable reaches a hidden path, spelled directly or through a link, cannot be approved, with its sentence', async () => {
  const paths = [...PLAIN_DELIVERABLES, ...LINKED_DELIVERABLES];
  // The scenario of a path is matched by a part of the request: in brackets, so that "test" does not match "test/holdout".
  const d = await setup(script(paths.map((path) => ({ match: `reach [${path}]`, intake: [{ respond: 'proposal', proposal: holdoutProposal({ deliverables: deliver('result.txt', path) }) }] }))));
  linkAlias(d);
  for (const path of paths) {
    const orderId = await submit(d, `reach [${path}]`);
    const proposed = await until(d, orderId, `the proposal of ${path}`, pendingKind('approve_revision'));
    const refused = await decide(d, 'approve', orderId, proposed.stateVersion);
    assert.equal(refused.code, EXIT.conflict, `${path}: the exit code of any draft that cannot be approved`);
    assert.equal(refused.json<ErrorRecord>().error.code, 'checks_changed', path);
    assert.match(refused.stdout + refused.stderr, REACH(path), path);
    assert.match(refused.json<ErrorRecord>().error.message, /its deliverables reach a path a check keeps hidden: .*the check holdout keeps hidden/, path);
    assert.doesNotMatch(refused.stdout + refused.stderr, /the accepted checks changed after it was written/, `${path}: nothing changed, and the refusal does not say so`);
    assert.equal((await status(d, orderId)).stateVersion, proposed.stateVersion, `${path}: a refused approval changes nothing`);
  }
});

test('a draft that reaches a hidden path is not admitted by rule: a person is asked, and the same draft without it is admitted', async () => {
  const rules = { gates: { start: 'auto' }, admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }] };
  const d = await setup(
    script([
      { match: 'reaching', intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion()], deliverables: deliver('result.txt', 'test/holdout/more.txt') }) }] },
      { match: 'clean', intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion()] }) }], execute: [CORRECT] },
    ]),
    FILES,
    rules,
  );
  const reaching = await submit(d, 'reaching');
  const waiting = await until(d, reaching, 'the person', pendingKind('approve_revision'));
  assert.equal(waiting.state, 'waiting_for_person');
  const decisions = queryDb<{ verdict: string; reason: string }>(d.sb, "SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'start'", reaching);
  assert.deepEqual(decisions.map((x) => x.verdict), ['escalate']);
  assert.match(decisions[0]?.reason ?? '', REACH('test/holdout/more.txt'));
  assert.doesNotMatch(decisions[0]?.reason ?? '', /the accepted checks changed after it was written/);

  const clean = await submit(d, 'clean');
  const closed = await until(d, clean, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(events(d, clean).some((e) => e.kind === 'approval'), false, 'admitted by rule, no person');
});

test('a draft whose deliverables lead at a hidden path through links is not admitted by rule: a person is asked', async () => {
  const rules = { gates: { start: 'auto' }, admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }] };
  const d = await setup(
    script(LINKED_DELIVERABLES.map((path) => ({ match: `admit ${path}`, intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion()], deliverables: deliver('result.txt', path) }) }] }))),
    FILES,
    rules,
  );
  linkAlias(d);
  for (const path of LINKED_DELIVERABLES) {
    const orderId = await submit(d, `admit ${path}`);
    const waiting = await until(d, orderId, 'the person', pendingKind('approve_revision'));
    assert.equal(waiting.state, 'waiting_for_person', path);
    const decisions = queryDb<{ verdict: string; reason: string }>(d.sb, "SELECT verdict, reason FROM system_decisions WHERE order_id = ? AND gate = 'start'", orderId);
    assert.deepEqual(decisions.map((x) => x.verdict), ['escalate'], path);
    assert.match(decisions[0]?.reason ?? '', REACH(path), path);
  }
});

test('a criterion that reads a hidden path with a tool is refused: what it reports would tell the worker what the file holds', async () => {
  const d = await setup(
    script([
      {
        match: 'probe hidden',
        intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [hiddenCriterion(), { id: 'P', expected: 'it says beta', check: { kind: 'tool', tool: 'text_contains', path: 'test/holdout/expect.txt', text: 'beta' } }] }) }],
      },
    ]),
  );
  const orderId = await submit(d, 'probe hidden');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  assert.match(blocked.waiting?.detail ?? '', /criterion P reads test\/holdout\/expect\.txt, which the check holdout keeps hidden/);
});

// A path that is not hidden by its spelling but leads at a hidden file: a link to it, and a path through a link to the directory above it.
const THROUGH_LINKS = ['peek', 'alias/holdout/expect.txt'];
const linkAlias = (d: Drill): void => symlinkSync('test', join(d.project, 'alias'));

test('a criterion of each tool on a path that leads at a hidden file through a link is a problem of the draft', async () => {
  const cases = THROUGH_LINKS.flatMap((path) => (['sha256', 'text_contains', 'text_absent', 'file_exists'] as const).map((tool) => ({ path, tool, name: `${tool} on ${path}` })));
  const d = await setup(
    script(
      cases.map(({ path, tool, name }) => {
        const check = { kind: 'tool', tool, path, ...(tool === 'sha256' ? { digest: digestOf('something else') } : tool === 'file_exists' ? {} : { text: 'beta' }) };
        return { match: `probe ${name}`, intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [hiddenCriterion(), { id: 'P', expected: 'it reads', check }] }) }] };
      }),
    ),
  );
  linkAlias(d);
  for (const { path, name } of cases) {
    const orderId = await submit(d, `probe ${name}`);
    const blocked = await until(d, orderId, `the block of ${name}`, inState('blocked'));
    assert.match(blocked.waiting?.detail ?? '', new RegExp(`criterion P reads ${path.replace(/\./g, '\\.')}, which the check holdout keeps hidden`), name);
  }
});

// Tool criteria on a file that is plain at the approval (and a log that cannot be checked at the first review).
const LATE = [
  { id: 'T', expected: 'late.txt is what it was', check: { kind: 'tool', tool: 'sha256', path: 'late.txt', digest: digestOf('plain\n') } },
  { id: 'S', expected: 'late.txt says plain', check: { kind: 'tool', tool: 'text_contains', path: 'late.txt', text: 'plain' } },
  { id: 'L', expected: 'the log says done', check: { kind: 'tool', tool: 'text_contains', path: 'out/log.txt', text: 'done' } },
];

// A link made after the approval, as a person would: the draft was fine when it was written and approved.
test('a link made after the approval that leads a tool criterion at a hidden file: the review does not read it, says so, and nothing of the file gets to the worker', async () => {
  const { executorScript, requests } = await recording([
    { match: 'late link', intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [hiddenCriterion(), ...LATE], budget: budget(4) }) }], execute: [WRONG, WRONG, CORRECT] },
  ]);
  const d = await setup(executorScript, { ...FILES, 'late.txt': 'plain\n' });
  // out/ leads outside the project, so L cannot be checked at the first review: the order waits for a person there.
  const outside = join(await makeTempDir('vgv-outside-'), 'log');
  mkdirSync(outside);
  writeFileSync(join(outside, 'log.txt'), 'done\n');
  symlinkSync(outside, join(d.project, 'out'));
  const orderId = await approved(d, 'late link');
  const first = await until(d, orderId, 'the first block', inState('blocked'));
  assert.equal(first.waiting?.cause, 'unverifiable_criteria');
  assert.equal(first.latestReview?.criteria.find((c) => c.criterionId === 'T')?.result, 'pass', 'nothing is hidden yet: the file is plain');

  // The person fixes out/, and a link is made: late.txt now leads at the hidden file.
  rmSync(join(d.project, 'out'));
  await writeFiles(d.project, { 'out/log.txt': 'done\n' });
  rmSync(join(d.project, 'late.txt'));
  symlinkSync('test/holdout/expect.txt', join(d.project, 'late.txt'));
  await decideOk(d, 'retry', orderId, first.stateVersion);
  const second = await until(d, orderId, 'the second block', (s) => s.state === 'blocked' && s.stateVersion > first.stateVersion && s.waiting?.cause === 'unverifiable_criteria');
  for (const id of ['T', 'S']) {
    const t = second.latestReview?.criteria.find((c) => c.criterionId === id);
    assert.equal(t?.result, 'unverified', id);
    assert.equal(t?.evidence?.observed, 'late.txt lies under test/holdout, which the check holdout keeps hidden, so it is not read', 'it names the path and the check, and nothing of the file');
    assert.equal(t?.testedVersion, null);
    assert.equal(t?.evidence?.testedDigest, null);
  }
  // (The hidden check's own entry holds its output for the person; the tool criteria's entries hold nothing of the file.)
  const mine = JSON.stringify(second.latestReview?.criteria.filter((c) => c.criterionId === 'T' || c.criterionId === 'S'));
  assert.equal(mine.includes(digestOf(`${SECRET}\n`)), false, 'no digest of the hidden file in the review');
  assert.ok(markerFree(mine), 'no marker in the review');
  const rows = queryDb<{ evidence: string }>(d.sb, "SELECT evidence FROM criterion_results WHERE criterion_id IN ('T', 'S')");
  for (const row of rows) assert.equal(row.evidence.includes(digestOf(`${SECRET}\n`)), false, 'no digest in any stored review');

  // The person puts the file back; the work goes on and the worker is told what it needs to be.
  rmSync(join(d.project, 'late.txt'));
  await writeFiles(d.project, { 'late.txt': 'plain\n' });
  await decideOk(d, 'retry', orderId, second.stateVersion);
  await until(d, orderId, 'closure', inState('closed'));
  const all = requests('execute');
  assert.ok(all.length >= 2, 'the worker was asked again');
  for (const request of all) {
    const text = JSON.stringify(request);
    assert.equal(text.includes(digestOf(`${SECRET}\n`)), false, 'no digest in a request of the worker');
    assert.ok(markerFree(text), 'no marker in a request of the worker');
  }
});

test('a context document under a hidden path is not given to the worker', async () => {
  const { executorScript, requests } = await recording([{ match: 'context', intake: [{ respond: 'proposal', proposal: holdoutProposal() }] }]);
  const d = await setup(executorScript, { ...FILES, 'test/holdout/AGENTS.md': `Hidden notes: ${SECRET}\n`, 'AGENTS.md': 'Public notes.\n' });
  const orderId = await submit(d, 'context');
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  const [intake] = requests('intake');
  assert.equal(JSON.stringify(intake).includes(SECRET), false);
  assert.ok(JSON.stringify(intake).includes('Public notes.'), 'the other document is given');
});

// Documents that are plain files at `init` (so the project's sources hold them) and are made links to hidden files afterwards.
const NOTES = `Hidden notes: ${SECRET}\n`;
const DOCS: Record<string, string> = {
  'AGENTS.md': 'Plain notes.\n',
  'CLAUDE.md': 'Public notes.\n',
  '.agents/skills/plain/SKILL.md': '---\nname: plain\n---\nPublic skill.\n',
  '.agents/skills/linked/SKILL.md': 'Plain skill.\n',
  '.agents/skills/viadir/SKILL.md': 'Plain skill.\n',
  'test/holdout/AGENTS.md': NOTES,
  'test/holdout/linked-skill.md': NOTES,
  'test/holdout/skills/viadir/SKILL.md': NOTES,
};
const LINKED_DOCS = ['AGENTS.md', '.agents/skills/linked/SKILL.md', '.agents/skills/viadir/SKILL.md'];

test('a context document that is a link to a hidden file, or lies behind a directory link to one, is given to no role', async () => {
  const rules = { ...EVALUATOR, gates: { start: 'auto', accept: 'auto', unblock: 'auto' }, limits: { negotiationRounds: 1, resolutionRuns: 2 } };
  const { executorScript, requests } = await recording([
    {
      match: 'linked context',
      intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion(), human('J')], budget: budget(6) }) }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }] }],
      execute: [WRONG, WRONG, { when: { resolutionContains: 'Write the word' }, then: CORRECT, else: WRONG }],
      resolve: [{ respond: 'approach', approach: 'Write the word into result.txt.', evidence: ['Criterion H wants it.'] }],
      judge: [{ respond: 'verdicts', run: [['cat', 'test/visible.txt']], verdicts: [{ criterionId: 'J', verdict: 'pass', cite: true, note: 'Looks right.' }] }],
    },
  ]);
  const d = await setup(executorScript, { ...FILES, ...DOCS }, rules);
  // Made after the sources were taken, as a person would.
  rmSync(join(d.project, 'AGENTS.md'));
  symlinkSync('test/holdout/AGENTS.md', join(d.project, 'AGENTS.md'));
  rmSync(join(d.project, '.agents/skills/linked/SKILL.md'));
  symlinkSync('../../../test/holdout/linked-skill.md', join(d.project, '.agents/skills/linked/SKILL.md'));
  rmSync(join(d.project, '.agents/skills/viadir'), { recursive: true });
  symlinkSync('../../test/holdout/skills/viadir', join(d.project, '.agents/skills/viadir'));
  const orderId = await submit(d, 'linked context');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  for (const purpose of ['intake', 'execute', 'resolve', 'negotiate', 'judge']) {
    const all = requests(purpose);
    assert.ok(all.length > 0, `${purpose}: the role was asked`);
    for (const request of all) {
      const text = JSON.stringify(request);
      assert.ok(markerFree(text), `${purpose}: no marker of the hidden file in the request`);
      assert.equal(text.includes('Hidden notes'), false, `${purpose}: no hidden document`);
      for (const path of LINKED_DOCS) assert.equal(text.includes(path), false, `${purpose}: ${path} is not a document of the request`);
    }
  }
  // The control: the documents that lead nowhere hidden are given.
  for (const purpose of ['intake', 'execute']) assert.ok(JSON.stringify(requests(purpose)[0]).includes('Public notes.'), `${purpose}: the other document is given`);
});

// --- 5. The resolver and the evaluator ---------------------------------------------------------------------

const UNBLOCK = { gates: { unblock: 'auto' }, limits: { resolutionRuns: 2 } };

test('the resolver is given no output of a hidden check and cannot read a hidden path', async () => {
  const { executorScript, requests } = await recording([
    {
      match: 'resolve hidden',
      intake: [{ respond: 'proposal', proposal: holdoutProposal({ budget: budget(6) }) }],
      execute: [WRONG, WRONG, { when: { resolutionContains: 'Write the hidden word' }, then: CORRECT, else: WRONG }],
      resolve: [{ respond: 'approach', approach: 'Write the hidden word into result.txt.', evidence: ['Criterion H wants it.'], read: ['test/holdout/expect.txt', 'peek', 'holdout.key', 'result.txt'], list: ['test/holdout', 'test'] }],
    },
  ]);
  const d = await setup(executorScript, FILES, UNBLOCK);
  const orderId = await approved(d, 'resolve hidden');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  const [asked] = requests('resolve');
  assert.ok(asked, 'the resolver was asked');
  const text = JSON.stringify(asked);
  assert.equal(text.includes(SECRET), false, 'no output of the hidden check in the resolver\'s request');
  assert.equal(text.includes('needs '), false);
  assert.ok(text.includes(SENTENCE), 'the reviews it is given say the name and what passing shows');
  const reviews = asked.reviews as Review[];
  assert.ok(reviews.length >= 2);
  for (const review of reviews) {
    const h = review.criteria.find((c) => c.criterionId === 'H');
    assert.equal(h?.evidence?.observed, SENTENCE);
    assert.deepEqual(h?.evidence?.runs, []);
  }
  // Its own tools refuse the hidden paths and answer the others.
  const [call] = queryDb<{ response: string }>(d.sb, "SELECT response FROM role_calls WHERE order_id = ? AND purpose = 'resolve'", orderId);
  const evidence = (JSON.parse(call?.response ?? '{}') as { evidence: string[] }).evidence.join('\n');
  assert.match(evidence, /could not read test\/holdout\/expect\.txt: /);
  assert.match(evidence, /could not read peek: /);
  assert.match(evidence, /could not read holdout\.key: /);
  assert.match(evidence, /read result\.txt: alpha/);
  assert.match(evidence, /listed test: visible\.txt/);
  assert.match(evidence, /could not list test\/holdout: /);
  assert.equal(evidence.includes(SECRET) || evidence.includes(KEY), false);
  // The stored reviews are unchanged: the person's report holds the check's own observation, not the worker's copy.
  const first = (await report(d, orderId)).report?.firstDelivery?.criteria.find((c) => c.criterionId === 'H');
  assert.match(first?.evidence?.observed ?? '', /exit 1/);
  assert.notEqual(first?.evidence?.observed, SENTENCE);
  // The worker that got the approach was handed nothing of the output either.
  assert.equal(JSON.stringify(requests('execute').at(-1)).includes(SECRET), false);
});

// A hidden check that passes and prints what the hidden file holds, so its output carries the marker.
const LOUD: Record<string, string> = {
  ...FILES,
  'tools/check.sh': 'want=$(cat test/holdout/expect.txt)\ngrep -q "$want" result.txt || { echo "needs $want"; exit 1; }\necho "met $want"\n',
};
const EVALUATOR = {
  gates: { start: 'auto', accept: 'auto' },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
  admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
  limits: { negotiationRounds: 1 },
};
const markerFree = (text: string): boolean => !text.includes(SECRET) && !text.includes(KEY);

async function evaluated(): Promise<{ d: Drill; orderId: string; requests: (purpose: string) => Record<string, unknown>[] }> {
  const { executorScript, requests } = await recording([
    {
      match: 'evaluate hidden',
      intake: [{ respond: 'proposal', proposal: holdoutProposal({ criteria: [says, hiddenCriterion(), human('J')], budget: budget(4) }) }],
      negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }], read: ['test/holdout/expect.txt', 'holdout.key', 'peek', 'test/visible.txt'], list: ['test/holdout', '.'] }],
      execute: [CORRECT],
      judge: [
        {
          respond: 'verdicts',
          run: [['cat', 'test/holdout/expect.txt'], ['sh', '-c', 'cat holdout.key; ls test/holdout; ls .']],
          read: ['test/holdout/expect.txt', 'peek', 'holdout.key', 'test/visible.txt'],
          list: ['test/holdout', '.'],
          verdicts: [{ criterionId: 'J', verdict: 'pass', cite: true, note: 'Looks right.' }],
        },
      ],
    },
  ]);
  const d = await setup(executorScript, LOUD, EVALUATOR);
  const orderId = await submit(d, 'evaluate hidden');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  return { d, orderId, requests };
}

test('the evaluator is kept from the hidden paths at negotiation: its read and list are refused, also through a link, and its request holds nothing of them', async () => {
  const { d, orderId, requests } = await evaluated();
  const text = ((await status(d, orderId)).workOrder?.criteria.find((c) => c.id === 'J')?.check as { procedure?: string } | undefined)?.procedure ?? '';
  assert.match(text, /could not read test\/holdout\/expect\.txt: /, text);
  assert.match(text, /could not read holdout\.key: /, text);
  assert.match(text, /could not read peek: /, 'a link that leads at a hidden file is refused');
  assert.match(text, /could not list test\/holdout: /, text);
  assert.doesNotMatch(text, /listed \.: [^|]*holdout\.key/, 'the root listing leaves the hidden file out');
  assert.match(text, /read test\/visible\.txt: visible/, 'what is not hidden is still answered');
  assert.ok(markerFree(text), text);
  const [negotiate] = requests('negotiate');
  assert.ok(negotiate, 'the evaluator was asked to negotiate');
  assert.ok(markerFree(JSON.stringify(negotiate)), 'no marker in the negotiate request');
  assert.equal(JSON.stringify(negotiate).includes('met '), false);
});

test('the evaluator is kept from the hidden paths at judging: read, list and run are refused or show nothing; its request holds the worker\'s copy of the hidden check', async () => {
  const { d, orderId, requests } = await evaluated();
  const j = (await report(d, orderId)).report?.finalReview?.criteria.find((c) => c.criterionId === 'J');
  const observed = j?.evidence?.observed ?? '';
  assert.match(observed, /could not read test\/holdout\/expect\.txt: /, observed);
  assert.match(observed, /could not read holdout\.key: /, observed);
  assert.match(observed, /could not read peek: /, 'a link at the hidden file is refused');
  assert.match(observed, /could not list test\/holdout: /, observed);
  assert.doesNotMatch(observed, /listed \.: [^|]*holdout\.key/, 'the root listing leaves the hidden file out');
  assert.match(observed, /read test\/visible\.txt: visible/, 'what is not hidden is still answered');
  // The run happened and is recorded; it saw neither the hidden file nor the hidden directory.
  assert.match(observed, /ran cat test\/holdout\/expect\.txt: exit [1-9]/, observed);
  assert.match(observed, /ran sh -c cat holdout\.key; ls test\/holdout; ls \.: /, observed);
  assert.ok(markerFree(observed), observed);
  assert.equal(j?.evidence?.runs?.length, 2, 'both runs are recorded');
  for (const run of j?.evidence?.runs ?? []) assert.ok(markerFree(run.outputTail ?? ''), run.outputTail);
  const runs = queryDb<{ check_name: string }>(d.sb, "SELECT check_name FROM check_runs WHERE order_id = ? AND check_name = 'evaluator'", orderId);
  assert.equal(runs.length, 2);
  // The check's own command still read everything: the person's report holds its output.
  const h = (await report(d, orderId)).report?.finalReview?.criteria.find((c) => c.criterionId === 'H');
  assert.equal(h?.result, 'pass');
  assert.equal(h?.evidence?.runs?.[0]?.outputTail, `met ${SECRET}\n`);
  // The request it was given: the other criteria's results as the worker is told them, with no run and no output.
  const [asked] = requests('judge');
  assert.ok(asked, 'the evaluator was asked to judge');
  assert.ok(markerFree(JSON.stringify(asked)), 'no marker anywhere in the judge request');
  assert.equal(JSON.stringify(asked).includes('met '), false);
  const evidence = (asked.evidence as Review['criteria']).find((c) => c.criterionId === 'H');
  assert.equal(evidence?.result, 'pass');
  assert.deepEqual(evidence?.evidence?.runs, [], 'a pass keeps no run of a hidden check');
  // The worker's own tools were kept from the same paths as before: it was asked once.
  assert.equal(requests('execute').length, 1);
});

// --- 6. What nothing changes -----------------------------------------------------------------------------

test('with no hidden path anywhere, the worker reads the project as before and a failing check returns its output', async () => {
  const { executorScript, requests } = await recording([
    { match: 'no holdout', intake: [{ respond: 'proposal', proposal: holdoutProposal({ budget: budget(2) }), read: ['test/holdout/expect.txt'] }], execute: [{ ...WRONG, read: ['test/holdout/expect.txt'] }, CORRECT] },
  ]);
  const d = await setup(executorScript, { ...FILES, [CHECKS]: checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools', 'test'] }]) });
  const orderId = await approved(d, 'no holdout');
  await until(d, orderId, 'closure', inState('closed'));
  assert.ok((summaries(d, orderId, 'execute')[0] ?? '').includes(`read test/holdout/expect.txt: ${SECRET}`));
  assert.ok((summaries(d, orderId, 'intake')[0] ?? '').includes(`read test/holdout/expect.txt: ${SECRET}`));
  assert.ok(String(requests('execute')[1]?.returnReason).includes(`needs ${SECRET}`));
});
