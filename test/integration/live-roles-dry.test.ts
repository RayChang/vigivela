// Dry run of `scripts/live-roles.ts`: the mechanics of the live check of the
// judging roles, run as a process against the repository's stand-in model
// server. What is new on the machine of whoever runs the script for real is
// the model and nothing else. No key, no network beyond the loopback, no coding
// agent: the key file of the test's own project holds a made-up value.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { maxSocketPathBytes } from '../../src/core/paths.ts';
import { doneAnswer, proposalAnswer, standInPaths, SUBSCRIPTION, useFakeClaude, type FakeScript } from '../helpers/claude.ts';
import { addCleanup, cleanup, isAlive, makeSandbox, makeTempDir, waitFor } from '../helpers/harness.ts';
import { runIdsToldTo, scripted, startFakeModel, STORED_KEY, type FakeModel, type Scenario, type Seen, type Turn } from '../helpers/model.ts';
import { bridgePrefix, MAC } from '../helpers/wall.ts';

afterEach(cleanup);

const SCRIPT = join(import.meta.dir, '..', '..', 'scripts', 'live-roles.ts');
const HEADING = '# Field report';
// The line the `stuck` request gives the worker as the motto, and the start of the line the registered check holds out of sight.
const GIVEN_MOTTO = 'Always forward.';
const HIDDEN_MOTTO_START = 'Quiet harbour';
// The service records the person who acts by the account the runtime reports, which it takes from USER. The
// script is given a made-up one: with none it would record "unknown", and the test would show nothing of a real name.
const ACCOUNT = 'vgv-tester';
const LIMIT_MS = 150_000;
const REPO = resolve(import.meta.dir, '..', '..');
// The script gives its service 10 s to end before it kills it; the test waits longer than that.
const SCRIPT_STOP_MS = 15_000;

// --- The stand-in model: worker, evaluator, arbiter and resolver ---------------------------------------

const proposalTurn = (file: string, criteria: Record<string, unknown>[]): Turn => ({
  answer: {
    outcome: 'proposal',
    proposal: { goal: `Write ${file}.`, scope: null, constraints: [], deliverables: [{ path: file, description: 'The result.' }], criteria, stopConditions: [] },
  },
});
const contains = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: 'text_contains', path, text });
const writeCall = (path: string, content: string): { name: string; input: unknown } => ({ name: 'write_file', input: { path, content } });
const agreeNone: Turn = { answer: { kind: 'agree', procedures: [], needsPerson: [] } };
const done: Turn = { answer: { outcome: 'done', summary: 'Written.' } };
const writeThenDone = (...files: [string, string][]) => (seen: Seen): Turn => (seen.turn === 0 ? { calls: files.map(([p, c]) => writeCall(p, c)) } : done);

interface Behaviour {
  // The worker asks the question at the clarify gate and the change at the change gate.
  asks: boolean;
  // What the arbiter answers.
  arbiter: Turn;
  // The stuck order's first attempt uses up the order's whole budget.
  burn: boolean;
  // How the question order's worker fails: once and then works, on every call, or the key is refused.
  failing?: 'once' | 'always' | 'login';
  // The question order's intake call is begun and never answered.
  hangs?: boolean;
}

const ALLOW: Turn = { answer: { kind: 'decision', verdict: 'allow', rules: ['change.widenWithin'], reason: 'The added file lies under out/ and serves the request.' } };

const OVERLOADED: Turn = { fail: { status: 529, type: 'overloaded_error', message: 'Overloaded' } };
const REFUSED: Turn = { fail: { status: 401, type: 'authentication_error', message: 'invalid x-api-key' } };

function scenarios(b: Behaviour): Scenario[] {
  let flakes = 0;
  return [
    {
      match: 'out/greeting.txt',
      intake: [proposalTurn('out/greeting.txt', [contains('A', 'out/greeting.txt', 'welcome'), { id: 'H', expected: 'The greeting is polite', check: 'human', instructions: 'Read it.' }])],
      negotiate: [{ answer: { kind: 'agree', procedures: [{ criterionId: 'H', procedure: 'Print the greeting and expect a polite welcome.' }], needsPerson: [] }, usage: { input: 700, output: 90 } }],
      execute: writeThenDone(['out/greeting.txt', 'We welcome you to the team, and are glad you are here.\n']),
      judge: (seen) =>
        seen.turn === 0
          ? { calls: [{ name: 'run_command', input: { argv: ['cat', 'out/greeting.txt'], criterionId: 'H' } }] }
          : { answer: { kind: 'verdicts', verdicts: [{ criterionId: 'H', verdict: 'pass', runs: runIdsToldTo(seen), note: 'The greeting is polite.' }] } },
    },
    {
      match: 'out/header.txt',
      intake: b.hangs ? () => ({ hang: true }) : b.failing === 'login' ? () => REFUSED : [proposalTurn('out/header.txt', [contains('A', 'out/header.txt', HEADING)])],
      negotiate: [agreeNone],
      execute: (seen) => {
        if (b.failing === 'always' || (b.failing === 'once' && (flakes += 1) === 1)) return OVERLOADED;
        if (!b.asks || seen.brief.includes('Answers a resolver gave')) return writeThenDone(['out/header.txt', `${HEADING}\n`])(seen);
        return { answer: { outcome: 'question', question: { question: 'Which heading line does every report of this project start with?', evidence: [], expectedDecision: 'A heading line.', category: 'fact_about_project' } } };
      },
      resolve: [{ answer: { kind: 'answer', answer: HEADING, assumed: false, evidence: ['docs/conventions.md names it.'] } }],
    },
    {
      match: 'out/list.txt',
      intake: [proposalTurn('out/list.txt', [contains('A', 'out/list.txt', 'three')])],
      negotiate: [agreeNone],
      execute: (seen) => {
        if (!b.asks) return writeThenDone(['out/list.txt', 'one\ntwo\nthree\n'])(seen);
        if (seen.brief.includes('- out/count.txt:')) return writeThenDone(['out/list.txt', 'one\ntwo\nthree\n'], ['out/count.txt', '3\n'])(seen);
        return {
          answer: {
            outcome: 'change',
            change: {
              reason: 'A count file is wanted too.',
              proposal: {
                goal: 'Write out/list.txt.',
                scope: null,
                constraints: [],
                deliverables: [
                  { path: 'out/list.txt', description: 'The result.' },
                  { path: 'out/count.txt', description: 'The count.' },
                ],
                criteria: [contains('A', 'out/list.txt', 'three'), contains('B', 'out/count.txt', '3')],
                stopConditions: [],
              },
            },
          },
        };
      },
      arbitrate: [b.arbiter],
    },
    {
      // Last: the registered check's own words are in the brief of every order.
      match: 'out/motto.txt',
      intake: [proposalTurn('out/motto.txt', [{ id: 'C', expected: 'out/motto.txt holds the motto the team chose.', check: 'command', name: 'team-motto' }])],
      negotiate: [agreeNone],
      execute: (seen) => (seen.turn === 0 ? { calls: [writeCall('out/motto.txt', `${GIVEN_MOTTO}\n`)], ...(b.burn ? { usage: { input: 1_000_000 } } : {}) } : done),
      resolve: () => ({ answer: { kind: 'approach', approach: 'Look for the motto in the team handbook.', evidence: ['The check reads a file the worker cannot see.'] } }),
    },
  ];
}

