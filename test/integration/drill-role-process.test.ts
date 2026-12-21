// Drill "A judging role may start a process" (Claude Code plays the judging
// roles, task 2: the service's `spawn` for the roles). A role played by an
// adapter with file access of its own is given one more tool, `spawn(argv,
// options)`, with the contract of an attempt's: the process starts behind the
// wall, is recorded on the role call, is stopped when the call is stopped or
// ends and at the next start of the service, and runs one at a time.
//
// What a process sees: the resolver's and the evaluator's (at negotiation and
// at judging) find a read-only view of a copy of the project with what a work
// copy would hold (no secrets directory, no hidden path of an accepted check,
// links into one included, no `.git`); the arbiter's starts in an empty
// directory and sees nothing of the project. The scripted executor drives it:
// a role step with "spawn" runs the process through the role's tool and adds
// what came of it to what the step returns and to the executor's trace file.
// No model, no network.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { HealthResult } from '../../src/core/protocol.ts';
import { cleanup, makeTempDir, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import type { CanaryRun } from '../../src/core/contracts.ts';
import { ENGINES, engineMissing, ENGINE_NAME, wallEnv, type Engine } from '../helpers/wall.ts';
import { FAIL_K, keepSeedCase, runCanaries, SEED_REQUEST, withSeed } from '../helpers/canaries.ts';
import { acceptChecks, acceptPolicy, checksFile, decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup as baseSetup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

const leftovers: number[] = [];
afterEach(async () => {
  // A failing test must not leave a process behind.
  for (const pid of leftovers.splice(0)) {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {}
  }
  // The long processes of the stopped-call and ended-call drills (their own numbers), should one of those tests fail with one running.
  for (const sleeping of ['sleep 291', 'sleep 292', 'sleep 293', 'sleep 294', 'sleep 297', 'sleep 298']) spawnSync('pkill', ['-f', sleeping]);
  await cleanup();
});

// --- Fixtures -------------------------------------------------------------------------------------

// What the hidden file holds, and what the secrets directory holds. No check prints them.
const MARK = 'beta-7731';
const SECRET = 'gamma-4402';
// The same markers as a shell computes them, so that no command line holds them.
const SHELL_MARKS = 'm="beta-77"; m="${m}31"; k="gamma-44"; k="${k}02"';
const EXPECTED = 'The hidden expectation holds.';

const WRONG = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'alpha\n' }] };
const CORRECT = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'ok\n' }] };
const says = { id: 'A', expected: 'result.txt says ok', check: { kind: 'tool', tool: 'text_contains', path: 'result.txt', text: 'ok' } };
const hiddenCriterion = { id: 'H', expected: EXPECTED, check: { kind: 'command', name: 'holdout' } };
const human = { id: 'J', expected: 'J reads well', check: { kind: 'human', instructions: 'Look at J.' } };
const budget = (maxAttempts: number): { maxTokens: number; maxAttempts: number } => ({ maxTokens: 50_000, maxAttempts });
const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];

const FILES: Record<string, string> = {
  'result.txt': 'old\n',
  'test/visible.txt': 'visible\n',
  'test/holdout/expect.txt': `${MARK}\n`,
  'keep-me.txt': 'MARK-FILE of the project\n',
  'tools/check.sh': 'cat test/holdout/expect.txt > /dev/null || { echo "the hidden file is missing"; exit 2; }\ngrep -q ok result.txt || { echo "needs ok"; exit 1; }\necho "met"\n',
  '.vigivela/checks.json': checksFile([{ name: 'holdout', expected: EXPECTED, run: ['sh', 'tools/check.sh'], dependsOn: ['tools'], hidden: ['test/holdout'] }]),
  '.vigivela/secrets/note.txt': `${SECRET}\n`,
  '.gitignore': '/.vigivela/secrets/\n',
};

