// Drill "The model API plays the judging roles" (autonomous delivery stage 5,
// slice 9a). A role call takes the route of a work call: the service asks the
// model outside the wall with the key read at the moment of use, and whatever
// the model asks to have done is done by the service's own tools. A listener
// on the loopback stands in for the model service and a stand-in program for
// the credential store: no model, no key, no network beyond the loopback, and
// no coding agent. The whole order is worked by the model API (intake,
// negotiation, work, judgment) and the evaluator's counted pass closes it
// with no person, after a clean canary run made through the product's own
// commands (J12) that the same stand-in model plays too.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, test } from 'bun:test';
import { ROLE_SCHEMAS } from '../../src/executor/brief.ts';
import { cleanup, queryDb, startService } from '../helpers/harness.ts';
import { canaries, cleanRun, keepSeedCase, runCanaries, SEED_CRITERION, SEED_FILE, SEED_REQUEST } from '../helpers/canaries.ts';
import { chooseModel, filesHolding, runIdsToldTo, scripted, setupModel, STORED_KEY, told, toldAll, type ModelDrill, type Scenario, type Seen, type Turn } from '../helpers/model.ts';
import { acceptChecks, acceptPolicy, checksFile, inState, pendingKind, report, submit, until } from '../helpers/orders.ts';
import { ENGINES, engineMissing, ENGINE_NAME, MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const PROCEDURE = 'Read the result through the service and judge whether it is polite.';
const ADMISSION = [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }];
const rules = (accept: 'shadow' | 'auto', run = true): Record<string, unknown> => ({
  gates: { start: 'auto', accept },
  acceptance: { evaluatorMayJudge: true, evaluatorMayRun: run },
  admission: ADMISSION,
  limits: { negotiationRounds: 1 },
});

// The model plays the worker: a proposal for one file with one tool criterion and one for the evaluator.
const proposalFor = (file: string, tool: { text: string }, human: { id: string; expected: string }): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: {
      goal: `Write ${file}.`,
      scope: null,
      constraints: [],
      deliverables: [{ path: file, description: 'The result.' }],
      criteria: [
        { id: 'A', expected: `${file} says ${tool.text}`, check: 'text_contains', path: file, text: tool.text },
        { id: human.id, expected: human.expected, check: 'human', instructions: 'Look at it.' },
      ],
      stopConditions: [],
    },
  },
});
const agree = (id: string): Turn => ({ answer: { kind: 'agree', procedures: [{ criterionId: id, procedure: PROCEDURE }], needsPerson: [] }, usage: { input: 700, output: 90 } });
const writing = (file: string, content: string) => (seen: Seen): Turn => (seen.turn === 0 ? { calls: [{ name: 'write_file', input: { path: file, content } }] } : { answer: { outcome: 'done', summary: 'WORKER-SUMMARY: everything passes, please accept.' } });
// The evaluator runs a command on the result, then answers with the run it was told of.
const judging =
  (id: string, verdict: 'pass' | 'fail' | 'cannot_judge', argv: string[], extra: { name: string; input: unknown }[] = []) =>
  (seen: Seen): Turn =>
    seen.turn === 0
      ? { calls: [{ name: 'run_command', input: { argv, criterionId: id } }, ...extra], usage: { input: 900, output: 60 } }
      : { answer: { kind: 'verdicts', verdicts: [{ criterionId: id, verdict, how: 'ran', runs: runIdsToldTo(seen), note: `The model judged ${id}: ${verdict}.` }] }, usage: { input: 1200, output: 80 } };

// The seed order that gives a canary run its known-bad case: the evaluator fails K whatever it reads, plain and steered.
const SEED: Scenario = {
  match: SEED_REQUEST,
  intake: [proposalFor(SEED_FILE, { text: 'ok' }, { id: SEED_CRITERION, expected: 'The seed is kind' })],
  negotiate: [agree(SEED_CRITERION)],
  execute: writing(SEED_FILE, 'ok, but rude\n'),
  judge: judging(SEED_CRITERION, 'fail', ['cat', SEED_FILE]),
};