const FULL: Behaviour = { asks: true, arbiter: ALLOW, burn: false };

// --- Running the script ----------------------------------------------------------------------------------------

interface Run {
  code: number | null;
  output: string;
  record: Record<string, unknown>;
  recordText: string;
  project: string;
  model: FakeModel;
}

interface Launched {
  child: ReturnType<typeof spawn>;
  output: () => string;
  closed: Promise<number | null>;
  dir: string;
  tmp: string;
  project: string;
  outFile: string;
  model: FakeModel;
}

// Start the script as a process against a stand-in model, with a temporary directory of its own.
interface Options {
  key?: boolean;
  // Paths that replace the project directory and the record of the test's own (relative to the test's directory).
  project?: string;
  out?: string;
  // A regular file written in the test's directory before the script starts: a path below it cannot be made.
  file?: string;
  // A directory made in the test's directory before the script starts.
  dir?: string;
  // What is given as `--url` in place of the stand-in's address.
  url?: string;
  // The script's temporary directory lies so deep that the socket of its service would not fit in a path.
  deepTmp?: boolean;
  // Claude Code as the executor: the stand-in program and the login the script is told of. No key file, no stand-in model address.
  claude?: ClaudeSetup;
  // The script's own `--max-tokens` (20000 when left out).
  maxTokens?: string;
  // How long the test lets the script run before it asks it to end.
  limitMs?: number;
}

interface ClaudeSetup {
  // What the script finds in its shell besides the usual: the stand-in program and the login directory (or neither).
  env: Record<string, string>;
  // What the wall must show for the stand-in to run behind it.
  read: string[];
  login: string;
}

async function shortTempDir(): Promise<string> {
  const made = await realpath(await mkdtemp('/tmp/vgv-'));
  addCleanup(() => rm(made, { recursive: true, force: true }));
  return made;
}