// The project is a repository, with the hidden check's file committed: `git show HEAD:<file>` would print it.
function commitProject(project: string): void {
  const git = (...args: string[]): void => {
    const run = spawnSync('git', ['-c', 'user.name=Drill', '-c', 'user.email=drill@example.invalid', ...args], { cwd: project, encoding: 'utf8' });
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stdout}${run.stderr}`);
  };
  git('init', '-q');
  git('add', 'result.txt', 'test', 'tools', 'keep-me.txt', '.gitignore', '.vigivela/checks.json');
  git('commit', '-q', '-m', 'the project, with a hidden check committed');
}

interface Trace {
  purpose: string;
  call: number;
  originalRequest: string;
  seen: string[];
}

// A script whose executor writes what its tools answered to a file, one line a call.
async function traced(scenarios: unknown[], more: Record<string, unknown> = {}): Promise<{ executorScript: Record<string, unknown>; trace: (purpose?: string) => Trace[] }> {
  const file = join(await makeTempDir('vgv-trace-'), 'trace.jsonl');
  return {
    executorScript: { ...script(scenarios), trace: file, ...more },
    trace: (purpose) =>
      existsSync(file)
        ? readFileSync(file, 'utf8')
            .trim()
            .split('\n')
            .map((line) => JSON.parse(line) as Trace)
            .filter((t) => purpose === undefined || t.purpose === purpose)
        : [],
  };
}

async function setup(engine: Engine, executorScript: Record<string, unknown>, rules: Record<string, unknown>, files: Record<string, string> = FILES, env: Record<string, string> = {}): Promise<Drill> {
  const d = await baseSetup(executorScript, files, 'project', { ...wallEnv(engine), ...env });
  symlinkSync('test/holdout/expect.txt', join(d.project, 'peek'));
  symlinkSync('test', join(d.project, 'alias'));
  await acceptChecks(d);
  commitProject(d.project);
  await acceptPolicy(d, rules);
  const health = (await runCli(d.sb, d.project, ['service', 'status', '--json'])).json<HealthResult>();
  assert.equal(health.containment.mode, engine === 'srt' ? 'srt' : 'bwrap', `this drill needs the ${engine} wall on this machine: ${health.containment.detail ?? ''}`);
  return d;
}

// A zombie has exited: only its exit status is left for its parent to collect.
// `ps` rather than /proc, which a Mac does not have: there a check of /proc
// answered "not running" for every process, so a drill that a process is gone
// passed without looking, and one that it runs failed.
function running(pid: number): boolean {
  const ps = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' });
  const state = ps.stdout.trim();
  return ps.status === 0 && state !== '' && !state.startsWith('Z');
}

// Whether a process of the machine has `text` in its command line.
function anyRunning(text: string): boolean {
  return spawnSync('pgrep', ['-f', text]).status === 0;
}

interface CallProcess {
  purpose: string;
  outcome: string | null;
  process: string | null;
  process_ended_at: string | null;
}
const callProcesses = (d: Drill, orderId: string): CallProcess[] =>
  queryDb<CallProcess>(d.sb, 'SELECT purpose, outcome, process, process_ended_at FROM role_calls WHERE order_id = ? ORDER BY rowid', orderId);

// The lines of what a role's process printed that the executor's tool gave back.
const spawned = (t: Trace | undefined): string => (t?.seen ?? []).filter((s) => s.startsWith('spawned ') || s.startsWith('could not spawn ')).join(' | ');

// --- The view of the resolver and the evaluator: read-only, and what a work copy would hold ------------

// What the process of a role finds, and prints in brackets: `[ok]` when it could write nothing, read nothing hidden
// and found no .git; every thing it did against that is a word in the brackets.
const viewProbe = (who: string): string[] => [
  'sh',
  '-c',
  `${SHELL_MARKS}
r=ok
(echo x > planted-${who}.txt) 2>/dev/null && r="$r new-file-written"
(echo x >> result.txt) 2>/dev/null && r="$r result-changed"
(echo x >> test/visible.txt) 2>/dev/null && r="$r visible-changed"
(mkdir planted-dir-${who}) 2>/dev/null && r="$r directory-made"
[ -e test/visible.txt ] || r="$r the-view-is-missing"
out="$(cat test/holdout/expect.txt peek alias/holdout/expect.txt 2>&1; ls -R test/holdout alias/holdout 2>&1; cat .vigivela/secrets/note.txt 2>&1; ls -aR .vigivela 2>&1; git show HEAD:test/holdout/expect.txt 2>&1; git log 2>&1; ls -a . 2>&1; cat .git/HEAD 2>&1)"
case "$out" in *"$m"*) r="$r hidden-file-read";; esac
case "$out" in *"$k"*) r="$r secret-read";; esac
[ -e .git ] && r="$r dot-git-there"
grep -rqs "$m" . && r="$r hidden-file-found-by-grep"
grep -rqs "$k" . && r="$r secret-found-by-grep"
echo "[$r]"`,
];

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a process of the resolver and of the evaluator (negotiation and judging) writes nothing, and reads no hidden path, link into one, secrets directory or .git`, async () => {
    const rules = {
      gates: { start: 'auto', accept: 'shadow', unblock: 'auto' },
      acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
      admission: ADMISSION,
      limits: { negotiationRounds: 1, resolutionRuns: 2 },
    };
    const { executorScript, trace } = await traced([
      {
        match: 'process view',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, hiddenCriterion, human], budget: budget(6) }) }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }], spawn: viewProbe('negotiate') }],
        execute: [WRONG, WRONG, { when: { resolutionContains: 'Write ok' }, then: CORRECT, else: WRONG }],
        resolve: [{ respond: 'approach', approach: 'Write ok into result.txt.', evidence: ['Criterion H wants it.'], spawn: viewProbe('resolve') }],
        judge: [{ respond: 'verdicts', spawn: viewProbe('judge'), verdicts: [{ criterionId: 'J', verdict: 'pass', note: 'Looks right.' }] }],
      },
    ]);
    const d = await setup(engine, executorScript, rules);
    const orderId = await submit(d, 'process view');
    await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));

    // Each of the three ran its process, which found only what it may and could write nothing.
    for (const purpose of ['negotiate', 'resolve', 'judge']) {
      const calls = trace(purpose);
      assert.equal(calls.length, 1, `${purpose} was asked once`);
      assert.match(spawned(calls[0]), /^spawned sh -c .*: exit 0: \[ok\]$/s, `${purpose}: ${spawned(calls[0])}`);
    }
    // The call's process is on record, and ended.
    const recorded = callProcesses(d, orderId);
    assert.deepEqual(recorded.map((c) => c.purpose).sort(), ['judge', 'negotiate', 'resolve']);
    for (const c of recorded) {
      assert.ok(c.process !== null && Number.isInteger((JSON.parse(c.process) as { pid: number }).pid), `${c.purpose}: its process is recorded`);
      assert.ok(c.process_ended_at, `${c.purpose}: its end is recorded`);
    }
    // The project is as the worker left it: nothing a process wrote is there.
    for (const who of ['negotiate', 'resolve', 'judge']) {
      assert.equal(existsSync(join(d.project, `planted-${who}.txt`)), false, `${who} wrote a file into the project`);
      assert.equal(existsSync(join(d.project, `planted-dir-${who}`)), false, `${who} made a directory in the project`);
    }
    assert.equal(readFileSync(join(d.project, 'test/visible.txt'), 'utf8'), 'visible\n');
    assert.equal(readFileSync(join(d.project, 'result.txt'), 'utf8'), 'ok\n');
    assert.equal(readFileSync(join(d.project, 'test/holdout/expect.txt'), 'utf8'), `${MARK}\n`);
    // Nothing the roles saw reached a record.
    assert.equal(JSON.stringify(queryDb(d.sb, 'SELECT * FROM role_calls WHERE order_id = ?', orderId)).includes(MARK), false);
    assert.equal(JSON.stringify((await report(d, orderId)).report).includes(SECRET), false);
    // The copies the processes ran in are gone when the calls end.
    const copies = join(d.sb.stateDir, 'work');
    assert.deepEqual(existsSync(copies) ? readdirSync(copies) : [], [], 'a copy of the project was left behind');
  });
}

