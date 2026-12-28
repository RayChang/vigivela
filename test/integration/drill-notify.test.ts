// The owner's program is told once of each wait (tasks/2026-12-20-notify-waiting-owner, sections 5 to 7). The program is
// a stand-in on the service's PATH that writes down what it got.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { DoctorFinding, DoctorView, ErrorRecord, MachineSettingsView, OrderStatus, SetupOutcome, SubmissionResult } from '../../src/core/contracts.ts';
import { EXIT } from '../../src/core/errors.ts';
import { cleanup, isAlive, makeProject, queryDb, runCli, shortTempDir, startService, waitFor, type CliResult, type Sandbox } from '../helpers/harness.ts';
import { acceptPolicy, decideOk, inState, pendingKind, policyFile, proposal, report, script, serviceRpc, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const HUMAN = { id: 'A', expected: 'It reads well.', check: { kind: 'human', instructions: 'Read it.' } };
const DRAFTS = { respond: 'proposal', proposal: proposal({ criteria: [HUMAN] }) };
const WRITES = { respond: 'artifacts', files: [{ path: 'result.txt', content: 'one\n' }] };
const KEYS = ['command', 'decision', 'event', 'orderId', 'project', 'schemaVersion', 'state', 'text'];

interface Told {
  input: Record<string, unknown>;
  args: string;
  cwd: string;
}

interface NotifyDrill extends Drill {
  // Where the programs are, and where they write down what they got.
  bin: string;
  told: () => Told[];
}

// A program that writes down its input, its arguments and its directory. `then` is shell that runs before it ends.
function program(d: { bin: string }, name: string, then = ''): void {
  const path = join(d.bin, `vigivela-notify-${name}`);
  const got = join(d.bin, '..', 'told');
  writeFileSync(
    path,
    `#!/bin/sh
mkdir "${got}/busy" 2>/dev/null || : > "${got}/overlap"
f=$(mktemp "${got}/${name}.XXXXXX")
{ echo "$#"; pwd -P; cat; } > "$f.part"
${then}
rmdir "${got}/busy"
mv "$f.part" "$f.told"
`,
  );
  chmodSync(path, 0o755);
}

// The service looks for waits ten times a second rather than every 5 seconds (src/core/test-times.ts). The program
// keeps its 15 seconds unless a test that waits for it to time out sets less: a program held until a test releases it
// must not time out first, and a stop of the service is shown not to wait for it.
const LOOKS = 'notice_look_ms=100';

// A project with a running service that finds the stand-ins.
async function notified(scenarios: unknown[], more: Record<string, unknown> = {}, times = LOOKS): Promise<NotifyDrill> {
  const d = await setup({ ...script([{ match: 'sentinel', intake: [DRAFTS] }, ...scenarios]), ...more });
  await d.service.stop();
  const bin = join(d.sb.base, 'bin');
  mkdirSync(bin);
  mkdirSync(join(d.sb.base, 'told'));
  d.sb.env.PATH = `${bin}:${d.sb.env.PATH}`;
  d.sb.env.VIGIVELA_TEST_TIMES = times;
  d.service = await startService(d.sb);
  const told = (): Told[] =>
    readdirSync(join(d.sb.base, 'told'))
      .filter((f) => f.endsWith('.told'))
      .map((f) => {
        const [args, cwd, input] = readFileSync(join(d.sb.base, 'told', f), 'utf8').trimEnd().split('\n');
        return { args: args ?? '', cwd: cwd ?? '', input: JSON.parse(input ?? '') as Record<string, unknown> };
      });
  return { ...d, bin, told, get service() { return d.service; }, set service(s) { d.service = s; } };
}

const notify = (d: NotifyDrill, name: string, extra: string[] = []): Promise<CliResult> => runCli(d.sb, d.project, ['setup', '--notify', name, ...extra]);
const waits = (d: NotifyDrill): Told[] => d.told().filter((t) => t.input.event === 'order_waits');
const toldOf = (d: NotifyDrill, orderId: string): Told[] => waits(d).filter((t) => t.input.orderId === orderId);
const notices = (sb: Sandbox): { order_id: string; state_version: number; program: string; ended_at: string | null; outcome: string | null }[] => queryDb(sb, 'SELECT order_id, state_version, program, ended_at, outcome FROM notices WHERE order_id IS NOT NULL ORDER BY notice_id');
// Shell that holds the program until the file is there (its time limit ends it otherwise).
const holdsUntil = (file: string): string => `while [ ! -e "${file}" ]; do sleep 0.1; done`;
const doctorSays = async (d: NotifyDrill): Promise<DoctorFinding> => {
  const view = (await runCli(d.sb, d.project, ['doctor', '--json'])).json<DoctorView>();
  return view.findings.find((f) => f.check === 'notice') ?? assert.fail('doctor says nothing of the notices');
};

// The service has looked once more at every order there is: it goes through them from the oldest on, so it has passed
// them all when it tells of a new one.
const anotherLook = async (d: NotifyDrill): Promise<void> => {
  const orderId = await submit(d, 'sentinel');
  await waitFor('another look', async () => (toldOf(d, orderId).length > 0 ? true : undefined), 25_000);
  await decideOk(d, 'cancel', orderId, (await status(d, orderId)).stateVersion, 'Seen.');
};

test('the program is tried, saved, and then run once for each wait with what the service says of it', async () => {
  const SECRET = 'MARKEDWORD';
  const d = await notified([
    {
      match: 'ask first',
      intake: [{ respond: 'question', question: `${SECRET}?`, expectedDecision: SECRET }, { respond: 'proposal', proposal: proposal({ goal: SECRET, criteria: [{ ...HUMAN, id: SECRET }] }) }],
      execute: [WRITES, { respond: 'change', reason: SECRET, proposal: proposal({ goal: `${SECRET} 2`, criteria: [HUMAN] }) }],
    },
    { match: 'breaks', intake: [DRAFTS], execute: [{ respond: 'error', message: SECRET, retryable: false }] },
    { match: 'passes', intake: [DRAFTS], execute: [{ respond: 'error', message: SECRET, retryable: true }] },
    { match: 'away', intake: [DRAFTS], execute: [{ respond: 'unavailable', reason: 'quota', detail: SECRET }] },
  ]);
  program(d, 'me');
  const named = await notify(d, 'me');
  assert.equal(named.code, EXIT.ok, named.stdout + named.stderr);
  assert.match(named.stdout, /^The trial of vigivela-notify-me went through; it is run once for each wait from now on\.\n/);
  assert.match(named.stdout, /\n {2}notices {5}vigivela-notify-me tells you when an order waits for you\n/);
  const trial = d.told();
  assert.equal(trial.length, 1);
  assert.deepEqual(Object.keys(trial[0]?.input ?? {}).sort(), KEYS);
  assert.equal(trial[0]?.input.event, 'trial');
  assert.equal(trial[0]?.input.orderId, null);

  const expect = async (s: OrderStatus, decision: string, why: RegExp): Promise<void> => {
    const got = await waitFor(`the notice of ${decision} at ${s.state}`, async () => toldOf(d, s.orderId).find((t) => t.input.decision === decision && t.input.state === s.state), 20_000);
    assert.deepEqual(Object.keys(got.input).sort(), KEYS);
    assert.equal(got.input.schemaVersion, 1);
    assert.equal(got.input.project, 'project');
    assert.equal(got.input.command, `vigivela status ${s.orderId}`);
    assert.match(String(got.input.text), why);
    assert.ok(String(got.input.text).endsWith(`See it with: vigivela status ${s.orderId}`));
    assert.equal(got.args, '0', 'no argument');
    // The service's own temporary directory: its environment names none.
    assert.equal(got.cwd, realpathSync(d.sb.env.TMPDIR ?? '/tmp'));
  };
  const asked = await submit(d, `ask first ${SECRET}`);
  let s = await until(d, asked, 'the question', pendingKind('answer_question'));
  await expect(s, 'answer_question', /it has a question for you/);
  await decideOk(d, 'reply', asked, s.stateVersion, SECRET);
  s = await until(d, asked, 'the proposal', pendingKind('approve_revision'));
  await expect(s, 'approve_revision', /its work order is ready for you to read and approve/);
  await decideOk(d, 'approve', asked, s.stateVersion);
  s = await until(d, asked, 'the judgment', pendingKind('judge_criteria'));
  await expect(s, 'judge_criteria', /its result is ready for you to judge/);
  await decideOk(d, 'return', asked, s.stateVersion, SECRET);
  s = await until(d, asked, 'the change', pendingKind('approve_change'));
  await expect(s, 'approve_change', /a change to what was agreed is proposed/);
  for (const [request, state, why] of [
    ['breaks', 'blocked', /it is blocked, and only you can take it further/],
    ['passes', 'waiting_for_retry', /a call failed, and the next try is up to you/],
    ['away', 'waiting_for_executor', /the AI that works it is not available/],
  ] as const) {
    const orderId = await submit(d, request);
    s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    await decideOk(d, 'approve', orderId, s.stateVersion);
    await expect(await until(d, orderId, state, inState(state)), 'resolve_block', why);
  }
  await anotherLook(d);
  // Once for each wait, recorded so; one after another; and no word of the request, a model or a person in any.
  const rows = notices(d.sb);
  assert.equal(new Set(rows.map((r) => `${r.order_id} ${r.state_version}`)).size, rows.length);
  assert.equal(waits(d).length, rows.length);
  assert.ok(rows.every((r) => r.outcome === 'sent' && r.program === 'me'), JSON.stringify(rows));
  const all = waits(d);
  assert.equal(existsSync(join(d.sb.base, 'told', 'overlap')), false, 'one after another');
  assert.ok(!JSON.stringify(all).includes(SECRET));
  const doctor = await doctorSays(d);
  assert.equal(doctor.level, 'ok');
  assert.match(doctor.summary, /"vigivela-notify-me" tells you of a waiting order; it last did on /);
}, 180_000);

test('the waits that were there, one decided before its turn and one told already are not told; also not after a restart', async () => {
  const d = await notified([{ match: 'wait', intake: [DRAFTS, DRAFTS] }]);
  const early = await submit(d, 'wait early');
  await until(d, early, 'the proposal', pendingKind('approve_revision'));
  program(d, 'me');
  const named = await notify(d, 'me');
  assert.equal(named.code, EXIT.ok, named.stderr);
  assert.match(named.stdout, /1 order waits for you already and is not told/);
  // While `hold` is there the program stays at an order until that order is released. A look takes the open orders it
  // goes through at its start, so the two orders begin to wait while an earlier one holds the look before theirs: the
  // next look has both, and the second one is decided while it stays at the first.
  const hold = join(d.sb.base, 'hold');
  const release = (orderId: string): void => writeFileSync(`${hold}-${orderId}`, '');
  const begun = (orderId: string): boolean => notices(d.sb).some((n) => n.order_id === orderId);
  writeFileSync(hold, '');
  program(d, 'me', `id=$(sed -n 's/.*"orderId":"\\([^"]*\\)".*/\\1/p' "$f.part")\nwhile [ -e "${hold}" ] && [ ! -e "${hold}-$id" ]; do sleep 0.1; done`);
  const before = await submit(d, 'wait before');
  await waitFor('the notice before them to begin', async () => (begun(before) ? true : undefined), 20_000);
  const first = await submit(d, 'wait first');
  const second = await submit(d, 'wait second');
  await until(d, first, 'the proposal', pendingKind('approve_revision'));
  const s = await until(d, second, 'the proposal', pendingKind('approve_revision'));
  release(before);
  await waitFor('the first notice to begin', async () => (begun(first) ? true : undefined), 20_000);
  await decideOk(d, 'cancel', second, s.stateVersion, 'Not needed.');
  assert.ok(!begun(second), 'its turn had not come');
  rmSync(hold);
  await waitFor('the first notice', async () => (toldOf(d, first).length === 1 ? true : undefined), 20_000);
  await anotherLook(d);
  assert.deepEqual([toldOf(d, early).length, toldOf(d, first).length, toldOf(d, second).length], [0, 1, 0]);

  await d.service.stop();
  d.service = await startService(d.sb);
  await anotherLook(d);
  assert.deepEqual([toldOf(d, early).length, toldOf(d, first).length, toldOf(d, second).length], [0, 1, 0]);

  // Taken away and named again: what waits by then is not told, and what comes after is.
  assert.equal((await notify(d, 'none')).code, EXIT.ok);
  const between = await submit(d, 'wait between');
  await until(d, between, 'the proposal', pendingKind('approve_revision'));
  program(d, 'me');
  const again = await notify(d, 'me');
  assert.match(again.stdout, /4 orders wait for you already and are not told/);
  const after = await submit(d, 'wait after');
  await until(d, after, 'the proposal', pendingKind('approve_revision'));
  await waitFor('the notice after it', async () => (toldOf(d, after).length === 1 ? true : undefined), 20_000);
  assert.equal(toldOf(d, between).length, 0);
}, 120_000);

test('a trial asked for while a notice runs has its turn after it, and a service that dies in a trial leaves no process', async () => {
  const d = await notified([{ match: 'wait', intake: [DRAFTS] }]);
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  const release = join(d.sb.base, 'release');
  program(d, 'me', holdsUntil(release));
  program(d, 'other');
  const orderId = await submit(d, 'wait');
  await waitFor('the notice to begin', async () => (notices(d.sb).some((n) => n.order_id === orderId) ? true : undefined), 20_000);
  const trial = serviceRpc<MachineSettingsView>(d.sb, 'machine.change', { notify: 'other', requester: 'ann' });
  // Requests made after it are answered meanwhile, so the service has it by then.
  for (let i = 0; i < 5; i += 1) await status(d, orderId);
  writeFileSync(release, '');
  assert.equal((await trial).body.notify?.program, 'vigivela-notify-other');
  assert.equal(toldOf(d, orderId).length, 1);
  assert.equal(existsSync(join(d.sb.base, 'told', 'overlap')), false, 'one after another');

  const pids = join(d.sb.base, 'pids');
  program(d, 'third', `echo $$ >> "${pids}"\nsleep 600`);
  const cut = notify(d, 'third');
  const pid = await waitFor('the trial to run', async () => (existsSync(pids) ? Number(readFileSync(pids, 'utf8').trim()) : undefined), 20_000);
  await d.service.kill();
  assert.notEqual((await cut).code, EXIT.ok);
  d.service = await startService(d.sb);
  assert.equal(isAlive(pid), false);
  assert.equal((await serviceRpc<MachineSettingsView>(d.sb, 'machine.show', {})).body.notify?.program, 'vigivela-notify-other', 'what was set before is kept');
}, 120_000);

test('an order nobody can work on is told, also where the wait begins without a change of the order', async () => {
  const d = await notified([{ match: 'passes', intake: [DRAFTS], execute: [{ respond: 'error', message: 'busy', retryable: true }] }, { match: 'held', intake: [{ respond: 'wait' }, { respond: 'wait' }] }]);
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 600, resumeMaxWaitHours: 1 } });
  const orderId = await submit(d, 'passes');
  let s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await decideOk(d, 'approve', orderId, s.stateVersion);
  s = await until(d, orderId, 'the retry ahead', inState('waiting_for_retry'));
  const held = await submit(d, 'held');
  await until(d, held, 'the draft', inState('draft'));
  await anotherLook(d);
  assert.equal(toldOf(d, orderId).filter((t) => t.input.state === 'waiting_for_retry').length, 0, 'the service retries it by itself');
  await acceptPolicy(d, {});
  await waitFor('the notice of the withdrawn retry', async () => toldOf(d, orderId).find((t) => t.input.state === 'waiting_for_retry'), 20_000);
  assert.equal((await status(d, orderId)).stateVersion, s.stateVersion);

  // Without its executor: the draft under way, and a request made then. The test times go with the executor, so the
  // request made then is told at the next look, up to 5 seconds on.
  await d.service.stop();
  delete d.sb.env.VIGIVELA_TEST_EXECUTOR;
  d.service = await startService(d.sb);
  const nobody = await submit(d, 'nobody');
  for (const id of [held, nobody]) {
    const got = await waitFor('the notice', async () => toldOf(d, id)[0], 20_000);
    assert.equal(got.input.decision, null);
    assert.match(String(got.input.text), /no AI is chosen to work on it/);
  }
}, 120_000);

