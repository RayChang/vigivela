// Drill "Journal" (the audit trail, slice 1). Every act of a person is an entry of the journal, with what the client
// said of itself, the project and the order where there are any, and how it ended: done, or refused with the code.
// The events a decision writes and the interventions of the report name the act. A canary run and a try-out have their
// entry once they start, while they still run. `vigivela journal` shows the entries; its `--json` record is fixed here
// (AGENTS.md, "Public contracts"): a field may be added, never removed or renamed, without a new schema version.
// A decision's entry keeps the brief of the pending decision as `status` printed it at the state version decided on,
// and its digest (slice 8). Beside what the client said of itself, the caller holds the process the socket proved:
// its uid, gid, pid, program, terminal, start time and parents, and whether the service started it (slice 2).
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SCHEMA_VERSION, type ErrorRecord, type JournalEntry, type JournalView, type ProvenCaller, type SubmissionResult, type TryoutResult } from '../../src/core/contracts.ts';
import { BILLING, SUBSCRIPTION, useFakeClaude } from '../helpers/claude.ts';
import { keepSeedCase, SEED_FILE, SEED_CRITERION, withSeed } from '../helpers/canaries.ts';
import { CLI, cleanup, makeSandbox, queryDb, runCli, startService, waitFor } from '../helpers/harness.ts';
import { acceptChecks, acceptPolicy, checks, checksFile, decide, decideOk, inState, pendingKind, proposal, report, script, serviceRpc, setup, status, submit, until, writeFiles, type Drill } from '../helpers/orders.ts';

afterEach(cleanup);

const SCRIPT = script([
  {
    match: 'result',
    intake: [{ respond: 'proposal', proposal: proposal() }],
    execute: [{ respond: 'artifacts', files: [{ path: 'result.txt', content: 'done\n' }] }],
  },
  {
    match: 'question',
    intake: [{ respond: 'question', question: 'Which file should hold it?', expectedDecision: 'A file path.' }, { respond: 'proposal', proposal: proposal() }],
  },
]);

// The fields of an entry, in the order of the agreed record (docs, `JournalEntry`).
const ENTRY_KEYS = ['actor', 'at', 'caller', 'code', 'entryId', 'kind', 'message', 'orderId', 'outcome', 'payload', 'projectId', 'schemaVersion', 'version'];
const REPORTED_KEYS = ['interface', 'pid', 'program', 'ssh', 'terminal', 'uid', 'user', 'version'];
const SESSION = { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'ses-of-ann' };
const CALLER_KEYS = ['proven', 'reported'];
const PROVEN_KEYS = ['differs', 'fromService', 'gid', 'parents', 'pid', 'program', 'startedAt', 'terminal', 'uid'];
const PARENT_KEYS = ['name', 'pid', 'startedAt'];

// The process the socket proved: the shape of the record (or, where it could not be read, why).
function provenOf(entry: Pick<JournalEntry, 'kind' | 'caller'>): Extract<ProvenCaller, { uid: number }> {
  const proven = entry.caller?.proven;
  assert.ok(proven, `${entry.kind} names the process that sent it`);
  assert.ok(!('unproven' in proven), `${entry.kind}: ${JSON.stringify(proven)}`);
  assert.deepEqual(Object.keys(proven).sort(), PROVEN_KEYS, entry.kind);
  for (const parent of proven.parents) assert.deepEqual(Object.keys(parent).sort(), PARENT_KEYS, entry.kind);
  assert.equal(proven.uid, process.getuid?.());
  assert.equal(proven.gid, process.getgid?.());
  assert.match(proven.startedAt ?? '', /^\d{4}-\d\d-\d\dT/);
  assert.ok(proven.terminal === null || typeof proven.terminal === 'string');
  return proven;
}

// A request this test sent itself, over the socket: the process proved is this test's, whatever the client said.
function fromThisTest(entry: Pick<JournalEntry, 'kind' | 'caller'>): Extract<ProvenCaller, { uid: number }> {
  const proven = provenOf(entry);
  assert.deepEqual([proven.pid, proven.program, proven.fromService], [process.pid, realpathSync(process.execPath), false], entry.kind);
  return proven;
}