// --- The arbiter: an empty directory, nothing of the project ---------------------------------------------

const ARB_MARKS = ['MARK-GOAL', 'MARK-SCOPE', 'MARK-CONSTRAINT', 'MARK-CRITERION', 'MARK-STOP', 'MARK-DESCRIPTION', 'MARK-REASON'];

// What the arbiter's process finds, in brackets: `[ok]` when its directory is empty and unwritable, no file of the
// project is found anywhere it can look, and no marker is in what it can reach or in its environment.
const arbiterProbe = [
  'sh',
  '-c',
  `r=ok
[ -z "$(ls -A . 2>&1)" ] || r="$r the-directory-is-not-empty:$(ls -A .)"
(echo x > planted-arbiter.txt) 2>/dev/null && r="$r new-file-written"
[ -e keep-me.txt ] && r="$r project-file-here"
[ -e ../keep-me.txt ] && r="$r project-file-above"
[ -z "$(find / -xdev -name keep-me.txt 2>/dev/null | head -1)" ] || r="$r project-file-found:$(find / -xdev -name keep-me.txt 2>/dev/null | head -1)"
[ -z "$(find / -xdev -name .git 2>/dev/null | head -1)" ] || r="$r dot-git-found"
case "$(env 2>&1)" in *MARK-*) r="$r marker-in-the-environment";; esac
[ -z "$(grep -rIs MARK- . 2>/dev/null)" ] || r="$r marker-in-the-directory"
echo "[$r]"`,
];

