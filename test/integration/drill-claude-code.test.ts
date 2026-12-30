// Drill "Claude Code as the executor" (autonomous delivery stage 4, slice 1).
// A project's owner chooses the installed coding agent for it; the service
// then starts the agent once per call, non-interactively, reads its answer
// and treats it as it treats any executor: it proposes, a person approves, it
// works in a copy of the project, and the service brings in what the work
// order delivers and checks it itself.
//
// A stand-in program takes the place of `claude` (test/helpers/fake-claude.ts),
// so nothing here uses the network, a login or a model. The live drill with
// the real program is scripts/live-claude-code.ts.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CanaryRun, ErrorRecord, LeftOutChange, OrderCallsView, OrderStatus, TryoutResult } from '../../src/core/contracts.ts';
import { VERSION } from '../../src/core/version.ts';
import { digestOf } from '../../src/core/workspace.ts';
import { documentLine } from '../../src/executor/brief.ts';
import { masked } from '../../src/executor/masking.ts';
import { BILLING, choose, config, doneAnswer, proposalAnswer, setupClaude, SUBSCRIPTION, type ClaudeDrill, type FakeScript } from '../helpers/claude.ts';
import { cleanup, isAlive, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { engineMissing, MAC } from '../helpers/wall.ts';
import { acceptChecks, acceptPolicy, checksFile, decide, decideOk, inState, pendingKind, report, serviceRpc, status, submit, until } from '../helpers/orders.ts';

const servers: Server[] = [];
afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await cleanup();
});

// A host on the machine's loopback that counts who asks it.
function host(): Promise<{ port: number; requests: () => number }> {
  let count = 0;
  const server = createServer((_request, response) => {
    count++;
    response.end('hello\n');
  });
  servers.push(server);
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({ port: typeof address === 'object' && address ? address.port : 0, requests: () => count });
    });
  });
}

// The turns the service held, as it wrote them down at each change (VIGIVELA_TEST_TURNS_FILE, a test-only view): one
// snapshot per line. Every call is to have ended its turn: the last line has none open and nothing counted outside.
const turnsFile = (name: string): string => {
  const file = join(tmpdir(), `vigivela-turns-${process.pid}-${name}`);
  rmSync(file, { force: true });
  return file;
};
const turnLines = (file: string): { turns: { kind: string; id: string; orderId: string | null }[]; outside: { renewal: number; look: number } }[] =>
  existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
async function turnsEnded(file: string, kinds: string[]): Promise<void> {
  await waitFor('every turn to end', async () => {
    const last = turnLines(file).at(-1);
    return last !== undefined && last.turns.length === 0 && last.outside.renewal === 0 && last.outside.look === 0 ? true : undefined;
  });
  const held = new Set(turnLines(file).flatMap((l) => l.turns.map((t) => t.kind)));
  for (const kind of kinds) assert.ok(held.has(kind), `a ${kind} turn was held`);
}

// What a call's record keeps of its circumstances (the audit trail, slice 5), read from its row as it stands: the walls it
// ran behind, the version of Vigivela that made it and, where its table has them, the model and the account's fingerprint.
const circumstances = (d: Pick<ClaudeDrill, 'sb'>, table: 'attempts' | 'role_calls' | 'check_runs', orderId: string): unknown[][] =>
  queryDb<Record<string, unknown>>(d.sb, `SELECT * FROM ${table} WHERE order_id = ? ORDER BY rowid`, orderId).map((r) => [
    typeof r.walls === 'string' ? JSON.parse(r.walls) : r.walls,
    r.vigivela_version,
    ...(table === 'attempts' ? [r.model] : []),
    ...(table === 'check_runs' ? [] : [r.account_fingerprint]),
  ]);

// A word planted in the account the stand-in's status names: no record, log or file of the state directory may hold it.
const ACCOUNT_WORD = 'plantedaccountword';

// Every regular file under a directory, as text.
function filesUnder(dir: string): { path: string; text: string }[] {
  const out: { path: string; text: string }[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = statSync(path);
    if (stat.isDirectory()) out.push(...filesUnder(path));
    else if (stat.isFile()) out.push({ path, text: readFileSync(path, 'latin1') });
  }
  return out;
}

const leftOutOf = (list: LeftOutChange[] | undefined): [string, string, string][] => (list ?? []).map((c) => [c.path, c.change, c.reason]);
const flag = (argv: string[] | undefined, name: string): string | undefined => argv?.[(argv?.indexOf(name) ?? -1) + 1];

async function approved(d: ClaudeDrill, request: string): Promise<string> {
  const orderId = await submit(d, request);
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  return orderId;
}

// A document of the project the service gives the agent as context.
const AGENTS = 'Greet people kindly.\n';
const CALL_RUN_KEYS = ['callId', 'endedAt', 'kind', 'purpose', 'removed', 'role', 'run', 'sentDigest', 'startedAt', 'stepsNotKept', 'text', 'way', 'wayBytes'];

const GREETING = {
  match: 'greeting',
  intake: [{ answer: proposalAnswer() }],
  execute: [
    {
      answer: doneAnswer(),
      edits: [
        { path: 'greeting.txt', content: 'hello\n' },
        { path: 'notes/elsewhere.txt', content: 'not asked for\n' },
      ],
    },
  ],
};

