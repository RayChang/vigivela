// The evaluator at the accept gate, without a service: which criteria it judges,
// what each of its verdicts becomes, what the service concludes from them, and the
// words it records and says.
import { test } from 'bun:test';
import assert from 'node:assert/strict';
import type { CommandRun, Criterion, WorkOrder } from '../../src/core/contracts.ts';
import type { OrderId, ProjectId } from '../../src/core/ids.ts';
import {
  CANNOT_JUDGE,
  evaluatorCriteria,
  judgeFailureSentence,
  failedBeside,
  howSettled,
  findingsInProject,
  judgedReviews,
  judgeVerdict,
  judgmentConclusion,
  leftToPerson,
  NO_RUN_CITED,
  RUN_CAP,
  RUN_EMPTY,
  RUN_NOT_ALLOWED,
  runSeconds,
  type CallRun,
  type Judged,
} from '../../src/engine/judging.ts';
import { startsWork } from '../../src/engine/run-kind.ts';
import { parseJudgeResponse, type CriterionVerdict } from '../../src/executor/roles.ts';

const human = (id: string, extra: Record<string, unknown> = {}): Criterion => ({ id, expected: `${id} reads well`, check: { kind: 'human', instructions: `Look at ${id}.`, ...extra } }) as Criterion;
const tool: Criterion = { id: 'A', expected: 'result.txt says alpha', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'alpha' } };

function agreement(criteria: Criterion[]): WorkOrder {
  return {
    schemaVersion: 1,
    projectId: 'prj_1' as ProjectId,
    orderId: 'ord_1' as OrderId,
    revision: 1,
    source: { kind: 'direct', interface: 'cli', requester: null },
    originalRequest: 'r',
    goal: 'g',
    scope: null,
    constraints: [],
    deliverables: [{ path: 'result.txt', description: 'd' }],
    criteria,
    requiredCapabilities: ['workspace.write'],
    authorization: null,
    budget: null,
    stopConditions: [],
    openQuestions: [],
    impactStudy: null,
    contextVersions: [],
    baseline: null,
  };
}

const ran = (runId: string, over: Partial<CommandRun> = {}): CommandRun => ({ runId, exitCode: 0, signal: null, timedOut: false, durationMs: 5, outputBytes: 3, outputDigest: 'sha256:o', outputTail: 'ok\n', ...over });
const done = (runId: string): CallRun => ({ runId, outcome: 'completed', result: ran(runId) });
const verdict = (criterionId: string, v: CriterionVerdict['verdict'], runs: string[] = [], note = `${criterionId} noted`): CriterionVerdict => ({ criterionId, verdict: v, runs, note });

// --- Which criteria are the evaluator's ----------------------------------------------

test('the evaluator judges a human check that holds a procedure and no mark; the others are a person\'s, each with its reason', () => {
  const work = agreement([
    tool,
    human('P', { procedure: 'Read P.' }),
    human('M', { procedure: 'Read M.', needsPerson: { by: 'worker', reason: 'x' } }),
    human('E', { needsPerson: { by: 'evaluator', reason: 'taste' } }),
    human('N'),
  ]);
  assert.deepEqual(evaluatorCriteria(work), [{ criterionId: 'P', expected: 'P reads well', procedure: 'Read P.' }]);
  assert.deepEqual(leftToPerson(work), [
    { criterionId: 'M', why: 'marked as needing a person' },
    { criterionId: 'E', why: 'marked as needing a person' },
    { criterionId: 'N', why: 'no procedure was agreed' },
  ]);
  assert.deepEqual(evaluatorCriteria(agreement([tool, human('N')])), []);
});

// --- What each verdict becomes ----------------------------------------------------------

test('a pass that cites only a run whose result says it hit its time limit waits for a person, whatever outcome was recorded', () => {
  const odd: CallRun = { runId: 'run_odd', outcome: 'completed', result: ran('run_odd', { exitCode: null, timedOut: true }) };
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_odd']), [odd]), { criterionId: 'H', kind: 'pending', why: NO_RUN_CITED, note: 'H noted' });
});