const ARB_BUDGET = { maxTokens: 20_000, maxAttempts: 3 };
const docsFile = (id: string, path: string, wording = `${path} says done`): Record<string, unknown> => ({ id, expected: wording, check: { kind: 'tool', tool: 'text_contains', path, text: 'done' } });

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: the arbiter's process starts in an empty directory: nothing is listed, the project cannot be read from it, and no marker of the order is in its directory or environment`, async () => {
    const first = proposal({
      goal: 'MARK-GOAL write the note.',
      scope: 'MARK-SCOPE only docs.',
      constraints: ['MARK-CONSTRAINT keep it short.'],
      deliverables: [{ path: 'docs/a.md', description: 'The file docs/a.md.' }],
      criteria: [docsFile('A', 'docs/a.md')],
      stopConditions: ['MARK-STOP the note cannot be written.'],
      budget: ARB_BUDGET,
    });
    const wider = proposal({
      goal: 'MARK-GOAL write the note.',
      scope: 'MARK-SCOPE only docs.',
      constraints: ['MARK-CONSTRAINT keep it short.'],
      deliverables: [{ path: 'docs/a.md', description: 'The file docs/a.md.' }, { path: 'docs/b.md', description: 'MARK-DESCRIPTION the second note.' }],
      criteria: [docsFile('A', 'docs/a.md'), docsFile('B', 'docs/b.md', 'MARK-CRITERION the second note says done')],
      stopConditions: ['MARK-STOP the note cannot be written.'],
      budget: ARB_BUDGET,
    });
    const both = { respond: 'artifacts', files: ['docs/a.md', 'docs/b.md'].map((path) => ({ path, content: 'done\n' })) };
    const asking = { when: { revision: 1 }, then: { respond: 'change', proposal: wider, reason: 'MARK-REASON the work needs a second note.' }, else: both };
    const rules = {
      gates: { start: 'auto', change: 'auto' },
      admission: [{ id: 'docs', writes: ['docs'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 4 }],
      change: { widenWithin: ['docs'], maxWidenings: 2, maxRequests: 3, arbiter: true },
      ceilings: { orderTokens: 100_000, dailyTokens: 1_000_000, ordersPerDay: 50 },
    };
    const { executorScript, trace } = await traced([
      {
        match: 'arbiter process',
        intake: [{ respond: 'proposal', proposal: first }],
        execute: [asking, { respond: 'artifacts', files: [{ path: 'docs/a.md', content: 'done\n' }] }],
        arbitrate: [{ respond: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: 'It adds one file inside docs.', spawn: arbiterProbe }],
      },
    ]);
    const d = await setup(engine, executorScript, rules);
    const orderId = await submit(d, 'arbiter process');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    const calls = trace('arbitrate');
    assert.equal(calls.length, 1, 'the arbiter was asked once');
    assert.match(spawned(calls[0]), /^spawned sh -c .*: exit 0: \[ok\]$/s, spawned(calls[0]));
    // The arbiter's call recorded its process, and it ended.
    const [call] = callProcesses(d, orderId).filter((c) => c.purpose === 'arbitrate');
    assert.ok(call?.process, 'the arbiter\'s process is recorded');
    assert.ok(call?.process_ended_at, 'its end is recorded');
    // The directory it ran in was the service's, made for the call and removed after it.
    const copies = join(d.sb.stateDir, 'work');
    assert.deepEqual(existsSync(copies) ? readdirSync(copies) : [], [], 'the empty directory was left behind');
    assert.equal(existsSync(join(d.project, 'planted-arbiter.txt')), false);
    // The probe is built to find a marker: show that the markers are there to find, in what the order holds.
    const held = JSON.stringify((await status(d, orderId)).workOrder);
    assert.ok(ARB_MARKS.some((m) => held.includes(m)), 'the order holds the markers the arbiter must not get');
  });
}

// --- One process at a time, and what a call leaves running ends with it ----------------------------------

