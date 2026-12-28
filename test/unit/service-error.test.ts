// The sentence an order keeps when an error inside the service stopped it twice; and each error of the service, forced
// at the place that writes it, as an entry of the journal.
import { afterEach, test } from 'bun:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import type { JournalEntry, UsageEntry } from '../../src/core/contracts.ts';
import { newId } from '../../src/core/ids.ts';
import { serviceErrorReason } from '../../src/engine/claims.ts';
import { Engine, type Fault, type ProcessControl } from '../../src/engine/engine.ts';
import type { Rules, RulesSource } from '../../src/engine/ladder.ts';
import { SwitchableWall, type Wall } from '../../src/engine/wall.ts';
import type { ExecutorAdapter } from '../../src/executor/adapter.ts';
import { isRunning, startToken, type ProcessRecord } from '../../src/executor/process.ts';
import { completeRules, parsePolicyValue } from '../../src/project/policy-file.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';
import { insertAttempt, recordAttemptProcess } from '../../src/store/engine.ts';
import { JournalKeeper, listEntries } from '../../src/store/journal.ts';
import { closeWall, lookForWallAgain } from '../../src/service/server.ts';
import { VigivelaError } from '../../src/core/errors.ts';
import { insertTryout } from '../../src/store/tryouts.ts';
import { cleanup, makeTempDir, waitFor } from '../helpers/harness.ts';
import { seedOrder, seedProject } from '../helpers/waiting-orders.ts';

test('the reason names the step and the first line of the error', () => {
  assert.equal(serviceErrorReason('intake', new Error('ENOSPC: no space left on device, write\n    at somewhere')), "An error inside Vigivela stopped the drafting of the work order twice (ENOSPC: no space left on device, write). The service's log has the particulars.");
  assert.equal(serviceErrorReason('execute', new Error('  disk I/O error  ')), "An error inside Vigivela stopped the work twice (disk I/O error). The service's log has the particulars.");
  assert.equal(serviceErrorReason('review', 'a text that was thrown'), "An error inside Vigivela stopped the review of the result twice (a text that was thrown). The service's log has the particulars.");
  assert.equal(serviceErrorReason('review', new Error('')), "An error inside Vigivela stopped the review of the result twice. The service's log has the particulars.");
});

test('a key and an address in the error are masked, and a long text is cut', () => {
  const key = `sk-${'a1b2c3d4'.repeat(3)}`;
  const reason = serviceErrorReason('execute', new Error(`refused for someone@example.com with ${key}`));
  assert.ok(!reason.includes(key) && !reason.includes('someone@example.com'), reason);
  assert.match(reason, /refused for <address> with <key>/);
  const long = serviceErrorReason('execute', new Error('x'.repeat(5_000)));
  assert.ok(long.length < 450, String(long.length));
  assert.match(long, /x…\)\. The service's log/);
  // A key that the cut would have split is masked before it is cut.
  const split = serviceErrorReason('execute', new Error(`${'y'.repeat(290)} ${key}`));
  assert.doesNotMatch(split, /sk-/);
});

// --- The service's own errors as entries of the journal (audit trail, slice 6a; spec section 8, acceptance 22) -------
// Each kind is forced at the place that writes it, in an engine of its own over a database of its own, with a stand-in
// executor and a wall that is said to be in force. Nothing waits for a product's time: the second try of a retry is set
// to a few milliseconds, and each test waits for its entry with a timeout.


const RESUME_AUTO: Rules = {
  ...completeRules(parsePolicyValue({ schemaVersion: 1, gates: { resume: 'auto' }, ceilings: { orderTokens: 1_000_000, dailyTokens: 10_000_000, ordersPerDay: 100 }, limits: { resumeFirstDelaySeconds: 1, resumeMaxWaitHours: 1 } })),
  digest: 'sha256:rules',
};

// A wall that is said to be in force and starts nothing: none of these tests starts a process.
const WALL: Wall = {
  containment: { mode: 'bwrap', detail: null },
  wrap: () => Promise.reject(new Error('no process is started in this test')),
  refuses: () => null,
  environment: (env) => env,
  close: () => Promise.resolve(),
};

function standIn(run: ExecutorAdapter['run'] = () => Promise.reject(new Error('not called'))): ExecutorAdapter {
  return { name: 'stand-in', version: '1', capabilities: [], run };
}

// The rigs of a test, stopped before its temporary directories are removed.
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  while (cleanups.length > 0) await cleanups.pop()?.();
  await cleanup();
});