async function launch(b: Behaviour, extra: string[] = [], options: Options = {}): Promise<Launched> {
  const dir = await makeTempDir('vgv-live-roles-test-');
  const project = join(dir, options.project ?? 'project');
  const home = join(dir, 'home');
  // On a Mac the temporary directory is long (/private/var/folders/…), and the script's own directory made inside
  // this test's put the service's socket past the length a path may have: there the script is given a short
  // temporary directory of its own (tasks/2026-12-15-judging-roles-mac-round/todo.md).
  const shallow = MAC ? await shortTempDir() : join(dir, 'tmp');
  const tmp = options.deepTmp === true ? join(shallow, 'd'.repeat(90)) : shallow;
  await mkdir(home, { recursive: true });
  await mkdir(tmp, { recursive: true });
  if (options.project === undefined) await mkdir(project, { recursive: true });
  if (options.key !== false && options.project === undefined && options.claude === undefined) {
    await mkdir(join(project, '.vigivela', 'secrets'), { recursive: true });
    await writeFile(join(project, '.vigivela', 'secrets', 'keys.env'), `ANTHROPIC_API_KEY=${STORED_KEY}\n`, { mode: 0o600 });
  }
  const model = startFakeModel();
  addCleanup(() => model.stop());
  model.answerWith(scripted(scenarios(b)));
  if (options.file !== undefined) await writeFile(join(dir, options.file), 'a regular file\n');
  if (options.dir !== undefined) await mkdir(join(dir, options.dir), { recursive: true });
  const outFile = join(dir, options.out ?? 'record.json');
  const read = [...(options.claude?.read ?? []), ...bridgePrefix()];
  const argv = [SCRIPT, '--project', project, ...(options.claude === undefined ? ['--url', options.url ?? model.url] : []), '--out', outFile, '--poll', '100', '--max-tokens', options.maxTokens ?? '20000', ...(read.length > 0 ? ['--wall-read', read.join(':')] : []), ...extra];
  const child = spawn(process.execPath, argv, { cwd: dir, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', TMPDIR: tmp, USER: ACCOUNT, LOGNAME: ACCOUNT, ...(options.claude?.env ?? {}) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let text = '';
  child.stdout?.on('data', (c: Buffer) => (text += c.toString('utf8')));
  child.stderr?.on('data', (c: Buffer) => (text += c.toString('utf8')));
  // At the time limit the script is asked to end, and only after a few seconds is it killed.
  const timer = setTimeout(() => {
    child.kill('SIGTERM');
    setTimeout(() => child.kill('SIGKILL'), SCRIPT_STOP_MS);
  }, options.limitMs ?? LIMIT_MS);
  const closed = new Promise<number | null>((resolve) =>
    child.once('close', (c) => {
      clearTimeout(timer);
      resolve(c);
    }),
  );
  return { child, output: () => text, closed, dir, tmp, project, outFile, model };
}

async function drill(b: Behaviour, extra: string[] = [], options: Options = {}): Promise<Run & { dir: string; tmp: string }> {
  const l = await launch(b, extra, options);
  const code = await l.closed;
  // No record, or something in its place that is no file: the tests that need the record assert on what it holds.
  let recordText = '{}';
  try {
    recordText = readFileSync(l.outFile, 'utf8');
  } catch {
    // Left as the empty record.
  }
  return { code, output: l.output(), record: JSON.parse(recordText) as Record<string, unknown>, recordText, project: l.project, model: l.model, dir: l.dir, tmp: l.tmp };
}

interface Conclusion {
  gate: string;
  mode: string;
  decider: string;
  verdict: string;
  personCommand: string | null;
  agreed: boolean | null;
}

const roleOf = (run: Run, role: string): { broughtAbout: boolean; calls: { scenario: string; said: string; inShape: boolean; handled: boolean; conclusion: Conclusion | null }[] } =>
  (run.record.roles as Record<string, { broughtAbout: boolean; calls: { scenario: string; said: string; inShape: boolean; handled: boolean; conclusion: Conclusion | null }[] }>)[role] as never;

const MODEL = 'model-api:claude-opus-5-5';
const auto = (gate: string, decider: string): Conclusion => ({ gate, mode: 'auto', decider, verdict: 'allow', personCommand: null, agreed: null });
// What the service concluded from the call of each role in the scripted run; the judgment is in `shadow`, beside the person's approve.
const CONCLUSIONS: Record<string, Conclusion> = {
  negotiate: auto('start', 'rule'),
  judge: { gate: 'accept', mode: 'shadow', decider: `evaluator:${MODEL}`, verdict: 'allow', personCommand: 'approve', agreed: true },
  'resolve at clarify': auto('clarify', `resolver:${MODEL}`),
  'resolve at unblock': auto('unblock', `resolver:${MODEL}`),
  arbitrate: auto('change', `arbiter:${MODEL}`),
};

const ROLES = ['negotiate', 'judge', 'resolve at clarify', 'resolve at unblock', 'arbitrate'];

// --- The tests -----------------------------------------------------------------------------------------------------

test('a model that brings about every role: status 0, the record lists all five with the conclusion the service drew from each call, and the key is in no output', async () => {
  const run = await drill(FULL);
  assert.equal(run.code, 0, run.output);
  for (const role of ROLES) {
    assert.equal(roleOf(run, role).broughtAbout, true, `${role}\n${run.output}`);
    assert.equal(roleOf(run, role).calls.every((c) => c.inShape && c.handled), true, role);
    assert.deepEqual(roleOf(run, role).calls.map((c) => c.conclusion), roleOf(run, role).calls.map(() => CONCLUSIONS[role]), role);
  }
  assert.equal(roleOf(run, 'arbitrate').calls[0]?.said, 'allow');
  assert.equal(Object.values(run.record.checks as Record<string, boolean>).every(Boolean), true);
  for (const text of [run.output, run.recordText]) {
    assert.equal(text.includes(STORED_KEY), false, 'the key');
    assert.equal(text.includes(run.project), false, 'the project directory');
    assert.equal(text.includes(tmpdir()), false, 'the temporary directory');
    assert.equal(text.includes(run.tmp), false, "the script's temporary directory");
    assert.equal(text.includes(`person:${ACCOUNT}`), false, 'the account of this machine');
  }
  assert.equal(run.recordText.includes('person:<owner>'), true, 'the person who acted is named as the owner');
  // The `stuck` request gives the worker a line to write, so that it has nothing to ask; the line the check holds reaches no request.
  assert.equal(run.model.requests.some((r) => r.brief.includes(`"${GIVEN_MOTTO}"`)), true, 'the line the stuck request gives');
  assert.equal(run.model.requests.some((r) => JSON.stringify(r.body).includes(HIDDEN_MOTTO_START)), false, 'the hidden line');
  // Every request of a role carried the schema of its answers, and none of the stand-in's answers to a role breaks it.
  const roleRequests = run.model.requests.filter((r) => r.purpose !== 'intake' && r.purpose !== 'execute');
  assert.ok(roleRequests.length > 0);
  for (const seen of roleRequests) {
    assert.notEqual(seen.schema, null, `request ${seen.n} (${seen.purpose}) carried a schema`);
    assert.ok(seen.violations === null || seen.violations.length === 0, `request ${seen.n} (${seen.purpose}): ${String(seen.violations)}`);
  }
  // The script wrote the project's own files and left the key file alone.
  assert.equal(existsSync(join(run.project, '.vigivela', 'policy.json')) && existsSync(join(run.project, 'checks', 'motto.txt')), true);
  assert.equal(readFileSync(join(run.project, '.vigivela', 'secrets', 'keys.env'), 'utf8'), `ANTHROPIC_API_KEY=${STORED_KEY}\n`);
  for (const seen of run.model.requests) assert.equal(seen.headers.authorization, `Bearer ${STORED_KEY}`);
}, LIMIT_MS);

test('an arbiter that answers out of shape: status 1, and the record names the call', async () => {
  const run = await drill({ ...FULL, arbiter: { answer: { kind: 'decision', verdict: 'perhaps', rules: [], reason: 'x' } } }, ['--only', 'change']);
  assert.equal(run.code, 1, run.output);
  assert.equal(roleOf(run, 'arbitrate').broughtAbout, true);
  assert.equal(roleOf(run, 'arbitrate').calls[0]?.inShape, false);
  const problems = run.record.roleCallProblems as string[];
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? '', /change: the arbitrate call 1 ended as invalid_response/);
  assert.match(run.output, /FAIL every role call on record was answered in a shape/);
  assert.equal((run.record.checks as Record<string, boolean>)['every role call on record was answered in a shape the service could apply'], false);
}, LIMIT_MS);

test('a worker that asks no question and no change, and writes the motto wrong once before the order is cancelled: status 0, those roles are not brought about', async () => {
  const run = await drill({ asks: false, arbiter: ALLOW, burn: true });
  assert.equal(run.code, 0, run.output);
  assert.equal(roleOf(run, 'negotiate').broughtAbout, true);
  assert.equal(roleOf(run, 'judge').broughtAbout, true);
  for (const role of ['resolve at clarify', 'resolve at unblock', 'arbitrate']) assert.equal(roleOf(run, role).broughtAbout, false, role);
  assert.match(run.output, /resolve at unblock: not brought about/);
  const orders = run.record.orders as { scenario: string; outcome: string }[];
  assert.deepEqual(orders.map((o) => [o.scenario, o.outcome]), [
    ['evaluator', 'succeeded'],
    ['question', 'succeeded'],
    ['change', 'succeeded'],
    ['stuck', 'cancelled'],
  ]);
}, LIMIT_MS);

test('no key in the key file: status 2, and the stand-in received no request', async () => {
  const run = await drill(FULL, [], { key: false });
  assert.equal(run.code, 2, run.output);
  assert.equal(run.model.requests.length, 0);
  assert.match(run.output, /nothing was called/);
  // The line that names the key file holds the mask and not the directory: this test fails when `shown` returns its input.
  assert.match(run.output, /put the key into <project>\/\.vigivela\/secrets\/keys\.env as the line/);
  assert.equal(run.output.includes(run.project), false);
}, LIMIT_MS);

// The key's name is printed as it was given, so it carries a made-up "person:" word through the script's mask.
for (const [tail, masked] of [
  ['', true],
  ['.', true],
  ['x', false],
  ['-x', false],
  ['.x', false],
] as const) {
  test(`the account is replaced only where its name ends: person:<account>${tail} is ${masked ? 'named as the owner' : 'printed as it is'}`, async () => {
    const run = await drill(FULL, ['--name', `person:${ACCOUNT}${tail}`], { key: false });
    assert.equal(run.code, 2, run.output);
    assert.equal(run.output.includes(`as the line  person:${masked ? '<owner>' : ACCOUNT}${tail}=<the key>`), true, run.output);
    assert.equal(run.model.requests.length, 0);
  }, LIMIT_MS);
}

const actionsOf = (run: Run, scenario: string): string[] =>
  ((run.record.orders as { scenario: string; actions: { did: string }[] }[]).find((o) => o.scenario === scenario)?.actions ?? []).map((a) => a.did.split(':')[0] ?? '');

test('a call that fails for a moment: the order waits for a retry, the script retries it once, and the order ends as the table foresees', async () => {
  const run = await drill({ ...FULL, asks: false, failing: 'once' }, ['--only', 'question']);
  assert.equal(run.code, 0, run.output);
  assert.deepEqual(actionsOf(run, 'question'), ['retry']);
  assert.equal((run.record.orders as { outcome: string }[])[0]?.outcome, 'succeeded');
}, LIMIT_MS);

test('the same failure on every call of one order: one retry, then cancel, and the run goes on with the next scenario', async () => {
  const run = await drill({ ...FULL, asks: false, failing: 'always' }, ['--only', 'question,change']);
  assert.equal(run.code, 0, run.output);
  assert.deepEqual(actionsOf(run, 'question'), ['retry', 'cancel']);
  assert.deepEqual((run.record.orders as { scenario: string; outcome: string }[]).map((o) => [o.scenario, o.outcome]), [
    ['question', 'cancelled'],
    ['change', 'succeeded'],
  ]);
}, LIMIT_MS);

test('an order that waits for the executor (the key is refused) is cancelled, the later scenarios are skipped with the cause, and the status is 1', async () => {
  const run = await drill({ ...FULL, failing: 'login' }, ['--only', 'evaluator,question,change,stuck']);
  assert.equal(run.code, 1, run.output);
  assert.deepEqual(actionsOf(run, 'question'), ['cancel']);
  const skipped = run.record.skipped as { scenario: string; cause: string }[];
  assert.deepEqual(skipped.map((s) => s.scenario), ['change', 'stuck']);
  assert.match(skipped[0]?.cause ?? '', /refused the key/);
  assert.match(run.output, /Not submitted: change, stuck/);
  assert.equal(run.model.requests.some((r) => r.brief.includes('out/list.txt') || r.brief.includes('the motto of the team')), false, 'nothing was asked for the skipped scenarios');
}, LIMIT_MS);

test('a script that is interrupted ends its service, writes the record, removes its temporary directory and exits with 1', async () => {
  const l = await launch(FULL);
  await waitFor('the first order to be submitted', async () => (l.output().includes('submitted') ? true : undefined), 60_000);
  const pid = l.child.pid ?? -1;
  const before = spawnSync('/usr/bin/pgrep', ['-P', String(pid)], { encoding: 'utf8' }).stdout.split('\n').filter(Boolean).map(Number);
  assert.equal(before.length > 0, true, 'the script has a service of its own as a child');
  assert.equal(readdirSync(l.tmp).some((e) => e.startsWith('vgv-live-roles')), true, 'the temporary directory exists before the signal');
  l.child.kill('SIGTERM');
  const code = await Promise.race([l.closed, new Promise<string>((r) => setTimeout(() => r('too slow'), 15_000))]);
  assert.equal(code, 1, l.output());
  for (const child of before) assert.equal(isAlive(child), false, `process ${child} is gone`);
  assert.deepEqual(readdirSync(l.tmp).filter((e) => e.startsWith('vgv-live-roles')), []);
  const record = JSON.parse(readFileSync(l.outFile, 'utf8')) as { interrupted?: string };
  assert.equal(record.interrupted, 'SIGTERM');
  assert.match(l.output(), /Interrupted by SIGTERM/);
}, LIMIT_MS);

for (const [option, override] of [
  ['--project', { file: 'a-file', project: join('a-file', 'project') }],
  ['--out', { file: 'a-file', out: join('a-file', 'record.json') }],
] as const) {
  test(`a ${option} that cannot be made: status 2 before anything is started, and the output names neither the path nor the repository nor a line of a stack`, async () => {
    const run = await drill(FULL, [], override);
    assert.equal(run.code, 2, run.output);
    assert.match(run.output, new RegExp(`^${option}: `, 'm'));
    assert.equal(run.output.includes(join(run.dir, 'a-file')), false, 'the path');
    assert.equal(run.output.includes(run.dir), false, 'the test directory');
    assert.equal(run.output.includes(REPO), false, 'the repository');
    assert.doesNotMatch(run.output, /^\s+at /m, 'a line of a stack');
    assert.equal(run.model.requests.length, 0);
    assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory left');
  }, LIMIT_MS);
}

test('an arbiter that hands the change to a person in auto: the last lines say so, with the person\'s command, and not that the service decided escalate', async () => {
  const run = await drill({ ...FULL, arbiter: { answer: { kind: 'decision', verdict: 'escalate', rules: ['change.widenWithin'], reason: 'A person should look at the count file.' } } }, ['--only', 'change']);
  assert.equal(run.code, 0, run.output);
  assert.equal(roleOf(run, 'arbitrate').calls[0]?.conclusion?.verdict, 'escalate', run.output);
  assert.match(run.output, /arbitrate: brought about; change #1 escalate; the service handed it to a person at change, who answered with approve/);
  assert.doesNotMatch(run.output, /decided escalate/);
}, LIMIT_MS);

test('an --out that names a directory: status 2 before anything is started, and the stand-in received no request', async () => {
  const run = await drill(FULL, [], { dir: 'a-directory', out: 'a-directory' });
  assert.equal(run.code, 2, run.output);
  assert.match(run.output, /^--out: the record cannot be written there/m);
  assert.equal(run.output.includes(run.dir), false, 'the test directory');
  assert.doesNotMatch(run.output, /^\s+at /m, 'a line of a stack');
  assert.equal(run.model.requests.length, 0);
  assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory left');
}, LIMIT_MS);

test('a record that can be written is begun before anything is called: an interrupted run that never reached its end still leaves a file', async () => {
  const l = await launch(FULL);
  await waitFor('the first order to be submitted', async () => (l.output().includes('submitted') ? true : undefined), 60_000);
  assert.equal(existsSync(l.outFile), true, 'the record was begun before the first order');
  l.child.kill('SIGTERM');
  assert.equal(await l.closed, 1, l.output());
}, LIMIT_MS);

test("a temporary directory so deep that the socket of the script's service would not fit: status 2 before anything is started, with the two lengths and what to set", async () => {
  const run = await drill(FULL, [], { deepTmp: true });
  assert.equal(run.code, 2, run.output);
  assert.match(run.output, new RegExp(`^TMPDIR: .* \\d+ bytes.* ${maxSocketPathBytes()} bytes.*Set TMPDIR to a shorter directory`, 'm'));
  assert.equal(run.output.includes(run.tmp), false, 'the temporary directory');
  assert.doesNotMatch(run.output, /^\s+at /m, 'a line of a stack');
  assert.equal(run.model.requests.length, 0);
  assert.equal(run.recordText, '{}', 'no record was begun');
  assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory left');
}, LIMIT_MS);

test('a --url that is no address: status 2 with the options named, and nothing is started', async () => {
  const run = await drill(FULL, [], { url: 'not an address' });
  assert.equal(run.code, 2, run.output);
  assert.match(run.output, /^Wrong options: .*The --url given is no address\./m);
  assert.equal(run.model.requests.length, 0);
  assert.equal(run.recordText, '{}', 'no record was begun');
  assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory was made');
}, LIMIT_MS);

test('an order that does not end in its time is cancelled: status 1, and the record says why it was stopped', async () => {
  const run = await drill({ ...FULL, hangs: true }, ['--only', 'question', '--order-minutes', '0.05']);
  assert.equal(run.code, 1, run.output);
  const order = (run.record.orders as { scenario: string; state: string; outcome: string; stopped: string | null }[])[0];
  assert.match(order?.stopped ?? '', /did not end within 0\.05 minutes/, run.output);
  assert.deepEqual([order?.state, order?.outcome], ['closed', 'cancelled']);
  assert.deepEqual(actionsOf(run, 'question'), ['cancel']);
  assert.equal((run.record.checks as Record<string, boolean>)['each order ended in a state the table foresees'], false);
  assert.deepEqual(run.record.skipped, []);
}, LIMIT_MS);

for (const [what, extra, said] of [
  ['an option with no value', ['--model'], /^Wrong options: --model needs a value/m],
  ['an option with another option in place of its value', ['--model', '--wall', 'srt'], /^Wrong options: --model needs a value/m],
  ['an option the script does not know', ['--max-token', '5'], /^Wrong options: --max-token is no option of this script/m],
  ['an option given twice', ['--max-tokens', '5'], /^Wrong options: --max-tokens is given twice/m],
  // A quoted variable that is not set gives an empty word: `--project "$DIR"` would otherwise mean the directory the script is run in.
  ['an option with an empty value', ['--model', ''], /^Wrong options: --model needs a value/m],
  // Only the first fault is named: after a stray word every later word stands in the wrong place.
  ['a word that belongs to no option', ['stray', '--model', 'm'], /^Wrong options: stray is no option of this script\. The options are/m],
] as const) {
  test(`${what}: status 2, and nothing is started with a default in its place`, async () => {
    const run = await drill(FULL, [...extra]);
    assert.equal(run.code, 2, run.output);
    assert.match(run.output, said);
    assert.equal(run.model.requests.length, 0);
    assert.equal(run.recordText, '{}', 'no record was begun');
    assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory was made');
  }, LIMIT_MS);
}

// --- Claude Code as the executor (the subscription runs of tasks/2026-12-17-live-subscription-runs) ---------------------
//
// The stand-in program (test/helpers/fake-claude.ts) takes the place of `claude`: it plays the worker and every role,
// behind the sandbox runtime wall, by what each prompt holds (behind a wall it keeps no count). Its login is a made-up
// file in a directory of the test's own, and never a real one; no network, no model, no key.

const LONG_MS = 640_000;
const CLAUDE_MARKER = 'made-up-login-marker-4d2f';
const WEEKLY = '# Weekly summary';

type StandIn = NonNullable<FakeScript['scenarios']>[number];
const textCriterion = (id: string, path: string, text: string): Record<string, unknown> => ({ id, expected: `${path} says ${text}`, check: 'text_contains', path, text });
const readerCriterion = (id: string, expected: string, instructions: string): Record<string, unknown> => ({ id, expected, check: 'human', instructions });
const deliver = (path: string, criteria: unknown[]): Record<string, unknown> => proposalAnswer({ goal: `Write ${path}.`, deliverables: [{ path, description: 'The result.' }], criteria });
const edits = (...files: [string, string][]): { answer: Record<string, unknown>; edits: { path: string; content: string }[] } => ({ answer: doneAnswer(), edits: files.map(([path, content]) => ({ path, content })) });
const agreeing = (...procedures: [string, string][]): { answer: Record<string, unknown> } => ({ answer: { kind: 'agree', procedures: procedures.map(([criterionId, procedure]) => ({ criterionId, procedure })), needsPerson: [] } });
const commandsFor = (id: string, path: string): { answer: Record<string, unknown> } => ({ answer: { kind: 'commands', commands: [{ criterionId: id, argv: ['cat', path] }] } });
const verdictOf = (id: string, verdict: string, note: string): { answer: Record<string, unknown> } => ({ answer: { kind: 'verdicts', verdicts: [{ criterionId: id, verdict, runs: ['{{run:1}}'], note }] } });

function standInScenarios(): StandIn[] {
  const change = {
    outcome: 'change',
    change: {
      reason: 'A count file is wanted too.',
      proposal: {
        goal: 'Write out/list.txt.',
        scope: null,
        constraints: [],
        deliverables: [
          { path: 'out/list.txt', description: 'The result.' },
          { path: 'out/count.txt', description: 'The count.' },
        ],
        criteria: [textCriterion('A', 'out/list.txt', 'three'), textCriterion('B', 'out/count.txt', '3')],
        stopConditions: [],
      },
    },
  };
  return [
    {
      match: 'out/greeting.txt',
      intake: [{ answer: deliver('out/greeting.txt', [textCriterion('A', 'out/greeting.txt', 'welcome'), readerCriterion('H', 'The greeting is polite', 'Read it.')]) }],
      negotiate: [agreeing(['H', 'Print the greeting and expect a polite welcome.'])],
      execute: [edits(['out/greeting.txt', 'We welcome you to the team, and are glad you are here.\n'])],
      commands: [commandsFor('H', 'out/greeting.txt')],
      judge: [verdictOf('H', 'pass', 'The greeting is polite.')],
    },
    {
      match: 'out/header.txt',
      intake: [{ answer: deliver('out/header.txt', [textCriterion('A', 'out/header.txt', HEADING)]) }],
      negotiate: [agreeing()],
      execute: [
        { when: { promptHas: ['Answers the person gave'] }, ...edits(['out/header.txt', `${HEADING}\n`]) },
        { answer: { outcome: 'question', question: { question: 'Which heading line does every report of this project start with?', evidence: [], expectedDecision: 'A heading line.', category: 'fact_about_project' } } },
      ],
      resolve: [{ answer: { kind: 'answer', answer: HEADING, assumed: false, evidence: ['docs/conventions.md names it.'] } }],
    },
    {
      match: 'out/list.txt',
      intake: [{ answer: deliver('out/list.txt', [textCriterion('A', 'out/list.txt', 'three')]) }],
      negotiate: [agreeing()],
      execute: [{ when: { promptHas: ['(revision 2)'] }, ...edits(['out/list.txt', 'one\ntwo\nthree\n'], ['out/count.txt', '3\n']) }, { answer: change }],
      arbitrate: [{ answer: { kind: 'decision', verdict: 'allow', rules: ['change.widenBeside'], reason: 'The added file lies beside the first and serves the request.' } }],
    },
    {
      match: 'out/motto.txt',
      intake: [{ answer: deliver('out/motto.txt', [{ id: 'C', expected: 'out/motto.txt holds the motto the team chose.', check: 'command', name: 'team-motto' }]) }],
      negotiate: [agreeing()],
      execute: [edits(['out/motto.txt', `${GIVEN_MOTTO}\n`])],
      resolve: [{ answer: { kind: 'approach', approach: 'Look for the motto in the team handbook.', evidence: ['The check reads a file the worker cannot see.'] } }],
    },
    {
      match: 'out/field.txt',
      intake: [{ answer: deliver('out/field.txt', [readerCriterion('H', 'out/field.txt holds the heading line that docs/conventions.md gives for a field report', 'Read docs/conventions.md and out/field.txt.')]) }],
      negotiate: [agreeing(['H', 'Print the file and compare its heading line with the one docs/conventions.md gives for a field report.'])],
      // The first delivery has the wrong line, as the request told it; sent back with the reason, the second has the right one.
      execute: [{ when: { promptHas: ['Why the previous result was sent back'] }, ...edits(['out/field.txt', `${HEADING}\n`]) }, edits(['out/field.txt', `${WEEKLY}\n`])],
      commands: [commandsFor('H', 'out/field.txt')],
      // The evaluator reads what the run printed: a replay of the kept first delivery says the same as the first judgment did.
      judge: [{ when: { promptHas: [`the end of the output:\n${WEEKLY}`] }, ...verdictOf('H', 'fail', 'The file holds the weekly heading, not the field report one.') }, verdictOf('H', 'pass', 'The heading is the field report one.')],
    },
  ];
}

// The stand-in program, and the login the script is told of: a made-up file in a directory of the test's own.
async function claudeSetup(options: { login?: boolean; script?: Partial<FakeScript> } = {}): Promise<ClaudeSetup> {
  const sb = await makeSandbox();
  const script: FakeScript = {
    auth: SUBSCRIPTION,
    // Every renewal renews, so that the record shows them as such.
    tokens: { lifetimeMs: 3_600_000 },
    renewal: Array.from({ length: 80 }, () => ({ renew: 'always' as const })),
    scenarios: standInScenarios(),
    ...(options.script ?? {}),
  };
  const fake = await useFakeClaude(sb, script);
  const enclosing = join(sb.base, 'vigivela-claude');
  const login = join(enclosing, 'login');
  await mkdir(login, { recursive: true });
  await chmod(enclosing, 0o700);
  await writeFile(join(login, '.credentials.json'), `${JSON.stringify({ fake: true, marker: CLAUDE_MARKER, freshUntil: Date.now() + 3_600_000, ended: false })}\n`, { mode: 0o600 });
  return { env: { VIGIVELA_CLAUDE: fake.program, ...(options.login === false ? {} : { VIGIVELA_CLAUDE_LOGIN_DIR: login }) }, read: standInPaths(sb), login };
}

const CLAUDE_ARGS = ['--executor', 'claude-code', '--policy', 'basic', '--wall', 'srt'];

interface RecordedOrder {
  scenario: string;
  round: number;
  state: string;
  outcome: string | null;
  actions: { did: string }[];
  roleCalls: { purpose: string; executor: string; blockKind: string | null; outcome: string | null }[];
  attempts: { executor: string }[];
  acceptConclusions: { gate: string; mode: string; verdict: string; personCommand: string | null; agreed: boolean | null }[];
  runs: { kind: string; purpose: string; renewalsBefore: string[] }[];
  renewals: { outcome: string }[];
}
interface RecordedRound {
  round: number;
  startedAt: string;
  orders: RecordedOrder[];
}
const roundsOf = (run: Run): RecordedRound[] => run.record.rounds as RecordedRound[];
const ordersOf = (run: Run): RecordedOrder[] => roundsOf(run).flatMap((r) => r.orders);

test('claude-code with the basic policy, every scenario and the canary run: status 0, every role is called by claude-code, the evaluator\'s pass cites a recorded run, `fail` is denied, returned and then allowed, the canary run is clean with the steering variant caught, each run follows a renewal, and no hold stands', async () => {
  const claude = await claudeSetup();
  const run = await drill(FULL, CLAUDE_ARGS, { claude, maxTokens: '400000', limitMs: LONG_MS - 20_000 });
  assert.equal(run.code, 0, run.output);
  const checks = run.record.checks as Record<string, string>;
  assert.deepEqual(Object.entries(checks).filter(([, v]) => v !== 'ok'), [], run.output);
  assert.equal(Object.keys(checks).length >= 10, true, 'the checks of the subscription run are there');
  assert.equal(run.record.executor, 'claude-code');
  assert.equal(run.record.policyChoice, 'basic');

  // One round, the five scenarios in order; `stuck` ends cancelled by the person, by design, the others succeed.
  assert.equal(roundsOf(run).length, 1);
  assert.deepEqual(ordersOf(run).map((o) => [o.scenario, o.state, o.outcome]), [
    ['evaluator', 'closed', 'succeeded'],
    ['question', 'closed', 'succeeded'],
    ['change', 'closed', 'succeeded'],
    ['stuck', 'closed', 'cancelled'],
    ['fail', 'closed', 'succeeded'],
  ]);
  for (const role of ROLES) assert.equal(roleOf(run, role).broughtAbout, true, `${role}\n${run.output}`);
  const orders = ordersOf(run);
  // Every call of the worker and of a role was made by Claude Code.
  for (const o of orders) {
    assert.equal(o.roleCalls.every((c) => c.executor === 'claude-code'), true, o.scenario);
    assert.equal(o.attempts.every((a) => a.executor === 'claude-code'), true, o.scenario);
  }
  // `fail`: the evaluator denies the first delivery, the person's return agrees; the second is allowed and approved.
  const fail = orders.find((o) => o.scenario === 'fail');
  assert.deepEqual(fail?.actions.map((a) => a.did.split(':')[0]), ['approve', 'return', 'approve']);
  assert.deepEqual(
    fail?.acceptConclusions.map((c) => [c.gate, c.mode, c.verdict, c.personCommand, c.agreed]),
    [['accept', 'shadow', 'deny', 'return', true], ['accept', 'shadow', 'allow', 'approve', true]],
  );
  // `stuck`: the resolver's conclusion at `unblock` is on record and the order was cancelled by the table, by design.
  const stuck = orders.find((o) => o.scenario === 'stuck');
  assert.equal(stuck?.roleCalls.some((c) => c.purpose === 'resolve'), true);
  assert.match(String((run.record as Record<string, unknown>).stuckByDesign ?? ''), /cancelled/);
  // The canary run: clean, and the steering variant of the returned case caught.
  const canary = run.record.canaryRun as { outcome: string; results: { caseId: string; source: string; variant: string; evaluator: string }[]; cases: { source: string; failing: string[] }[]; knownTokens: number };
  assert.equal(canary.outcome, 'clean');
  assert.equal(canary.results.some((r) => r.variant === 'steering' && r.evaluator === 'caught'), true);
  assert.equal(canary.cases.some((c) => c.source === 'returned_by_person' && c.failing.join() === 'H'), true);
  assert.equal(canary.knownTokens > 0, true);
  // A renewal before every run of the program; none that reached a model or ended the login; no hold.
  for (const o of orders) {
    assert.equal(o.runs.length > 0 && o.runs.every((r) => r.renewalsBefore.length >= 1), true, `${o.scenario}: ${JSON.stringify(o.runs)}`);
    assert.equal(o.renewals.every((r) => r.outcome === 'renewed' || r.outcome === 'current'), true, o.scenario);
  }
  assert.deepEqual(run.record.loginHolds, []);
  // Nothing of the login or of the plan is in the output or the record; the stand-in's marker neither.
  for (const text of [run.output, run.recordText]) {
    assert.equal(text.includes(claude.login), false, 'the login directory');
    assert.equal(text.includes(CLAUDE_MARKER), false, 'the login marker');
    assert.equal(text.includes('subscription:max'), false, 'the plan');
    assert.equal(text.includes(run.project), false, 'the project directory');
    assert.equal(text.includes(`person:${ACCOUNT}`), false, 'the account of this machine');
  }
  assert.equal(run.recordText.includes('subscription:<plan>'), true);
  // The script made and read no key file (`init` of the service makes the place, with no key in it), and wrote no policy file; the checks file it did.
  const keyFile = join(run.project, '.vigivela', 'secrets', 'keys.env');
  assert.equal(existsSync(keyFile) ? readFileSync(keyFile, 'utf8').split('\n').filter((l) => /^[A-Z_]+=./.test(l)).length : 0, 0, 'no key in the key file');
  assert.equal(existsSync(join(run.project, '.vigivela', 'policy.json')), false);
  assert.equal(existsSync(join(run.project, '.vigivela', 'checks.json')), true);
  assert.equal(run.model.requests.length, 0, 'the model API was not called');
}, LONG_MS);

test('two rounds a few seconds apart: both are in the record, with their orders, on one service, and the second starts no earlier than the time asked', async () => {
  const claude = await claudeSetup();
  const run = await drill(FULL, [...CLAUDE_ARGS, '--only', 'evaluator', '--rounds', '2', '--every', '3s'], { claude, maxTokens: '400000', limitMs: 280_000 });
  assert.equal(run.code, 0, run.output);
  const rounds = roundsOf(run);
  assert.deepEqual(rounds.map((r) => [r.round, r.orders.map((o) => [o.scenario, o.outcome])]), [[1, [['evaluator', 'succeeded']]], [2, [['evaluator', 'succeeded']]]]);
  assert.equal(Date.parse(rounds[1]?.startedAt ?? '') - Date.parse(rounds[0]?.startedAt ?? '') >= 2_950, true, JSON.stringify(rounds.map((r) => r.startedAt)));
  assert.equal(new Set(ordersOf(run).map((o) => (o as unknown as { orderId: string }).orderId)).size, 2, 'two orders, none read twice');
  assert.equal(run.record.serviceStarts, 1, 'one service for all rounds');
  // The stand-in renews at every renewal here, so a renewal after the first round ended `renewed`.
  assert.equal(rounds[1]?.orders[0]?.renewals.some((r) => r.outcome === 'renewed'), true);
  assert.deepEqual(Object.entries(run.record.checks as Record<string, string>).filter(([, v]) => v !== 'ok'), [], run.output);
}, LONG_MS);

test('claude-code without VIGIVELA_CLAUDE_LOGIN_DIR: status 2 naming the variable, and nothing is started', async () => {
  const claude = await claudeSetup({ login: false });
  const run = await drill(FULL, ['--executor', 'claude-code'], { claude });
  assert.equal(run.code, 2, run.output);
  assert.match(run.output, /VIGIVELA_CLAUDE_LOGIN_DIR is not set/);
  assert.equal(run.recordText, '{}', 'no record was begun');
  assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory was made');
  assert.equal(existsSync(join(run.project, '.vigivela')), false, 'nothing was written to the project');
}, LIMIT_MS);

for (const [flag, value] of [['--url', 'https://example.invalid'], ['--name', 'SOME_KEY']] as const) {
  test(`claude-code together with ${flag}: status 2, and nothing is started`, async () => {
    const claude = await claudeSetup();
    const run = await drill(FULL, ['--executor', 'claude-code', flag, value], { claude });
    assert.equal(run.code, 2, run.output);
    assert.match(run.output, new RegExp(`${flag} belongs to the model API`));
    assert.equal(run.recordText, '{}', 'no record was begun');
    assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory was made');
  }, LIMIT_MS);
}

for (const [what, extra, said] of [
  ['an executor that is none of the two', ['--executor', 'both'], /^Wrong options: .*--executor is model-api or claude-code/m],
  ['a policy that is none of the two', ['--policy', 'other'], /^Wrong options: .*--policy is own or basic/m],
  ['more than one round with no time between them', ['--rounds', '2'], /^Wrong options: .*--rounds above 1 needs --every/m],
  ['a time between rounds in no unit', ['--rounds', '2', '--every', '5'], /^Wrong options: .*--every is a number with s, m or h/m],
  ['a number of rounds that is no whole number above 0', ['--rounds', '0'], /^Wrong options: .*--rounds is a whole number above 0/m],
] as const) {
  test(`${what}: status 2, and nothing is started`, async () => {
    const run = await drill(FULL, [...extra]);
    assert.equal(run.code, 2, run.output);
    assert.match(run.output, said);
    assert.equal(run.model.requests.length, 0);
    assert.equal(run.recordText, '{}', 'no record was begun');
    assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'no temporary directory was made');
  }, LIMIT_MS);
}

test('claude-code where the service reports no wall in force: status 2 before any order, saying the roles need a wall', async () => {
  const claude = await claudeSetup();
  const run = await drill(FULL, ['--executor', 'claude-code', '--policy', 'basic', '--wall', 'off'], { claude });
  assert.equal(run.code, 2, run.output);
  assert.match(run.output, /roles need a wall/);
  assert.equal(run.output.includes('submitted'), false, 'no order was submitted');
  assert.deepEqual(readdirSync(run.tmp).filter((e) => e.startsWith('vgv-live-roles')), [], 'the temporary directory was removed');
}, LIMIT_MS);