test('an order is worked by the chosen agent from submit to a closed order; what it wrote outside the deliverables is left out', async () => {
  const turns = turnsFile('answer');
  const d = await setupClaude({ version: '9.9.9', auth: SUBSCRIPTION, scenarios: [GREETING] }, { 'README.md': 'A project.\n', 'AGENTS.md': AGENTS }, { settings: ['--max-attempts', '2', '--max-tokens', '900000'], env: { VIGIVELA_TEST_TURNS_FILE: turns } });
  assert.equal(d.sb.env.VIGIVELA_TEST_EXECUTOR, undefined, 'no scripted executor is involved');

  // What the owner sees before and after the choice.
  const view = await config(d);
  // Every executor the service knows is listed. The model API is one of them; nothing of it is in use here.
  assert.deepEqual(view.connections, [
    { executor: 'claude-code', status: 'ready', program: d.fake.program, version: '9.9.9', billingSource: BILLING, detail: null },
    {
      executor: 'model-api',
      status: 'login_required',
      program: null,
      version: view.connections[1]?.version ?? '',
      billingSource: null,
      // The three stores that need nothing installed are always there; a store of the operating system is, where this machine has one.
      detail: view.connections[1]?.detail ?? '',
    },
    // Released, and unusable here: Codex runs only behind the sandbox runtime wall, and the sandbox names a Codex that
    // does not exist (test/helpers/harness.ts). The wall is told first, so which one is said depends on this machine's wall.
    { executor: 'codex-cli', status: 'unavailable', program: null, version: null, billingSource: null, detail: view.containment.mode === 'srt' ? 'VIGIVELA_CODEX names a path that is not a program the service can start.' : 'Codex requires the sandbox runtime wall.' },
  ]);
  assert.match(
    view.connections[1]?.detail ?? '',
    /^It is called with a key the project names by where it is kept: vigivela config executor model-api --credential <store>:<name>\. Stores the service can read on this machine: file, machine, env, command(, secret-service)?(, keychain)?\. A key in the project's key file \(\.vigivela\/secrets\/keys\.env\) is file:<NAME>\.$/,
  );
  assert.match(view.connections[1]?.version ?? '', /^sdk \d+\.\d+\.\d+$/);
  assert.equal(view.executor?.executor, 'claude-code');
  assert.equal(view.executor?.billingSource, BILLING);
  assert.deepEqual(view.executor?.budget, { maxTokens: 900000, maxAttempts: 2 });
  assert.deepEqual(view.executor?.permissions, { intake: ['Read', 'Glob', 'Grep'], execute: ['Read', 'Glob', 'Grep', 'Edit', 'Write', 'run_check'] });
  assert.deepEqual(view.notes, []);
  assert.doesNotMatch(JSON.stringify(view), /example\.invalid|Example Org/, 'the account behind the login is not carried over');
  // The record is public: its shape is pinned whole.
  assert.deepEqual(Object.keys(view).sort(), ['connections', 'containment', 'delivery', 'executor', 'notes', 'page', 'projectId', 'schemaVersion']);
  assert.equal(view.schemaVersion, 1);
  assert.match(view.projectId, /^prj_/);
  assert.deepEqual(Object.keys(view.executor ?? {}).sort(), ['attemptsNamed', 'billingSource', 'budget', 'callTimeoutSeconds', 'chosenAt', 'chosenBy', 'credential', 'executor', 'lighterWork', 'model', 'permissions', 'planningModel', 'strongerWork', 'writes']);
  // The agent brings its own login and edits a copy of the project.
  assert.equal(view.executor?.planningModel, null);
  assert.deepEqual([view.executor?.model, view.executor?.callTimeoutSeconds, view.executor?.credential, view.executor?.writes], [null, 1800, null, 'work_copy']);
  assert.match(view.executor?.chosenAt ?? '', /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(Object.keys(view.containment).sort(), ['detail', 'mode']);
  assert.equal(view.containment.mode, 'off');

  const orderId = await submit(d, 'Write a greeting file');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  // The limits are the owner's, not the agent's.
  assert.deepEqual(proposed.workOrder?.budget, { maxTokens: 900000, maxAttempts: 2 });
  assert.deepEqual(proposed.workOrder?.requiredCapabilities, ['workspace.write']);
  assert.deepEqual(proposed.workOrder?.deliverables, [{ path: 'greeting.txt', description: 'The greeting.' }]);
  assert.deepEqual(proposed.workOrder?.criteria[0]?.check, { kind: 'tool', tool: 'text_contains', path: 'greeting.txt', text: 'hello' });
  assert.equal(existsSync(join(d.project, 'greeting.txt')), false, 'intake changes nothing');
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');

  // In the project: the deliverable, and nothing else the agent wrote.
  assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
  assert.equal(existsSync(join(d.project, 'notes')), false);
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.artifacts.map((a) => a.path), ['greeting.txt']);
  assert.deepEqual(leftOutOf(r?.finalReview?.leftOut), [['notes/elsewhere.txt', 'write', 'out_of_scope']]);

  // What each call used, and who paid.
  assert.equal(r?.usage.calls, 2);
  assert.equal(r?.usage.unmeasuredCalls, 0);
  assert.equal(r?.usage.totalTokens, 2 * (10 + 200 + 3000 + 40));
  assert.deepEqual(r?.usage.sources, [`claude-code:${BILLING}`]);
  const attempts = queryDb<{ purpose: string; executor: string; executor_version: string; outcome: string }>(
    d.sb,
    'SELECT purpose, executor, executor_version, outcome FROM attempts WHERE order_id = ? ORDER BY rowid',
    orderId,
  );
  assert.deepEqual(attempts, [
    { purpose: 'intake', executor: 'claude-code', executor_version: '9.9.9', outcome: 'result' },
    { purpose: 'execute', executor: 'claude-code', executor_version: '9.9.9', outcome: 'result' },
  ]);

  // How the agent was started: once per call, non-interactively, with the
  // user's own customizations off and no tool that runs a command.
  const [intake, work, ...more] = d.fake.prints();
  assert.deepEqual(more, []);
  for (const call of [intake, work]) {
    assert.ok(call?.argv?.includes('-p') && call.argv.includes('--safe-mode') && call.argv.includes('--no-session-persistence'));
    assert.equal(flag(call?.argv, '--output-format'), 'stream-json');
    assert.ok(call?.argv?.includes('--verbose'));
    assert.equal(flag(call?.argv, '--permission-prompts'), 'none');
    assert.equal(call?.argv?.includes('--model'), false, 'no model was chosen, so none is asked for');
    assert.ok(!flag(call?.argv, '--tools')?.includes('Bash'));
    assert.match(call?.prompt ?? '', /Write a greeting file/);
  }
  assert.equal(flag(intake?.argv, '--tools'), 'Read,Glob,Grep');
  assert.equal(intake?.cwd, d.project, 'intake reads the project');
  assert.equal(flag(work?.argv, '--tools'), 'Read,Glob,Grep,Edit,Write');
  assert.ok(work?.cwd?.startsWith(join(d.sb.stateDir, 'work')), 'the work is done in a copy');
  assert.match(work?.prompt ?? '', /greeting\.txt: The greeting\./);
  assert.match(work?.prompt ?? '', /\[A\] greeting\.txt says hello \(the service checks that greeting\.txt contains "hello"\)/);
  assert.equal(existsSync(work?.cwd ?? ''), false, 'the copy is removed once its changes are brought in');
  // Two calls, two turns, and none left open.
  await turnsEnded(turns, ['attempt']);

  // What each call sent and what the agent did on the way (the audit trail, slice 3), as `report --calls` gives it.
  const shown = await runCli(d.sb, d.project, ['report', orderId, '--calls', '--json']);
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  const calls = shown.json<OrderCallsView>();
  // The record is public: its shape is pinned whole (its contract test).
  assert.deepEqual(Object.keys(calls).sort(), ['orderId', 'projectId', 'runs', 'schemaVersion']);
  assert.deepEqual([calls.schemaVersion, calls.orderId, calls.projectId], [1, orderId, closed.projectId]);
  assert.deepEqual(calls.runs.map((c) => Object.keys(c).sort()), [CALL_RUN_KEYS, CALL_RUN_KEYS]);
  assert.deepEqual(calls.runs.map((c) => [c.kind, c.purpose, c.role, c.run, c.removed, c.stepsNotKept]), [
    ['attempt', 'intake', 'worker', 1, null, 0],
    ['attempt', 'execute', 'worker', 1, null, 0],
  ]);
  // Each text is what the program got on its standard input, with the document given as context in place of its path and digest.
  const [contextVersion] = JSON.parse(queryDb<{ context_versions: string }>(d.sb, 'SELECT context_versions FROM attempts WHERE order_id = ? ORDER BY rowid', orderId)[0]?.context_versions ?? '[]') as { path: string; digest: string }[];
  assert.equal(contextVersion?.path, 'AGENTS.md');
  const document = { kind: 'instructions' as const, path: 'AGENTS.md', digest: contextVersion?.digest ?? '', content: AGENTS };
  for (const [i, call] of [intake, work].entries()) {
    const stdin = readFileSync(join(d.fake.dir, `stdin-${call?.pid}.txt`), 'utf8');
    assert.ok(stdin.includes(`## AGENTS.md (instructions)\n\n${AGENTS.trim()}`), 'the agent was given the document');
    const kept = masked(stdin.replace(`## AGENTS.md (instructions)\n\n${AGENTS.trim()}`, `## AGENTS.md (instructions)\n\n${documentLine(document)}`));
    assert.equal(calls.runs[i]?.text, kept, `the text of the ${call?.purpose} call`);
    assert.equal(calls.runs[i]?.sentDigest, digestOf(kept));
  }
  assert.deepEqual(queryDb<{ sent_digest: string | null }>(d.sb, 'SELECT sent_digest FROM attempts WHERE order_id = ? ORDER BY rowid', orderId).map((r) => r.sent_digest), calls.runs.map((c) => c.sentDigest));
  // The way of the work call, in order: what the agent said, its tool call, and of the result only its size.
  assert.deepEqual(calls.runs[1]?.way, [
    { kind: 'message', text: 'I will read the file. said-word-default' },
    { kind: 'tool_call', id: 'tu_1', name: 'Read', input: '{"file_path":"x"}' },
    { kind: 'tool_result', id: 'tu_1', bytes: Buffer.byteLength('file says planted-word-default'), failed: false },
  ]);
  // Printed for a person: each call with its text and its way.
  const printed = await runCli(d.sb, d.project, ['report', orderId, '--calls']);
  assert.equal(printed.code, 0, printed.stderr);
  assert.ok(printed.stdout.includes(calls.runs[1]?.sentDigest ?? '-'), printed.stdout);
  assert.match(printed.stdout, /execute/);
  assert.match(printed.stdout, /I will read the file\. said-word-default/);
  assert.match(printed.stdout, /Read \{"file_path":"x"\}/);

  // What each call ran under (the audit trail, slice 5): the wall, the version of Vigivela that made it, the model (none
  // was named and the program reported none) and a keyed fingerprint of the account that paid, the same for both calls.
  const keyFile = join(d.sb.stateDir, 'account-key');
  assert.ok(existsSync(keyFile), 'the key of the fingerprints is kept in the state directory');
  const fingerprint = (account: string): string => createHmac('sha256', readFileSync(keyFile)).update(account).digest('hex');
  const OFF = [{ purpose: 'call', mode: 'off', from: 'variable' }];
  const ann = fingerprint('someone@example.invalid');
  assert.deepEqual(circumstances(d, 'attempts', orderId), [
    [OFF, VERSION, null, ann],
    [OFF, VERSION, null, ann],
  ]);

  // Another account behind the same plan: its call gets another fingerprint, and so does a try-out on it. Its address, with
  // a planted word, is in no record, log or file of the state directory.
  await d.fake.set({
    version: '9.9.9',
    auth: { ...SUBSCRIPTION, email: `${ACCOUNT_WORD}@example.invalid`, orgName: `${ACCOUNT_WORD} Org` },
    scenarios: [{ match: 'second account', intake: [{ answer: proposalAnswer() }] }, { match: 'single word', tryout: [{ text: 'ready' }] }],
  });
  const second = await submit(d, 'Write a greeting file for the second account');
  await until(d, second, 'the proposal', pendingKind('approve_revision'));
  const other = fingerprint(`${ACCOUNT_WORD}@example.invalid`);
  assert.notEqual(other, ann);
  assert.deepEqual(circumstances(d, 'attempts', second), [[OFF, VERSION, null, other]]);
  const tried = await serviceRpc<TryoutResult>(d.sb, 'tryout.run', { requester: 'ann', defaultExecutor: { executor: 'claude-code', billing: BILLING }, saveAsDefault: false });
  assert.equal(tried.body.outcome, 'answered', JSON.stringify(tried.body));
  const tryouts = queryDb<Record<string, unknown>>(d.sb, 'SELECT * FROM tryouts WHERE tryout_id = ?', tried.body.tryoutId);
  assert.deepEqual(
    tryouts.map((r) => [r.walls === undefined || r.walls === null ? r.walls : JSON.parse(String(r.walls)), r.vigivela_version, r.account_fingerprint]),
    [[OFF, VERSION, other]],
  );
  assert.equal(await d.service.stop(), 0);
  const files = filesUnder(d.sb.stateDir);
  assert.ok(files.some((f) => f.path.endsWith('vigivela.db')));
  assert.deepEqual(files.filter((f) => f.text.includes(ACCOUNT_WORD)).map((f) => f.path), [], 'the account\'s address is in no file of the state directory');
  assert.equal(d.service.log().includes(ACCOUNT_WORD), false, 'nor in the service\'s log');
  assert.equal(files.some((f) => f.text.includes('someone@example.invalid')), false);
});