interface Rig {
  db: Database;
  engine: Engine;
  keeper: JournalKeeper;
  projectId: string;
  workBase: string;
  logs: string[];
  errors: (kind: string) => JournalEntry[];
}

async function rig(o: { faults?: Fault[]; executor?: ExecutorAdapter; wall?: Wall; rules?: RulesSource; log?: (message: string) => void; processes?: ProcessControl } = {}): Promise<Rig> {
  const dir = await makeTempDir('vgv-errors-');
  const db = openDatabase(join(dir, 'test.db'));
  const now = (): string => new Date().toISOString();
  const logs: string[] = [];
  const log = (message: string): void => {
    logs.push(message);
    o.log?.(message);
  };
  const keeper = new JournalKeeper({ db, now, log: (m) => logs.push(m) });
  const executor = o.executor ?? standIn();
  const workBase = join(dir, 'work');
  const engine = new Engine({
    db,
    executors: () => executor,
    log,
    now,
    faults: new Set(o.faults ?? []),
    workBase,
    wall: o.wall ?? WALL,
    rules: o.rules ?? (() => null),
    errors: keeper,
    ...(o.processes ? { processes: o.processes } : {}),
  });
  const projectId = seedProject(db, dir, 'claude-code', 'subscription:max');
  const rigged: Rig = { db, engine, keeper, projectId, workBase, logs, errors: (kind) => listEntries(db).filter((e) => e.kind === kind) };
  cleanups.push(async () => {
    await engine.stop();
    keeper.stop();
    db.close();
  });
  return rigged;
}


const entryOf = (r: Rig, kind: string): Promise<JournalEntry> => waitFor(`an entry ${kind}`, async () => r.errors(kind)[0], 10_000);

// What every entry of an error of the service has.
function isServiceError(e: JournalEntry, kind: string, orderId: string | null): void {
  assert.equal(e.kind, kind);
  assert.equal(e.actor, 'service');
  assert.equal(e.outcome, 'failed');
  assert.equal(e.caller, null);
  assert.equal(e.orderId, orderId, JSON.stringify(e));
  assert.ok(typeof e.code === 'string' && e.code !== '', JSON.stringify(e));
  assert.ok(typeof e.message === 'string' && e.message !== '', JSON.stringify(e));
  assert.equal(typeof (e.payload as { place?: unknown }).place, 'string');
}

function queuedOrder(db: Database, projectId: string): string {
  const orderId = newId('ord');
  const at = new Date().toISOString();
  db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at, step) VALUES (?, ?, 1, 3, 'queued', 'person', 'cli', 'do it', ?, ?, 'execute')",
    [orderId, projectId, at, at],
  );
  return orderId;
}

test('a claim that another worker won, and a step that did not start, are entries that name the order', async () => {
  // Two workers contend for the step of an order whose revision was never approved: the first finds it blocked, the second lost.
  const r = await rig({ faults: ['race_second_worker'] });
  const orderId = queuedOrder(r.db, r.projectId);
  r.engine.kick(orderId);
  const lost = await entryOf(r, 'error.claim_lost');
  isServiceError(lost, 'error.claim_lost', orderId);
  assert.equal(lost.code, 'stale_state');
  assert.match(String((lost.payload as { worker?: unknown }).worker), /second$/);
  const notStarted = await entryOf(r, 'error.step_not_started');
  isServiceError(notStarted, 'error.step_not_started', orderId);
  assert.equal(notStarted.code, 'not_authorized');
  assert.match(notStarted.message ?? '', /Revision 1 is not approved/);
  // The lines of the log stand as before.
  assert.ok(r.logs.some((l) => l.includes('lost the claim (stale_state)')));
  assert.ok(r.logs.some((l) => l.includes('not started: Revision 1 is not approved')));
});