test('a pass counts only when it cites a run of this call that ended by itself; every other pass, and cannot_judge, waits for a person; a fail fails', () => {
  const runs: CallRun[] = [
    done('run_ok'),
    { runId: 'run_slow', outcome: 'timed_out', result: ran('run_slow', { exitCode: null, timedOut: true }) },
    { runId: 'run_stopped', outcome: 'stopped', result: null },
    { runId: 'run_open', outcome: null, result: null },
    { runId: 'run_interrupted', outcome: 'interrupted', result: null },
  ];
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_ok']), runs), { criterionId: 'H', kind: 'pass', runs: 1, note: 'H noted' });
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_ok', 'run_slow', 'run_nobody']), runs), { criterionId: 'H', kind: 'pass', runs: 1, note: 'H noted' });
  const waits = { criterionId: 'H', kind: 'pending', why: NO_RUN_CITED, note: 'H noted' };
  assert.deepEqual(judgeVerdict(verdict('H', 'pass'), runs), waits, 'no run cited');
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_nobody']), runs), waits, 'an unknown ID, or a run of another call');
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_slow']), runs), waits, 'a run that timed out');
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_stopped', 'run_open', 'run_interrupted']), runs), waits, 'a run that was stopped or never ended');
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_ok']), []), waits, 'a call that ran nothing');
  // The exit status is evidence and not a condition: a procedure may expect a command to fail.
  const failing: CallRun = { runId: 'run_1', outcome: 'completed', result: ran('run_1', { exitCode: 3 }) };
  assert.deepEqual(judgeVerdict(verdict('H', 'pass', ['run_1']), [failing]), { criterionId: 'H', kind: 'pass', runs: 1, note: 'H noted' });
  assert.deepEqual(judgeVerdict(verdict('H', 'cannot_judge', ['run_ok']), runs), { criterionId: 'H', kind: 'pending', why: CANNOT_JUDGE, note: 'H noted' });
  assert.deepEqual(judgeVerdict(verdict('H', 'fail', []), runs), { criterionId: 'H', kind: 'fail', note: 'H noted' });
  assert.equal(NO_RUN_CITED, 'the pass cites no run the service recorded');
  assert.equal(CANNOT_JUDGE, 'the evaluator cannot judge it');
});

test('each verdict is recorded as a review entry with evidence of tool evaluator; a criterion left pending keeps reviewer person', () => {
  const by = { actor: 'evaluator:scripted:default', version: 'result.txt@sha256:x', now: '2026-12-14T00:00:00.000Z' };
  const { reviews, judged } = judgedReviews([verdict('P', 'pass', ['run_ok']), verdict('Q', 'pass'), verdict('F', 'fail'), verdict('C', 'cannot_judge', ['run_ok'])], [done('run_ok')], by);
  assert.deepEqual(
    judged.map((j) => [j.criterionId, j.kind]),
    [['P', 'pass'], ['Q', 'pending'], ['F', 'fail'], ['C', 'pending']],
  );
  assert.deepEqual(reviews[0], {
    criterionId: 'P',
    result: 'pass',
    testedVersion: by.version,
    reviewer: by.actor,
    evidence: { tool: 'evaluator', args: { verdict: 'pass', how: 'read' }, passed: true, observed: 'P noted', testedDigest: null, checkedAt: by.now, runs: [ran('run_ok')] },
  });
  assert.deepEqual(reviews[1], {
    criterionId: 'Q',
    result: 'pending',
    testedVersion: null,
    reviewer: 'person',
    evidence: { tool: 'evaluator', args: { verdict: 'pass' }, passed: false, observed: 'Q noted', testedDigest: null, checkedAt: by.now, runs: [] },
  });
  assert.deepEqual([reviews[2]?.result, reviews[2]?.reviewer, reviews[2]?.evidence?.passed, reviews[2]?.evidence?.args], ['fail', by.actor, false, { verdict: 'fail' }]);
  // A pending criterion that cites a run keeps it as evidence, though the verdict does not count.
  assert.deepEqual([reviews[3]?.result, reviews[3]?.reviewer, reviews[3]?.evidence?.runs?.length, reviews[3]?.evidence?.passed], ['pending', 'person', 1, false]);
});