test('a program that fails, hangs with a child, or is gone changes nothing in the order, leaves no process, and doctor says so', async () => {
  // The program that hangs is stopped at 3 seconds, which leaves time to decide its order while it runs, also on a busy
  // machine (2 seconds left about 1.5 to decide, too little beside the other files).
  const d = await notified([{ match: 'wait', intake: [DRAFTS] }], {}, `${LOOKS},notice_limit_ms=3000`);
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  const none = await doctorSays(d);
  assert.deepEqual([none.level, none.subject], ['ok', 'vigivela-notify-me']);

  const waiting = async (outcome: string): Promise<OrderStatus> => {
    const orderId = await submit(d, 'wait');
    const s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    const events = queryDb(d.sb, 'SELECT * FROM order_events WHERE order_id = ?', orderId);
    await waitFor(`the notice to be ${outcome}`, async () => notices(d.sb).find((n) => n.order_id === orderId && n.outcome === outcome), 40_000);
    assert.deepEqual(queryDb(d.sb, 'SELECT * FROM order_events WHERE order_id = ?', orderId), events);
    const now = await status(d, orderId);
    assert.equal(now.stateVersion, s.stateVersion);
    return now;
  };
  // It fails; what it prints is kept nowhere.
  program(d, 'me', 'echo PRINTEDWORD; echo PRINTEDWORD >&2; exit 3');
  await waiting('failed');
  let doctor = await doctorSays(d);
  assert.equal(doctor.level, 'attention');
  assert.match(doctor.summary, /The last notice did not go through .*: it ended with an error\./);
  assert.match(doctor.remedy ?? '', /vigivela setup --notify me/);
  assert.ok(!JSON.stringify(doctor).includes('PRINTEDWORD'));

  // It hangs, with a child that does not end when asked to. The order can be decided meanwhile.
  const pids = join(d.sb.base, 'pids');
  program(d, 'me', `sh -c 'trap "" TERM; echo $$ >> "${pids}"; while :; do sleep 1; done' &\necho $$ >> "${pids}"\nsleep 600`);
  const hung = await submit(d, 'wait');
  const s = await until(d, hung, 'the proposal', pendingKind('approve_revision'));
  await waitFor('the program to hang', async () => (existsSync(pids) && readFileSync(pids, 'utf8').trim().split('\n').length === 2 ? true : undefined), 20_000);
  await decideOk(d, 'cancel', hung, s.stateVersion, 'Not needed.');
  assert.equal(notices(d.sb).find((n) => n.order_id === hung)?.outcome, null, 'the order was decided while the program ran');
  await waitFor('the notice to time out', async () => notices(d.sb).find((n) => n.order_id === hung && n.outcome === 'timed_out'), 40_000);
  for (const pid of readFileSync(pids, 'utf8').trim().split('\n')) assert.equal(isAlive(Number(pid)), false, `process ${pid} is left`);
  assert.match((await doctorSays(d)).summary, /it was still running at its time limit/);

  // It is gone.
  rmSync(join(d.bin, 'vigivela-notify-me'));
  await waiting('failed');
  doctor = await doctorSays(d);
  assert.deepEqual([doctor.level, doctor.subject], ['attention', 'vigivela-notify-me']);
  assert.match(doctor.summary, /is not found on the PATH of the service any more/);

  // Named again, the failures before are past.
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  assert.match((await doctorSays(d)).summary, /its trial went through on /);
  for (const table of ['order_events', 'notices', 'machine_settings']) assert.ok(!JSON.stringify(queryDb(d.sb, `SELECT * FROM ${table}`)).includes('PRINTEDWORD'));
  assert.ok(!d.service.log().includes('PRINTEDWORD'));
}, 180_000);