// A test sets the second try of a retry to a few milliseconds; the service honors it only beside the test executor.
function soon(): () => void {
  const before = { executor: process.env.VIGIVELA_TEST_EXECUTOR, times: process.env.VIGIVELA_TEST_TIMES };
  process.env.VIGIVELA_TEST_EXECUTOR = 'unit-test';
  process.env.VIGIVELA_TEST_TIMES = 'second_try_ms=10';
  return () => {
    for (const [name, value] of [['VIGIVELA_TEST_EXECUTOR', before.executor], ['VIGIVELA_TEST_TIMES', before.times]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
}

const PAST = '2026-01-01T00:00:00.000Z';

test('a retry the service owes whose timer cannot be armed is an entry that names its block and order', async () => {
  let readable = true;
  const r = await rig({
    rules: () => {
      if (!readable) throw new Error('the policy could not be read');
      return RESUME_AUTO;
    },
  });
  const orderId = seedOrder(r.db, r.projectId, { cause: 'not_installed', resumeAt: PAST });
  readable = false;
  r.engine.kick(orderId);
  const entry = await entryOf(r, 'error.retry_not_armed');
  isServiceError(entry, 'error.retry_not_armed', orderId);
  assert.equal(entry.message, 'the policy could not be read');
  assert.equal(typeof (entry.payload as { blockId?: unknown }).blockId, 'string');
  assert.ok(((entry.payload as { stack?: unknown[] }).stack ?? []).length > 0, 'the first frames of the stack are kept');
});

test('a retry that cannot be started is an entry, its second failure is counted with it, and a retry that cannot be withdrawn then is one too', async () => {
  const restore = soon();
  try {
    // The line that tells of the withdrawal is written inside its transaction: when it fails, nothing is withdrawn.
    const r = await rig({
      faults: ['resume_error'],
      rules: () => RESUME_AUTO,
      log: (message) => {
        if (message.includes('is withdrawn')) throw new Error('the log could not be written');
      },
    });
    const orderId = seedOrder(r.db, r.projectId, { cause: 'not_installed', resumeAt: PAST });
    r.engine.kick(orderId);
    const notStarted = await entryOf(r, 'error.retry_not_started');
    isServiceError(notStarted, 'error.retry_not_started', orderId);
    assert.equal(notStarted.message, 'test fault: resume_error');
    assert.equal((notStarted.payload as { then?: unknown }).then, 'second_try');
    const notWithdrawn = await entryOf(r, 'error.retry_not_withdrawn');
    isServiceError(notWithdrawn, 'error.retry_not_withdrawn', orderId);
    assert.equal(notWithdrawn.message, 'the log could not be written');
    // The second failure to start is the same error within the hour: counted, not written.
    assert.equal(r.errors('error.retry_not_started').length, 1);
    assert.equal(r.logs.filter((l) => l.includes('the retry could not be started')).length, 2);
  } finally {
    restore();
  }
});

test('a retry that fails in its timer is an entry that names its block and order', async () => {
  // The line that tells of the retry is written after its transaction: when it fails, the timer's guard catches it.
  const r = await rig({
    rules: () => RESUME_AUTO,
    log: (message) => {
      if (message.includes('the service retries the call by itself')) throw new Error('the log could not be written');
    },
  });
  const orderId = seedOrder(r.db, r.projectId, { cause: 'not_installed', resumeAt: PAST });
  r.engine.kick(orderId);
  const entry = await entryOf(r, 'error.retry_failed');
  isServiceError(entry, 'error.retry_failed', orderId);
  assert.equal(entry.message, 'the log could not be written');
  assert.ok(r.logs.some((l) => l.includes('engine error in its retry')));
});

const record = (pid: number): ProcessRecord => ({ pid, pgid: pid, startToken: 'start', executable: '/usr/bin/stand-in', startedAt: new Date().toISOString() });

test('what a service that is gone left is found at the start: each leftover is an entry, and a process that cannot be stopped is one of its own', async () => {
  // Process 1001 has ended; 1002 runs and cannot be stopped. No real process is looked at or signalled.
  const processes: ProcessControl = { isRunning: (p) => p.pid === 1002, stopGroup: () => Promise.resolve(false) };
  const r = await rig({ processes });
  const orderId = seedOrder(r.db, r.projectId, { cause: 'not_installed', state: 'closed' });
  const attempts = [1001, 1002].map((pid, i) => {
    const attemptId = newId('att');
    insertAttempt(r.db, { attemptId, orderId, revision: 1, purpose: 'execute', number: i + 1, claimId: null, executor: 'stand-in', executorVersion: '1', contextVersions: [], startedAt: new Date().toISOString() });
    recordAttemptProcess(r.db, attemptId, record(pid));
    return attemptId;
  });
  // A work copy of no attempt is left over too.
  mkdirSync(join(r.workBase, 'att_gone'), { recursive: true });
  await r.engine.stopLeftoverProcesses();
  r.engine.recover();
  // What was left of the copy goes beside the start; a stop waits for it.
  await r.engine.stop();
  const ended = r.errors('error.leftover').find((e) => (e.payload as { pid?: unknown }).pid === 1001);
  assert.ok(ended, JSON.stringify(listEntries(r.db)));
  isServiceError(ended, 'error.leftover', orderId);
  assert.deepEqual([(ended.payload as { attemptId?: unknown }).attemptId, (ended.payload as { found?: unknown }).found], [attempts[0], 'ended']);
  const stuck = r.errors('error.process_not_stopped');
  assert.equal(stuck.length, 1);
  isServiceError(stuck[0] as JournalEntry, 'error.process_not_stopped', orderId);
  assert.deepEqual([(stuck[0]?.payload as { attemptId?: unknown }).attemptId, (stuck[0]?.payload as { pid?: unknown }).pid], [attempts[1], 1002]);
  assert.ok(r.logs.some((l) => l.includes('could not stop leftover executor process 1002')));
  const copy = r.errors('error.leftover').find((e) => (e.payload as { found?: unknown }).found === 'work_copy_removed');
  assert.ok(copy, 'the leftover work copy is an entry');
  assert.ok(r.logs.includes('removed the leftover work copy att_gone'));
});

const usage = (callId: string, tokens: number): UsageEntry => ({ callId, phase: 'intake', source: 'stand-in', inputTokens: tokens, outputTokens: 0, totalTokens: tokens, models: null, turns: null, durationMs: null, end: null });

test('a usage entry that does not parse is dropped and an entry; a call reported again with other counts is ignored by the store and an entry', async () => {
  const executor = standIn(async (_request, tools) => {
    tools.reportUsage(usage('call-1', 10));
    // The same call again, as an answer lists it: nothing to tell.
    tools.reportUsage(usage('call-1', 10));
    // The same call with other counts: the store keeps the first.
    tools.reportUsage(usage('call-1', 99));
    // An answer the service cannot read, whose usage holds one entry that parses and one that does not.
    return { kind: 'nonsense', usage: [usage('call-2', 5), { callId: 7 }] } as never;
  });
  const r = await rig({ executor });
  const orderId = newId('ord');
  const at = new Date().toISOString();
  r.db.run(
    "INSERT INTO orders (order_id, project_id, revision, state_version, state, source_kind, source_interface, original_request, created_at, updated_at) VALUES (?, ?, 1, 1, 'received', 'person', 'cli', 'do it', ?, ?)",
    [orderId, r.projectId, at, at],
  );
  r.engine.kick(orderId);
  const dropped = await entryOf(r, 'error.usage_dropped');
  isServiceError(dropped, 'error.usage_dropped', orderId);
  assert.equal((dropped.payload as { dropped?: unknown }).dropped, 1);
  assert.equal(typeof (dropped.payload as { attemptId?: unknown }).attemptId, 'string');
  const repeated = r.errors('error.usage_repeated');
  assert.equal(repeated.length, 1, JSON.stringify(repeated));
  isServiceError(repeated[0] as JournalEntry, 'error.usage_repeated', orderId);
  assert.deepEqual((repeated[0]?.payload as { kept?: unknown }).kept, { inputTokens: 10, outputTokens: 0, totalTokens: 10 });
  assert.deepEqual((repeated[0]?.payload as { ignored?: unknown }).ignored, { inputTokens: 99, outputTokens: 0, totalTokens: 99 });
});

test('a wall that cannot be looked for again, and one that cannot be closed, are entries; the person who asked is told', async () => {
  const r = await rig();
  const broken: Wall = { ...WALL, close: () => Promise.reject(new Error('the helper would not end')) };
  const wall = new SwitchableWall<string>(WALL, 'before');
  const log = (m: string): void => void r.logs.push(m);
  await assert.rejects(
    lookForWallAgain(wall, { detect: () => Promise.reject(new Error('bwrap: no permission')), running: () => null, inputs: 'now', nothing: 'none', log, errors: r.keeper }),
    (error: unknown) => error instanceof VigivelaError && error.code === 'internal' && /could not be set up again: bwrap: no permission/.test(error.message),
  );
  const looked = r.errors('error.wall_not_looked');
  assert.equal(looked.length, 1);
  isServiceError(looked[0] as JournalEntry, 'error.wall_not_looked', null);
  assert.equal(looked[0]?.message, 'bwrap: no permission');
  // A refusal changed nothing and is no error of the service.
  await assert.rejects(lookForWallAgain(wall, { detect: () => Promise.resolve(WALL), running: () => 'a check runs', inputs: 'now', nothing: 'none', log, errors: r.keeper }), /not looked for again while work runs/);
  assert.equal(r.errors('error.wall_not_looked').length, 1);
  await closeWall(new SwitchableWall<string>(broken, 'x'), log, r.keeper);
  const closed = r.errors('error.wall_not_closed');
  assert.equal(closed.length, 1);
  isServiceError(closed[0] as JournalEntry, 'error.wall_not_closed', null);
  assert.ok(r.logs.includes('wall: could not be closed: the helper would not end'));
});

// --- A try-out whose process cannot be recorded -------------------------------------------------------------------------

// Starts a process as it is, in the directory it is shown: these tests are about its record, not about confinement.
const OPEN_WALL: Wall = { ...WALL, wrap: (argv, view, env) => Promise.resolve({ argv: [...argv], cwd: view.root, env, label: 'stand-in', release: () => {} }) };

function openTryout(db: Database): string {
  const tryoutId = newId('try');
  insertTryout(db, { tryoutId, candidate: '{}', requestedBy: 'ann', saveAsDefault: false, startedAt: new Date().toISOString() });
  return tryoutId;
}

// The database refuses to write one column of a try-out from here on.
const refuse = (db: Database, column: string, when = '1'): void => {
  db.exec(`CREATE TRIGGER refuse_${column} BEFORE UPDATE OF ${column} ON tryouts WHEN ${when} BEGIN SELECT RAISE(ABORT, 'the store failed'); END`);
};

test.each(['process_ended_at', 'account_fingerprint'])('a try-out whose %s cannot be written still ends: its process is gone, its directory too, and a stop of the service does not wait for it', async (column) => {
  const r = await rig({ wall: OPEN_WALL });
  const tryoutId = openTryout(r.db);
  // Recording a start clears the end in the same statement, which must go through; a stand-in's account is written as none.
  refuse(r.db, column, column === 'process_ended_at' ? 'NEW.process_ended_at IS NOT NULL' : '1');
  let pid = 0;
  const adapter: ExecutorAdapter = {
    ...standIn(),
    tryout: async (_limit, tools) => {
      pid = (await tools.spawn(['sleep', '291'])).pid;
      return { kind: 'failed', failure: 'other', detail: 'over', tokens: null };
    },
  };
  await assert.rejects(r.engine.runTryout(tryoutId, adapter, 60), /the store failed/);
  assert.equal(startToken(pid), null, 'the process is gone');
  assert.equal(existsSync(join(r.workBase, tryoutId)), false, 'the directory is gone');
  const stopped = await Promise.race([r.engine.stop().then(() => 'stopped'), new Promise((resolve) => setTimeout(resolve, 3_000, 'waits'))]);
  assert.equal(stopped, 'stopped');
});

test('a process whose start cannot be recorded is gone before the directory it ran in is', async () => {
  const r = await rig({ wall: OPEN_WALL });
  const tryoutId = openTryout(r.db);
  refuse(r.db, 'process');
  const dir = join(r.workBase, tryoutId);
  const ready = join(await makeTempDir('vgv-ready-'), 'ready');
  // The trigger keeps the record out of the database, so the process is found by the record it was to have.
  const seen: ProcessRecord[] = [];
  const query = r.db.query.bind(r.db);
  r.db.query = ((sql: string) => {
    const statement = query(sql);
    if (!sql.startsWith('UPDATE tryouts SET process = ?')) return statement;
    return {
      run: (json: string, id: string): unknown => {
        seen.push(JSON.parse(json) as ProcessRecord);
        // The store fails once the process no longer minds a SIGTERM, so that its stop takes a while.
        for (let i = 0; i < 500 && !existsSync(ready); i++) Bun.sleepSync(10);
        return statement.run(json, id);
      },
    };
  }) as typeof r.db.query;
  const adapter: ExecutorAdapter = {
    ...standIn(),
    tryout: async (_limit, tools) => {
      await tools.spawn(['sh', '-c', `trap '' TERM; : > "$1"; sleep 292`, 'sh', ready]);
      return { kind: 'failed', failure: 'other', detail: 'not reached', tokens: null };
    },
  };
  // The kill takes a moment to be carried out, as on a machine under load.
  const kill = process.kill.bind(process);
  process.kill = ((pid: number, signal?: string | number) => {
    if (signal !== 'SIGKILL') return kill(pid, signal);
    setTimeout(() => {
      try {
        kill(pid, signal);
      } catch {} // It is already gone.
    }, 200);
    return true;
  }) as typeof process.kill;
  cleanups.push(async () => {
    process.kill = kill;
  });
  const response = await r.engine.runTryout(tryoutId, adapter, 60);
  const started = seen[0];
  assert.ok(started, 'a process was started');
  // Read at once, before anything else can run: the call has returned, so nothing of it may run.
  assert.equal(isRunning(started), false, 'the process outlived its call');
  assert.equal(existsSync(dir), false);
  assert.deepEqual([response.kind, response.kind === 'failed' ? response.detail : null], ['failed', 'the store failed']);
});