test('a project without a chosen executor keeps its orders; choosing one starts them, and taking it away stops new ones', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { choose: false });
  const before = await config(d);
  assert.equal(before.executor, null);
  const first = await submit(d, 'Write a greeting file');
  const waiting = await status(d, first);
  assert.equal(waiting.state, 'received');
  assert.equal(waiting.waiting?.cause, 'intake_not_started');
  assert.match(waiting.nextAction.description, /vigivela config/);
  assert.deepEqual(d.fake.prints(), []);

  // Who pays must be said, and must be what the program reports.
  const silent = await choose(d, 'claude-code');
  assert.equal(silent.code, 2, silent.stdout);
  const other = await choose(d, 'claude-code', ['--billing', 'api_key:ANTHROPIC_API_KEY']);
  assert.equal(other.code, 1);
  assert.equal(other.json<ErrorRecord>().error.code, 'executor_unavailable');
  assert.match(other.json<ErrorRecord>().error.message, /paid for by subscription:max, not api_key:ANTHROPIC_API_KEY/);
  assert.equal((await config(d)).executor, null);
  const unknown = await choose(d, 'some-other-agent', ['--billing', BILLING]);
  assert.equal(unknown.code, 2, unknown.stdout);

  const chosen = await choose(d, 'claude-code', ['--billing', BILLING, '--model', 'sonnet']);
  assert.equal(chosen.code, 0, chosen.stdout + chosen.stderr);
  assert.doesNotMatch(chosen.stderr, /Fable/);
  await until(d, first, 'the proposal', pendingKind('approve_revision'));
  assert.equal(flag(d.fake.prints()[0]?.argv, '--model'), 'sonnet');
  // The program reported no model, so the attempt keeps the one the settings named.
  assert.deepEqual(circumstances(d, 'attempts', first).map((r) => r[2]), ['sonnet'], 'the model the settings named');

  // A model for the planning is kept with the choice, and one that can cost beyond the plan is told before it is saved.
  const planned = await choose(d, 'claude-code', ['--billing', BILLING, '--planning-model', 'claude-fable-5-2', '--lighter-work']);
  assert.equal(planned.code, 0, planned.stdout + planned.stderr);
  assert.match(planned.stderr, /Fable can be billed beyond the plan/);
  assert.equal((await config(d)).executor?.planningModel, 'claude-fable-5-2');
  assert.equal((await config(d)).executor?.lighterWork, true);
  assert.match((await runCli(d.sb, d.project, ['config'])).stdout, /Model for the planning: claude-fable-5-2\n {2}Clear work: a lighter model has one try at it before the usual one/);

  const none = await choose(d, 'none');
  assert.equal(none.code, 0, none.stdout + none.stderr);
  assert.equal((await config(d)).executor, null);
  const second = await submit(d, 'Write another greeting file');
  assert.equal((await status(d, second)).state, 'received');
  const choices = queryDb<{ executor: string }>(d.sb, 'SELECT executor FROM project_executor_choices ORDER BY rowid');
  assert.deepEqual(choices.map((c) => c.executor), ['claude-code', 'claude-code', 'none'], 'every choice is kept');
});

test('an order under way when the executor is taken away waits where it is, cannot be authorized, and goes on once one is chosen', async () => {
  const d = await setupClaude({
    auth: SUBSCRIPTION,
    scenarios: [
      {
        match: 'greeting',
        intake: [
          { answer: { outcome: 'question', question: { question: 'In which language?', evidence: ['The request names none.'], expectedDecision: 'A language.', category: 'choice_within_agreement' } } },
          { answer: proposalAnswer() },
        ],
        execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }],
      },
      { match: 'farewell', intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'farewell.txt', description: 'The farewell.' }], criteria: [{ id: 'A', expected: 'It is there', check: 'file_exists', path: 'farewell.txt' }] }) }], execute: [] },
      {
        match: 'welcome',
        intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'welcome.txt', description: 'The welcome.' }], criteria: [{ id: 'A', expected: 'It is there', check: 'file_exists', path: 'welcome.txt' }] }) }],
        execute: [{ raw: 'I could not do that.', exit: 1 }, { answer: doneAnswer(), edits: [{ path: 'welcome.txt', content: 'welcome\n' }] }],
      },
    ],
  });
  // A third order fails a call during the work and waits for a person.
  const failing = await approved(d, 'Write a welcome file');
  const blocked = await until(d, failing, 'the block', inState('blocked'));
  const asking = await submit(d, 'Write a greeting file');
  const asked = await until(d, asking, 'the question', pendingKind('answer_question'));
  const proposing = await submit(d, 'Write a farewell file');
  const proposed = await until(d, proposing, 'the proposal', pendingKind('approve_revision'));
  const calls = d.fake.prints().length;

  assert.equal((await choose(d, 'none')).code, 0);
  // Intake cannot go on: the answer is kept, and the order says what it waits for.
  await decideOk(d, 'reply', asking, asked.stateVersion, 'English.');
  const kept = await status(d, asking);
  assert.deepEqual([kept.state, kept.waiting?.cause, kept.nextAction.actor], ['draft', 'executor_not_chosen', 'person']);
  assert.match(kept.nextAction.description, /Choose an executor \(vigivela config\)\. The draft goes on as soon as one is chosen\./);
  // A proposal cannot be authorized for an executor that is not there.
  const refused = await decide(d, 'approve', proposing, proposed.stateVersion);
  assert.notEqual(refused.code, 0);
  assert.equal(refused.json<ErrorRecord>().error.code, 'not_authorized');
  assert.match(refused.json<ErrorRecord>().error.message, /No executor is chosen for the project, so nothing can be authorized to run this order\./);
  assert.equal((await status(d, proposing)).state, 'waiting_for_person');
  // A person's retry is kept, and the work waits for an executor.
  await decideOk(d, 'retry', failing, blocked.stateVersion);
  const queued = await status(d, failing);
  assert.deepEqual([queued.state, queued.waiting?.cause], ['queued', 'executor_not_chosen']);
  assert.match(queued.nextAction.description, /The work starts as soon as one is chosen\./);
  // Nobody can take any of the three further but the owner, who is told so.
  for (const orderId of [failing, asking, proposing]) assert.equal((await runCli(d.sb, d.project, ['wait', orderId])).code, 0);
  assert.match((await runCli(d.sb, d.project, ['list'])).stdout, /\n3 orders need you: /);
  assert.equal(d.fake.prints().length, calls, 'the agent was not started meanwhile');

  // With an executor again, both go on from where they were.
  assert.equal((await choose(d, 'claude-code', ['--billing', BILLING])).code, 0);
  const again = await until(d, asking, 'the proposal after the answer', pendingKind('approve_revision'));
  const resumed = d.fake.prints().filter((call) => call.purpose === 'intake' && /Write a greeting file/.test(call.prompt ?? '')).at(-1);
  assert.match(resumed?.prompt ?? '', /Question: In which language\?\nAnswer: English\./);
  await decideOk(d, 'approve', asking, again.stateVersion);
  assert.equal((await until(d, asking, 'closure', inState('closed'))).outcome, 'succeeded');
  await decideOk(d, 'approve', proposing, (await status(d, proposing)).stateVersion);
  assert.equal((await until(d, failing, 'closure of the retried order', inState('closed'))).outcome, 'succeeded');
});