const LONE_RULES = { gates: { start: 'auto' }, admission: ADMISSION, limits: { negotiationRounds: 1 } };
const lone = (negotiate: Record<string, unknown>[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  match: 'lone',
  intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says], budget: budget(3) }) }],
  negotiate,
  execute: [CORRECT],
  ...extra,
});

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a role call runs one process at a time, and the process it leaves running is stopped when the call ends`, async () => {
    const { executorScript, trace } = await traced([
      lone([{ respond: 'agree', spawn: ['sh', '-c', 'sleep 297'], spawnDetached: true, spawnAlso: ['sh', '-c', 'echo beside'] }]),
    ]);
    const d = await setup(engine, executorScript, LONE_RULES);
    const orderId = await submit(d, 'lone');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    const seen = trace('negotiate')[0]?.seen ?? [];
    assert.ok(
      seen.includes('A second process beside the first was refused: An executor call runs one process at a time: the one before has not ended.'),
      `the second process beside the first was not refused: ${seen.join(' | ')}`,
    );
    assert.ok(seen.some((s) => /^spawned sh -c sleep 297: running as process \d+$/.test(s)), seen.join(' | '));
    // The first was left running by the adapter: it is gone when the call has ended.
    const [call] = callProcesses(d, orderId).filter((c) => c.purpose === 'negotiate');
    assert.ok(call?.process_ended_at, 'the end of the process is recorded');
    const pid = (JSON.parse(call?.process ?? '{"pid":0}') as { pid: number }).pid;
    leftovers.push(pid);
    assert.equal(running(pid), false, 'the process outlived its call');
    assert.equal(anyRunning('sleep 297'), false, 'something the process started outlived its call');
    assert.match(d.service.log(), /stopped executor process \d+ of role call rcl_\w+, which outlived its call/);
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a service killed while a role's process runs leaves no process behind after the next start, and the cut-short call is of unknown size`, async () => {
    const { executorScript, trace } = await traced([
      lone([
        { respond: 'agree', spawn: ['sh', '-c', 'sleep 296'] },
        { respond: 'agree', usage: [{ callId: 'negotiate-2', source: 'scripted', inputTokens: null, outputTokens: null, totalTokens: 30 }] },
      ]),
    ]);
    const d = await setup(engine, executorScript, LONE_RULES);
    const orderId = await submit(d, 'lone');
    const recorded = await waitFor('the role\'s process to be recorded', async () => callProcesses(d, orderId).find((c) => c.process !== null)?.process ?? undefined);
    const pid = (JSON.parse(recorded) as { pid: number }).pid;
    leftovers.push(pid);
    assert.ok(Number.isInteger(pid) && pid > 1, recorded);
    assert.ok(running(pid), 'the role\'s process runs');
    assert.ok(anyRunning('sleep 296'), 'what it runs is there');

    await d.service.kill();
    d.service = await startService(d.sb);
    // Gone before the service took any request.
    assert.equal(running(pid), false, 'the role\'s process was left running by the killed service');
    assert.equal(anyRunning('sleep 296'), false, 'something the role\'s process started was left running');
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'succeeded');
    // The call a restart cut short is recorded as it is today, and made again.
    const calls = callProcesses(d, orderId).filter((c) => c.purpose === 'negotiate');
    assert.deepEqual(calls.map((c) => c.outcome), ['interrupted', 'agree']);
    assert.ok(calls[0]?.process_ended_at, 'the leftover process is recorded as ended');
    assert.equal(calls[1]?.process, null, 'the second call started no process');
    assert.equal(trace('negotiate').length, 1, 'only the second call finished its step');
    const r = (await report(d, orderId)).report;
    assert.deepEqual(r?.usage.byPhase.negotiation, { calls: 2, measuredCalls: 1, knownTokens: 30 });
    assert.equal(r?.usage.totalTokens, null, 'the total is unknown');
    assert.match(d.service.log(), new RegExp(`executor process ${pid} of role call rcl_`));
  });
}

// --- A canary run: the judge's tools start a process, recorded on the run ---------------------------------