async function journal(d: Pick<Drill, 'sb' | 'project'>, ...args: string[]): Promise<JournalEntry[]> {
  const result = await runCli(d.sb, d.project, ['journal', '--json', ...args]);
  assert.equal(result.code, 0, result.stdout + result.stderr);
  const view = result.json<JournalView>();
  assert.deepEqual(Object.keys(view).sort(), ['entries', 'schemaVersion']);
  assert.equal(view.schemaVersion, SCHEMA_VERSION);
  return view.entries;
}

const ofKind = (entries: JournalEntry[], kind: string): JournalEntry[] => entries.filter((e) => e.kind === kind);

function only(entries: JournalEntry[], kind: string, outcome = 'done'): JournalEntry {
  const found = entries.filter((e) => e.kind === kind && e.outcome === outcome);
  assert.equal(found.length, 1, `one ${outcome} entry of ${kind}: ${JSON.stringify(entries.map((e) => [e.kind, e.outcome, e.code]))}`);
  return found[0] as JournalEntry;
}

// What the CLI says of itself, as a drill runs it: no terminal, no SSH session; it names the account it runs as (in the
// drill's environment, without USER, Bun may call it `unknown`), and the act is that person's.
function byTheCli(entry: JournalEntry): void {
  const reported = entry.caller?.reported;
  assert.ok(reported, `${entry.kind} has a caller`);
  const inSession = entry.kind === 'order.approve' && entry.outcome === 'done';
  assert.deepEqual([reported.agent, reported.session], inSession ? ['claude-code', 'ses-of-ann'] : [undefined, undefined], entry.kind);
  assert.deepEqual(Object.keys(reported).filter((key) => key !== 'agent' && key !== 'session').sort(), REPORTED_KEYS);
  assert.deepEqual([reported.interface, reported.program, reported.terminal, reported.ssh], ['cli', 'vigivela', false, false], entry.kind);
  assert.equal(typeof reported.user, 'string');
  assert.equal(entry.actor, `person:${reported.user}`, entry.kind);
  assert.equal(reported.uid, process.getuid?.() ?? null);
  assert.equal(Number.isInteger(reported.pid), true);
  assert.notEqual(reported.pid, process.pid);
  assert.match(reported.version ?? '', /^\d+\.\d+\.\d+/);
  // The kernel's word: the CLI's own process, which this test started, running the built program, not under the service.
  assert.deepEqual(Object.keys(entry.caller ?? {}).sort(), CALLER_KEYS);
  const proven = provenOf(entry);
  assert.deepEqual([proven.pid, proven.program, proven.parents[0]?.pid, proven.fromService, proven.differs], [reported.pid, realpathSync(CLI), process.pid, false, []], entry.kind);
}