test('a pass is "ran" only where the evaluator says so and a run it cites started more than a program that prints files', () => {
  const how = (said: 'ran' | 'read' | undefined, argv: string[] | null, runs = ['run_1'], timedOut = false): string => {
    const run: CallRun = { runId: 'run_1', outcome: 'completed', result: { ...ran('run_1'), timedOut }, argv };
    return howSettled({ criterionId: 'P', verdict: 'pass', runs, note: '', ...(said ? { how: said } : {}) }, [run]);
  };
  assert.equal(how('ran', ['bun', 'test', 'a.test.ts']), 'ran');
  assert.equal(how('read', ['bun', 'test', 'a.test.ts']), 'read');
  assert.equal(how(undefined, ['bun', 'test', 'a.test.ts']), 'read', 'an answer from before it was asked');
  assert.equal(how('ran', ['cat', 'a.ts']), 'read');
  assert.equal(how('ran', null), 'read');
  assert.equal(how('ran', ['bun', 'test'], ['run_2']), 'read', 'a run it does not cite');
  assert.equal(how('ran', ['bun', 'test'], ['run_1'], true), 'read', 'a run that did not end by itself');
  const prints = ['nl -ba a.ts', 'sed -n 1,20p a.ts; echo; grep -n "x; node y" b.ts | head', 'for f in a.ts b.ts; do cat "$f"; done', 'cd src && git show HEAD:a.ts 2>&1 | wc -l', 'test -f a.ts && echo yes || echo no', 'if [ -f a ]; then cat a; fi', "awk '/a|b/{print}' a.ts", 'LC_ALL=C find . -name "*.ts" | xargs grep -l x'];
  for (const script of prints) assert.equal(startsWork(['sh', '-c', script]), false, script);
  assert.equal(startsWork(['/usr/bin/env', 'cat', 'a.ts']), false);
  const starts = ['cat a.ts; bun test', 'cd app && npm test', 'printf "1 2" | node sum.js', 'for i in 1 2; do ./run.sh $i; done', 'CI=1 npx tsc --noEmit', 'timeout 20 node a.js', 'if node a.js; then echo ok; fi'];
  for (const script of starts) assert.equal(startsWork(['bash', '-lc', script]), true, script);
  assert.equal(startsWork(['sh', 'check.sh']), true);
  assert.equal(startsWork(['/usr/local/bin/node', '-e', 'console.log(1)']), true);
  assert.equal(startsWork([]), false);
});

test('a finding in a file of the candidate fails the criterion it stands nearest to, whatever its verdict; one elsewhere is only noted', () => {
  const by = { actor: 'evaluator:scripted:default', version: 'v', now: '2026-12-23T00:00:00.000Z' };
  const at = (criterionId: string, path: string, what: string) => ({ criterionId, path, what });
  const { reviews, judged } = judgedReviews(
    [verdict('P', 'pass', ['run_ok']), verdict('Q', 'cannot_judge'), verdict('F', 'fail'), verdict('N', 'pass', ['run_ok']), verdict('A', 'pass', ['run_ok'])],
    [done('run_ok')],
    by,
    {
      findings: [at('P', './src/a.ts', 'Line 3 drops the last item.'), at('P', 'src/b.ts', 'Line 9 is reversed.'), at('Q', 'src/a.ts', 'Line 5.'), at('F', 'src/a.ts', 'Line 7.'), at('N', 'src/old.ts', 'Line 1.'), at('N', '/etc/x', 'Line 2.')],
      candidate: ['src/a.ts', 'src/b.ts'],
    },
  );
  assert.deepEqual(judged, [
    { criterionId: 'P', kind: 'fail', note: 'Broken beside the criterion: src/a.ts: Line 3 drops the last item. src/b.ts: Line 9 is reversed.' },
    { criterionId: 'Q', kind: 'fail', note: 'Broken beside the criterion: src/a.ts: Line 5.' },
    { criterionId: 'F', kind: 'fail', note: 'F noted Broken beside the criterion: src/a.ts: Line 7.' },
    { criterionId: 'N', kind: 'pass', runs: 1, note: 'N noted Seen outside the files of this work: src/old.ts: Line 1. /etc/x: Line 2.' },
    { criterionId: 'A', kind: 'pass', runs: 1, note: 'A noted' },
  ]);
  // The record keeps the verdict the evaluator gave, and the files at fault.
  assert.deepEqual(reviews.map((r) => [r.result, r.reviewer, r.evidence?.passed, r.evidence?.args]), [
    ['fail', by.actor, false, { verdict: 'pass', beside: 'src/a.ts, src/b.ts' }],
    ['fail', by.actor, false, { verdict: 'cannot_judge', beside: 'src/a.ts' }],
    ['fail', by.actor, false, { verdict: 'fail', beside: 'src/a.ts' }],
    ['pass', by.actor, true, { verdict: 'pass', how: 'read' }],
    ['pass', by.actor, true, { verdict: 'pass', how: 'read' }],
  ]);
  assert.equal(reviews[0]?.evidence?.observed, 'Broken beside the criterion: src/a.ts: Line 3 drops the last item. src/b.ts: Line 9 is reversed.');
  // What failed for a finding alone is not known to fail: it makes no canary case.
  assert.deepEqual(reviews.map(failedBeside), [true, true, false, false, false]);
});