test('a service that stops or dies while the program runs leaves no process, and that wait is not told again', async () => {
  const d = await notified([{ match: 'wait', intake: [DRAFTS] }]);
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  for (const how of ['stop', 'kill'] as const) {
    const pids = join(d.sb.base, `pids-${how}`);
    program(d, 'me', `echo $$ >> "${pids}"\nsleep 600`);
    const orderId = await submit(d, 'wait');
    await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    const pid = await waitFor('the program to run', async () => (existsSync(pids) ? Number(readFileSync(pids, 'utf8').trim()) : undefined), 20_000);
    const before = Date.now();
    if (how === 'stop') {
      await d.service.stop();
      assert.ok(Date.now() - before < 8_000, 'the program does not hold the stop up');
    } else await d.service.kill();
    program(d, 'me');
    d.service = await startService(d.sb);
    assert.equal(isAlive(pid), false);
    assert.equal(notices(d.sb).find((n) => n.order_id === orderId)?.outcome, 'cut_short');
    assert.match((await doctorSays(d)).summary, /the service stopped while it ran/);
    await anotherLook(d);
    assert.equal(toldOf(d, orderId).length, 0);
    assert.equal(notices(d.sb).filter((n) => n.order_id === orderId).length, 1);
  }
}, 120_000);

test('a program that is missing, fails or hangs is not saved, and neither is one named without the control token or by a project', async () => {
  // The trial that hangs is stopped at 1 second, and says so: the 15 seconds of the product are in test/unit/test-times.test.ts.
  const d = await notified([], {}, `${LOOKS},notice_limit_ms=1000`);
  const rows = (): unknown[] => queryDb(d.sb, 'SELECT * FROM machine_settings');
  const missing = await notify(d, 'me', ['--json']);
  assert.equal(missing.code, EXIT.failure);
  assert.equal(missing.json<ErrorRecord>().error.code, 'notify_failed');
  assert.match(missing.json<ErrorRecord>().error.message, /the program "vigivela-notify-me" is not on the PATH of the service\. What was set before is kept\./);
  program(d, 'me', 'echo PRINTEDWORD; exit 3');
  const fails = await notify(d, 'me');
  assert.equal(fails.code, EXIT.failure);
  assert.match(fails.stderr, /"vigivela-notify-me" ended with the exit code 3/);
  assert.ok(!`${fails.stdout}${fails.stderr}${d.service.log()}`.includes('PRINTEDWORD'));
  program(d, 'me', 'sleep 600 &');
  const hangs = await notify(d, 'me');
  assert.equal(hangs.code, EXIT.failure);
  assert.match(hangs.stderr, /"vigivela-notify-me", or a process it started, was still running after 1 seconds/);
  assert.deepEqual(rows(), []);

  // A failed trial leaves the rest of the command undone, and the program of before in place.
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  assert.equal((await runCli(d.sb, d.project, ['setup', '--notify', 'other', '--wall-dir', '/opt'])).code, EXIT.failure);
  assert.equal(rows().length, 1);
  for (const name of ['Me', '-me', 'a/b', '../me', '']) assert.notEqual((await notify(d, name)).code, EXIT.ok, name);
  // Refused by the service too, and not only where the command line asks it.
  for (const name of ['Me', 'a/b', '../me', 'me\n', 'me\u0000', 'a'.repeat(65)]) assert.equal((await serviceRpc(d.sb, 'machine.change', { notify: name, requester: 'ann' })).status, 400, JSON.stringify(name));

  const untold = await serviceRpc<ErrorRecord>(d.sb, 'machine.change', { notify: 'me', requester: 'ann' }, { token: 'not-the-token' });
  assert.equal(untold.status, 403);
  assert.equal(rows().length, 1);
  await writeFiles(d.project, { '.vigivela/policy.json': policyFile({ notify: 'me' }) });
  assert.match((await runCli(d.sb, d.project, ['policy', '--json'])).stdout, /unknown field \\"notify\\"/);

  // Who named it and when; another part that changes keeps it; "none" takes it away.
  const changed = await serviceRpc<MachineSettingsView>(d.sb, 'machine.change', { wallRead: ['/opt/tools'], requester: 'bob' });
  assert.equal(changed.body.notify?.program, 'vigivela-notify-me');
  assert.notEqual(changed.body.notify?.setBy, 'person:bob');
  // Whoever places an order reads that nothing will tell them of it, only while no program is named.
  const place = async (...args: string[]): Promise<CliResult> => runCli(d.sb, d.project, ['submit', 'sentinel', ...args]);
  assert.doesNotMatch((await place()).stdout, /Nothing tells you/);
  assert.equal((await place('--json')).json<SubmissionResult>().toldBy, 'vigivela-notify-me');
  const gone = await notify(d, 'none', ['--json']);
  assert.equal(gone.code, EXIT.ok);
  assert.equal(gone.json<SetupOutcome>().notify, null);
  assert.match((await place()).stdout, /\nNothing tells you when an order needs you: no program is named for it \(vigivela setup --notify <name>\)\. "vigivela list" shows it, and "vigivela wait" ends when it happens\.\n$/);
  assert.equal((await place('--json')).json<SubmissionResult>().toldBy, null);
  const says = await doctorSays(d);
  assert.deepEqual([says.level, says.summary], ['attention', 'No program is named that tells you of a waiting order.']);
  assert.match(says.remedy ?? '', /vigivela setup --notify <name>/);
}, 120_000);