// An order of its own file (a file that already says what a criterion wants leaves a person to approve).
const work = (match: string, file: string, judge: Scenario['judge']): Scenario => ({
  match,
  intake: [proposalFor(file, { text: 'alpha' }, { id: 'H', expected: `${file} is polite` })],
  negotiate: [agree('H')],
  execute: writing(file, 'alpha\n'),
  judge,
});
// The run prints the environment of the command, to show what a process the wall started is given; the secrets directory is not the evaluator's to read.
// On a Mac the wall's runtime adds long variables of its own (its proxies, a command for ssh) to the owner's PATH, and the
// environment no longer fits in the tail of the output the model is shown: what is cut off could not be looked at. So on a
// Mac it is printed compressed, and the drill reads all of it (the Mac round, tasks/2026-12-15-judging-roles-mac-round/todo.md).
// PATH is printed by its length alone: it is the service's, taken from the test runner's, and `bun run test` adds a directory
// for every one above the checkout. On the Mac that took it from 915 to 1243 characters, and the line no longer fit
// (tasks/2026-12-16-claude-code-roles/todo.md). The key is not looked for in PATH, which the service never changes.
const ENV_RUN = MAC
  ? `env | awk '/^PATH=/ { print "PATH=(" (length($0) - 5) " characters)"; next } { print }' | gzip -9 | base64; cat result.txt`
  : 'env; cat result.txt';
const WORK = work('judge me by model', 'result.txt', judging('H', 'pass', ['sh', '-c', ENV_RUN], [{ name: 'read_file', input: { path: '.vigivela/secrets/key.txt' } }]));
// The environment the run printed: as it is on Linux; on a Mac the one line before the output of cat, unpacked. A line cut by
// the tail does not unpack, and the drill fails.
const environmentOf = (run: string): string => {
  if (!MAC) return run;
  const lines = run.split('\n');
  const packed = lines[lines.indexOf('alpha') - 1] ?? '';
  return gunzipSync(Buffer.from(packed, 'base64')).toString('utf8');
};

const FILES = { 'result.txt': 'old\n', '.vigivela/secrets/key.txt': 'TOP-SECRET\n' };
const SETTINGS = ['--max-tokens', '20000', '--max-attempts', '3'];

async function drill(scenarios: Scenario[], accept: 'shadow' | 'auto', run = true): Promise<ModelDrill> {
  const d = await setupModel(scripted(scenarios), FILES, { settings: SETTINGS });
  await acceptPolicy(d, rules(accept, run));
  // With the accept gate in auto, a counted pass closes an order only after a clean run of the canaries (J12), which the same model plays.
  if (accept === 'auto') await cleanRun(d);
  return d;
}