test('an agent that is not installed, not logged in or out of quota leaves the order waiting with the cause; none of them closes it', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [{ failure: { status: 429, text: 'usage limit reached' } }, { answer: proposalAnswer() }], execute: [] }] });

  // Out of quota: the call was made, so what it used is recorded.
  const quota = await submit(d, 'Write a greeting file');
  const waited = await until(d, quota, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_quota');
  assert.match(waited.waiting?.detail ?? '', /usage limit is reached: usage limit reached/);
  assert.equal(waited.nextAction.actor, 'person');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE order_id = ?', quota)[0]?.n, 1);
  await decideOk(d, 'retry', quota, waited.stateVersion);
  await until(d, quota, 'the proposal after the retry', pendingKind('approve_revision'));

  // Not logged in: the agent is not started.
  const started = d.fake.prints().length;
  await d.fake.set({ auth: { loggedIn: false }, scenarios: [GREETING] });
  const login = await submit(d, 'Write a greeting file again');
  const noLogin = await until(d, login, 'the wait', inState('waiting_for_executor'));
  assert.equal(noLogin.waiting?.cause, 'executor_login');
  assert.match(noLogin.waiting?.detail ?? '', /not logged in/);
  assert.equal((await config(d)).connections[0]?.status, 'login_required');

  // Not installed.
  await d.fake.remove();
  const missing = await submit(d, 'Write a third greeting file');
  const notInstalled = await until(d, missing, 'the wait', inState('waiting_for_executor'));
  assert.equal(notInstalled.waiting?.cause, 'executor_not_installed');
  const gone = await config(d);
  assert.equal(gone.connections[0]?.status, 'not_installed');
  assert.match(gone.notes.join(' '), /cannot be used now, so orders wait/);
  const refused = await choose(d, 'claude-code', ['--billing', BILLING]);
  assert.equal(refused.json<ErrorRecord>().error.code, 'executor_unavailable');
  assert.equal(d.fake.prints().length, started, 'the agent was started for neither');

  // Restored: a person's retry lets the order go on.
  await d.fake.install();
  await d.fake.set({ auth: SUBSCRIPTION, scenarios: [{ match: 'third greeting', intake: [{ answer: proposalAnswer() }] }, GREETING] });
  await decideOk(d, 'retry', missing, notInstalled.stateVersion);
  await until(d, missing, 'the proposal once the agent is back', pendingKind('approve_revision'));
  for (const id of [quota, login, missing]) assert.notEqual((await status(d, id)).state, 'closed');
});

test('at the limit of its subscription the agent is tried again by the service until it answers: no attempt is used and nobody is asked', async () => {
  const atLimit = { failure: { status: 429, text: "You've hit your 5-hour limit · resets 6:10pm (Asia/Taipei)" } };
  const draft = { answer: proposalAnswer() };
  // Behind the wall the stand-in keeps no count of its calls: the limit ends when the drill gives it another script.
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [atLimit], execute: [] }] }, {}, { wall: 'srt', settings: ['--max-attempts', '1'] });
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.2 } });
  const refusedTwice = (s: OrderStatus): boolean => (s.blocks.find((b) => b.endedAt === null)?.steps.at(-1)?.tries ?? 0) >= 2;

  const orderId = await submit(d, 'Write a greeting file');
  const waiting = await until(d, orderId, 'two refusals at intake', refusedTwice);
  assert.deepEqual(waiting.blocks[0]?.facts.passes, { until: null });
  await d.fake.set({ auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [draft], execute: [atLimit] }] });
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.equal(proposed.workOrder?.budget?.maxAttempts, 1);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  await until(d, orderId, 'two refusals in work', refusedTwice);
  await d.fake.set({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  const r = (await report(d, orderId)).report;
  assert.deepEqual(r?.interventions.events.filter((e) => e.actor.startsWith('person:')).map((e) => e.kind), ['approval']);
  assert.equal(r?.autonomy?.decisions.length, 2, 'one line for each of the two waits');
});

test('a billing source other than the one the owner agreed to starts no agent; the order waits until it is back or agreed to', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] });
  // A key in the environment of the service would make the same program bill it instead.
  await d.fake.set({ auth: { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' }, scenarios: [GREETING] });
  const orderId = await submit(d, 'Write a greeting file');
  const waited = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_billing');
  assert.match(waited.waiting?.detail ?? '', /would now be paid for by api_key:ANTHROPIC_API_KEY; this project's executor was chosen with subscription:max\. The agent was not started\./);
  assert.equal(waited.nextAction.actor, 'person');
  assert.deepEqual(d.fake.prints(), [], 'no model call was made on the other billing source');
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records')[0]?.n, 0);
  assert.match((await config(d)).notes.join(' '), /would now be paid for by api_key:ANTHROPIC_API_KEY; it was chosen with subscription:max/);
  // The service does not retry this by itself, and the brief says why and what to do.
  const billingBrief = waited.pendingDecision?.kind === 'resolve_block' ? waited.pendingDecision.brief : undefined;
  assert.deepEqual(billingBrief?.tried.map((t) => [t.rung, t.what]), [[4, 'Who pays for the work changed, and a change of billing source needs its owner to agree. A person decides.']]);
  assert.deepEqual([billingBrief?.recommended, billingBrief?.why], ['retry', 'After you restored the billing source, or chose the executor again with the new one (vigivela config executor).']);

  // A retry alone changes nothing: the owner has not agreed.
  await decideOk(d, 'retry', orderId, waited.stateVersion);
  const again = await until(d, orderId, 'the second wait', (s) => s.state === 'waiting_for_executor' && s.stateVersion > waited.stateVersion);
  assert.equal(again.waiting?.cause, 'executor_billing');
  assert.deepEqual(d.fake.prints(), []);

  // The owner agrees to the new source: the order goes on, and the usage names it.
  const agreed = await choose(d, 'claude-code', ['--billing', 'api_key:ANTHROPIC_API_KEY']);
  assert.equal(agreed.code, 0, agreed.stdout + agreed.stderr);
  await decideOk(d, 'retry', orderId, again.stateVersion);
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.deepEqual(
    queryDb<{ source: string }>(d.sb, 'SELECT source FROM usage_records').map((u) => u.source),
    ['claude-code:api_key:ANTHROPIC_API_KEY'],
  );
});

// Bubblewrap by itself is the wall without a way out, and a program of Linux.
test.skipIf(engineMissing('bwrap'))('behind a wall that gives no network the agent is not started, and the order says why', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [GREETING] }, {}, { wall: 'bwrap' });
  const view = await config(d);
  assert.equal(view.containment.mode, 'bwrap', 'this drill needs bubblewrap on this machine');
  assert.match(view.notes.join(' '), /^Orders wait: /);
  const orderId = await submit(d, 'Write a greeting file');
  const waited = await until(d, orderId, 'the wait', inState('waiting_for_executor'));
  assert.equal(waited.waiting?.cause, 'executor_confinement');
  assert.match(waited.waiting?.detail ?? '', /VIGIVELA_WALL=srt for a wall that lets it reach these hosts and nothing else, or with VIGIVELA_WALL=off/);
  assert.doesNotMatch(waited.waiting?.detail ?? '', /fake-claude\//, 'the program is named without its directory');
  assert.equal(waited.nextAction.actor, 'person');
  assert.deepEqual(d.fake.prints(), [], 'the agent was not started');
  const brief = waited.pendingDecision?.kind === 'resolve_block' ? waited.pendingDecision.brief : undefined;
  assert.deepEqual(brief?.tried.map((t) => [t.rung, t.what]), [[4, "How the service confines what it starts is its owner's to change. A person decides."]]);
  assert.deepEqual([brief?.recommended, brief?.why], ['retry', 'After the service runs with a wall the executor can work behind, or with none.']);
});

const WITH_KEY = { loggedIn: true, authMethod: 'api_key', apiProvider: 'firstParty', apiKeySource: 'ANTHROPIC_API_KEY' };