test('each act a person sends leaves one entry with the caller, its project and order, and done; a refused one leaves one with the code; the events and the report name the act, and the journal shows them all', async () => {
  const d = await setup(SCRIPT, { '.vigivela/checks.json': checksFile([]) });
  const projectId = (await checks(d)).projectId;

  // The init of setup: one entry. A preview reads, and leaves none.
  let entries = await journal(d);
  const init = only(entries, 'project.init');
  byTheCli(init);
  const ME = init.caller?.reported?.user ?? '';
  assert.deepEqual([init.actor, init.projectId, init.orderId, init.code, init.message], [`person:${ME}`, projectId, null, null, null]);
  assert.equal((init.payload as { mode?: string }).mode, 'accept');
  const preview = await runCli(d.sb, d.project, ['init', '--preview', '--json']);
  assert.equal(preview.code, 0, preview.stderr);
  assert.equal((await journal(d)).length, entries.length, 'a preview leaves no entry');

  await acceptChecks(d);
  await acceptPolicy(d, { acceptance: { auditSample: 1 } });
  const orderId = await submit(d, 'Write the result');
  const proposed = await until(d, orderId, 'the approval', pendingKind('approve_revision'));
  // A decision on a state the order has left is refused, and leaves its entry with the code.
  const stale = await decide(d, 'approve', orderId, proposed.stateVersion - 1);
  assert.equal(stale.json<ErrorRecord>().error.code, 'stale_state');
  // This one is given in the session of a coding agent.
  Object.assign(d.sb.env, SESSION);
  await decideOk(d, 'approve', orderId, proposed.stateVersion);
  for (const name of Object.keys(SESSION)) delete d.sb.env[name];
  await until(d, orderId, 'the closure', inState('closed'));
  // A question waits with a brief: what `status` prints of it at that state version is what the reply's entry keeps.
  const asked = await submit(d, 'Answer the question first');
  const question = await until(d, asked, 'the question', pendingKind('answer_question'));
  const shown = await runCli(d.sb, d.project, ['status', asked]);
  assert.equal(shown.code, 0, shown.stdout + shown.stderr);
  assert.match(shown.stdout, new RegExp(`^ {2}state version: ${question.stateVersion}$`, 'm'));
  await decideOk(d, 'reply', asked, question.stateVersion, 'notes.txt');
  // A digest of the checks file that is not the file's now is refused.
  const before = (await checks(d)).file;
  await writeFiles(d.project, { '.vigivela/checks.json': checksFile([{ name: 'lint', expected: 'It runs.', run: ['true'] }]) });
  const changed = await runCli(d.sb, d.project, ['checks', 'accept', '--digest', before.status === 'ok' ? before.digest : '', '--json']);
  assert.equal(changed.json<ErrorRecord>().error.code, 'checks_changed', changed.stdout);
  // A request without the right token: its value is in no entry.
  const wrong = 'w'.repeat(43);
  const stranger = await serviceRpc<ErrorRecord>(d.sb, 'order.cancel', { cwd: d.project, orderId, at: 1, requestId: 'req-x', requester: 'mallory', text: 'x' }, { token: wrong, caller: { user: 'mallory', program: 'curl', pid: 7 } });
  assert.equal(stranger.body.error.code, 'not_authorized');

  const audited = await runCli(d.sb, d.project, ['audits', 'done', orderId, '--json']);
  assert.equal(audited.code, 0, audited.stdout + audited.stderr);
  const none = await runCli(d.sb, d.project, ['config', 'executor', 'none', '--json']);
  assert.equal(none.code, 0, none.stdout + none.stderr);
  // Through the plugin: the submission records the interface it was admitted through.
  const plugin = { user: 'ann', uid: 1000, program: 'vigivela-plugin', version: '0.0.1', pid: 99, terminal: false, ssh: true, session: 'ses_1', conversation: 'cnv_1' };
  const viaPlugin = await serviceRpc<SubmissionResult>(d.sb, 'order.submit', { cwd: d.project, request: 'Write the result again', requestId: 'req-plugin', requester: 'ann' }, { via: 'plugin', caller: plugin });
  assert.equal(viaPlugin.status, 200, JSON.stringify(viaPlugin.body));
  assert.equal((await status(d, viaPlugin.body.orderId)).source.interface, 'plugin');
  assert.deepEqual(queryDb<{ source_interface: string }>(d.sb, 'SELECT source_interface FROM orders WHERE order_id = ?', viaPlugin.body.orderId), [{ source_interface: 'plugin' }]);
  // A request that does not say who sent it is recorded with no caller.
  const observed = await serviceRpc<unknown>(d.sb, 'order.observe', { cwd: d.project, orderId, kind: 'missed_defect', reviewId: null, criterionId: null, value: null, note: 'A note.', requestId: 'req-obs', requester: 'ann' });
  assert.equal(observed.status, 200, JSON.stringify(observed.body));

  entries = await journal(d);
  for (const e of entries) {
    assert.deepEqual(Object.keys(e).sort(), ENTRY_KEYS, e.kind);
    if (e.caller !== null) {
      assert.deepEqual(Object.keys(e.caller).sort(), CALLER_KEYS, e.kind);
      provenOf(e);
    }
    assert.equal(e.schemaVersion, SCHEMA_VERSION);
    assert.match(e.entryId, /^jnl_/);
    assert.match(e.at, /^\d{4}-\d\d-\d\dT/);
  }
  // Newest first.
  assert.deepEqual(entries.map((e) => e.at), [...entries.map((e) => e.at)].sort().reverse());
  const submitted = ofKind(entries, 'order.submit').filter((e) => e.orderId === orderId);
  assert.equal(submitted.length, 1);
  for (const e of [...['checks.accept', 'policy.accept', 'order.approve', 'audits.done', 'config.executor'].map((kind) => only(entries, kind)), ...submitted]) {
    byTheCli(e);
    assert.equal(e.projectId, projectId, e.kind);
    assert.equal(e.actor, `person:${ME}`, e.kind);
  }
  for (const kind of ['order.approve', 'audits.done']) assert.equal(only(entries, kind).orderId, orderId, kind);
  const approve = only(entries, 'order.approve');
  assert.deepEqual([approve.orderId, (approve.payload as { at?: number }).at], [orderId, proposed.stateVersion]);
  // What the person was shown: the brief as `status` printed it, and its digest. An approval of a revision waits with
  // no brief, and keeps none.
  const briefLines = shown.stdout.split('\n').filter((line) => /^ {2}(tried|option|recommended):/.test(line));
  assert.ok(briefLines.some((line) => line.startsWith('  recommended:')), shown.stdout);
  const briefText = briefLines.join('\n');
  const reply = only(entries, 'order.reply');
  assert.deepEqual([reply.orderId, (reply.payload as { at?: number }).at], [asked, question.stateVersion]);
  assert.deepEqual((reply.payload as { brief?: unknown }).brief, { text: briefText, digest: `sha256:${createHash('sha256').update(briefText).digest('hex')}` });
  assert.equal((approve.payload as { brief?: unknown }).brief, null);

  // The refusals, each with its code.
  const refusedStale = only(entries, 'order.approve', 'refused');
  assert.deepEqual([refusedStale.code, refusedStale.orderId, refusedStale.projectId, refusedStale.actor], ['stale_state', orderId, projectId, `person:${ME}`]);
  assert.equal(refusedStale.payload, null, 'a decision on a stale state version keeps no brief');
  byTheCli(refusedStale);
  const refusedChecks = only(entries, 'checks.accept', 'refused');
  assert.deepEqual([refusedChecks.code, refusedChecks.projectId], ['checks_changed', projectId]);
  const refusedToken = only(entries, 'order.cancel', 'refused');
  assert.deepEqual([refusedToken.code, refusedToken.actor, refusedToken.caller?.reported?.user, refusedToken.caller?.reported?.program], ['not_authorized', 'unknown', 'mallory', 'curl']);
  assert.equal(JSON.stringify(entries).includes(wrong), false, 'the token presented is in no entry');
  // The refused token's entry names the process that presented it: this test, which said it was pid 7.
  assert.deepEqual(fromThisTest(refusedToken).differs, ['pid']);

  // The plugin's submission and its caller as it reported itself; the observation without a caller.
  const pluginEntry = ofKind(entries, 'order.submit').find((e) => e.orderId === viaPlugin.body.orderId);
  assert.ok(pluginEntry);
  assert.deepEqual(pluginEntry.caller?.reported, { interface: 'plugin', ...plugin });
  assert.deepEqual([pluginEntry.actor, pluginEntry.outcome], ['person:ann', 'done']);
  // What it reported of its uid and pid is not what the socket proved: the entry says so.
  assert.deepEqual(fromThisTest(pluginEntry).differs, process.getuid?.() === plugin.uid ? ['pid'] : ['uid', 'pid']);
  // A request that says nothing of itself is still named by its process.
  const observe = only(entries, 'order.observe');
  assert.deepEqual([observe.caller?.reported, observe.orderId, observe.actor], [null, orderId, 'person:ann']);
  assert.deepEqual(fromThisTest(observe).differs, []);

  // The events of the decision name its entry; no other event names one.
  const events = queryDb<{ actor: string; act_id: string | null; interface: string | null }>(d.sb, 'SELECT actor, act_id, interface FROM order_events WHERE order_id = ? ORDER BY event_id', orderId);
  assert.deepEqual([...new Set(events.filter((e) => e.actor.startsWith('person:')).map((e) => e.act_id))], [approve.entryId]);
  assert.deepEqual([...new Set(events.filter((e) => e.act_id !== null).map((e) => e.interface))], ['cli']);
  assert.deepEqual([...new Set(events.filter((e) => !e.actor.startsWith('person:')).map((e) => e.act_id))], [null]);
  // The report's interventions name the act and its caller.
  const closed = (await report(d, orderId)).report;
  const approval = closed?.interventions.events.find((i) => i.kind === 'approval');
  assert.match((await runCli(d.sb, d.project, ['report', orderId])).stdout, /^ {2}of these: +1 given in a session of Claude Code \(approval\)$/m);
  assert.match((await runCli(d.sb, d.project, ['journal'])).stdout, /not over SSH, in a session of Claude Code ses-of-ann\)/);
  assert.equal(approval?.act, approve.entryId);
  assert.deepEqual(approval?.caller, approve.caller);

  // Narrowed by order, by project and by time; and in words.
  const ofOrder = await journal(d, '--order', orderId);
  assert.ok(ofOrder.length >= 4 && ofOrder.every((e) => e.orderId === orderId), JSON.stringify(ofOrder.map((e) => e.kind)));
  assert.equal((await journal(d, '--project', projectId)).every((e) => e.projectId === projectId), true);
  assert.deepEqual(await journal(d, '--since', '2999-01-01T00:00:00Z'), []);
  assert.equal((await journal(d, '--since', approve.at)).some((e) => e.entryId === approve.entryId), true);
  const words = await runCli(d.sb, d.project, ['journal']);
  assert.equal(words.code, 0, words.stderr);
  assert.match(words.stdout, new RegExp(`order\\.approve +order ${orderId}: done`));
  assert.match(words.stdout, /order\.approve .*refused \(stale_state\)/);
  assert.match(words.stdout, new RegExp(`person:${ME} \\(cli, not a terminal, vigivela \\d`));
  assert.match(words.stdout, /unknown \(cli, .*curl/);

  // Stopping the service is an act too, written before it takes effect.
  const stopped = await runCli(d.sb, d.project, ['service', 'stop', '--json']);
  assert.equal(stopped.code, 0, stopped.stderr);
  const stop = queryDb<{ outcome: string; caller: string; actor: string }>(d.sb, "SELECT outcome, caller, actor FROM journal WHERE kind = 'shutdown'");
  assert.deepEqual(stop.map((s) => [s.outcome, s.actor]), [['done', `person:${ME}`]]);
  assert.equal((JSON.parse(stop[0]?.caller ?? '{}') as JournalEntry['caller'])?.reported?.program, 'vigivela');
});