test('an order has the same events, requests and report with a program named as without one', async () => {
  const run = async (named: boolean): Promise<unknown> => {
    const record = join(await shortTempDir(), 'requests');
    const d = await notified([{ match: 'wait', intake: [DRAFTS], execute: [WRITES] }], { record });
    if (named) {
      program(d, 'me');
      assert.equal((await notify(d, 'me')).code, EXIT.ok);
    }
    const orderId = await submit(d, 'wait');
    let s = await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
    if (named) await waitFor('the notice', async () => (toldOf(d, orderId).length > 0 ? true : undefined), 20_000);
    await decideOk(d, 'approve', orderId, s.stateVersion);
    s = await until(d, orderId, 'the judgment', pendingKind('judge_criteria'));
    if (named) await waitFor('the second notice', async () => (toldOf(d, orderId).length > 1 ? true : undefined), 20_000);
    await decideOk(d, 'approve', orderId, s.stateVersion);
    await until(d, orderId, 'closure', inState('closed'));
    const events = queryDb<Record<string, unknown>>(d.sb, 'SELECT kind, actor, state_version, from_state, to_state, reason FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
    const written = (await report(d, orderId)).report;
    // What differs between any two runs: the IDs, the times and the directory.
    const requests = readFileSync(record, 'utf8')
      .replaceAll(d.sb.base, '<base>')
      .replace(/\b[a-z]{3,4}_[0-9A-HJKMNP-TV-Z]{26}\b/g, '<id>')
      .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, '<time>');
    assert.equal(requests.trim().split('\n').length, 2);
    return { events, requests, keys: Object.keys(written ?? {}).sort(), outcome: written?.outcome, interventions: written?.interventions.events.map((i) => i.kind) };
  };
  assert.deepEqual(await run(true), await run(false));
}, 120_000);