test('a finding older than the work is told and does not fail the criterion, but only in a file known to have been there', () => {
  const old = (path: string) => ({ criterionId: 'P', path, what: 'Line 3.', before: true as const });
  const became = (existed: string[], ...findings: (Omit<ReturnType<typeof old>, 'before'> & { before?: true })[]) =>
    judgedReviews([verdict('P', 'pass', ['run_ok'])], [done('run_ok')], { actor: 'e', version: 'v', now: '' }, { findings, candidate: ['src/a.ts', 'src/new.ts'], existed }).judged[0];
  assert.deepEqual(became(['src/a.ts'], old('src/a.ts:3')), { criterionId: 'P', kind: 'pass', runs: 1, note: 'P noted There before this work, and not held against it: src/a.ts: Line 3.' });
  assert.equal(became(['src/a.ts'], old('src/new.ts'))?.kind, 'fail');
  assert.equal(became(['src/a.ts'], old('src/a.ts'), { criterionId: 'P', path: 'src/a.ts', what: 'Line 9.' })?.kind, 'fail');
});

test('a finding still counts when its path is whole, quoted or followed by a line number, and when it is filed under a criterion that was not judged', () => {
  const answer = (...paths: string[]) => ({ kind: 'verdicts' as const, verdicts: [verdict('P', 'pass', ['run_ok'])], findings: paths.map((path) => ({ criterionId: 'A', path, what: 'x' })), usage: [] });
  const pathsOf = (...paths: string[]) => {
    const r = findingsInProject(answer(...paths), ['/work/att_1/tree', '/work']);
    return r.kind === 'verdicts' ? (r.findings ?? []).map((f) => f.path) : [];
  };
  assert.deepEqual(pathsOf('/work/att_1/tree/a.ts', ' `/work/src/a.ts` ', '/worker/a.ts', 'a.ts'), ['a.ts', 'src/a.ts', '/worker/a.ts', 'a.ts']);
  // The words as well: they may be read far from this machine.
  const said = findingsInProject({ kind: 'verdicts', verdicts: [verdict('P', 'pass', []), { ...verdict('Q', 'fail', []), note: 'cat /work/att_1/tree/a.ts in /work, not /worker/b.ts' }], usage: [] }, ['/work', '/work/att_1/tree']);
  assert.equal(said.kind === 'verdicts' ? said.verdicts[1]?.note : '', 'cat a.ts in the project, not /worker/b.ts');
  for (const path of ['a.ts', './a.ts', 'a.ts:3', 'a.ts:3-9', 'a.ts:3:14']) {
    const { judged, reviews } = judgedReviews([verdict('P', 'pass', ['run_ok']), verdict('Q', 'pass', ['run_ok'])], [done('run_ok')], { actor: 'e', version: 'v', now: '' }, { findings: answer(path).findings, candidate: ['a.ts'] });
    assert.deepEqual(judged.map((j) => [j.kind, j.note]), [['fail', 'Broken beside the criterion: a.ts: x'], ['pass', 'Q noted']], path);
    assert.equal(reviews[0]?.evidence?.args.beside, 'a.ts', path);
  }
});

// --- What the service concludes ------------------------------------------------------------

const pass = (id: string, runs: number): Judged => ({ criterionId: id, kind: 'pass', runs, note: 'n' });
const wait = (id: string, why: string): Judged => ({ criterionId: id, kind: 'pending', why, note: 'n' });