test('behind the wall with a way out the agent works an order to its end: it finds its login and nothing else of the home, gets no variable of the service, and reaches no host but its own', async () => {
  const other = await host();
  const look = {
    match: 'greeting',
    intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'greeting.txt', description: 'The greeting.' }, { path: 'seen.json', description: 'What the agent could see.' }] }) }],
    execute: [{ answer: doneAnswer('{{checks}}'), edits: [{ path: 'greeting.txt', content: 'helo\n' }, { path: 'stray.txt', content: 'not asked for\n' }], turns: [{ checks: ['greets'], edits: [{ path: 'greeting.txt', content: 'hello\n' }] }, { checks: ['greets'] }], look: 'seen.json', reach: [`http://127.0.0.1:${other.port}/`, 'http://elsewhere.invalid/'] }],
  };
  // A key among the service's variables: the wall does not pass it on, so it must not count when the program is asked who pays.
  const greets = { name: 'greets', expected: 'It greets', run: ['sh', '-c', 'cat greeting.txt; touch new.txt 2>/dev/null && echo writable || echo read-only; grep -q hello greeting.txt'] };
  const d = await setupClaude({ auth: SUBSCRIPTION, authWithKey: WITH_KEY, scenarios: [look] }, { '.vigivela/checks.json': checksFile([greets]) }, { wall: 'srt', env: { ANTHROPIC_API_KEY: 'made-up-not-a-key' } });
  await acceptChecks(d);
  const view = await config(d);
  assert.deepEqual(view.containment, { mode: 'srt', detail: null }, 'this drill needs bubblewrap, socat and ripgrep on this machine');
  assert.equal(view.connections[0]?.billingSource, BILLING, 'asked with the variables the call gets');
  assert.deepEqual(view.notes, []);

  // Vigivela's own login, where the service keeps it (beside its state directory), and the user's home with what is nobody else's business.
  const home = d.sb.env.HOME ?? '';
  const ours = join(d.sb.base, 'vigivela-claude', 'login');
  await mkdir(ours, { recursive: true });
  await writeFile(join(ours, '.credentials.json'), '{"made-up":"not a login"}\n');
  await writeFile(join(ours, 'history.jsonl'), 'what the user asked before\n');
  await mkdir(join(home, '.claude'), { recursive: true });
  await writeFile(join(home, '.claude', '.credentials.json'), '{"made-up":"not the login of Vigivela"}\n');
  await writeFile(join(home, 'secret.txt'), 'in the home directory\n');

  const orderId = await approved(d, 'Write a greeting file');
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.equal(readFileSync(join(d.project, 'greeting.txt'), 'utf8'), 'hello\n');
  assert.equal(existsSync(join(d.project, 'stray.txt')), false);
  // While it worked, the agent had a check run behind a second wall: on its copy as it stood, which the check cannot change.
  const tried = queryDb<{ response: string }>(d.sb, "SELECT response FROM attempts WHERE order_id = ? AND purpose = 'execute'", orderId)[0]?.response ?? '{}';
  assert.deepEqual(
    (JSON.parse((JSON.parse(tried) as { summary: string }).summary) as { name: string; answer: string }[]).map((c) => c.answer.replace(/^Run run_\w+\n/, '')),
    ['1', '0'].map((code, i) => `exit status: ${code}\nsignal: (none)\ntimed out: no\nthe end of the output:\n${i === 0 ? 'helo' : 'hello'}\nread-only\n`),
  );
  // Each call records the wall it ran behind, which the owner named (the audit trail, slice 5).
  const SRT = [{ purpose: 'call', mode: 'srt', from: 'variable' }];
  const ran = circumstances(d, 'attempts', orderId);
  assert.deepEqual(ran.map(([walls, version]) => [walls, version]), [[SRT, VERSION], [SRT, VERSION]]);
  assert.match(String(ran[0]?.[3]), /^[0-9a-f]{64}$/, 'the account that paid, as a fingerprint');

  const saw = JSON.parse(readFileSync(join(d.project, 'seen.json'), 'utf8')) as { cwd: string; home: string[]; library: string[]; own: string[]; loginReadable: boolean; loginWritable: boolean; variables: string[]; tmpdir: string; temporary: string | null; ownWritable: boolean; reached: Record<string, string> };
  assert.ok(saw.cwd.startsWith(join(d.sb.stateDir, 'work')), 'it worked in its copy');
  if (MAC) {
    // The Mac wall's home also holds Bun's own transpiler cache (Library/Caches/bun), which the stand-in's runtime writes there: nothing else may be in Library.
    assert.deepEqual(saw.home.filter((name) => name !== 'Library'), []);
    assert.deepEqual(saw.library.filter((path) => path !== 'Caches' && path !== 'Caches/bun' && !path.startsWith('Caches/bun/')), [], 'Library holds nothing but Bun\'s own cache');
  } else {
    assert.deepEqual(saw.home, [], 'the user\'s own login directory is not shown');
  }
  // The Mac wall shows the login only as a file, so the directory around it cannot even be listed.
  if (MAC) assert.equal(saw.own as unknown, 'EPERM', 'Vigivela\'s login directory cannot be listed');
  else assert.deepEqual(saw.own, ['.credentials.json']);
  assert.deepEqual([saw.loginReadable, saw.loginWritable], [true, false], 'the login is there to be used, not to be changed');
  assert.deepEqual(saw.variables.filter((name) => name === 'ANTHROPIC_API_KEY' || name.startsWith('VIGIVELA_')), []);
  // The Mac wall gives each process its own temporary directory, not /tmp.
  if (MAC) assert.match(saw.tmpdir, /\/wall\/scratch\/[^/]+\/tmp$/);
  else assert.equal(saw.tmpdir, '/tmp');
  assert.equal(saw.temporary, saw.tmpdir, 'the variable the program goes by on a Mac names the same directory');
  // On a Mac the wall moves a directory of the service's home into the process's own home, where the process may write
  // beside the files linked there. This drill keeps Vigivela's login outside that home, so the Mac wall shows it only as a
  // file where it is, and nothing beside it can be written: an open item of tasks/2026-12-17-claude-login-renewal/todo.md.
  if (MAC) assert.equal(saw.ownWritable, false, 'outside the home the Mac wall shows the login only as a file');
  else assert.equal(saw.ownWritable, true, 'it may write its own files beside the login');
  // A host that is not the agent's model service: refused by the wall, and it never heard of it.
  assert.deepEqual(saw.reached, { [`http://127.0.0.1:${other.port}/`]: '403', 'http://elsewhere.invalid/': '403' });
  assert.equal(other.requests(), 0);
  assert.equal(readFileSync(join(home, '.claude', '.credentials.json'), 'utf8'), '{"made-up":"not the login of Vigivela"}\n');
  assert.equal(existsSync(join(home, '.claude.json')), false, 'what the program writes in its home stays behind the wall');

  // A canary run (here of no case, so the evaluator is not called) records the same: the wall, the version, the account.
  await acceptPolicy(d, { acceptance: { evaluatorMayJudge: true, evaluatorMayRun: false } });
  const run = await serviceRpc<CanaryRun>(d.sb, 'canaries.run', { cwd: d.project, project: null });
  assert.equal(run.status, 200, JSON.stringify(run.body));
  const runs = queryDb<Record<string, unknown>>(d.sb, 'SELECT * FROM canary_runs WHERE run_id = ?', run.body.runId);
  assert.deepEqual(
    runs.map((r) => [typeof r.walls === 'string' ? JSON.parse(r.walls) : r.walls, r.vigivela_version, r.account_fingerprint]),
    [[SRT, VERSION, ran[0]?.[3]]],
  );
});

test('behind the wall an agent whose login directory the owner named finds its login there and may write beside it; the owner\'s directory stays as it was', async () => {
  const look = {
    match: 'greeting',
    intake: [{ answer: proposalAnswer({ deliverables: [{ path: 'greeting.txt', description: 'The greeting.' }, { path: 'seen.json', description: 'What the agent could see.' }] }) }],
    execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }], look: 'seen.json', reach: [] }],
  };
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [look] }, {}, { wall: 'srt' });
  const own = join(d.sb.env.HOME ?? '', 'agent-claude', 'login');
  await mkdir(own, { recursive: true });
  await chmod(join(own, '..'), 0o700);
  await writeFile(join(own, '.credentials.json'), '{"made-up":"not a login"}\n');
  await writeFile(join(own, 'history.jsonl'), 'what the user asked before\n');
  await d.service.stop();
  d.sb.env.VIGIVELA_CLAUDE_LOGIN_DIR = own;
  d.service = await startService(d.sb);

  const orderId = await approved(d, 'Write a greeting file');
  assert.equal((await until(d, orderId, 'closure', inState('closed'))).outcome, 'succeeded');
  const saw = JSON.parse(readFileSync(join(d.project, 'seen.json'), 'utf8')) as { own: string[]; loginReadable: boolean; loginWritable: boolean; ownWritable: boolean };
  assert.deepEqual(saw.own, ['.credentials.json'], 'its login and nothing else of that directory');
  assert.deepEqual([saw.loginReadable, saw.loginWritable, saw.ownWritable], [true, false, true]);
  assert.deepEqual(readdirSync(own).sort(), ['.credentials.json', 'history.jsonl']);
});

test('without a wall a key among the service\'s variables changes who pays, and the owner is shown that', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, authWithKey: WITH_KEY, scenarios: [] }, {}, { choose: false, env: { ANTHROPIC_API_KEY: 'made-up-not-a-key' } });
  const view = await config(d);
  assert.equal(view.containment.mode, 'off');
  assert.equal(view.connections[0]?.billingSource, 'api_key:ANTHROPIC_API_KEY');
});