test('two projects: the name of the one whose order waits is told', async () => {
  const d = await notified([{ match: 'wait', intake: [DRAFTS] }]);
  const other = await makeProject(d.sb, 'the other one');
  assert.equal((await runCli(d.sb, other, ['init', '--accept-discovered'])).code, EXIT.ok);
  program(d, 'me');
  assert.equal((await notify(d, 'me')).code, EXIT.ok);
  const orderId = await submit({ sb: d.sb, project: other }, 'wait');
  const got = await waitFor('the notice', async () => toldOf(d, orderId)[0], 20_000);
  assert.equal(got.input.project, 'the other one');
  assert.ok(!JSON.stringify(got.input).includes(d.sb.base), 'no path');
});

test('an order that waits for the limit of a subscription to pass is no wait of its owner: the program is not run until one is', async () => {
  const limit = { respond: 'unavailable', reason: 'quota', detail: 'Used up.', passes: { until: null } };
  const d = await notified([{ match: 'limited', intake: [limit, limit, limit, DRAFTS] }]);
  await acceptPolicy(d, { gates: { resume: 'auto' }, limits: { resumeFirstDelaySeconds: 0.05 } });
  program(d, 'good');
  assert.equal((await notify(d, 'good')).code, 0);
  const orderId = await submit(d, 'Do the limited work');
  await until(d, orderId, 'the proposal', pendingKind('approve_revision'));
  await waitFor('the notice of the proposal', async () => (toldOf(d, orderId).length > 0 ? true : undefined));
  // Three refusals came before it, and the owner heard of none of them.
  assert.deepEqual(toldOf(d, orderId).map((t) => t.input.decision), ['approve_revision']);
});