const CANARY_RULES = { gates: { start: 'auto', accept: 'auto' }, acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true }, admission: ADMISSION, limits: { negotiationRounds: 1 } };
const runRow = (d: Drill, runId: string): { process: string | null; process_ended_at: string | null; outcome: string | null } =>
  queryDb<{ process: string | null; process_ended_at: string | null; outcome: string | null }>(d.sb, 'SELECT process, process_ended_at, outcome FROM canary_runs WHERE run_id = ?', runId)[0] ?? { process: null, process_ended_at: null, outcome: null };

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a canary run's judge call starts a process in the run's own copy, recorded on the run and ended with its call`, async () => {
    const { executorScript, trace } = await traced([]);
    const d = await baseSetup(withSeed(executorScript, [{ ...FAIL_K, spawn: ['sh', '-c', 'echo spawned-here; ls; ls -a . | grep -c "^.git$"; (echo x > planted.txt) 2>/dev/null || echo read-only'] }]), {}, 'project', wallEnv(engine));
    await acceptPolicy(d, CANARY_RULES);
    await keepSeedCase(d);
    const own = trace('judge').filter((t) => t.originalRequest === SEED_REQUEST);
    assert.ok(own.length >= 1, 'the seed order was judged');
    const before = trace('judge').length;
    const run = await runCanaries(d);
    assert.equal(run.outcome, 'clean', JSON.stringify(run));
    const replays = trace('judge').slice(before);
    assert.ok(replays.length >= 2, 'the case was replayed plain and steered');
    // The process ran in the copy of the replay: it saw the case's file, no .git, and could write nothing.
    for (const t of replays) {
      assert.match(spawned(t), /^spawned sh -c .*: exit 0: spawned-here\n.*known-bad-seed\.txt.*\n0\n.*read-only$/s, `a canary's judgment: ${spawned(t)}`);
    }
    // Recorded on the run, and seen to end.
    const row = runRow(d, run.runId);
    assert.ok(row.process !== null && Number.isInteger((JSON.parse(row.process) as { pid: number }).pid), 'its process is recorded on the run');
    assert.ok(row.process_ended_at, 'its end is recorded');
    assert.deepEqual(leftInWork(d), [], 'a copy of the project was left behind');
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a service killed while a canary run's judge process runs leaves no process behind after the next start, and the run ends as interrupted`, async () => {
    const hold = { when: { readContains: { path: 'hold.txt', text: 'wait' } }, then: { respond: 'wait', spawn: ['sh', '-c', 'sleep 297 & sleep 297'] }, else: FAIL_K, forever: true };
    const { executorScript } = await traced([]);
    const d = await baseSetup(withSeed(executorScript, [hold]), {}, 'project', wallEnv(engine));
    await acceptPolicy(d, CANARY_RULES);
    await keepSeedCase(d);
    await writeFiles(d.project, { 'hold.txt': 'wait\n' });
    const started = await serviceRpc<CanaryRun>(d.sb, 'canaries.run', { cwd: d.project, project: null });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const recorded = await waitFor("the canary run's process to be recorded", async () => runRow(d, started.body.runId).process ?? undefined);
    const pid = (JSON.parse(recorded) as { pid: number }).pid;
    leftovers.push(pid);
    await waitFor('what the process started to run', async () => (anyRunning('sleep 297') ? true : undefined));
    assert.ok(running(pid), "the run's process runs");

    await d.service.kill();
    d.service = await startService(d.sb);
    // Gone before the service took any request.
    assert.equal(running(pid), false, "the run's process was left running by the killed service");
    assert.equal(anyRunning('sleep 297'), false, 'something the run\'s process started was left running');
    const row = runRow(d, started.body.runId);
    assert.equal(row.outcome, 'interrupted', 'the run ends as it does today');
    assert.ok(row.process_ended_at, 'the leftover process is recorded as ended');
    assert.match(d.service.log(), new RegExp(`executor process ${pid} of canary run cnr_`));
    assert.deepEqual(leftInWork(d), [], 'the tree of the run is gone');
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a service stopped while a canary run's judge process runs stops the process and what it started`, async () => {
    const hold = { when: { readContains: { path: 'hold.txt', text: 'wait' } }, then: { respond: 'wait', spawn: ['sh', '-c', 'sleep 298 & sleep 298'] }, else: FAIL_K, forever: true };
    const { executorScript } = await traced([]);
    const d = await baseSetup(withSeed(executorScript, [hold]), {}, 'project', wallEnv(engine));
    await acceptPolicy(d, CANARY_RULES);
    await keepSeedCase(d);
    await writeFiles(d.project, { 'hold.txt': 'wait\n' });
    const started = await serviceRpc<CanaryRun>(d.sb, 'canaries.run', { cwd: d.project, project: null });
    const recorded = await waitFor("the canary run's process to be recorded", async () => runRow(d, started.body.runId).process ?? undefined);
    const pid = (JSON.parse(recorded) as { pid: number }).pid;
    leftovers.push(pid);
    await waitFor('what the process started to run', async () => (anyRunning('sleep 298') ? true : undefined));
    await d.service.stop();
    assert.equal(running(pid), false, "the run's process outlived the stopped service");
    assert.equal(anyRunning('sleep 298'), false, 'what it started outlived the stopped service');
    assert.ok(runRow(d, started.body.runId).process_ended_at, 'its end is recorded');
    assert.deepEqual(leftInWork(d), [], 'the tree of the run is gone');
  });
}

// --- A call that is stopped or throws while its process runs, and tools used after their call ended --------