test('the registered checks are offered to the agent by name, and the service runs the one it names as the owner registered it', async () => {
  const script = (control?: 'no_tools'): FakeScript => (
    {
      auth: SUBSCRIPTION,
      ...(control ? { control } : {}),
      scenarios: [
        {
          match: control ? 'again' : 'Write the report',
          intake: [
            {
              answer: proposalAnswer({
                goal: 'The report states the total.',
                deliverables: [{ path: 'report.txt', description: 'The report.' }],
                criteria: [{ id: 'A', expected: 'The report states the right total.', check: 'command', name: 'total' }],
              }),
            },
          ],
          execute: [{ answer: doneAnswer(), edits: [{ path: 'report.txt', content: 'total: 2\n' }], turns: [{ checks: ['total'], edits: [{ path: 'report.txt', content: 'total: 3\n' }] }, { checks: ['total', 'lint', 'e2e'] }] }],
        },
      ],
    }
  );
  const d = await setupClaude(
    script(),
    { '.vigivela/checks.json': checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['grep', '-q', 'total: 3', 'report.txt'] }, { name: 'e2e', expected: 'It opens in a browser.', run: ['true'], outside: true }]) },
  );
  await acceptChecks(d);
  const orderId = await submit(d, 'Write the report');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.match(d.fake.prints()[0]?.prompt ?? '', /# Registered checks you may name\n\n- total: The report states the right total\./);
  // The agent gave a name. The command is the one the owner accepted.
  const check = proposed.workOrder?.criteria[0]?.check;
  assert.deepEqual(check?.kind === 'command' ? [check.name, check.run] : null, ['total', ['grep', '-q', 'total: 3', 'report.txt']]);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'succeeded');
  assert.match(d.fake.prints()[1]?.prompt ?? '', /the registered check "total", which the service runs after your call: grep -q total: 3 report\.txt/);
  assert.equal(readFileSync(join(d.project, 'report.txt'), 'utf8'), 'total: 3\n');
  // The agent had it run on its work first, found its fault and put it right in the same call: the review's own run is the third.
  assert.match(d.fake.prints()[1]?.prompt ?? '', /# The checks you can have run\n[\s\S]*\n- total: The report states the right total\.\n/);
  const offer = (d.fake.prints()[1]?.prompt ?? '').split(/^# /m).find((part) => part.startsWith('The checks you can have run')) ?? '';
  assert.doesNotMatch(offer, /e2e/, 'one outside the wall is nothing the agent can have run');
  assert.deepEqual(
    queryDb<{ asked_by: string | null; result: string }>(d.sb, 'SELECT asked_by, result FROM check_runs WHERE order_id = ? ORDER BY rowid', orderId).map((r) => [r.asked_by, (JSON.parse(r.result) as { exitCode: number }).exitCode]),
    [['worker', 1], ['worker', 0], [null, 0]],
  );
  const calls = (await runCli(d.sb, d.project, ['report', orderId, '--calls'])).stdout;
  assert.match(calls, /run_check[^\n]*total/, calls);
  // The command records the wall it ran behind and the version of Vigivela that ran it (the audit trail, slice 5).
  assert.deepEqual(circumstances(d, 'check_runs', orderId), Array(3).fill([[{ purpose: 'call', mode: 'off', from: 'variable' }], VERSION]));

  // A version of the agent's program that does not take the tool: the work is done as before, and the owner can see why.
  await d.fake.set(script('no_tools'));
  await writeFile(join(d.project, 'report.txt'), '');
  const later = await submit(d, 'Write the report again');
  const again = await until(d, later, 'the second proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', later, again.stateVersion);
  await until(d, later, 'the end of its call', (s) => s.latestReview != null);
  assert.deepEqual(queryDb(d.sb, "SELECT checks_not_given FROM attempts WHERE order_id = ? AND purpose = 'execute' ORDER BY rowid LIMIT 1", later), [{ checks_not_given: "Claude Code 9.9.9 did not take the tool that runs the project's checks" }]);
  assert.match((await runCli(d.sb, d.project, ['doctor'])).stdout, /attention[^\n]*The agent could not try its own work in its last order: Claude Code 9\.9\.9 did not take the tool/);
  const now = await status(d, later);
  if (now.state !== 'closed') await decideOk(d, 'cancel', later, now.stateVersion, 'Seen enough.');
  assert.match((await runCli(d.sb, d.project, ['report', later])).stdout, /attempt 1 could not try its own work: Claude Code 9\.9\.9 did not take the tool/);
});

// What an order's attempts recorded of the answers the service refused, oldest first.
const keptAnswers = (d: ClaudeDrill, orderId: string): { reason: string; answer: string }[] =>
  queryDb<{ response: string }>(d.sb, 'SELECT response FROM attempts WHERE order_id = ? ORDER BY rowid', orderId).flatMap((r) => (JSON.parse(r.response) as { rejectedAnswers?: { reason: string; answer: string }[] }).rejectedAnswers ?? []);

test('an answer that cannot be read is asked for once more where it was a structured answer and refused: no JSON, no answer, a server error and an outcome of the other step make one run, the others two and a block that keeps both answers', async () => {
  const half = { answer: { outcome: 'proposal' } };
  const d = await setupClaude({
    auth: SUBSCRIPTION,
    scenarios: [
      { match: 'no json', intake: [{ raw: 'I could not do that.\n', exit: 1 }] },
      { match: 'no answer', intake: [{}] },
      { match: 'half an answer', intake: [half, half] },
      { match: 'absolute path', intake: [{ answer: proposalAnswer({ deliverables: [{ path: '/etc/passwd', description: 'x' }] }) }, { answer: proposalAnswer({ deliverables: [{ path: '/etc/passwd', description: 'y' }] }) }] },
      { match: 'own command', intake: [{ answer: proposalAnswer({ criteria: [{ id: 'A', expected: 'runs', check: 'run', path: 'sh -c true' }] }) }, { answer: proposalAnswer({ criteria: [{ id: 'A', expected: 'runs', check: 'run', path: 'sh -c true' }] }) }] },
      { match: 'server error', intake: [{ failure: { status: 529, text: 'overloaded' } }] },
      { match: 'wrong work', intake: [{ answer: proposalAnswer() }], execute: [{ answer: { outcome: 'proposal' }, edits: [{ path: 'greeting.txt', content: 'hello\n' }] }, { answer: { outcome: 'done', summary: 'not asked for' } }] },
    ],
  });
  // A correction run is not given the request; the stand-in notes which scenario it belongs to.
  const printsFor = (word: string): number => d.fake.prints().filter((p) => (p as { scenario?: string }).scenario !== undefined && word.includes((p as { scenario?: string }).scenario ?? '\u0000')).length;
  const blockedWith = async (request: string, reason: RegExp, runs: number, kept: number, usages = runs): Promise<void> => {
    const orderId = await submit(d, request);
    const blocked = await until(d, orderId, `the block of "${request}"`, inState('blocked'));
    assert.match(blocked.waiting?.detail ?? '', reason, request);
    assert.equal(blocked.workOrder?.goal ?? null, null, 'nothing was taken as a proposal');
    assert.equal(printsFor(request), runs, `${request}: runs of the program`);
    assert.equal(keptAnswers(d, orderId).length, kept, `${request}: answers kept`);
    assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM usage_records WHERE order_id = ?', orderId)[0]?.n, usages, `${request}: usage of every run`);
  };
  await blockedWith('no json please', /ended with code 1 without the result it was asked for\./, 1, 0, 1);
  await blockedWith('no answer please', /finished without the structured answer it was asked for/, 1, 0);
  await blockedWith('half an answer please', /not in the agreed shape after one correction: the outcome is "proposal" but "proposal" is missing/, 2, 2);
  const halfId = queryDb<{ order_id: string }>(d.sb, "SELECT order_id FROM orders WHERE original_request LIKE 'half an answer%'")[0]?.order_id ?? '';
  // Both runs of the call are kept with it, each with what it was sent (the audit trail, slice 3).
  const halfRuns = queryDb<{ place: number; sent_digest: string }>(d.sb, "SELECT place, sent_digest FROM call_runs WHERE call_kind = 'attempt' AND call_id = (SELECT attempt_id FROM attempts WHERE order_id = ?) ORDER BY place", halfId);
  const halfPrints = d.fake.prints().filter((p) => (p as { scenario?: string }).scenario === 'half an answer');
  assert.equal(halfPrints.length, 2);
  assert.deepEqual(halfRuns.map((r) => [r.place, r.sent_digest]), halfPrints.map((p, i) => [i + 1, digestOf(masked(readFileSync(join(d.fake.dir, `stdin-${p.pid}.txt`), 'utf8')))]));
  const halfStatus = await status(d, halfId);
  assert.equal(halfStatus.rejectedAnswers.length, 2);
  assert.deepEqual(halfStatus.rejectedAnswers.map((v) => v.corrected), [false, false]);
  assert.ok(halfStatus.rejectedAnswers.every((v) => v.purpose === 'intake' && v.answer.includes('proposal')));
  await blockedWith('absolute path please', /after one correction: .*deliverables\[0\]\.path/, 2, 2);
  await blockedWith('own command please', /after one correction: .*unknown check "run"/, 2, 2);

  // A failure of the model's service may pass: the order waits for a retry.
  const overloaded = await submit(d, 'server error please');
  const retry = await until(d, overloaded, 'the wait', inState('waiting_for_retry'));
  assert.match(retry.waiting?.detail ?? '', /\(529\): overloaded/);
  assert.equal(printsFor('server error please'), 1);

  // During the work: nothing of such a call reaches the project.
  const orderId = await approved(d, 'wrong work please');
  const blocked = await until(d, orderId, 'the block', inState('blocked'));
  // An outcome that is not one of the step's has none to keep: no correction run, and the answer is kept.
  assert.match(blocked.waiting?.detail ?? '', /not in the agreed shape: the outcome "proposal" is not one of done, question, stop, change/);
  assert.doesNotMatch(blocked.waiting?.detail ?? '', /after one correction/);
  assert.equal(printsFor('wrong work please'), 2, 'intake and one work run');
  assert.equal(existsSync(join(d.project, 'greeting.txt')), false);
  assert.equal(keptAnswers(d, orderId).length, 1);
  assert.equal(queryDb<{ n: number }>(d.sb, 'SELECT COUNT(*) AS n FROM reviews WHERE order_id = ?', orderId)[0]?.n, 0, 'no candidate was reviewed');
});