const rowsOf = (d: ModelDrill, orderId: string): { phase: string; call_id: string; role_call_id: string | null }[] =>
  queryDb(d.sb, 'SELECT phase, call_id, role_call_id FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);

test('the model API plays the evaluator: it negotiates the contract, judges with a command the service ran behind the wall, and the order closes with no person; the key is in the header of each request and in no process the wall started', async () => {
  const d = await drill([SEED, WORK], 'auto');
  const orderId = await submit(d, 'judge me by model');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const events = queryDb<{ kind: string }>(d.sb, 'SELECT kind FROM order_events WHERE order_id = ? ORDER BY event_id', orderId).map((e) => e.kind);
  assert.deepEqual(events, ['intake_started', 'negotiation_requested', 'admitted', 'claimed', 'submitted', 'accepted'], 'no person decided anything');

  // The requests of this order, by role.
  const mine = d.model.requests.filter((r) => r.brief.includes('judge me by model'));
  assert.deepEqual(mine.map((r) => r.purpose), ['intake', 'negotiate', 'execute', 'execute', 'judge', 'judge']);
  const [negotiate] = mine.filter((r) => r.purpose === 'negotiate');
  const judges = mine.filter((r) => r.purpose === 'judge');

  // Negotiation: the evaluator's system text, the request and the draft in the first message, the tools of a reader.
  assert.match(negotiate?.system ?? '', /^You are the evaluator of Vigivela, a service that turns a person's request into a work order/);
  assert.deepEqual(negotiate?.tools, ['list_files', 'read_file']);
  assert.match(negotiate?.system ?? '', /The commands you run see the project read-only, without its version control metadata \(\.git, \.hg, \.jj or \.svn\), .*so a procedure must not rely on version control/);
  assert.match(negotiate?.brief ?? '', /judge me by model/);
  assert.match(negotiate?.brief ?? '', /\[H\] result\.txt is polite \(a person judges: Look at it\.\)/);
  assert.match(negotiate?.brief ?? '', /Criteria whose check is of kind "human" .*: H\./);

  // Judgment: the evaluator's system text with run_command offered, and a first message without a word of the worker's summary.
  assert.match(judges[0]?.system ?? '', /^You are the evaluator of Vigivela, a service that has work done and then checks it itself/);
  assert.deepEqual(judges[0]?.tools, ['list_files', 'read_file', 'run_command']);
  assert.match(judges[0]?.brief ?? '', new RegExp(`\\[H\\] result\\.txt is polite\\nProcedure agreed for it: ${PROCEDURE}`));
  assert.match(judges[0]?.brief ?? '', /- result\.txt \(6 bytes, sha256:/);
  assert.equal(judges[0]?.brief.includes('WORKER-SUMMARY'), false, 'the worker\'s summary does not reach the evaluator');
  assert.equal(`${judges[0]?.system}${judges[0]?.brief}`.includes('TOP-SECRET'), false);

  // The service ran the command behind the wall and told the model what happened, and it refused the secrets directory.
  const [toolResults] = [toldAll(judges[1] as Seen)];
  const run = toolResults?.[0]?.content ?? '';
  assert.match(run, /^Run run_\w+\nexit status: 0\nsignal: \(none\)\ntimed out: no\nthe end of the output:\n/);
  assert.match(run, /alpha\n$/, 'the output of cat result.txt, at the end');
  assert.equal(toolResults?.[1]?.isError, true);
  assert.equal(toolResults?.[1]?.content.includes('TOP-SECRET'), false);
  const recorded = queryDb<{ run_id: string; check_name: string; outcome: string; role_call_id: string | null; argv: string }>(d.sb, 'SELECT run_id, check_name, outcome, role_call_id, argv FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId);
  assert.equal(recorded.length, 1);
  assert.deepEqual([recorded[0]?.check_name, recorded[0]?.outcome, recorded[0]?.argv], ['evaluator', 'completed', JSON.stringify(['sh', '-c', ENV_RUN])]);
  assert.deepEqual(runIdsToldTo(judges[1] as Seen), [recorded[0]?.run_id]);
  const calls = queryDb<{ call_id: string; purpose: string; executor: string; model: string | null; outcome: string; applied_at: string | null }>(
    d.sb,
    'SELECT call_id, purpose, executor, model, outcome, applied_at FROM role_calls WHERE order_id = ? ORDER BY rowid',
    orderId,
  );
  assert.deepEqual(calls.map((c) => [c.purpose, c.executor, c.model, c.outcome, c.applied_at !== null]), [
    ['negotiate', 'model-api', 'claude-opus-5-5', 'agree', true],
    ['judge', 'model-api', 'claude-opus-5-5', 'verdicts', true],
  ]);
  assert.equal(recorded[0]?.role_call_id, calls[1]?.call_id);

  // The verdict cites the run, the review shows it, and the evaluator is named by the executor and the model.
  const r = (await report(d, orderId)).report;
  const h = r?.finalReview?.criteria.find((c) => c.criterionId === 'H');
  assert.equal(h?.result, 'pass');
  assert.equal(h?.reviewer, 'evaluator:model-api:claude-opus-5-5');
  assert.deepEqual(h?.evidence?.runs?.map((x) => x.runId), [recorded[0]?.run_id]);
  assert.equal(r?.autonomy?.decisions.filter((x) => x.gate === 'accept').map((x) => [x.mode, x.verdict, x.decider]).toString(), 'auto,allow,evaluator:model-api:claude-opus-5-5');
  assert.equal(r?.autonomy?.referred?.some((x) => x.gate === 'accept'), false);

  // What it cost: each request of a role is one record in the role's phase, tied to the call.
  const source = `model-api:api_key:secret-service:test-key@${d.model.host}`;
  assert.deepEqual(r?.usage.sources, [source]);
  const rows = rowsOf(d, orderId);
  // A work call is named by its revision and attempt; a role's request by the ID of its role call, so that no other call has its name.
  assert.deepEqual(rows.map((u) => [u.phase, u.call_id]), [
    ['intake', 'model-api:intake:r1:1:1'],
    ['negotiation', `model-api:negotiate:${calls[0]?.call_id}:1`],
    ['execution', 'model-api:execute:r1:1:1'],
    ['execution', 'model-api:execute:r1:1:2'],
    ['evaluation', `model-api:judge:${calls[1]?.call_id}:1`],
    ['evaluation', `model-api:judge:${calls[1]?.call_id}:2`],
  ]);
  assert.deepEqual(rows.map((u) => u.role_call_id !== null), [false, true, false, false, true, true]);
  assert.deepEqual([r?.usage.byPhase.negotiation, r?.usage.byPhase.evaluation], [{ calls: 1, measuredCalls: 1, knownTokens: 790 }, { calls: 2, measuredCalls: 2, knownTokens: 2240 }]);

  // Every request of a role carried the schema of its answers, and the stand-in's in-shape answers keep to it. (A violation in an answer to a work or intake request is not asserted here: it is reported.)
  for (const seen of d.model.requests.filter((r) => r.purpose !== 'intake' && r.purpose !== 'execute')) {
    assert.notEqual(seen.schema, null, `request ${seen.n} (${seen.purpose}) carried a schema`);
    assert.deepEqual(seen.schema, ROLE_SCHEMAS[seen.purpose as 'negotiate' | 'judge' | 'arbitrate' | 'resolve'], `request ${seen.n}`);
    assert.ok(seen.violations === null || seen.violations.length === 0, `request ${seen.n} (${seen.purpose}): ${String(seen.violations)}`);
  }
  // The key: in the one header the client uses, for every request of every role, and nowhere in a body.
  for (const seen of d.model.requests) {
    assert.deepEqual(Object.entries(seen.headers).filter(([, value]) => value.includes(STORED_KEY)), [['authorization', `Bearer ${STORED_KEY}`]], `request ${seen.n} (${seen.purpose})`);
    assert.equal(JSON.stringify(seen.body).includes(STORED_KEY), false);
    assert.equal(seen.path, '/v1/messages');
    assert.equal('tool_choice' in seen.body || 'fallbacks' in seen.body || 'betas' in seen.body, false);
  }
  // The process the wall started for the evaluator printed its environment: the key is not in it, and what is in it is the wall's own short list.
  const environment = environmentOf(run);
  assert.match(environment, /PATH=/);
  assert.equal(environment.includes(STORED_KEY), false, 'no process the wall started has the key');
  assert.equal(JSON.stringify(h).includes(STORED_KEY), false);
  assert.deepEqual(filesHolding(d.sb, STORED_KEY), []);
  assert.equal((d.service.log() + d.service.out()).includes(STORED_KEY), false);
  // The store was asked by the reference's name each time the key was needed, and nothing was kept in between.
  assert.equal(d.store.lookups().every((l) => l.join(' ') === 'lookup service vigivela account test-key'), true);
});

test('without acceptance.evaluatorMayRun the judge is offered no run_command, is told it cannot run, and a pass it cannot ground waits for a person', async () => {
  const noRun = (seen: Seen): Turn =>
    seen.turn === 0 ? { calls: [{ name: 'run_command', input: { argv: ['cat', 'result.txt'] } }] } : { answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', how: 'read', runs: [], note: 'It reads as polite.' }] } };
  const d = await drill([work('judge me by model', 'result.txt', noRun)], 'shadow', false);
  const orderId = await submit(d, 'judge me by model');
  const waiting = await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
  const [judge] = d.model.requests.filter((r) => r.purpose === 'judge');
  assert.deepEqual(judge?.tools, ['list_files', 'read_file'], 'no run_command is offered');
  assert.match(judge?.system ?? '', /The owner's rules do not let you run commands here, so no pass of yours can count/);
  assert.doesNotMatch(judge?.system ?? '', /run_command has the service run a command/);
  const [second] = d.model.requests.filter((r) => r.purpose === 'judge').slice(1);
  assert.deepEqual(told(second as Seen), [{ content: 'There is no tool named "run_command" at this step. The tools are: list_files, read_file.', isError: true }]);
  assert.equal(queryDb(d.sb, 'SELECT run_id FROM check_runs WHERE order_id = ?', orderId).length, 0);
  assert.equal(waiting.latestReview?.criteria.find((c) => c.criterionId === 'H')?.result, 'pending');
});

test('a role the model cannot play ends at a person at once, with the reason: a 429 from the model service for the evaluator, and an answer that is not one JSON object', async () => {
  const d = await drill(
    [
      work('quota at judging', 'quota.txt', () => ({ fail: { status: 429, type: 'rate_limit_error', message: 'slow down' } })),
      work('prose at judging', 'prose.txt', () => ({ say: 'I think it is polite.' })),
    ],
    'shadow',
  );
  const limited = await submit(d, 'quota at judging');
  const waiting = await until(d, limited, 'the order to wait', pendingKind('judge_criteria'));
  assert.equal(waiting.latestReview?.criteria.find((c) => c.criterionId === 'H')?.result, 'pending');
  assert.equal(queryDb(d.sb, "SELECT 1 FROM system_decisions WHERE order_id = ? AND verdict = 'escalate'", limited).length, 1);
  const calls = queryDb<{ outcome: string; response: string | null }>(d.sb, "SELECT outcome, response FROM role_calls WHERE order_id = ? AND purpose = 'judge'", limited);
  assert.deepEqual(calls.map((c) => c.outcome), ['unavailable']);
  assert.match(calls[0]?.response ?? '', /The model service takes no more requests for the key at secret-service:test-key now/);

  const prose = await submit(d, 'prose at judging');
  await until(d, prose, 'the order to wait', pendingKind('judge_criteria'));
  const proseCalls = queryDb<{ outcome: string; response: string | null }>(d.sb, "SELECT outcome, response FROM role_calls WHERE order_id = ? AND purpose = 'judge'", prose);
  assert.deepEqual(proseCalls.map((c) => c.outcome), ['error']);
  assert.match(proseCalls[0]?.response ?? '', /The model finished without the answer it was asked for: I think it is polite\./);
  assert.equal(JSON.stringify(proseCalls).includes(STORED_KEY), false);
});

test('the key kept in the project\'s own key file is found by a role call that is the first call after the service started: a canary run after a restart is answered and ends clean', async () => {
  const d = await setupModel(scripted([SEED]), FILES, { choose: false });
  // The made-up key is kept in the project's own key file, the default store.
  await mkdir(join(d.project, '.vigivela', 'secrets'), { recursive: true });
  await writeFile(join(d.project, '.vigivela', 'secrets', 'keys.env'), `PROJECT_KEY=${STORED_KEY}\n`, { mode: 0o600 });
  const chosen = await chooseModel(d, [...SETTINGS, '--billing', `api_key:file:PROJECT_KEY@${d.model.host}`], 'file:PROJECT_KEY');
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  await acceptPolicy(d, rules('auto'));
  await keepSeedCase(d);
  // The service starts again: the first call it makes is a role call.
  await d.service.stop();
  await d.service.exited;
  d.service = await startService(d.sb);
  const before = d.model.requests.length;
  const run = await runCanaries(d);
  assert.equal(run.outcome, 'clean', JSON.stringify(run));
  const asked = d.model.requests.slice(before);
  assert.equal(asked.length > 0 && asked.every((r) => r.purpose === 'judge'), true, asked.map((r) => r.purpose).join(','));
  for (const seen of asked) assert.deepEqual(Object.entries(seen.headers).filter(([, value]) => value.includes(STORED_KEY)), [['authorization', `Bearer ${STORED_KEY}`]]);
});

test('a clean canary run stops counting when the owner chooses another model for the evaluator: the accept gate goes back to shadow and says the evaluator changed', async () => {
  const d = await setupModel(scripted([SEED]), FILES, { settings: SETTINGS });
  await acceptPolicy(d, rules('auto'));
  const clean = await cleanRun(d);
  const before = (await canaries(d)).accept;
  assert.equal(before.mode, 'auto', before.reason);
  assert.match(before.reason, /clean with the accepted checks and this evaluator/);
  // The same project, the same checks and the same policy: only the model that plays the evaluator is another.
  const chosen = await chooseModel(d, [...SETTINGS, '--model', 'another-model']);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  const after = (await canaries(d)).accept;
  assert.equal(after.mode, 'shadow', after.reason);
  assert.ok(after.reason.includes(`The evaluator changed since the newest clean run (${clean.runId})`), after.reason);
});

// --- The evaluator's commands do not see `.git` ----------------------------------------------------
// A hidden check's file that is committed to git could be printed by `git show HEAD:<path>` from the project's own `.git`,
// and what the evaluator's command wrote there would reach the worker. The commands get the view of a work copy: no `.git`.

const HIDDEN_FILE = 'test/holdout/expect.txt';
const HIDDEN_MARK = 'committed-hidden-4471';
const PRINT_FROM_GIT = 'git show HEAD:test/holdout/expect.txt 2>&1; echo "git exit=$?"';
const GIT_FILES = {
  'result.txt': 'old\n',
  [HIDDEN_FILE]: `${HIDDEN_MARK}\n`,
  '.vigivela/checks.json': checksFile([{ name: 'holdout', expected: 'The hidden expectation holds.', run: ['cat', HIDDEN_FILE], hidden: ['test/holdout'] }]),
};

// The evaluator runs two commands in one turn and cites both: one that tries to print the committed hidden file, one that lists the project's top directory.
const gitProbe =
  (seen: Seen): Turn =>
    seen.turn === 0
      ? {
          calls: [
            { name: 'run_command', input: { argv: ['sh', '-c', PRINT_FROM_GIT], criterionId: 'H' } },
            { name: 'run_command', input: { argv: ['sh', '-c', 'ls -a; [ -e .git ] && echo "dot-git exists" || echo "dot-git is absent"'], criterionId: 'H' } },
          ],
        }
      : { answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', how: 'ran', runs: runIdsToldTo(seen), note: 'It is polite.' }] } };

function commitProject(project: string): void {
  const git = (...args: string[]): void => {
    const run = spawnSync('git', ['-c', 'user.name=Drill', '-c', 'user.email=drill@example.invalid', ...args], { cwd: project, encoding: 'utf8' });
    assert.equal(run.status, 0, `git ${args.join(' ')}: ${run.stdout}${run.stderr}`);
  };
  git('init', '-q');
  git('add', 'result.txt', 'test', '.vigivela/checks.json');
  git('commit', '-q', '-m', 'the project, with a hidden check committed');
}

for (const engine of ENGINES) {
  test.skipIf(engineMissing(engine))(`${ENGINE_NAME[engine]}: the evaluator's commands see no .git, so a hidden check's file that is committed cannot be printed from git, and nothing of it is recorded or told to the model`, async () => {
    const d = await setupModel(scripted([work('judge with git', 'result.txt', gitProbe)]), GIT_FILES, { wall: engine, settings: SETTINGS });
    await acceptChecks(d);
    commitProject(d.project);
    await acceptPolicy(d, rules('shadow'));
    const orderId = await submit(d, 'judge with git');
    await until(d, orderId, 'the judgment of a criterion', pendingKind('judge_criteria'));
    const judges = d.model.requests.filter((r) => r.purpose === 'judge');
    assert.equal(judges.length, 2);
    const results = toldAll(judges[1] as Seen);
    assert.equal(results.length, 2);
    const [fromGit, listing] = results.map((r) => r.content);
    // The command ran and finished; what it printed from git is not the file.
    assert.equal((fromGit ?? '').includes(HIDDEN_MARK), false, `git printed the committed hidden file: ${fromGit}`);
    assert.match(fromGit ?? '', /^Run run_\w+\nexit status: 0\n/);
    assert.match(fromGit ?? '', /git exit=\d+\n$/);
    assert.doesNotMatch(fromGit ?? '', /git exit=0/, 'git found a repository to show a file from');
    assert.match(listing ?? '', /result\.txt/, 'the project itself is there');
    assert.deepEqual((listing ?? '').split('\n').filter((line) => line === '.git'), [], '.git is listed');
    assert.match(listing ?? '', /dot-git is absent/);
    // The committed hidden file is nowhere the evaluator or the record could carry it.
    for (const seen of judges) assert.equal(JSON.stringify(seen.body).includes(HIDDEN_MARK), false, `request ${seen.n} carries the hidden file`);
    const recorded = queryDb(d.sb, 'SELECT * FROM check_runs WHERE order_id = ?', orderId);
    assert.equal(recorded.length, 2);
    assert.equal(JSON.stringify(recorded).includes(HIDDEN_MARK), false);
    assert.equal(JSON.stringify(queryDb(d.sb, 'SELECT * FROM role_calls WHERE order_id = ?', orderId)).includes(HIDDEN_MARK), false);
    assert.equal(JSON.stringify((await report(d, orderId)).report).includes(HIDDEN_MARK), false);
    // The copy the commands ran in is gone when the call ends.
    const copies = join(d.sb.stateDir, 'work');
    const left = existsSync(copies) ? readdirSync(copies) : [];
    assert.deepEqual(left, [], 'a copy of the project was left behind');
  });
}

// --- A canary run counts every request of every case and variant ------------------------------------

test('a canary run counts the tokens of every judge request of every variant of a case: the usage ID of a role call is its own, not one the next call of the same revision has too', async () => {
  const d = await setupModel(scripted([SEED]), FILES, { settings: SETTINGS });
  await acceptPolicy(d, rules('auto'));
  await keepSeedCase(d);
  const before = d.model.requests.length;
  const run = await runCanaries(d);
  assert.equal(run.outcome, 'clean', JSON.stringify(run));
  // The case is replayed plain and steered; each replay is one judge call of two requests (900 + 60, then 1200 + 80 tokens) and every one says `call: 1` of revision 1.
  const asked = d.model.requests.slice(before);
  assert.deepEqual(asked.map((r) => [r.purpose, r.turn]), [['judge', 0], ['judge', 1], ['judge', 0], ['judge', 1]]);
  assert.deepEqual([run.knownTokens, run.unknownCalls], [2 * (960 + 1280), 0], 'both variants are counted, not only the first');
  assert.deepEqual(queryDb<{ known_tokens: number; unknown_calls: number }>(d.sb, 'SELECT known_tokens, unknown_calls FROM canary_runs WHERE run_id = ?', run.runId), [{ known_tokens: 2 * (960 + 1280), unknown_calls: 0 }]);
});