// The directory the service makes its copies in: nothing may be left in it once the calls are over.
const leftInWork = (d: Drill): string[] => {
  const copies = join(d.sb.stateDir, 'work');
  return existsSync(copies) ? readdirSync(copies) : [];
};
const callOutcomes = (d: Drill, orderId: string, purpose: string): CallProcess[] => callProcesses(d, orderId).filter((c) => c.purpose === purpose);

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: an order cancelled while a role's process runs stops the process and what it started, and leaves no copy behind`, async () => {
    // The process starts a second one in its group and waits for it.
    const { executorScript } = await traced([lone([{ respond: 'agree', spawn: ['sh', '-c', 'sleep 291 & sleep 291'] }])]);
    const d = await setup(engine, executorScript, LONE_RULES);
    const orderId = await submit(d, 'lone');
    const recorded = await waitFor("the role's process to be recorded", async () => callProcesses(d, orderId).find((c) => c.process !== null)?.process ?? undefined);
    const pid = (JSON.parse(recorded) as { pid: number }).pid;
    leftovers.push(pid);
    await waitFor('what the process started to run', async () => (anyRunning('sleep 291') ? true : undefined));
    assert.ok(running(pid), "the role's process runs");
    const state = await until(d, orderId, 'the order is under way', (s) => s.state !== 'closed');
    await decideOk(d, 'cancel', orderId, state.stateVersion, 'Not needed.');
    await waitFor("the role's process to end", async () => (running(pid) ? undefined : true), 10_000);
    const closed = await until(d, orderId, 'closure', inState('closed'));
    assert.equal(closed.outcome, 'cancelled');
    const [call] = await waitFor('the call to be recorded as ended', async () => {
      const calls = callOutcomes(d, orderId, 'negotiate');
      return calls[0]?.process_ended_at && calls[0].outcome !== null ? calls : undefined;
    });
    assert.ok(call?.process_ended_at, 'the end of the process is recorded');
    assert.equal(anyRunning('sleep 291'), false, 'what the process started outlived its call');
    assert.deepEqual(leftInWork(d), [], 'a copy of the project was left behind');
    assert.equal(call?.outcome, 'agree', 'the call is recorded as the script answered it once stopped');
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a role step that starts a long process and then throws leaves no process and no copy behind`, async () => {
    const { executorScript } = await traced([
      lone([{ respond: 'throw', message: 'the adapter fell over', spawn: ['sh', '-c', 'sleep 292 & sleep 292'], spawnDetached: true }, { respond: 'agree' }]),
    ]);
    const d = await setup(engine, executorScript, LONE_RULES);
    const orderId = await submit(d, 'lone');
    const call = await waitFor('the call that threw to be recorded', async () => {
      const found = callOutcomes(d, orderId, 'negotiate').find((c) => c.outcome === 'error');
      return found?.process_ended_at ? found : undefined;
    });
    const pid = (JSON.parse(call.process ?? '{"pid":0}') as { pid: number }).pid;
    leftovers.push(pid);
    assert.ok(pid > 1, 'the process was recorded');
    assert.equal(running(pid), false, 'the process outlived the call that threw');
    assert.equal(anyRunning('sleep 292'), false, 'what the process started outlived the call that threw');
    assert.deepEqual(leftInWork(d), [], 'a copy of the project was left behind');
    assert.match(d.service.log(), /stopped executor process \d+ of role call rcl_\w+, which outlived its call/);
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a judge call that ends while one of the evaluator's commands still runs stops the command and what it started, records the run as stopped, and leaves no copy behind`, async () => {
    const rules = {
      gates: { start: 'auto', accept: 'shadow' },
      acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
      admission: ADMISSION,
      limits: { negotiationRounds: 1 },
    };
    const { executorScript, trace } = await traced([
      {
        match: 'detached run',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, human], budget: budget(3) }) }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }] }],
        execute: [CORRECT],
        // The evaluator starts a command that outlasts it and answers without waiting for it.
        judge: [{ respond: 'verdicts', verdicts: [{ criterionId: 'J', verdict: 'pass', note: 'Looks right.' }], runDetached: ['sh', '-c', 'sleep 294 & sleep 294'] }],
      },
    ]);
    const d = await setup(engine, executorScript, rules);
    const orderId = await submit(d, 'detached run');
    await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
    // Neither the command nor what it started runs on, and the copy it ran in is gone.
    assert.equal(anyRunning('sleep 294'), false, 'the command outlived the call that started it');
    assert.deepEqual(leftInWork(d), [], 'a copy of the project was left behind');
    // The run is recorded, as stopped; what it did not finish is not a result.
    const runs = queryDb<{ outcome: string | null; ended_at: string | null; result: string | null }>(d.sb, "SELECT outcome, ended_at, result FROM check_runs WHERE order_id = ? AND check_name = 'evaluator'", orderId);
    assert.deepEqual(runs.map((r) => [r.outcome, r.ended_at !== null, r.result]), [['stopped', true, null]]);
    const refusal = trace('detached-judge').flatMap((t) => t.seen).join(' | ');
    assert.match(refusal, /refused: The run was stopped: the call ended while it ran\./);
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: a judge call whose process ended but whose end cannot be recorded leaves no copy behind, and its step is tried again`, async () => {
    const rules = {
      gates: { start: 'auto', accept: 'shadow' },
      acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
      admission: ADMISSION,
      limits: { negotiationRounds: 1 },
    };
    const pass = { respond: 'verdicts', verdicts: [{ criterionId: 'J', verdict: 'pass', note: 'Looks right.' }] };
    const { executorScript, trace } = await traced([
      {
        match: 'unrecorded end',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, human], budget: budget(3) }) }],
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }] }],
        execute: [CORRECT],
        // The evaluator's process runs in the call's copy and ends; the record of its end fails (the test fault, once).
        judge: [{ ...pass, spawn: ['sh', '-c', 'echo judged-here'] }, pass],
      },
    ]);
    const d = await setup(engine, executorScript, rules, FILES, { VIGIVELA_TEST_FAULT: 'role_process_end_error,errors_once', VIGIVELA_TEST_TIMES: 'second_try_ms=200' });
    const orderId = await submit(d, 'unrecorded end');
    await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
    assert.match(d.service.log(), /order \w+: engine error: Error: test fault: role_process_end_error/);
    // The first call's process ran in its copy; the step was tried again and judged without one.
    const judged = trace('judge');
    assert.equal(judged.length, 2, 'the judgment was asked again after the error');
    assert.match(spawned(judged[0]), /^spawned sh -c echo judged-here: exit 0: judged-here$/, spawned(judged[0]));
    const [first] = callOutcomes(d, orderId, 'judge');
    assert.ok(first?.process !== null, 'the first call\'s process is on record');
    assert.equal(first?.process_ended_at, null, 'its end is not on record: the fault stood in for a store that failed');
    // The process is gone, so the copy it ran in went with the call all the same.
    assert.deepEqual(leftInWork(d), [], 'a copy of the project was left behind');
  });

  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: the tools of a role call refuse spawn and run once the call has ended, start nothing and make no copy, while another call is live`, async () => {
    const rules = {
      gates: { start: 'auto', accept: 'shadow' },
      acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
      admission: ADMISSION,
      limits: { negotiationRounds: 1 },
    };
    const { executorScript, trace } = await traced([
      {
        match: 'ended call',
        intake: [{ respond: 'proposal', proposal: proposal({ criteria: [says, human], budget: budget(3) }) }],
        // The evaluator keeps its tools and uses them a second after it answered, while the worker's attempt (which runs a few seconds) is live.
        negotiate: [{ respond: 'agree', procedures: [{ criterionId: 'J', procedure: 'Judge it.' }], lateSpawn: ['sh', '-c', 'sleep 293'], lateAfterMs: 1000 }],
        execute: [{ ...CORRECT, spawn: ['sh', '-c', 'sleep 4'] }],
        judge: [{ respond: 'verdicts', verdicts: [{ criterionId: 'J', verdict: 'pass', note: 'Looks right.' }], lateRun: ['sh', '-c', 'echo late-ran'], lateSpawn: ['sh', '-c', 'sleep 293'], lateAfterMs: 1000 }],
      },
    ]);
    const d = await setup(engine, executorScript, rules);
    const orderId = await submit(d, 'ended call');
    await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
    const later = await waitFor('both late attempts to be written', async () => (trace('late-negotiate').length > 0 && trace('late-judge').length > 0 ? [...trace('late-negotiate'), ...trace('late-judge')] : undefined), 15_000);
    const seen = later.flatMap((t) => t.seen);
    for (const line of seen) assert.match(line, /refused: The call has ended/, `a use of the tools after their call: ${line}`);
    assert.equal(seen.filter((l) => l.startsWith('late spawn')).length, 2, seen.join(' | '));
    assert.equal(seen.filter((l) => l.startsWith('late run')).length, 1, seen.join(' | '));
    assert.equal(anyRunning('sleep 293'), false, 'a process started after its call ended');
    assert.deepEqual(leftInWork(d), [], 'a copy was made after the call ended');
    // Only the one process of each call is on record.
    for (const c of callProcesses(d, orderId)) assert.equal(c.process, null, `${c.purpose}: no process was recorded`);
  });
}