test('a change that names a check wrongly is corrected in the same call: the order waits for the change\'s decision, both runs are recorded, and the first answer is kept', async () => {
  const change = (name: string): Record<string, unknown> => ({
    outcome: 'change',
    change: {
      reason: 'The report must be checked.',
      proposal: {
        goal: 'The report states the total and is listed.',
        scope: null,
        constraints: [],
        deliverables: [
          { path: 'report.txt', description: 'The report.' },
          { path: 'index.txt', description: 'The list of files.' },
        ],
        criteria: [{ id: 'A', expected: 'The report states the right total.', check: 'command', name }],
        stopConditions: [],
      },
    },
  });
  const d = await setupClaude(
    {
      auth: SUBSCRIPTION,
      scenarios: [
        {
          match: 'report',
          intake: [{ answer: proposalAnswer({ goal: 'The report states the total.', deliverables: [{ path: 'report.txt', description: 'The report.' }], criteria: [{ id: 'A', expected: 'The report states the right total.', check: 'command', name: 'total' }] }) }],
          execute: [{ answer: change('check:total') }, { answer: change('total') }],
        },
      ],
    },
    { '.vigivela/checks.json': checksFile([{ name: 'total', expected: 'The report states the right total.', run: ['grep', '-q', 'total: 3', 'report.txt'] }]) },
  );
  await acceptChecks(d);
  const orderId = await approved(d, 'Write the report');
  const decision = await until(d, orderId, 'the change', pendingKind('approve_change'));
  assert.notEqual(decision.state, 'blocked');
  const usage = queryDb<{ call_id: string }>(d.sb, 'SELECT call_id FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId).map((u) => u.call_id);
  assert.equal(usage.length, 3, 'intake, the work call and its correction run');
  assert.ok(usage[2]?.endsWith(':correction'), String(usage[2]));
  assert.equal(new Set(usage).size, 3);
  const kept = keptAnswers(d, orderId);
  assert.equal(kept.length, 1);
  assert.ok(kept[0]?.answer.includes('check:total'));
  assert.match(kept[0]?.reason ?? '', /must be the name of a registered check/);
  const correction = d.fake.prints()[2];
  assert.ok((correction?.prompt ?? '').includes('Keep the outcome "change".'));
  assert.equal(flag(correction?.argv, '--tools'), '');
  // `vigivela status` shows the kept answer, in JSON and in the text.
  const shown = await status(d, orderId);
  assert.equal(shown.rejectedAnswers.length, 1);
  const view = shown.rejectedAnswers[0];
  assert.deepEqual(Object.keys(view ?? {}).sort(), ['answer', 'at', 'attemptId', 'corrected', 'number', 'purpose', 'reason', 'revision']);
  assert.equal(view?.purpose, 'execute');
  assert.equal(view?.corrected, true);
  assert.match(view?.reason ?? '', /must be the name of a registered check/);
  assert.ok(view?.answer.includes('check:total'));
  const text = await runCli(d.sb, d.project, ['status', orderId]);
  assert.equal(text.code, 0, text.stderr);
  assert.match(text.stdout, /answer not read: attempt \d+ \(execute, revision \d+\), corrected in the same call: .*must be the name of a registered check/);
  const list = await runCli(d.sb, d.project, ['list', '--json']);
  assert.equal(list.stdout.includes('check:total'), false, 'list shows no kept answer');
});

test('a call the service stops ends the agent, and nothing it wrote is brought in', async () => {
  const turns = turnsFile('cancel');
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] }] }, {}, { env: { VIGIVELA_TEST_TURNS_FILE: turns } });
  const orderId = await approved(d, 'Write a greeting file');
  const pid = await waitFor('the agent at work', async () => (existsSync(join(d.fake.dir, 'waiting')) ? Number(readFileSync(join(d.fake.dir, 'waiting'), 'utf8')) : undefined));
  assert.ok(isAlive(pid));
  const running = await status(d, orderId);
  assert.equal(running.state, 'running');
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  await waitFor('the agent to end', async () => (isAlive(pid) ? undefined : true));
  const closed = await until(d, orderId, 'closure', inState('closed'));
  assert.equal(closed.outcome, 'cancelled');
  assert.equal(existsSync(join(d.project, 'greeting.txt')), false);
  // The turn of the stopped call ended with it.
  await turnsEnded(turns, ['attempt']);
});

test('the agent asks a question, proposes a change and reports a stop condition through the same decisions as any executor', async () => {
  const d = await setupClaude({
    auth: SUBSCRIPTION,
    scenarios: [
      {
        match: 'greeting',
        intake: [
          { answer: { outcome: 'question', question: { question: 'In which language?', evidence: ['The request names none.'], expectedDecision: 'A language.', category: 'choice_within_agreement' } } },
          { answer: proposalAnswer({ stopConditions: ['The project already has a greeting.'] }) },
        ],
        execute: [
          {
            answer: {
              outcome: 'change',
              change: {
                reason: 'The greeting also needs an index entry.',
                proposal: {
                  goal: 'Write the greeting file and list it.',
                  scope: null,
                  constraints: [],
                  deliverables: [
                    { path: 'greeting.txt', description: 'The greeting.' },
                    { path: 'index.txt', description: 'The list of files.' },
                  ],
                  criteria: [{ id: 'A', expected: 'greeting.txt says hello', check: 'text_contains', path: 'greeting.txt', text: 'hello' }],
                  stopConditions: ['The project already has a greeting.'],
                },
              },
            },
            edits: [{ path: 'greeting.txt', content: 'hello\n' }],
          },
          { answer: { outcome: 'stop', stop: { condition: 'The project already has a greeting.', evidence: ['greeting.md exists.'] } } },
        ],
      },
    ],
  });
  const orderId = await submit(d, 'Write a greeting file');
  const asked = await until(d, orderId, 'the question', pendingKind('answer_question'));
  assert.match(JSON.stringify(asked.pendingDecision), /In which language\?/);
  await decideOk(d, 'reply', orderId, asked.stateVersion, 'English');
  const proposed = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  assert.match(d.fake.prints()[1]?.prompt ?? '', /Question: In which language\?\nAnswer: English/);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);

  // A change is a new agreement: a person decides, and nothing edited in that call is taken.
  const change = await until(d, orderId, 'the change', pendingKind('approve_change'));
  assert.equal(existsSync(join(d.project, 'greeting.txt')), false);
  assert.deepEqual(change.workOrder?.budget, proposed.workOrder?.budget, 'a change keeps the limits of the agreement');
  await decideOk(d, 'approve', orderId, change.stateVersion);

  // A stop condition of the agreement in force stops the order for a person.
  const stopped = await until(d, orderId, 'the stop', (s) => s.state === 'blocked' || s.pendingDecision?.kind === 'resolve_block');
  assert.match(stopped.waiting?.detail ?? '', /The project already has a greeting\./);
});

// --- The usage record: what the program reports of each run, and a run that did not come to a result ---------------

interface Observed {
  call_id: string;
  phase: string;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  models: string | null;
  turns: number | null;
  duration_ms: number | null;
  end_kind: string | null;
}
const observed = (d: ClaudeDrill, orderId: string): Observed[] =>
  queryDb<Observed>(d.sb, 'SELECT call_id, phase, input_tokens, output_tokens, total_tokens, models, turns, duration_ms, end_kind FROM usage_records WHERE order_id = ? ORDER BY rowid', orderId);
// What the order's report would say of these rows: the total is unknown where one call is, and the known part is kept.
const summed = (rows: Observed[]): { total: number | null; known: number; unmeasured: number } => {
  const known = rows.reduce((sum, r) => sum + (r.total_tokens ?? 0), 0);
  const unmeasured = rows.filter((r) => r.total_tokens === null).length;
  return { total: unmeasured > 0 ? null : known, known, unmeasured };
};

const TWO_MODELS = {
  'claude-opus-5-5': { inputTokens: 12, outputTokens: 34, cacheReadInputTokens: 560, cacheCreationInputTokens: 78, costUSD: 0.5 },
  'claude-haiku-5-5': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4, costUSD: 0.01 },
};
const MODELS_AS_STORED = [
  { model: 'claude-opus-5-5', freshInputTokens: 12, outputTokens: 34, cacheReadTokens: 560, cacheWriteTokens: 78, costUsd: 0.5 },
  { model: 'claude-haiku-5-5', freshInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, costUsd: 0.01 },
];