// Where the operating system cannot be asked of the process at the other end (forced here by a test fault, which only a
// service with the scripted test executor honours), the request is admitted by its token as before, and its entry says
// that the process is unproven and why.
test('where the native calls fail, a request is admitted by its token and its entry says that the process is unproven, and why', async () => {
  const d = await setup(SCRIPT, {}, 'project', { VIGIVELA_TEST_FAULT: 'peer_unreadable' });
  const orderId = await submit(d, 'Write the result');
  const entries = await journal(d);
  const acts = [only(entries, 'project.init'), only(entries, 'order.submit')];
  assert.equal(acts[1]?.orderId, orderId);
  for (const e of acts) {
    assert.deepEqual([e.outcome, e.caller?.reported?.program], ['done', 'vigivela'], e.kind);
    assert.match(e.actor, /^person:/, e.kind);
    const proven = e.caller?.proven;
    assert.ok(proven !== undefined && 'unproven' in proven, `${e.kind}: ${JSON.stringify(proven)}`);
    assert.match(proven.unproven, /test fault: peer_unreadable/);
  }
  assert.match(d.service.log(), /test fault enabled: peer_unreadable/);
});

// --- The runs that end later: their entry is written when they start ----------------------------------------

type Obj = Record<string, unknown>;

test('canaries run leaves its entry naming the run while the run is still going, and removing a case keeps what the case held', async () => {
  // The evaluator does not answer a replay once the project holds hold.txt.
  const failK: Obj = { respond: 'verdicts', run: [['cat', SEED_FILE]], verdicts: [{ criterionId: SEED_CRITERION, verdict: 'fail', cite: true, note: 'No.' }], forever: true };
  const hold: Obj = { when: { readContains: { path: 'hold.txt', text: 'wait' } }, then: { respond: 'wait' }, else: failK, forever: true };
  const d = await setup(withSeed<Obj>(script([]), [hold]));
  // The rules of the canaries drill: the rule starts the order, the evaluator judges, the accept gate is `auto`.
  await acceptPolicy(d, {
    gates: { start: 'auto', accept: 'auto' },
    acceptance: { evaluatorMayJudge: true, evaluatorMayRun: true },
    admission: [{ id: 'anywhere', writes: ['.'], capabilities: ['workspace.write'], maxTokens: 50_000, maxAttempts: 6 }],
    limits: { negotiationRounds: 1 },
  });
  const seeded = await keepSeedCase(d);
  await writeFiles(d.project, { 'hold.txt': 'wait\n' });

  const running = runCli(d.sb, d.project, ['canaries', 'run', '--json']);
  const entry = await waitFor('the entry of the run', async () => (await journal(d)).find((e) => e.kind === 'canaries.run'));
  const runId = (entry.payload as { runId?: string }).runId ?? '';
  assert.match(runId, /^cnr_/);
  assert.deepEqual(queryDb<{ ended_at: string | null }>(d.sb, 'SELECT ended_at FROM canary_runs WHERE run_id = ?', runId), [{ ended_at: null }], 'the run is still going');
  byTheCli(entry);
  assert.deepEqual([entry.outcome, entry.projectId], ['done', seeded.projectId]);
  await d.service.stop();
  await running;

  d.service = await startService(d.sb);
  const removed = await runCli(d.sb, d.project, ['canaries', 'remove', seeded.caseId, '--json']);
  assert.equal(removed.code, 0, removed.stdout + removed.stderr);
  const removal = only(await journal(d), 'canaries.remove');
  byTheCli(removal);
  const held = removal.payload as { caseId: string; orderId: string; reviewId: string; failing: string[]; files: { path: string; digest: string; size: number }[] };
  assert.deepEqual([held.caseId, held.orderId, held.reviewId, held.failing], [seeded.caseId, seeded.orderId, seeded.reviewId, seeded.failing]);
  assert.deepEqual(held.files, seeded.files.map((f) => ({ path: f.path, digest: f.digest, size: f.size })));
});