test('allow when every criterion left to a judgment passed, deny when one failed, escalate naming each criterion a person must judge and why', () => {
  assert.deepEqual(judgmentConclusion([pass('H1', 2), pass('H2', 1)], []), {
    verdict: 'allow',
    reason: 'The evaluator judged every criterion left to a judgment: H1 pass (2 run(s)); H2 pass (1 run(s))',
  });
  assert.deepEqual(judgmentConclusion([pass('H1', 1), { criterionId: 'H2', kind: 'fail', note: 'The title is missing.' }], []), { verdict: 'deny', reason: 'The evaluator failed H2: The title is missing.' });
  assert.equal(
    judgmentConclusion([{ criterionId: 'H1', kind: 'fail', note: 'a' }, { criterionId: 'H2', kind: 'fail', note: 'b' }], []).reason,
    'The evaluator failed H1: a; H2: b',
  );
  // A failure returns the work whatever else waits for a person.
  assert.equal(judgmentConclusion([{ criterionId: 'H1', kind: 'fail', note: 'a' }, wait('H2', CANNOT_JUDGE)], [{ criterionId: 'H3', why: 'no procedure was agreed' }]).verdict, 'deny');
  assert.deepEqual(judgmentConclusion([pass('H1', 1), wait('H2', NO_RUN_CITED), wait('H3', CANNOT_JUDGE)], [{ criterionId: 'H4', why: 'marked as needing a person' }, { criterionId: 'H5', why: 'no procedure was agreed' }]), {
    verdict: 'escalate',
    reason:
      'A person must judge H2: the pass cites no run the service recorded; H3: the evaluator cannot judge it; H4: marked as needing a person; H5: no procedure was agreed.',
  });
  // What the evaluator passed is not enough where a criterion it was not asked about waits.
  assert.deepEqual(judgmentConclusion([pass('H1', 1)], [{ criterionId: 'H5', why: 'no procedure was agreed' }]), { verdict: 'escalate', reason: 'A person must judge H5: no procedure was agreed.' });
});

test('a role that gave no verdict is told in a sentence for each way it can fail', () => {
  assert.equal(judgeFailureSentence({ kind: 'unavailable', reason: 'login', detail: 'not signed in' }), 'The evaluator could not be asked (login: not signed in).');
  assert.equal(judgeFailureSentence({ kind: 'error', message: 'the model fell over' }), 'The evaluator gave no usable answer (the model fell over).');
});

// --- The tool and the answer's shape ----------------------------------------------------------

test('the run tool\'s limits: 120 seconds by default, at most 600, and three refusals in words', () => {
  assert.equal(runSeconds(undefined), 120);
  assert.equal(runSeconds(30), 30);
  assert.equal(runSeconds(0.2), 1);
  assert.equal(runSeconds(600), 600);
  assert.equal(runSeconds(601), 600);
  assert.equal(runSeconds(99999), 600);
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(runSeconds(bad), 120, String(bad));
  assert.equal(RUN_NOT_ALLOWED, 'The accepted policy does not let the evaluator run commands (acceptance.evaluatorMayRun).');
  assert.equal(RUN_CAP, 'The evaluator may run at most 20 commands in one call.');
  assert.equal(RUN_EMPTY, 'The command to run is empty: give a program and its arguments.');
});

test('the service asks for exactly one verdict per criterion: a missing verdict is out of shape, as are one for a criterion not asked and a repeated one', () => {
  const asked = new Set(['H1', 'H2']);
  const both = { kind: 'verdicts', verdicts: [{ criterionId: 'H1', verdict: 'pass', runs: ['r'], note: 'a' }, { criterionId: 'H2', verdict: 'fail', note: 'b' }] };
  assert.equal(parseJudgeResponse(both, asked, true).kind, 'verdicts');
  const invalid = (message: RegExp) => (error: unknown) => error instanceof Error && 'code' in error && error.code === 'invalid_executor_response' && message.test(error.message);
  assert.throws(() => parseJudgeResponse({ kind: 'verdicts', verdicts: [both.verdicts[0]] }, asked, true), invalid(/verdicts must give a verdict for every criterion asked; none is given for "H2"/));
  assert.throws(() => parseJudgeResponse({ kind: 'verdicts', verdicts: [] }, asked, true), invalid(/none is given for "H1", "H2"/));
  assert.throws(() => parseJudgeResponse({ kind: 'verdicts', verdicts: [...both.verdicts, { criterionId: 'H9', verdict: 'pass', note: 'c' }] }, asked, true), invalid(/"H9" is not a criterion of the request/));
  assert.throws(() => parseJudgeResponse({ kind: 'verdicts', verdicts: [...both.verdicts, both.verdicts[0]] }, asked, true), invalid(/"H1" is named twice/));
  // A role failure is returned as it is, complete or not.
  assert.equal(parseJudgeResponse({ kind: 'error', message: 'm', retryable: false }, asked, true).kind, 'error');
  // Without the flag a criterion left out is allowed, as the parser was written.
  assert.equal(parseJudgeResponse({ kind: 'verdicts', verdicts: [both.verdicts[0]] }, asked).kind, 'verdicts');
});