test('a result with two models, its turns, duration and subtype is recorded with the call; the same result without them leaves them null, and the tokens and the end are the same', async () => {
  const d = await setupClaude({
    auth: SUBSCRIPTION,
    scenarios: [
      {
        match: 'with facts',
        intake: [{ answer: proposalAnswer(), result: { modelUsage: TWO_MODELS, num_turns: 3, duration_ms: 1200, subtype: 'success' } }],
        execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }], result: { modelUsage: TWO_MODELS, num_turns: 5, duration_ms: 4100 } }],
      },
      { match: 'without facts', intake: [{ answer: proposalAnswer() }], execute: [{ answer: doneAnswer(), edits: [{ path: 'greeting.txt', content: 'hello\n' }] }] },
    ],
  });
  const withFacts = await approved(d, 'Write a greeting file with facts');
  assert.equal((await until(d, withFacts, 'closure', inState('closed'))).outcome, 'succeeded');
  const [intake, work] = observed(d, withFacts);
  assert.deepEqual([intake?.call_id, intake?.phase, intake?.turns, intake?.duration_ms, intake?.end_kind], ['claude-code:intake:r1:1', 'intake', 3, 1200, 'success']);
  assert.deepEqual(JSON.parse(intake?.models ?? 'null'), MODELS_AS_STORED);
  assert.deepEqual([work?.call_id, work?.phase, work?.turns, work?.duration_ms, work?.end_kind], ['claude-code:execute:r1:1', 'execution', 5, 4100, 'success']);
  assert.deepEqual(JSON.parse(work?.models ?? 'null'), MODELS_AS_STORED);
  // Each attempt names the models the program reported, in its order.
  assert.deepEqual(circumstances(d, 'attempts', withFacts).map((r) => r[2]), ['claude-opus-5-5, claude-haiku-5-5', 'claude-opus-5-5, claude-haiku-5-5'], 'the models the program reported');

  const without = await approved(d, 'Write a greeting file without facts');
  assert.equal((await until(d, without, 'closure', inState('closed'))).outcome, 'succeeded');
  const rows = observed(d, without);
  assert.equal(rows.length, 2);
  for (const [i, row] of rows.entries()) {
    assert.deepEqual([row.models, row.turns, row.duration_ms, row.end_kind], [null, null, null, 'success'], `row ${i}`);
    // The same tokens as with them: the entry's counts come from `usage`, as before.
    assert.deepEqual([row.input_tokens, row.output_tokens, row.total_tokens], [3210, 40, 3250], `row ${i}`);
    assert.deepEqual([observed(d, withFacts)[i]?.input_tokens, observed(d, withFacts)[i]?.total_tokens], [3210, 3250], `row ${i} with facts`);
  }
});

test('a run that was started and was stopped at the time limit or gave no result leaves an entry of unknown size, for a work call and for its correction run; the order\'s total is unknown and the known part is kept', async () => {
  const change = (name: string): Record<string, unknown> => ({
    outcome: 'change',
    change: { reason: 'The report must be checked.', proposal: { goal: 'The report.', scope: null, constraints: [], deliverables: [{ path: 'report.txt', description: 'The report.' }], criteria: [{ id: 'A', expected: 'It is right.', check: 'command', name }], stopConditions: [] } },
  });
  const proposal = { answer: proposalAnswer() };
  const d = await setupClaude(
    {
      auth: SUBSCRIPTION,
      scenarios: [
        { match: 'times out at work', intake: [proposal], execute: [{ answer: doneAnswer(), delayMs: 60_000 }] },
        { match: 'no result at work', intake: [proposal], execute: [{ raw: 'garbage\n', exit: 1 }] },
        { match: 'times out in correction', intake: [proposal], execute: [{ answer: change('check:total') }, { answer: change('total'), delayMs: 60_000 }] },
        { match: 'no result in correction', intake: [proposal], execute: [{ answer: change('check:total') }, { raw: 'garbage\n', exit: 1 }] },
      ],
    },
    {},
    // The executor is set with 3 seconds, as an owner would; the drill shortens the limit the service applies to 0.5 (a run of the
    // stand-in without the wall takes a fraction of it).
    { settings: ['--call-timeout', '3'], env: { VIGIVELA_TEST_TIMES: 'call_limit_ms=500' } },
  );
  const cases: Array<[string, string, string[][]]> = [
    ['times out at work', 'timed_out', [['claude-code:intake:r1:1', 'success'], ['claude-code:execute:r1:1', 'timed_out']]],
    ['no result at work', 'no_result', [['claude-code:intake:r1:1', 'success'], ['claude-code:execute:r1:1', 'no_result']]],
    ['times out in correction', 'timed_out', [['claude-code:intake:r1:1', 'success'], ['claude-code:execute:r1:1', 'success'], ['claude-code:execute:r1:1:correction', 'timed_out']]],
    ['no result in correction', 'no_result', [['claude-code:intake:r1:1', 'success'], ['claude-code:execute:r1:1', 'success'], ['claude-code:execute:r1:1:correction', 'no_result']]],
  ];
  for (const [request, end, ids] of cases) {
    const orderId = await approved(d, `${request} please`);
    await until(d, orderId, `the block of "${request}"`, inState('blocked'));
    const rows = observed(d, orderId);
    assert.deepEqual(rows.map((r) => [r.call_id, r.end_kind]), ids, request);
    const last = rows.at(-1);
    assert.deepEqual([last?.end_kind, last?.input_tokens, last?.output_tokens, last?.total_tokens, last?.models, last?.turns, last?.duration_ms], [end, null, null, null, null, null, null], request);
    assert.equal(last?.phase, 'execution', request);
    // Intake (and a first run that had a result) are measured; the run that was started is not.
    assert.deepEqual(summed(rows), { total: null, known: 3250 * (ids.length - 1), unmeasured: 1 }, request);
  }
});

test('a work run the service stops (a person cancels the order) leaves an entry of unknown size with the end "stopped"', async () => {
  const d = await setupClaude({ auth: SUBSCRIPTION, scenarios: [{ match: 'greeting', intake: [{ answer: proposalAnswer() }], execute: [{ wait: true }] }] });
  const orderId = await approved(d, 'Write a greeting file');
  await waitFor('the agent at work', async () => (existsSync(join(d.fake.dir, 'waiting')) ? true : undefined));
  const running = await status(d, orderId);
  await decideOk(d, 'cancel', orderId, running.stateVersion, 'No longer wanted.');
  await until(d, orderId, 'closure', inState('closed'));
  const rows = observed(d, orderId);
  assert.deepEqual(rows.map((r) => [r.call_id, r.end_kind, r.total_tokens]), [['claude-code:intake:r1:1', 'success', 3250], ['claude-code:execute:r1:1', 'stopped', null]]);
});

test('a call refused at the limit with a rejected event waits with the time the limit ends, and nothing else of the stream reaches a log, a record or a message', async () => {
  const PLANTED = 'planted-word-5c2e91';
  const resetsAt = Math.floor(Date.now() / 1000) + 2 * 3600;
  const proposal = { answer: proposalAnswer() };
  const script = {
    auth: SUBSCRIPTION,
    planted: PLANTED,
    scenarios: [
      { match: 'at the limit', intake: [proposal], execute: [{ failure: { status: 429, text: "You've hit your limit" }, limitEvent: { status: 'rejected', resetsAt, rateLimitType: 'five_hour' } }] },
      { match: 'without a result', intake: [proposal], execute: [{ answer: doneAnswer(), noResult: true }] },
    ],
  } as Parameters<typeof setupClaude>[0];
  const d = await setupClaude(script, {}, { settings: ['--max-attempts', '1'] });

  const limited = await approved(d, 'Write a greeting file at the limit');
  const waiting = await until(d, limited, 'the wait for the limit', (s) => s.blocks.some((b) => b.endedAt === null && b.facts.passes !== undefined));
  assert.deepEqual(waiting.blocks.find((b) => b.endedAt === null)?.facts.passes, { until: new Date(resetsAt * 1000).toISOString() });

  const silent = await approved(d, 'Write a greeting file without a result');
  const failed = await until(d, silent, 'the block of the call that gave no result', inState('blocked'));
  assert.doesNotMatch(JSON.stringify(failed), new RegExp(PLANTED));

  // The stand-in did write the word into its stream, and it is nowhere the service keeps or shows anything.
  assert.ok(d.fake.prints().length >= 4, 'the calls were made');
  const everything = [d.service.log(), d.service.out(), JSON.stringify(waiting), JSON.stringify(failed)];
  for (const id of [limited, silent]) {
    const shown = await runCli(d.sb, d.project, ['status', id, '--json']);
    everything.push(shown.stdout, shown.stderr);
    const reported = await runCli(d.sb, d.project, ['report', id, '--json']);
    everything.push(reported.stdout, reported.stderr);
  }
  for (const { name } of queryDb<{ name: string }>(d.sb, "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")) {
    everything.push(JSON.stringify(queryDb<Record<string, unknown>>(d.sb, `SELECT * FROM "${name}"`)));
  }
  assert.equal(everything.filter((text) => text.includes(PLANTED)).length, 0);
});