test('a try-out leaves its entry naming it while it still runs', async () => {
  const sb = await makeSandbox();
  sb.env.VIGIVELA_WALL = 'off';
  const fake = await useFakeClaude(sb, { auth: SUBSCRIPTION, scenarios: [{ match: 'single word', tryout: [{ until: 'release', text: 'ready' }] }] });
  await startService(sb);
  const caller = { user: 'ann', program: 'vigivela', version: '0.1.0', pid: 5, terminal: true, ssh: false };
  const answer = serviceRpc<TryoutResult>(sb, 'tryout.run', { defaultExecutor: { executor: 'claude-code', billing: BILLING }, requester: 'ann' }, { caller });
  const entry = await waitFor('the entry of the try-out', async () => queryDb<{ payload: string; outcome: string; actor: string }>(sb, "SELECT payload, outcome, actor FROM journal WHERE kind = 'tryout.run'")[0]);
  const tryoutId = (JSON.parse(entry.payload) as { tryoutId?: string }).tryoutId ?? '';
  assert.match(tryoutId, /^try_/);
  assert.deepEqual([entry.outcome, entry.actor], ['done', 'person:ann']);
  assert.deepEqual(queryDb<{ ended_at: string | null }>(sb, 'SELECT ended_at FROM tryouts WHERE tryout_id = ?', tryoutId), [{ ended_at: null }], 'the try-out is still running');
  writeFileSync(join(fake.dir, 'release'), '');
  const done = await answer;
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.deepEqual([done.body.tryoutId, done.body.outcome], [tryoutId, 'answered']);
});
